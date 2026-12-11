import type { DB } from "./db";
import { takerFeeUsd } from "./fees";
import { getMarketMeta, isSettled, type MarketMeta } from "./gamma";
import { mapLimit } from "./mapLimit";
import { fetchPriceSeries } from "./priceHistory";
import { clusterStat, normalQuantile } from "./walkforward";

// 持仓信号验证(第二轮 U2,2026-11-04)。
//
// 要回答的问题:持仓榜要不要发信号。按天存档(smart_positions_daily:每天最后
// 一次快照里 ≥ 2 个池内钱包持有的一边)里,每一边第一次出现的那天算一个事件 ——
// 从那次快照起,站上看得见「有 ≥ 2 个池内钱包拿着它」。假设有人在那一刻跟着买,
// 之后 1/3/7 天的价格和最后的结算价就是结果。
//
// 口径事先定好,不按结果改(报告里原样列出,见 DECLARATIONS):
//   - 事件:一边在存档里第一次出现的那天,只看过完的 UTC 日。存档第一天就有的边
//     不算事件(不知道它是哪天凑齐的),只计数;前一天整天没有存档(引擎停了)的
//     照算,单独计数。一边一辈子只算一次:写进表的边(含不算事件的)不再重判,
//     存档 180 天滚动删旧也不会让老边重新「第一次出现」。
//   - 入场:那次快照的时刻,价格取价格史在这一刻之前最后一个点(往前最多 6 小时,
//     绝不往后看;2026-12-11 之前是 CLOB 的价格史,之后是 Data API 的 /v2/prices-history);
//     没有就用快照里的现价,单独计数。
//   - 标记:入场后 1/3/7 天那一刻之前最后一个价格点。市场在标记前就停止交易、
//     现在已经结算的,用结算价。
//   - 结算:gamma closed 且不在 UMA 争议中(lib/gamma isSettled),取这一边的
//     outcomePrices。
//   - 费用:taker 费,每份额 rate × p × (1 − p),与 lib/fees 同一套判据。买入那一笔
//     都扣;1/3/7 天按那时卖出算,卖出那一笔也扣;持有到结算不扣卖出(赎回不收费)。
//     费率不知道的事件不进扣费后的统计,绝不当 0。点差没有算。
//   - 统计:每个事件一个贡献(概率点)= 标记价或结算价 − 入场价 − 费用。按市场
//     聚类求稳健标准误(lib/walkforward 的 clusterStat):同一市场的两边共享一次
//     结算,不聚类会把误差估小。
//   - 判定:只看「持有到结算」这一档的 95% 区间;1/3/7 天只作佐证,三档一起做
//     Bonferroni 校正。不到 30 个市场不下结论。
//
// 只是研究读数:不进告警、信号、战绩,也不对外;要不要发信号由人看了报告再定。

const DAY = 86_400;

export const HORIZONS = [
  { key: "1d", sec: DAY },
  { key: "3d", sec: 3 * DAY },
  { key: "7d", sec: 7 * DAY },
] as const;
export type MarkKey = (typeof HORIZONS)[number]["key"];
export type HorizonKey = MarkKey | "settle";

/** 过了标记时刻再等一会儿,让那一根蜡烛确实落地(与 lib/alertOutcomes 同值)。 */
export const MARK_MARGIN_SEC = 300;
/** 入场价往前找最后一个价格点,最多找这么远。 */
export const ENTRY_LOOKBACK_SEC = 6 * 3600;
/** 标记前这么久就没有价格点、而市场已经结算:当作标记前就结束了,用结算价。 */
export const STOPPED_BEFORE_MARK_SEC = 2 * 3600;
/** 还没结算的市场多久再问一次 gamma(也是查不到市场时的重试间隔)。 */
export const META_RECHECK_SEC = 6 * 3600;
/** 取价格史失败后隔多久再试。 */
export const SERIES_RETRY_SEC = 6 * 3600;
/** 每轮最多问 gamma 多少个市场(20 个一批,开着的和已关的各扫一遍)。 */
export const MAX_META_MARKETS_PER_CYCLE = 200;
/** 每轮最多取多少条价格史;积压的按最早到期的先取,下一轮接着取。 */
export const MAX_SERIES_PER_CYCLE = 120;
/** 第二个(最晚进场的)钱包在快照前这么久以内才进场,算「新凑齐」。 */
export const FRESH_FORMATION_SEC = 2 * DAY;
/**
 * 下结论至少要这么多个市场。聚类稳健误差在簇少时偏窄(G/(G−1) 也补不全),
 * 这个判定决定的是对外发不发,比 edge 体检(scripts/edge-audit.ts 的 10 个)严。
 */
export const MIN_MARKETS_FOR_VERDICT = 30;
export const ALPHA = 0.05;
/** 1/3/7 天三档一起做 Bonferroni。 */
const SUPPORT_TESTS = HORIZONS.length;

export const RUN_KEY = "holdings_validation_run";
/** 存档的起始日,第一次跑时记下,之后不变(这一天就有的边不算事件)。 */
export const START_KEY = "holdings_validation_start";
export const VALIDATION_EVERY_MIN = 60;

const utcDay = (sec: number): string =>
  new Date(sec * 1000).toISOString().slice(0, 10);

// ---------------------------------------------------------------------------
// 纯函数:费用、入场、标记、贡献

/**
 * 每份额费用的系数:p 价位上每份额的费用 = rate × p × (1 − p)。0 = 确知免费,
 * null = 不知道(绝不当 0)。判据借 lib/fees:在 0.5 买 1 份,费用 = rate / 4。
 */
export function feeRateOf(
  meta: Pick<MarketMeta, "feesEnabled" | "feeSchedule">,
): number | null {
  const fee = takerFeeUsd({
    sizeUsd: 0.5,
    price: 0.5,
    feesEnabled: meta.feesEnabled,
    schedule: meta.feeSchedule,
  });
  return fee == null ? null : fee * 4;
}

export const feePerShare = (rate: number, p: number): number =>
  rate * p * (1 - p);

export interface PricePoint {
  t: number;
  p: number;
}

/** 快照那一刻之前最后一个价格点(往前最多 ENTRY_LOOKBACK_SEC);不往后看。 */
export function entryFromSeries(
  points: PricePoint[],
  snapshotTs: number,
): number | null {
  let best: PricePoint | null = null;
  for (const pt of points) {
    if (pt.t > snapshotTs || pt.t < snapshotTs - ENTRY_LOOKBACK_SEC) continue;
    if (!best || pt.t > best.t) best = pt;
  }
  return best && best.p > 0 && best.p < 1 ? best.p : null;
}

/**
 * 标记价:markTs 之前最后一个价格点。市场已经结算(settled 是结算价),而价格史
 * 在标记前 STOPPED_BEFORE_MARK_SEC 以前就断了,说明标记前已经停止交易,用结算价。
 * 一个点都没有 → null。
 */
export function markFromSeries(
  points: PricePoint[],
  markTs: number,
  settled: number | null,
): number | null {
  let before: PricePoint | null = null;
  let last: PricePoint | null = null;
  for (const pt of points) {
    if (!last || pt.t > last.t) last = pt;
    if (pt.t <= markTs && (!before || pt.t > before.t)) before = pt;
  }
  if (
    settled != null &&
    (last == null || last.t < markTs - STOPPED_BEFORE_MARK_SEC)
  ) {
    return settled;
  }
  return before ? before.p : null;
}

/**
 * 一个事件在一档上的贡献(概率点)。exit = 在标记时卖出(1/3/7 天),卖出那一笔
 * 也扣费;持有到结算不扣(赎回不收费)。
 */
export function contribution(
  entry: number,
  value: number,
  rate: number,
  exit: boolean,
): number {
  return (
    value -
    entry -
    feePerShare(rate, entry) -
    (exit ? feePerShare(rate, value) : 0)
  );
}

// ---------------------------------------------------------------------------
// 库:事件表的行

export type EntrySource = "clob" | "snapshot" | "none";

export interface HoldingsEvent {
  conditionId: string;
  outcomeIndex: number;
  /** 第一次出现的存档日(UTC)。 */
  day: string;
  /** 那天最后一次快照的时刻 = 入场时刻。 */
  snapshotTs: number;
  /** 存档第一天就有:不算事件,只计数。 */
  censored: boolean;
  /** 前一天整天没有存档(引擎停了),照算。 */
  gapBefore: boolean;
  title: string;
  outcome: string;
  wallets: number;
  valueUsd: number;
  /** 快照里的现价(入场价的后备)。 */
  snapshotPrice: number | null;
  /** 最晚进场那个钱包第一次进这一边的时刻。 */
  firstEntryMax: number | null;
  /** 至少有一次在 gamma 查到了这个市场。 */
  metaFound: boolean;
  tokenId: string | null;
  /** 见 feeRateOf;metaFound 而仍是 null = 费率不知道。 */
  feeRate: number | null;
  entryPrice: number | null;
  /** null = 还没取过价格史。 */
  entrySource: EntrySource | null;
  price1d: number | null;
  price3d: number | null;
  price7d: number | null;
  /** 最近一次成功取价格史的时刻:标记时刻 + 余量 ≤ 它的,那一档就定了。 */
  seriesAt: number | null;
  resolved: boolean;
  resolutionPrice: number | null;
}

interface EventDbRow {
  condition_id: string;
  outcome_index: number;
  day: string;
  snapshot_ts: number;
  censored: number;
  gap_before: number;
  title: string | null;
  outcome: string | null;
  wallets: number;
  value_usd: number;
  snapshot_price: number | null;
  first_entry_max: number | null;
  meta_found: number;
  token_id: string | null;
  fee_rate: number | null;
  entry_price: number | null;
  entry_source: string | null;
  price_1d: number | null;
  price_3d: number | null;
  price_7d: number | null;
  series_at: number | null;
  resolved: number;
  resolution_price: number | null;
}

const ENTRY_SOURCES: readonly EntrySource[] = ["clob", "snapshot", "none"];

function fromDb(r: EventDbRow): HoldingsEvent {
  return {
    conditionId: r.condition_id,
    outcomeIndex: r.outcome_index,
    day: r.day,
    snapshotTs: r.snapshot_ts,
    censored: r.censored === 1,
    gapBefore: r.gap_before === 1,
    title: r.title ?? "",
    outcome: r.outcome ?? "",
    wallets: r.wallets,
    valueUsd: r.value_usd,
    snapshotPrice: r.snapshot_price,
    firstEntryMax: r.first_entry_max,
    metaFound: r.meta_found === 1,
    tokenId: r.token_id,
    feeRate: r.fee_rate,
    entryPrice: r.entry_price,
    entrySource: ENTRY_SOURCES.find((s) => s === r.entry_source) ?? null,
    price1d: r.price_1d,
    price3d: r.price_3d,
    price7d: r.price_7d,
    seriesAt: r.series_at,
    resolved: r.resolved === 1,
    resolutionPrice: r.resolution_price,
  };
}

export function loadEvents(db: DB): HoldingsEvent[] {
  return (
    db
      .prepare(
        "SELECT * FROM holdings_signal_events ORDER BY snapshot_ts, condition_id, outcome_index",
      )
      .all() as EventDbRow[]
  ).map(fromDb);
}

const markOf = (e: HoldingsEvent, key: MarkKey): number | null =>
  key === "1d" ? e.price1d : key === "3d" ? e.price3d : e.price7d;

const horizonSec = (key: MarkKey): number =>
  HORIZONS.find((h) => h.key === key)!.sec;

/** 这一档的标记定了没有(取过一次覆盖到标记时刻的价格史)。 */
export const markSettledAt = (e: HoldingsEvent, key: MarkKey): boolean =>
  e.seriesAt != null &&
  e.seriesAt >= e.snapshotTs + horizonSec(key) + MARK_MARGIN_SEC;

// ---------------------------------------------------------------------------
// 事件提取

/** 存档的起始日:第一次读到存档时记进 config,之后不变。存档还是空的 → null。 */
export function archiveStart(db: DB): string | null {
  const saved = db
    .prepare("SELECT value FROM config WHERE key = ?")
    .get(START_KEY) as { value: string } | undefined;
  if (saved) return saved.value;
  const head = db
    .prepare("SELECT MIN(day) AS d FROM smart_positions_daily")
    .get() as { d: string | null };
  if (head.d == null) return null;
  db.prepare("INSERT OR IGNORE INTO config (key, value) VALUES (?, ?)").run(
    START_KEY,
    head.d,
  );
  return head.d;
}

/**
 * 把存档里新出现的边写进事件表。只看过完的 UTC 日(当天的存档每次快照都会重写);
 * 已经在表里的边一律不动。返回 [新事件数, 新的不算事件的边数]。
 */
export function extractEvents(db: DB, nowSec: number): [number, number] {
  const start = archiveStart(db);
  if (start == null) return [0, 0];
  const today = utcDay(nowSec);
  const fresh = db
    .prepare(
      `SELECT d.condition_id, d.outcome_index, d.day, d.snapshot_ts, d.title, d.outcome,
              d.wallets, d.value_usd, d.cur_price, d.first_entry_max,
              NOT EXISTS (SELECT 1 FROM smart_positions_daily p WHERE p.day = date(d.day, '-1 day')) AS gap
         FROM smart_positions_daily d
         JOIN (SELECT condition_id, outcome_index, MIN(day) AS d0
                 FROM smart_positions_daily WHERE day < ?
                GROUP BY condition_id, outcome_index) f
           ON f.condition_id = d.condition_id AND f.outcome_index = d.outcome_index AND f.d0 = d.day
        WHERE NOT EXISTS (SELECT 1 FROM holdings_signal_events e
                           WHERE e.condition_id = d.condition_id AND e.outcome_index = d.outcome_index)`,
    )
    .all(today) as {
    condition_id: string;
    outcome_index: number;
    day: string;
    snapshot_ts: number;
    title: string | null;
    outcome: string | null;
    wallets: number;
    value_usd: number;
    cur_price: number | null;
    first_entry_max: number | null;
    gap: number;
  }[];
  if (fresh.length === 0) return [0, 0];
  const ins = db.prepare(
    `INSERT OR IGNORE INTO holdings_signal_events
       (condition_id, outcome_index, day, snapshot_ts, censored, gap_before, title, outcome, wallets, value_usd, snapshot_price, first_entry_max, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  let events = 0;
  let censored = 0;
  db.transaction(() => {
    for (const r of fresh) {
      const isCensored = r.day <= start;
      ins.run(
        r.condition_id,
        r.outcome_index,
        r.day,
        r.snapshot_ts,
        isCensored ? 1 : 0,
        !isCensored && r.gap === 1 ? 1 : 0,
        r.title,
        r.outcome,
        r.wallets,
        r.value_usd,
        r.cur_price,
        r.first_entry_max,
        nowSec,
      );
      if (isCensored) censored++;
      else events++;
    }
  })();
  return [events, censored];
}

// ---------------------------------------------------------------------------
// 补数:gamma(token、费率、结算)与价格史(入场、1/3/7 天)

export interface ValidationDeps {
  getMeta?: (conditionIds: string[]) => Promise<Record<string, MarketMeta>>;
  fetchSeries?: typeof fetchPriceSeries;
  nowSec?: number;
  concurrency?: number;
  maxMetaMarkets?: number;
  maxSeries?: number;
}

export interface ValidationRun {
  startedAt: number;
  finishedAt: number;
  newEvents: number;
  newCensored: number;
  /** 这一轮问了 gamma 的市场数 / 查到的。 */
  metaAsked: number;
  metaFound: number;
  newlyResolved: number;
  seriesFetched: number;
  seriesFailed: number;
  /** 本轮之后还有多少条价格史到期没取(下一轮接着取)。 */
  seriesBacklog: number;
  firstError: string | null;
}

const SERIES_DUE_SQL = `
  CASE WHEN series_at IS NULL OR series_at < snapshot_ts + ${DAY} + ${MARK_MARGIN_SEC} THEN snapshot_ts + ${DAY} + ${MARK_MARGIN_SEC}
       WHEN series_at < snapshot_ts + ${3 * DAY} + ${MARK_MARGIN_SEC} THEN snapshot_ts + ${3 * DAY} + ${MARK_MARGIN_SEC}
       WHEN series_at < snapshot_ts + ${7 * DAY} + ${MARK_MARGIN_SEC} THEN snapshot_ts + ${7 * DAY} + ${MARK_MARGIN_SEC}
  END`;

function seriesBacklog(db: DB, nowSec: number): number {
  return (
    db
      .prepare(
        `SELECT COUNT(*) AS n FROM holdings_signal_events
          WHERE censored = 0 AND token_id IS NOT NULL AND ${SERIES_DUE_SQL} <= ?`,
      )
      .get(nowSec) as { n: number }
  ).n;
}

async function fillMeta(
  db: DB,
  getMeta: (conditionIds: string[]) => Promise<Record<string, MarketMeta>>,
  nowSec: number,
  limit: number,
  run: ValidationRun,
) {
  const cids = (
    db
      .prepare(
        `SELECT condition_id FROM holdings_signal_events
          WHERE censored = 0
            AND (meta_at IS NULL OR (meta_at <= ? AND (token_id IS NULL OR resolved = 0)))
          GROUP BY condition_id
          ORDER BY MIN(COALESCE(meta_at, 0)), MIN(snapshot_ts)
          LIMIT ?`,
      )
      .all(nowSec - META_RECHECK_SEC, limit) as { condition_id: string }[]
  ).map((r) => r.condition_id);
  if (cids.length === 0) return;
  run.metaAsked = cids.length;
  let metas: Record<string, MarketMeta> = {};
  try {
    metas = await getMeta(cids);
  } catch (e) {
    run.firstError ??= `meta: ${e instanceof Error ? e.message : String(e)}`;
  }
  const byCid = new Map(
    Object.entries(metas).map(([cid, m]) => [cid.toLowerCase(), m]),
  );
  const sides = db.prepare(
    "SELECT outcome_index, resolved FROM holdings_signal_events WHERE condition_id = ? AND censored = 0",
  );
  const seen = db.prepare(
    "UPDATE holdings_signal_events SET meta_at = ? WHERE condition_id = ? AND censored = 0",
  );
  const found = db.prepare(
    `UPDATE holdings_signal_events
        SET meta_found = 1,
            token_id = COALESCE(token_id, ?),
            fee_rate = COALESCE(fee_rate, ?)
      WHERE condition_id = ? AND outcome_index = ?`,
  );
  const settle = db.prepare(
    `UPDATE holdings_signal_events SET resolved = 1, resolution_price = ?, resolved_seen_at = ?
      WHERE condition_id = ? AND outcome_index = ? AND resolved = 0`,
  );
  db.transaction(() => {
    for (const cid of cids) {
      seen.run(nowSec, cid);
      const meta = byCid.get(cid.toLowerCase());
      if (!meta) continue;
      run.metaFound++;
      const settled = isSettled(meta);
      for (const s of sides.all(cid) as {
        outcome_index: number;
        resolved: number;
      }[]) {
        const token = meta.clobTokenIds[s.outcome_index];
        found.run(
          typeof token === "string" && token !== "" ? token : null,
          feeRateOf(meta),
          cid,
          s.outcome_index,
        );
        const rp = meta.outcomePrices[s.outcome_index];
        if (
          settled &&
          s.resolved === 0 &&
          typeof rp === "number" &&
          Number.isFinite(rp)
        ) {
          settle.run(rp, nowSec, cid, s.outcome_index);
          run.newlyResolved++;
        }
      }
    }
  })();
}

async function fillSeries(
  db: DB,
  fetchSeries: typeof fetchPriceSeries,
  nowSec: number,
  limit: number,
  concurrency: number,
  run: ValidationRun,
) {
  const due = (
    db
      .prepare(
        `SELECT * FROM holdings_signal_events
          WHERE censored = 0 AND token_id IS NOT NULL
            AND (series_failed_at IS NULL OR series_failed_at <= ?)
            AND ${SERIES_DUE_SQL} <= ?
          ORDER BY ${SERIES_DUE_SQL}
          LIMIT ?`,
      )
      .all(nowSec - SERIES_RETRY_SEC, nowSec, limit) as EventDbRow[]
  ).map(fromDb);
  if (due.length === 0) return;
  const ok = db.prepare(
    `UPDATE holdings_signal_events
        SET entry_price = CASE WHEN entry_source IS NULL THEN ? ELSE entry_price END,
            entry_source = COALESCE(entry_source, ?),
            price_1d = COALESCE(price_1d, ?),
            price_3d = COALESCE(price_3d, ?),
            price_7d = COALESCE(price_7d, ?),
            series_at = ?, series_failed_at = NULL
      WHERE condition_id = ? AND outcome_index = ?`,
  );
  const failed = db.prepare(
    "UPDATE holdings_signal_events SET series_failed_at = ? WHERE condition_id = ? AND outcome_index = ?",
  );
  await mapLimit(due, concurrency, async (e) => {
    const endTs = Math.min(
      nowSec,
      e.snapshotTs + HORIZONS[HORIZONS.length - 1].sec + MARK_MARGIN_SEC,
    );
    let points: PricePoint[];
    try {
      points = await fetchSeries(
        e.tokenId as string,
        e.snapshotTs - ENTRY_LOOKBACK_SEC,
        endTs,
      );
    } catch (err) {
      run.seriesFailed++;
      run.firstError ??= `series: ${err instanceof Error ? err.message : String(err)}`;
      failed.run(nowSec, e.conditionId, e.outcomeIndex);
      return;
    }
    run.seriesFetched++;
    let entry: number | null = null;
    let source: EntrySource | null = null;
    if (e.entrySource == null) {
      entry = entryFromSeries(points, e.snapshotTs);
      source = "clob";
      if (entry == null) {
        const snap = e.snapshotPrice;
        if (snap != null && snap > 0 && snap < 1) {
          entry = snap;
          source = "snapshot";
        } else {
          source = "none";
        }
      }
    }
    const settled = e.resolved ? e.resolutionPrice : null;
    const marks = HORIZONS.map((h) => {
      const markTs = e.snapshotTs + h.sec;
      if (markSettledAt(e, h.key) || endTs < markTs + MARK_MARGIN_SEC) {
        return null;
      }
      return markFromSeries(points, markTs, settled);
    });
    ok.run(
      entry,
      source,
      marks[0],
      marks[1],
      marks[2],
      endTs,
      e.conditionId,
      e.outcomeIndex,
    );
  });
}

/**
 * 跑一轮:提取新事件 → 问 gamma(token、费率、结算)→ 取到期的价格史。每一步
 * 都有上限,积压的下一轮接着做;任何一步失败只记进 firstError,不抛。
 */
export async function runHoldingsValidation(
  db: DB,
  deps: ValidationDeps = {},
): Promise<ValidationRun> {
  const nowSec = deps.nowSec ?? Math.floor(Date.now() / 1000);
  const getMeta =
    deps.getMeta ??
    ((cids: string[]) =>
      getMarketMeta(db, cids, { ttlSec: META_RECHECK_SEC, nowSec }));
  const run: ValidationRun = {
    startedAt: nowSec,
    finishedAt: nowSec,
    newEvents: 0,
    newCensored: 0,
    metaAsked: 0,
    metaFound: 0,
    newlyResolved: 0,
    seriesFetched: 0,
    seriesFailed: 0,
    seriesBacklog: 0,
    firstError: null,
  };
  [run.newEvents, run.newCensored] = extractEvents(db, nowSec);
  await fillMeta(
    db,
    getMeta,
    nowSec,
    deps.maxMetaMarkets ?? MAX_META_MARKETS_PER_CYCLE,
    run,
  );
  await fillSeries(
    db,
    deps.fetchSeries ?? fetchPriceSeries,
    nowSec,
    deps.maxSeries ?? MAX_SERIES_PER_CYCLE,
    deps.concurrency ?? 4,
    run,
  );
  run.seriesBacklog = seriesBacklog(db, nowSec);
  run.finishedAt = deps.nowSec ?? Math.floor(Date.now() / 1000);
  db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run(
    RUN_KEY,
    JSON.stringify(run),
  );
  return run;
}

export function readValidationRun(db: DB): ValidationRun | null {
  const row = db
    .prepare("SELECT value FROM config WHERE key = ?")
    .get(RUN_KEY) as { value: string } | undefined;
  if (!row) return null;
  try {
    const r = JSON.parse(row.value) as Partial<ValidationRun>;
    if (typeof r.startedAt !== "number" || typeof r.finishedAt !== "number") {
      return null;
    }
    const n = (v: unknown) => (typeof v === "number" ? v : 0);
    return {
      startedAt: r.startedAt,
      finishedAt: r.finishedAt,
      newEvents: n(r.newEvents),
      newCensored: n(r.newCensored),
      metaAsked: n(r.metaAsked),
      metaFound: n(r.metaFound),
      newlyResolved: n(r.newlyResolved),
      seriesFetched: n(r.seriesFetched),
      seriesFailed: n(r.seriesFailed),
      seriesBacklog: n(r.seriesBacklog),
      firstError: typeof r.firstError === "string" ? r.firstError : null,
    };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// 报告(纯函数)

export type Verdict = "insufficient" | "above" | "includes" | "below";

export interface HorizonStat {
  key: HorizonKey;
  /** 事先定好的判定档(持有到结算)。 */
  primary: boolean;
  /** 能算的事件数:有入场价、这一档有读数、费率已知。 */
  n: number;
  markets: number;
  /** 扣费后的平均贡献(概率点,0–1 量纲);没有事件 → null。 */
  point: number | null;
  /** 同一批事件不扣费的均值,只作对照。 */
  rawPoint: number | null;
  /** 平均每份额费用(买入 + 卖出)。 */
  feePoint: number | null;
  /** 聚类区间;只有一个市场估不出方差 → null。 */
  lo: number | null;
  hi: number | null;
  /** 区间用的 z(判定档 95%,佐证档 Bonferroni)。 */
  z: number;
  verdict: Verdict;
  /** 这一档还没到时间或还没取到的事件数。 */
  waiting: number;
  /** 到时间了却没有价格的事件数。 */
  noPrice: number;
  /** 有读数但费率不知道、没进统计的事件数。 */
  feeUnknown: number;
}

export interface GroupCell {
  n: number;
  markets: number;
  point: number | null;
  lo: number | null;
  hi: number | null;
}

export interface GroupRow {
  key: string;
  label: string;
  settle: GroupCell;
  d7: GroupCell;
}

export interface Breakdown {
  key: "wallets" | "price" | "formation";
  title: string;
  rows: GroupRow[];
}

export interface RecentEvent {
  day: string;
  conditionId: string;
  outcomeIndex: number;
  title: string;
  outcome: string;
  wallets: number;
  entryPrice: number | null;
  entrySource: EntrySource | null;
  price1d: number | null;
  price3d: number | null;
  price7d: number | null;
  resolutionPrice: number | null;
  /** 持有到结算的扣费贡献;没结算或费率不知道 → null。 */
  settleContrib: number | null;
}

export interface ArchiveCoverage {
  firstDay: string | null;
  lastDay: string | null;
  /** 有存档的天数。 */
  days: number;
  /** 起止之间整天没有存档的日子(最多列 30 个)。 */
  missingDays: string[];
  missingCount: number;
}

export interface EventCounts {
  /** 表里所有的边(含不算事件的)。 */
  sides: number;
  censored: number;
  events: number;
  gapBefore: number;
  entryClob: number;
  entrySnapshot: number;
  entryNone: number;
  /** 还没取过价格史。 */
  entryPending: number;
  /** 还没在 gamma 查到市场。 */
  metaPending: number;
  feeOff: number;
  feeKnown: number;
  feeUnknown: number;
  resolved: number;
}

export interface HoldingsValidationReport {
  generatedAt: number;
  startDay: string | null;
  archive: ArchiveCoverage;
  counts: EventCounts;
  horizons: HorizonStat[];
  /** 判定档的结论(给一句话用)。 */
  primary: HorizonStat;
  breakdowns: Breakdown[];
  recent: RecentEvent[];
  run: ValidationRun | null;
  rules: {
    minMarkets: number;
    alpha: number;
    zPrimary: number;
    zSupport: number;
    entryLookbackHours: number;
    freshFormationHours: number;
    everyMin: number;
  };
  declarations: readonly string[];
}

export const DECLARATIONS: readonly string[] = [
  "事件：一边在按天存档里第一次出现的那天（≥ 2 个池内钱包持有，只看过完的 UTC 日）；存档第一天就有的边不算，只计数。",
  "入场：那天最后一次快照的时刻，价格取价格史在这一刻之前最后一个点（往前最多 6 小时，不往后看；2026-12-11 之前是 CLOB 的价格史，之后是 Data API v2）；没有就用快照里的现价。",
  "标记：入场后 1/3/7 天那一刻之前最后一个价格点；标记前已经停止交易、现在已结算的，用结算价。结算：gamma 已关闭且不在 UMA 争议中。",
  "费用：taker 费，每份额 rate × p × (1 − p)。买入都扣；1/3/7 天按那时卖出，卖出也扣；持有到结算不扣卖出。费率不知道的不进统计。点差没算。",
  "统计：贡献 = 标记价或结算价 − 入场价 − 费用（概率点），按市场聚类求稳健标准误。",
  "判定：只看持有到结算这一档的 95% 区间；1/3/7 天是佐证，三档一起做 Bonferroni。不到 30 个市场不下结论。分组只作描述，不判定。",
];

const mean = (xs: number[]): number | null =>
  xs.length === 0 ? null : xs.reduce((s, x) => s + x, 0) / xs.length;

interface Scored {
  e: HoldingsEvent;
  entry: number;
  value: number;
  rate: number;
  contrib: number;
}

function scoredFor(events: HoldingsEvent[], key: HorizonKey): Scored[] {
  const out: Scored[] = [];
  for (const e of events) {
    if (e.entryPrice == null || e.feeRate == null) continue;
    const value =
      key === "settle"
        ? e.resolved
          ? e.resolutionPrice
          : null
        : markOf(e, key);
    if (value == null) continue;
    out.push({
      e,
      entry: e.entryPrice,
      value,
      rate: e.feeRate,
      contrib: contribution(e.entryPrice, value, e.feeRate, key !== "settle"),
    });
  }
  return out;
}

function interval(rows: Scored[], z: number) {
  const s = clusterStat(
    rows.map((r) => ({ contrib: r.contrib, cluster: r.e.conditionId })),
  );
  if (!s) return { n: 0, markets: 0, point: null, lo: null, hi: null };
  const finite = Number.isFinite(s.seC);
  return {
    n: s.n,
    markets: s.nc,
    point: s.point,
    lo: finite ? s.point - z * s.seC : null,
    hi: finite ? s.point + z * s.seC : null,
  };
}

function verdictOf(c: GroupCell): Verdict {
  if (c.markets < MIN_MARKETS_FOR_VERDICT || c.lo == null || c.hi == null) {
    return "insufficient";
  }
  if (c.lo > 0) return "above";
  if (c.hi < 0) return "below";
  return "includes";
}

function horizonStat(
  events: HoldingsEvent[],
  key: HorizonKey,
  z: number,
): HorizonStat {
  const rows = scoredFor(events, key);
  const cell = interval(rows, z);
  let waiting = 0;
  let noPrice = 0;
  let feeUnknown = 0;
  for (const e of events) {
    if (e.entrySource === "none") continue;
    if (key === "settle") {
      if (!e.resolved || e.entrySource == null) waiting++;
      else if (e.entryPrice != null && e.feeRate == null) feeUnknown++;
      continue;
    }
    if (!markSettledAt(e, key)) waiting++;
    else if (markOf(e, key) == null) noPrice++;
    else if (e.entryPrice != null && e.feeRate == null) feeUnknown++;
  }
  return {
    key,
    primary: key === "settle",
    ...cell,
    rawPoint: mean(rows.map((r) => r.value - r.entry)),
    feePoint: mean(rows.map((r) => r.value - r.entry - r.contrib)),
    z,
    verdict: verdictOf(cell),
    waiting,
    noPrice,
    feeUnknown,
  };
}

function groupRows(
  events: HoldingsEvent[],
  groups: { key: string; label: string; test: (e: HoldingsEvent) => boolean }[],
  z: number,
): GroupRow[] {
  return groups.map((g) => {
    const members = events.filter(g.test);
    return {
      key: g.key,
      label: g.label,
      settle: interval(scoredFor(members, "settle"), z),
      d7: interval(scoredFor(members, "7d"), z),
    };
  });
}

function breakdownsOf(events: HoldingsEvent[], z: number): Breakdown[] {
  const fresh = (e: HoldingsEvent) =>
    e.firstEntryMax != null &&
    e.firstEntryMax >= e.snapshotTs - FRESH_FORMATION_SEC;
  return [
    {
      key: "wallets",
      title: "按钱包数",
      rows: groupRows(
        events,
        [
          { key: "2", label: "2 个钱包", test: (e) => e.wallets <= 2 },
          { key: "3", label: "3 个", test: (e) => e.wallets === 3 },
          { key: "4+", label: "4 个及以上", test: (e) => e.wallets >= 4 },
        ],
        z,
      ),
    },
    {
      key: "price",
      title: "按入场价",
      rows: groupRows(
        events,
        [
          {
            key: "<0.2",
            label: "低于 0.2",
            test: (e) => e.entryPrice != null && e.entryPrice < 0.2,
          },
          {
            key: "0.2-0.5",
            label: "0.2 – 0.5",
            test: (e) =>
              e.entryPrice != null && e.entryPrice >= 0.2 && e.entryPrice < 0.5,
          },
          {
            key: "0.5-0.8",
            label: "0.5 – 0.8",
            test: (e) =>
              e.entryPrice != null && e.entryPrice >= 0.5 && e.entryPrice < 0.8,
          },
          {
            key: ">=0.8",
            label: "0.8 及以上",
            test: (e) => e.entryPrice != null && e.entryPrice >= 0.8,
          },
        ],
        z,
      ),
    },
    {
      key: "formation",
      title: "怎么凑齐的",
      rows: groupRows(
        events,
        [
          {
            key: "fresh",
            label: "新凑齐（最晚那个钱包 48 小时内进场）",
            test: fresh,
          },
          {
            key: "old",
            label: "早就拿着（池子变了或这次才读到）",
            test: (e) => e.firstEntryMax != null && !fresh(e),
          },
          {
            key: "unknown",
            label: "进场时间不知道",
            test: (e) => e.firstEntryMax == null,
          },
        ],
        z,
      ),
    },
  ];
}

const RECENT_LIMIT = 25;
const MISSING_DAYS_LIMIT = 30;

function* daysBetween(first: string, last: string): Generator<string> {
  const end = Date.parse(`${last}T00:00:00Z`);
  for (let t = Date.parse(`${first}T00:00:00Z`); t <= end; t += DAY * 1000) {
    yield new Date(t).toISOString().slice(0, 10);
  }
}

export function archiveCoverage(days: string[]): ArchiveCoverage {
  if (days.length === 0) {
    return {
      firstDay: null,
      lastDay: null,
      days: 0,
      missingDays: [],
      missingCount: 0,
    };
  }
  const sorted = [...days].sort();
  const have = new Set(sorted);
  const missing: string[] = [];
  for (const d of daysBetween(sorted[0], sorted[sorted.length - 1])) {
    if (!have.has(d)) missing.push(d);
  }
  return {
    firstDay: sorted[0],
    lastDay: sorted[sorted.length - 1],
    days: have.size,
    missingDays: missing.slice(0, MISSING_DAYS_LIMIT),
    missingCount: missing.length,
  };
}

export function buildHoldingsValidationReport(input: {
  events: HoldingsEvent[];
  archiveDays: string[];
  startDay: string | null;
  run: ValidationRun | null;
  nowSec: number;
}): HoldingsValidationReport {
  const all = input.events;
  const events = all.filter((e) => !e.censored);
  const zPrimary = normalQuantile(1 - ALPHA / 2);
  const zSupport = normalQuantile(1 - ALPHA / (2 * SUPPORT_TESTS));
  const horizons = [
    ...HORIZONS.map((h) => horizonStat(events, h.key, zSupport)),
    horizonStat(events, "settle", zPrimary),
  ];
  const count = (test: (e: HoldingsEvent) => boolean) =>
    events.filter(test).length;
  const counts: EventCounts = {
    sides: all.length,
    censored: all.length - events.length,
    events: events.length,
    gapBefore: count((e) => e.gapBefore),
    entryClob: count((e) => e.entrySource === "clob"),
    entrySnapshot: count((e) => e.entrySource === "snapshot"),
    entryNone: count((e) => e.entrySource === "none"),
    entryPending: count((e) => e.entrySource == null),
    metaPending: count((e) => !e.metaFound),
    feeOff: count((e) => e.feeRate === 0),
    feeKnown: count((e) => e.feeRate != null && e.feeRate > 0),
    feeUnknown: count((e) => e.metaFound && e.feeRate == null),
    resolved: count((e) => e.resolved),
  };
  const recent = [...events]
    .sort((a, b) => b.snapshotTs - a.snapshotTs)
    .slice(0, RECENT_LIMIT)
    .map(
      (e): RecentEvent => ({
        day: e.day,
        conditionId: e.conditionId,
        outcomeIndex: e.outcomeIndex,
        title: e.title,
        outcome: e.outcome,
        wallets: e.wallets,
        entryPrice: e.entryPrice,
        entrySource: e.entrySource,
        price1d: e.price1d,
        price3d: e.price3d,
        price7d: e.price7d,
        resolutionPrice: e.resolved ? e.resolutionPrice : null,
        settleContrib:
          e.resolved &&
          e.resolutionPrice != null &&
          e.entryPrice != null &&
          e.feeRate != null
            ? contribution(e.entryPrice, e.resolutionPrice, e.feeRate, false)
            : null,
      }),
    );
  return {
    generatedAt: input.nowSec,
    startDay: input.startDay,
    archive: archiveCoverage(input.archiveDays),
    counts,
    horizons,
    primary: horizons[horizons.length - 1],
    breakdowns: breakdownsOf(events, zPrimary),
    recent,
    run: input.run,
    rules: {
      minMarkets: MIN_MARKETS_FOR_VERDICT,
      alpha: ALPHA,
      zPrimary,
      zSupport,
      entryLookbackHours: ENTRY_LOOKBACK_SEC / 3600,
      freshFormationHours: FRESH_FORMATION_SEC / 3600,
      everyMin: VALIDATION_EVERY_MIN,
    },
    declarations: DECLARATIONS,
  };
}

/** 从库里读出报告要的一切(零上游)。 */
export function loadHoldingsValidationReport(
  db: DB,
  nowSec: number,
): HoldingsValidationReport {
  const archiveDays = (
    db
      .prepare("SELECT DISTINCT day FROM smart_positions_daily ORDER BY day")
      .all() as { day: string }[]
  ).map((r) => r.day);
  const saved = db
    .prepare("SELECT value FROM config WHERE key = ?")
    .get(START_KEY) as { value: string } | undefined;
  return buildHoldingsValidationReport({
    events: loadEvents(db),
    archiveDays,
    startDay: saved?.value ?? null,
    run: readValidationRun(db),
    nowSec,
  });
}

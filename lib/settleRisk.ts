import type { DB } from "./db";
import { logSwitch, onOff } from "./switchLog";
import { fetchBook, type ParsedBook } from "./marketBook";
import { fetchMarketHolders, type RawHolderGroup } from "./marketHolders";
import { mapLimit } from "./mapLimit";
import { LATEST_FRESH_SEC } from "./marketSnapshot";
import { phaseOf } from "./resolutions";
import { getAllSmartTags } from "./smartWallets";
import { SETTLE_RISK_DAY_KEEP_DAYS } from "./settleRiskSchema";

export {
  initializeSettleRiskSchema,
  SETTLE_RISK_DAY_KEEP_DAYS,
} from "./settleRiskSchema";

// 结算风险分(Y24 / T12,2026-12-17)。
//
// 每个市场标低、中、高,并写出原因:这个市场「结算时会不会出事」。先在 /manage「阈值重推 →
// 信号健康度」的回看卡上验证它真能区分后来出事的市场,再由开关 settle_risk_public(默认关)
// 公开。开关关着时,页面、对外接口和跟单结论里都不出现这个分数。
//
// 范围:行情快照(market_latest,最近两轮内见到)里未平仓量前 500、不是短周期盘的市场。
// 引擎每 30 分钟一轮。
//
// 五个因素,规则 v1(分界都在 SETTLE_RISK_RULES,口径说明用同一份):
//   1. 规则被澄清过几次:market_clarifications 里这个市场看得见的说明。0 条 0 分,1 条 1 分,
//      2 条及以上 2 分。
//   2. 现在是否在被质疑或仲裁:settlement_watch(持仓榜前列市场的 UMA 进度)的 phase 是
//      challenged / disputed,或者行情快照里 gamma 给的 uma_status 读成这两种。是 → 直接高档,
//      不看别的分。
//   3. 同品类市场历史上被质疑的比例:本站 11 月起记下的已结算市场(settlement_watch 的
//      contested / was_arbitrated、settlement_crosscheck 的 res_contested),按事件的品类分组。
//      品类样本不到 20 个市场不算(0 分,原因写样本不足)。比全体高 2 倍及以上 2 分,1.25 倍及
//      以上 1 分。
//   4. 离结束时间多近:已过结束时间或 24 小时内 2 分,72 小时内 1 分。没写结束时间 0 分。
//   5. 退出深度:第一个结果的 CLOB 盘口,两边各自「现价下方 5¢ 以内的买盘」(第二个结果的买盘
//      = 第一个结果的卖盘翻过来),除以这一边前 100 名持有人持仓市值的中位数,取两边里小的那个。
//      不到 1 倍 2 分(中位数那么大的持有人都出不去),不到 5 倍 1 分。这一项要打上游(盘口 1 次、
//      持有人名单 1 次),每轮最多读 60 个市场,读过的 6 小时内沿用,读不到 0 分(原因写读不到)。
// 合计 0–1 低,2–3 中,4 及以上高。
//
// 数据:settle_risk 每个市场最新一行(只留这一轮的范围);settle_risk_day 每天一份快照
// (UTC 日最后一轮覆盖),留 400 天,给回看用。
//
// 回看(readSettleRiskBacktest):settle_risk_day 里出现过、现在已经结算(上面两张结算表里
// 读得到终局)的市场,看它最后一次被打分时是哪一档,结算时有没有「出事」:结算被质疑过、
// 结算前 24 小时内贴了说明、或者最后一次打分时 ≥ 90¢ 的一边输了。三档各自的出事比例和全体的
// 基准比较;出事的市场不到 30 个写样本不足。
//
// 只是研究读数:不发信号、不进战绩、不推送。

export const SETTLE_RISK_STEP_SEC = 30 * 60;
export const SETTLE_RISK_SCOPE = 500;
export const SETTLE_RISK_PUBLIC_KEY = "settle_risk_public";
export const SETTLE_RISK_RUN_KEY = "settle_risk_run";
/** 上一轮比这还旧:/manage 标琥珀。 */
export const SETTLE_RISK_STALE_AFTER_SEC = 90 * 60;

export const SETTLE_RISK_RULES = {
  version: 1,
  clarify: { one: 1, two: 2 },
  category: { minMarkets: 20, mid: 1.25, high: 2 },
  time: { highSec: 24 * 3600, midSec: 72 * 3600 },
  exit: { range: 0.05, thin: 1, mid: 5, readsPerRound: 60, freshSec: 6 * 3600 },
  tiers: { mid: 2, high: 4 },
  backtest: { minTroubled: 30, leadPrice: 0.9, clarifyWindowSec: 24 * 3600 },
} as const;

export type SettleRiskTier = "low" | "mid" | "high";

export interface SettleRiskFactors {
  clarify: number;
  dispute: boolean;
  category: number;
  time: number;
  exit: number;
}

/** 一条原因:哪个因素、给了几分、一句话。 */
export interface SettleRiskReason {
  factor: "clarify" | "dispute" | "category" | "time" | "exit";
  points: number;
  text: string;
}

export interface SettleRiskInput {
  clarifications: number;
  /** 现在的 UMA 阶段(读成 challenged / disputed 算在被质疑)。 */
  disputed: boolean;
  /** 品类的历史被质疑比例与全体之比;样本不够是 null。 */
  categoryRatio: number | null;
  categoryName: string | null;
  categoryMarkets: number;
  /** 离结束时间还有多少秒;没写结束时间是 null。 */
  secsToEnd: number | null;
  /** 退出深度倍数;没读到是 null。 */
  exitRatio: number | null;
}

export interface SettleRiskResult {
  tier: SettleRiskTier;
  score: number;
  factors: SettleRiskFactors;
  reasons: SettleRiskReason[];
}

const fmtX = (v: number): string =>
  v >= 10 ? `${Math.round(v)}` : v.toFixed(1);

/** 规则 v1。纯函数。 */
export function scoreSettleRisk(i: SettleRiskInput): SettleRiskResult {
  const R = SETTLE_RISK_RULES;
  const reasons: SettleRiskReason[] = [];

  const clarify =
    i.clarifications >= 2
      ? R.clarify.two
      : i.clarifications >= 1
        ? R.clarify.one
        : 0;
  if (clarify > 0) {
    reasons.push({
      factor: "clarify",
      points: clarify,
      text: `规则被澄清过 ${i.clarifications} 次`,
    });
  }

  if (i.disputed) {
    reasons.push({
      factor: "dispute",
      points: 0,
      text: "结算正在被质疑或仲裁",
    });
  }

  let category = 0;
  if (i.categoryRatio != null) {
    category =
      i.categoryRatio >= R.category.high
        ? 2
        : i.categoryRatio >= R.category.mid
          ? 1
          : 0;
    if (category > 0) {
      reasons.push({
        factor: "category",
        points: category,
        text: `「${i.categoryName ?? "这一类"}」历史被质疑的比例是全体的 ${fmtX(i.categoryRatio)} 倍（${i.categoryMarkets} 个市场）`,
      });
    }
  }

  let time = 0;
  if (i.secsToEnd != null) {
    time =
      i.secsToEnd <= R.time.highSec ? 2 : i.secsToEnd <= R.time.midSec ? 1 : 0;
    if (time > 0) {
      reasons.push({
        factor: "time",
        points: time,
        text:
          i.secsToEnd <= 0
            ? "已过结束时间，还没结算"
            : `离结束不到 ${i.secsToEnd <= R.time.highSec ? 24 : 72} 小时`,
      });
    }
  }

  let exit = 0;
  if (i.exitRatio != null) {
    exit = i.exitRatio < R.exit.thin ? 2 : i.exitRatio < R.exit.mid ? 1 : 0;
    if (exit > 0) {
      reasons.push({
        factor: "exit",
        points: exit,
        text: `现价下方 5¢ 的买盘只有持有人中位仓位的 ${fmtX(i.exitRatio)} 倍`,
      });
    }
  }

  const score = clarify + category + time + exit;
  const tier: SettleRiskTier = i.disputed
    ? "high"
    : score >= R.tiers.high
      ? "high"
      : score >= R.tiers.mid
        ? "mid"
        : "low";
  return {
    tier,
    score,
    factors: { clarify, dispute: i.disputed, category, time, exit },
    reasons,
  };
}

// ---------------------------------------------------------------- 开关

export function getSettleRiskPublic(db: DB): boolean {
  try {
    const row = db
      .prepare("SELECT value FROM config WHERE key = ?")
      .get(SETTLE_RISK_PUBLIC_KEY) as { value: string } | undefined;
    return row?.value === "1";
  } catch {
    return false;
  }
}

export function setSettleRiskPublic(db: DB, on: boolean): void {
  logSwitch(
    db,
    SETTLE_RISK_PUBLIC_KEY,
    onOff(getSettleRiskPublic(db)),
    onOff(on),
  );
  db.prepare(
    "INSERT INTO config(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  ).run(SETTLE_RISK_PUBLIC_KEY, on ? "1" : "0");
}

// ---------------------------------------------------------------- 本地读数

interface ScopeRow {
  condition_id: string;
  category: string | null;
  price: number | null;
  end_ts: number | null;
  uma_status: string | null;
  token0: string | null;
}

export function readScope(db: DB): ScopeRow[] {
  const head = db
    .prepare("SELECT MAX(seen_at) AS at FROM market_latest")
    .get() as { at: number | null };
  if (head.at == null) return [];
  return db
    .prepare(
      `SELECT condition_id, category, price, end_ts, uma_status, token0
         FROM market_latest
        WHERE seen_at >= ? AND short_window = 0 AND oi IS NOT NULL
        ORDER BY oi DESC, condition_id
        LIMIT ?`,
    )
    .all(head.at - LATEST_FRESH_SEC, SETTLE_RISK_SCOPE) as ScopeRow[];
}

/** 一个已结算市场的终局:谁赢、结算时有没有被质疑、什么时候结的。 */
export interface SettledInfo {
  conditionId: string;
  /** 0 / 1 = 第几个结果赢;五五开或读不出是 null。 */
  winner: 0 | 1 | null;
  contested: boolean;
  resolvedAt: number | null;
}

/** 两张结算表里读得到终局的市场(settlement_watch 优先,缺的从 settlement_crosscheck 补)。 */
export function readSettledMarkets(db: DB): Map<string, SettledInfo> {
  const out = new Map<string, SettledInfo>();
  const win = (v: string | null): 0 | 1 | null =>
    v === "0" ? 0 : v === "1" ? 1 : null;
  for (const r of db
    .prepare(
      `SELECT condition_id, verdict, contested, was_arbitrated, resolved_at
         FROM settlement_watch WHERE phase = 'resolved'`,
    )
    .all() as {
    condition_id: string;
    verdict: string | null;
    contested: number;
    was_arbitrated: number | null;
    resolved_at: number | null;
  }[]) {
    out.set(r.condition_id, {
      conditionId: r.condition_id,
      winner: win(r.verdict),
      contested: r.contested === 1 || r.was_arbitrated === 1,
      resolvedAt: r.resolved_at,
    });
  }
  for (const r of db
    .prepare(
      `SELECT condition_id, res_verdict, res_contested, res_resolved_at
         FROM settlement_crosscheck WHERE res_phase = 'resolved'`,
    )
    .all() as {
    condition_id: string;
    res_verdict: string | null;
    res_contested: number;
    res_resolved_at: number | null;
  }[]) {
    const prev = out.get(r.condition_id);
    if (prev) {
      if (r.res_contested === 1) prev.contested = true;
      continue;
    }
    out.set(r.condition_id, {
      conditionId: r.condition_id,
      winner: win(r.res_verdict),
      contested: r.res_contested === 1,
      resolvedAt: r.res_resolved_at,
    });
  }
  return out;
}

export interface CategoryRates {
  overall: { markets: number; contested: number; rate: number | null };
  byCategory: Map<string, { markets: number; contested: number }>;
}

/** 已结算市场按品类的被质疑比例。品类走事件的品类(event_category),对不上算不进任何品类。 */
export function readCategoryRates(
  db: DB,
  settled: Map<string, SettledInfo> = readSettledMarkets(db),
): CategoryRates {
  const catOf = db.prepare(
    `SELECT COALESCE(
       (SELECT ec.category FROM series_market sm JOIN event_category ec ON ec.event_slug = sm.event_slug
         WHERE sm.condition_id = @cid),
       (SELECT category FROM market_latest WHERE condition_id = @cid)) AS category`,
  );
  const byCategory = new Map<string, { markets: number; contested: number }>();
  let markets = 0;
  let contested = 0;
  for (const s of settled.values()) {
    markets += 1;
    if (s.contested) contested += 1;
    const c = (catOf.get({ cid: s.conditionId }) as { category: string | null })
      .category;
    if (!c) continue;
    const e = byCategory.get(c) ?? { markets: 0, contested: 0 };
    e.markets += 1;
    if (s.contested) e.contested += 1;
    byCategory.set(c, e);
  }
  return {
    overall: {
      markets,
      contested,
      rate: markets > 0 ? contested / markets : null,
    },
    byCategory,
  };
}

/** 品类的被质疑比例 ÷ 全体;样本不够或全体是 0 时 null。 */
export function categoryRatio(
  rates: CategoryRates,
  category: string | null,
): { ratio: number | null; markets: number } {
  if (!category) return { ratio: null, markets: 0 };
  const c = rates.byCategory.get(category);
  if (!c || c.markets < SETTLE_RISK_RULES.category.minMarkets) {
    return { ratio: null, markets: c?.markets ?? 0 };
  }
  const base = rates.overall.rate;
  if (base == null || base <= 0) return { ratio: null, markets: c.markets };
  return { ratio: c.contested / c.markets / base, markets: c.markets };
}

// ---------------------------------------------------------------- 退出深度

function median(xs: number[]): number | null {
  const s = xs.filter((x) => Number.isFinite(x) && x > 0).sort((a, b) => a - b);
  if (s.length === 0) return null;
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/**
 * 退出深度倍数:两边各自现价下方 range 以内的买盘(美元)÷ 这一边持有人市值的中位数,取小的。
 * price0 是第一个结果的现价。哪一边没有持有人就不算那一边;两边都算不出是 null。
 */
export function exitDepthRatio(
  book: Pick<ParsedBook, "bids" | "asks">,
  groups: readonly RawHolderGroup[],
  token0: string,
  price0: number,
  range: number = SETTLE_RISK_RULES.exit.range,
): number | null {
  const EPS = 1e-9;
  const depth0 = book.bids
    .filter((l) => l.price >= price0 - range - EPS)
    .reduce((s, l) => s + l.price * l.size, 0);
  // 第二个结果的买盘 = 第一个结果的卖盘:卖价 a 的一档就是第二个结果出价 1 − a。
  const depth1 = book.asks
    .filter((l) => l.price <= price0 + range + EPS)
    .reduce((s, l) => s + (1 - l.price) * l.size, 0);
  const ratios: number[] = [];
  for (const g of groups) {
    const med = median(g.holders.map((h) => h.valueUsd ?? Number.NaN));
    if (med == null) continue;
    const side = g.tokenId === token0 ? 0 : 1;
    ratios.push((side === 0 ? depth0 : depth1) / med);
  }
  if (ratios.length === 0) return null;
  return Math.round(Math.min(...ratios) * 100) / 100;
}

/**
 * 持有人名单里不在聪明钱池子里的钱包,两边各自的市值(美元)。名单只有前 100 名,所以是下限。
 * 第一个结果的代币是 token0,别的算第二个结果。
 */
export function outsideValue(
  groups: readonly RawHolderGroup[],
  token0: string,
  pool: ReadonlySet<string>,
): [number, number] {
  const out: [number, number] = [0, 0];
  for (const g of groups) {
    const side = g.tokenId === token0 ? 0 : 1;
    for (const h of g.holders) {
      if (pool.has(h.wallet.toLowerCase())) continue;
      if (h.valueUsd != null && Number.isFinite(h.valueUsd))
        out[side] += h.valueUsd;
    }
  }
  return [Math.round(out[0]), Math.round(out[1])];
}

// ---------------------------------------------------------------- 一轮

export interface SettleRiskRun {
  startedAt: number;
  finishedAt: number;
  markets: number;
  high: number;
  mid: number;
  low: number;
  exitRead: number;
  exitFailed: number;
  error: string | null;
}

export interface SettleRiskDeps {
  fetchBook?: (token: string) => Promise<ParsedBook>;
  fetchHolders?: (cid: string) => Promise<RawHolderGroup[]>;
  /** 聪明钱池子(小写地址);不给就读 getAllSmartTags。 */
  pool?: ReadonlySet<string>;
  nowSec?: number;
}

const dayOf = (sec: number): string =>
  new Date(sec * 1000).toISOString().slice(0, 10);

export function readSettleRiskRun(db: DB): SettleRiskRun | null {
  try {
    const row = db
      .prepare("SELECT value FROM config WHERE key = ?")
      .get(SETTLE_RISK_RUN_KEY) as { value: string } | undefined;
    return row ? (JSON.parse(row.value) as SettleRiskRun) : null;
  } catch {
    return null;
  }
}

export async function runSettleRisk(
  db: DB,
  deps: SettleRiskDeps = {},
): Promise<SettleRiskRun> {
  const startedAt = deps.nowSec ?? Math.floor(Date.now() / 1000);
  const R = SETTLE_RISK_RULES;
  const scope = readScope(db);
  const settled = readSettledMarkets(db);
  const rates = readCategoryRates(db, settled);

  const prevExit = new Map(
    (
      db
        .prepare(
          "SELECT condition_id, exit_ratio, exit_at, out_usd0, out_usd1 FROM settle_risk",
        )
        .all() as {
        condition_id: string;
        exit_ratio: number | null;
        exit_at: number | null;
        out_usd0: number | null;
        out_usd1: number | null;
      }[]
    ).map((r) => [r.condition_id, r]),
  );

  // 退出深度:读过的 6 小时内沿用;这一轮按最久没读的先读,最多 60 个。
  const due = scope
    .filter((m) => m.token0 && m.price != null)
    .filter((m) => {
      const p = prevExit.get(m.condition_id);
      return p?.exit_at == null || startedAt - p.exit_at >= R.exit.freshSec;
    })
    .sort(
      (a, b) =>
        (prevExit.get(a.condition_id)?.exit_at ?? 0) -
        (prevExit.get(b.condition_id)?.exit_at ?? 0),
    )
    .slice(0, R.exit.readsPerRound);
  const loadBook = deps.fetchBook ?? fetchBook;
  const loadHolders =
    deps.fetchHolders ?? ((cid: string) => fetchMarketHolders(cid));
  const fresh = new Map<
    string,
    { ratio: number | null; out: [number, number] }
  >();
  const pool =
    deps.pool ??
    new Set([...getAllSmartTags(db).keys()].map((a) => a.toLowerCase()));
  let exitFailed = 0;
  await mapLimit(due, 3, async (m) => {
    try {
      const [book, groups] = await Promise.all([
        loadBook(m.token0!),
        loadHolders(m.condition_id),
      ]);
      fresh.set(m.condition_id, {
        ratio: exitDepthRatio(book, groups, m.token0!, m.price!),
        out: outsideValue(groups, m.token0!, pool),
      });
    } catch {
      exitFailed += 1;
    }
  });

  const clarifyCount = db.prepare(
    `SELECT COUNT(*) AS n FROM market_clarifications
      WHERE condition_id = ? AND visible_at IS NOT NULL`,
  );
  const watch = db.prepare(
    "SELECT phase FROM settlement_watch WHERE condition_id = ?",
  );
  const upsert = db.prepare(
    `INSERT INTO settle_risk (condition_id, version, tier, score, f_clarify, f_dispute, f_category,
       f_time, f_exit, reasons, exit_ratio, exit_at, lead_side, lead_price, computed_at, out_usd0, out_usd1)
     VALUES (@cid, @version, @tier, @score, @clarify, @dispute, @category, @time, @exit, @reasons,
       @exitRatio, @exitAt, @leadSide, @leadPrice, @at, @out0, @out1)
     ON CONFLICT(condition_id) DO UPDATE SET version = excluded.version, tier = excluded.tier,
       score = excluded.score, f_clarify = excluded.f_clarify, f_dispute = excluded.f_dispute,
       f_category = excluded.f_category, f_time = excluded.f_time, f_exit = excluded.f_exit,
       reasons = excluded.reasons, exit_ratio = excluded.exit_ratio, exit_at = excluded.exit_at,
       out_usd0 = excluded.out_usd0, out_usd1 = excluded.out_usd1,
       lead_side = excluded.lead_side, lead_price = excluded.lead_price,
       computed_at = excluded.computed_at`,
  );
  const daily = db.prepare(
    `INSERT INTO settle_risk_day (day, condition_id, version, tier, score, f_clarify, f_dispute,
       f_category, f_time, f_exit, lead_side, lead_price, computed_at)
     VALUES (@day, @cid, @version, @tier, @score, @clarify, @dispute, @category, @time, @exit,
       @leadSide, @leadPrice, @at)
     ON CONFLICT(day, condition_id) DO UPDATE SET version = excluded.version, tier = excluded.tier,
       score = excluded.score, f_clarify = excluded.f_clarify, f_dispute = excluded.f_dispute,
       f_category = excluded.f_category, f_time = excluded.f_time, f_exit = excluded.f_exit,
       lead_side = excluded.lead_side, lead_price = excluded.lead_price,
       computed_at = excluded.computed_at`,
  );

  const tally = { high: 0, mid: 0, low: 0 };
  const day = dayOf(startedAt);
  db.transaction(() => {
    const keep = new Set<string>();
    for (const m of scope) {
      keep.add(m.condition_id);
      const phase = (watch.get(m.condition_id) as { phase: string } | undefined)
        ?.phase;
      const disputed =
        phase === "challenged" ||
        phase === "disputed" ||
        (m.uma_status != null &&
          ["challenged", "disputed"].includes(phaseOf(m.uma_status)));
      const cat = categoryRatio(rates, m.category);
      let exitRatio: number | null;
      let exitAt: number | null;
      let out0: number | null;
      let out1: number | null;
      const read = fresh.get(m.condition_id);
      if (read) {
        exitRatio = read.ratio;
        exitAt = startedAt;
        [out0, out1] = read.out;
      } else {
        const p = prevExit.get(m.condition_id);
        exitRatio = p?.exit_ratio ?? null;
        exitAt = p?.exit_at ?? null;
        out0 = p?.out_usd0 ?? null;
        out1 = p?.out_usd1 ?? null;
      }
      const r = scoreSettleRisk({
        clarifications: (clarifyCount.get(m.condition_id) as { n: number }).n,
        disputed,
        categoryRatio: cat.ratio,
        categoryName: m.category,
        categoryMarkets: cat.markets,
        secsToEnd: m.end_ts == null ? null : m.end_ts - startedAt,
        exitRatio,
      });
      tally[r.tier] += 1;
      const lead = m.price == null ? null : m.price >= 0.5 ? 0 : 1;
      const params = {
        cid: m.condition_id,
        version: R.version,
        tier: r.tier,
        score: r.score,
        clarify: r.factors.clarify,
        dispute: r.factors.dispute ? 1 : 0,
        category: r.factors.category,
        time: r.factors.time,
        exit: r.factors.exit,
        reasons: JSON.stringify(r.reasons),
        exitRatio,
        exitAt,
        out0,
        out1,
        leadSide: lead,
        leadPrice: m.price == null ? null : lead === 0 ? m.price : 1 - m.price,
        at: startedAt,
        day,
      };
      upsert.run(params);
      daily.run(params);
    }
    // 只留这一轮的范围:掉出前 500、结算了的市场不再挂着旧档位。
    if (scope.length > 0) {
      for (const r of db
        .prepare("SELECT condition_id FROM settle_risk")
        .all() as { condition_id: string }[]) {
        if (!keep.has(r.condition_id)) {
          db.prepare("DELETE FROM settle_risk WHERE condition_id = ?").run(
            r.condition_id,
          );
        }
      }
    }
  })();

  const run: SettleRiskRun = {
    startedAt,
    finishedAt: Math.floor(Date.now() / 1000),
    markets: scope.length,
    ...tally,
    exitRead: fresh.size,
    exitFailed,
    error: null,
  };
  db.prepare(
    "INSERT INTO config(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  ).run(SETTLE_RISK_RUN_KEY, JSON.stringify(run));
  return run;
}

/** 引擎每轮一行日志。 */
export function settleRiskLogLine(r: SettleRiskRun): string {
  return (
    `[settle-risk] ${r.markets} markets (high ${r.high}, mid ${r.mid}, low ${r.low}), ` +
    `exit depth read ${r.exitRead}` +
    (r.exitFailed > 0 ? `, ${r.exitFailed} failed` : "") +
    `, ${r.finishedAt - r.startedAt}s`
  );
}

export function pruneSettleRisk(db: DB, nowSec: number): number {
  const cutoff = dayOf(nowSec - SETTLE_RISK_DAY_KEEP_DAYS * 86_400);
  return db.prepare("DELETE FROM settle_risk_day WHERE day < ?").run(cutoff)
    .changes;
}

// ---------------------------------------------------------------- 读

export interface StoredSettleRisk {
  conditionId: string;
  tier: SettleRiskTier;
  score: number;
  reasons: SettleRiskReason[];
  computedAt: number;
}

export function readSettleRisk(
  db: DB,
  conditionId: string,
): StoredSettleRisk | null {
  const r = db
    .prepare(
      "SELECT condition_id, tier, score, reasons, computed_at FROM settle_risk WHERE condition_id = ?",
    )
    .get(conditionId) as
    | {
        condition_id: string;
        tier: string;
        score: number;
        reasons: string;
        computed_at: number;
      }
    | undefined;
  if (!r) return null;
  let reasons: SettleRiskReason[] = [];
  try {
    reasons = JSON.parse(r.reasons) as SettleRiskReason[];
  } catch {
    reasons = [];
  }
  return {
    conditionId: r.condition_id,
    tier: r.tier === "high" ? "high" : r.tier === "mid" ? "mid" : "low",
    score: r.score,
    reasons,
    computedAt: r.computed_at,
  };
}

/** 只给公开出口用:开关关着时永远是 null。 */
export function readPublicSettleRisk(
  db: DB,
  conditionId: string,
): StoredSettleRisk | null {
  return getSettleRiskPublic(db) ? readSettleRisk(db, conditionId) : null;
}

export interface BacktestTier {
  tier: SettleRiskTier;
  markets: number;
  troubled: number;
  rate: number | null;
}

export interface SettleRiskBacktest {
  /** 回看的市场:打过分、现在读得到终局的。 */
  markets: number;
  troubled: number;
  baseRate: number | null;
  tiers: BacktestTier[];
  /** 出事的不到 30 个。 */
  thin: boolean;
  /** 高档出事比例 ÷ 基准;算不出是 null。 */
  highLift: number | null;
  /** 出事的原因各占几个(一个市场可能占几样)。 */
  causes: { contested: number; lateClarify: number; leadLost: number };
  /** 现在这一轮三档各几个市场。 */
  current: { high: number; mid: number; low: number };
  run: SettleRiskRun | null;
}

export function readSettleRiskBacktest(db: DB): SettleRiskBacktest {
  const R = SETTLE_RISK_RULES.backtest;
  const settled = readSettledMarkets(db);
  const lastRow = db.prepare(
    `SELECT day, tier, lead_side, lead_price FROM settle_risk_day
      WHERE condition_id = ? AND (? IS NULL OR day < ?)
      ORDER BY day DESC LIMIT 1`,
  );
  const lateClarify = db.prepare(
    `SELECT 1 FROM market_clarifications WHERE condition_id = ? AND visible_at IS NOT NULL
       AND visible_at >= ? AND visible_at <= ? LIMIT 1`,
  );
  const scored = new Set(
    (
      db.prepare("SELECT DISTINCT condition_id FROM settle_risk_day").all() as {
        condition_id: string;
      }[]
    ).map((r) => r.condition_id),
  );
  const tiers: Record<SettleRiskTier, { markets: number; troubled: number }> = {
    low: { markets: 0, troubled: 0 },
    mid: { markets: 0, troubled: 0 },
    high: { markets: 0, troubled: 0 },
  };
  const causes = { contested: 0, lateClarify: 0, leadLost: 0 };
  let markets = 0;
  let troubled = 0;
  for (const cid of scored) {
    const s = settled.get(cid);
    if (!s) continue;
    // 出事前一天:结算那天之前的最后一份打分;不知道哪天结的,取最后一份。
    const resolvedDay = s.resolvedAt != null ? dayOf(s.resolvedAt) : null;
    const row = (lastRow.get(cid, resolvedDay, resolvedDay) ??
      lastRow.get(cid, null, null)) as
      | {
          day: string;
          tier: string;
          lead_side: number | null;
          lead_price: number | null;
        }
      | undefined;
    if (!row) continue;
    const tier: SettleRiskTier =
      row.tier === "high" ? "high" : row.tier === "mid" ? "mid" : "low";
    const late =
      s.resolvedAt != null &&
      lateClarify.get(cid, s.resolvedAt - R.clarifyWindowSec, s.resolvedAt) !=
        null;
    const leadLost =
      row.lead_price != null &&
      row.lead_price >= R.leadPrice &&
      s.winner != null &&
      row.lead_side != null &&
      s.winner !== row.lead_side;
    const bad = s.contested || late || leadLost;
    markets += 1;
    tiers[tier].markets += 1;
    if (s.contested) causes.contested += 1;
    if (late) causes.lateClarify += 1;
    if (leadLost) causes.leadLost += 1;
    if (bad) {
      troubled += 1;
      tiers[tier].troubled += 1;
    }
  }
  const baseRate = markets > 0 ? troubled / markets : null;
  const tierRows = (["high", "mid", "low"] as const).map((t) => ({
    tier: t,
    markets: tiers[t].markets,
    troubled: tiers[t].troubled,
    rate: tiers[t].markets > 0 ? tiers[t].troubled / tiers[t].markets : null,
  }));
  const high = tierRows[0];
  const current = { high: 0, mid: 0, low: 0 };
  for (const r of db
    .prepare("SELECT tier, COUNT(*) AS n FROM settle_risk GROUP BY tier")
    .all() as { tier: string; n: number }[]) {
    if (r.tier === "high" || r.tier === "mid" || r.tier === "low") {
      current[r.tier] = r.n;
    }
  }
  return {
    markets,
    troubled,
    baseRate,
    tiers: tierRows,
    thin: troubled < R.minTroubled,
    highLift:
      high.rate != null && baseRate != null && baseRate > 0
        ? high.rate / baseRate
        : null,
    causes,
    current,
    run: readSettleRiskRun(db),
  };
}

/** 公开开关的判据:样本够、高档出事比例至少是基准的两倍。 */
export function settleRiskPublicGate(b: SettleRiskBacktest): {
  verdict: "ready" | "wait" | "thin";
  text: string;
} {
  const pct = (v: number | null) =>
    v == null ? "—" : `${(v * 100).toFixed(1)}%`;
  if (b.thin) {
    return {
      verdict: "thin",
      text: `回看样本不足：出事的市场 ${b.troubled} 个，要 ${SETTLE_RISK_RULES.backtest.minTroubled} 个`,
    };
  }
  const lift = b.highLift;
  if (lift != null && lift >= 2) {
    return {
      verdict: "ready",
      text: `高档出事比例 ${pct(b.tiers[0].rate)}，是基准 ${pct(b.baseRate)} 的 ${lift.toFixed(1)} 倍`,
    };
  }
  return {
    verdict: "wait",
    text: `高档出事比例 ${pct(b.tiers[0].rate)}，基准 ${pct(b.baseRate)}，还不到两倍`,
  };
}

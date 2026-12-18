import type { DB } from "./db";
import { categoriesFor } from "./eventCategory";
import { parseFeeSchedule } from "./fees";
import {
  gammaJsonArray,
  gammaNumber,
  getEventCategories,
  parseGammaTs,
} from "./gamma";
import {
  gammaPages,
  isRow,
  type GammaFetcher,
  type GammaParams,
  type GammaRow,
} from "./gammaClient";
import { parseSlug } from "./updown/slugs";

// 全市场快照(Coinglass 方向第一期,2026-11-10)。
//
// 每 5 分钟把 gamma `/markets/keyset` 按 24h 成交从大到小的前 1,000 个开着的市场读一遍
// (10 页,每页 100 行、约 640 KB),存成两样东西:
//
//   - market_latest:每个市场最新的一行,宽表。以后的总表、榜单、热力图、日历都读它,
//     访客刷新不会多打一次上游。一天没再进前 1,000 的市场从这张表里删掉。
//   - series_market_5m:每个市场每轮一行的紧凑历史(价格、价差、流动性、累计成交),
//     留 14 天,由 lib/seriesRollup.ts 卷成小时线和日线。表为什么长这样见
//     lib/seriesSchema.ts。
//
// 口径:
//   - 价格是 gamma 的 `outcomePrices[0]`(第一个结果的展示价);没有时退到
//     `lastTradePrice`。涨跌字段是价格差(0.32 就是 32 个百分点),上游没给就是 null,
//     不是 0(2026-11-06、11-10 两次探测都看到有的行缺其中一个)。
//   - 成交存的是累计值(`volumeNum`),小时成交由两个时刻的累计值相减得到。
//   - 事件一级的未平仓量(`events[0].openInterest`)跟着市场行免费带回来;单个市场的
//     未平仓量要另问 /v2/oi,不在这里。
//   - 2 小时内就到期的短周期盘(5 分钟、15 分钟、整点涨跌盘)只进 market_latest,不进
//     字典、不存历史:它们一天换两三千个,每个只活几分钟到一小时,存下来的全是只有
//     一两个点的市场,字典一年多长三百多 MB。判定见 isShortWindow。
//
// 只是展示和研究读数:不写 alerts,不进战绩、评分、信号总线和任何推送。

export const SWEEP_STEP_SEC = 300;
export const SWEEP_PAGE_SIZE = 100;
export const SWEEP_MAX_PAGES = 10;
/** 一轮最多读多少个市场。 */
export const SWEEP_MARKETS = SWEEP_PAGE_SIZE * SWEEP_MAX_PAGES;
/** 一轮读上游最多花这么久;超了就停在读到的那几页,记成不完整。 */
export const SWEEP_BUDGET_MS = 150_000;
/** 上游计量标签(运营页的计量表按它分)。 */
export const SWEEP_LABEL = "marketSnapshot";
/** market_latest 里一个市场这么久没再进前 1,000 就删掉。 */
export const LATEST_KEEP_SEC = 24 * 3600;
/** 「2 小时内到期」的线。 */
export const SHORT_WINDOW_MAX_SEC = 2 * 3600;
/** 价格和价差存成万分之一的整数。 */
export const PRICE_SCALE = 10_000;
/** 一个写事务里放多少个市场;事务之间让出事件循环。 */
const WRITE_CHUNK = 250;
/** 一轮最多补查多少个事件的分类(gamma /events 一次 20 个)。 */
export const CATEGORY_LOOKUPS_PER_SWEEP = 40;
/** 页面读 market_latest 时,「这一轮里见到的」放宽到两轮:正在写的那一轮不会让表缺一截。 */
export const LATEST_FRESH_SEC = 2 * SWEEP_STEP_SEC + 60;

// 不带 closed:/markets/keyset 默认只回开着的(lib/gammaClient.ts 文件头,2026-11-04、
// 11-10 实测)。显式写 closed=false 没有在线上验过,不赌;万一哪天默认变了,下面读行时
// 把 closed 的行丢掉,这一轮读到的市场数会明显变少,运营页上看得出来。
const SWEEP_PARAMS: GammaParams = {
  order: "volume24hr",
  ascending: false,
};

const CID_RE = /^0x[0-9a-f]{64}$/;
const TOKEN_RE = /^[0-9]{1,80}$/;

const tokenId = (v: unknown): string | null => {
  const s = typeof v === "number" ? String(v) : v;
  return typeof s === "string" && TOKEN_RE.test(s) ? s : null;
};

export const sweepSlot = (sec: number): number =>
  Math.floor(sec / SWEEP_STEP_SEC) * SWEEP_STEP_SEC;

// ---------------------------------------------------------------- 一行

/** gamma 市场行里这里用得到的字段。null = 上游没给或认不出,不是 0。 */
export interface SnapshotRow {
  conditionId: string;
  slug: string | null;
  title: string | null;
  eventSlug: string | null;
  eventTitle: string | null;
  seriesSlug: string | null;
  outcome0: string | null;
  outcome1: string | null;
  /** 第一个结果的价格,0–1。 */
  price: number | null;
  price1: number | null;
  lastTrade: number | null;
  bid: number | null;
  ask: number | null;
  spread: number | null;
  /** 第一个结果价格的变化(价格差):1 小时、24 小时、7 天。 */
  ch1h: number | null;
  ch24h: number | null;
  ch7d: number | null;
  vol24: number | null;
  vol1w: number | null;
  vol1m: number | null;
  /** 累计成交(美元)。 */
  volTotal: number | null;
  liq: number | null;
  /** 所属事件的未平仓量、24h 成交、流动性(事件里所有市场合计)。 */
  eventOi: number | null;
  eventVol24: number | null;
  eventLiq: number | null;
  endTs: number | null;
  /** 开赛或窗口开始的时刻(gameStartTime,没有时 eventStartTime)。 */
  startTs: number | null;
  negRisk: boolean;
  accepting: boolean;
  shortWindow: boolean;
  feesEnabled: boolean;
  feeRate: number | null;
  feeExponent: number | null;
  feeType: string | null;
  /**
   * UMA 结算进度:"proposed" / "disputed" / "resolved";"" = 还没有人提交结果;
   * null = 这一行看不出来。
   */
  umaStatus: string | null;
  /** 两个结果在 CLOB 上的 token id(十进制的数字串);认不出是 null。尾盘那条循环拿它读盘口。 */
  token0: string | null;
  token1: string | null;
  /**
   * 开没开持仓奖励(gamma 的 holdingRewardsEnabled,2026-12-11 在 PR 金丝雀上看到):
   * 拿着仓位每小时按中间价抽一次市值、按年化发奖励。null / 没有 = 这一行看不出来。
   */
  holdingRewards?: boolean | null;
  /**
   * gamma 自己的数字 id(行的 `id`)。market_latest.market_id 是本站字典(series_market)的 id,两者
   * 不是一回事:按 gamma id 对市场的地方(结算说明)要用这一列。认不出是 null。
   */
  gammaId?: number | null;
}

const text = (v: unknown): string | null =>
  typeof v === "string" && v.trim() !== "" ? v : null;
const nonNeg = (v: unknown): number | null => {
  const n = gammaNumber(v);
  return n != null && n >= 0 ? n : null;
};
const unitPrice = (v: unknown): number | null => {
  const n = gammaNumber(v);
  return n != null && n >= 0 && n <= 1 ? n : null;
};
const priceDiff = (v: unknown): number | null => {
  const n = gammaNumber(v);
  return n != null && n >= -1 && n <= 1 ? n : null;
};

/** 结算进度:单数字段优先;没有时取数组的最后一项,空数组是「还没人提交」。 */
export function umaStatusOf(row: GammaRow): string | null {
  const single = text(row.umaResolutionStatus);
  if (single) return single;
  const raw = row.umaResolutionStatuses;
  if (raw == null) return null;
  let arr: unknown = raw;
  if (typeof raw === "string") {
    try {
      arr = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!Array.isArray(arr) || !arr.every((x) => typeof x === "string")) {
    return null;
  }
  return arr.length === 0 ? "" : (arr[arr.length - 1] as string);
}

/**
 * 是不是 2 小时内到期的短周期盘。两条线,任一条中就算:
 *   - 事件 slug 或市场 slug 是 5 分钟 / 15 分钟涨跌盘的形状(`btc-updown-5m-<秒>`);
 *   - 市场行自己带 `eventStartTime`、没有 `gameStartTime`,而且窗口(endDate 减
 *     eventStartTime)大于 0、不超过 2 小时。整点涨跌盘走这一条。
 * 比赛盘带 `gameStartTime`,而且 endDate 就是开赛时刻(2026-11-10 实测),不会中。
 */
export function isShortWindow(o: {
  slug: string | null;
  eventSlug: string | null;
  hasGameStart: boolean;
  eventStartTs: number | null;
  endTs: number | null;
}): boolean {
  if (o.slug && parseSlug(o.slug)) return true;
  if (o.eventSlug && parseSlug(o.eventSlug)) return true;
  if (o.hasGameStart || o.eventStartTs == null || o.endTs == null) return false;
  const windowSec = o.endTs - o.eventStartTs;
  return windowSec > 0 && windowSec <= SHORT_WINDOW_MAX_SEC;
}

/** gamma 的一行市场 → SnapshotRow;没有合法的 conditionId 就是 null(这一行不要)。 */
export function parseSnapshotRow(row: GammaRow): SnapshotRow | null {
  const cid =
    typeof row.conditionId === "string" ? row.conditionId.toLowerCase() : "";
  if (!CID_RE.test(cid)) return null;

  const events = Array.isArray(row.events) ? row.events : [];
  const event: GammaRow = isRow(events[0]) ? events[0] : {};
  const outcomes = gammaJsonArray(row.outcomes);
  const prices = gammaJsonArray(row.outcomePrices);
  const tokens = gammaJsonArray(row.clobTokenIds);
  const lastTrade = unitPrice(row.lastTradePrice);
  const slug = text(row.slug);
  const eventSlug = text(event.slug);
  const endTs = parseGammaTs(text(row.endDate));
  const gameStartTs = parseGammaTs(text(row.gameStartTime));
  const eventStartTs = parseGammaTs(text(row.eventStartTime));
  const fee = parseFeeSchedule(row.feeSchedule);

  return {
    conditionId: cid,
    slug,
    title: text(row.question),
    eventSlug,
    eventTitle: text(event.title),
    seriesSlug: text(event.seriesSlug),
    outcome0: text(outcomes[0]),
    outcome1: text(outcomes[1]),
    price: unitPrice(prices[0]) ?? lastTrade,
    price1: unitPrice(prices[1]),
    lastTrade,
    bid: unitPrice(row.bestBid),
    ask: unitPrice(row.bestAsk),
    spread: unitPrice(row.spread),
    ch1h: priceDiff(row.oneHourPriceChange),
    ch24h: priceDiff(row.oneDayPriceChange),
    ch7d: priceDiff(row.oneWeekPriceChange),
    vol24: nonNeg(row.volume24hr),
    vol1w: nonNeg(row.volume1wk),
    vol1m: nonNeg(row.volume1mo),
    volTotal: nonNeg(row.volumeNum) ?? nonNeg(row.volume),
    liq: nonNeg(row.liquidityNum) ?? nonNeg(row.liquidity),
    eventOi: nonNeg(event.openInterest),
    eventVol24: nonNeg(event.volume24hr),
    eventLiq: nonNeg(event.liquidity),
    endTs,
    startTs: gameStartTs ?? eventStartTs,
    negRisk: row.negRisk === true,
    accepting: row.acceptingOrders !== false,
    shortWindow: isShortWindow({
      slug,
      eventSlug,
      hasGameStart: gameStartTs != null,
      eventStartTs,
      endTs,
    }),
    feesEnabled: row.feesEnabled === true,
    feeRate: fee?.rate ?? null,
    feeExponent: fee?.exponent ?? null,
    feeType: text(row.feeType),
    umaStatus: umaStatusOf(row),
    // 两个结果、两个 token 才对得上号;形状不对的不认。
    token0: tokens.length === 2 ? tokenId(tokens[0]) : null,
    token1: tokens.length === 2 ? tokenId(tokens[1]) : null,
    holdingRewards:
      typeof row.holdingRewardsEnabled === "boolean"
        ? row.holdingRewardsEnabled
        : null,
    gammaId: gammaIdOf(row.id),
  };
}

/** gamma 的 id:正整数,数字或数字串都认;别的是 null。 */
export function gammaIdOf(v: unknown): number | null {
  const n =
    typeof v === "number"
      ? v
      : typeof v === "string" && /^\d{1,15}$/.test(v.trim())
        ? Number(v.trim())
        : NaN;
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

/** 0–1 的价格 → 万分之一的整数;null 原样。 */
export const toPriceInt = (p: number | null): number | null =>
  p == null ? null : Math.round(p * PRICE_SCALE);
/** 美元 → 整美元;null 原样。 */
export const toDollars = (v: number | null): number | null =>
  v == null ? null : Math.round(v);

const yieldToLoop = (): Promise<void> =>
  new Promise((resolve) => setImmediate(resolve));
const errText = (e: unknown): string =>
  e instanceof Error ? e.message : String(e);

// ---------------------------------------------------------------- 读上游

export interface TopMarketsDeps {
  fetcher?: GammaFetcher;
  /** 两页之间让出事件循环;默认 setImmediate。 */
  pause?: () => Promise<void>;
  nowMs?: () => number;
  maxPages?: number;
  budgetMs?: number;
}

export interface TopMarketsRead {
  /** 读到的市场,按上游给的顺序(24h 成交从大到小),去过重。 */
  rows: SnapshotRow[];
  pages: number;
  /** 上游给了多少行(过滤、去重之前)。 */
  raw: number;
  /** 没有合法 conditionId、丢掉的行。 */
  unreadable: number;
  /** 已经关闭、丢掉的行(默认只回开着的,正常是 0)。 */
  closed: number;
  /** 和前面的页重复、丢掉的行(两页之间成交额在变,零星几个是正常的)。 */
  duplicates: number;
  /** 要读的页都读到了(或者上游的列表先到了头),而且不是空的。 */
  complete: boolean;
  error: string | null;
}

/**
 * 按 24h 成交从大到小翻 gamma 的市场列表,最多 maxPages 页。从不抛:翻到一半出错、
 * 超过时间预算,都带着已经读到的那几页回来(complete = false,error 说原因)。
 * 引擎的快照和上游金丝雀的探针读的是同一个函数。
 */
export async function readTopMarkets(
  deps: TopMarketsDeps = {},
): Promise<TopMarketsRead> {
  const nowMs = deps.nowMs ?? Date.now;
  const pause = deps.pause ?? yieldToLoop;
  const maxPages = deps.maxPages ?? SWEEP_MAX_PAGES;
  const budgetMs = deps.budgetMs ?? SWEEP_BUDGET_MS;
  const startedMs = nowMs();
  const out: TopMarketsRead = {
    rows: [],
    pages: 0,
    raw: 0,
    unreadable: 0,
    closed: 0,
    duplicates: 0,
    complete: false,
    error: null,
  };
  const seen = new Set<string>();
  let exhausted = false;
  try {
    for await (const step of gammaPages("markets", SWEEP_PARAMS, {
      label: SWEEP_LABEL,
      pageSize: SWEEP_PAGE_SIZE,
      maxPages,
      timeoutMs: 15_000,
      ...(deps.fetcher ? { fetcher: deps.fetcher } : {}),
    })) {
      out.pages++;
      out.raw += step.rows.length;
      for (const raw of step.rows) {
        if (raw.closed === true) {
          out.closed++;
          continue;
        }
        const row = parseSnapshotRow(raw);
        if (!row) {
          out.unreadable++;
          continue;
        }
        // 两页之间成交额在变,同一个市场可能出现两次:留排在前面的那一次。
        if (seen.has(row.conditionId)) {
          out.duplicates++;
          continue;
        }
        seen.add(row.conditionId);
        out.rows.push(row);
      }
      if (step.last) {
        exhausted = true;
        break;
      }
      if (out.pages < maxPages && nowMs() - startedMs > budgetMs) {
        out.error = `ran out of time after ${out.pages} page(s)`;
        break;
      }
      await pause();
    }
  } catch (e) {
    out.error = errText(e);
  }
  if (out.error == null && out.rows.length === 0) {
    out.error = "the list came back empty";
  }
  out.complete = out.error == null && (exhausted || out.pages >= maxPages);
  return out;
}

// ---------------------------------------------------------------- 一轮

export interface SweepDeps {
  nowSec?: () => number;
  nowMs?: () => number;
  fetcher?: GammaFetcher;
  /** 两页、两个写事务之间让出事件循环;默认 setImmediate。 */
  pause?: () => Promise<void>;
  maxPages?: number;
  budgetMs?: number;
}

export interface SweepResult {
  /** 这一轮记在哪个 5 分钟格上(unix 秒)。 */
  slot: number;
  /** 这个格已经有一轮完整的了,这次什么都没做。 */
  skipped: boolean;
  pages: number;
  /** 读到的市场(去重之后)。 */
  listed: number;
  /** 写进 series_market_5m 的行(不含短周期盘)。 */
  stored: number;
  shortWindow: number;
  /** 被丢掉的行:没有合法的 conditionId,或者已经关闭。 */
  unreadable: number;
  /** 字典里新登记的市场。 */
  newMarkets: number;
  /** 十页都读到了(或者上游的列表先到了头),而且不是空的。 */
  complete: boolean;
  error: string | null;
  ms: number;
}

interface DictRow {
  id: number;
  slug: string | null;
  title: string | null;
  eventSlug: string | null;
  outcome0: string | null;
  outcome1: string | null;
  endTs: number | null;
}

const LATEST_COLUMNS = [
  "condition_id",
  "market_id",
  "rank",
  "seen_at",
  "slug",
  "title",
  "event_slug",
  "event_title",
  "series_slug",
  "category",
  "subcategory",
  "outcome0",
  "outcome1",
  "price",
  "price1",
  "last_trade",
  "bid",
  "ask",
  "spread",
  "ch1h",
  "ch24h",
  "ch7d",
  "vol24",
  "vol1w",
  "vol1m",
  "vol_total",
  "liq",
  "event_oi",
  "event_vol24",
  "event_liq",
  "end_ts",
  "start_ts",
  "neg_risk",
  "accepting",
  "short_window",
  "fees_enabled",
  "fee_rate",
  "fee_exponent",
  "fee_type",
  "uma_status",
  "token0",
  "token1",
  "holding_rewards",
  "gamma_id",
] as const;

// 分类只在这一轮知道的时候才盖掉旧值:分类缓存还没有这个事件时,上一轮(或补查)写下
// 的分类留着。oi / oi_at 不在这张单子里,这里从不碰它们(逐小时未平仓量那条循环写);
// book_* 也不在(尾盘年化那条循环写,lib/tailBooks.ts)。
const LATEST_UPSERT = `
  INSERT INTO market_latest (${LATEST_COLUMNS.join(", ")})
  VALUES (${LATEST_COLUMNS.map(() => "?").join(", ")})
  ON CONFLICT(condition_id) DO UPDATE SET
    ${LATEST_COLUMNS.filter(
      (c) => c !== "condition_id" && c !== "category" && c !== "subcategory",
    )
      .map((c) => `${c} = excluded.${c}`)
      .join(", ")},
    category = COALESCE(excluded.category, market_latest.category),
    subcategory = CASE WHEN excluded.category IS NOT NULL
                       THEN excluded.subcategory
                       ELSE market_latest.subcategory END
`;

const flag = (b: boolean): number => (b ? 1 : 0);

/**
 * 读一轮、存一轮。从不抛:上游翻到一半出错,已经读到的那几页照样存下,这一轮记成不完整
 * (series_sweep.complete = 0,带上错误)。同一个 5 分钟格已经有完整的一轮就什么都不做;
 * 不完整的那一轮可以重跑,写入全是按主键覆盖的。
 */
export async function runMarketSweep(
  db: DB,
  deps: SweepDeps = {},
): Promise<SweepResult> {
  const clock = deps.nowSec ?? (() => Math.floor(Date.now() / 1000));
  const nowMs = deps.nowMs ?? Date.now;
  const pause = deps.pause ?? yieldToLoop;
  const maxPages = deps.maxPages ?? SWEEP_MAX_PAGES;
  const budgetMs = deps.budgetMs ?? SWEEP_BUDGET_MS;
  const startedAt = clock();
  const startedMs = nowMs();
  const slot = sweepSlot(startedAt);
  const result: SweepResult = {
    slot,
    skipped: false,
    pages: 0,
    listed: 0,
    stored: 0,
    shortWindow: 0,
    unreadable: 0,
    newMarkets: 0,
    complete: false,
    error: null,
    ms: 0,
  };

  const prior = db
    .prepare("SELECT complete FROM series_sweep WHERE ts = ?")
    .get(slot) as { complete: number } | undefined;
  if (prior?.complete === 1) {
    return { ...result, skipped: true, complete: true };
  }

  // ---- 读
  const read = await readTopMarkets({
    maxPages,
    budgetMs,
    nowMs,
    pause,
    ...(deps.fetcher ? { fetcher: deps.fetcher } : {}),
  });
  const rows = read.rows;
  result.pages = read.pages;
  result.unreadable = read.unreadable + read.closed;
  result.listed = rows.length;
  result.error = read.error;
  result.complete = read.complete;

  // ---- 存
  const now = clock();
  const cats = categoriesFor(
    db,
    rows.map((r) => r.eventSlug),
  );
  const selMarket = db.prepare(
    `SELECT id, slug, title, event_slug AS eventSlug, outcome0, outcome1, end_ts AS endTs
       FROM series_market WHERE condition_id = ?`,
  );
  const insMarket = db.prepare(
    `INSERT INTO series_market
       (condition_id, slug, title, event_slug, outcome0, outcome1, end_ts, first_seen, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const updMarket = db.prepare(
    `UPDATE series_market
        SET slug = ?, title = ?, event_slug = ?, outcome0 = ?, outcome1 = ?, end_ts = ?, updated_at = ?
      WHERE id = ?`,
  );
  const insPoint = db.prepare(
    `INSERT OR REPLACE INTO series_market_5m (ts, market_id, price, spread, liq, vol)
     VALUES (?, ?, ?, ?, ?, ?)`,
  );
  const upsertLatest = db.prepare(LATEST_UPSERT);

  /** 字典里这个市场的整数 id:没有就登记,名字、截止时刻变了就更新。 */
  const marketId = (r: SnapshotRow): number => {
    const known = selMarket.get(r.conditionId) as DictRow | undefined;
    if (!known) {
      result.newMarkets++;
      return Number(
        insMarket.run(
          r.conditionId,
          r.slug,
          r.title,
          r.eventSlug,
          r.outcome0,
          r.outcome1,
          r.endTs,
          now,
          now,
        ).lastInsertRowid,
      );
    }
    if (
      known.slug !== r.slug ||
      known.title !== r.title ||
      known.eventSlug !== r.eventSlug ||
      known.outcome0 !== r.outcome0 ||
      known.outcome1 !== r.outcome1 ||
      known.endTs !== r.endTs
    ) {
      updMarket.run(
        r.slug,
        r.title,
        r.eventSlug,
        r.outcome0,
        r.outcome1,
        r.endTs,
        now,
        known.id,
      );
    }
    return known.id;
  };

  const writeChunk = db.transaction((from: number, to: number) => {
    for (let i = from; i < to; i++) {
      const r = rows[i];
      let id: number | null = null;
      if (r.shortWindow) {
        result.shortWindow++;
      } else {
        id = marketId(r);
        insPoint.run(
          slot,
          id,
          toPriceInt(r.price),
          toPriceInt(r.spread),
          toDollars(r.liq),
          toDollars(r.volTotal),
        );
        result.stored++;
      }
      const cat = r.eventSlug ? cats[r.eventSlug] : undefined;
      const category = cat?.category || null;
      upsertLatest.run(
        r.conditionId,
        id,
        i + 1,
        now,
        r.slug,
        r.title,
        r.eventSlug,
        r.eventTitle,
        r.seriesSlug,
        category,
        category ? cat?.subcategory || null : null,
        r.outcome0,
        r.outcome1,
        r.price,
        r.price1,
        r.lastTrade,
        r.bid,
        r.ask,
        r.spread,
        r.ch1h,
        r.ch24h,
        r.ch7d,
        r.vol24,
        r.vol1w,
        r.vol1m,
        r.volTotal,
        r.liq,
        r.eventOi,
        r.eventVol24,
        r.eventLiq,
        r.endTs,
        r.startTs,
        flag(r.negRisk),
        flag(r.accepting),
        flag(r.shortWindow),
        flag(r.feesEnabled),
        r.feeRate,
        r.feeExponent,
        r.feeType,
        r.umaStatus,
        r.token0,
        r.token1,
        r.holdingRewards == null ? null : flag(r.holdingRewards),
        r.gammaId ?? null,
      );
    }
  });

  try {
    for (let i = 0; i < rows.length; i += WRITE_CHUNK) {
      // 一个事务回滚了,它里面数的那几个数也退回去。
      const before = {
        stored: result.stored,
        shortWindow: result.shortWindow,
        newMarkets: result.newMarkets,
      };
      try {
        writeChunk(i, Math.min(i + WRITE_CHUNK, rows.length));
      } catch (e) {
        Object.assign(result, before);
        throw e;
      }
      await pause();
    }
    db.prepare("DELETE FROM market_latest WHERE seen_at < ?").run(
      now - LATEST_KEEP_SEC,
    );
  } catch (e) {
    // 写到一半出错(磁盘满、库被锁到超时):这一轮不算完整,留给下一轮。
    result.complete = false;
    result.error = result.error ?? `write failed: ${errText(e)}`;
  }

  result.ms = Math.max(0, nowMs() - startedMs);
  try {
    db.prepare(
      `INSERT OR REPLACE INTO series_sweep
         (ts, started_at, ms, pages, listed, stored, complete, error)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      slot,
      startedAt,
      result.ms,
      result.pages,
      result.listed,
      result.stored,
      flag(result.complete),
      result.error ? result.error.slice(0, 300) : null,
    );
  } catch (e) {
    result.complete = false;
    result.error = result.error ?? `write failed: ${errText(e)}`;
  }
  return result;
}

/** 引擎日志里的一行。 */
export function sweepLogLine(r: SweepResult): string {
  const at = new Date(r.slot * 1000).toISOString().slice(11, 16);
  if (r.skipped) return `[snapshot] ${at} already stored`;
  const body =
    `${r.listed} markets in ${r.pages} page(s) · ${r.stored} stored` +
    (r.shortWindow > 0 ? ` · ${r.shortWindow} short-window skipped` : "") +
    (r.newMarkets > 0 ? ` · ${r.newMarkets} new` : "") +
    ` · ${r.ms} ms`;
  return r.complete
    ? `[snapshot] ${at}: ${body}`
    : `[snapshot] ${at} INCOMPLETE (${r.error ?? "unknown"}): ${body}`;
}

// ---------------------------------------------------------------- 分类补查

export interface CategoryFillDeps {
  nowSec?: () => number;
  limit?: number;
  /** 默认 lib/gamma.ts 的 getEventCategories(查上游并写 event_category 缓存)。 */
  lookup?: typeof getEventCategories;
}

// 短周期盘一个窗口一个事件(一天两三千个),但同一个系列(series_slug,比如
// btc-up-or-down-5m)的分类都一样:每个系列只拿一个事件去查一次,记在进程内存里,之后
// 这个系列的新窗口直接套用。重启后每个系列再查一次。
const seriesCategory = new Map<
  string,
  { category: string | null; subcategory: string | null }
>();

/** 只在测试里用:清掉系列分类的进程内缓存。 */
export function resetSeriesCategoryCache(): void {
  seriesCategory.clear();
}

/**
 * 这一轮见到的事件里,分类缓存还没有的,按成交排名从前往后补查最多 limit 个,查到的写回
 * market_latest。新库第一小时把常驻的几百个事件补完,之后每轮只有新出现的事件。
 * 短周期盘按系列补(见上)。asked 是这次问了上游几个事件,learned 是几个事件 / 系列
 * 写上了分类。
 */
export async function fillSweepCategories(
  db: DB,
  deps: CategoryFillDeps = {},
): Promise<{ asked: number; learned: number }> {
  const now = (deps.nowSec ?? (() => Math.floor(Date.now() / 1000)))();
  const limit = deps.limit ?? CATEGORY_LOOKUPS_PER_SWEEP;
  const lookup = deps.lookup ?? getEventCategories;
  const fresh = now - LATEST_FRESH_SEC;
  let asked = 0;
  let learned = 0;

  // ---- 普通市场:按事件
  const missing = (
    db
      .prepare(
        `SELECT l.event_slug AS slug, MIN(l.rank) AS best
           FROM market_latest l
           LEFT JOIN event_category ec ON ec.event_slug = l.event_slug
          WHERE l.seen_at >= ? AND l.short_window = 0
            AND l.event_slug IS NOT NULL AND ec.event_slug IS NULL
          GROUP BY l.event_slug
          ORDER BY best
          LIMIT ?`,
      )
      .all(fresh, limit) as { slug: string }[]
  ).map((r) => r.slug);
  if (missing.length > 0) {
    asked += missing.length;
    const found = await lookup(db, missing);
    const setCat = db.prepare(
      "UPDATE market_latest SET category = ?, subcategory = ? WHERE event_slug = ?",
    );
    db.transaction(() => {
      for (const slug of missing) {
        const cat = found[slug];
        if (!cat?.category) continue;
        setCat.run(cat.category, cat.subcategory || null, slug);
        learned++;
      }
    })();
  }

  // ---- 短周期盘:按系列
  const series = db
    .prepare(
      `SELECT series_slug AS series, MIN(event_slug) AS slug
         FROM market_latest
        WHERE seen_at >= ? AND short_window = 1 AND category IS NULL
          AND series_slug IS NOT NULL AND event_slug IS NOT NULL
        GROUP BY series_slug`,
    )
    .all(fresh) as { series: string; slug: string }[];
  const toAsk = series
    .filter((r) => !seriesCategory.has(r.series))
    .slice(0, Math.max(0, limit - asked));
  if (toAsk.length > 0) {
    asked += toAsk.length;
    const slugs = toAsk.map((r) => r.slug);
    const found = await lookup(db, slugs);
    // 上游没答上来的事件 lookup 也给一个空分类;只有缓存里真写下了的才算查过。
    const cached = categoriesFor(db, slugs);
    for (const r of toAsk) {
      if (!(r.slug in cached)) continue;
      seriesCategory.set(r.series, {
        category: found[r.slug]?.category || null,
        subcategory: found[r.slug]?.subcategory || null,
      });
    }
  }
  const setSeries = db.prepare(
    `UPDATE market_latest SET category = ?, subcategory = ?
      WHERE series_slug = ? AND short_window = 1 AND category IS NULL`,
  );
  db.transaction(() => {
    for (const r of series) {
      const cat = seriesCategory.get(r.series);
      if (!cat?.category) continue;
      setSeries.run(cat.category, cat.subcategory, r.series);
      learned++;
    }
  })();
  return { asked, learned };
}

import type { DB } from "./db";
import {
  REASON_LABEL,
  VERDICT_LABEL,
  VERDICTS,
  type Verdict,
  type VerdictReason,
} from "./followVerdictLabels";
import { VERDICT_KEEP_DAYS } from "./followVerdictSchema";
export {
  REASON_LABEL,
  VERDICT_LABEL,
  VERDICTS,
  type Verdict,
  type VerdictReason,
} from "./followVerdictLabels";
export {
  initializeFollowVerdictSchema,
  VERDICT_KEEP_DAYS,
} from "./followVerdictSchema";
import { detectHedgeLeg } from "./hedgeLegs";
import {
  closedBy,
  marketCloseTs,
  readCloseMeta,
  returnPerDollar,
  type FollowRow,
} from "./orders/followReport";
import {
  FOLLOW_PROBE_USD,
  QUOTE_WAIT_MS,
  takeAsks,
  type BookReading,
  type OrderQuoteReader,
} from "./orders/quotes";
import { logSwitch, onOff } from "./switchLog";
import { readFeeRates, type FollowVerdict } from "./walletFollow";

// 跟单结论（Y21，T9）。每条大额、聪明钱的买入提醒（和推送模式下的合单首发）在入库后不久读一次
// 盘口，给一句结论：可跟、贵了、别追，或不评。结论存进 follow_verdicts，结算后按「在记录的卖一价
// 买入、拿到结算」判对错，四种结论都记账。这一版只在 /alerts 和 /manage 显示：不进推送、不进战绩
// 页、不进存证链、不进对外接口的字段，也不进提醒的参数摘要（lib/paramsDigest.ts）。
//
// 规则 v1（JUDGE_ORDER 是判的顺序，judgeVerdict 是唯一实现，页面和文档引的都是这里的常量）：
//
//   不评   读不到盘口（没读到或者卖盘空），或者门槛还没定，或者同类提醒 90 天里不到 30 个市场
//   别追   追价超过上限，或卖一价 ≥ 97¢，或钱包「跑得快」「不赚钱」，或结算风险高（T12 之前没有）
//   贵了   不是别追，追价超过下限
//   可跟   追价不超过下限，且钱包「跟得上」，或钱包样本不足但同类提醒 90 天「5 分钟后跟」的净回报为正
//   不评   上面都不是（钱包样本不足、同类回报不为正）
//
// 追价 = 卖一价 − 鲸鱼成交均价，按 0.1¢ 取整。两个门槛（下限、上限）不拍脑袋：从过去 90 天的提醒
// 里按「5 分钟后的价 − 鲸鱼价」分桶，看「5 分钟后买入、拿到结算」扣吃单费的净回报（deriveThresholds）。
// 第一次凑够 30 个市场时算一次，写进 config follow_verdict_v1 冻结；之后不再改，要改就升 v2，两版
// 的战绩分开记（follow_verdicts.version）。门槛定下来之前所有结论都是「不评」。

export const FOLLOW_VERDICT_VERSION = 1;
/** 卖一价到这个价及以上一律别追：剩下的回报太薄。 */
export const VERDICT_MAX_ASK = 0.97;
/** 同类提醒和门槛推导都要至少这么多个已结算的市场。 */
export const VERDICT_MIN_MARKETS = 30;
/** 门槛推导里，一个追价桶至少这么多个市场才拿来判。 */
export const VERDICT_BUCKET_MIN_MARKETS = 10;
/** 同类提醒和门槛推导回看多少天。 */
export const VERDICT_WINDOW_DAYS = 90;
/** 「5 分钟后跟」：用提醒的 price_5m。 */
export const VERDICT_FOLLOW_DELAY_SEC = 300;
/** 只给这么新的提醒下结论（秒）：再晚读到的盘口已经不是读者看到提醒时的盘口。 */
export const VERDICT_FRESH_SEC = 10 * 60;
/** 门槛没定时，隔多久再试着推导一次（秒）。 */
export const VERDICT_DERIVE_EVERY_SEC = 6 * 3600;
/** 同类回报在一个进程里复用多久（秒）。 */
export const VERDICT_COHORT_CACHE_SEC = 10 * 60;

export const THRESHOLDS_KEY = "follow_verdict_v1";
export const DERIVE_LAST_KEY = "follow_verdict_derive_last";

/** 追价分桶（分）：[lo, hi]，lo 不含、hi 含；第一桶是「不贵」（≤ 0）。 */
export const CHASE_BUCKETS: readonly (readonly [number, number])[] = [
  [-Infinity, 0],
  [0, 1],
  [1, 2],
  [2, 3],
  [3, 4],
  [4, 5],
  [5, 7],
  [7, 10],
  [10, 15],
  [15, Infinity],
];

export interface VerdictThresholds {
  version: number;
  /** 追价下限（分）：不超过它才可能「可跟」。 */
  lower: number;
  /** 追价上限（分）：超过它「别追」。 */
  upper: number;
  derivedAt: number;
  rows: number;
  markets: number;
  /** 整体「5 分钟后跟」每 1 美元的净回报。 */
  overall: number;
  buckets: ChaseBucket[];
}

export interface ChaseBucket {
  /** 分；JSON 里 ±Infinity 写成 null。 */
  lo: number | null;
  hi: number | null;
  n: number;
  markets: number;
  ret: number | null;
}

export interface CohortStat {
  n: number;
  markets: number;
  /** 每 1 美元净回报；没有样本是 null。 */
  ret: number | null;
  lo: number | null;
  hi: number | null;
}

export type SettleRisk = "low" | "mid" | "high";

export interface VerdictInput {
  /** 卖一价；读不到或卖盘空是 null。 */
  ask: number | null;
  /** 鲸鱼成交均价。 */
  vwap: number;
  /** wallet_follow_scores 的结论；没有这一行是 null（当样本不足）。 */
  wallet: FollowVerdict | null;
  cohort: CohortStat | null;
  /** 结算风险（T12）；没有是 null。 */
  risk: SettleRisk | null;
  thresholds: Pick<VerdictThresholds, "lower" | "upper"> | null;
}

export interface VerdictResult {
  verdict: Verdict;
  reasons: VerdictReason[];
  chaseCents: number | null;
}

/** 追价（分），按 0.1¢ 取整。 */
export function chaseCentsOf(ask: number, vwap: number): number {
  return Math.round((ask - vwap) * 1000) / 10;
}

/** 规则 v1。纯函数。 */
export function judgeVerdict(input: VerdictInput): VerdictResult {
  const { ask, vwap, wallet, cohort, risk, thresholds } = input;
  if (ask == null || !(ask > 0 && ask <= 1) || !(vwap > 0 && vwap <= 1)) {
    return { verdict: "none", reasons: ["no_book"], chaseCents: null };
  }
  const chase = chaseCentsOf(ask, vwap);
  if (!thresholds) {
    return { verdict: "none", reasons: ["no_thresholds"], chaseCents: chase };
  }
  if (!cohort || cohort.markets < VERDICT_MIN_MARKETS || cohort.ret == null) {
    return { verdict: "none", reasons: ["cohort_thin"], chaseCents: chase };
  }
  const avoid: VerdictReason[] = [];
  if (chase > thresholds.upper) avoid.push("chase_over_upper");
  if (ask >= VERDICT_MAX_ASK) avoid.push("ask_high");
  if (wallet === "runsAway") avoid.push("wallet_runs_away");
  if (wallet === "unprofitable") avoid.push("wallet_unprofitable");
  if (risk === "high") avoid.push("risk_high");
  if (avoid.length > 0) {
    return { verdict: "avoid", reasons: avoid, chaseCents: chase };
  }
  if (chase > thresholds.lower) {
    return {
      verdict: "pricey",
      reasons: ["chase_over_lower"],
      chaseCents: chase,
    };
  }
  if (wallet === "followable") {
    return {
      verdict: "follow",
      reasons: ["wallet_followable"],
      chaseCents: chase,
    };
  }
  if (cohort.ret > 0) {
    return {
      verdict: "follow",
      reasons: ["cohort_positive"],
      chaseCents: chase,
    };
  }
  return {
    verdict: "none",
    reasons: ["cohort_not_positive"],
    chaseCents: chase,
  };
}

// ---------------------------------------------------------------------------
// 均值和按市场聚簇的区间

export interface ClusterItem {
  cluster: string;
  v: number;
}

/**
 * 均值和 95% 区间，标准误按市场聚簇（同一市场的几条是同一次结算的副本）：
 * var = G/(G−1) · Σ_g (Σ_{i∈g} (v_i − mean))² / n²。不到 2 个市场时没有区间。
 */
export function clusteredMean(items: readonly ClusterItem[]): CohortStat {
  const n = items.length;
  if (n === 0) return { n: 0, markets: 0, ret: null, lo: null, hi: null };
  let sum = 0;
  for (const it of items) sum += it.v;
  const mean = sum / n;
  const resid = new Map<string, number>();
  for (const it of items) {
    const k = it.cluster.toLowerCase();
    resid.set(k, (resid.get(k) ?? 0) + (it.v - mean));
  }
  const g = resid.size;
  if (g < 2) return { n, markets: g, ret: mean, lo: null, hi: null };
  let ss = 0;
  for (const s of resid.values()) ss += s * s;
  const se = Math.sqrt(((g / (g - 1)) * ss) / (n * n));
  return {
    n,
    markets: g,
    ret: mean,
    lo: mean - 1.96 * se,
    hi: mean + 1.96 * se,
  };
}

// ---------------------------------------------------------------------------
// 同类提醒的 90 天读数（门槛推导和「同类回报」共用）

export interface CohortRow {
  type: "large" | "smart";
  conditionId: string;
  /** 鲸鱼成交价。 */
  price: number;
  /** 5 分钟后的价。 */
  entry: number;
  resolution: number;
  feeRate: number;
}

const COHORT_SQL = `SELECT a.type,
              CASE WHEN json_valid(a.payload)
                   THEN json_extract(a.payload, '$.conditionId', '$.side', '$.price',
                                     '$.slug', '$.eventSlug')
              END AS j,
              a.created_at, o.price_5m, o.resolution_price
         FROM alerts a
         JOIN alert_outcomes o ON o.alert_id = a.id
        WHERE a.created_at >= ? AND a.created_at <= ?
          AND +a.type IN ('large', 'smart')
          AND o.resolved = 1
          AND o.price_5m IS NOT NULL
          AND o.resolution_price IS NOT NULL`;

const validPrice = (p: unknown): p is number =>
  typeof p === "number" && Number.isFinite(p) && p > 0 && p <= 1;
const strOrNull = (v: unknown): string | null =>
  typeof v === "string" && v !== "" ? v : null;

/**
 * 窗口里已结算、有 5 分钟价的大额和聪明钱买入。吃单费率不知道的、到第 5 分钟市场已经停止交易的
 * 不要（同 lib/walletFollow.ts 的做法）。
 */
export function readCohortRows(
  db: DB,
  nowSec: number,
  windowDays: number = VERDICT_WINDOW_DAYS,
): CohortRow[] {
  const raw = db
    .prepare(COHORT_SQL)
    .all(nowSec - windowDays * 86_400, nowSec) as {
    type: string;
    j: string | null;
    created_at: number;
    price_5m: number;
    resolution_price: number;
  }[];
  const pre: (CohortRow & { follow: FollowRow })[] = [];
  for (const r of raw) {
    let v: unknown[] | null = null;
    try {
      v = r.j == null ? null : (JSON.parse(r.j) as unknown[]);
    } catch {
      v = null;
    }
    if (!Array.isArray(v)) continue;
    const [conditionId, side, price, slug, eventSlug] = v;
    if (typeof conditionId !== "string" || side !== "BUY") continue;
    if (!validPrice(price) || !validPrice(r.price_5m)) continue;
    if (r.type !== "large" && r.type !== "smart") continue;
    pre.push({
      type: r.type,
      conditionId,
      price,
      entry: r.price_5m,
      resolution: r.resolution_price,
      feeRate: 0,
      follow: {
        conditionId,
        price,
        createdAt: r.created_at,
        marks: {
          "1m": null,
          "5m": r.price_5m,
          "10m": null,
          "15m": null,
          "1h": null,
          "24h": null,
        },
        resolved: true,
        resolutionPrice: r.resolution_price,
        closeTs: marketCloseTs({
          slug: strOrNull(slug),
          eventSlug: strOrNull(eventSlug),
        }),
      },
    });
  }
  const metas = readCloseMeta(
    db,
    pre.filter((r) => r.follow.closeTs == null).map((r) => r.conditionId),
  );
  for (const r of pre) {
    if (r.follow.closeTs == null) {
      r.follow.closeTs = marketCloseTs({
        meta: metas.get(r.conditionId) ?? null,
      });
    }
  }
  const fees = readFeeRates(
    db,
    pre.map((r) => r.conditionId),
  );
  const out: CohortRow[] = [];
  for (const r of pre) {
    const fee = fees.get(r.conditionId);
    if (fee == null) continue;
    if (closedBy(r.follow, VERDICT_FOLLOW_DELAY_SEC)) continue;
    out.push({
      type: r.type,
      conditionId: r.conditionId,
      price: r.price,
      entry: r.entry,
      resolution: r.resolution,
      feeRate: fee,
    });
  }
  return out;
}

/** 5 分钟后按 entry 买入、拿到结算、扣吃单费的每 1 美元回报（同 walletFollow.netReturn）。 */
export const followNet = (r: CohortRow): number =>
  returnPerDollar(r.entry, r.resolution) - r.feeRate * (1 - r.entry);

/** 一类提醒（合单算大额）的同类回报。 */
export function cohortStat(
  rows: readonly CohortRow[],
  type: "large" | "smart",
): CohortStat {
  return clusteredMean(
    rows
      .filter((r) => r.type === type)
      .map((r) => ({ cluster: r.conditionId, v: followNet(r) })),
  );
}

const bucketOf = (chase: number): number =>
  CHASE_BUCKETS.findIndex(([lo, hi]) => chase > lo && chase <= hi);

const finiteOrNull = (x: number): number | null =>
  Number.isFinite(x) ? x : null;

export type DeriveResult =
  | { ok: true; thresholds: VerdictThresholds }
  | { ok: false; reason: "thin"; rows: number; markets: number };

/**
 * 两个门槛的推导（规格 T9「两个门槛怎么定」）。行 = 大额和聪明钱两类合在一起，追价 = 5 分钟后的价
 * − 鲸鱼价（分，0.1¢ 取整），回报 = followNet。
 *
 *   上限：追价从小到大，第一个样本够（≥ 10 个市场）、平均回报 < 0 的桶，取它的下沿；都不转负就取
 *         最后一个有上沿的桶的上沿（15¢）。
 *   下限：从第一桶起，连续样本够、平均回报 ≥ 整体平均的桶，取最后一个的上沿，且不超过上限；第一桶
 *         就不满足时取 0（只有不贵的才可能「可跟」）。
 *
 * 一共不到 30 个市场时不推导。
 */
export function deriveThresholds(
  rows: readonly CohortRow[],
  nowSec: number,
): DeriveResult {
  const all = clusteredMean(
    rows.map((r) => ({ cluster: r.conditionId, v: followNet(r) })),
  );
  if (all.markets < VERDICT_MIN_MARKETS || all.ret == null) {
    return { ok: false, reason: "thin", rows: all.n, markets: all.markets };
  }
  const groups: ClusterItem[][] = CHASE_BUCKETS.map(() => []);
  for (const r of rows) {
    const i = bucketOf(chaseCentsOf(r.entry, r.price));
    if (i >= 0) groups[i].push({ cluster: r.conditionId, v: followNet(r) });
  }
  const stats = groups.map((g) => clusteredMean(g));
  const buckets: ChaseBucket[] = CHASE_BUCKETS.map(([lo, hi], i) => ({
    lo: finiteOrNull(lo),
    hi: finiteOrNull(hi),
    n: stats[i].n,
    markets: stats[i].markets,
    ret: stats[i].ret,
  }));
  const enough = (i: number) =>
    stats[i].markets >= VERDICT_BUCKET_MIN_MARKETS && stats[i].ret != null;
  const lastFiniteHi = CHASE_BUCKETS[CHASE_BUCKETS.length - 2][1];
  let upper = lastFiniteHi;
  for (let i = 0; i < CHASE_BUCKETS.length; i++) {
    if (enough(i) && (stats[i].ret as number) < 0) {
      upper = Math.max(0, CHASE_BUCKETS[i][0]);
      break;
    }
  }
  let lower = 0;
  for (let i = 0; i < CHASE_BUCKETS.length; i++) {
    if (!enough(i) || (stats[i].ret as number) < all.ret) break;
    const hi = CHASE_BUCKETS[i][1];
    if (!Number.isFinite(hi) || hi > upper) break;
    lower = Math.max(0, hi);
  }
  return {
    ok: true,
    thresholds: {
      version: FOLLOW_VERDICT_VERSION,
      lower,
      upper,
      derivedAt: nowSec,
      rows: all.n,
      markets: all.markets,
      overall: all.ret,
      buckets,
    },
  };
}

function readJson<T>(db: DB, key: string): T | null {
  const row = db.prepare("SELECT value FROM config WHERE key = ?").get(key) as
    | { value: string | null }
    | undefined;
  if (!row?.value) return null;
  try {
    return JSON.parse(row.value) as T;
  } catch {
    return null;
  }
}

function writeJson(db: DB, key: string, value: unknown): void {
  db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run(
    key,
    JSON.stringify(value),
  );
}

/** 冻结的 v1 门槛；没定是 null。 */
export function readThresholds(db: DB): VerdictThresholds | null {
  const t = readJson<VerdictThresholds>(db, THRESHOLDS_KEY);
  return t &&
    t.version === FOLLOW_VERDICT_VERSION &&
    Number.isFinite(t.lower) &&
    Number.isFinite(t.upper)
    ? t
    : null;
}

export interface DeriveAttempt {
  at: number;
  ok: boolean;
  rows: number;
  markets: number;
}

export function readDeriveAttempt(db: DB): DeriveAttempt | null {
  return readJson<DeriveAttempt>(db, DERIVE_LAST_KEY);
}

/**
 * 门槛定了就返回；没定、离上一次尝试满 6 小时就推导一次，凑够了写进 config 冻结。冻结以后这里不再
 * 改它（INSERT 之前再读一次：两个进程不会各写一份不同的）。
 */
export function ensureThresholds(
  db: DB,
  nowSec: number,
  rows?: readonly CohortRow[],
): VerdictThresholds | null {
  const have = readThresholds(db);
  if (have) return have;
  const last = readDeriveAttempt(db);
  if (last && nowSec - last.at < VERDICT_DERIVE_EVERY_SEC) return null;
  const r = deriveThresholds(rows ?? readCohortRows(db, nowSec), nowSec);
  return db.transaction(() => {
    const again = readThresholds(db);
    if (again) return again;
    if (r.ok) {
      writeJson(db, THRESHOLDS_KEY, r.thresholds);
      writeJson(db, DERIVE_LAST_KEY, {
        at: nowSec,
        ok: true,
        rows: r.thresholds.rows,
        markets: r.thresholds.markets,
      } satisfies DeriveAttempt);
      return r.thresholds;
    }
    writeJson(db, DERIVE_LAST_KEY, {
      at: nowSec,
      ok: false,
      rows: r.rows,
      markets: r.markets,
    } satisfies DeriveAttempt);
    return null;
  })();
}

// ---------------------------------------------------------------------------
// 表

export type VerdictKind = "large" | "smart" | "order";

export interface VerdictCandidate {
  subject: string;
  kind: VerdictKind;
  alertId: number | null;
  rootId: number | null;
  conditionId: string;
  asset: string;
  wallet: string | null;
  vwap: number;
  outcomeIndex: number | null;
  ts: number;
}

interface AlertCandRow {
  id: number;
  type: string;
  created_at: number;
  j: string | null;
}

/** 新的大额、聪明钱提醒（还没有 v1 结论的）。卖出、缺字段的在 skip 里。 */
export function readAlertCandidates(
  db: DB,
  nowSec: number,
  skip: ReadonlySet<string>,
): VerdictCandidate[] {
  const rows = db
    .prepare(
      `SELECT a.id, a.type, a.created_at,
              CASE WHEN json_valid(a.payload)
                   THEN json_extract(a.payload, '$.conditionId', '$.side', '$.price',
                                     '$.asset', '$.proxyWallet', '$.outcomeIndex', '$.timestamp')
              END AS j
         FROM alerts a
         LEFT JOIN follow_verdicts v ON v.subject = 'alert:' || a.id AND v.version = ?
        WHERE a.created_at >= ? AND +a.type IN ('large', 'smart') AND v.id IS NULL
        ORDER BY a.created_at DESC
        LIMIT 200`,
    )
    .all(FOLLOW_VERDICT_VERSION, nowSec - VERDICT_FRESH_SEC) as AlertCandRow[];
  const out: VerdictCandidate[] = [];
  for (const r of rows) {
    const subject = `alert:${r.id}`;
    if (skip.has(subject)) continue;
    let v: unknown[] | null = null;
    try {
      v = r.j == null ? null : (JSON.parse(r.j) as unknown[]);
    } catch {
      v = null;
    }
    const [conditionId, side, price, asset, wallet, outcomeIndex, ts] =
      Array.isArray(v) ? v : [];
    if (
      side !== "BUY" ||
      typeof conditionId !== "string" ||
      typeof asset !== "string" ||
      !validPrice(price)
    ) {
      continue;
    }
    out.push({
      subject,
      kind: r.type === "smart" ? "smart" : "large",
      alertId: r.id,
      rootId: null,
      conditionId,
      asset,
      wallet: typeof wallet === "string" ? wallet.toLowerCase() : null,
      vwap: price,
      outcomeIndex: typeof outcomeIndex === "number" ? outcomeIndex : null,
      ts: typeof ts === "number" ? ts : r.created_at,
    });
  }
  return out;
}

/** 推送模式（live）的买入合单首发，还没有 v1 结论的。影子模式（推送关着）的合单不评。 */
export function readOrderCandidates(
  db: DB,
  nowSec: number,
  skip: ReadonlySet<string>,
): VerdictCandidate[] {
  const rows = db
    .prepare(
      `SELECT e.root_id, e.created_at, o.condition_id, o.asset, o.wallet, o.usd, o.shares,
              o.outcome_index
         FROM order_events e
         JOIN orders o ON o.id = e.order_id
         LEFT JOIN follow_verdicts v ON v.subject = 'order:' || e.root_id AND v.version = ?
        WHERE e.created_at >= ? AND e.kind = 'open' AND e.mode = 'live'
          AND o.side = 'BUY' AND v.id IS NULL
        ORDER BY e.created_at DESC
        LIMIT 100`,
    )
    .all(FOLLOW_VERDICT_VERSION, nowSec - VERDICT_FRESH_SEC) as {
    root_id: number;
    created_at: number;
    condition_id: string;
    asset: string;
    wallet: string;
    usd: number;
    shares: number;
    outcome_index: number | null;
  }[];
  const out: VerdictCandidate[] = [];
  for (const r of rows) {
    const subject = `order:${r.root_id}`;
    if (skip.has(subject)) continue;
    const vwap = r.shares > 0 ? r.usd / r.shares : NaN;
    if (!validPrice(vwap)) continue;
    out.push({
      subject,
      kind: "order",
      alertId: null,
      rootId: r.root_id,
      conditionId: r.condition_id,
      asset: r.asset,
      wallet: r.wallet ? r.wallet.toLowerCase() : null,
      vwap,
      outcomeIndex: r.outcome_index,
      ts: r.created_at,
    });
  }
  return out;
}

/** 合单首发的 post 读数（lib/orders/quotes.ts）：ok 的拿来用，排着的等，失败的当读不到。 */
type PostQuote =
  | { kind: "ok"; ask: number | null; ask100: number | null }
  | { kind: "pending" }
  | { kind: "failed" }
  | { kind: "missing" };

function readPostQuote(db: DB, rootId: number): PostQuote {
  const row = db
    .prepare(
      `SELECT status, best_ask, ask_100 FROM order_quotes
        WHERE root_id = ? AND kind = 'post' ORDER BY id LIMIT 1`,
    )
    .get(rootId) as
    | { status: string; best_ask: number | null; ask_100: number | null }
    | undefined;
  if (!row) return { kind: "missing" };
  if (row.status === "pending") return { kind: "pending" };
  if (row.status !== "ok") return { kind: "failed" };
  return { kind: "ok", ask: row.best_ask, ask100: row.ask_100 };
}

/** 卖一价和按卖盘吃 100 美元的均价；卖盘不够吃 100 美元时后者是 null。 */
export function askOf(reading: BookReading | null): {
  ask: number | null;
  ask100: number | null;
} {
  if (!reading || reading.status !== "ok" || reading.asks.length === 0) {
    return { ask: null, ask100: null };
  }
  const ask = reading.asks[0].price;
  const taken = takeAsks(reading.asks, FOLLOW_PROBE_USD);
  let usd = 0;
  let shares = 0;
  for (const t of taken) {
    usd += t.size * t.price;
    shares += t.size;
  }
  const ask100 =
    shares > 0 && usd >= FOLLOW_PROBE_USD - 1e-6 ? usd / shares : null;
  return { ask, ask100 };
}

function walletVerdictOf(db: DB, wallet: string | null): FollowVerdict | null {
  if (!wallet) return null;
  const row = db
    .prepare("SELECT verdict FROM wallet_follow_scores WHERE wallet = ?")
    .get(wallet) as { verdict: string } | undefined;
  const v = row?.verdict;
  return v === "followable" ||
    v === "runsAway" ||
    v === "unprofitable" ||
    v === "thin"
    ? v
    : null;
}

export interface VerdictRow {
  candidate: VerdictCandidate;
  result: VerdictResult;
  ask: number | null;
  ask100: number | null;
  walletVerdict: FollowVerdict | null;
  cohortRet: number | null;
  feeRate: number | null;
}

export function writeVerdict(db: DB, row: VerdictRow, nowSec: number): boolean {
  const c = row.candidate;
  const r = db
    .prepare(
      `INSERT OR IGNORE INTO follow_verdicts
         (subject, version, kind, alert_id, root_id, condition_id, asset, wallet, verdict, reasons,
          ask, ask_100, vwap, chase_cents, wallet_verdict, cohort_ret, fee_rate, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      c.subject,
      FOLLOW_VERDICT_VERSION,
      c.kind,
      c.alertId,
      c.rootId,
      c.conditionId,
      c.asset,
      c.wallet,
      row.result.verdict,
      JSON.stringify(row.result.reasons),
      row.ask,
      row.ask100,
      c.vwap,
      row.result.chaseCents,
      row.walletVerdict,
      row.cohortRet,
      row.feeRate,
      nowSec,
    );
  return r.changes > 0;
}

export interface VerdictPassResult {
  candidates: number;
  written: number;
  deferred: number;
  skipped: number;
  byVerdict: Record<Verdict, number>;
  thresholds: boolean;
}

/**
 * 一轮：给新提醒下结论。盘口读数走自己的 OrderQuoteReader（每轮最多 8 次，同一个代币 30 秒内复用），
 * 预算用完的留到下一轮，过了 10 分钟还没读到就不评了（不写行）。对冲腿（lib/hedgeLegs.ts）和卖出
 * 不评，记在进程内的 skip 里不再问。
 */
export class FollowVerdictPass {
  private readonly skip = new Set<string>();
  private cohort: { at: number; large: CohortStat; smart: CohortStat } | null =
    null;

  constructor(
    private readonly db: DB,
    private readonly reader: OrderQuoteReader,
    private readonly opts: {
      risk?: (c: VerdictCandidate) => SettleRisk | null;
      waitMs?: number;
    } = {},
  ) {}

  private cohorts(nowSec: number, rows?: readonly CohortRow[]) {
    if (this.cohort && nowSec - this.cohort.at < VERDICT_COHORT_CACHE_SEC) {
      return this.cohort;
    }
    const all = rows ?? readCohortRows(this.db, nowSec);
    this.cohort = {
      at: nowSec,
      large: cohortStat(all, "large"),
      smart: cohortStat(all, "smart"),
    };
    return this.cohort;
  }

  async run(nowSec: number): Promise<VerdictPassResult> {
    const out: VerdictPassResult = {
      candidates: 0,
      written: 0,
      deferred: 0,
      skipped: 0,
      byVerdict: { follow: 0, pricey: 0, avoid: 0, none: 0 },
      thresholds: false,
    };
    const cands = [
      ...readOrderCandidates(this.db, nowSec, this.skip),
      ...readAlertCandidates(this.db, nowSec, this.skip),
    ];
    out.candidates = cands.length;
    if (cands.length === 0) return out;
    // 对冲腿不评。
    const live: VerdictCandidate[] = [];
    for (const c of cands) {
      if (c.kind !== "order" && c.wallet && c.outcomeIndex != null) {
        let hedge = null;
        try {
          hedge = detectHedgeLeg(this.db, {
            alertId: c.alertId ?? undefined,
            wallet: c.wallet,
            conditionId: c.conditionId,
            outcomeIndex: c.outcomeIndex,
            ts: c.ts,
          });
        } catch {
          hedge = null;
        }
        if (hedge) {
          this.skip.add(c.subject);
          out.skipped++;
          continue;
        }
      }
      live.push(c);
    }
    if (live.length === 0) return out;
    let rows: CohortRow[] | undefined;
    if (!this.cohort || nowSec - this.cohort.at >= VERDICT_COHORT_CACHE_SEC) {
      rows = readCohortRows(this.db, nowSec);
    }
    const thresholds = ensureThresholds(this.db, nowSec, rows);
    out.thresholds = thresholds != null;
    const cohorts = this.cohorts(nowSec, rows);
    const fees = readFeeRates(
      this.db,
      live.map((c) => c.conditionId),
    );
    this.reader.beginRound(nowSec);
    const waitMs = this.opts.waitMs ?? QUOTE_WAIT_MS;
    const quotes = await Promise.all(
      live.map(async (c) => {
        if (c.kind === "order" && c.rootId != null) {
          const q = readPostQuote(this.db, c.rootId);
          if (q.kind === "ok") return { ask: q.ask, ask100: q.ask100 };
          if (q.kind === "pending") return "defer" as const;
          if (q.kind === "failed") return { ask: null, ask100: null };
        }
        const reading = await this.reader.read(c.asset, nowSec, waitMs);
        if (!reading) return "defer" as const;
        return askOf(reading);
      }),
    );
    for (let i = 0; i < live.length; i++) {
      const c = live[i];
      const q = quotes[i];
      if (q === "defer") {
        out.deferred++;
        continue;
      }
      const cohort = c.kind === "smart" ? cohorts.smart : cohorts.large;
      const walletVerdict = walletVerdictOf(this.db, c.wallet);
      const result = judgeVerdict({
        ask: q.ask,
        vwap: c.vwap,
        wallet: walletVerdict,
        cohort,
        risk: this.opts.risk ? this.opts.risk(c) : null,
        thresholds,
      });
      const wrote = writeVerdict(
        this.db,
        {
          candidate: c,
          result,
          ask: q.ask,
          ask100: q.ask100,
          walletVerdict,
          cohortRet: cohort.ret,
          feeRate: fees.get(c.conditionId) ?? null,
        },
        nowSec,
      );
      if (wrote) {
        out.written++;
        out.byVerdict[result.verdict]++;
      }
    }
    if (this.skip.size > 5_000) this.skip.clear();
    return out;
  }

  /**
   * 结论进推送（T10，config verdict_push 开着时）：提醒循环在发 Telegram 之前给这一组买入下结论，按
   * 这一组的均价比。和循环共用一个读取器（每轮 8 次的预算、30 秒的复用）；预算用完、读不到盘口、门槛
   * 没定、对冲腿都返回 null，这条推送就不带那一行，之后由循环照常补结论。只读门槛，不在这里推导。
   */
  async judgeGroup(
    g: GroupInput,
    nowSec: number,
  ): Promise<GroupVerdict | null> {
    if (g.wallet) {
      try {
        if (
          detectHedgeLeg(this.db, {
            wallet: g.wallet,
            conditionId: g.conditionId,
            outcomeIndex: g.outcomeIndex,
            ts: g.ts,
          })
        ) {
          return null;
        }
      } catch {
        // 查不了对冲腿就照常判。
      }
    }
    const thresholds = readThresholds(this.db);
    if (!thresholds) return null;
    const reading = await this.reader.read(
      g.asset,
      nowSec,
      this.opts.waitMs ?? QUOTE_WAIT_MS,
    );
    if (!reading) return null;
    const { ask, ask100 } = askOf(reading);
    if (ask == null) return null;
    const cohorts = this.cohorts(nowSec);
    const cohort = g.kind === "smart" ? cohorts.smart : cohorts.large;
    const walletVerdict = walletVerdictOf(this.db, g.wallet);
    const risk = this.opts.risk
      ? this.opts.risk({
          subject: "",
          kind: g.kind,
          alertId: null,
          rootId: null,
          conditionId: g.conditionId,
          asset: g.asset,
          wallet: g.wallet,
          vwap: g.vwap,
          outcomeIndex: g.outcomeIndex,
          ts: g.ts,
        })
      : null;
    const result = judgeVerdict({
      ask,
      vwap: g.vwap,
      wallet: walletVerdict,
      cohort,
      risk,
      thresholds,
    });
    return {
      group: g,
      ask,
      ask100,
      walletVerdict,
      cohort,
      risk,
      thresholds,
      feeRate:
        readFeeRates(this.db, [g.conditionId]).get(g.conditionId) ?? null,
      result,
    };
  }

  /**
   * 推送前下的结论落表：这一组每一笔成交各一行（subject 是它的提醒编号），读数用推送前那一次，追价按
   * 那一笔自己的成交价算。之后循环看到已有结论就不再读。
   */
  recordGroup(
    j: GroupVerdict,
    fills: readonly { alertId: number; price: number }[],
    nowSec: number,
  ): number {
    let n = 0;
    for (const f of fills) {
      const result = judgeVerdict({
        ask: j.ask,
        vwap: f.price,
        wallet: j.walletVerdict,
        cohort: j.cohort,
        risk: j.risk,
        thresholds: j.thresholds,
      });
      const wrote = writeVerdict(
        this.db,
        {
          candidate: {
            subject: `alert:${f.alertId}`,
            kind: j.group.kind,
            alertId: f.alertId,
            rootId: null,
            conditionId: j.group.conditionId,
            asset: j.group.asset,
            wallet: j.group.wallet,
            vwap: f.price,
            outcomeIndex: j.group.outcomeIndex,
            ts: j.group.ts,
          },
          result,
          ask: j.ask,
          ask100: j.ask100,
          walletVerdict: j.walletVerdict,
          cohortRet: j.cohort.ret,
          feeRate: j.feeRate,
        },
        nowSec,
      );
      if (wrote) n++;
    }
    return n;
  }
}

/** 推送前要判的一组买入（同一个钱包、同一个代币）。 */
export interface GroupInput {
  kind: "large" | "smart";
  conditionId: string;
  asset: string;
  wallet: string | null;
  outcomeIndex: number;
  ts: number;
  /** 这一组的均价。 */
  vwap: number;
}

export interface GroupVerdict {
  group: GroupInput;
  ask: number;
  ask100: number | null;
  walletVerdict: FollowVerdict | null;
  cohort: CohortStat;
  risk: SettleRisk | null;
  thresholds: VerdictThresholds;
  feeRate: number | null;
  result: VerdictResult;
}

// ---------------------------------------------------------------------------
// 结论进推送（T10）

export const VERDICT_PUSH_KEY = "verdict_push";

/** 推送里带不带「跟单参考」一行（/manage 的开关，默认关）。 */
export function getVerdictPush(db: DB): boolean {
  try {
    const row = db
      .prepare("SELECT value FROM config WHERE key = ?")
      .get(VERDICT_PUSH_KEY) as { value: string } | undefined;
    return row?.value === "1";
  } catch {
    return false;
  }
}

export function setVerdictPush(db: DB, on: boolean): void {
  logSwitch(db, "verdict_push", onOff(getVerdictPush(db)), onOff(on));
  db.prepare(
    "INSERT INTO config(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  ).run(VERDICT_PUSH_KEY, on ? "1" : "0");
}

const tenth = (c: number): string => {
  const a = Math.abs(c);
  return Number.isInteger(a) ? String(a) : a.toFixed(1);
};

/**
 * 推送里的那一行：「🧭 跟单参考：可跟 · 现价比鲸鱼均价贵 1¢」。只陈述档位和读数，不写「建议买入」。
 * 不评不出这一行。
 */
export function verdictPushLine(v: {
  verdict: Verdict;
  chaseCents: number | null;
}): string | null {
  if (v.verdict === "none") return null;
  const head = `🧭 跟单参考：${VERDICT_LABEL[v.verdict]}`;
  const c = v.chaseCents;
  if (c == null) return head;
  const diff =
    c > 0
      ? `现价比鲸鱼均价贵 ${tenth(c)}¢`
      : c < 0
        ? `现价比鲸鱼均价便宜 ${tenth(c)}¢`
        : "现价与鲸鱼均价持平";
  return `${head} · ${diff}`;
}

/** 一个 subject（alert:id、order:rootId）的 v1 结论。表不存在时是 null。 */
export function readSubjectVerdict(
  db: DB,
  subject: string,
): AlertVerdict | null {
  try {
    const r = db
      .prepare(
        `SELECT verdict, reasons, ask, vwap, chase_cents FROM follow_verdicts
          WHERE subject = ? AND version = ?`,
      )
      .get(subject, FOLLOW_VERDICT_VERSION) as
      | {
          verdict: string;
          reasons: string | null;
          ask: number | null;
          vwap: number;
          chase_cents: number | null;
        }
      | undefined;
    if (!r || !isVerdict(r.verdict)) return null;
    return {
      verdict: r.verdict,
      reasons: parseReasons(r.reasons),
      ask: r.ask,
      vwap: r.vwap,
      chaseCents: r.chase_cents,
    };
  } catch {
    return null;
  }
}

/** 推送开关开着时，这条链根消息的那一行；没有结论、不评、开关关着都是 undefined。 */
export function orderVerdictLine(db: DB, rootId: number): string | undefined {
  if (!getVerdictPush(db)) return undefined;
  const v = readSubjectVerdict(db, `order:${rootId}`);
  return (v && verdictPushLine(v)) ?? undefined;
}

// ---------------------------------------------------------------------------
// 结算记账和清理

/** 在记录的卖一价买入、拿到结算的每 1 美元回报（扣吃单费，费率不知道按 0）。 */
export function settledReturn(
  ask: number | null,
  resolution: number,
  feeRate: number | null,
): number | null {
  if (!validPrice(ask)) return null;
  return returnPerDollar(ask, resolution) - (feeRate ?? 0) * (1 - ask);
}

/**
 * 给已结算的结论补 won、ret。提醒读 alert_outcomes（直接按已结算的连，不会被一批迟迟不结算的老行
 * 挡住）；合单读这条链里任意一笔有提醒的成交的结算价（同一个代币），没有再看 order_outcomes。
 */
export function settleFollowVerdicts(db: DB, nowSec: number): number {
  const alerts = db
    .prepare(
      `SELECT v.id, v.ask, v.fee_rate, o.resolution_price AS p
         FROM follow_verdicts v
         JOIN alert_outcomes o ON o.alert_id = v.alert_id
        WHERE v.settled_at IS NULL AND v.kind != 'order'
          AND o.resolved = 1 AND o.resolution_price IS NOT NULL
        LIMIT 5000`,
    )
    .all() as {
    id: number;
    ask: number | null;
    fee_rate: number | null;
    p: number;
  }[];
  const orders = db
    .prepare(
      `SELECT id, root_id, ask, fee_rate FROM follow_verdicts
        WHERE settled_at IS NULL AND kind = 'order' AND root_id IS NOT NULL
        LIMIT 2000`,
    )
    .all() as {
    id: number;
    root_id: number;
    ask: number | null;
    fee_rate: number | null;
  }[];
  const byOrder = db.prepare(
    `SELECT o.resolution_price AS p
       FROM order_fills f
       JOIN alerts a ON a.type IN ('large', 'smart') AND a.dedup_key = f.dedup_key
       JOIN alert_outcomes o ON o.alert_id = a.id
      WHERE f.root_id = ? AND o.resolved = 1 AND o.resolution_price IS NOT NULL
      LIMIT 1`,
  );
  const byOrderOutcome = db.prepare(
    `SELECT resolution_price AS p FROM order_outcomes
      WHERE order_id = ? AND resolved = 1 AND resolution_price IS NOT NULL`,
  );
  const upd = db.prepare(
    "UPDATE follow_verdicts SET settled_at = ?, won = ?, ret = ? WHERE id = ? AND settled_at IS NULL",
  );
  const settle = (
    r: { id: number; ask: number | null; fee_rate: number | null },
    p: number,
  ): number => {
    if (!Number.isFinite(p)) return 0;
    const won = p > 0.5 ? 1 : p < 0.5 ? 0 : null;
    return upd.run(nowSec, won, settledReturn(r.ask, p, r.fee_rate), r.id)
      .changes;
  };
  let n = 0;
  db.transaction(() => {
    for (const r of alerts) n += settle(r, r.p);
    for (const r of orders) {
      const row =
        (byOrder.get(r.root_id) as { p: number } | undefined) ??
        (byOrderOutcome.get(r.root_id) as { p: number } | undefined);
      if (row) n += settle(r, row.p);
    }
  })();
  return n;
}

export function pruneFollowVerdicts(db: DB, nowSec: number): number {
  return db
    .prepare("DELETE FROM follow_verdicts WHERE created_at < ?")
    .run(nowSec - VERDICT_KEEP_DAYS * 86_400).changes;
}

// ---------------------------------------------------------------------------
// 读：提醒页的标签、管理页的战绩卡

export interface AlertVerdict {
  verdict: Verdict;
  reasons: VerdictReason[];
  ask: number | null;
  vwap: number;
  chaseCents: number | null;
}

const parseReasons = (s: string | null): VerdictReason[] => {
  try {
    const v = s ? (JSON.parse(s) as unknown) : [];
    return Array.isArray(v)
      ? (v.filter(
          (x) => typeof x === "string" && x in REASON_LABEL,
        ) as VerdictReason[])
      : [];
  } catch {
    return [];
  }
};

const isVerdict = (v: unknown): v is Verdict =>
  typeof v === "string" && (VERDICTS as readonly string[]).includes(v);

/** 按提醒 id 读 v1 结论（/api/alerts）。表不存在时抛，调用方兜。 */
export function readAlertVerdicts(
  db: DB,
  alertIds: readonly number[],
): Map<number, AlertVerdict> {
  const out = new Map<number, AlertVerdict>();
  const ids = [...new Set(alertIds)];
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500);
    const rows = db
      .prepare(
        `SELECT alert_id, verdict, reasons, ask, vwap, chase_cents FROM follow_verdicts
          WHERE version = ? AND subject IN (${chunk.map(() => "?").join(", ")})`,
      )
      .all(FOLLOW_VERDICT_VERSION, ...chunk.map((id) => `alert:${id}`)) as {
      alert_id: number;
      verdict: string;
      reasons: string | null;
      ask: number | null;
      vwap: number;
      chase_cents: number | null;
    }[];
    for (const r of rows) {
      if (!isVerdict(r.verdict)) continue;
      out.set(r.alert_id, {
        verdict: r.verdict,
        reasons: parseReasons(r.reasons),
        ask: r.ask,
        vwap: r.vwap,
        chaseCents: r.chase_cents,
      });
    }
  }
  return out;
}

export interface VerdictGroup {
  verdict: Verdict;
  /** 下过的结论数（含没结算的）。 */
  total: number;
  settled: number;
  markets: number;
  /** 已结算、结算价不是 0.5 的里面押中的比例。 */
  winRate: number | null;
  /** 有卖一价的已结算行的平均每 1 美元回报，和按市场聚簇的区间。 */
  ret: CohortStat;
  /** 市场不到 30 个。 */
  thin: boolean;
}

export interface VerdictRecord {
  version: number;
  thresholds: VerdictThresholds | null;
  lastDerive: DeriveAttempt | null;
  groups: VerdictGroup[];
  /** 「别追」的平均回报比「可跟」高：规则错了。两组都有回报时才判。 */
  inverted: boolean;
  since: number | null;
  ms: number;
}

/** 管理页「结论战绩」。 */
export function readVerdictRecord(db: DB, nowSec: number): VerdictRecord {
  const t0 = performance.now();
  const rows = db
    .prepare(
      `SELECT verdict, condition_id, settled_at, won, ret, created_at FROM follow_verdicts
        WHERE version = ? AND created_at >= ?`,
    )
    .all(FOLLOW_VERDICT_VERSION, nowSec - VERDICT_KEEP_DAYS * 86_400) as {
    verdict: string;
    condition_id: string;
    settled_at: number | null;
    won: number | null;
    ret: number | null;
    created_at: number;
  }[];
  let since: number | null = null;
  const groups: VerdictGroup[] = VERDICTS.map((verdict) => {
    const mine = rows.filter((r) => r.verdict === verdict);
    const settled = mine.filter((r) => r.settled_at != null);
    const decided = settled.filter((r) => r.won != null);
    const wins = decided.filter((r) => r.won === 1).length;
    const ret = clusteredMean(
      settled
        .filter((r) => r.ret != null && Number.isFinite(r.ret))
        .map((r) => ({ cluster: r.condition_id, v: r.ret as number })),
    );
    const markets = new Set(settled.map((r) => r.condition_id.toLowerCase()))
      .size;
    return {
      verdict,
      total: mine.length,
      settled: settled.length,
      markets,
      winRate: decided.length > 0 ? wins / decided.length : null,
      ret,
      thin: markets < VERDICT_MIN_MARKETS,
    };
  });
  for (const r of rows) {
    if (since == null || r.created_at < since) since = r.created_at;
  }
  const follow = groups.find((g) => g.verdict === "follow")?.ret.ret ?? null;
  const avoid = groups.find((g) => g.verdict === "avoid")?.ret.ret ?? null;
  return {
    version: FOLLOW_VERDICT_VERSION,
    thresholds: readThresholds(db),
    lastDerive: readDeriveAttempt(db),
    groups,
    inverted: follow != null && avoid != null && avoid > follow,
    since,
    ms: Math.round(performance.now() - t0),
  };
}

/** 开关开着时，这批提醒里已有结论（不是不评）的那一行，按提醒编号；开关关着、读不了表是空的。 */
export function verdictLinesFor(
  db: DB,
  alertIds: readonly number[],
): Map<number, string> {
  const out = new Map<number, string>();
  if (alertIds.length === 0 || !getVerdictPush(db)) return out;
  try {
    for (const [id, v] of readAlertVerdicts(db, alertIds)) {
      const line = verdictPushLine(v);
      if (line) out.set(id, line);
    }
  } catch {
    // 老库没有表：不带那一行。
  }
  return out;
}

/**
 * 个人规则「只收可跟」（T10，verdictFollowOnly）：有生效规则开了这一项、又订了大额成交时，给这一批大额事件
 * 标上 verdict（逐笔事件按提醒行，合单事件按链）。没有规则要它就什么都不读。结论还没下的不标，规则当不是
 * 可跟；通知循环每轮回看两分钟，结论下了以后的那一轮还能收进来。
 */
export function annotateVerdicts(
  db: DB,
  events: {
    kind: string;
    eventKey: string;
    order?: { rootId: number };
    verdict?: Verdict;
  }[],
  wanted: boolean,
): number {
  if (!wanted) return 0;
  const large = events.filter((e) => e.kind === "large");
  if (large.length === 0) return 0;
  let n = 0;
  try {
    const byKey = db.prepare(
      "SELECT id FROM alerts WHERE type IN ('large', 'smart') AND dedup_key = ? ORDER BY id DESC LIMIT 1",
    );
    for (const e of large) {
      let v: AlertVerdict | null = null;
      if (e.order) {
        v = readSubjectVerdict(db, `order:${e.order.rootId}`);
      } else {
        const key = e.eventKey.replace(/^large:/, "");
        const row = byKey.get(key) as { id: number } | undefined;
        if (row) v = readSubjectVerdict(db, `alert:${row.id}`);
      }
      if (v) {
        e.verdict = v.verdict;
        n++;
      }
    }
  } catch {
    // 读不了就不标。
  }
  return n;
}

export { verdictPushGate, type VerdictPushGate } from "./followVerdictGate";

import { z } from "zod";
import { displayName, type PoolStatus } from "./bigWinners";
import {
  COMBO_KEEP_DAYS,
  COMBO_MARKET_MIN_COMBOS,
  COMBO_MIN_USD,
  COMBO_PRODUCT_MAX_LAG_MIN,
  COMBO_REFRESH_HOURS,
  COMBO_REFRESH_WINDOW_DAYS,
  COMBO_STALE_MIN,
  COMBO_VIEW_DAYS,
  type ComboStatusFilter,
} from "./comboRules";
import type { ComboDaily } from "./comboDaily";
import type { ComboRecord } from "./comboRecord";
import { dataApiV2PageUrl, newCacheBust, readV2Page } from "./dataApiV2";
import type { DB } from "./db";
import { fetchWithRetry } from "./fetchWithRetry";
import { mapLimit } from "./mapLimit";
import { tradesPageUrl, UNLABELED_OUTCOME_INDEX } from "./polymarket";

// 组合单雷达(/combos,2026-11-03,Data API v2)。组合单是 Polymarket 的串关:
// 几条腿(各是一个普通市场的一个结果)捆成一个仓,全中才赔。成交流里它们一直
// 被跳过(lib/polymarket.ts 的 isUnlabeledTrade:没有单一结果、结算不了,不能进
// 告警),这里把它们单独收下来、补上每条腿,给 /combos 看。
//
// **只是展示**:不进告警、信号、策略和战绩,不改任何公开数字。
//
// 上游,2026-11-03 线上实测(原样行见 comboFills.test.ts):
//   - /v2/trades 没有组合单标记,也没有只要组合单的参数。组合单行:outcome_index
//     999、outcome / slug / event_slug 为空、condition_id 是 0x03… 开头的合成 id、
//     title 是各条腿用 " AND " 连起来;token_id 是组合仓的 position id。价格是每股
//     组合仓的价(五条腿的串关 0.18 上下),股数 = 全中时的赔付(每股 $1)。
//   - 腿只能按钱包查,没有按组合单 id 或按市场的接口:
//       /v2/positions/combos?user=&condition=<组合单 id> —— 这个钱包拿着的仓,
//         带组合仓自己的 outcome_index(0 = 全中那边)、状态和腿;腿的结果名是
//         队名,但 leg_condition_id 是补零的结构 id,不是真市场;
//       /v2/activity/combos?user=&condition=<组合单 id> —— 生命周期(一笔成交是
//         一行 SPLIT,交易哈希相同),腿的 leg_condition_id 是真市场 id,结果名只有
//         Yes / No(队名从 market.outcomes[leg_outcome_index] 取)。
//     同一条腿在两边的 leg_position_id、market.market_id、slug 一致,按它们对。
//   - 所以每个新组合单两边各查一次:持仓定方向(买的是全中那边还是反过来),
//     活动拿真市场 id(才能链到本站市场卡)。之后只刷新还没结算完的。
//
// 引擎循环每分钟一次,**不打心跳**(与持仓榜同一个理由:展示用的循环停了,不该让
// /api/health 变红、连累投递)。每轮的情况存在 config,页面自己判断旧不旧。

const FEED_PAGE_LIMIT = 250;
/** 一次轮询最多往回翻几页(引擎停过一阵、或一分钟里成交特别多)。 */
export const FEED_MAX_PAGES = 4;
const RUN_KEY = "combo_poll";
/** 每轮最多给多少个新组合单查腿;多出来的下一轮接着查。 */
export const NEW_PER_PASS = 30;
/** 每轮最多刷新多少个还没结算完的组合单。 */
export const REFRESH_PER_PASS = 15;
/** 同一个组合单两次刷新至少隔这么久。 */
export const REFRESH_EVERY_SEC = COMBO_REFRESH_HOURS * 3600;
/** 只刷新最近这么多天里有成交的组合单。 */
export const REFRESH_WINDOW_SEC = COMBO_REFRESH_WINDOW_DAYS * 86_400;
/** 查腿失败的组合单最多试几次;第 n 次失败后隔 n × 10 分钟再试。 */
export const MAX_ATTEMPTS = 5;
const RETRY_STEP_SEC = 10 * 60;
const DETAIL_CONCURRENCY = 3;
const PURGE_EVERY_SEC = 3600;

/** 列表最多给多少笔;「最常被组合的市场」给前几个。 */
export const VIEW_LIMIT = 100;
export const MARKETS_LIMIT = 20;

const CID_RE = /^0x[0-9a-fA-F]{64}$/;

const num = z.preprocess(
  (v) => (typeof v === "string" && v.trim() !== "" ? Number(v) : v),
  z.number().finite(),
);
const optNum = num.nullable().optional().catch(null);
const optStr = z.string().nullable().optional().catch(null);
const idStr = z
  .union([z.string(), z.number()])
  .transform((v) => String(v))
  .nullable()
  .optional()
  .catch(null);

// ---------------------------------------------------------------- 成交行

const ComboTradeSchema = z.object({
  proxy_wallet: z.string().regex(/^0x[0-9a-fA-F]{40}$/),
  side: z.enum(["BUY", "SELL"]),
  token_id: z.string().min(1),
  condition_id: z.string().regex(/^0x03[0-9a-fA-F]+$/),
  size: z.number().finite().positive(),
  price: z.number().finite().gt(0).lt(1),
  timestamp: z.number().int().positive(),
  title: z.string().catch(""),
  outcome: z.string().catch(""),
  outcome_index: z.number().int(),
  transaction_hash: z.string().min(1),
  name: optStr,
});

/** 一笔组合单成交(只收主动方那一行,与成交流同一个口径)。 */
export interface ComboFill {
  /** 去重键,与 lib/trades 的 dedupKey 同一个拼法。 */
  key: string;
  txHash: string;
  wallet: string; // 小写
  comboId: string; // 小写,0x03…
  positionId: string;
  side: "BUY" | "SELL";
  /** 股数:全中时每股赔 $1,所以也是「赢了可得」。 */
  size: number;
  price: number;
  usd: number; // size × price
  ts: number;
  /** 上游的标题:各条腿用 " AND " 连起来。 */
  title: string;
  name: string | null;
}

/**
 * 纯函数:/v2/trades 一页原始行 → 其中的组合单。只认「没有单一结果(999 或空)
 * 且 condition 是 0x03 开头」的行;普通成交、坏行一律不要。同一页重复的行只留一次。
 */
export function parseComboRows(raw: unknown[]): ComboFill[] {
  const out: ComboFill[] = [];
  const seen = new Set<string>();
  for (const row of raw) {
    const p = ComboTradeSchema.safeParse(row);
    if (!p.success) continue;
    const r = p.data;
    if (
      r.outcome_index !== UNLABELED_OUTCOME_INDEX &&
      r.outcome.trim() !== ""
    ) {
      continue;
    }
    const wallet = r.proxy_wallet.toLowerCase();
    const key = `${r.transaction_hash}:${r.token_id}:${wallet}:${r.side}:${r.size}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      key,
      txHash: r.transaction_hash,
      wallet,
      comboId: r.condition_id.toLowerCase(),
      positionId: r.token_id,
      side: r.side,
      size: r.size,
      price: r.price,
      usd: r.size * r.price,
      ts: r.timestamp,
      title: r.title.trim(),
      name: displayName(r.name),
    });
  }
  return out;
}

// ---------------------------------------------------------------- 腿

/** 上游的腿状态;不认识的原样保留(大写)。 */
export type LegStatus =
  | "OPEN"
  | "RESOLVED_WIN"
  | "RESOLVED_LOSS"
  | "RESOLVED_PARTIAL"
  | (string & {});

/** 组合单的结果(全中那边的角度);一笔「反过来」的成交在读取时翻过来。 */
export type ComboResult = "open" | "won" | "lost" | "partial";

export interface ComboLeg {
  index: number;
  positionId: string | null;
  /** 真市场的 condition id(只有活动接口给的才算;持仓接口那个是补零的结构 id)。 */
  conditionId: string | null;
  marketId: string | null;
  outcomeIndex: number | null;
  /** 押的结果:队名或 Yes / No。 */
  outcome: string;
  question: string;
  slug: string;
  eventSlug: string;
  eventTitle: string;
  /** 上游原样:活动接口给完整时刻,持仓接口只给日期。 */
  endDate: string | null;
  status: LegStatus;
  resolvedAt: number | null;
  /** 查腿那一刻这条腿的价格。 */
  price: number | null;
}

const LegSchema = z.object({
  leg_index: z.number().int().nonnegative(),
  leg_position_id: idStr,
  leg_condition_id: optStr,
  leg_outcome_index: z.number().int().nullable().optional().catch(null),
  leg_outcome_label: optStr,
  leg_status: optStr,
  leg_resolved_at: z
    .union([z.string(), z.number()])
    .nullable()
    .optional()
    .catch(null),
  leg_current_price: optNum,
  market: z
    .object({
      market_id: idStr,
      slug: optStr,
      title: optStr,
      question: optStr,
      outcomes: z
        .union([z.array(z.string()), z.string()])
        .nullable()
        .optional()
        .catch(null),
      outcome: optStr,
      end_date: optStr,
      event: z
        .object({ event_slug: optStr, event_title: optStr })
        .nullable()
        .optional()
        .catch(null),
    })
    .nullable()
    .optional()
    .catch(null),
});

function toSec(v: string | number | null | undefined): number | null {
  if (v == null || v === "") return null;
  if (typeof v === "number") {
    if (!Number.isFinite(v) || v <= 0) return null;
    return Math.floor(v > 1e12 ? v / 1000 : v);
  }
  const n = Number(v);
  if (Number.isFinite(n) && n > 0) return toSec(n);
  const ms = Date.parse(v);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
}

function outcomeList(v: string[] | string | null | undefined): string[] {
  if (Array.isArray(v)) return v;
  if (typeof v !== "string" || v.trim() === "") return [];
  try {
    const parsed: unknown = JSON.parse(v);
    return Array.isArray(parsed) ? parsed.map((x) => String(x)) : [];
  } catch {
    return [];
  }
}

/**
 * 纯函数:一行的 legs 数组 → 归一的腿,按 leg_index 排好。结果名先从
 * market.outcomes[leg_outcome_index] 取(两个接口给的都是队名),取不到再用
 * leg_outcome_label。真市场 id 只认活动接口的。
 */
export function parseLegs(
  raw: unknown,
  source: "activity" | "positions",
): ComboLeg[] {
  if (!Array.isArray(raw)) return [];
  const byIndex = new Map<number, ComboLeg>();
  for (const row of raw) {
    const p = LegSchema.safeParse(row);
    if (!p.success) continue;
    const l = p.data;
    if (byIndex.has(l.leg_index)) continue;
    const m = l.market ?? null;
    const outcomes = outcomeList(m?.outcomes);
    const idx = l.leg_outcome_index ?? null;
    const fromList =
      idx != null && idx >= 0 && idx < outcomes.length
        ? outcomes[idx].trim()
        : "";
    const cid = l.leg_condition_id ?? "";
    const price = l.leg_current_price;
    byIndex.set(l.leg_index, {
      index: l.leg_index,
      positionId: l.leg_position_id ?? null,
      conditionId:
        source === "activity" && CID_RE.test(cid) ? cid.toLowerCase() : null,
      marketId: m?.market_id ?? null,
      outcomeIndex: idx,
      outcome: fromList || (l.leg_outcome_label ?? m?.outcome ?? "").trim(),
      question: (m?.question || m?.title || "").trim(),
      slug: m?.slug ?? "",
      eventSlug: m?.event?.event_slug ?? "",
      eventTitle: (m?.event?.event_title ?? "").trim(),
      endDate: m?.end_date || null,
      status: (l.leg_status ?? "OPEN").trim().toUpperCase() as LegStatus,
      resolvedAt: toSec(l.leg_resolved_at),
      price: price != null && price >= 0 && price <= 1 ? price : null,
    });
  }
  return [...byIndex.values()].sort((a, b) => a.index - b.index);
}

/** 纯函数:按腿的状态定组合单的结果(全中那边的角度)。 */
export function comboResult(legs: Pick<ComboLeg, "status">[]): {
  result: ComboResult;
  resolved: number;
} {
  let resolved = 0;
  let lost = false;
  let partial = false;
  for (const l of legs) {
    if (l.status === "OPEN") continue;
    resolved++;
    if (l.status === "RESOLVED_LOSS") lost = true;
    else if (l.status !== "RESOLVED_WIN") partial = true;
  }
  // 一条腿输了整单就输,不必等其他腿;全部结算才分赢 / 部分作废。
  if (lost) return { result: "lost", resolved };
  if (legs.length === 0 || resolved < legs.length) {
    return { result: "open", resolved };
  }
  return { result: partial ? "partial" : "won", resolved };
}

/** 纯函数:各腿价格相乘 = 腿互相独立时的全中概率;缺一条就不给。 */
export function legsProduct(legs: Pick<ComboLeg, "price">[]): number | null {
  if (legs.length === 0) return null;
  let p = 1;
  for (const l of legs) {
    if (l.price == null) return null;
    p *= l.price;
  }
  return p;
}

const PositionRowSchema = z.object({
  combo_condition_id: z.string(),
  combo_position_id: idStr,
  outcome_index: z.number().int().nullable().optional().catch(null),
  legs: z.unknown().optional(),
});

const ActivityRowSchema = z.object({
  combo_condition_id: z.string(),
  legs: z.unknown().optional(),
});

export interface ComboDetail {
  legs: ComboLeg[];
  /** 全中那边 / 反过来那边的组合仓 id(持仓接口给的;没拿到就 null)。 */
  yesPositionId: string | null;
  noPositionId: string | null;
  /** 腿取自哪个接口(activity 才有真市场 id)。 */
  source: "activity" | "positions";
}

/**
 * 纯函数:同一个钱包、同一个组合单在两个接口的行 → 腿和两边的 position id。
 * 腿以活动接口为底(真市场 id、完整结束时刻),结果名按 leg_position_id 用持仓
 * 接口的补齐;活动接口没有腿时退回持仓接口。两边都没有腿 = null。
 */
export function composeComboDetail(
  comboId: string,
  positionRows: unknown[],
  activityRows: unknown[],
): ComboDetail | null {
  const id = comboId.toLowerCase();
  let yes: string | null = null;
  let no: string | null = null;
  let posLegs: ComboLeg[] = [];
  for (const row of positionRows) {
    const p = PositionRowSchema.safeParse(row);
    if (!p.success || p.data.combo_condition_id.toLowerCase() !== id) continue;
    const r = p.data;
    if (r.outcome_index === 0) yes ??= r.combo_position_id ?? null;
    if (r.outcome_index === 1) no ??= r.combo_position_id ?? null;
    if (posLegs.length === 0) posLegs = parseLegs(r.legs, "positions");
  }
  let actLegs: ComboLeg[] = [];
  for (const row of activityRows) {
    const p = ActivityRowSchema.safeParse(row);
    if (!p.success || p.data.combo_condition_id.toLowerCase() !== id) continue;
    actLegs = parseLegs(p.data.legs, "activity");
    if (actLegs.length > 0) break;
  }
  if (actLegs.length === 0 && posLegs.length === 0) return null;
  if (actLegs.length === 0) {
    return {
      legs: posLegs,
      yesPositionId: yes,
      noPositionId: no,
      source: "positions",
    };
  }
  const posByPid = new Map(
    posLegs
      .filter((l) => l.positionId != null)
      .map((l) => [l.positionId as string, l]),
  );
  const legs = actLegs.map((l) => {
    const twin = l.positionId != null ? posByPid.get(l.positionId) : undefined;
    return twin?.outcome ? { ...l, outcome: twin.outcome } : l;
  });
  return { legs, yesPositionId: yes, noPositionId: no, source: "activity" };
}

// ---------------------------------------------------------------- 上游

export type Fetcher = (url: string) => Promise<Response>;

const defaultFetcher: Fetcher = (url) =>
  fetchWithRetry(url, {
    timeoutMs: 12_000,
    headers: { "User-Agent": "polymarket-whalewatch" },
    label: "comboFills",
  });

interface FeedPage {
  combos: ComboFill[];
  /** 这一页所有行(含普通成交)里最新、最旧的时刻。 */
  newestTs: number | null;
  oldestTs: number | null;
  nextCursor: string | null;
}

async function fetchFeedPage(
  fetcher: Fetcher,
  cursor: string | null,
  cacheBust: string,
): Promise<FeedPage> {
  // 整次翻页共用一个 `_cb`:同一个 URL 会一直答几分钟前的旧页(见 lib/polymarket.ts)。
  const url = tradesPageUrl(
    { minUsd: COMBO_MIN_USD, cacheBust },
    cursor,
    FEED_PAGE_LIMIT,
  );
  const res = await fetcher(url);
  if (!res.ok) throw new Error(`comboFeed ${res.status}`);
  const { rows, nextCursor } = readV2Page(await res.json());
  let newest: number | null = null;
  let oldest: number | null = null;
  for (const r of rows) {
    const ts = (r as { timestamp?: unknown } | null)?.timestamp;
    if (typeof ts !== "number" || !Number.isFinite(ts)) continue;
    newest = newest == null ? ts : Math.max(newest, ts);
    oldest = oldest == null ? ts : Math.min(oldest, ts);
  }
  return {
    combos: parseComboRows(rows),
    newestTs: newest,
    oldestTs: oldest,
    nextCursor,
  };
}

async function fetchRows(
  fetcher: Fetcher,
  path: string,
  wallet: string,
  comboId: string,
  cacheBust: string,
): Promise<unknown[]> {
  // `_cb`:与持仓快照同一个理由 —— 要的是这一刻的状态,一个从没请求过的 URL
  // 哪层缓存都碰不到。这两个路由不认识的参数一律忽略(实测带 nocache 照答 200)。
  const url = dataApiV2PageUrl(
    path,
    { user: wallet, condition: comboId, _cb: cacheBust },
    20,
    null,
  );
  const res = await fetcher(url);
  if (!res.ok) throw new Error(`${path} ${res.status}`);
  return readV2Page(await res.json()).rows;
}

/**
 * 一个组合单的腿:用某个成交过它的钱包,持仓、活动两个接口各一次请求(并发)。
 * 一边失败照样用另一边;两边都失败或都没有腿就抛(成交刚发生时活动索引可能
 * 还没跟上,下一轮再试)。
 */
export async function fetchComboDetail(
  wallet: string,
  comboId: string,
  opts: { fetcher?: Fetcher; cacheBust?: string } = {},
): Promise<ComboDetail> {
  const fetcher = opts.fetcher ?? defaultFetcher;
  const cb = opts.cacheBust ?? Date.now().toString(36);
  const [pos, act] = await Promise.allSettled([
    fetchRows(fetcher, "/positions/combos", wallet, comboId, cb),
    fetchRows(fetcher, "/activity/combos", wallet, comboId, cb),
  ]);
  if (pos.status === "rejected" && act.status === "rejected") {
    throw pos.reason instanceof Error
      ? pos.reason
      : new Error(String(pos.reason));
  }
  const detail = composeComboDetail(
    comboId,
    pos.status === "fulfilled" ? pos.value : [],
    act.status === "fulfilled" ? act.value : [],
  );
  if (!detail) throw new Error("no legs yet");
  return detail;
}

// ---------------------------------------------------------------- 入库

/** 一轮的情况(存在 config,页面拿它判断旧不旧)。 */
export interface ComboRun {
  startedAt: number;
  finishedAt: number;
  /** 成交流读到了(第一页没读到 = false,这一轮没收新的)。 */
  ok: boolean;
  error: string | null;
  pages: number;
  /** 这一轮新收的组合单成交。 */
  inserted: number;
  /** 翻满 FEED_MAX_PAGES 页还没接上上一轮:中间可能漏了一段。 */
  gap: boolean;
  /** 成交流上见过的最新时刻(下一轮往回翻到这里就停)。 */
  newestTs: number | null;
  /** 最近一次成功读到成交流的时刻。 */
  lastOkAt: number | null;
  detailsOk: number;
  detailsFailed: number;
  refreshed: number;
  /** 上一次清理过期行的时刻。 */
  purgedAt: number | null;
}

const RunSchema = z.object({
  startedAt: z.number(),
  finishedAt: z.number(),
  ok: z.boolean(),
  error: z.string().nullable().catch(null),
  pages: z.number(),
  inserted: z.number(),
  gap: z.boolean(),
  newestTs: z.number().nullable().catch(null),
  lastOkAt: z.number().nullable().catch(null),
  detailsOk: z.number(),
  detailsFailed: z.number(),
  refreshed: z.number(),
  purgedAt: z.number().nullable().catch(null),
});

export function readComboRun(db: DB): ComboRun | null {
  const row = db
    .prepare("SELECT value FROM config WHERE key = ?")
    .get(RUN_KEY) as { value: string } | undefined;
  if (!row) return null;
  try {
    const p = RunSchema.safeParse(JSON.parse(row.value));
    return p.success ? p.data : null;
  } catch {
    return null;
  }
}

/**
 * 收下一页组合单成交。seenAt 是本站收到的时刻:个人规则的组合单事件按它推
 * (lib/personalEvents.ts),上游的成交时刻 ts 可能已经过去好几分钟。
 */
function insertFills(db: DB, fills: ComboFill[], seenAt: number): number {
  const ins = db.prepare(
    `INSERT OR IGNORE INTO combo_fills
       (key, tx_hash, wallet, combo_id, position_id, side, size, price, usd, ts, title, name, seen_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  let n = 0;
  db.transaction(() => {
    for (const f of fills) {
      n += ins.run(
        f.key,
        f.txHash,
        f.wallet,
        f.comboId,
        f.positionId,
        f.side,
        f.size,
        f.price,
        f.usd,
        f.ts,
        f.title,
        f.name,
        seenAt,
      ).changes;
    }
  })();
  return n;
}

/**
 * 读成交流的新一段:从最新一页往回翻,翻到上一轮见过的最新时刻就停,最多
 * FEED_MAX_PAGES 页。第一次跑只看第一页(不往回补历史)。第一页读不到就抛。
 */
export async function pollComboFeed(
  db: DB,
  prevNewestTs: number | null,
  fetcher: Fetcher = defaultFetcher,
  nowSec: () => number = () => Math.floor(Date.now() / 1000),
): Promise<{
  inserted: number;
  pages: number;
  gap: boolean;
  newestTs: number | null;
}> {
  const cacheBust = newCacheBust();
  let cursor: string | null = null;
  let pages = 0;
  let inserted = 0;
  let newest: number | null = null;
  let gap = false;
  for (;;) {
    let page: FeedPage;
    try {
      page = await fetchFeedPage(fetcher, cursor, cacheBust);
    } catch (e) {
      if (pages === 0) throw e;
      gap = true; // 往回翻到一半断了:已经收下的留着,缺口记下来
      break;
    }
    pages++;
    if (page.newestTs != null) newest = Math.max(newest ?? 0, page.newestTs);
    inserted += insertFills(db, page.combos, nowSec());
    if (prevNewestTs == null) break; // 第一次跑:只看最新一页
    if (page.oldestTs == null || page.oldestTs <= prevNewestTs) break; // 接上了
    if (page.nextCursor == null || page.nextCursor === cursor) break; // 流到底了
    if (pages >= FEED_MAX_PAGES) {
      gap = true;
      break;
    }
    cursor = page.nextCursor;
  }
  return {
    inserted,
    pages,
    gap,
    newestTs: Math.max(newest ?? 0, prevNewestTs ?? 0) || null,
  };
}

function saveDetail(db: DB, comboId: string, d: ComboDetail, nowSec: number) {
  const { result, resolved } = comboResult(d.legs);
  const product = legsProduct(d.legs);
  db.transaction(() => {
    db.prepare(
      `INSERT INTO combos (combo_id, legs_total, yes_position_id, no_position_id,
         legs_product, product_at, status, legs_resolved, first_fetched_at,
         fetched_at, attempts, next_try_at, last_error)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, NULL)
       ON CONFLICT(combo_id) DO UPDATE SET
         legs_total = excluded.legs_total,
         yes_position_id = COALESCE(combos.yes_position_id, excluded.yes_position_id),
         no_position_id = COALESCE(combos.no_position_id, excluded.no_position_id),
         -- 腿价乘积只记第一次查到的那一刻:和成交最近,之后的刷新不覆盖
         legs_product = CASE WHEN combos.product_at IS NULL
           THEN excluded.legs_product ELSE combos.legs_product END,
         product_at = COALESCE(combos.product_at, excluded.product_at),
         status = excluded.status,
         legs_resolved = excluded.legs_resolved,
         first_fetched_at = COALESCE(combos.first_fetched_at, excluded.first_fetched_at),
         fetched_at = excluded.fetched_at,
         attempts = 0, next_try_at = NULL, last_error = NULL`,
    ).run(
      comboId,
      d.legs.length,
      d.yesPositionId,
      d.noPositionId,
      product,
      product != null ? nowSec : null,
      result,
      resolved,
      nowSec,
      nowSec,
    );
    db.prepare("DELETE FROM combo_legs WHERE combo_id = ?").run(comboId);
    const ins = db.prepare(
      `INSERT INTO combo_legs (combo_id, leg_index, position_id, condition_id,
         market_id, outcome_index, outcome, question, slug, event_slug,
         event_title, end_date, status, resolved_at, price)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const l of d.legs) {
      ins.run(
        comboId,
        l.index,
        l.positionId,
        l.conditionId,
        l.marketId,
        l.outcomeIndex,
        l.outcome,
        l.question,
        l.slug,
        l.eventSlug,
        l.eventTitle,
        l.endDate,
        l.status,
        l.resolvedAt,
        l.price,
      );
    }
  })();
}

function markFailed(db: DB, comboId: string, error: string, nowSec: number) {
  db.prepare(
    `INSERT INTO combos (combo_id, attempts, next_try_at, last_error)
     VALUES (?, 1, ?, ?)
     ON CONFLICT(combo_id) DO UPDATE SET
       attempts = combos.attempts + 1,
       next_try_at = ? + (combos.attempts + 1) * ${RETRY_STEP_SEC},
       last_error = excluded.last_error`,
  ).run(comboId, nowSec + RETRY_STEP_SEC, error.slice(0, 200), nowSec);
}

/**
 * 腿的结束时刻(unix 秒);没写或读不懂 = null。持仓接口只给日期:按那天结束算,
 * 免得当天的比赛还没开打就去刷新。结算战绩(lib/comboRecord.ts)按它判断一个
 * 组合单该不该已经定输赢。
 */
export const legEndSec = (iso: string | null): number | null => {
  if (!iso) return null;
  const ms = Date.parse(
    /^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso}T23:59:59Z` : iso,
  );
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
};

interface DueCombo {
  comboId: string;
  wallet: string;
  refresh: boolean;
}

/**
 * 这一轮要查腿的组合单:没查到过的(失败的按退避重试,最多 MAX_ATTEMPTS 次),
 * 加上还没结算完、离上次刷新满 REFRESH_EVERY_SEC、且有一条没结算的腿已经过了
 * 结束时间(或没写结束时间)的。用最近一笔买入的钱包去查(它多半还拿着仓,持仓
 * 接口才给得出它买的是哪边);没有买入才用最近一笔卖出的。
 */
export function dueCombos(db: DB, nowSec: number): DueCombo[] {
  const fresh = db
    .prepare(
      `SELECT f.combo_id AS comboId,
              (SELECT f2.wallet FROM combo_fills f2 WHERE f2.combo_id = f.combo_id
                ORDER BY f2.side = 'BUY' DESC, f2.ts DESC LIMIT 1) AS wallet
       FROM combo_fills f
       LEFT JOIN combos c ON c.combo_id = f.combo_id
       WHERE c.fetched_at IS NULL
         AND COALESCE(c.attempts, 0) < ?
         AND COALESCE(c.next_try_at, 0) <= ?
       GROUP BY f.combo_id
       ORDER BY MAX(f.ts) DESC
       LIMIT ?`,
    )
    .all(MAX_ATTEMPTS, nowSec, NEW_PER_PASS) as {
    comboId: string;
    wallet: string;
  }[];
  const stale = db
    .prepare(
      `SELECT c.combo_id AS comboId,
              (SELECT f2.wallet FROM combo_fills f2 WHERE f2.combo_id = c.combo_id
                ORDER BY f2.side = 'BUY' DESC, f2.ts DESC LIMIT 1) AS wallet,
              (SELECT GROUP_CONCAT(COALESCE(l.end_date, ''), '|') FROM combo_legs l
                WHERE l.combo_id = c.combo_id AND l.status = 'OPEN') AS openEnds
       FROM combos c
       WHERE c.status = 'open'
         AND c.fetched_at IS NOT NULL AND c.fetched_at <= ?
         AND COALESCE(c.next_try_at, 0) <= ?
         AND EXISTS (SELECT 1 FROM combo_fills f WHERE f.combo_id = c.combo_id AND f.ts >= ?)
       ORDER BY c.fetched_at ASC`,
    )
    .all(nowSec - REFRESH_EVERY_SEC, nowSec, nowSec - REFRESH_WINDOW_SEC) as {
    comboId: string;
    wallet: string;
    openEnds: string | null;
  }[];
  const due: DueCombo[] = fresh.map((r) => ({ ...r, refresh: false }));
  let refreshes = 0;
  for (const r of stale) {
    if (refreshes >= REFRESH_PER_PASS) break;
    const ends = (r.openEnds ?? "").split("|");
    const ripe = ends.some((e) => {
      const s = legEndSec(e || null);
      return s == null || s <= nowSec;
    });
    if (!ripe) continue;
    due.push({ comboId: r.comboId, wallet: r.wallet, refresh: true });
    refreshes++;
  }
  return due;
}

/** 删掉过期的成交,以及再没有成交指着的组合单和腿。 */
export function purgeCombos(db: DB, nowSec: number): number {
  const cut = nowSec - COMBO_KEEP_DAYS * 86_400;
  let n = 0;
  db.transaction(() => {
    n = db.prepare("DELETE FROM combo_fills WHERE ts < ?").run(cut).changes;
    db.prepare(
      "DELETE FROM combo_legs WHERE combo_id NOT IN (SELECT DISTINCT combo_id FROM combo_fills)",
    ).run();
    db.prepare(
      "DELETE FROM combos WHERE combo_id NOT IN (SELECT DISTINCT combo_id FROM combo_fills)",
    ).run();
  })();
  return n;
}

export interface ComboPassDeps {
  fetcher?: Fetcher;
  nowSec?: () => number;
}

/**
 * 一轮:读成交流的新一段 → 给新组合单查腿、刷新该刷新的 → 每小时清一次过期行
 * → 把这一轮的情况写进 config。成交流读不到也照样查腿(查腿走别的路由)。
 */
export async function runComboPass(
  db: DB,
  deps: ComboPassDeps = {},
): Promise<ComboRun> {
  const fetcher = deps.fetcher ?? defaultFetcher;
  const now = deps.nowSec ?? (() => Math.floor(Date.now() / 1000));
  const startedAt = now();
  const prev = readComboRun(db);
  const run: ComboRun = {
    startedAt,
    finishedAt: startedAt,
    ok: false,
    error: null,
    pages: 0,
    inserted: 0,
    gap: false,
    newestTs: prev?.newestTs ?? null,
    lastOkAt: prev?.lastOkAt ?? null,
    detailsOk: 0,
    detailsFailed: 0,
    refreshed: 0,
    purgedAt: prev?.purgedAt ?? null,
  };
  try {
    const feed = await pollComboFeed(db, prev?.newestTs ?? null, fetcher, now);
    Object.assign(run, {
      ok: true,
      pages: feed.pages,
      inserted: feed.inserted,
      gap: feed.gap,
      newestTs: feed.newestTs,
      lastOkAt: now(),
    });
  } catch (e) {
    run.error = e instanceof Error ? e.message : String(e);
  }

  const due = dueCombos(db, now());
  const cb = startedAt.toString(36);
  const results = await mapLimit(due, DETAIL_CONCURRENCY, async (d) => {
    try {
      return {
        d,
        detail: await fetchComboDetail(d.wallet, d.comboId, {
          fetcher,
          cacheBust: cb,
        }),
        error: null,
      };
    } catch (e) {
      return {
        d,
        detail: null,
        error: e instanceof Error ? e.message : String(e),
      };
    }
  });
  const at = now();
  for (const r of results) {
    if (r.detail) {
      saveDetail(db, r.d.comboId, r.detail, at);
      if (r.d.refresh) run.refreshed++;
      else run.detailsOk++;
    } else {
      // 刷新失败不算重试次数(腿已经有了),只把下一次往后推。
      if (r.d.refresh) {
        db.prepare("UPDATE combos SET next_try_at = ? WHERE combo_id = ?").run(
          at + RETRY_STEP_SEC,
          r.d.comboId,
        );
      } else {
        markFailed(db, r.d.comboId, r.error ?? "unknown", at);
      }
      run.detailsFailed++;
    }
  }

  if (run.purgedAt == null || at - run.purgedAt >= PURGE_EVERY_SEC) {
    purgeCombos(db, at);
    run.purgedAt = at;
  }
  run.finishedAt = now();
  db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run(
    RUN_KEY,
    JSON.stringify(run),
  );
  return run;
}

// ---------------------------------------------------------------- 读取(/api/combos)

export interface ComboFillView {
  key: string;
  txHash: string;
  wallet: string;
  name: string | null;
  side: "BUY" | "SELL";
  size: number;
  price: number;
  usd: number;
  ts: number;
  title: string;
  comboId: string;
  /** 买的是哪边:yes = 全中才赔;no = 反过来(不全中就赔);null = 还不知道。 */
  pick: "yes" | "no" | null;
  /** null = 腿还没查到。 */
  legs: ComboLeg[] | null;
  legsResolved: number | null;
  /** 这笔的结果(按它买的那边算);卖出、腿还没查到、不知道买的哪边 = null。 */
  result: ComboResult | null;
  /**
   * 腿价乘积:只给买入全中那边、且离这笔成交 ≤ COMBO_PRODUCT_MAX_LAG_MIN 分钟
   * 查到的。
   */
  legsProduct: number | null;
  /** 腿是什么时候读的(价格和状态都是那一刻的)。 */
  legsAt: number | null;
}

export interface ComboMarketView {
  key: string;
  conditionId: string | null;
  question: string;
  eventTitle: string;
  slug: string;
  eventSlug: string;
  endDate: string | null;
  /** 含这个市场的组合单个数、成交过它们的钱包数、这些成交的金额合计。 */
  combos: number;
  wallets: number;
  usd: number;
  /**
   * 被押得最多的结果和押它的组合单个数,以及这个结果最近一次读到的价格和
   * 状态(腿的价格、状态都是押的那个结果的,不同结果不能混着取)。
   */
  topOutcome: string;
  topOutcomeCombos: number;
  topPrice: number | null;
  topStatus: LegStatus;
}

export interface ComboSummary {
  fills: number;
  wallets: number;
  usd: number;
  /** 全中时的赔付合计(股数之和)。 */
  payout: number;
  biggest: { usd: number; size: number; wallet: string; ts: number } | null;
}

export interface ComboView {
  /** 近 24 小时的买入(收录门槛以上,不受筛选影响)。 */
  day: ComboSummary;
  /** 近 7 天里符合筛选的成交笔数(列表只给前 VIEW_LIMIT 笔)。 */
  total: number;
  fills: ComboFillView[];
  /** 近 7 天(按最小金额筛)里被至少 COMBO_MARKET_MIN_COMBOS 个组合单押到的市场。 */
  markets: ComboMarketView[];
  /** 近 7 天收录的成交里还没查到腿的笔数。 */
  pendingLegs: number;
}

interface FillRow {
  key: string;
  tx_hash: string;
  wallet: string;
  combo_id: string;
  position_id: string;
  side: string;
  size: number;
  price: number;
  usd: number;
  ts: number;
  title: string | null;
  name: string | null;
  yes_position_id: string | null;
  no_position_id: string | null;
  legs_product: number | null;
  product_at: number | null;
  status: string | null;
  legs_resolved: number | null;
  fetched_at: number | null;
}

interface LegRow {
  combo_id: string;
  leg_index: number;
  position_id: string | null;
  condition_id: string | null;
  market_id: string | null;
  outcome_index: number | null;
  outcome: string | null;
  question: string | null;
  slug: string | null;
  event_slug: string | null;
  event_title: string | null;
  end_date: string | null;
  status: string | null;
  resolved_at: number | null;
  price: number | null;
}

function legFromRow(r: LegRow): ComboLeg {
  return {
    index: r.leg_index,
    positionId: r.position_id,
    conditionId: r.condition_id,
    marketId: r.market_id,
    outcomeIndex: r.outcome_index,
    outcome: r.outcome ?? "",
    question: r.question ?? "",
    slug: r.slug ?? "",
    eventSlug: r.event_slug ?? "",
    eventTitle: r.event_title ?? "",
    endDate: r.end_date,
    status: (r.status ?? "OPEN") as LegStatus,
    resolvedAt: r.resolved_at,
    price: r.price,
  };
}

function loadLegs(db: DB, comboIds: string[]): Map<string, ComboLeg[]> {
  const out = new Map<string, ComboLeg[]>();
  const ids = [...new Set(comboIds)];
  for (let i = 0; i < ids.length; i += 400) {
    const chunk = ids.slice(i, i + 400);
    const rows = db
      .prepare(
        `SELECT * FROM combo_legs WHERE combo_id IN (${chunk.map(() => "?").join(",")})
         ORDER BY combo_id, leg_index`,
      )
      .all(...chunk) as LegRow[];
    for (const r of rows) {
      const list = out.get(r.combo_id) ?? [];
      list.push(legFromRow(r));
      out.set(r.combo_id, list);
    }
  }
  return out;
}

const flip: Record<ComboResult, ComboResult> = {
  open: "open",
  won: "lost",
  lost: "won",
  partial: "partial",
};

/** 两个 position id 是不是同一个(十进制大整数;前导零之类的写法差别不算)。 */
function sameId(a: string, b: string): boolean {
  if (a === b) return true;
  try {
    return BigInt(a) === BigInt(b);
  } catch {
    return false;
  }
}

/**
 * 这笔买的是哪边。组合单只有两个仓(全中 / 反过来),知道其中一个的 id 就够了:
 * 不是它就是另一个。两个都不知道 = null。个人规则的组合单事件也用它
 * (lib/personalEvents.ts)。
 */
export function comboPick(
  positionId: string,
  yesPositionId: string | null,
  noPositionId: string | null,
): ComboFillView["pick"] {
  if (yesPositionId != null) {
    return sameId(positionId, yesPositionId) ? "yes" : "no";
  }
  if (noPositionId != null) {
    return sameId(positionId, noPositionId) ? "no" : "yes";
  }
  return null;
}

function pickOf(r: FillRow): ComboFillView["pick"] {
  return comboPick(r.position_id, r.yes_position_id, r.no_position_id);
}

function toView(r: FillRow, legs: ComboLeg[] | undefined): ComboFillView {
  const pick = pickOf(r);
  const known = r.fetched_at != null && legs != null && legs.length > 0;
  const status = (r.status ?? null) as ComboResult | null;
  // 不知道买的是哪边(持仓接口没给出这个仓,比如钱包已经卖掉了),就不判结果:
  // 全中那边赢了,反过来那边就输了。
  let result: ComboResult | null = null;
  if (known && r.side === "BUY" && status && pick) {
    result = pick === "no" ? flip[status] : status;
  }
  const lagOk =
    r.product_at != null &&
    Math.abs(r.product_at - r.ts) <= COMBO_PRODUCT_MAX_LAG_MIN * 60;
  return {
    key: r.key,
    txHash: r.tx_hash,
    wallet: r.wallet,
    name: r.name,
    side: r.side === "SELL" ? "SELL" : "BUY",
    size: r.size,
    price: r.price,
    usd: r.usd,
    ts: r.ts,
    title: r.title ?? "",
    comboId: r.combo_id,
    pick,
    legs: known ? legs : null,
    legsResolved: known ? r.legs_resolved : null,
    result,
    legsProduct:
      lagOk && pick === "yes" && r.side === "BUY" ? r.legs_product : null,
    legsAt: known ? r.fetched_at : null,
  };
}

function summarize(fills: ComboFillView[]): ComboSummary {
  const wallets = new Set<string>();
  let usd = 0;
  let payout = 0;
  let biggest: ComboSummary["biggest"] = null;
  let n = 0;
  for (const f of fills) {
    if (f.side !== "BUY") continue;
    n++;
    wallets.add(f.wallet);
    usd += f.usd;
    payout += f.size;
    if (!biggest || f.usd > biggest.usd) {
      biggest = { usd: f.usd, size: f.size, wallet: f.wallet, ts: f.ts };
    }
  }
  return { fills: n, wallets: wallets.size, usd, payout, biggest };
}

const marketKey = (l: ComboLeg): string =>
  l.marketId || l.slug || l.conditionId || l.question;

/** 纯函数:近 7 天的买入 → 最常被组合的市场(按组合单个数,再按金额)。 */
export function aggregateComboMarkets(
  fills: ComboFillView[],
  limit = MARKETS_LIMIT,
): ComboMarketView[] {
  interface Pick {
    combos: Set<string>;
    usd: number;
    price: number | null;
    status: LegStatus;
    seenAt: number;
  }
  interface Acc {
    base: Omit<
      ComboMarketView,
      | "combos"
      | "wallets"
      | "usd"
      | "topOutcome"
      | "topOutcomeCombos"
      | "topPrice"
      | "topStatus"
    >;
    combos: Set<string>;
    wallets: Set<string>;
    usd: number;
    picks: Map<string, Pick>;
  }
  const acc = new Map<string, Acc>();
  for (const f of fills) {
    if (f.side !== "BUY" || !f.legs) continue;
    const at = f.legsAt ?? 0;
    for (const l of f.legs) {
      const key = marketKey(l);
      if (!key) continue;
      let a = acc.get(key);
      if (!a) {
        a = {
          base: {
            key,
            conditionId: l.conditionId,
            question: l.question,
            eventTitle: l.eventTitle,
            slug: l.slug,
            eventSlug: l.eventSlug,
            endDate: l.endDate,
          },
          combos: new Set(),
          wallets: new Set(),
          usd: 0,
          picks: new Map(),
        };
        acc.set(key, a);
      }
      a.combos.add(f.comboId);
      a.wallets.add(f.wallet);
      a.usd += f.usd;
      a.base.conditionId ??= l.conditionId;
      let p = a.picks.get(l.outcome);
      if (!p) {
        p = {
          combos: new Set(),
          usd: 0,
          price: l.price,
          status: l.status,
          seenAt: at,
        };
        a.picks.set(l.outcome, p);
      }
      p.combos.add(f.comboId);
      p.usd += f.usd;
      // 价格和状态取这个结果最近一次读到的那份。
      if (at > p.seenAt) {
        p.seenAt = at;
        p.price = l.price;
        p.status = l.status;
      }
    }
  }
  const out: ComboMarketView[] = [];
  for (const a of acc.values()) {
    // 押得最多:组合单个数,再按金额,再按名字(结果与成交的先后无关)。
    const [top, p] = [...a.picks.entries()].sort(
      ([ka, pa], [kb, pb]) =>
        pb.combos.size - pa.combos.size ||
        pb.usd - pa.usd ||
        ka.localeCompare(kb),
    )[0];
    out.push({
      ...a.base,
      combos: a.combos.size,
      wallets: a.wallets.size,
      usd: a.usd,
      topOutcome: top,
      topOutcomeCombos: p.combos.size,
      topPrice: p.price,
      topStatus: p.status,
    });
  }
  out.sort(
    (a, b) =>
      b.combos - a.combos || b.usd - a.usd || a.key.localeCompare(b.key),
  );
  return out.slice(0, limit);
}

function matchesQuery(f: ComboFillView, q: string): boolean {
  if (!q) return true;
  const needle = q.toLowerCase();
  if (f.title.toLowerCase().includes(needle)) return true;
  if (f.wallet.includes(needle)) return true;
  if (f.name?.toLowerCase().includes(needle)) return true;
  return (f.legs ?? []).some(
    (l) =>
      l.question.toLowerCase().includes(needle) ||
      l.eventTitle.toLowerCase().includes(needle) ||
      l.outcome.toLowerCase().includes(needle),
  );
}

function matchesStatus(f: ComboFillView, status: ComboStatusFilter): boolean {
  if (status === "all") return true;
  if (f.result == null) return false;
  return status === "open" ? f.result === "open" : f.result !== "open";
}

/**
 * 读库:某个时刻以来收录的组合单成交(新的在前),配上腿。/api/combos 按库里
 * 的变化记一份,筛选每次在 buildComboView 里现算。
 */
export function loadComboFills(db: DB, sinceSec: number): ComboFillView[] {
  const rows = db
    .prepare(
      `SELECT f.key, f.tx_hash, f.wallet, f.combo_id, f.position_id, f.side,
              f.size, f.price, f.usd, f.ts, f.title, f.name,
              c.yes_position_id, c.no_position_id, c.legs_product, c.product_at,
              c.status, c.legs_resolved, c.fetched_at
       FROM combo_fills f
       LEFT JOIN combos c ON c.combo_id = f.combo_id
       WHERE f.ts >= ?
       ORDER BY f.ts DESC, f.key`,
    )
    .all(sinceSec) as FillRow[];
  const legs = loadLegs(
    db,
    rows.map((r) => r.combo_id),
  );
  return rows.map((r) => toView(r, legs.get(r.combo_id)));
}

/**
 * 读库:一个钱包收录到的组合单成交(新的在前,最多 limit 笔),配上腿。钱包档案的
 * 「这个钱包的组合单」用(lib/walletCombos.ts)。地址按小写比:入库时就是小写。
 */
export function loadWalletComboFills(
  db: DB,
  wallet: string,
  limit: number,
): ComboFillView[] {
  const rows = db
    .prepare(
      `SELECT f.key, f.tx_hash, f.wallet, f.combo_id, f.position_id, f.side,
              f.size, f.price, f.usd, f.ts, f.title, f.name,
              c.yes_position_id, c.no_position_id, c.legs_product, c.product_at,
              c.status, c.legs_resolved, c.fetched_at
       FROM combo_fills f
       LEFT JOIN combos c ON c.combo_id = f.combo_id
       WHERE f.wallet = ?
       ORDER BY f.ts DESC, f.key
       LIMIT ?`,
    )
    .all(wallet.toLowerCase(), limit) as FillRow[];
  const legs = loadLegs(
    db,
    rows.map((r) => r.combo_id),
  );
  return rows.map((r) => toView(r, legs.get(r.combo_id)));
}

/**
 * 纯函数:收录的成交 → 页面要的数据。近 7 天的按最小金额、结果、搜索词筛;
 * 近 24 小时的概况不受筛选影响;「最常被组合的市场」只按最小金额筛。
 */
export function buildComboView(
  fills: ComboFillView[],
  opts: {
    minUsd: number;
    status: ComboStatusFilter;
    q: string;
    nowSec: number;
    /**
     * 列表的额外筛选(对外 /api/combo-radar 的按钱包 / 按腿的市场精确筛)。与 q
     * 一样只作用于列表与 total,不动近 24 小时概况和「最常被组合的市场」。
     */
    match?: (f: ComboFillView) => boolean;
  },
): ComboView {
  const since = opts.nowSec - COMBO_VIEW_DAYS * 86_400;
  const all = fills.filter((f) => f.ts >= since);
  const day = summarize(all.filter((f) => f.ts >= opts.nowSec - 86_400));
  const sized = all.filter((f) => f.usd >= opts.minUsd);
  const shown = sized.filter(
    (f) =>
      matchesStatus(f, opts.status) &&
      matchesQuery(f, opts.q) &&
      (opts.match?.(f) ?? true),
  );
  return {
    day,
    total: shown.length,
    fills: shown.slice(0, VIEW_LIMIT),
    // 按组合单个数排好了:只被一个组合单押到的不算「常被组合」。
    markets: aggregateComboMarkets(sized).filter(
      (m) => m.combos >= COMBO_MARKET_MIN_COMBOS,
    ),
    pendingLegs: all.filter((f) => f.legs == null).length,
  };
}

/** /api/combos 的数据:近 7 天收录的组合单成交配上腿,按筛选算好。只读本地库。 */
export function loadComboView(
  db: DB,
  opts: {
    minUsd: number;
    status: ComboStatusFilter;
    q: string;
    nowSec: number;
  },
): ComboView {
  return buildComboView(
    loadComboFills(db, opts.nowSec - COMBO_VIEW_DAYS * 86_400),
    opts,
  );
}

/**
 * 库里的组合单变了没有:成交的条数和最新时刻、查到腿的组合单条数和最近一次
 * 查腿的时刻。/api/combos 拿它当缓存键。
 */
export function comboHead(db: DB): string {
  const f = db
    .prepare("SELECT MAX(ts) AS ts, COUNT(*) AS n FROM combo_fills")
    .get() as { ts: number | null; n: number };
  const c = db
    .prepare("SELECT MAX(fetched_at) AS at, COUNT(fetched_at) AS n FROM combos")
    .get() as { at: number | null; n: number };
  return `${f.ts}:${f.n}:${c.at}:${c.n}`;
}

let fillsMemo: { key: string; since: number; fills: ComboFillView[] } | null =
  null;

/**
 * 近 COMBO_VIEW_DAYS 天收录的成交配上腿,按库里的变化记一份(单槽,库一变就换;
 * 窗口只往后走,所以旧的那份够用,直到库变了)。筛选每次在 buildComboView 里
 * 现算。站内 /api/combos 与对外 /api/combo-radar 共用这一份。
 */
export function loadRecentComboFills(db: DB, nowSec: number): ComboFillView[] {
  const since = nowSec - COMBO_VIEW_DAYS * 86_400;
  const key = `${db.name}:${comboHead(db)}`;
  if (fillsMemo?.key !== key || fillsMemo.since > since) {
    fillsMemo = { key, since, fills: loadComboFills(db, since) };
  }
  return fillsMemo.fills;
}

/** 钱包在本站的读数(与大赢家同一口径)。 */
export interface ComboWalletLocal {
  status: PoolStatus;
  score: number | null;
  isMarketMaker: boolean;
}

/** GET /api/combos 的响应(页面与路由共用)。 */
export interface ComboResponse {
  /** 上一轮的统计(不带上游原始报错);null = 引擎还没跑过。 */
  run: Omit<ComboRun, "error"> | null;
  /** 最近一次成功读到成交流比 STALE_AFTER_SEC 还旧。 */
  stale: boolean;
  minUsd: number;
  status: ComboStatusFilter;
  q: string;
  day: ComboSummary;
  /** 符合筛选的成交笔数(fills 只给前 VIEW_LIMIT 笔)。 */
  total: number;
  fills: (ComboFillView & { local: ComboWalletLocal })[];
  markets: ComboMarketView[];
  pendingLegs: number;
  /** 结算战绩(lib/comboRecord.ts):收录的全部组合单,不受筛选影响。 */
  record: ComboRecord;
  /** 每天的买入笔数和金额(lib/comboDaily.ts,图表化 V27):收录的全部,不受筛选影响。 */
  daily: ComboDaily;
  error?: string;
}

/** 页面:最近一次成功读到成交流比这更旧就标琥珀。 */
export const STALE_AFTER_SEC = COMBO_STALE_MIN * 60;

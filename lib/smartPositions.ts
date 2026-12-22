import { z } from "zod";
import { prunePositionBuilds, recordPositionBuilds } from "./passiveBuilds";
import { displayName } from "./bigWinners";
import { dataApiV2PageUrl, readV2Page } from "./dataApiV2";
import type { DB } from "./db";
import { fetchWithRetry } from "./fetchWithRetry";
import { getMarketMeta } from "./gamma";
import type {
  HoldingSettlement,
  SettlementOverview,
} from "./holdingsSettlement";
import type { HoldingsCatTrend } from "./holdingsCatTrend";
import type { HoldingsMap } from "./holdingsMap";
import {
  FRESH_DAYS,
  HEDGE_RATIO,
  LONG_DAYS,
  MOVES_KEEP_DAYS,
  RANK_CAP_USD,
  ROW_MAX_AGE_HOURS,
  ROWS_PER_WALLET,
  SNAPSHOT_EVERY_MIN,
  STALE_AFTER_HOURS,
  WALLET_FLOOR_USD,
  type HoldFilter,
  type SettleFilter,
} from "./holdingsRules";
import { mapLimit } from "./mapLimit";
import {
  confirmExits,
  insertMove,
  loadWalletStates,
  planWallets,
  posKey,
  retractExit,
  saveWalletState,
  sweepExitConfirmations,
} from "./positionMoves";
import { MARKET_MAKER_MIN_MARKETS } from "./walletStats";

// 聪明钱持仓榜(2026-11-03,Data API v2)。共识页从窗口内的成交出发(谁刚买),
// 这里从当前持仓出发(谁押着不放):每小时把池子里每个钱包的未平仓位拍一次快照,
// 按市场汇总两边的人数、市值、建仓均价对比现价、浮盈亏和建仓时间。最近没动过的
// 仓位也看得到,这是成交流看不到的那一半。
//
// **只是展示**:不发信号、不进策略、不改任何公开数字。每天最后一次快照按「市场 ×
// 一边」存进 smart_positions_daily(≥ 2 个钱包的才存),攒够两周再决定要不要像
// 共识那样先跑验证期、再当信号发。每一轮还和每个钱包上一份持仓比一次,新开 /
// 加仓 / 减仓 / 清仓记进 smart_position_moves(持仓变动流,规则在
// lib/positionMoves.ts 文件头)。
//
// 上游,2026-11-03 线上实测(原样行见 smartPositions.test.ts):
//   - /v2/positions?user=…&status=OPEN&sort_by=CURRENT_VALUE&sort_direction=DESC,
//     每个钱包一次请求,只取市值最大的 ROWS_PER_WALLET 行。这个路由限 200 次 /
//     10 秒(超了回 429 + Retry-After,fetchWithRetry 会等),这里 3 路并发,
//     几百个钱包一分钟上下跑完。
//   - status=OPEN 照样混进已结算、等赎回的行(status REDEEMABLE、redeemable
//     true、市值 0),一律不收。
//   - `avg_price` = entry_cost_usdc / current_size(不含手续费),`unrealized_pnl`
//     = current_value − entry_cost_usdc。这里的均价和浮盈亏都从 entry_cost_usdc
//     算,两者同一个成本口径。
//   - first_entry_at / last_event_at 是 epoch 秒,前者给持有时长。
//   - 上游的 mergeable 标的是「两边都有份额、可以合并赎回」的仓。是不是对冲,
//     这里按两边的市值自己判(见 aggregateHoldings),mergeable 只存不用来判。
//
// 不打心跳(worker/embeddedEngine.ts 那段有写):这是展示用的循环,停了不该让
// /api/health 变红,更不该连累信号投递(投递循环看的就是健康检查)。快照时间
// 存在 config 里,页面自己判断旧不旧。

// 口径常数(门槛、对冲倍数、封顶、持有时长、筛选项、每个钱包取几行)在 ./holdingsRules,页面
// 也读那一份;这里只放引擎和存取自己的参数。
export {
  DEFAULT_MIN_WALLETS,
  HEDGE_RATIO,
  HOLD_FILTERS,
  MIN_WALLET_CHOICES,
  RANK_CAP_USD,
  ROWS_PER_WALLET,
  WALLET_FLOOR_USD,
  type HoldFilter,
} from "./holdingsRules";

/** 两次快照的间隔。 */
export const SNAPSHOT_EVERY_SEC = SNAPSHOT_EVERY_MIN * 60;
/** 整轮都失败(上游挂了)后多久再试。 */
export const RETRY_AFTER_SEC = 10 * 60;
const FETCH_CONCURRENCY = 3;

export const FRESH_SEC = FRESH_DAYS * 86_400;
export const LONG_SEC = LONG_DAYS * 86_400;

/** 页面:最近一次快照比这更旧就标琥珀。 */
export const STALE_AFTER_SEC = STALE_AFTER_HOURS * 3600;
/**
 * 汇总时只用「最新快照往前这么久以内」的行:某个钱包这一轮没取到,沿用它上一两轮
 * 的持仓;连着三轮取不到就不再算它。
 */
export const ROW_MAX_AGE_SEC = ROW_MAX_AGE_HOURS * 3600;
/** 取不到的钱包,行在表里最多留这么久。 */
const ROW_PURGE_AFTER_SEC = 24 * 3600;

/** 按天存档:只存 ≥ 这么多个钱包的一边;留这么多天。 */
export const DAILY_MIN_WALLETS = 2;
export const DAILY_KEEP_DAYS = 180;

const RUN_KEY = "smart_positions_run";
const DUST_USD = 1;

const num = z.preprocess(
  (v) => (typeof v === "string" && v.trim() !== "" ? Number(v) : v),
  z.number().finite(),
);
const optNum = num.nullable().optional().catch(null);
const optStr = z.string().nullable().optional().catch(null);
const optSec = z
  .preprocess(
    (v) => (typeof v === "string" && v.trim() !== "" ? Number(v) : v),
    z.number().int().positive(),
  )
  .nullable()
  .optional()
  .catch(null);

const RowSchema = z.object({
  condition_id: z.string().regex(/^0x[0-9a-fA-F]{64}$/),
  outcome_index: z.number().int(),
  outcome: optStr,
  title: optStr,
  slug: optStr,
  event_slug: optStr,
  event_title: optStr,
  group_item_title: optStr,
  end_date: optStr,
  name: optStr,
  current_size: num,
  avg_price: optNum,
  entry_cost_usdc: optNum,
  current_price: optNum,
  current_value: num,
  first_entry_at: optSec,
  last_event_at: optSec,
  status: optStr,
  redeemable: z.boolean().nullable().optional().catch(null),
  mergeable: z.boolean().nullable().optional().catch(null),
});

/** 一个钱包在一个市场一边的仓(已归一)。 */
export interface SmartPosition {
  wallet: string; // 小写
  conditionId: string;
  outcomeIndex: 0 | 1;
  outcome: string;
  title: string;
  slug: string;
  eventSlug: string;
  /**
   * 事件名和这一档的短名(2026-12-04 起 /v2/positions 的行带 event_title、group_item_title;
   * 下一轮脑暴 W6)。多结果事件(负风险盘)里一个市场是一档,表里写「档名 + 事件名」比整句
   * 问题好认。上游没给是空串;老行(加列之前存的)读出来也是空串。
   */
  eventTitle?: string;
  groupItemTitle?: string;
  endDate: string | null;
  name: string | null;
  size: number; // 股数
  costUsd: number; // 不含手续费的成本 = entry_cost_usdc
  curPrice: number | null;
  valueUsd: number; // 现值
  firstEntryAt: number | null;
  lastEventAt: number | null;
  mergeable: boolean;
}

/** 入库后多一个快照时刻。 */
export interface StoredPosition extends SmartPosition {
  fetchedAt: number;
}

/**
 * 纯函数:一个钱包的 /v2/positions 原始行 → 还开着的仓。已结算(redeemable 或
 * status 不是 OPEN)、不是 0/1 两边的、缺成本的、市值和成本都不到 $1 的不收;
 * 同一边出现两次只留第一行(上游按市值降序,第一行是大的)。
 */
export function parsePositions(
  wallet: string,
  raw: unknown[],
): SmartPosition[] {
  const w = wallet.toLowerCase();
  const out: SmartPosition[] = [];
  const seen = new Set<string>();
  for (const row of raw) {
    const p = RowSchema.safeParse(row);
    if (!p.success) continue;
    const r = p.data;
    if (r.redeemable === true) continue;
    if (r.status != null && r.status.toUpperCase() !== "OPEN") continue;
    if (r.outcome_index !== 0 && r.outcome_index !== 1) continue;
    if (r.current_size <= 0) continue;
    const cost =
      r.entry_cost_usdc ??
      (r.avg_price != null ? r.avg_price * r.current_size : null);
    if (cost == null || cost < 0) continue;
    if (r.current_value < DUST_USD && cost < DUST_USD) continue;
    const cid = r.condition_id.toLowerCase();
    const key = `${cid}:${r.outcome_index}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      wallet: w,
      conditionId: cid,
      outcomeIndex: r.outcome_index,
      outcome: (r.outcome ?? "").trim(),
      title: (r.title ?? "").trim(),
      slug: r.slug ?? "",
      eventSlug: r.event_slug ?? "",
      eventTitle: (r.event_title ?? "").trim(),
      groupItemTitle: (r.group_item_title ?? "").trim(),
      endDate: r.end_date || null,
      name: displayName(r.name),
      size: r.current_size,
      costUsd: cost,
      curPrice: r.current_price ?? null,
      valueUsd: Math.max(0, r.current_value),
      firstEntryAt: r.first_entry_at ?? null,
      lastEventAt: r.last_event_at ?? null,
      mergeable: r.mergeable === true,
    });
  }
  return out;
}

export interface WalletBook {
  positions: SmartPosition[];
  /** 后面还有行、且这一页最小的一行仍过门槛:门槛以上的仓可能没取全。 */
  truncated: boolean;
  /** 上游没有下一页:整本都在这一页。只有整本,「这一轮不见了」才能当清仓。 */
  complete: boolean;
  /**
   * 上游标成已结算、等赎回的仓(posKey):parsePositions 不收它们,它们从持仓里
   * 消失是结算,不是清仓。
   */
  settledKeys: string[];
}

const SettledRowSchema = z.object({
  condition_id: z.string().regex(/^0x[0-9a-fA-F]{64}$/),
  outcome_index: z.number().int(),
  status: optStr,
  redeemable: z.boolean().nullable().optional().catch(null),
});

/** 纯函数:原始行里已结算(redeemable 或 status 不是 OPEN)的仓,按 posKey。 */
export function settledKeysOf(raw: unknown[]): string[] {
  const out = new Set<string>();
  for (const row of raw) {
    const p = SettledRowSchema.safeParse(row);
    if (!p.success) continue;
    const r = p.data;
    if (
      r.redeemable === true ||
      (r.status != null && r.status.toUpperCase() !== "OPEN")
    ) {
      out.add(posKey(r.condition_id.toLowerCase(), r.outcome_index));
    }
  }
  return [...out];
}

function rawValue(row: unknown): number {
  const v = num.safeParse(
    (row as { current_value?: unknown } | null)?.current_value,
  );
  return v.success ? v.data : 0;
}

/**
 * 一个钱包的持仓,一次请求。`cacheBust` 是整轮共用的 `_cb`:探测时有的 v2 URL
 * 读到过旧响应(/v2/user-pnl、/v2/biggest-winners),是哪一层缓存的没定论;
 * 每小时的快照要的是这一刻的仓,一个从没请求过的 URL 哪层缓存都碰不到。
 */
export async function fetchWalletBook(
  wallet: string,
  cacheBust: string,
): Promise<WalletBook> {
  const url = dataApiV2PageUrl(
    "/positions",
    {
      user: wallet,
      status: "OPEN",
      filter_type: "TOKENS",
      filter_amount: 1,
      sort_by: "CURRENT_VALUE",
      sort_direction: "DESC",
      _cb: cacheBust,
    },
    ROWS_PER_WALLET,
    null,
  );
  const res = await fetchWithRetry(url, {
    timeoutMs: 10_000,
    headers: { "User-Agent": "polymarket-whalewatch" },
    label: "smartPositions",
  });
  if (!res.ok) throw new Error(`smartPositions ${res.status}`);
  const { rows, nextCursor } = readV2Page(await res.json());
  const last = rows.length > 0 ? rawValue(rows[rows.length - 1]) : 0;
  return {
    positions: parsePositions(wallet, rows),
    truncated: nextCursor !== null && last >= WALLET_FLOOR_USD,
    complete: nextCursor === null,
    settledKeys: settledKeysOf(rows),
  };
}

// ---------------------------------------------------------------- 汇总

export interface SideWallet {
  wallet: string;
  name: string | null;
  valueUsd: number;
  costUsd: number;
  size: number;
  avgPrice: number | null; // 成本 / 股数
  unrealizedUsd: number; // 现值 − 成本
  firstEntryAt: number | null;
  lastEventAt: number | null;
  /** 这个钱包在另一边也有仓、但小得多(市值);null = 只押了这一边。 */
  otherSideUsd: number | null;
  /** 本站读数,路由在返回前补上;汇总时为 null / false。 */
  score: number | null;
  isWhitelist: boolean;
}

export interface HoldingSide {
  outcomeIndex: 0 | 1;
  outcome: string;
  walletCount: number;
  valueUsd: number;
  costUsd: number;
  size: number;
  /** Σ成本 / Σ股数(按股数加权),与浮盈亏同一个成本口径。 */
  avgPrice: number | null;
  curPrice: number | null;
  unrealizedUsd: number;
  /** 这一边钱包里最早 / 最晚的首次建仓时刻。 */
  firstEntryMin: number | null;
  firstEntryMax: number | null;
  /** 每个钱包都有建仓时间;缺一个,「刚建仓 / 拿了很久」就不判。 */
  entryComplete: boolean;
  /** 排序用:每个钱包最多计 RANK_CAP_USD。 */
  rankUsd: number;
  /** 最大一户占这一边市值的比例(0–1)。 */
  topShare: number;
  wallets: SideWallet[]; // 按市值降序
}

export interface HedgedWallet {
  wallet: string;
  name: string | null;
  /** 两边各自的市值:[outcome 0, outcome 1]。 */
  valueUsd: [number, number];
}

export interface HoldingMarket {
  conditionId: string;
  title: string;
  slug: string;
  eventSlug: string;
  /** 事件名、这一档的短名(多结果事件才有,见 SmartPosition);没有是空串。 */
  eventTitle: string;
  groupItemTitle: string;
  endDate: string | null;
  /** 有人头的一边,人多的在前(同人数比市值);至少一边。 */
  sides: HoldingSide[];
  /** 两边仓位差不多大的钱包:不算进任何一边,单列。 */
  hedged: HedgedWallet[];
}

/** 一个仓的金额:成本和现值取大的(人头门槛、仓位总表的金额下限都看它)。 */
export const stake = (p: SmartPosition): number =>
  Math.max(p.valueUsd, p.costUsd);

/**
 * 一个钱包在一个市场两边都有仓:大的一边市值不到小的一边 HEDGE_RATIO 倍(两边都是 0
 * 也算)就是对冲。持仓榜(两边都不算人头)和仓位总表(照列、标出来)用同一条。
 */
export function isHedge(valueA: number, valueB: number): boolean {
  const major = Math.max(valueA, valueB);
  const minor = Math.min(valueA, valueB);
  return !(major > 0 && major >= HEDGE_RATIO * minor);
}

function compareSides(a: HoldingSide, b: HoldingSide): number {
  return (
    b.walletCount - a.walletCount ||
    b.valueUsd - a.valueUsd ||
    a.outcomeIndex - b.outcomeIndex
  );
}

function buildSide(
  outcomeIndex: 0 | 1,
  outcome: string,
  curPrice: number | null,
  wallets: SideWallet[],
): HoldingSide {
  wallets.sort(
    (a, b) => b.valueUsd - a.valueUsd || (a.wallet < b.wallet ? -1 : 1),
  );
  let valueUsd = 0;
  let costUsd = 0;
  let size = 0;
  let rankUsd = 0;
  let top = 0;
  let firstEntryMin: number | null = null;
  let firstEntryMax: number | null = null;
  let entryComplete = true;
  for (const w of wallets) {
    valueUsd += w.valueUsd;
    costUsd += w.costUsd;
    size += w.size;
    rankUsd += Math.min(w.valueUsd, RANK_CAP_USD);
    top = Math.max(top, w.valueUsd);
    if (w.firstEntryAt == null) {
      entryComplete = false;
    } else {
      firstEntryMin =
        firstEntryMin == null
          ? w.firstEntryAt
          : Math.min(firstEntryMin, w.firstEntryAt);
      firstEntryMax =
        firstEntryMax == null
          ? w.firstEntryAt
          : Math.max(firstEntryMax, w.firstEntryAt);
    }
  }
  return {
    outcomeIndex,
    outcome,
    walletCount: wallets.length,
    valueUsd,
    costUsd,
    size,
    avgPrice: size > 0 ? costUsd / size : null,
    curPrice,
    unrealizedUsd: valueUsd - costUsd,
    firstEntryMin,
    firstEntryMax,
    entryComplete,
    rankUsd,
    topShare: valueUsd > 0 ? top / valueUsd : 0,
    wallets,
  };
}

function toSideWallet(
  p: SmartPosition,
  other: SmartPosition | null,
): SideWallet {
  return {
    wallet: p.wallet,
    name: p.name,
    valueUsd: p.valueUsd,
    costUsd: p.costUsd,
    size: p.size,
    avgPrice: p.size > 0 ? p.costUsd / p.size : null,
    unrealizedUsd: p.valueUsd - p.costUsd,
    firstEntryAt: p.firstEntryAt,
    lastEventAt: p.lastEventAt,
    otherSideUsd: other ? other.valueUsd : null,
    score: null,
    isWhitelist: false,
  };
}

/**
 * 纯函数:快照里的仓 → 按市场汇总、排好序的持仓榜。
 *
 * 一个钱包在一个市场只算一个人头,而且只算在一边:
 *   - 只押一边:那一边的仓(成本和现值取大的)≥ WALLET_FLOOR_USD 才算;
 *   - 两边都有:大的一边市值 ≥ 小的一边的 HEDGE_RATIO 倍,只算在大的一边(小的
 *     一边记在 otherSideUsd 里给人看);否则是对冲,两边都不算,单列在 hedged。
 *
 * 排序看人最多的一边:人数 → 封顶市值(每个钱包最多计 RANK_CAP_USD)→ 市值。
 */
export function aggregateHoldings(rows: StoredPosition[]): HoldingMarket[] {
  type Acc = {
    head: StoredPosition; // 最新的一行,给标题、链接
    names: [string, string];
    prices: [StoredPosition | null, StoredPosition | null]; // 每边最新的一行
    byWallet: Map<string, [StoredPosition | null, StoredPosition | null]>;
  };
  const markets = new Map<string, Acc>();
  for (const r of rows) {
    let m = markets.get(r.conditionId);
    if (!m) {
      m = {
        head: r,
        names: ["", ""],
        prices: [null, null],
        byWallet: new Map(),
      };
      markets.set(r.conditionId, m);
    }
    if (r.fetchedAt > m.head.fetchedAt) m.head = r;
    if (r.outcome && !m.names[r.outcomeIndex])
      m.names[r.outcomeIndex] = r.outcome;
    const pr = m.prices[r.outcomeIndex];
    if (r.curPrice != null && (!pr || r.fetchedAt > pr.fetchedAt)) {
      m.prices[r.outcomeIndex] = r;
    }
    let pair = m.byWallet.get(r.wallet);
    if (!pair) {
      pair = [null, null];
      m.byWallet.set(r.wallet, pair);
    }
    pair[r.outcomeIndex] = r;
  }

  const out: HoldingMarket[] = [];
  for (const [conditionId, m] of markets) {
    const perSide: [SideWallet[], SideWallet[]] = [[], []];
    const hedged: HedgedWallet[] = [];
    for (const [wallet, [a, b]] of m.byWallet) {
      if (a && b) {
        const [major, minor] = a.valueUsd >= b.valueUsd ? [a, b] : [b, a];
        if (!isHedge(a.valueUsd, b.valueUsd)) {
          if (stake(major) >= WALLET_FLOOR_USD) {
            perSide[major.outcomeIndex].push(toSideWallet(major, minor));
          }
        } else if (Math.max(stake(a), stake(b)) >= WALLET_FLOOR_USD) {
          hedged.push({
            wallet,
            name: a.name ?? b.name,
            valueUsd: [a.valueUsd, b.valueUsd],
          });
        }
        continue;
      }
      const only = (a ?? b) as StoredPosition;
      if (stake(only) >= WALLET_FLOOR_USD) {
        perSide[only.outcomeIndex].push(toSideWallet(only, null));
      }
    }
    const sides: HoldingSide[] = [];
    for (const i of [0, 1] as const) {
      if (perSide[i].length === 0) continue;
      sides.push(
        buildSide(i, m.names[i], m.prices[i]?.curPrice ?? null, perSide[i]),
      );
    }
    if (sides.length === 0) continue;
    sides.sort(compareSides);
    hedged.sort(
      (x, y) =>
        y.valueUsd[0] + y.valueUsd[1] - (x.valueUsd[0] + x.valueUsd[1]) ||
        (x.wallet < y.wallet ? -1 : 1),
    );
    out.push({
      conditionId,
      title: m.head.title || conditionId,
      slug: m.head.slug,
      eventSlug: m.head.eventSlug,
      eventTitle: m.head.eventTitle ?? "",
      groupItemTitle: m.head.groupItemTitle ?? "",
      endDate: m.head.endDate,
      sides,
      hedged,
    });
  }
  out.sort((x, y) => {
    const a = x.sides[0];
    const b = y.sides[0];
    return (
      b.walletCount - a.walletCount ||
      b.rankUsd - a.rankUsd ||
      b.valueUsd - a.valueUsd ||
      (x.conditionId < y.conditionId ? -1 : 1)
    );
  });
  return out;
}

// ---------------------------------------------------------------- 筛选

/** 一次最多返回多少个市场;每边最多列多少个钱包。 */
export const VIEW_LIMIT = 100;
export const WALLETS_PER_SIDE = 25;

/** 这一边按持有时长归不归这个筛选。按快照时刻算,不按现在。 */
export function sideMatches(
  side: HoldingSide,
  hold: HoldFilter,
  atSec: number,
): boolean {
  if (hold === "all") return true;
  if (!side.entryComplete) return false;
  if (side.firstEntryMin == null || side.firstEntryMax == null) return false;
  return hold === "fresh"
    ? atSec - side.firstEntryMin <= FRESH_SEC
    : atSec - side.firstEntryMax >= LONG_SEC;
}

/**
 * 纯函数:持仓榜 → 这一屏。一个市场只要有一边人数 ≥ minWallets、而且这一边
 * 符合持有时长筛选,就整个市场列出来(另一边照列,给对照)。搜索看标题和 slug。
 */
export function filterHoldings(
  markets: HoldingMarket[],
  opts: {
    hold: HoldFilter;
    minWallets: number;
    q: string;
    atSec: number;
    limit?: number;
  },
): { total: number; markets: HoldingMarket[] } {
  const needle = opts.q.trim().toLowerCase();
  const matched = markets.filter(
    (m) =>
      (needle === "" ||
        m.title.toLowerCase().includes(needle) ||
        m.slug.toLowerCase().includes(needle) ||
        m.eventTitle.toLowerCase().includes(needle) ||
        m.groupItemTitle.toLowerCase().includes(needle)) &&
      m.sides.some(
        (s) =>
          s.walletCount >= opts.minWallets &&
          sideMatches(s, opts.hold, opts.atSec),
      ),
  );
  return {
    total: matched.length,
    markets: matched.slice(0, opts.limit ?? VIEW_LIMIT),
  };
}

/**
 * 站内持仓榜的一行:汇总好的市场,加上前列市场的 UMA 结算进度(只给跟踪着、查到过的
 * 市场;lib/holdingsSettlement)。
 */
export interface HoldingsMarketRow extends HoldingMarket {
  settlement: HoldingSettlement | null;
}

/** GET /api/holdings 的响应(页面与路由共用)。 */
export interface HoldingsResponse {
  /** 最近一次成功快照的时刻;null = 还没拍过。 */
  snapshotAt: number | null;
  /** 最近一次快照比 STALE_AFTER_SEC 还旧。 */
  stale: boolean;
  /** 上一轮快照的统计(覆盖了几个钱包、几个没取到);null = 引擎还没跑过。 */
  run: Omit<SnapshotRun, "firstError"> | null;
  hold: HoldFilter;
  minWallets: number;
  q: string;
  /** all = 全部;active = 只看前列市场里在挑战期或争议中的。 */
  settle: SettleFilter;
  /** 前列市场结算进度的总览:最近一轮什么时候查的、各阶段几个。 */
  settlement: SettlementOverview;
  /** 符合筛选的市场总数(markets 只给前 VIEW_LIMIT 个)。 */
  total: number;
  /** 快照里至少在一个市场算了人头的钱包数。 */
  walletsInPlay: number;
  markets: HoldingsMarketRow[];
  /**
   * 页面最上面的聪明钱仓位地图(图表化 V24,lib/holdingsMap.ts):整张快照,不跟上面
   * 这几个筛选走。
   */
  map: HoldingsMap;
  /** 聪明钱敞口 · 按品类(图表化 V25,lib/holdingsCatTrend.ts):按天存档按品类加,不跟筛选走。 */
  catTrend: HoldingsCatTrend;
  error?: string;
}

// ---------------------------------------------------------------- 存取

/** smart_positions 和低价埋伏的 smart_cheap_positions 同一组列(./cheapPositions.ts 也用)。 */
export const SELECT_COLS = `wallet, condition_id, outcome_index, outcome, title, slug,
  event_slug, end_date, name, size, cost_usd, cur_price, value_usd,
  first_entry_at, last_event_at, mergeable, fetched_at, event_title, group_item_title`;

export const SELECT_PLACEHOLDERS = SELECT_COLS.split(",")
  .map(() => "?")
  .join(", ");

export type DbRow = {
  wallet: string;
  condition_id: string;
  outcome_index: number;
  outcome: string | null;
  title: string | null;
  slug: string | null;
  event_slug: string | null;
  end_date: string | null;
  name: string | null;
  size: number;
  cost_usd: number;
  cur_price: number | null;
  value_usd: number;
  first_entry_at: number | null;
  last_event_at: number | null;
  mergeable: number;
  fetched_at: number;
  event_title: string | null;
  group_item_title: string | null;
};

export function fromDb(r: DbRow): StoredPosition {
  return {
    wallet: r.wallet,
    conditionId: r.condition_id,
    outcomeIndex: r.outcome_index === 1 ? 1 : 0,
    outcome: r.outcome ?? "",
    title: r.title ?? "",
    slug: r.slug ?? "",
    eventSlug: r.event_slug ?? "",
    eventTitle: r.event_title ?? "",
    groupItemTitle: r.group_item_title ?? "",
    endDate: r.end_date,
    name: r.name,
    size: r.size,
    costUsd: r.cost_usd,
    curPrice: r.cur_price,
    valueUsd: r.value_usd,
    firstEntryAt: r.first_entry_at,
    lastEventAt: r.last_event_at,
    mergeable: r.mergeable === 1,
    fetchedAt: r.fetched_at,
  };
}

/** 最新快照(加上最近没取到、沿用上一两轮的钱包)。 */
export function loadLatestSnapshot(db: DB): {
  snapshotAt: number | null;
  rows: StoredPosition[];
} {
  const head = db
    .prepare("SELECT MAX(fetched_at) AS ts FROM smart_positions")
    .get() as { ts: number | null };
  if (head.ts == null) return { snapshotAt: null, rows: [] };
  const rows = db
    .prepare(`SELECT ${SELECT_COLS} FROM smart_positions WHERE fetched_at >= ?`)
    .all(head.ts - ROW_MAX_AGE_SEC) as DbRow[];
  return { snapshotAt: head.ts, rows: rows.map(fromDb) };
}

/** 汇总好的最新快照:持仓榜的全部市场(未筛选)与算了人头的钱包数。 */
export interface HoldingsAggregate {
  snapshotAt: number | null;
  markets: HoldingMarket[];
  walletsInPlay: number;
}

let aggregateMemo: (HoldingsAggregate & { key: string }) | null = null;

/**
 * 最新快照 → 汇总。按「库文件 + 最新快照时刻 + 行数」记一份(单槽,新快照进来
 * 自然换掉,不会越攒越多);筛选、搜索、本站读数由调用方每次现算。站内
 * /api/holdings 与对外 /api/holdings-board 共用这一份,一张快照只汇总一次。
 */
export function loadHoldingsAggregate(db: DB): HoldingsAggregate {
  const head = db
    .prepare("SELECT MAX(fetched_at) AS ts, COUNT(*) AS n FROM smart_positions")
    .get() as { ts: number | null; n: number };
  const key = `${db.name}:${head.ts}:${head.n}`;
  if (aggregateMemo?.key !== key) {
    const snap = loadLatestSnapshot(db);
    const markets = aggregateHoldings(snap.rows);
    const wallets = new Set<string>();
    for (const m of markets) {
      for (const side of m.sides)
        for (const w of side.wallets) wallets.add(w.wallet);
    }
    aggregateMemo = {
      key,
      snapshotAt: snap.snapshotAt,
      markets,
      walletsInPlay: wallets.size,
    };
  }
  const { key: _key, ...out } = aggregateMemo;
  return out;
}

/** 上一轮快照跑得怎么样(存在 config,页面拿它说「覆盖了几个钱包」)。 */
export interface SnapshotRun {
  startedAt: number;
  finishedAt: number;
  /** 这一轮要拍的钱包(池子去掉做市)。 */
  pool: number;
  /** 判成做市、不拍的钱包。 */
  skippedMm: number;
  ok: number;
  failed: number;
  /** 仓位多到一页装不下、只取了市值最大那部分的钱包。 */
  truncated: number;
  /** 这一轮写进去的行。 */
  rows: number;
  /** 第一条失败原因(给运维看,页面不显示原文)。 */
  firstError: string | null;
  /**
   * 持仓变动流(lib/positionMoves.ts)。compared:和上一份比过的钱包;moves:记下
   * 的变动;held:读空了先不信的钱包(也算在 failed 里,行照旧);exitsUnconfirmed:
   * 市场关没关查不到、这一轮没记的清仓;retracted:上一轮漏读、撤掉的清仓;
   * inconsistent:两份读得不一致、没记的变动。2026-11-04 以前的记录里没有,读成 0。
   */
  compared: number;
  moves: number;
  held: number;
  exitsUnconfirmed: number;
  retracted: number;
  inconsistent: number;
}

const counter = z.number().catch(0);

const RunSchema = z.object({
  startedAt: z.number(),
  finishedAt: z.number(),
  pool: z.number(),
  skippedMm: z.number(),
  ok: z.number(),
  failed: z.number(),
  truncated: z.number(),
  rows: z.number(),
  firstError: z.string().nullable().catch(null),
  compared: counter,
  moves: counter,
  held: counter,
  exitsUnconfirmed: counter,
  retracted: counter,
  inconsistent: counter,
});

export function readLastRun(db: DB): SnapshotRun | null {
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

/** 快照的池子:白名单里不是做市机器人的钱包(低价埋伏 ./cheapPositions.ts 也用这一份)。 */
export function loadPool(db: DB): { wallets: string[]; skippedMm: number } {
  // 与共识同一个池子、同一条做市判定(getAllSmartTags):没有 wallet_stats 的
  // 钱包照算 —— 判做市要证据,不能靠缺数据。库里的地址有混合大小写的(手工
  // 加的白名单),wallet_stats 的键是小写,所以按 lower() 连。
  const rows = db
    .prepare(
      `SELECT sw.address AS address, ws.markets_traded AS mt
       FROM smart_wallets sw
       LEFT JOIN wallet_stats ws ON ws.wallet = lower(sw.address)`,
    )
    .all() as { address: string; mt: number | null }[];
  const wallets = new Set<string>();
  const mms = new Set<string>();
  for (const r of rows) {
    const w = r.address.toLowerCase();
    if (r.mt != null && r.mt >= MARKET_MAKER_MIN_MARKETS) mms.add(w);
    else wallets.add(w);
  }
  for (const w of mms) wallets.delete(w);
  return { wallets: [...wallets].sort(), skippedMm: mms.size };
}

const utcDay = (sec: number): string =>
  new Date(sec * 1000).toISOString().slice(0, 10);

/** 当天的存档:整天只留最后一次快照(先删后写,掉到门槛以下的一边不残留)。 */
function writeDaily(db: DB, markets: HoldingMarket[], snapshotAt: number) {
  const day = utcDay(snapshotAt);
  const ins = db.prepare(
    `INSERT OR REPLACE INTO smart_positions_daily (day, condition_id, outcome_index, outcome, title, wallets, value_usd, cost_usd, size, cur_price, first_entry_min, first_entry_max, hedged, snapshot_ts, event_slug)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  db.transaction(() => {
    db.prepare("DELETE FROM smart_positions_daily WHERE day = ?").run(day);
    for (const m of markets) {
      for (const s of m.sides) {
        if (s.walletCount < DAILY_MIN_WALLETS) continue;
        ins.run(
          day,
          m.conditionId,
          s.outcomeIndex,
          s.outcome,
          m.title,
          s.walletCount,
          s.valueUsd,
          s.costUsd,
          s.size,
          s.curPrice,
          s.firstEntryMin,
          s.firstEntryMax,
          m.hedged.length,
          snapshotAt,
          m.eventSlug || null,
        );
      }
    }
    db.prepare("DELETE FROM smart_positions_daily WHERE day < ?").run(
      utcDay(snapshotAt - DAILY_KEEP_DAYS * 86_400),
    );
  })();
}

export interface SnapshotDeps {
  fetchBook?: (wallet: string, cacheBust: string) => Promise<WalletBook>;
  nowSec?: () => number;
  /**
   * 清仓候选的市场关了没有:conditionId → closed。查不到的不在表里(那几笔这一轮
   * 不记)。默认问 gamma(getMarketMeta:开着的市场缓存 10 分钟,关了的一直缓存)。
   */
  marketClosed?: (
    db: DB,
    conditionIds: string[],
  ) => Promise<Map<string, boolean>>;
}

const MARKET_STATE_TTL_SEC = 10 * 60;

async function gammaMarketClosed(
  db: DB,
  conditionIds: string[],
): Promise<Map<string, boolean>> {
  const metas = await getMarketMeta(db, conditionIds, {
    ttlSec: MARKET_STATE_TTL_SEC,
  });
  return new Map(
    Object.entries(metas).map(([cid, m]) => [cid.toLowerCase(), m.closed]),
  );
}

/** 表里现在的行,按钱包分组(比之前读一次)。 */
function loadRowsByWallet(db: DB): Map<string, StoredPosition[]> {
  const rows = db
    .prepare(`SELECT ${SELECT_COLS} FROM smart_positions`)
    .all() as DbRow[];
  const out = new Map<string, StoredPosition[]>();
  for (const r of rows) {
    const p = fromDb(r);
    const list = out.get(p.wallet);
    if (list) list.push(p);
    else out.set(p.wallet, [p]);
  }
  return out;
}

/**
 * 拍一次快照:池子里每个非做市钱包一次请求,取到的整钱包替换,取不到的留着上一轮
 * 的行(汇总时最多沿用 ROW_MAX_AGE_SEC);离开池子或改判做市的钱包整个删掉。
 * 至少一个钱包取到才更新当天的存档。
 *
 * 替换之前先和上一份比,变动写进 smart_position_moves(lib/positionMoves.ts)。
 * 读空了先不信的钱包(held)不替换,算在 failed 里。
 */
export async function runSmartPositionsSnapshot(
  db: DB,
  deps: SnapshotDeps = {},
): Promise<SnapshotRun> {
  const fetchBook = deps.fetchBook ?? fetchWalletBook;
  const marketClosed = deps.marketClosed ?? gammaMarketClosed;
  const now = deps.nowSec ?? (() => Math.floor(Date.now() / 1000));
  const startedAt = now();
  const { wallets, skippedMm } = loadPool(db);
  const cacheBust = startedAt.toString(36);
  const results = await mapLimit(wallets, FETCH_CONCURRENCY, async (wallet) => {
    try {
      return { wallet, book: await fetchBook(wallet, cacheBust), error: null };
    } catch (e) {
      return {
        wallet,
        book: null,
        error: e instanceof Error ? e.message : String(e),
      };
    }
  });
  const finishedAt = now();

  // 和上一份比:先在内存里比完,清仓候选的市场状态要问 gamma(异步),写库在下面
  // 同一个事务里。这张表只有这个循环写,中间不会被别人改。
  const prevRows = loadRowsByWallet(db);
  const states = loadWalletStates(db);
  const { plans } = planWallets(
    results.flatMap((r) =>
      r.book
        ? [
            {
              wallet: r.wallet,
              complete: r.book.complete,
              positions: r.book.positions,
              settledKeys: r.book.settledKeys,
            },
          ]
        : [],
    ),
    prevRows,
    states,
    finishedAt,
  );
  const planOf = new Map(plans.map((p) => [p.wallet, p]));
  const exitIds = [
    ...new Set(
      plans.flatMap(
        (p) =>
          p.diff?.moves
            .filter((m) => m.kind === "exit")
            .map((m) => m.conditionId) ?? [],
      ),
    ),
  ];
  let closed = new Map<string, boolean>();
  if (exitIds.length > 0) {
    try {
      closed = await marketClosed(db, exitIds);
    } catch (e) {
      console.warn(
        "[smart-positions] market state lookup failed; exits held back:",
        e instanceof Error ? e.message : String(e),
      );
    }
  }

  let ok = 0;
  let failed = 0;
  let truncated = 0;
  let written = 0;
  let firstError: string | null = null;
  const tally = {
    compared: 0,
    moves: 0,
    held: 0,
    exitsUnconfirmed: 0,
    retracted: 0,
    inconsistent: 0,
  };
  const del = db.prepare("DELETE FROM smart_positions WHERE wallet = ?");
  let builds = 0;
  const delState = db.prepare(
    "DELETE FROM smart_positions_wallets WHERE wallet = ?",
  );
  const ins = db.prepare(
    `INSERT OR REPLACE INTO smart_positions (${SELECT_COLS})
     VALUES (${SELECT_PLACEHOLDERS})`,
  );
  const run: SnapshotRun = {
    startedAt,
    finishedAt,
    pool: wallets.length,
    skippedMm,
    ok: 0,
    failed: 0,
    truncated: 0,
    rows: 0,
    firstError: null,
    ...tally,
  };
  db.transaction(() => {
    for (const r of results) {
      if (!r.book) {
        failed++;
        firstError ??= r.error;
        continue;
      }
      const plan = planOf.get(r.wallet);
      if (plan?.action === "hold") {
        // 读空了先不信:行不动,记下这一轮;下一轮还是空才认(planWallets)。
        failed++;
        tally.held++;
        firstError ??= "empty book held back";
        const st = states.get(r.wallet);
        saveWalletState(db, r.wallet, {
          fetchedAt: st?.fetchedAt ?? plan.prevTs ?? finishedAt,
          complete: st?.complete ?? false,
          heldAt: finishedAt,
        });
        continue;
      }
      ok++;
      if (r.book.truncated) truncated++;
      // 被动建仓（拆单聚合 S32，./passiveBuilds.ts）：替换之前和上一次快照比成本，只写新表；只在这一轮
      // 本来就比（plan.diff）的钱包上比，出错只记日志，不碰下面原有的写表。
      if (plan?.diff) {
        try {
          builds += recordPositionBuilds(
            db,
            r.wallet,
            prevRows.get(r.wallet) ?? [],
            plan.diff.prevTs,
            r.book.positions,
            finishedAt,
          );
        } catch (e) {
          console.warn(
            "[smart-positions] position builds not recorded:",
            e instanceof Error ? e.message : String(e),
          );
        }
      }
      del.run(r.wallet);
      for (const p of r.book.positions) {
        ins.run(
          p.wallet,
          p.conditionId,
          p.outcomeIndex,
          p.outcome,
          p.title,
          p.slug,
          p.eventSlug,
          p.endDate,
          p.name,
          p.size,
          p.costUsd,
          p.curPrice,
          p.valueUsd,
          p.firstEntryAt,
          p.lastEventAt,
          p.mergeable ? 1 : 0,
          finishedAt,
          p.eventTitle ?? "",
          p.groupItemTitle ?? "",
        );
        written++;
      }
      saveWalletState(db, r.wallet, {
        fetchedAt: finishedAt,
        complete: r.book.complete,
        heldAt: null,
      });
      const diff = plan?.diff;
      if (!diff) continue;
      tally.compared++;
      tally.inconsistent += diff.inconsistent;
      for (const pos of diff.reappeared) {
        tally.retracted += retractExit(db, r.wallet, pos, diff.prevTs);
      }
      // 没撤掉的清仓从此定了(个人规则等这一刻才推清仓,lib/personalEvents.ts)。
      confirmExits(db, r.wallet, finishedAt);
      for (const m of diff.moves) {
        if (m.kind === "exit") {
          const c = closed.get(m.conditionId);
          if (c === undefined) {
            tally.exitsUnconfirmed++;
            continue;
          }
          if (c) continue; // 市场关了:是结算后赎回,不是清仓
        }
        insertMove(db, m);
        tally.moves++;
      }
    }
    const keep = new Set(wallets);
    const present = db
      .prepare(
        `SELECT wallet FROM smart_positions
         UNION SELECT wallet FROM smart_positions_wallets`,
      )
      .all() as { wallet: string }[];
    for (const { wallet } of present) {
      if (keep.has(wallet)) continue;
      del.run(wallet);
      delState.run(wallet);
    }
    db.prepare("DELETE FROM smart_positions WHERE fetched_at < ?").run(
      finishedAt - ROW_PURGE_AFTER_SEC,
    );
    // 行清掉了,这个钱包下一次取到就当新钱包(只存不比):和行一起清。
    db.prepare("DELETE FROM smart_positions_wallets WHERE fetched_at < ?").run(
      finishedAt - ROW_PURGE_AFTER_SEC,
    );
    // 行清掉了、或钱包离开了池子:那些清仓再也没机会比,也算定了。
    sweepExitConfirmations(db, finishedAt, finishedAt - ROW_PURGE_AFTER_SEC);
    db.prepare("DELETE FROM smart_position_moves WHERE ts < ?").run(
      finishedAt - MOVES_KEEP_DAYS * 86_400,
    );
    try {
      prunePositionBuilds(db, finishedAt);
    } catch (e) {
      console.warn(
        "[smart-positions] position builds not pruned:",
        e instanceof Error ? e.message : String(e),
      );
    }
    if (builds > 0) {
      console.log(`[smart-positions] ${builds} position build(s) recorded`);
    }
    Object.assign(run, {
      ok,
      failed,
      truncated,
      rows: written,
      firstError,
      ...tally,
    });
    db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run(
      RUN_KEY,
      JSON.stringify(run),
    );
  })();

  if (ok > 0) {
    const snap = loadLatestSnapshot(db);
    if (snap.snapshotAt != null) {
      writeDaily(db, aggregateHoldings(snap.rows), snap.snapshotAt);
    }
  }
  return run;
}

/**
 * 引擎循环每 10 分钟问一次:离上一轮开始满 55 分钟(或上一轮整轮失败、满 10
 * 分钟)才真拍。重启不会连拍,节拍漂移也不会拖成 70 分钟一次。null = 还没到点。
 */
export async function maybeSnapshotSmartPositions(
  db: DB,
  deps: SnapshotDeps = {},
): Promise<SnapshotRun | null> {
  const nowSec = (deps.nowSec ?? (() => Math.floor(Date.now() / 1000)))();
  const last = readLastRun(db);
  if (last) {
    const healthy = last.ok > 0 || last.pool === 0;
    const gap = healthy ? SNAPSHOT_EVERY_SEC - 5 * 60 : RETRY_AFTER_SEC;
    if (nowSec - last.startedAt < gap) return null;
  }
  return runSmartPositionsSnapshot(db, deps);
}

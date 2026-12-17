import { orderVerdictLine } from "../followVerdict";
import {
  buyReturn,
  type SmartTagLabel,
  type WalletRecordLabel,
} from "../alert";
import type { DB } from "../db";
import {
  MARKET_META_VERSION,
  tradeMarketContext,
  type MarketMeta,
} from "../gamma";
import { categoriesForChunked, gamePhaseFromMeta } from "../gamePhaseRead";
import { pushRecordLine } from "./mainBasis";
import { getSmartTags } from "../smartWallets";
import { readWalletRecordLabel } from "../walletStats";
import type {
  OrderChainView,
  OrderFlipInfo,
  OrderMessageExtras,
} from "./format";

// 合单消息要的数据（拆单聚合 S11）：一条链此刻的样子（只读库），和排版要的几样资质、语境（查库，
// 市场信息和钱包年龄可能走上游）。Telegram 的投递和 Discord 的投递时渲染都从这里取，规则和逐笔
// 路径的大额提醒一样，所以单笔合单的消息和逐笔提醒逐字相同。

interface ChainRow {
  root_id: number;
  rev: number;
  orders: number;
  fills: number;
  usd: number;
  shares: number;
  anchored_usd: number;
  exit_usd: number;
  exit_shares: number;
}

interface RootRow {
  wallet: string;
  asset: string;
  side: string;
  condition_id: string;
  outcome: string | null;
  outcome_index: number | null;
  title: string | null;
  slug: string | null;
  event_slug: string | null;
  first_ts: number;
  last_ts: number;
  vwap: number | null;
  flip_of: number | null;
}

// 反手链首条事件（flip）里记下的旧链；读不出来是 null（这时根消息照普通的首发写）。
function flipInfo(
  db: DB,
  rootId: number,
  flipOf: number,
): OrderFlipInfo | null {
  const row = db
    .prepare(
      "SELECT payload FROM order_events WHERE root_id = ? AND kind = 'flip' AND seq = 0",
    )
    .get(rootId) as { payload: string } | undefined;
  if (!row) return null;
  try {
    const p = JSON.parse(row.payload) as {
      prev?: {
        outcome?: string | null;
        usd?: number;
        shares?: number;
        exitShares?: number;
      };
    };
    const prev = p.prev;
    if (!prev || typeof prev.usd !== "number") return null;
    return {
      flipOf,
      outcome: prev.outcome ?? "",
      usd: prev.usd,
      shares: typeof prev.shares === "number" ? prev.shares : 0,
      exitShares: typeof prev.exitShares === "number" ? prev.exitShares : 0,
    };
  } catch {
    return null;
  }
}

/**
 * 链上计入主金额的成交（买入链上的卖出不算），asOf 给了就只取引擎在那一刻之前看到的（回复的回报行
 * 按事件那一刻的样子算），throughSeq 给了就只取链上到第几次出手为止的合单里的（S16 延迟出口的卡片）。
 */
export function chainFills(
  db: DB,
  rootId: number,
  asOf?: number,
  throughSeq?: number,
): { ts: number; size: number; price: number; tx: string }[] {
  const args: number[] = [rootId];
  if (asOf != null) args.push(asOf);
  if (throughSeq != null) args.push(throughSeq);
  return db
    .prepare(
      `SELECT f.ts, f.size, f.price, f.tx
         FROM order_fills f JOIN orders o ON o.id = f.order_id
        WHERE f.root_id = ? AND f.counted = 1 AND o.role != 'exit'
          ${asOf == null ? "" : "AND COALESCE(f.caught_at, f.ts) <= ?"}
          ${throughSeq == null ? "" : "AND o.seq <= ?"}
        ORDER BY f.ts, f.dedup_key`,
    )
    .all(...args) as {
    ts: number;
    size: number;
    price: number;
    tx: string;
  }[];
}

/** 链上到第几次出手为止的样子（S16 延迟出口的卡片按它渲染）：同向的合单加起来，买入链上的卖出只算它之前开始的。 */
interface ThroughRow {
  orders: number;
  fills: number | null;
  usd: number | null;
  shares: number | null;
  anchored_usd: number | null;
  first: number | null;
  last: number | null;
  open: number | null;
}

/**
 * 一条链此刻的样子；链或根合单不在库里是 null。throughSeq 给了是链上到这一次出手（orders.seq）为止的
 * 样子：合计、笔数、首末笔、全小单与否只算 seq 不超过它的同向合单，买入链上的卖出只算 seq 比它小的
 * （S16：延迟出口的卡片是那一张合单收单时的定稿，之后链上再进来的不算进去）。
 */
export function loadOrderChainView(
  db: DB,
  rootId: number,
  opts: { throughSeq?: number } = {},
): OrderChainView | null {
  const through = opts.throughSeq;
  const c = db
    .prepare(
      "SELECT root_id, rev, orders, fills, usd, shares, anchored_usd, exit_usd, exit_shares FROM order_chains WHERE root_id = ?",
    )
    .get(rootId) as ChainRow | undefined;
  const root = db
    .prepare(
      `SELECT wallet, asset, side, condition_id, outcome, outcome_index, title, slug, event_slug,
              first_ts, last_ts, vwap, flip_of
         FROM orders WHERE id = ?`,
    )
    .get(rootId) as RootRow | undefined;
  if (!c || !root) return null;
  const fills = chainFills(db, rootId, undefined, through);
  const seqCut = through == null ? "" : "AND seq <= ?";
  const seqArgs = through == null ? [rootId] : [rootId, through];
  // 时长和「进行中」只看同向的合单：买入链上的卖出合单不算。
  const span = db
    .prepare(
      `SELECT COUNT(*) AS orders, SUM(fills) AS fills, SUM(usd) AS usd, SUM(shares) AS shares,
              SUM(anchored_usd) AS anchored_usd, MIN(first_ts) AS first, MAX(last_ts) AS last,
              SUM(CASE WHEN state = 'open' THEN 1 ELSE 0 END) AS open
         FROM orders WHERE root_id = ? AND role != 'exit' ${seqCut}`,
    )
    .get(...seqArgs) as ThroughRow;
  // 到第几次出手为止：合计按这几张合单加，卖出只算这一张之前开始的。
  if (through != null) {
    const ex = db
      .prepare(
        `SELECT COALESCE(SUM(usd), 0) AS usd, COALESCE(SUM(shares), 0) AS shares
           FROM orders WHERE root_id = ? AND role = 'exit' AND seq < ?`,
      )
      .get(rootId, through) as { usd: number; shares: number };
    c.orders = span.orders;
    c.fills = span.fills ?? 0;
    c.usd = span.usd ?? 0;
    c.shares = span.shares ?? 0;
    c.anchored_usd = span.anchored_usd ?? 0;
    c.exit_usd = ex.usd;
    c.exit_shares = ex.shares;
  }
  const head = fills[0];
  // 点名补读（S15）读到的挂单成交：落库但不计入合计，消息里单列一行（买入链上的卖出合单不补读）。
  const maker = db
    .prepare(
      `SELECT COALESCE(SUM(f.usd), 0) AS usd
         FROM order_fills f JOIN orders o ON o.id = f.order_id
        WHERE f.root_id = ? AND f.counted = 0 AND f.taker = 0 AND o.role != 'exit'
          ${through == null ? "" : "AND o.seq <= ?"}`,
    )
    .get(...seqArgs) as { usd: number };
  return {
    rootId,
    rev: c.rev,
    wallet: root.wallet.toLowerCase(),
    asset: root.asset,
    side: root.side === "SELL" ? "SELL" : "BUY",
    conditionId: root.condition_id,
    outcome: root.outcome ?? "",
    outcomeIndex: root.outcome_index ?? 0,
    title: root.title ?? "",
    slug: root.slug ?? "",
    eventSlug: root.event_slug ?? "",
    orders: c.orders,
    fills: c.fills,
    usd: c.usd,
    shares: c.shares,
    firstTs: span.first ?? root.first_ts,
    lastTs: span.last ?? root.last_ts,
    // 明细只留 90 天；跟进链只有 24 小时，正常总在。没有时退回根合单的首笔时间和均价。
    first: head
      ? { ts: head.ts, size: head.size, price: head.price, tx: head.tx ?? "" }
      : {
          ts: root.first_ts,
          size: c.shares,
          price: root.vwap ?? (c.shares > 0 ? c.usd / c.shares : 0),
          tx: "",
        },
    open: (span.open ?? 0) > 0,
    smallOnly: c.anchored_usd <= 0,
    fillList: fills.map((f) => ({ size: f.size, price: f.price })),
    exitUsd: c.exit_usd,
    exitShares: c.exit_shares,
    flip: root.flip_of == null ? null : flipInfo(db, rootId, root.flip_of),
    makerUsd: maker.usd,
  };
}

/** 排版要的资质和语境从哪里来（和逐笔规则用的是同一套）。 */
export interface OrderRenderDeps {
  db: DB;
  /** 聪明钱标签（同步读库）。 */
  getSmart?: (wallets: string[]) => Record<string, SmartTagLabel | undefined>;
  getMarketMeta?: (
    conditionIds: string[],
  ) => Promise<Record<string, MarketMeta>>;
  /** 钱包年龄（天）：null 是查实了没有记录，缺席是没查到。 */
  getAges?: (wallets: string[]) => Promise<Record<string, number | null>>;
  publicUrl?: string;
  /** 钱包年龄最多等多久（毫秒），同逐笔路径的 NEW_WALLET_AGE_WAIT_MS。 */
  ageWaitMs?: number;
}

/**
 * 钱包在 wallet_stats 里的那一行（聪明钱标签的胜率带场数，S14 名单外钱包的战绩行和做市嫌疑行），
 * 和逐笔路径同一个读法（lib/walletStats.ts 的 readWalletRecordLabel）。
 */
export function walletRecordLabel(
  db: DB,
  wallet: string,
): WalletRecordLabel | null {
  return readWalletRecordLabel(db, wallet);
}

// 钱包年龄：最多等 waitMs，没查到（失败或者太慢）给 undefined，这一行不写。
function ageWithin(
  deps: OrderRenderDeps,
  wallet: string,
  waitMs: number,
): Promise<number | null | undefined> {
  const getAges = deps.getAges;
  if (!getAges) return Promise.resolve(undefined);
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(undefined), waitMs);
    Promise.resolve()
      .then(() => getAges([wallet]))
      .then((r) => resolve(r?.[wallet]))
      .catch(() => resolve(undefined))
      .finally(() => clearTimeout(timer));
  });
}

// 资质和语境里只读库的部分，加上调用方查好的聪明钱标签、市场信息和钱包年龄，拼成排版要的那几样。
function assembleExtras(
  db: DB,
  v: OrderChainView,
  got: {
    smart: SmartTagLabel | null;
    meta: MarketMeta | undefined;
    walletAgeDays: number | null | undefined;
  },
  opts: {
    nowSec: number;
    minUsd: number;
    lagSec?: number;
    publicUrl?: string;
  },
): OrderMessageExtras {
  const { smart, meta } = got;
  let cat;
  try {
    cat = categoriesForChunked(db, [v.eventSlug])[v.eventSlug];
  } catch (e) {
    console.warn("[orders] event category read failed:", e);
  }
  const base = tradeMarketContext(v.usd, meta, opts.nowSec);
  const ctx = base
    ? { ...base, gamePhase: gamePhaseFromMeta(meta, cat, v.first.ts) }
    : null;
  return {
    smart,
    // 名单内外都读：名单内的给聪明钱标签带场数，名单外的写成「钱包战绩 · …」（S14），做市嫌疑行都有。
    walletRecord: walletRecordLabel(db, v.wallet),
    // 主口径（./mainBasis.ts）：默认逐笔，和原来同一行字；切到合单时写合单层的数。
    recordLine: pushRecordLine(db, v.wallet, opts.nowSec) ?? undefined,
    walletAgeDays: got.walletAgeDays,
    ctx,
    ret: v.side === "SELL" ? null : buyReturn(v.fillList, meta),
    // 现价段（S13）：「现在跟 $100」的手续费，和市场关了就不写现价段。
    fees: meta ?? null,
    marketClosed: meta?.closed === true,
    lagSec: opts.lagSec,
    publicUrl: opts.publicUrl,
    minUsd: opts.minUsd,
    // T10：开关关着时是 undefined，消息和以前逐字节一样。
    verdictLine: orderVerdictLine(db, v.rootId),
  };
}

/**
 * 一条链的根消息要的资质和语境。nowSec 判距结算；lagSec 只在发送时给（「成交于 N 前」）。市场信息
 * 查不到时语境段不写、回报行写「未计手续费」；钱包年龄查不到时没有 🆕 那一行。
 */
export async function orderMessageExtras(
  deps: OrderRenderDeps,
  v: OrderChainView,
  opts: { nowSec: number; minUsd: number; lagSec?: number },
): Promise<OrderMessageExtras> {
  const { db } = deps;
  const smart = deps.getSmart?.([v.wallet])?.[v.wallet] ?? null;
  const age = ageWithin(deps, v.wallet, deps.ageWaitMs ?? 1500);
  let meta: MarketMeta | undefined;
  if (deps.getMarketMeta) {
    try {
      meta = (await deps.getMarketMeta([v.conditionId]))[v.conditionId];
    } catch (e) {
      console.warn("[orders] market meta read failed:", e);
    }
  }
  return assembleExtras(
    db,
    v,
    { smart, meta, walletAgeDays: await age },
    { ...opts, publicUrl: deps.publicUrl },
  );
}

// 只读缓存：market_meta 里这个市场的那一行（形状版本对不上的当没有，不管新旧：只用于展示）。个人规则的
// 单注换算行（S22）也从这里取手续费。
export function cachedMarketMeta(
  db: DB,
  conditionId: string,
): MarketMeta | undefined {
  try {
    const row = db
      .prepare("SELECT meta_json FROM market_meta WHERE condition_id = ?")
      .get(conditionId) as { meta_json: string | null } | undefined;
    if (!row?.meta_json) return undefined;
    const meta = JSON.parse(row.meta_json) as MarketMeta & { v?: number };
    return meta && meta.v === MARKET_META_VERSION ? meta : undefined;
  } catch {
    return undefined;
  }
}

// 只读缓存：wallet_age 里查实了的首笔成交时间换成天数；没有这一行、查实了没有记录都是 undefined。
function cachedWalletAgeDays(
  db: DB,
  wallet: string,
  nowSec: number,
): number | undefined {
  try {
    const row = db
      .prepare("SELECT first_ts FROM wallet_age WHERE wallet = ?")
      .get(wallet.toLowerCase()) as { first_ts: number | null } | undefined;
    return typeof row?.first_ts === "number"
      ? Math.max(0, nowSec - row.first_ts) / 86_400
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * 同 orderMessageExtras，但一律只读库、不调上游（Discord 投递循环里用）：聪明钱标签读名单表，
 * 市场信息读 market_meta 缓存，钱包年龄读 wallet_age 缓存。缓存里没有的那一行不写。
 */
export function cachedOrderMessageExtras(
  db: DB,
  v: OrderChainView,
  opts: { nowSec: number; minUsd: number; lagSec?: number; publicUrl?: string },
): OrderMessageExtras {
  let smart: SmartTagLabel | null = null;
  try {
    smart = getSmartTags(db, [v.wallet])[v.wallet.toLowerCase()] ?? null;
  } catch (e) {
    console.warn("[orders] smart tag read failed:", e);
  }
  return assembleExtras(
    db,
    v,
    {
      smart,
      meta: cachedMarketMeta(db, v.conditionId),
      walletAgeDays: cachedWalletAgeDays(db, v.wallet, opts.nowSec),
    },
    opts,
  );
}

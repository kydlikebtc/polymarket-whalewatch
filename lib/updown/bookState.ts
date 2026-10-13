import type { BidLevel } from "./types";

/**
 * 单个 token 的盘口状态。bids 降序(买一在前)、asks 升序(卖一在前)。
 * 上游 /book 与 WS `book` 都把最优档放在数组末尾(lib/orderBook.ts 顶部注释),
 * 这里无条件重排,不信来路顺序。
 */
export interface AssetBook {
  bids: BidLevel[];
  asks: BidLevel[];
  bestBid: number | null;
  bestAsk: number | null;
  lastTrade: number | null;
  /** 服务端毫秒时间戳(不用本机时钟)。 */
  tsMs: number;
}

export const EMPTY_BOOK: AssetBook = Object.freeze({
  bids: [],
  asks: [],
  bestBid: null,
  bestAsk: null,
  lastTrade: null,
  tsMs: 0,
});

function parseLevels(raw: unknown): BidLevel[] {
  if (!Array.isArray(raw)) return [];
  const out: BidLevel[] = [];
  for (const lv of raw) {
    if (!lv || typeof lv !== "object") continue;
    const price = Number((lv as { price?: unknown }).price);
    const size = Number((lv as { size?: unknown }).size);
    if (!Number.isFinite(price) || price <= 0) continue;
    if (!Number.isFinite(size) || size <= 0) continue;
    out.push({ price, size });
  }
  return out;
}

const descending = (a: BidLevel, b: BidLevel) => b.price - a.price;
const ascending = (a: BidLevel, b: BidLevel) => a.price - b.price;

export function fromSnapshot(
  raw: { bids?: unknown; asks?: unknown; timestamp?: unknown },
  prev: AssetBook = EMPTY_BOOK,
): AssetBook {
  const bids = parseLevels(raw.bids).sort(descending);
  const asks = parseLevels(raw.asks).sort(ascending);
  const ts = Number(raw.timestamp);
  return {
    bids,
    asks,
    bestBid: bids[0]?.price ?? null,
    bestAsk: asks[0]?.price ?? null,
    lastTrade: prev.lastTrade,
    tsMs: Number.isFinite(ts) && ts > 0 ? ts : prev.tsMs,
  };
}

export interface PriceChange {
  price: unknown;
  size: unknown;
  side: unknown;
  best_bid?: unknown;
  best_ask?: unknown;
}

const posOrNull = (v: unknown): number | null => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
};

/**
 * WS `price_change` 的一条变化:`size` 按该档**新总量**写(Task 0 核验);
 * size 0 = 撤档。消息自带 best_bid/best_ask 优先于本地推算,且本地高于
 * best_bid 的买档一律视为陈旧丢弃 —— 撮合宁可少吃一档,不可吃到不存在的档。
 */
export function applyPriceChange(
  book: AssetBook,
  ch: PriceChange,
  tsMs: number,
): AssetBook {
  const price = Number(ch.price);
  const size = Number(ch.size);
  if (!Number.isFinite(price) || price <= 0) return book;
  if (!Number.isFinite(size) || size < 0) return book;
  const isBid = ch.side === "BUY";
  const kept = (isBid ? book.bids : book.asks).filter(
    (l) => Math.abs(l.price - price) > 1e-9,
  );
  const levels = size > 0 ? [...kept, { price, size }] : kept;
  levels.sort(isBid ? descending : ascending);
  let bids = isBid ? levels : book.bids;
  const asks = isBid ? book.asks : levels;
  const bb = posOrNull(ch.best_bid);
  const ba = posOrNull(ch.best_ask);
  if (bb != null) bids = bids.filter((l) => l.price <= bb + 1e-9);
  return {
    bids,
    asks,
    bestBid: bb ?? bids[0]?.price ?? null,
    bestAsk: ba ?? asks[0]?.price ?? null,
    lastTrade: book.lastTrade,
    tsMs,
  };
}

export function applyLastTrade(
  book: AssetBook,
  price: unknown,
  tsMs: number,
): AssetBook {
  const p = posOrNull(price);
  if (p == null) return book;
  return { ...book, lastTrade: p, tsMs };
}

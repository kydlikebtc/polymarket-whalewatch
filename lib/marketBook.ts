import type { DB } from "./db";
import { getMarketMeta } from "./gamma";
import { createPromiseCache } from "./promiseCache";

// 市场卡的盘口深度(图表化 V11,2026-11-14)。和 01 复盘、03 持仓透视同一条纪律:**只在用户
// 点「读一次盘口」时**才打上游,市场卡自身仍是零上游。一次查看 = CLOB `/book` 1 次(一个结果
// 的 token;想看另一个结果再点一次),15 秒 promise 缓存按 token 去重。只是展示:不进告警、
// 战绩和评分,挂单墙的历史仍然不做(盘口只在点的那一刻读一次,不存)。
//
// /book 的实测形状见 lib/orderBook.ts 文件头:bids/asks 是 {price, size} 字符串数组,**由外
// 向内排**(最优档在数组末尾)。这里不信来路顺序,解析时无条件重排:买单按价从高到低,卖单
// 从低到高,两边都是最优档在前。

const CLOB_API = "https://clob.polymarket.com";

/** 每次查看按 1 个上游请求计;站内路由按访客限流,全站上限和持仓透视一个量级。 */
export const BOOK_LIMITS = { perIp: 30, global: 120, cost: 1 };
const CACHE_TTL_MS = 15_000;
/** 每边最多回这么多档(远处零碎的挂单对深度图没有用,也不让响应无界)。 */
export const BOOK_MAX_LEVELS = 400;

export interface DepthLevel {
  /** 0–1 的概率价。 */
  price: number;
  /** 份额。 */
  size: number;
}

export interface ParsedBook {
  /** 买单,价从高到低(最优在前)。 */
  bids: DepthLevel[];
  /** 卖单,价从低到高(最优在前)。 */
  asks: DepthLevel[];
  tickSize: number | null;
  lastTradePrice: number | null;
}

function levels(raw: unknown): DepthLevel[] | null {
  if (!Array.isArray(raw)) return null;
  const out: DepthLevel[] = [];
  for (const lv of raw) {
    if (!lv || typeof lv !== "object") continue;
    const price = Number((lv as { price?: unknown }).price);
    const size = Number((lv as { size?: unknown }).size);
    if (!Number.isFinite(price) || price <= 0 || price >= 1) continue;
    if (!Number.isFinite(size) || size <= 0) continue;
    out.push({ price, size });
  }
  return out;
}

const numOrNull = (v: unknown): number | null => {
  const n = Number(v);
  return v != null && v !== "" && Number.isFinite(n) && n > 0 ? n : null;
};

/**
 * /book 响应 → 两边按最优在前排好的档位。同一个价出现两次的合并成一档。形状不对(缺
 * bids 或 asks、不是数组)返回 null;某一边是空数组照样保留 ——「读到了盘口但这一边没人挂」
 * 和「没读到盘口」是两件事。
 */
export function parseBook(raw: unknown): ParsedBook | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const bids = levels(r.bids);
  const asks = levels(r.asks);
  if (!bids || !asks) return null;
  const merge = (ls: DepthLevel[], dir: 1 | -1): DepthLevel[] => {
    const byPrice = new Map<number, number>();
    for (const l of ls) {
      const k = Math.round(l.price * 1e6) / 1e6;
      byPrice.set(k, (byPrice.get(k) ?? 0) + l.size);
    }
    return [...byPrice.entries()]
      .map(([price, size]) => ({ price, size }))
      .sort((a, b) => dir * (a.price - b.price))
      .slice(0, BOOK_MAX_LEVELS);
  };
  return {
    bids: merge(bids, -1),
    asks: merge(asks, 1),
    tickSize: numOrNull(r.tick_size),
    lastTradePrice: numOrNull(r.last_trade_price),
  };
}

export async function fetchBook(tokenId: string): Promise<ParsedBook> {
  const res = await fetch(
    `${CLOB_API}/book?token_id=${encodeURIComponent(tokenId)}`,
    {
      signal: AbortSignal.timeout(10_000),
      headers: { "User-Agent": "polymarket-whalewatch" },
    },
  );
  if (!res.ok) throw new Error(`CLOB /book ${res.status}`);
  const book = parseBook(await res.json());
  if (!book) throw new Error("CLOB /book: unexpected shape");
  return book;
}

const bookCache = createPromiseCache<ParsedBook & { fetchedAt: number }>(
  CACHE_TTL_MS,
  500,
);

export interface MarketBookResult extends ParsedBook {
  conditionId: string;
  /** 读的是第几个结果、叫什么;另一个结果是哪些(给切换按钮)。 */
  outcomeIndex: number;
  outcome: string | null;
  outcomes: string[];
  closed: boolean;
  fetchedAt: number;
}

/**
 * 一次查看:结果名和 token 走本地 market_meta(gamma 元信息未命中时 getMarketMeta 补抓一次,
 * 和持仓透视一样),盘口 1 次 CLOB。已结算的市场不读(盘口已经撤了),回空的两边。
 */
export async function buildMarketBook(
  db: DB,
  conditionId: string,
  outcomeIndex: number,
  deps: { fetch?: typeof fetchBook; nowSec?: number } = {},
): Promise<MarketBookResult | { error: string; status: number }> {
  const meta = (await getMarketMeta(db, [conditionId]))[conditionId];
  if (!meta) return { error: "market not found", status: 404 };
  const tokenId = meta.clobTokenIds[outcomeIndex];
  if (!tokenId) return { error: "no such outcome", status: 400 };
  const base = {
    conditionId,
    outcomeIndex,
    outcome: meta.outcomes[outcomeIndex] ?? null,
    outcomes: meta.outcomes,
    closed: meta.closed,
  };
  const nowSec = deps.nowSec ?? Math.floor(Date.now() / 1000);
  if (meta.closed) {
    return {
      ...base,
      bids: [],
      asks: [],
      tickSize: null,
      lastTradePrice: null,
      fetchedAt: nowSec,
    };
  }
  const load = deps.fetch ?? fetchBook;
  const book = await bookCache(tokenId, async () => ({
    ...(await load(tokenId)),
    fetchedAt: deps.nowSec ?? Math.floor(Date.now() / 1000),
  }));
  return { ...base, ...book };
}

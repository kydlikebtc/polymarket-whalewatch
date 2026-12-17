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
  // best_bid / best_ask:缺失(undefined / null / 空串 / 非数)→ 回退本地首档;
  // 显式给了 0(买盘为空)→ 买档整体清空;卖一不在 (0,1) 内(空卖盘哨兵)→ 卖档清空。
  const bb = bestLevel(ch.best_bid, "bid");
  const ba = bestLevel(ch.best_ask, "ask");
  if (bb.kind === "empty") bids = [];
  else if (bb.kind === "value") bids = bids.filter((l) => l.price <= bb.value + 1e-9);
  let asks2 = asks;
  if (ba.kind === "empty") asks2 = [];
  return {
    bids,
    asks: asks2,
    bestBid: bb.kind === "value" ? bb.value : bb.kind === "empty" ? null : (bids[0]?.price ?? null),
    bestAsk: ba.kind === "value" ? ba.value : ba.kind === "empty" ? null : (asks2[0]?.price ?? null),
    lastTrade: book.lastTrade,
    tsMs,
  };
}

type BestLevel = { kind: "missing" } | { kind: "empty" } | { kind: "value"; value: number };

/** 消息里的 best_bid / best_ask 三态:缺失、空侧(bid ≤ 0;ask ≤ 0 或 ≥ 1)、有效值。 */
function bestLevel(raw: unknown, side: "bid" | "ask"): BestLevel {
  if (raw == null || raw === "") return { kind: "missing" };
  const n = Number(raw);
  if (!Number.isFinite(n)) return { kind: "missing" };
  if (n <= 0) return { kind: "empty" };
  if (side === "ask" && n >= 1) return { kind: "empty" };
  return { kind: "value", value: n };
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

/**
 * 盘口消息的编号(上游 2026-12-14 起):每条 price_changes 项和实时 book 都带 `epoch`(发布端这一代,
 * UUID 字符串)和 `seq`(数字)。同一资产、同一代里 seq 逐条 +1(PR 金丝雀 12-17 实测:同一资产相邻
 * 变化 61,656 次 +1、0 次跳号);订阅时的首份 book 不带编号。12-29 起 `hash` 变空串,只能靠这两个字段。
 *
 * - 变化:同代 +1 → 应用;≤ 上一条 → 过期,丢掉;跳号、换代、或者跟过编号之后来了一条不带编号的 → 漏更新,
 *   这个资产进入「等全量」,丢掉本地盘口,之后的变化全部忽略,直到新的 book 到。
 * - book:等全量时到的 book 一律收下;平时带编号且落后于已应用的变化 → 过期,丢掉。
 * - 从没见过编号的资产(上游还没铺开)照旧应用,不判漏。
 */
export type SeqVerdict = "apply" | "stale" | "gap" | "resyncing";
export type SeqGapKind = "skip" | "epoch" | "missing";

export interface SeqStats {
  /** 漏更新次数(三类合计)。 */
  gaps: number;
  gapSkip: number;
  gapEpoch: number;
  gapMissing: number;
  /** 丢掉的过期消息(变化 + book)。 */
  stale: number;
  /** 等全量的累计毫秒(已等到的)。 */
  resyncMs: number;
  lastGapMs: number | null;
}

const epochOf = (v: unknown): string | null => (v == null || v === "" ? null : String(v));
const seqOf = (v: unknown): number | null => {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : null;
};

export class SeqTracker {
  private readonly last = new Map<string, { epoch: string; seq: number }>();
  /** 等全量的资产 → 开始等的毫秒。 */
  private readonly waiting = new Map<string, number>();
  private readonly s: SeqStats = {
    gaps: 0,
    gapSkip: 0,
    gapEpoch: 0,
    gapMissing: 0,
    stale: 0,
    resyncMs: 0,
    lastGapMs: null,
  };

  stats(): SeqStats {
    return { ...this.s };
  }

  isWaiting(asset: string): boolean {
    return this.waiting.has(asset);
  }

  /** 等全量超过 afterMs 的资产(重发订阅用)。 */
  waitingSince(nowMs: number, afterMs: number): string[] {
    return [...this.waiting].filter(([, at]) => nowMs - at >= afterMs).map(([a]) => a);
  }

  /** 重发订阅时把等待起点挪到现在(累计时长仍从第一次算:只挪重发判断用的起点)。 */
  touch(asset: string, nowMs: number): void {
    const at = this.waiting.get(asset);
    if (at == null) return;
    this.s.resyncMs += Math.max(0, nowMs - at);
    this.waiting.set(asset, nowMs);
  }

  /** 新连接:整个订阅重来,首份 book 不带编号,之前的编号和等待都作废(等待时长计到现在)。 */
  reset(nowMs: number): void {
    for (const at of this.waiting.values()) this.s.resyncMs += Math.max(0, nowMs - at);
    this.waiting.clear();
    this.last.clear();
  }

  snapshot(asset: string, epoch: unknown, seq: unknown, nowMs: number): "apply" | "stale" {
    const e = epochOf(epoch);
    const n = seqOf(seq);
    const waitedFrom = this.waiting.get(asset);
    if (waitedFrom != null) {
      this.waiting.delete(asset);
      this.s.resyncMs += Math.max(0, nowMs - waitedFrom);
    } else if (e != null && n != null) {
      const prev = this.last.get(asset);
      if (prev && prev.epoch === e && n < prev.seq) {
        this.s.stale++;
        return "stale";
      }
    }
    if (e != null && n != null) this.last.set(asset, { epoch: e, seq: n });
    else this.last.delete(asset);
    return "apply";
  }

  change(asset: string, epoch: unknown, seq: unknown, nowMs: number): SeqVerdict {
    if (this.waiting.has(asset)) return "resyncing";
    const e = epochOf(epoch);
    const n = seqOf(seq);
    const prev = this.last.get(asset);
    if (e == null || n == null) {
      if (!prev) return "apply";
      this.gap(asset, "missing", nowMs);
      return "gap";
    }
    if (!prev) {
      this.last.set(asset, { epoch: e, seq: n });
      return "apply";
    }
    if (e !== prev.epoch) {
      this.gap(asset, "epoch", nowMs);
      return "gap";
    }
    if (n <= prev.seq) {
      this.s.stale++;
      return "stale";
    }
    if (n === prev.seq + 1) {
      this.last.set(asset, { epoch: e, seq: n });
      return "apply";
    }
    this.gap(asset, "skip", nowMs);
    return "gap";
  }

  private gap(asset: string, kind: SeqGapKind, nowMs: number): void {
    this.s.gaps++;
    if (kind === "skip") this.s.gapSkip++;
    else if (kind === "epoch") this.s.gapEpoch++;
    else this.s.gapMissing++;
    this.s.lastGapMs = nowMs;
    this.last.delete(asset);
    this.waiting.set(asset, nowMs);
  }
}

/**
 * 预筛跳过的 price_change 帧不做 JSON 解析,但编号要跟:逐个取 price_changes 里的扁平对象,
 * 各取 asset_id / epoch / seq(键序不定,分别匹配)。纯字符串操作。
 */
export function scanChangeSeqs(frame: string): { asset: string; epoch: string | null; seq: number | null }[] {
  const start = frame.indexOf('"price_changes":[');
  if (start < 0) return [];
  const end = frame.indexOf("]", start);
  const body = frame.slice(start, end < 0 ? undefined : end);
  const out: { asset: string; epoch: string | null; seq: number | null }[] = [];
  for (const m of body.matchAll(/\{[^{}]*\}/g)) {
    const o = m[0];
    const asset = /"asset_id":"([^"]*)"/.exec(o)?.[1];
    if (!asset) continue;
    const epoch = /"epoch":"([^"]*)"/.exec(o)?.[1] ?? null;
    const seq = /"seq":"?(\d+)/.exec(o)?.[1];
    out.push({ asset, epoch: epoch === "" ? null : epoch, seq: seq != null ? Number(seq) : null });
  }
  return out;
}

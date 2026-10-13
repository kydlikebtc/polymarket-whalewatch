import type { AssetBook } from "./bookState";
import type { Side } from "./types";

/** 买一 ≤ 0.30 的秒才记阶梯:第二阶段最高止损价 0.20 + 余量,体积可控。 */
export const LADDER_BID_MAX = 0.3;
export const LADDER_DEPTH = 5;

export const toMills = (p: number | null): number | null =>
  p == null ? null : Math.round(p * 1000);

export interface SidePath {
  bb: (number | null)[];
  ba: (number | null)[];
  lt: (number | null)[];
}

export interface Ladder {
  t: number;
  side: Side;
  /** [价格(0.001 单位), 份额] 降序前 5 档。 */
  bids: [number, number][];
}

export interface PathJson {
  v: 1;
  t0: number;
  n: number;
  up: SidePath;
  down: SidePath;
  ladders: Ladder[];
}

export interface PathBuilder {
  push(side: Side, book: AssetBook, tsMs: number): void;
  msgCount(): number;
  build(): PathJson;
}

/**
 * 每秒一格的路径:同一秒内以最后一条为准(bb/ba/lt),阶梯以该秒**第一条**
 * 买一 ≤ 0.30 的盘口为准(一秒一条,够第二阶段 1 秒粒度近似重算)。
 */
export function createPathBuilder(windowStart: number, durationSec: number): PathBuilder {
  const mk = (): SidePath => ({
    bb: Array.from({ length: durationSec }, () => null),
    ba: Array.from({ length: durationSec }, () => null),
    lt: Array.from({ length: durationSec }, () => null),
  });
  const up = mk();
  const down = mk();
  const ladders: Ladder[] = [];
  const ladderSeen = new Set<string>();
  let msgs = 0;
  return {
    push(side, book, tsMs) {
      msgs++;
      const idx = Math.floor(tsMs / 1000) - windowStart;
      if (idx < 0 || idx >= durationSec) return;
      const p = side === "up" ? up : down;
      p.bb[idx] = toMills(book.bestBid);
      p.ba[idx] = toMills(book.bestAsk);
      p.lt[idx] = toMills(book.lastTrade);
      if (book.bestBid != null && book.bestBid <= LADDER_BID_MAX + 1e-9) {
        const key = `${side}:${idx}`;
        if (ladderSeen.has(key)) return;
        ladderSeen.add(key);
        ladders.push({
          t: windowStart + idx,
          side,
          bids: book.bids
            .slice(0, LADDER_DEPTH)
            .map((l) => [Math.round(l.price * 1000), Math.round(l.size * 100) / 100]),
        });
      }
    },
    msgCount: () => msgs,
    build: () => ({ v: 1, t0: windowStart, n: durationSec, up, down, ladders }),
  };
}

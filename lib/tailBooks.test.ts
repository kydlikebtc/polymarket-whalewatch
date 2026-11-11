import { describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "./db";
import { LATEST_FRESH_SEC } from "./marketSnapshot";
import { bookReadingOf, pickTailCandidates, readTailBooks } from "./tailBooks";
import { DAY_SEC } from "./yieldRules";

const NOW = Date.UTC(2026, 10, 11, 9, 0, 0) / 1000;
const cid = (n: number): string => `0x${n.toString(16).padStart(64, "0")}`;

interface Seed {
  n: number;
  price: number | null;
  price1?: number | null;
  bid?: number | null;
  ask?: number | null;
  endTs?: number | null;
  token0?: string | null;
  token1?: string | null;
  seenAt?: number;
  accepting?: boolean;
  shortWindow?: boolean;
  feesEnabled?: boolean;
  feeRate?: number | null;
}

function seed(db: DB, rows: Seed[]): void {
  const ins = db.prepare(
    `INSERT INTO market_latest
       (condition_id, rank, seen_at, price, price1, bid, ask, end_ts, accepting, short_window,
        fees_enabled, fee_rate, fee_exponent, token0, token1)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  for (const r of rows) {
    ins.run(
      cid(r.n),
      r.n,
      r.seenAt ?? NOW - 60,
      r.price,
      r.price1 ?? (r.price == null ? null : 1 - r.price),
      r.bid ?? null,
      r.ask ?? null,
      r.endTs === undefined ? NOW + 10 * DAY_SEC : r.endTs,
      r.accepting === false ? 0 : 1,
      r.shortWindow ? 1 : 0,
      r.feesEnabled ? 1 : 0,
      r.feeRate ?? null,
      r.feeRate == null ? null : 1,
      r.token0 === undefined ? `${r.n}0` : r.token0,
      r.token1 === undefined ? `${r.n}1` : r.token1,
    );
  }
}

const book = (asks: [number, number][]) => ({
  market: "0x",
  asset_id: "1",
  bids: [{ price: "0.5", size: "10" }],
  // CLOB 的卖单从外往里排,最优的在最后(lib/orderBook.ts 写着)。
  asks: [...asks]
    .sort((a, b) => b[0] - a[0])
    .map(([price, size]) => ({ price: String(price), size: String(size) })),
});

describe("bookReadingOf", () => {
  it("最优卖价、最优卖价上挂的钱、往上 1 美分以内挂的钱", () => {
    expect(
      bookReadingOf(
        book([
          [0.99, 100],
          [0.97, 50],
          [0.96, 1000],
        ]),
      ),
    ).toEqual({
      ask: 0.96,
      askUsd: 960,
      depthUsd: 960 + 0.97 * 50,
    });
  });
  it("没人挂卖单:三样都是 null;形状不对:当没读到", () => {
    expect(bookReadingOf(book([]))).toEqual({
      ask: null,
      askUsd: null,
      depthUsd: null,
    });
    expect(bookReadingOf({ bids: [] })).toBeNull();
    expect(bookReadingOf(null)).toBeNull();
  });
});

describe("pickTailCandidates", () => {
  it("最近两轮见到的尾盘市场,收益率是正的(或手续费不明),按年化从高到低;读领先那一边的 token", () => {
    const db = openDb(":memory:");
    seed(db, [
      // 年化约 152%。
      { n: 1, price: 0.95, ask: 0.96, bid: 0.94 },
      // 第二个结果领先,两天后截止:年化约 372%,排第一;读第二个 token。
      { n: 2, price: 0.03, bid: 0.02, ask: 0.04, endTs: NOW + 2 * DAY_SEC },
      // 不是尾盘。
      { n: 3, price: 0.5, ask: 0.51, bid: 0.49 },
      // 卖一到了 $1:拿到结算一分不多。
      { n: 4, price: 0.995, ask: 1, bid: 0.99 },
      // 已过截止:没有年化,按收益率排在后面。
      { n: 5, price: 0.97, ask: 0.98, bid: 0.96, endTs: NOW - 3600 },
      // 没有 token:照样是候选,读的时候跳过。
      { n: 6, price: 0.92, ask: 0.93, bid: 0.91, token0: null },
      // 上一轮之前的:不读。
      { n: 7, price: 0.95, ask: 0.96, seenAt: NOW - LATEST_FRESH_SEC - 1 },
      // 开了收费、费率不明:收益率算不出,排最后。
      { n: 8, price: 0.95, ask: 0.96, feesEnabled: true },
      // 不收单、短周期盘、没有截止时间:不读。
      { n: 9, price: 0.95, ask: 0.96, accepting: false },
      { n: 10, price: 0.95, ask: 0.96, shortWindow: true },
      { n: 11, price: 0.95, ask: 0.96, endTs: null },
    ]);
    const c = pickTailCandidates(db, NOW);
    expect(c.map((x) => [x.conditionId, x.side, x.token])).toEqual([
      [cid(2), 1, "21"],
      [cid(6), 0, null],
      [cid(1), 0, "10"],
      [cid(5), 0, "50"],
      [cid(8), 0, "80"],
    ]);
    expect(pickTailCandidates(db, NOW, 2)).toHaveLength(2);
    db.close();
  });
});

describe("readTailBooks", () => {
  it("读到的一起写进 market_latest;没有 token 的跳过,读不到的不动", async () => {
    const db = openDb(":memory:");
    seed(db, [
      { n: 1, price: 0.95, ask: 0.96, bid: 0.94 },
      { n: 2, price: 0.03, bid: 0.02, ask: 0.04, endTs: NOW + 2 * DAY_SEC },
      { n: 3, price: 0.94, ask: 0.95, bid: 0.93, token0: null },
      { n: 4, price: 0.93, ask: 0.94, bid: 0.92 },
      { n: 5, price: 0.91, ask: 0.92, bid: 0.9 },
    ]);
    db.prepare(
      "UPDATE market_latest SET book_at = ?, book_side = 0, book_ask = 0.9 WHERE condition_id = ?",
    ).run(NOW - 900, cid(4));
    const fetchBook = vi.fn(async (token: string) => {
      if (token === "40") throw new Error("HTTP 404");
      if (token === "50") return book([]);
      return book([
        [0.98, 10],
        [0.97, 200],
      ]);
    });
    const r = await readTailBooks(db, {
      fetchBook,
      nowSec: () => NOW,
      pause: async () => {},
    });
    expect(r).toEqual({
      candidates: 5,
      read: 3,
      empty: 1,
      failed: 1,
      error: "HTTP 404",
      noToken: 1,
      timedOut: false,
    });
    expect(fetchBook.mock.calls.map((c) => c[0]).sort()).toEqual([
      "10",
      "21",
      "40",
      "50",
    ]);
    const rows = db
      .prepare(
        `SELECT condition_id AS id, book_at, book_side, book_ask, book_ask_usd, book_depth_usd
           FROM market_latest ORDER BY rank`,
      )
      .all();
    expect(rows).toEqual([
      {
        id: cid(1),
        book_at: NOW,
        book_side: 0,
        book_ask: 0.97,
        book_ask_usd: 194,
        book_depth_usd: 203.8,
      },
      {
        id: cid(2),
        book_at: NOW,
        book_side: 1,
        book_ask: 0.97,
        book_ask_usd: 194,
        book_depth_usd: 203.8,
      },
      {
        id: cid(3),
        book_at: null,
        book_side: null,
        book_ask: null,
        book_ask_usd: null,
        book_depth_usd: null,
      },
      // 读不到:上一次的读数留着(页面只用 30 分钟以内的)。
      {
        id: cid(4),
        book_at: NOW - 900,
        book_side: 0,
        book_ask: 0.9,
        book_ask_usd: null,
        book_depth_usd: null,
      },
      {
        id: cid(5),
        book_at: NOW,
        book_side: 0,
        book_ask: null,
        book_ask_usd: null,
        book_depth_usd: null,
      },
    ]);
    db.close();
  });

  it("时间到了:后面的不再读,读到的照写", async () => {
    const db = openDb(":memory:");
    seed(db, [
      { n: 1, price: 0.95, ask: 0.96 },
      { n: 2, price: 0.95, ask: 0.96 },
      { n: 3, price: 0.95, ask: 0.96 },
    ]);
    let ms = 0;
    const fetchBook = vi.fn(async () => {
      ms += 1000;
      return book([[0.97, 1]]);
    });
    const r = await readTailBooks(db, {
      fetchBook,
      nowSec: () => NOW,
      nowMs: () => ms,
      deadlineMs: 1500,
      pause: async () => {},
    });
    expect(fetchBook).toHaveBeenCalledTimes(2);
    expect(r.read).toBe(2);
    expect(r.timedOut).toBe(true);
    db.close();
  });
});

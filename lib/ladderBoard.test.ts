import { describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import {
  ladderEdgeByMarket,
  readEventLadders,
  readLadderInversions,
} from "./ladderBoard";
import { storeLadderRows, LADDER_FRESH_SEC } from "./ladderSweep";

// 阶梯盘读取层（T35）：事件页的几条阶梯、/yield 的倒挂表、机会榜那一栏；只用 30 分钟以内的读数。

const NOW = 1_797_600_000;
const cid = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;

const up = (n: number, x: number, p: number, bid?: number, ask?: number) => ({
  conditionId: cid(100 + n),
  groupItemTitle: `↑ ${x.toLocaleString("en-US")}`,
  outcomePrices: JSON.stringify([String(p), String(1 - p)]),
  ...(bid != null ? { bestBid: bid } : {}),
  ...(ask != null ? { bestAsk: ask } : {}),
  active: true,
  closed: false,
  acceptingOrders: true,
  negRisk: false,
  feesEnabled: false,
});
const btcHit = {
  slug: "btc-hit",
  title: "What price will Bitcoin hit?",
  negRisk: false,
  markets: [
    up(1, 90_000, 0.7, 0.69, 0.71),
    // 95k 的买一（0.74）高于 90k 的卖一（0.71），100k 的买一（0.75）也高于它：两对倒挂。
    up(2, 95_000, 0.3, 0.74, 0.76),
    up(3, 100_000, 0.1, 0.75, 0.77),
  ],
};
const range = (n: number, label: string, p: number) => ({
  conditionId: cid(200 + n),
  groupItemTitle: label,
  outcomePrices: JSON.stringify([String(p), String(1 - p)]),
  active: true,
  closed: false,
  negRisk: true,
});
const fedRange = {
  slug: "fed",
  title: "Fed upper bound?",
  negRisk: true,
  markets: [
    range(1, "<3.5%", 0.2),
    range(2, "3.5-3.75%", 0.5),
    range(3, ">3.75%", 0.3),
  ],
};
const calm = {
  slug: "eth-hit",
  title: "What price will Ethereum hit?",
  negRisk: false,
  markets: [
    { ...up(4, 3_000, 0.8, 0.79, 0.81), conditionId: cid(301) },
    { ...up(5, 3_500, 0.5, 0.49, 0.51), conditionId: cid(302) },
    { ...up(6, 4_000, 0.2, 0.19, 0.21), conditionId: cid(303) },
  ],
};

function seed(db: DB, at = NOW - 60): void {
  storeLadderRows(db, ["btc-hit", "eth-hit"], [btcHit, calm], at);
  storeLadderRows(db, ["fed"], [fedRange], at);
  db.prepare(
    "INSERT INTO event_category (event_slug, category) VALUES (?, ?)",
  ).run("btc-hit", "crypto");
}

describe("readEventLadders", () => {
  it("一个事件的阶梯，格、中位数和倒挂都读回来；别的事件读不到", () => {
    const db = openDb(":memory:");
    seed(db);
    const [l] = readEventLadders(db, "btc-hit", NOW);
    expect(l.kind).toBe("up");
    expect(l.rungs.map((r) => r.label)).toEqual([
      "↑ 90,000",
      "↑ 95,000",
      "↑ 100,000",
    ]);
    expect(l.rungs[0]).toMatchObject({ price: 0.7, bid: 0.69, ask: 0.71 });
    expect(l.inversions.map((i) => [i.buyLabel, i.sellLabel])).toEqual([
      ["↑ 90,000", "↑ 100,000"],
      ["↑ 90,000", "↑ 95,000"],
    ]);
    expect(readEventLadders(db, "fed", NOW)[0].kind).toBe("range");
    expect(readEventLadders(db, "nope", NOW)).toEqual([]);
    db.close();
  });

  it("超过 30 分钟的读数不用", () => {
    const db = openDb(":memory:");
    seed(db, NOW - LADDER_FRESH_SEC - 1);
    expect(readEventLadders(db, "btc-hit", NOW)).toEqual([]);
    expect(readLadderInversions(db, NOW).rows).toEqual([]);
    db.close();
  });
});

describe("readLadderInversions", () => {
  it("只列有倒挂的阈值阶梯，带品类、最大那一对和对数；区间盘计入阶梯数但不列", () => {
    const db = openDb(":memory:");
    seed(db);
    const b = readLadderInversions(db, NOW);
    expect(b.ladders).toBe(3);
    expect(b.thresholdLadders).toBe(2);
    expect(b.rows).toHaveLength(1);
    const r = b.rows[0];
    expect(r).toMatchObject({
      eventSlug: "btc-hit",
      kind: "up",
      category: "crypto",
      pairs: 2,
      rungs: 3,
    });
    expect(r.best.edge).toBeCloseTo(0.04, 9);
    expect(b.readAt).toBe(NOW - 60);
    db.close();
  });

  it("机会榜那一栏：每个市场取它所在的倒挂里最大的差额", () => {
    const db = openDb(":memory:");
    seed(db);
    const m = ladderEdgeByMarket(readLadderInversions(db, NOW));
    expect(m.get(cid(101))?.edge).toBeCloseTo(0.04, 9);
    expect(m.get(cid(103))?.edge).toBeCloseTo(0.04, 9);
    expect(m.get(cid(102))?.edge).toBeCloseTo(0.03, 9);
    expect(m.has(cid(301))).toBe(false);
    db.close();
  });
});

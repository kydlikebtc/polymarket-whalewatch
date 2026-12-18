import { beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "./db";
import { resetGammaFallbackLog } from "./gammaClient";
import {
  readYieldRun,
  runYieldPass,
  YIELD_RUN_KEY,
  yieldLogLine,
  yieldNeedsWarn,
  type YieldRun,
} from "./yieldSweep";

const NOW = Date.UTC(2026, 10, 11, 9, 5, 50) / 1000;
const cid = (n: number): string => `0x${n.toString(16).padStart(64, "0")}`;

const ok = (body: unknown) =>
  ({ ok: true, status: 200, json: async () => body }) as unknown as Response;
const fail = (code: number) =>
  ({ ok: false, status: code, json: async () => ({}) }) as unknown as Response;

function seed(db: DB): void {
  const ins = db.prepare(
    `INSERT INTO market_latest
       (condition_id, rank, seen_at, event_slug, event_vol24, neg_risk, price, price1, bid, ask,
        end_ts, token0, token1)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  // 一个负风险事件里的领先结果(也是尾盘市场),一个普通的尾盘市场。
  ins.run(
    cid(1),
    1,
    NOW - 60,
    "election",
    5000,
    1,
    0.95,
    0.05,
    0.94,
    0.96,
    NOW + 86_400 * 30,
    "10",
    "11",
  );
  ins.run(
    cid(2),
    2,
    NOW - 60,
    "match",
    3000,
    0,
    0.04,
    0.96,
    0.03,
    0.05,
    NOW + 86_400 * 3,
    "20",
    "21",
  );
}

const leg = (n: number, price: number) => ({
  conditionId: cid(100 + n),
  groupItemTitle: `C${n}`,
  outcomePrices: JSON.stringify([String(price), String(1 - price)]),
  bestBid: price - 0.01,
  bestAsk: price + 0.01,
  active: true,
  closed: false,
  acceptingOrders: true,
  negRisk: true,
  negRiskMarketID: "0xg",
  feesEnabled: false,
});

const gamma = vi.fn(async (url: string) => {
  const slugs = new URL(url).searchParams.getAll("slug");
  return ok({
    events: slugs.map((slug) => ({
      slug,
      title: slug,
      negRisk: true,
      markets: [leg(1, 0.95), leg(2, 0.04)],
    })),
    next_cursor: null,
  });
});

const askBook = {
  bids: [],
  asks: [
    { price: "0.99", size: "5" },
    { price: "0.97", size: "100" },
  ],
};

describe("runYieldPass", () => {
  beforeEach(() => {
    resetGammaFallbackLog();
    gamma.mockClear();
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  it("两步都跑:加总记进 neg_risk_sum,盘口记进 market_latest,这一轮记进 config", async () => {
    const db = openDb(":memory:");
    seed(db);
    const fetchBook = vi.fn(async (_token: string) => askBook);
    let ms = 1_000;
    const r = await runYieldPass(db, {
      nowSec: () => NOW,
      nowMs: () => (ms += 10),
      sums: { fetcher: gamma, pause: async () => {} },
      books: { fetchBook, pause: async () => {} },
    });
    expect(r).toMatchObject({
      startedAt: NOW,
      events: 1,
      eventsRead: 1,
      groups: 1,
      sumFailed: 0,
      candidates: 2,
      books: 2,
      emptyBooks: 0,
      bookFailed: 0,
      noToken: 0,
      ladderEvents: 0,
      ladderRead: 0,
      // 加总那一步读到的负风险事件行直接给阶梯盘用（这个事件的标题不是区间，成不了阶梯），没再问 gamma。
      ladderShared: 1,
      ladders: 0,
      ladderInversions: 0,
      ladderFailed: 0,
      timedOut: false,
      error: null,
      lastOkAt: NOW,
    });
    expect(gamma).toHaveBeenCalledTimes(1);
    expect(fetchBook.mock.calls.map((c) => c[0]).sort()).toEqual(["10", "21"]);
    expect(
      db.prepare("SELECT event_slug, ask, bid FROM neg_risk_sum").all(),
    ).toEqual([{ event_slug: "election", ask: 1.01, bid: 0.97 }]);
    expect(readYieldRun(db)).toEqual(r);
    expect(yieldNeedsWarn(r)).toBe(false);
    expect(yieldLogLine(r)).toMatch(
      /^\[yield\] sums 1\/1 events, 1 sets · books 2\/2 · /,
    );
    db.close();
  });

  it("上游全挂:这一轮照记,没跑成就不挪「最近一次跑成」;要记警告", async () => {
    const db = openDb(":memory:");
    seed(db);
    db.prepare("INSERT INTO config (key, value) VALUES (?, ?)").run(
      YIELD_RUN_KEY,
      JSON.stringify({ startedAt: NOW - 600, lastOkAt: NOW - 600 }),
    );
    const r = await runYieldPass(db, {
      nowSec: () => NOW,
      sums: { fetcher: async () => fail(503), pause: async () => {} },
      books: {
        fetchBook: async () => {
          throw new Error("HTTP 503");
        },
        pause: async () => {},
      },
    });
    expect(r.eventsRead).toBe(0);
    expect(r.sumFailed).toBe(1);
    expect(r.books).toBe(0);
    expect(r.bookFailed).toBe(2);
    expect(r.lastOkAt).toBe(NOW - 600);
    expect(r.error).toMatch(/^sums: /);
    expect(yieldNeedsWarn(r)).toBe(true);
    expect(readYieldRun(db)?.startedAt).toBe(NOW);
    db.close();
  });

  it("行情快照停了(最近两轮一行都没有):什么都不读", async () => {
    const db = openDb(":memory:");
    const fetchBook = vi.fn(async (_token: string) => askBook);
    const r = await runYieldPass(db, {
      nowSec: () => NOW,
      sums: { fetcher: gamma, pause: async () => {} },
      books: { fetchBook, pause: async () => {} },
    });
    expect(gamma).not.toHaveBeenCalled();
    expect(fetchBook).not.toHaveBeenCalled();
    expect(r.events).toBe(0);
    expect(r.candidates).toBe(0);
    expect(r.lastOkAt).toBeNull();
    db.close();
  });
});

describe("readYieldRun", () => {
  it("没有、不是 JSON、没有开始时刻:null;缺的数当 0", () => {
    const db = openDb(":memory:");
    expect(readYieldRun(db)).toBeNull();
    const put = (v: string) =>
      db
        .prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)")
        .run(YIELD_RUN_KEY, v);
    put("{");
    expect(readYieldRun(db)).toBeNull();
    put(JSON.stringify({ books: 3 }));
    expect(readYieldRun(db)).toBeNull();
    put(JSON.stringify({ startedAt: NOW, books: 3, lastOkAt: "x" }));
    expect(readYieldRun(db)).toMatchObject({
      startedAt: NOW,
      books: 3,
      events: 0,
      lastOkAt: null,
      error: null,
    });
    db.close();
  });
});

describe("yieldNeedsWarn", () => {
  const run = (over: Partial<YieldRun>): YieldRun => ({
    startedAt: NOW,
    ms: 1000,
    events: 150,
    eventsRead: 150,
    groups: 160,
    sumFailed: 0,
    candidates: 300,
    books: 300,
    emptyBooks: 0,
    bookFailed: 0,
    noToken: 0,
    ladderEvents: 0,
    ladderRead: 0,
    ladderShared: 0,
    ladders: 0,
    ladderInversions: 0,
    ladderFailed: 0,
    timedOut: false,
    error: null,
    lastOkAt: NOW,
    ...over,
  });
  it("零星几个盘口没读到不记;一成以上、一批事件没读到、超时都记", () => {
    expect(
      yieldNeedsWarn(run({ bookFailed: 3, error: "books: HTTP 404" })),
    ).toBe(false);
    expect(yieldNeedsWarn(run({ bookFailed: 30 }))).toBe(true);
    expect(yieldNeedsWarn(run({ sumFailed: 1 }))).toBe(true);
    expect(yieldNeedsWarn(run({ timedOut: true }))).toBe(true);
  });
});

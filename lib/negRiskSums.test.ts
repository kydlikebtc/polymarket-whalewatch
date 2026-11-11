import { beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "./db";
import { resetGammaFallbackLog, type GammaRow } from "./gammaClient";
import { LATEST_FRESH_SEC } from "./marketSnapshot";
import {
  NEG_SUM_CHUNK,
  NEG_SUM_KEEP_SEC,
  parseNegRiskEvent,
  pickNegRiskEvents,
  readNegRiskSums,
} from "./negRiskSums";

const NOW = Date.UTC(2026, 10, 11, 9, 0, 0) / 1000;
const cid = (n: number): string => `0x${n.toString(16).padStart(64, "0")}`;

/** 负风险事件里的一个结果(2026-11-11 探到的形状)。 */
function leg(n: number, over: Record<string, unknown> = {}): GammaRow {
  const row: GammaRow = {
    conditionId: cid(n),
    question: `Will candidate ${n} win?`,
    groupItemTitle: `Candidate ${n}`,
    outcomes: '["Yes", "No"]',
    outcomePrices: '["0.5", "0.5"]',
    bestBid: 0.49,
    bestAsk: 0.51,
    active: true,
    closed: false,
    acceptingOrders: true,
    negRisk: true,
    negRiskMarketID: "0xgroup",
    feesEnabled: false,
    ...over,
  };
  for (const k of Object.keys(row)) if (row[k] === undefined) delete row[k];
  return row;
}

function event(
  slug: string,
  markets: GammaRow[],
  over: Record<string, unknown> = {},
): GammaRow {
  return {
    slug,
    title: `Event ${slug}`,
    negRisk: true,
    enableNegRisk: true,
    negRiskAugmented: false,
    volume24hr: 12345.6,
    openInterest: 99999.4,
    endDate: "2026-12-01T00:00:00Z",
    active: true,
    closed: false,
    markets,
    ...over,
  };
}

const threeWay = () =>
  event("election", [
    leg(1, {
      outcomePrices: '["0.6", "0.4"]',
      bestBid: 0.59,
      bestAsk: 0.61,
      feesEnabled: true,
      feeSchedule: { exponent: 1, rate: 0.04, takerOnly: true },
    }),
    leg(2, { outcomePrices: '["0.3", "0.7"]', bestBid: 0.29, bestAsk: 0.31 }),
    leg(3, { outcomePrices: '["0.12", "0.88"]', bestBid: 0.05, bestAsk: 0.06 }),
    // 还没开放的占位选项:不加,记个数。
    leg(4, {
      active: false,
      outcomePrices: '["0", "1"]',
      bestBid: 0,
      bestAsk: 1,
    }),
    // 已经结算成 No 的结果:不加。
    leg(5, { closed: true, outcomePrices: '["0", "1"]' }),
  ]);

describe("parseNegRiskEvent", () => {
  it("一组三个结果:卖一、买一、展示价各自加总,手续费按各自的费率;领先的是价格最高的", () => {
    const [g, ...rest] = parseNegRiskEvent(threeWay());
    expect(rest).toEqual([]);
    expect(g).toMatchObject({
      eventSlug: "election",
      grp: "0xgroup",
      title: "Event election",
      augmented: false,
      markets: 3,
      quoted: 3,
      inactive: 1,
      leadLabel: "Candidate 1",
      leadPrice: 0.6,
      vol24: 12345.6,
      oi: 99999.4,
      endTs: Date.UTC(2026, 11, 1) / 1000,
    });
    expect(g.mid).toBe(1.02);
    expect(g.ask).toBe(0.98);
    expect(g.bid).toBe(0.93);
    expect(g.feeAsk).toBeCloseTo(0.04 * 0.61 * 0.39, 6);
    expect(g.feeBid).toBeCloseTo(0.04 * 0.59 * 0.41, 6);
  });

  it("缺一个卖一就买不齐(卖一加总是 null);没有买一的按 0 算(卖齐的下限)", () => {
    const [g] = parseNegRiskEvent(
      event("e", [
        leg(1, { bestAsk: undefined, bestBid: 0.6 }),
        leg(2, { bestBid: undefined, bestAsk: 0.45 }),
      ]),
    );
    expect(g.ask).toBeNull();
    expect(g.feeAsk).toBeNull();
    expect(g.bid).toBe(0.6);
    expect(g.feeBid).toBe(0);
    expect(g.quoted).toBe(0);
  });

  it("不收单的结果:买一卖一都不算;卖一价 0 当没有", () => {
    const [g] = parseNegRiskEvent(
      event("e", [leg(1, { acceptingOrders: false }), leg(2, { bestAsk: 0 })]),
    );
    expect(g.ask).toBeNull();
    expect(g.bid).toBe(0.49);
    expect(g.quoted).toBe(0);
  });

  it("有一个结果开了收费、费率读不懂:那一边的手续费是 null,加总照算", () => {
    const [g] = parseNegRiskEvent(
      event("e", [leg(1, { feesEnabled: true }), leg(2)]),
    );
    expect(g.ask).toBe(1.02);
    expect(g.feeAsk).toBeNull();
    expect(g.feeBid).toBeNull();
  });

  it("按 negRiskMarketID 分组;没有这个字段的归到 ''", () => {
    const groups = parseNegRiskEvent(
      event("e", [
        leg(1),
        leg(2),
        leg(3, { negRiskMarketID: "0xother" }),
        leg(4, { negRiskMarketID: "0xother" }),
        leg(5, { negRiskMarketID: undefined }),
        leg(6, { negRiskMarketID: undefined }),
      ]),
    );
    expect(groups.map((g) => [g.grp, g.markets])).toEqual([
      ["0xgroup", 2],
      ["0xother", 2],
      ["", 2],
    ]);
  });

  it("不记的:已经有结果结算成 Yes 的组、少于两个结果的组、事件已结束、不是负风险", () => {
    expect(
      parseNegRiskEvent(
        event("e", [
          leg(1, { closed: true, outcomePrices: '["1", "0"]' }),
          leg(2),
          leg(3),
        ]),
      ),
    ).toEqual([]);
    expect(
      parseNegRiskEvent(event("e", [leg(1), leg(2, { closed: true })])),
    ).toEqual([]);
    expect(
      parseNegRiskEvent(event("e", [leg(1), leg(2)], { closed: true })),
    ).toEqual([]);
    expect(
      parseNegRiskEvent(
        event("e", [leg(1, { negRisk: false }), leg(2, { negRisk: false })], {
          negRisk: false,
          enableNegRisk: false,
        }),
      ),
    ).toEqual([]);
    expect(parseNegRiskEvent({ markets: [leg(1), leg(2)] })).toEqual([]);
  });

  it("允许以后再加选项的事件照算,标出来;同一个结果出现两次只算一次", () => {
    const [g] = parseNegRiskEvent(
      event("e", [leg(1), leg(1), leg(2)], { negRiskAugmented: true }),
    );
    expect(g.augmented).toBe(true);
    expect(g.markets).toBe(2);
  });
});

// ---------------------------------------------------------------- 选事件、读一轮

function seedLatest(
  db: DB,
  rows: {
    n: number;
    eventSlug: string | null;
    vol: number | null;
    negRisk?: boolean;
    shortWindow?: boolean;
    seenAt?: number;
  }[],
): void {
  const ins = db.prepare(
    `INSERT INTO market_latest (condition_id, rank, seen_at, event_slug, event_vol24, neg_risk, short_window)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );
  for (const r of rows) {
    ins.run(
      cid(r.n),
      r.n,
      r.seenAt ?? NOW - 60,
      r.eventSlug,
      r.vol,
      r.negRisk === false ? 0 : 1,
      r.shortWindow ? 1 : 0,
    );
  }
}

describe("pickNegRiskEvents", () => {
  it("最近两轮见到的负风险市场所属的事件,按事件 24h 成交从大到小;不含短周期盘", () => {
    const db = openDb(":memory:");
    seedLatest(db, [
      { n: 1, eventSlug: "small", vol: 100 },
      { n: 2, eventSlug: "big", vol: 9000 },
      { n: 3, eventSlug: "big", vol: 9000 },
      { n: 4, eventSlug: "plain", vol: 50000, negRisk: false },
      { n: 5, eventSlug: "updown", vol: 70000, shortWindow: true },
      {
        n: 6,
        eventSlug: "old",
        vol: 80000,
        seenAt: NOW - LATEST_FRESH_SEC - 1,
      },
      { n: 7, eventSlug: null, vol: 90000 },
      { n: 8, eventSlug: "novol", vol: null },
    ]);
    expect(pickNegRiskEvents(db, NOW)).toEqual(["big", "small", "novol"]);
    expect(pickNegRiskEvents(db, NOW, 1)).toEqual(["big"]);
    db.close();
  });
});

const ok = (body: unknown) =>
  ({ ok: true, status: 200, json: async () => body }) as unknown as Response;
const fail = (code: number) =>
  ({ ok: false, status: code, json: async () => ({}) }) as unknown as Response;

const rowsOf = (db: DB) =>
  db
    .prepare(
      "SELECT event_slug, grp, read_at, markets, ask, bid FROM neg_risk_sum ORDER BY event_slug, grp",
    )
    .all();

describe("readNegRiskSums", () => {
  beforeEach(() => {
    resetGammaFallbackLog();
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  it("十个一批问 /events/keyset,存下每一组;凑不成组的事件旧行删掉", async () => {
    const db = openDb(":memory:");
    db.prepare(
      `INSERT INTO neg_risk_sum (event_slug, grp, read_at, markets, quoted, inactive)
       VALUES ('gone', '0xgroup', ?, 2, 2, 0)`,
    ).run(NOW - 600);
    const slugs = [
      "election",
      "gone",
      ...Array.from({ length: 10 }, (_, i) => `x${i}`),
    ];
    const urls: string[] = [];
    const fetcher = vi.fn(async (url: string) => {
      urls.push(url);
      const asked = new URL(url).searchParams.getAll("slug");
      return ok({
        events: asked.map((s) =>
          s === "election"
            ? threeWay()
            : s === "gone"
              ? event("gone", [leg(1)], { closed: true })
              : event(s, [leg(10), leg(11)]),
        ),
        next_cursor: null,
      });
    });
    const r = await readNegRiskSums(db, slugs, {
      fetcher,
      nowSec: () => NOW,
      pause: async () => {},
    });
    expect(r).toEqual({
      events: 12,
      read: 12,
      groups: 11,
      failed: 0,
      error: null,
      timedOut: false,
    });
    expect(urls).toHaveLength(2);
    expect(new URL(urls[0]).pathname).toBe("/events/keyset");
    expect(new URL(urls[0]).searchParams.getAll("slug")).toHaveLength(
      NEG_SUM_CHUNK,
    );
    const rows = rowsOf(db) as { event_slug: string; read_at: number }[];
    expect(rows.map((x) => x.event_slug)).not.toContain("gone");
    expect(rows.find((x) => x.event_slug === "election")).toEqual({
      event_slug: "election",
      grp: "0xgroup",
      read_at: NOW,
      markets: 3,
      ask: 0.98,
      bid: 0.93,
    });
    db.close();
  });

  it("一批没读到:那几个事件的旧读数留着;两个小时没再读到的删掉", async () => {
    const db = openDb(":memory:");
    const ins = db.prepare(
      `INSERT INTO neg_risk_sum (event_slug, grp, read_at, markets, quoted, inactive)
       VALUES (?, '0xgroup', ?, 2, 2, 0)`,
    );
    ins.run("election", NOW - 600);
    ins.run("ancient", NOW - NEG_SUM_KEEP_SEC - 1);
    const fetcher = vi.fn(async () => fail(500));
    const r = await readNegRiskSums(db, ["election"], {
      fetcher,
      nowSec: () => NOW,
      pause: async () => {},
    });
    expect(r.read).toBe(0);
    expect(r.failed).toBe(1);
    expect(r.error).toContain("HTTP 500");
    expect(rowsOf(db)).toEqual([
      {
        event_slug: "election",
        grp: "0xgroup",
        read_at: NOW - 600,
        markets: 2,
        ask: null,
        bid: null,
      },
    ]);
    db.close();
  });

  it("时间到了:后面的批不再问", async () => {
    const db = openDb(":memory:");
    let ms = 0;
    const fetcher = vi.fn(async () => {
      ms += 5_000;
      return ok({ events: [], next_cursor: null });
    });
    const slugs = Array.from({ length: 30 }, (_, i) => `x${i}`);
    const r = await readNegRiskSums(db, slugs, {
      fetcher,
      nowSec: () => NOW,
      nowMs: () => ms,
      deadlineMs: 6_000,
      pause: async () => {},
    });
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(r.read).toBe(20);
    expect(r.timedOut).toBe(true);
    db.close();
  });
});

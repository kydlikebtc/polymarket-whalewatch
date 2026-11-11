import { describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import { eventLead, readEventsBoard, type EventMarketRow } from "./eventsBoard";
import { LATEST_FRESH_SEC } from "./marketSnapshot";
import { SNAPSHOT_STALE_AFTER_SEC } from "./seriesStatus";
import { DAY_SEC, NEG_SUM_FRESH_SEC, type SumRow } from "./yieldRules";
import { YIELD_RUN_KEY, YIELD_STALE_AFTER_SEC } from "./yieldSweep";

const NOW = Date.UTC(2026, 10, 11, 9, 10, 0) / 1000;
const cid = (n: number): string => `0x${n.toString(16).padStart(64, "0")}`;

interface Seed {
  n: number;
  event?: string | null;
  eventTitle?: string | null;
  title?: string;
  price?: number | null;
  price1?: number | null;
  outcomes?: [string, string];
  vol24?: number | null;
  liq?: number | null;
  eventVol24?: number | null;
  eventOi?: number | null;
  eventLiq?: number | null;
  endTs?: number | null;
  seenAt?: number;
  negRisk?: boolean;
  short?: boolean;
  category?: string | null;
  subcategory?: string | null;
}

function seed(db: DB, rows: Seed[], sweepComplete = 1): void {
  const ins = db.prepare(
    `INSERT INTO market_latest
       (condition_id, rank, seen_at, title, event_slug, event_title, category, subcategory,
        outcome0, outcome1, price, price1, vol24, liq, event_oi, event_vol24, event_liq,
        end_ts, neg_risk, short_window)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  for (const r of rows) {
    const event = r.event === undefined ? `event-${r.n}` : r.event;
    ins.run(
      cid(r.n),
      r.n,
      r.seenAt ?? NOW - 60,
      r.title ?? `Market ${r.n}?`,
      event,
      r.eventTitle === undefined ? `Event ${event}` : r.eventTitle,
      r.category === undefined ? "Politics" : r.category,
      r.subcategory ?? null,
      r.outcomes?.[0] ?? "Yes",
      r.outcomes?.[1] ?? "No",
      r.price === undefined ? 0.6 : r.price,
      r.price1 === undefined ? null : r.price1,
      r.vol24 === undefined ? 1000.4 : r.vol24,
      r.liq === undefined ? 500.4 : r.liq,
      r.eventOi === undefined ? 9000.6 : r.eventOi,
      r.eventVol24 === undefined ? 20000.6 : r.eventVol24,
      r.eventLiq === undefined ? 7000.4 : r.eventLiq,
      r.endTs === undefined ? NOW + 10 * DAY_SEC : r.endTs,
      r.negRisk ? 1 : 0,
      r.short ? 1 : 0,
    );
  }
  db.prepare(
    `INSERT INTO series_sweep (ts, started_at, ms, pages, listed, stored, complete, error)
     VALUES (?, ?, 1000, 10, 1000, 990, ?, NULL)`,
  ).run(NOW - 300, NOW - 290, sweepComplete);
}

function insSum(db: DB, slug: string, over: Record<string, unknown> = {}) {
  const row = {
    grp: "0xg",
    read_at: NOW - 120,
    title: `Sum ${slug}`,
    augmented: 0,
    markets: 5,
    quoted: 4,
    inactive: 1,
    mid: 1,
    ask: 0.98,
    bid: 0.97,
    fee_ask: 0.004,
    fee_bid: 0.003,
    lead_label: "Alice",
    lead_price: 0.41,
    vol24: 1000,
    oi: 5000,
    end_ts: NOW + 30 * DAY_SEC,
    ...over,
  };
  db.prepare(
    `INSERT INTO neg_risk_sum (event_slug, grp, read_at, title, augmented, markets, quoted, inactive,
       mid, ask, bid, fee_ask, fee_bid, lead_label, lead_price, vol24, oi, end_ts)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    slug,
    row.grp,
    row.read_at,
    row.title,
    row.augmented,
    row.markets,
    row.quoted,
    row.inactive,
    row.mid,
    row.ask,
    row.bid,
    row.fee_ask,
    row.fee_bid,
    row.lead_label,
    row.lead_price,
    row.vol24,
    row.oi,
    row.end_ts,
  );
}

describe("readEventsBoard:按事件归并", () => {
  it("一个事件一行,事件的三个数用 gamma 给的,按 24h 成交从大到小", () => {
    const db = openDb(":memory:");
    seed(db, [
      { n: 1, event: "fed", vol24: 300, eventVol24: 50_000.4 },
      { n: 2, event: "fed", vol24: 900, eventVol24: 50_000.4 },
      { n: 3, event: "game", eventVol24: 80_000, eventOi: null },
      { n: 4, event: "solo", eventVol24: 10_000 },
    ]);
    const b = readEventsBoard(db, NOW);
    expect(b).toMatchObject({
      nowSec: NOW,
      asOf: NOW - 60,
      stale: false,
      partial: false,
      passAt: null,
      passStale: false,
    });
    expect(b.events.map((e) => [e.slug, e.listed, e.vol24])).toEqual([
      ["game", 1, 80_000],
      ["fed", 2, 50_000],
      ["solo", 1, 10_000],
    ]);
    expect(b.events[1]).toMatchObject({
      title: "Event fed",
      category: "Politics",
      subcategory: null,
      negRisk: false,
      markets: 2,
      cids: [cid(2), cid(1)],
      oi: 9001,
      liq: 7000,
      endTs: NOW + 10 * DAY_SEC,
      sum: null,
    });
    // 事件没有未平仓量读数:不拿市场的数顶替。
    expect(b.events[0].oi).toBeNull();
    db.close();
  });

  it("短周期盘、没有事件的市场、上上轮以前的行不进表", () => {
    const db = openDb(":memory:");
    seed(db, [
      { n: 1, event: "keep" },
      { n: 2, event: "updown", short: true },
      { n: 3, event: null },
      { n: 4, event: "" },
      { n: 5, event: "gone", seenAt: NOW - 60 - LATEST_FRESH_SEC - 1 },
      { n: 6, event: "prev", seenAt: NOW - 60 - LATEST_FRESH_SEC },
    ]);
    expect(readEventsBoard(db, NOW).events.map((e) => e.slug)).toEqual([
      "keep",
      "prev",
    ]);
    db.close();
  });

  it("事件的数缺了:24h 成交、流动性退回表里市场的合计,都没有就是 null", () => {
    const db = openDb(":memory:");
    seed(db, [
      { n: 1, event: "a", eventVol24: null, eventLiq: null, vol24: 100.4 },
      { n: 2, event: "a", eventVol24: null, eventLiq: null, vol24: null },
      {
        n: 3,
        event: "b",
        eventVol24: null,
        eventLiq: null,
        vol24: null,
        liq: null,
      },
    ]);
    const [a, b] = readEventsBoard(db, NOW).events;
    expect([a.slug, a.vol24, a.liq]).toEqual(["a", 100, 1001]);
    expect([b.slug, b.vol24, b.liq]).toEqual(["b", null, null]);
    db.close();
  });

  it("事件的数取最新那一轮的那一行;品类取第一个有的;截止取最早的", () => {
    const db = openDb(":memory:");
    seed(db, [
      { n: 1, event: "e", seenAt: NOW - 360, eventVol24: 1, category: null },
      {
        n: 2,
        event: "e",
        eventVol24: 2,
        category: "Sports",
        subcategory: "NBA",
        endTs: NOW + 3 * DAY_SEC,
      },
      { n: 3, event: "e", eventVol24: 3, endTs: null },
      { n: 4, event: "e", seenAt: NOW - 360, endTs: NOW + DAY_SEC },
    ]);
    const [e] = readEventsBoard(db, NOW).events;
    expect(e).toMatchObject({
      vol24: 2,
      category: "Sports",
      subcategory: "NBA",
      endTs: NOW + DAY_SEC,
      listed: 4,
    });
    db.close();
  });

  it("搜索用的字:事件名、slug、市场标题(去重),小写", () => {
    const db = openDb(":memory:");
    seed(db, [
      { n: 1, event: "nba-lal-bos", eventTitle: "Lakers vs. Celtics" },
      {
        n: 2,
        event: "nba-lal-bos",
        eventTitle: "Lakers vs. Celtics",
        title: "Lakers vs. Celtics",
        vol24: 9000,
      },
      {
        n: 3,
        event: "nba-lal-bos",
        eventTitle: "Lakers vs. Celtics",
        title: "Spread: Celtics (-4.5)",
      },
    ]);
    const [e] = readEventsBoard(db, NOW).events;
    expect(e.hay).toBe(
      [
        "lakers vs. celtics",
        "nba-lal-bos",
        "market 1?",
        "spread: celtics (-4.5)",
      ].join("\n"),
    );
    db.close();
  });
});

describe("readEventsBoard:领先和加总", () => {
  it("一个市场的事件:价格高的一边;第二个结果领先时用它的价(没有就 1 − 价格)", () => {
    const db = openDb(":memory:");
    seed(db, [
      { n: 1, event: "yes", price: 0.72, eventVol24: 3 },
      { n: 2, event: "no", price: 0.3, price1: 0.71, eventVol24: 2 },
      { n: 3, event: "noPrice1", price: 0.25, eventVol24: 1 },
    ]);
    const leads = readEventsBoard(db, NOW).events.map((e) => e.lead);
    expect(leads).toEqual([
      {
        kind: "side",
        label: "Yes",
        price: 0.72,
        conditionId: cid(1),
        market: "Market 1?",
        partial: false,
      },
      {
        kind: "side",
        label: "No",
        price: 0.71,
        conditionId: cid(2),
        market: "Market 2?",
        partial: false,
      },
      {
        kind: "side",
        label: "No",
        price: 0.75,
        conditionId: cid(3),
        market: "Market 3?",
        partial: false,
      },
    ]);
    db.close();
  });

  it("几个市场的事件:表里 24h 成交最大、有价格的那个市场", () => {
    const db = openDb(":memory:");
    seed(db, [
      { n: 1, event: "g", vol24: 50_000, price: null },
      {
        n: 2,
        event: "g",
        vol24: 40_000,
        price: 0.38,
        price1: 0.63,
        outcomes: ["Lakers", "Celtics"],
        title: "Lakers vs. Celtics",
      },
      { n: 3, event: "g", vol24: 10_000, price: 0.9 },
    ]);
    const [e] = readEventsBoard(db, NOW).events;
    expect(e.lead).toEqual({
      kind: "top",
      label: "Celtics",
      price: 0.63,
      conditionId: cid(2),
      market: "Lakers vs. Celtics",
      partial: false,
    });
    expect(e.cids).toEqual([cid(1), cid(2), cid(3)]);
    db.close();
  });

  it("负风险事件有整组加总:领先、市场数、加总都按整组", () => {
    const db = openDb(":memory:");
    seed(db, [
      { n: 1, event: "elect", negRisk: true, price: 0.3 },
      { n: 2, event: "elect", negRisk: true, price: 0.2 },
    ]);
    insSum(db, "elect", { augmented: 1 });
    const [e] = readEventsBoard(db, NOW).events;
    expect(e).toMatchObject({
      negRisk: true,
      listed: 2,
      markets: 5,
      lead: {
        kind: "outcome",
        label: "Alice",
        price: 0.41,
        conditionId: null,
        market: null,
        partial: false,
      },
      sum: {
        markets: 5,
        quoted: 4,
        inactive: 1,
        augmented: true,
        ask: 0.98,
        bid: 0.97,
        feeAsk: 0.004,
        feeBid: 0.003,
        readAt: NOW - 120,
      },
    });
    // 整组的结果名也能搜到。
    expect(e.hay.split("\n")).toContain("alice");
    db.close();
  });

  it("负风险事件没有整组加总(或读数超过 30 分钟):只在表里的市场里挑价最高的", () => {
    const db = openDb(":memory:");
    seed(db, [
      { n: 1, event: "a", negRisk: true, price: 0.3, title: "Will Bob win?" },
      { n: 2, event: "a", negRisk: true, price: 0.45, title: "Will Cy win?" },
      { n: 3, event: "old", negRisk: true, price: 0.5, eventVol24: 1 },
    ]);
    insSum(db, "old", { read_at: NOW - NEG_SUM_FRESH_SEC - 1 });
    const [a, old] = readEventsBoard(db, NOW).events;
    expect(a).toMatchObject({
      markets: 2,
      sum: null,
      lead: {
        kind: "outcome",
        label: "Will Cy win?",
        price: 0.45,
        conditionId: cid(2),
        market: "Will Cy win?",
        partial: true,
      },
    });
    expect(old).toMatchObject({ slug: "old", sum: null, markets: 1 });
    expect(old.lead?.partial).toBe(true);
    db.close();
  });

  it("一个事件几组加总时取结果最多的那组;表里的市场比整组多时市场数取大的", () => {
    const db = openDb(":memory:");
    seed(db, [
      { n: 1, event: "two", negRisk: true },
      { n: 2, event: "two", negRisk: true },
      { n: 3, event: "two", negRisk: true },
    ]);
    insSum(db, "two", { grp: "0xb", markets: 2, lead_label: "B" });
    insSum(db, "two", { grp: "0xa", markets: 2, lead_label: "A" });
    insSum(db, "two", { grp: "0xc", markets: 1, lead_label: "C" });
    const [e] = readEventsBoard(db, NOW).events;
    expect(e.lead?.label).toBe("A");
    expect(e.markets).toBe(3);
    db.close();
  });

  it("不是负风险的事件不拿加总(同一个 slug 也不拿)", () => {
    const db = openDb(":memory:");
    seed(db, [{ n: 1, event: "plain", price: 0.4 }]);
    insSum(db, "plain");
    const [e] = readEventsBoard(db, NOW).events;
    expect(e.sum).toBeNull();
    expect(e.lead?.kind).toBe("side");
    db.close();
  });

  it("eventLead:一个有价格的市场都没有是 null", () => {
    const m = {
      condition_id: cid(1),
      rank: 1,
      seen_at: NOW,
      title: "M",
      event_slug: "e",
      event_title: "E",
      category: null,
      subcategory: null,
      outcome0: "Yes",
      outcome1: "No",
      price: null,
      price1: null,
      vol24: null,
      liq: null,
      event_oi: null,
      event_vol24: null,
      event_liq: null,
      end_ts: null,
      neg_risk: 0,
    } satisfies EventMarketRow;
    expect(eventLead([m], false, null)).toBeNull();
    expect(eventLead([m], true, null)).toBeNull();
    const sum = { lead: null } as unknown as SumRow;
    expect(eventLead([m], true, sum)).toBeNull();
  });
});

describe("readEventsBoard:快照和那条循环的状态", () => {
  it("没有快照:空表", () => {
    const db = openDb(":memory:");
    expect(readEventsBoard(db, NOW)).toEqual({
      nowSec: NOW,
      asOf: null,
      stale: false,
      partial: false,
      passAt: null,
      passStale: false,
      events: [],
    });
    db.close();
  });

  it("快照停了标 stale(照样给那一刻的数);最近一轮没读完标 partial", () => {
    const db = openDb(":memory:");
    seed(db, [{ n: 1 }], 0);
    const b = readEventsBoard(db, NOW - 60 + SNAPSHOT_STALE_AFTER_SEC + 1);
    expect(b.stale).toBe(true);
    expect(b.partial).toBe(true);
    expect(b.events).toHaveLength(1);
    db.close();
  });

  it("那条循环:最近一次跑成的时刻;超过 40 分钟没再跑成标停了", () => {
    const db = openDb(":memory:");
    db.prepare("INSERT INTO config (key, value) VALUES (?, ?)").run(
      YIELD_RUN_KEY,
      JSON.stringify({ startedAt: NOW - 60, lastOkAt: NOW - 60 }),
    );
    expect(readEventsBoard(db, NOW)).toMatchObject({
      passAt: NOW - 60,
      passStale: false,
    });
    expect(
      readEventsBoard(db, NOW - 60 + YIELD_STALE_AFTER_SEC + 1).passStale,
    ).toBe(true);
    db.close();
  });
});

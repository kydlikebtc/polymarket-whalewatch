import { describe, expect, it } from "vitest";
import { readCompareBoard } from "./compareBoard";
import {
  bothTwoSided,
  compareStats,
  kalshiPageUrl,
  meetsGapFloor,
  type CompareRow,
} from "./compareRules";
import { openDb, type DB } from "./db";
import { KALSHI_RUN_KEY } from "./kalshiSweep";

const NOW = Date.UTC(2026, 10, 12, 10, 3, 0) / 1000;
const cid = (n: number): string => `0x${n.toString(16).padStart(64, "0")}`;

function market(db: DB, n: number, over: Record<string, unknown> = {}): void {
  const r = {
    condition_id: cid(n),
    rank: n,
    seen_at: NOW - 60,
    slug: `m-${n}`,
    title: `Market ${n}?`,
    event_slug: "ev",
    event_title: "Event",
    category: "Politics",
    subcategory: null,
    outcome0: "Yes",
    outcome1: "No",
    price: 0.5,
    last_trade: 0.5,
    bid: 0.49,
    ask: 0.51,
    vol24: 1_000,
    end_ts: NOW + 86_400,
    short_window: 0,
    accepting: 1,
    ...over,
  };
  const cols = Object.keys(r);
  db.prepare(
    `INSERT OR REPLACE INTO market_latest (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`,
  ).run(...Object.values(r));
}

function pair(db: DB, n: number, over: Record<string, unknown> = {}): void {
  const r = {
    condition_id: cid(n),
    side: 0,
    pm_event: "ev",
    pm_label: `Market ${n}?`,
    kind: "question",
    ticker: `KXEV-26-${n}`,
    event_ticker: "KXEV-26",
    series_ticker: "KXEV",
    kalshi_title: "Kalshi event",
    kalshi_sub: "2026",
    kalshi_label: `Band ${n}`,
    single: 0,
    event_score: 0.8,
    leg_score: 0.9,
    status: "active",
    close_ts: NOW + 86_400,
    yes_bid: 0.52,
    yes_ask: 0.54,
    last_price: 0.53,
    volume_24h: 1200.4,
    open_interest: 34_000.6,
    quoted_at: NOW - 300,
    ...over,
  };
  const cols = Object.keys(r);
  db.prepare(
    `INSERT OR REPLACE INTO cross_pair (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`,
  ).run(...Object.values(r));
}

describe("readCompareBoard", () => {
  it("joins the stored Kalshi quote with the snapshot's live price, per side, and sorts by event volume", () => {
    const db = openDb(":memory:");
    // 事件 ev:两个 Yes/No 市场,另有一个没配上的市场也算进事件成交
    market(db, 1, { vol24: 5_000 });
    market(db, 2, { vol24: 2_000, bid: null, ask: null, price: 0.2 });
    market(db, 3, { vol24: 9_000 });
    pair(db, 1);
    pair(db, 2, { yes_bid: null, yes_ask: null, last_price: 0.25 });
    // 事件 ufc:一个两个结果的市场,两边各配一个 Kalshi 市场
    market(db, 10, {
      event_slug: "ufc",
      event_title: "UFC 322",
      title: "A vs. B",
      outcome0: "A",
      outcome1: "B",
      bid: 0.3,
      ask: 0.32,
      vol24: 100_000,
      category: "Sports",
    });
    pair(db, 10, {
      pm_event: "ufc",
      kind: "outcome",
      pm_label: "A",
      ticker: "KXUFC-1-A",
      event_ticker: "KXUFC-1",
      series_ticker: "KXUFCFIGHT",
      yes_bid: 0.33,
      yes_ask: 0.35,
    });
    pair(db, 10, {
      side: 1,
      pm_event: "ufc",
      kind: "outcome",
      pm_label: "B",
      ticker: "KXUFC-1-B",
      event_ticker: "KXUFC-1",
      series_ticker: "KXUFCFIGHT",
      yes_bid: 0.66,
      yes_ask: 0.68,
    });
    db.prepare("INSERT INTO config (key, value) VALUES (?, ?)").run(
      KALSHI_RUN_KEY,
      JSON.stringify({
        startedAt: NOW - 400,
        catalogEvents: 23_000,
        catalogAt: NOW - 3_600,
        pmEvents: 450,
        eventPairs: 120,
        quotedEvents: 110,
        lastOkAt: NOW - 400,
      }),
    );

    const b = readCompareBoard(db, NOW);
    expect([b.asOf, b.stale, b.passAt, b.passStale]).toEqual([
      NOW - 60,
      false,
      NOW - 400,
      false,
    ]);
    expect(b.run).toEqual({
      startedAt: NOW - 400,
      catalogEvents: 23_000,
      catalogAt: NOW - 3_600,
      pmEvents: 450,
      eventPairs: 120,
      quotedEvents: 110,
    });
    expect(
      b.rows.map((r) => [r.eventKey, r.conditionId, r.side, r.label]),
    ).toEqual([
      ["ufc", cid(10), 0, "A"],
      ["ufc", cid(10), 1, "B"],
      ["ev", cid(1), 0, "Market 1?"],
      ["ev", cid(2), 0, "Market 2?"],
    ]);
    const [a, bSide, m1, m2] = b.rows;
    expect(a.pmPrice).toBeCloseTo(0.31, 10);
    expect(a.kalshiPrice).toBeCloseTo(0.34, 10);
    expect(a.gap).toBeCloseTo(0.03, 10);
    expect(bSide.pmPrice).toBeCloseTo(0.69, 10);
    expect(bSide.gap).toBeCloseTo(-0.02, 10);
    expect(a.eventVol24).toBe(100_000);
    // ev 的事件成交算上没配上的市场 3
    expect(m1.eventVol24).toBe(16_000);
    expect([m1.kalshiVol24, m1.kalshiOi, m1.category, m1.pmTwoSided]).toEqual([
      1200,
      34_001,
      "Politics",
      true,
    ]);
    // 市场 2:Polymarket 没挂单退到展示价,Kalshi 没挂单退到最新成交
    expect([
      m2.pmPrice,
      m2.pmTwoSided,
      m2.kalshiPrice,
      m2.kalshiTwoSided,
    ]).toEqual([0.2, false, 0.25, false]);
    expect(m2.gap).toBeCloseTo(0.05, 10);
  });

  it("leaves out quotes older than 30 minutes and markets gone from the snapshot or not taking orders", () => {
    const db = openDb(":memory:");
    market(db, 1);
    market(db, 2, { seen_at: NOW - 3_600 });
    market(db, 3, { accepting: 0 });
    market(db, 4);
    pair(db, 1, { quoted_at: NOW - 31 * 60 });
    pair(db, 2);
    pair(db, 3);
    pair(db, 4);
    const b = readCompareBoard(db, NOW);
    expect(b.rows.map((r) => r.conditionId)).toEqual([cid(4)]);
    expect([b.passAt, b.run]).toEqual([null, null]);
  });

  it("says when the snapshot or the loop stopped, and is empty with no snapshot", () => {
    const db = openDb(":memory:");
    expect(readCompareBoard(db, NOW)).toMatchObject({
      rows: [],
      asOf: null,
      stale: false,
      passAt: null,
    });
    market(db, 1, { seen_at: NOW - 3_600 });
    db.prepare("INSERT INTO config (key, value) VALUES (?, ?)").run(
      KALSHI_RUN_KEY,
      JSON.stringify({ startedAt: NOW - 3_000, lastOkAt: NOW - 3_000 }),
    );
    const b = readCompareBoard(db, NOW);
    expect([b.stale, b.passStale]).toEqual([true, true]);
  });
});

describe("compare rules", () => {
  const row = (gap: number | null, eventKey = "e"): CompareRow =>
    ({ gap, eventKey, pmTwoSided: true, kalshiTwoSided: true }) as CompareRow;

  it("counts events, the median gap and the 5 / 10 point bands", () => {
    expect(
      compareStats([row(0.01), row(-0.04, "f"), row(0.2, "f"), row(null)]),
    ).toEqual({
      events: 2,
      pairs: 4,
      priced: 3,
      medianAbs: 0.04,
      within5: 2,
      over10: 1,
    });
    expect(compareStats([]).medianAbs).toBeNull();
  });

  it("filters by the gap floor (no price only under 'all') and by both books", () => {
    expect(meetsGapFloor(row(null), 0)).toBe(true);
    expect(meetsGapFloor(row(null), 0.02)).toBe(false);
    expect(meetsGapFloor(row(-0.05), 0.05)).toBe(true);
    expect(meetsGapFloor(row(0.049), 0.05)).toBe(false);
    expect(bothTwoSided({ pmTwoSided: true, kalshiTwoSided: false })).toBe(
      false,
    );
  });

  it("links back to the Kalshi series page", () => {
    expect(kalshiPageUrl("KXFEDDECISION", "KXFEDDECISION-26DEC")).toBe(
      "https://kalshi.com/markets/kxfeddecision",
    );
    expect(kalshiPageUrl(null, "KXHIGHNY-26NOV12")).toBe(
      "https://kalshi.com/markets/kxhighny",
    );
  });
});

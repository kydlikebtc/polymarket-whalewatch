import { describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import { KALSHI_API } from "./kalshi";
import {
  createKalshiCatalog,
  CROSS_PAIR_KEEP_SEC,
  KALSHI_CATALOG_REFRESH_SEC,
  KALSHI_LISTING_MAX_ERRORS,
  KALSHI_RUN_KEY,
  kalshiLogLine,
  kalshiNeedsWarn,
  readKalshiRun,
  readPmEvents,
  runKalshiPass,
  type KalshiCatalog,
  type KalshiRun,
} from "./kalshiSweep";

const NOW = Date.UTC(2026, 10, 12, 9, 8, 20) / 1000;
const cid = (n: number): string => `0x${n.toString(16).padStart(64, "0")}`;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

interface PmSeed {
  n: number;
  event: string;
  eventTitle: string;
  title: string;
  outcome0?: string;
  outcome1?: string;
  bid: number;
  ask: number;
  vol24: number;
  seenAt?: number;
  shortWindow?: number;
}

const PM: PmSeed[] = [
  {
    n: 1,
    event: "nyc-mayor-2029",
    eventTitle: "NYC Mayor 2029",
    title: "Will Zohran Mamdani win the 2029 NYC mayoral election?",
    bid: 0.7,
    ask: 0.72,
    vol24: 5_000,
  },
  {
    n: 2,
    event: "nyc-mayor-2029",
    eventTitle: "NYC Mayor 2029",
    title: "Will Andrew Cuomo win the 2029 NYC mayoral election?",
    bid: 0.1,
    ask: 0.12,
    vol24: 5_000,
  },
  {
    n: 3,
    event: "fed-dec",
    eventTitle: "Fed decision in December?",
    title: "Will the Fed cut rates by 25 bps in December?",
    bid: 0.3,
    ask: 0.32,
    vol24: 3_000,
  },
  {
    n: 4,
    event: "ufc-322",
    eventTitle: "UFC 322: Jack Della Maddalena vs. Islam Makhachev",
    title: "UFC 322: Della Maddalena vs. Makhachev",
    outcome0: "Jack Della Maddalena",
    outcome1: "Islam Makhachev",
    bid: 0.3,
    ask: 0.32,
    vol24: 2_000,
  },
  {
    n: 5,
    event: "lisbon-snow",
    eventTitle: "Will it snow in Lisbon in 2026?",
    title: "Will it snow in Lisbon in 2026?",
    bid: 0.02,
    ask: 0.03,
    vol24: 1_000,
  },
  // 短周期盘、早就不在快照里的市场:都不拿去配
  {
    n: 6,
    event: "btc-updown",
    eventTitle: "Bitcoin up or down",
    title: "Bitcoin up or down 9:10?",
    bid: 0.5,
    ask: 0.51,
    vol24: 90_000,
    shortWindow: 1,
  },
  {
    n: 7,
    event: "old",
    eventTitle: "Old event",
    title: "Old?",
    bid: 0.5,
    ask: 0.51,
    vol24: 90_000,
    seenAt: NOW - 3_600,
  },
];

function seed(db: DB, rows: PmSeed[] = PM): void {
  const ins = db.prepare(
    `INSERT OR REPLACE INTO market_latest
       (condition_id, rank, seen_at, title, event_slug, event_title, outcome0, outcome1,
        price, bid, ask, vol24, short_window, accepting)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
  );
  for (const r of rows) {
    ins.run(
      cid(r.n),
      r.n,
      r.seenAt ?? NOW - 60,
      r.title,
      r.event,
      r.eventTitle,
      r.outcome0 ?? "Yes",
      r.outcome1 ?? "No",
      (r.bid + r.ask) / 2,
      r.bid,
      r.ask,
      r.vol24,
      r.shortWindow ?? 0,
    );
  }
}

const event = (ticker: string, title: string, sub: string | null = null) => ({
  event_ticker: ticker,
  series_ticker: ticker.split("-")[0],
  title,
  sub_title: sub,
  category: "Test",
  mutually_exclusive: true,
});

const market = (
  ticker: string,
  sub: string,
  bid: string,
  ask: string,
  status = "active",
) => ({
  ticker,
  event_ticker: ticker.split("-").slice(0, 2).join("-"),
  yes_sub_title: sub,
  status,
  close_time: "2026-12-10T19:00:00Z",
  yes_bid_dollars: bid,
  yes_ask_dollars: ask,
  last_price_dollars: bid,
  volume_24h_fp: "1200.00",
  open_interest_fp: "34000.00",
});

const CATALOG = [
  [
    event("KXMAYORNYC-29", "NYC Mayor election", "2029"),
    event("KXFEDDECISION-26DEC", "Fed decision in Dec 2026"),
  ],
  [
    event("KXUFCFIGHT-25NOV15JDMIM", "Della Maddalena vs Makhachev"),
    event("KXHIGHNY-26NOV12", "Highest temperature in NYC today?"),
    event("KXMVENYC-1", "NYC mayor election parlay"),
  ],
];

const NESTED: Record<string, unknown[]> = {
  "KXMAYORNYC-29": [
    market("KXMAYORNYC-29-ZM", "Zohran Mamdani", "0.7300", "0.7500"),
    market("KXMAYORNYC-29-AC", "Andrew Cuomo", "0.0900", "0.1100"),
    market("KXMAYORNYC-29-CS", "Curtis Sliwa", "0.0100", "0.0200", "closed"),
  ],
  "KXFEDDECISION-26DEC": [
    market("KXFEDDECISION-26DEC-C26", "Cut >25bps", "0.0500", "0.0700"),
    market("KXFEDDECISION-26DEC-C25", "Cut 25bps", "0.3400", "0.3600"),
    market("KXFEDDECISION-26DEC-H0", "Hold", "0.5800", "0.6000"),
  ],
  "KXUFCFIGHT-25NOV15JDMIM": [
    market(
      "KXUFCFIGHT-25NOV15JDMIM-JDM",
      "Jack Della Maddalena",
      "0.31",
      "0.33",
    ),
    market("KXUFCFIGHT-25NOV15JDMIM-IM", "Islam Makhachev", "0.67", "0.69"),
  ],
};

/** 假的 Kalshi:目录按游标分页,按票号一批读事件时把市场嵌进去。 */
function fakeKalshi(
  opts: {
    pages?: unknown[][];
    nested?: Record<string, unknown[] | null>;
    batch?: (tickers: string[]) => Response | null;
    listing?: (cursor: string | null) => Response | null;
  } = {},
) {
  const pages = opts.pages ?? CATALOG;
  const nested = opts.nested ?? NESTED;
  const urls: string[] = [];
  const fetcher = async (url: string): Promise<Response> => {
    urls.push(url);
    const u = new URL(url);
    expect(url.startsWith(KALSHI_API)).toBe(true);
    if (u.pathname.endsWith("/events") && u.searchParams.has("tickers")) {
      const tickers = u.searchParams.get("tickers")!.split(",");
      const custom = opts.batch?.(tickers);
      if (custom) return custom;
      const all = pages.flat() as { event_ticker: string }[];
      return json({
        events: tickers
          .map((t) => all.find((e) => e.event_ticker === t))
          .filter((e) => e != null)
          .map((e) => {
            const m = nested[e.event_ticker];
            return m === null ? e : { ...e, markets: m ?? [] };
          }),
        cursor: "",
      });
    }
    if (u.pathname.endsWith("/events")) {
      const cursor = u.searchParams.get("cursor");
      const custom = opts.listing?.(cursor);
      if (custom) return custom;
      const i = cursor ? Number(cursor.slice(1)) : 0;
      return json({
        events: pages[i] ?? [],
        cursor: i + 1 < pages.length ? `p${i + 1}` : "",
      });
    }
    if (u.pathname.endsWith("/markets")) {
      const e = u.searchParams.get("event_ticker")!;
      return json({ markets: NESTED[e] ?? [], cursor: "" });
    }
    return json({}, 404);
  };
  return { fetcher, urls };
}

function deps(
  fetcher: (url: string) => Promise<Response>,
  over: { nowSec?: number; nowMs?: () => number } = {},
) {
  let spacing = 0;
  return {
    d: {
      fetcher,
      nowSec: () => over.nowSec ?? NOW,
      nowMs: over.nowMs ?? (() => (over.nowSec ?? NOW) * 1000),
      spacing: async () => {
        spacing++;
      },
      yieldNow: async () => {},
    },
    spacings: () => spacing,
  };
}

interface PairRow {
  condition_id: string;
  side: number;
  pm_event: string;
  kind: string;
  ticker: string;
  kalshi_label: string;
  single: number;
  yes_bid: number;
  yes_ask: number;
  volume_24h: number;
  open_interest: number;
  quoted_at: number;
}

const pairsOf = (db: DB): PairRow[] =>
  db
    .prepare("SELECT * FROM cross_pair ORDER BY pm_event, condition_id, side")
    .all() as PairRow[];

async function warm(db: DB, cat: KalshiCatalog): Promise<KalshiRun> {
  const k = fakeKalshi();
  return runKalshiPass(db, cat, deps(k.fetcher).d);
}

describe("readPmEvents", () => {
  it("groups the fresh, open, non-short-window markets by event, biggest first", () => {
    const db = openDb(":memory:");
    seed(db);
    const pm = readPmEvents(db, NOW);
    expect(pm.map((e) => [e.key, e.vol24, e.legs.length])).toEqual([
      ["nyc-mayor-2029", 10_000, 2],
      ["fed-dec", 3_000, 1],
      ["ufc-322", 2_000, 2],
      ["lisbon-snow", 1_000, 1],
    ]);
    expect(readPmEvents(db, NOW, 2)).toHaveLength(2);
  });
});

describe("runKalshiPass", () => {
  it("lists the catalog, pairs events by title, reads quotes in one batch and stores the outcome pairs", async () => {
    const db = openDb(":memory:");
    seed(db);
    const cat = createKalshiCatalog();
    const k = fakeKalshi();
    const { d, spacings } = deps(k.fetcher);
    const run = await runKalshiPass(db, cat, d);

    expect(k.urls).toEqual([
      `${KALSHI_API}/events?status=open&limit=200`,
      `${KALSHI_API}/events?status=open&limit=200&cursor=p1`,
      `${KALSHI_API}/events?tickers=KXMAYORNYC-29%2CKXFEDDECISION-26DEC%2CKXUFCFIGHT-25NOV15JDMIM&with_nested_markets=true&limit=200`,
    ]);
    // 两页目录之间等了一次
    expect(spacings()).toBe(1);
    expect(run).toMatchObject({
      catalogEvents: 5,
      catalogPages: 2,
      catalogListing: false,
      catalogAt: NOW,
      pmEvents: 4,
      eventPairs: 3,
      quotedEvents: 3,
      quoteFailed: 0,
      legPairs: 5,
      requests: 3,
      timedOut: false,
      error: null,
      lastOkAt: NOW,
    });
    expect(run.bytes).toBeGreaterThan(0);

    const rows = pairsOf(db);
    expect(rows.map((r) => [r.pm_event, r.side, r.ticker, r.kind])).toEqual([
      ["fed-dec", 0, "KXFEDDECISION-26DEC-C25", "question"],
      ["nyc-mayor-2029", 0, "KXMAYORNYC-29-ZM", "question"],
      ["nyc-mayor-2029", 0, "KXMAYORNYC-29-AC", "question"],
      ["ufc-322", 0, "KXUFCFIGHT-25NOV15JDMIM-JDM", "outcome"],
      ["ufc-322", 1, "KXUFCFIGHT-25NOV15JDMIM-IM", "outcome"],
    ]);
    const zm = rows.find((r) => r.ticker === "KXMAYORNYC-29-ZM")!;
    expect([
      zm.condition_id,
      zm.kalshi_label,
      zm.yes_bid,
      zm.yes_ask,
      zm.volume_24h,
      zm.open_interest,
      zm.quoted_at,
      zm.single,
    ]).toEqual([cid(1), "Zohran Mamdani", 0.73, 0.75, 1200, 34000, NOW, 0]);

    const stored = readKalshiRun(db)!;
    expect(stored).toEqual(run);
    expect(kalshiNeedsWarn(run)).toBe(false);
    expect(kalshiLogLine(run)).toMatch(
      /^\[kalshi\] catalog 5 events \(\+2 pages\) · pairs 3\/4 events, quoted 3, 5 outcomes · 3 requests/,
    );
  });

  it("does not pair before one full listing; resumes from the cursor on the next pass", async () => {
    const db = openDb(":memory:");
    seed(db);
    const cat = createKalshiCatalog();
    let ms = NOW * 1000;
    const k = fakeKalshi();
    // 每次请求走 250 秒:第一页读完就超过 200 秒的目录预算
    const slow = async (url: string) => {
      ms += 250_000;
      return k.fetcher(url);
    };
    const first = await runKalshiPass(
      db,
      cat,
      deps(slow, { nowMs: () => ms }).d,
    );
    expect(first).toMatchObject({
      catalogEvents: 2,
      catalogPages: 1,
      catalogListing: true,
      catalogAt: null,
      eventPairs: 0,
      quotedEvents: 0,
      error: "目录还没翻完一遍,这一轮不配对",
    });
    // 头一两轮都是这句,不算要警告
    expect(kalshiNeedsWarn(first)).toBe(false);
    expect(pairsOf(db)).toEqual([]);

    const k2 = fakeKalshi();
    const second = await runKalshiPass(db, cat, deps(k2.fetcher).d);
    expect(k2.urls[0]).toBe(
      `${KALSHI_API}/events?status=open&limit=200&cursor=p1`,
    );
    expect(second).toMatchObject({
      catalogEvents: 5,
      catalogListing: false,
      catalogAt: NOW,
      eventPairs: 3,
    });
    expect(pairsOf(db)).toHaveLength(5);
  });

  it("re-lists after 6 hours, keeps events while the new listing is partial and drops the unseen ones once it ends", async () => {
    const db = openDb(":memory:");
    seed(db);
    const cat = createKalshiCatalog();
    await warm(db, cat);
    expect(cat.entries.has("KXHIGHNY-26NOV12")).toBe(true);

    // 6 小时之内:不重翻,只配对和读报价
    const k = fakeKalshi();
    const soon = await runKalshiPass(
      db,
      cat,
      deps(k.fetcher, { nowSec: NOW + 600 }).d,
    );
    expect(soon.catalogPages).toBe(0);
    expect(k.urls.every((u) => u.includes("tickers="))).toBe(true);

    // 6 小时以后重翻:这一遍 KXHIGHNY 不在了
    const later = NOW + KALSHI_CATALOG_REFRESH_SEC;
    const pages = [CATALOG[0], CATALOG[1].slice(0, 1)];
    const k2 = fakeKalshi({ pages });
    const again = await runKalshiPass(
      db,
      cat,
      deps(k2.fetcher, { nowSec: later }).d,
    );
    expect(again).toMatchObject({ catalogPages: 2, catalogAt: later });
    expect(cat.entries.has("KXHIGHNY-26NOV12")).toBe(false);
    expect(cat.entries.size).toBe(3);
  });

  it("after repeated listing errors starts the listing over", async () => {
    const db = openDb(":memory:");
    seed(db);
    const cat = createKalshiCatalog();
    const broken = fakeKalshi({
      listing: (cursor) =>
        cursor === "p1" ? json({ error: "busy" }, 503) : null,
    });
    for (let i = 0; i < KALSHI_LISTING_MAX_ERRORS; i++) {
      const r = await runKalshiPass(db, cat, deps(broken.fetcher).d);
      expect(r.error).toMatch(/^catalog: kalshi \/events 503/);
      // 第一轮读到了一页;后面两轮一页都没读到,要警告
      expect(kalshiNeedsWarn(r)).toBe(i > 0);
    }
    // 每一轮都从出错的那一页接着翻;连着三轮出错之后,下一轮从头翻
    expect(broken.urls.filter((u) => u.endsWith("cursor=p1"))).toHaveLength(3);
    expect(cat.listing).toBeNull();
    const k = fakeKalshi();
    const r = await runKalshiPass(db, cat, deps(k.fetcher).d);
    expect(k.urls[0]).toBe(`${KALSHI_API}/events?status=open&limit=200`);
    expect(r.catalogAt).toBe(NOW);
  });

  it("keeps the old rows when a batch fails or comes back empty, and drops an event the batch no longer returns", async () => {
    const db = openDb(":memory:");
    seed(db);
    const cat = createKalshiCatalog();
    await warm(db, cat);
    expect(pairsOf(db)).toHaveLength(5);

    const t1 = NOW + 600;
    seed(
      db,
      PM.map((p) => ({ ...p, seenAt: t1 - 60 })),
    );
    const down = fakeKalshi({ batch: () => json({ error: "busy" }, 502) });
    const r1 = await runKalshiPass(
      db,
      cat,
      deps(down.fetcher, { nowSec: t1 }).d,
    );
    expect([r1.quoteFailed, r1.quotedEvents, r1.lastOkAt]).toEqual([1, 0, NOW]);
    expect(kalshiNeedsWarn(r1)).toBe(true);
    expect(pairsOf(db).every((r) => r.quoted_at === NOW)).toBe(true);

    const none = fakeKalshi({ batch: () => json({ events: [], cursor: "" }) });
    const r2 = await runKalshiPass(
      db,
      cat,
      deps(none.fetcher, { nowSec: t1 }).d,
    );
    expect(r2.quoteFailed).toBe(1);
    expect(r2.error).toMatch(/none of 3 events came back/);
    expect(pairsOf(db)).toHaveLength(5);

    // 这一批没回 UFC 那个事件:当成关了,它的两行删掉
    const t3 = NOW + 1_200;
    seed(
      db,
      PM.map((p) => ({ ...p, seenAt: t3 - 60 })),
    );
    const partial = fakeKalshi({
      batch: (tickers) =>
        json({
          events: tickers
            .filter((t) => t !== "KXUFCFIGHT-25NOV15JDMIM")
            .map((t) => ({
              ...(CATALOG.flat().find((e) => e.event_ticker === t) as object),
              markets: NESTED[t],
            })),
          cursor: "",
        }),
    });
    const r3 = await runKalshiPass(
      db,
      cat,
      deps(partial.fetcher, { nowSec: t3 }).d,
    );
    expect([r3.quotedEvents, r3.legPairs, r3.lastOkAt]).toEqual([3, 3, t3]);
    expect(pairsOf(db).map((r) => r.pm_event)).toEqual([
      "fed-dec",
      "nyc-mayor-2029",
      "nyc-mayor-2029",
    ]);
  });

  it("reads the markets of an event the batch returned without them, and drops rows of an event that no longer pairs", async () => {
    const db = openDb(":memory:");
    seed(db);
    const cat = createKalshiCatalog();
    const k = fakeKalshi({
      nested: { ...NESTED, "KXFEDDECISION-26DEC": null },
    });
    const run = await runKalshiPass(db, cat, deps(k.fetcher).d);
    expect(k.urls).toContain(
      `${KALSHI_API}/markets?event_ticker=KXFEDDECISION-26DEC&limit=200`,
    );
    expect([run.requests, run.legPairs]).toEqual([4, 5]);

    // 快照里那个事件的标题变了,和 Kalshi 的哪个都不像:它的行删掉
    db.prepare(
      "UPDATE market_latest SET event_title = 'Will it rain in Porto?' WHERE event_slug = 'fed-dec'",
    ).run();
    const t1 = NOW + 600;
    db.prepare("UPDATE market_latest SET seen_at = ?").run(t1 - 60);
    const r = await runKalshiPass(
      db,
      cat,
      deps(fakeKalshi().fetcher, { nowSec: t1 }).d,
    );
    expect(r.eventPairs).toBe(2);
    expect(pairsOf(db).some((p) => p.pm_event === "fed-dec")).toBe(false);
  });

  it("drops rows not quoted for a day and reads nothing when the snapshot is empty", async () => {
    const db = openDb(":memory:");
    seed(db);
    const cat = createKalshiCatalog();
    await warm(db, cat);
    db.prepare("DELETE FROM market_latest").run();
    const later = NOW + CROSS_PAIR_KEEP_SEC + 60;
    const k = fakeKalshi();
    const r = await runKalshiPass(
      db,
      cat,
      deps(k.fetcher, { nowSec: later }).d,
    );
    // 快照是空的:没有事件可配,不问报价;一天前的行照样删
    expect([r.pmEvents, r.eventPairs, r.quotedEvents]).toEqual([0, 0, 0]);
    expect(k.urls.some((u) => u.includes("tickers="))).toBe(false);
    expect(pairsOf(db)).toEqual([]);
  });
});

describe("readKalshiRun", () => {
  it("is null before the first pass and for a broken record", () => {
    const db = openDb(":memory:");
    expect(readKalshiRun(db)).toBeNull();
    db.prepare("INSERT INTO config (key, value) VALUES (?, ?)").run(
      KALSHI_RUN_KEY,
      "{not json",
    );
    expect(readKalshiRun(db)).toBeNull();
  });
});

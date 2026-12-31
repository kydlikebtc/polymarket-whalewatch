import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  test,
  vi,
} from "vitest";
import { openDb, type DB } from "../db";
import { evaluateHealth } from "../health";
import { getEngineStart, getHeartbeats } from "../heartbeat";
import { fetchBook } from "../marketBook";
import { fetchMarketMeta } from "../gamma";
import { fetchMarketHolders } from "../marketHolders";
import { readNewMarkets } from "../newMarketsBoard";
import { getLargeTrades } from "../polymarket";
import { fetchHourlySeries } from "../priceHistoryV2";
import { isFirstDay } from "../firstDay";
import { readTopBet } from "../topBet";
import { demoDbPath, demoEnabled, DEMO_DB_NAME, DEMO_MARKER } from "./mode";
import { DemoOfflineError, offlineFetch } from "./offlineFetch";
import { buildDemoDb } from "./run";
import { demoSlot, seedDemo, tickDemo } from "./seed";
import type { DemoSource } from "./upstream";
import { demoMarkets, demoWorld } from "./world";

const NOW = 1_798_100_000;

describe("switching it on", () => {
  test("is off unless asked for", () => {
    expect(demoEnabled({})).toBe(false);
    expect(demoEnabled({ WHALEWATCH_DEMO: "0" })).toBe(false);
    expect(demoEnabled({ WHALEWATCH_DEMO: "" })).toBe(false);
    expect(demoEnabled({ WHALEWATCH_DEMO: "1" })).toBe(true);
    expect(demoEnabled({ WHALEWATCH_DEMO: "true" })).toBe(true);
  });

  test("never accepts a path that is not the demo's own file", () => {
    expect(demoDbPath({ DASH_DB: `/x/${DEMO_DB_NAME}` })).toBe(
      `/x/${DEMO_DB_NAME}`,
    );
    expect(() => demoDbPath({ DASH_DB: "/app/data/data.sqlite" })).toThrow(
      /npm run demo/,
    );
    expect(() => demoDbPath({})).toThrow(/npm run demo/);
  });

  test("the launcher points DASH_DB at that same file name", () => {
    const launcher = readFileSync(
      path.join(process.cwd(), "scripts/dev-server.mjs"),
      "utf8",
    );
    expect(launcher).toContain(`path.join(dir, "${DEMO_DB_NAME}")`);
  });
});

describe("the database file", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "ww-demo-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  test("a file without the demo marker is refused and left as it was", () => {
    const file = path.join(dir, "mine.sqlite");
    const mine = openDb(file);
    mine
      .prepare("INSERT INTO config (key, value) VALUES ('mine', 'kept')")
      .run();
    mine.close();
    expect(() => buildDemoDb(file, NOW)).toThrow(/not a demo database/);
    const again = openDb(file);
    expect(
      again.prepare("SELECT value FROM config WHERE key = 'mine'").get(),
    ).toEqual({ value: "kept" });
    again.close();
    const text = path.join(dir, "notes.txt");
    writeFileSync(text, "hello");
    expect(() => buildDemoDb(text, NOW)).toThrow(/not a demo database/);
    expect(readFileSync(text, "utf8")).toBe("hello");
  });

  test("an earlier demo is replaced", () => {
    const file = path.join(dir, DEMO_DB_NAME);
    const a = buildDemoDb(file, NOW);
    a.db.prepare("DELETE FROM alerts").run();
    a.db.close();
    const b = buildDemoDb(file, NOW + 60);
    const n = b.db.prepare("SELECT COUNT(*) AS n FROM alerts").get() as {
      n: number;
    };
    expect(n.n).toBeGreaterThan(1_000);
    expect(
      b.db.prepare("SELECT value FROM config WHERE key = ?").get(DEMO_MARKER),
    ).toEqual({ value: String(NOW + 60) });
    b.db.close();
  });
});

describe("the invented world", () => {
  let db: DB;
  let src: DemoSource;
  beforeAll(() => {
    db = openDb(":memory:");
    src = { db, world: seedDemo(db, NOW) };
  });
  afterAll(() => db.close());

  test("is the same every time and names nothing real", () => {
    const a = demoWorld(NOW);
    expect(demoWorld(NOW)).toEqual(a);
    const all = demoMarkets(a);
    for (const key of ["n", "slug", "conditionId"] as const)
      expect(new Set(all.map((m) => m[key])).size).toBe(all.length);
    for (const m of all) {
      expect(m.eventSlug).toMatch(/^demo-/);
      expect(m.conditionId).toMatch(/^0xde30[0-9a-f]{60}$/);
      expect(m.price).toBeGreaterThan(0);
      expect(m.price).toBeLessThan(1);
    }
    for (const x of a.wallets)
      expect(x.address).toMatch(/^0xde30[0-9a-f]{36}$/);
  });

  test("the prices of one question's answers sum to about 1", () => {
    const sums = new Map<string, number>();
    for (const m of src.world.markets)
      if (m.negRisk)
        sums.set(m.eventSlug, (sums.get(m.eventSlug) ?? 0) + m.price);
    expect(sums.size).toBeGreaterThan(4);
    for (const s of sums.values()) expect(Math.abs(s - 1)).toBeLessThan(0.05);
  });

  test("fills what the home page and the health check read", () => {
    expect(readTopBet(db, NOW).bet).not.toBeNull();
    expect(isFirstDay(db, NOW)).toBe(false);
    const health = evaluateHealth(getHeartbeats(db), NOW, getEngineStart(db));
    expect(health.staleLoops).toEqual([]);
    expect(health.ok).toBe(true);
  });

  test("fills the new-markets page with launches of the last day", () => {
    const board = readNewMarkets(db, NOW);
    expect(board.feed).toMatchObject({ connected: true, stale: false });
    expect(board.rows.length).toBeGreaterThan(8);
    expect(readNewMarkets(db, NOW, { hours: 6 }).rows.length).toBeGreaterThan(
      3,
    );
    // Most launches see no large trade; the page can show both kinds.
    expect(board.withBig).toBeGreaterThan(2);
    expect(board.withBig).toBeLessThan(board.total);
    expect(board.rows.some((x) => x.smartCount > 0)).toBe(true);
    expect(board.rows.some((x) => x.freshWallets > 0)).toBe(true);
    expect(board.rows.some((x) => x.pathSource === "snapshot")).toBe(true);
    for (const x of board.rows) {
      expect(x.slug).toMatch(/^demo-/);
      expect(x.category).not.toBeNull();
      expect(x.path?.filter((p) => p != null).length).toBeGreaterThan(10);
      expect(x.bigUsd).toBeLessThan(x.vol24!);
    }
  });

  test("nobody trades a launch before it opened", () => {
    const opened = new Map(
      src.world.launches.map((m) => [m.conditionId, m.openedSec]),
    );
    const early = src.world.fills.filter((f) => opened.has(f.m.conditionId));
    expect(early.length).toBeGreaterThan(5);
    for (const f of early) {
      expect(f.ts).toBeGreaterThan(opened.get(f.m.conditionId)!);
      expect(f.ts).toBeLessThan(NOW);
    }
  });

  test("past whale alerts win about as often as their price said", () => {
    const row = db
      .prepare(
        `SELECT COUNT(*) AS n, AVG(o.won) AS won,
                AVG(json_extract(a.payload, '$.price')) AS price
           FROM alerts a JOIN alert_outcomes o ON o.alert_id = a.id
          WHERE o.resolved = 1 AND a.type IN ('large', 'smart')`,
      )
      .get() as { n: number; won: number; price: number };
    expect(row.n).toBeGreaterThan(1_000);
    expect(Math.abs(row.won - row.price)).toBeLessThan(0.04);
  });

  test("no published strategy looks better than its prices", () => {
    const rows = db
      .prepare(
        `SELECT strategy_id AS id, COUNT(*) AS n, AVG(won) - AVG(entry_price) AS edge
           FROM strategy_signals WHERE settled = 1 GROUP BY strategy_id`,
      )
      .all() as { id: number; n: number; edge: number }[];
    expect(rows.length).toBe(6);
    for (const r of rows.filter((x) => x.n >= 30))
      expect(Math.abs(r.edge)).toBeLessThan(0.05);
  });

  test("a minute later the loops have beaten; five minutes later there is a new snapshot", () => {
    const own = openDb(":memory:");
    const w = seedDemo(own, NOW);
    tickDemo(own, w, NOW + 60);
    const at = (sql: string) => (own.prepare(sql).get() as { v: number }).v;
    expect(at("SELECT MIN(last_ts) AS v FROM heartbeats")).toBe(NOW + 60);
    tickDemo(own, w, NOW + 300);
    expect(at("SELECT MAX(ts) AS v FROM series_sweep")).toBe(
      demoSlot(NOW + 300),
    );
    expect(at("SELECT MIN(seen_at) AS v FROM market_latest")).toBe(
      demoSlot(NOW + 300) + 20,
    );
    const m = w.markets[0];
    expect(
      own
        .prepare("SELECT price AS v FROM market_latest WHERE condition_id = ?")
        .get(m.conditionId),
    ).toEqual({ v: m.price });
    own.close();
  });

  describe("the offline network", () => {
    const local = vi.fn(async () => new Response("local"));
    const go = () => offlineFetch(() => src, local as unknown as typeof fetch);
    afterEach(() => {
      vi.unstubAllGlobals();
      local.mockClear();
    });

    test("this machine is reachable, nothing else is", async () => {
      expect(await (await go()("http://localhost:3000/api/x")).text()).toBe(
        "local",
      );
      await go()("/api/x");
      expect(local).toHaveBeenCalledTimes(2);
      for (const url of [
        "https://api.telegram.org/bot1:x/sendMessage",
        "https://discord.com/api/v10/channels/1/messages",
        "https://api.stripe.com/v1/customers",
        "https://data-api.polymarket.com/v2/never-heard-of-it",
      ])
        await expect(go()(url)).rejects.toBeInstanceOf(DemoOfflineError);
      expect(local).toHaveBeenCalledTimes(2);
    });

    test("answers in the shapes the upstream clients parse", async () => {
      vi.stubGlobal("fetch", go());
      const m = src.world.markets[0];
      const meta = await fetchMarketMeta([m.conditionId]);
      expect(meta[m.conditionId]).toMatchObject({
        outcomes: m.outcomes,
        clobTokenIds: m.tokens,
        closed: false,
      });
      const large = await getLargeTrades(10_000);
      expect(large.length).toBeGreaterThan(20);
      expect(large.every((t) => t.size * t.price >= 9_999)).toBe(true);
      const groups = await fetchMarketHolders(m.conditionId);
      expect(groups.map((g) => g.tokenId).sort()).toEqual([...m.tokens].sort());
      expect(groups.every((g) => g.holders.length > 5)).toBe(true);
      const book = await fetchBook(m.tokens[0]);
      expect(book.bids[0].price).toBeLessThan(book.asks[0].price);
      const line = await fetchHourlySeries(m.tokens[1], NOW - 86_400);
      expect(line.length).toBeGreaterThan(20);
      expect(line.at(-1)!.p).toBeCloseTo(1 - m.price, 3);
    });

    test("an unknown book is a 404, not an invented one", async () => {
      const res = await go()("https://clob.polymarket.com/book?token_id=1");
      expect(res.status).toBe(404);
    });
  });
});

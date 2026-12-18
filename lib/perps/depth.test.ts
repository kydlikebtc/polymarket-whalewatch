import { describe, expect, it, vi } from "vitest";
import { openDb } from "../db";
import { PerpsHttpError, PerpsRateLimited } from "./client";
import {
  DepthBudget,
  DepthCache,
  fetchPerpsBookDepth,
  parseBookDepth,
  PERPS_DEPTH_CACHE_SEC,
  PERPS_DEPTH_HOURS,
  PERPS_DEPTH_PER_MIN,
  readPerpsDepth,
  type PerpsDepthPoint,
} from "./depth";

// 永续品种页「盘口深度（近 7 天）」的读层（Z8）：上游 book-depth 的解析、每个品种 30 分钟缓存、全站每分钟 6 次
// 预算、429 退避、同一品种同时几个人只读一次、还没开盘不读。

// 12-18 实读 BTC-USD（id 6）interval=1h 的形状：数字是十进制字符串，timestamp 是这一小时开始的毫秒，
// samples 满的是 120；这一小时没有两边都有挂单的快照时 mid、价差和各档都是 null。
const BANDS = (a: number) => ({
  "5": String(a),
  "10": String(a * 1.6),
  "20": String(a * 2.2),
  "50": String(a * 3.4),
  "100": String(a * 4.6),
});
const SAMPLE = {
  data: [
    {
      timestamp: 1797015600000,
      samples: 120,
      mid: "86950.5",
      spread_bps: "0.2301",
      bid_depth: BANDS(1_000_000),
      ask_depth: BANDS(1_100_000),
    },
    {
      timestamp: 1797019200000,
      samples: 118,
      mid: null,
      spread_bps: null,
      bid_depth: null,
      ask_depth: null,
    },
    {
      timestamp: 1797022800000,
      samples: 101,
      mid: "87010",
      spread_bps: "0.2210",
      bid_depth: BANDS(950_000),
      ask_depth: {
        "5": null,
        "10": null,
        "20": null,
        "50": null,
        "100": null,
      },
    },
  ],
  more: false,
};

describe("parseBookDepth", () => {
  it("reads the documented shape: decimal strings, null hours, partial hour", () => {
    const pts = parseBookDepth(SAMPLE);
    expect(pts).toHaveLength(3);
    expect(pts[0]).toEqual({
      t: 1797015600,
      samples: 120,
      mid: 86950.5,
      spreadBps: 0.2301,
      bid: { "5": 1e6, "10": 1.6e6, "20": 2.2e6, "50": 3.4e6, "100": 4.6e6 },
      ask: {
        "5": 1.1e6,
        "10": 1_100_000 * 1.6,
        "20": 1_100_000 * 2.2,
        "50": 1_100_000 * 3.4,
        "100": 1_100_000 * 4.6,
      },
    });
    // 一档都没有的一边是 null，不是一堆 0。
    expect(pts[1]).toMatchObject({ mid: null, spreadBps: null, bid: null });
    expect(pts[2].ask).toBeNull();
    expect(pts[2].samples).toBe(101);
  });

  it("takes a bare array, sorts by time, keeps one row per hour and skips rows without a time", () => {
    const pts = parseBookDepth([
      { ...SAMPLE.data[2] },
      { ...SAMPLE.data[0] },
      { ...SAMPLE.data[0], mid: "1" },
      { samples: 3 },
      null,
    ]);
    expect(pts.map((p) => p.t)).toEqual([1797015600, 1797022800]);
    expect(pts[0].mid).toBe(1);
  });

  it("refuses a body without data", () => {
    expect(() => parseBookDepth({ error: "x" })).toThrow(/data/);
  });
});

describe("fetchPerpsBookDepth", () => {
  it("asks for one hourly series from the start of the window", async () => {
    const urls: string[] = [];
    const pts = await fetchPerpsBookDepth(6, 1797015600000, {
      fetcher: async (url) => {
        urls.push(url);
        return new Response(JSON.stringify(SAMPLE), { status: 200 });
      },
    });
    expect(pts).toHaveLength(3);
    const u = new URL(urls[0]);
    expect(u.pathname).toBe("/v1/info/book-depth");
    expect(Object.fromEntries(u.searchParams)).toEqual({
      instrument_id: "6",
      interval: "1h",
      start_timestamp: "1797015600000",
    });
  });

  it("raises PerpsRateLimited on 429 with the retry-after", async () => {
    await expect(
      fetchPerpsBookDepth(6, 0, {
        fetcher: async () =>
          new Response("slow down", {
            status: 429,
            headers: { "retry-after": "90" },
          }),
      }),
    ).rejects.toMatchObject({ name: "PerpsRateLimited", retryAfterSec: 90 });
  });
});

describe("DepthBudget", () => {
  it("allows six reads a minute and starts again the next minute", () => {
    const b = new DepthBudget();
    const m = 1_797_000_000_000 - (1_797_000_000_000 % 60_000);
    for (let i = 0; i < PERPS_DEPTH_PER_MIN; i++)
      expect(b.take(m + i * 1000)).toBe(true);
    expect(b.take(m + 30_000)).toBe(false);
    expect(b.usedThisMinute(m + 30_000)).toBe(PERPS_DEPTH_PER_MIN);
    expect(b.retryAfterSec(m + 45_000)).toBe(15);
    expect(b.take(m + 60_000)).toBe(true);
    expect(b.usedThisMinute(m + 60_000)).toBe(1);
  });
});

describe("DepthCache", () => {
  it("forgets an entry after 30 minutes and keeps at most 200 instruments", () => {
    const c = new DepthCache();
    c.set(1, { at: 1000, points: [] });
    expect(c.get(1, 1000 + PERPS_DEPTH_CACHE_SEC - 1)).not.toBeNull();
    expect(c.get(1, 1000 + PERPS_DEPTH_CACHE_SEC)).toBeNull();
    for (let i = 0; i < 205; i++) c.set(100 + i, { at: 1000, points: [] });
    expect(c.get(100, 1001)).toBeNull();
    expect(c.get(104, 1001)).toBeNull();
    expect(c.get(105, 1001)).not.toBeNull();
    expect(c.get(304, 1001)).not.toBeNull();
  });
});

// 2026-12-18 12:30 UTC：这一小时从 12:00 开始。
const NOW = 1_797_597_000;
const HOUR = NOW - (NOW % 3600);
const FROM = HOUR - PERPS_DEPTH_HOURS * 3600;

function seeded() {
  const db = openDb(":memory:");
  const ins = db.prepare(
    `INSERT INTO perps_instruments (instrument_id, symbol, display_symbol, settled, opens_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  );
  ins.run(6, "BTC-USD", "BTC", 0, null, NOW);
  ins.run(7, "ETH-USD", null, 0, null, NOW);
  ins.run(8, "OLD-USD", "OLD", 1, null, NOW);
  ins.run(111, "H200-USD", "H200", 0, NOW + 3600, NOW);
  ins.run(112, "OPEN-USD", "OPEN", 0, NOW - 60, NOW);
  return db;
}

const point = (t: number, a = 1000): PerpsDepthPoint => ({
  t,
  samples: 120,
  mid: 100,
  spreadBps: 0.5,
  bid: { "5": a, "10": a, "20": a, "50": a, "100": a },
  ask: { "5": a, "10": a, "20": a, "50": a, "100": a },
});

function reader(points: PerpsDepthPoint[] = [point(FROM), point(HOUR)]) {
  return vi.fn(async (_id: number, _startMs: number) => points);
}

describe("readPerpsDepth", () => {
  it("knows no unknown or delisted instrument", async () => {
    const db = seeded();
    const read = reader();
    const deps = {
      read,
      nowSec: NOW,
      cache: new DepthCache(),
      take: () => true,
    };
    expect(await readPerpsDepth(db, "nope-usd", deps)).toBeNull();
    expect(await readPerpsDepth(db, "OLD-USD", deps)).toBeNull();
    expect(read).not.toHaveBeenCalled();
  });

  it("does not read an instrument that has not opened yet", async () => {
    const db = seeded();
    const read = reader();
    const take = vi.fn(() => true);
    const v = await readPerpsDepth(db, "h200-usd", {
      read,
      nowSec: NOW,
      cache: new DepthCache(),
      take,
    });
    expect(v).toMatchObject({ unavailable: "not_open", points: null });
    expect(read).not.toHaveBeenCalled();
    expect(take).not.toHaveBeenCalled();
    // 开盘时刻已经过了的照常读。
    const open = await readPerpsDepth(db, "open-usd", {
      read,
      nowSec: NOW,
      cache: new DepthCache(),
      take,
    });
    expect(open?.unavailable).toBeNull();
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("reads seven days from the hour boundary once, then serves the cache for 30 minutes", async () => {
    const db = seeded();
    const cache = new DepthCache();
    const read = reader([
      point(FROM - 3600),
      point(FROM),
      point(HOUR - 3600),
      point(HOUR),
    ]);
    const take = vi.fn(() => true);
    const first = await readPerpsDepth(db, "BTC-USD", {
      read,
      nowSec: NOW,
      cache,
      take,
    });
    expect(read).toHaveBeenCalledWith(6, FROM * 1000);
    expect(first).toMatchObject({
      instrumentId: 6,
      slug: "btc-usd",
      display: "BTC",
      from: FROM,
      to: HOUR + 3600,
      readAt: NOW,
      cached: false,
      unavailable: null,
    });
    // 窗口外（7 天前那个整点以前）的点不给。
    expect(first?.points?.map((p) => p.t)).toEqual([FROM, HOUR - 3600, HOUR]);

    const again = await readPerpsDepth(db, "btc-usd", {
      read,
      nowSec: NOW + PERPS_DEPTH_CACHE_SEC - 1,
      cache,
      take,
    });
    expect(again).toMatchObject({ cached: true, readAt: NOW });
    expect(read).toHaveBeenCalledTimes(1);
    expect(take).toHaveBeenCalledTimes(1);

    const later = await readPerpsDepth(db, "btc-usd", {
      read,
      nowSec: NOW + PERPS_DEPTH_CACHE_SEC,
      cache,
      take,
    });
    expect(later).toMatchObject({
      cached: false,
      readAt: NOW + PERPS_DEPTH_CACHE_SEC,
    });
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("reads once when several people open the same instrument at the same time", async () => {
    const db = seeded();
    const cache = new DepthCache();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const read = vi.fn(async () => {
      await gate;
      return [point(HOUR)];
    });
    const take = vi.fn(() => true);
    const deps = { read, nowSec: NOW, cache, take };
    const a = readPerpsDepth(db, "btc-usd", deps);
    const b = readPerpsDepth(db, "btc-usd", deps);
    release();
    const [va, vb] = await Promise.all([a, b]);
    expect(read).toHaveBeenCalledTimes(1);
    expect(take).toHaveBeenCalledTimes(1);
    expect(va?.points).toHaveLength(1);
    expect(vb).toMatchObject({ cached: true, unavailable: null });
    expect(cache.inflight.size).toBe(0);
  });

  it("says 稍后再试 when the site-wide budget is spent, but still serves cached instruments", async () => {
    const db = seeded();
    const cache = new DepthCache();
    const budget = new DepthBudget();
    const ms = NOW * 1000;
    const read = reader();
    const deps = {
      read,
      nowSec: NOW,
      cache,
      take: () => budget.take(ms),
      retryAfterSec: () => budget.retryAfterSec(ms),
    };
    expect((await readPerpsDepth(db, "btc-usd", deps))?.unavailable).toBeNull();
    for (let i = 1; i < PERPS_DEPTH_PER_MIN; i++) budget.take(ms);
    const eth = await readPerpsDepth(db, "eth-usd", deps);
    expect(eth).toMatchObject({
      unavailable: "budget",
      points: null,
      retryAfterSec: 60,
      display: "ETH-USD",
    });
    expect(read).toHaveBeenCalledTimes(1);
    const btc = await readPerpsDepth(db, "btc-usd", deps);
    expect(btc).toMatchObject({ unavailable: null, cached: true });
  });

  it("backs off for at least 60 seconds after a 429 and while the engine is backing off", async () => {
    const db = seeded();
    const cache = new DepthCache();
    const limited = vi.fn(async () => {
      throw new PerpsRateLimited("book-depth", 20);
    });
    const v = await readPerpsDepth(db, "btc-usd", {
      read: limited,
      nowSec: NOW,
      cache,
      take: () => true,
    });
    expect(v).toMatchObject({ unavailable: "backoff", retryAfterSec: 60 });
    const read = reader();
    const during = await readPerpsDepth(db, "eth-usd", {
      read,
      nowSec: NOW + 59,
      cache,
      take: () => true,
    });
    expect(during).toMatchObject({ unavailable: "backoff", retryAfterSec: 1 });
    expect(read).not.toHaveBeenCalled();
    const after = await readPerpsDepth(db, "eth-usd", {
      read,
      nowSec: NOW + 60,
      cache,
      take: () => true,
    });
    expect(after?.unavailable).toBeNull();

    // 引擎的退避（perps_run.nextAllowedAt）也算。
    const engine = await readPerpsDepth(db, "btc-usd", {
      read,
      nowSec: NOW + 60,
      cache: new DepthCache(),
      take: () => true,
      engineNextAllowedAt: NOW + 300,
    });
    expect(engine).toMatchObject({
      unavailable: "backoff",
      retryAfterSec: 240,
    });
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("does not cache a failed read", async () => {
    const db = seeded();
    const cache = new DepthCache();
    const broken = vi.fn(async () => {
      throw new PerpsHttpError("book-depth", 500, "boom");
    });
    const v = await readPerpsDepth(db, "btc-usd", {
      read: broken,
      nowSec: NOW,
      cache,
      take: () => true,
    });
    expect(v).toMatchObject({ unavailable: "upstream", points: null });
    expect(v?.error).toMatch(/500/);
    const read = reader();
    const again = await readPerpsDepth(db, "btc-usd", {
      read,
      nowSec: NOW + 1,
      cache,
      take: () => true,
    });
    expect(again).toMatchObject({ unavailable: null, cached: false });
    expect(read).toHaveBeenCalledTimes(1);
  });
});

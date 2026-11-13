import { describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import {
  buildEventTrend,
  EVENT_TREND_HOURS,
  EVENT_TREND_LINES,
  EVENT_TREND_UPSTREAM,
  readLocalHourly,
  sumByHour,
} from "./eventTrend";
import type { EventMarket, GammaEvent } from "./eventView";
import { ROLLED_HOUR_KEY } from "./seriesRollup";

const NOW = Date.UTC(2026, 10, 13, 10, 22, 0) / 1000;
const H = Date.UTC(2026, 10, 13, 10, 0, 0) / 1000;
const FROM = H + 3600 - EVENT_TREND_HOURS * 3600;
const cid = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;

function seriesMarket(db: DB, id: number, conditionId: string) {
  db.prepare(
    `INSERT INTO series_market (id, condition_id, outcome0, outcome1, first_seen, updated_at)
     VALUES (?, ?, 'Yes', 'No', ?, ?)`,
  ).run(id, conditionId, FROM - 86_400, NOW);
}

/** 价格按 0–1 给,存万分之一。 */
function hourBar(db: DB, id: number, ts: number, c: number, n = 12) {
  db.prepare(
    `INSERT INTO series_market_1h (market_id, ts, o, h, l, c, vol, liq, spread, oi, n)
     VALUES (?, ?, ?, ?, ?, ?, 0, 0, 0, NULL, ?)`,
  ).run(id, ts, c * 10_000, c * 10_000, c * 10_000, c * 10_000, n);
}

function five(db: DB, id: number, ts: number, p: number) {
  db.prepare(
    "INSERT INTO series_market_5m (ts, market_id, price, spread, liq, vol) VALUES (?, ?, ?, 100, 0, 0)",
  ).run(ts, id, p * 10_000);
}

function rolled(db: DB, hour: number) {
  db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run(
    ROLLED_HOUR_KEY,
    String(hour),
  );
}

function mkt(n: number, price: number, over: Partial<EventMarket> = {}) {
  return {
    conditionId: cid(n),
    question: `Q${n}`,
    label: `L${n}`,
    slug: null,
    active: true,
    closed: false,
    outcomes: ["Yes", "No"],
    prices: [price, 1 - price],
    bestBid: null,
    bestAsk: null,
    lastTradePrice: null,
    dayChange: 0.01,
    volume24hUsd: null,
    volumeUsd: null,
    liquidityUsd: null,
    endDate: null,
    token0: `tok${n}`,
    ...over,
  } satisfies EventMarket;
}

function event(markets: EventMarket[], negRisk = true): GammaEvent {
  return {
    id: "1",
    slug: "ev",
    title: "Ev",
    negRisk,
    active: true,
    closed: false,
    endDate: null,
    volume24hUsd: null,
    volumeUsd: null,
    liquidityUsd: null,
    openInterestUsd: null,
    category: null,
    subcategory: null,
    markets,
    placeholders: 0,
    overflow: 0,
  };
}

describe("readLocalHourly", () => {
  it("卷好的小时线取收盘(没快照的不要),没卷的小时取最后一次 5 分钟快照", () => {
    const db = openDb(":memory:");
    seriesMarket(db, 1, cid(1));
    hourBar(db, 1, H - 3 * 3600, 0.4);
    hourBar(db, 1, H - 2 * 3600, 0.41, 0);
    hourBar(db, 1, H - 9 * 86_400, 0.3); // 窗口外
    rolled(db, H - 2 * 3600);
    five(db, 1, H - 3600 + 300, 0.42);
    five(db, 1, H - 3600 + 3000, 0.43);
    five(db, 1, H + 600, 0.45);
    expect(readLocalHourly(db, cid(1), FROM, H + 3600, H - 2 * 3600)).toEqual([
      { t: H - 3 * 3600, p: 0.4 },
      { t: H - 3600, p: 0.43 },
      { t: H, p: 0.45 },
    ]);
    expect(readLocalHourly(db, cid(9), FROM, H + 3600, null)).toBeNull();
    db.close();
  });
});

describe("sumByHour", () => {
  it("每一小时加起来;有一个子市场这一小时没读数(沿用超过 3 小时)就断开", () => {
    const a = [
      { t: 0, p: 0.5 },
      { t: 3600, p: 0.6 },
    ];
    const b = [
      { t: 0, p: 0.3 },
      { t: 7200, p: 0.2 },
    ];
    expect(sumByHour([a, b], 0, 5 * 3600)).toEqual([
      { t: 0, p: 0.8 },
      { t: 3600, p: 0.9 },
      { t: 7200, p: 0.8 },
      { t: 10_800, p: 0.8 },
      { t: 14_400, p: 0.8 },
    ]);
    // a 的最后一读在 1 点,5 点时已经旧了 4 小时:断开。
    expect(sumByHour([a, b], 0, 6 * 3600).map((x) => x.t)).toEqual([
      0, 3600, 7200, 10_800, 14_400,
    ]);
    // b 晚开盘:之前的小时不给。
    expect(sumByHour([a, [{ t: 3600, p: 0.1 }]], 0, 7200)).toEqual([
      { t: 3600, p: 0.7 },
    ]);
    expect(sumByHour([], 0, 7200)).toEqual([]);
  });
});

describe("buildEventTrend", () => {
  it("本地有的读本地,没有的按现价从高到低读上游;线最多 10 条,加总要全部有读数", async () => {
    const db = openDb(":memory:");
    rolled(db, H - 3600);
    seriesMarket(db, 1, cid(1));
    seriesMarket(db, 2, cid(2));
    for (let t = FROM; t < H; t += 3600) {
      hourBar(db, 1, t, 0.6);
      hourBar(db, 2, t, 0.3);
    }
    const asked: string[] = [];
    const markets = [
      mkt(1, 0.6),
      mkt(2, 0.3),
      mkt(3, 0.08),
      mkt(4, 0.02, { token0: null }),
      mkt(5, 0.5, { closed: true }),
    ];
    const tr = await buildEventTrend(db, event(markets), {
      nowSec: NOW,
      fetchSeries: async (token) => {
        asked.push(token);
        return [
          { t: FROM - 3600, p: 0.5 }, // 窗口外
          { t: FROM, p: 0.08 },
          { t: H, p: 0.09 },
        ];
      },
    });
    expect(tr.from).toBe(FROM);
    expect(tr.to).toBe(H + 3600);
    expect(asked).toEqual(["tok3"]);
    expect(tr.lines.map((l) => [l.label, l.source, l.points.length])).toEqual([
      ["L1", "local", EVENT_TREND_HOURS - 1],
      ["L2", "local", EVENT_TREND_HOURS - 1],
      ["L3", "upstream", 2],
      ["L4", "none", 0],
    ]);
    expect(tr.folded).toBe(0);
    // L4 没读数,现价 2% > 1%:加总不画。
    expect(tr.sum).toMatchObject({
      legs: 4,
      covered: 3,
      uncoveredPrice: 0.02,
      dropped: true,
      points: [],
    });
    expect(tr.upstream).toEqual({ asked: 1, failed: 0 });
    db.close();
  });

  it("没读数的只差一点点就照画加总;上游答不上来记一次失败;不是负风险不加总", async () => {
    const db = openDb(":memory:");
    rolled(db, H - 3600);
    seriesMarket(db, 1, cid(1));
    seriesMarket(db, 2, cid(2));
    for (let t = H - 5 * 3600; t < H; t += 3600) {
      hourBar(db, 1, t, 0.7);
      hourBar(db, 2, t, 0.28);
    }
    const markets = [mkt(1, 0.7), mkt(2, 0.28), mkt(3, 0.005)];
    const tr = await buildEventTrend(db, event(markets), {
      nowSec: NOW,
      fetchSeries: async () => {
        throw new Error("429");
      },
    });
    expect(tr.upstream).toEqual({ asked: 1, failed: 1 });
    expect(tr.sum?.dropped).toBe(false);
    expect(tr.sum?.covered).toBe(2);
    expect(tr.sum?.points.at(0)).toEqual({ t: H - 5 * 3600, p: 0.98 });
    // 现在这一小时沿用上一小时的读数。
    expect(tr.sum?.points.at(-1)).toEqual({ t: H, p: 0.98 });
    const plain = await buildEventTrend(db, event(markets, false), {
      nowSec: NOW,
      fetchSeries: async () => [],
    });
    expect(plain.sum).toBeNull();
    db.close();
  });

  it("子市场多:画前 10 条、其余只计数;上游最多问 8 个", async () => {
    const db = openDb(":memory:");
    const markets = Array.from({ length: 14 }, (_, i) =>
      mkt(i + 1, 0.5 - i * 0.03),
    );
    let calls = 0;
    const tr = await buildEventTrend(db, event(markets), {
      nowSec: NOW,
      fetchSeries: async () => {
        calls++;
        return [];
      },
    });
    expect(tr.lines).toHaveLength(EVENT_TREND_LINES);
    expect(tr.folded).toBe(14 - EVENT_TREND_LINES);
    expect(calls).toBe(EVENT_TREND_UPSTREAM);
    db.close();
  });
});

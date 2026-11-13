import { describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import { readMarketKline } from "./marketKline";
import {
  barPartial,
  flowAtTier,
  flowLower,
  KLINE_BARS,
  parseKlineInterval,
} from "./marketKlineRules";
import { ROLLED_HOUR_KEY } from "./seriesRollup";

// 2026-11-13 10:22 UTC:最新一轮快照是 10:20 那一格,卷线卷到了 09:00 那一小时。
const NOW = Date.UTC(2026, 10, 13, 10, 22, 0) / 1000;
const H = Date.UTC(2026, 10, 13, 10, 0, 0) / 1000;
const DAY = Date.UTC(2026, 10, 13) / 1000;
const SWEEP = H + 20 * 60;
const CID = `0x${"ab".repeat(32)}`;
const MID = 7;

function market(db: DB, firstSeen: number, seenAt: number | null = NOW - 60) {
  db.prepare(
    `INSERT INTO series_market (id, condition_id, outcome0, outcome1, first_seen, updated_at)
     VALUES (?, ?, 'Yes', 'No', ?, ?)`,
  ).run(MID, CID, firstSeen, firstSeen);
  if (seenAt != null)
    db.prepare(
      `INSERT INTO market_latest (condition_id, market_id, rank, seen_at, neg_risk)
       VALUES (?, ?, 3, ?, 0)`,
    ).run(CID, MID, seenAt);
}

function sweep(db: DB, ts: number) {
  db.prepare(
    `INSERT INTO series_sweep (ts, started_at, ms, pages, listed, stored, complete)
     VALUES (?, ?, 1000, 2, 1000, 1000, 1)`,
  ).run(ts, ts);
}

/** 价格是万分之一的整数。 */
function five(db: DB, ts: number, price: number | null, vol: number | null) {
  db.prepare(
    "INSERT INTO series_market_5m (ts, market_id, price, spread, liq, vol) VALUES (?, ?, ?, 100, 5000, ?)",
  ).run(ts, MID, price, vol);
}

function bar(
  db: DB,
  table: "series_market_1h" | "series_market_1d",
  ts: number,
  b: { o: number; h: number; l: number; c: number; vol: number; n: number },
  oi: number | null = null,
) {
  db.prepare(
    `INSERT INTO ${table} (market_id, ts, o, h, l, c, vol, liq, spread, oi, n)
     VALUES (?, ?, ?, ?, ?, ?, ?, 5000, 100, ?, ?)`,
  ).run(MID, ts, b.o, b.h, b.l, b.c, b.vol, oi, b.n);
}

function rolled(db: DB, hour: number) {
  db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run(
    ROLLED_HOUR_KEY,
    String(hour),
  );
}

function flowHour(db: DB, ts: number, through = ts + 3600) {
  db.prepare(
    `INSERT INTO series_flow_hour (ts, through, fills, usd, updated_at)
     VALUES (?, ?, 1, 1, ?)`,
  ).run(ts, through, through + 600);
}

function flow(
  db: DB,
  ts: number,
  bucket: number,
  buy0: number,
  sell0: number,
  buy1: number,
  sell1: number,
  n = 1,
) {
  db.prepare(
    `INSERT INTO series_flow_1h (ts, market_id, bucket, buy0, sell0, buy1, sell1, n)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(ts, MID, bucket, buy0, sell0, buy1, sell1, n);
}

describe("readMarketKline", () => {
  it("没进过行情快照的市场:none,什么都不给", () => {
    const db = openDb(":memory:");
    const k = readMarketKline(
      db,
      CID.toUpperCase().replace("0X", "0x"),
      "1h",
      NOW,
    );
    expect(k).toMatchObject({
      conditionId: CID,
      status: "none",
      bars: [],
      oi: [],
      asOf: null,
    });
    db.close();
  });

  it("5 分钟线:一根一个读数,开是上一根的收;前一根没拍到,开收一样、成交不知道", () => {
    const db = openDb(":memory:");
    market(db, H - 3600);
    sweep(db, SWEEP);
    five(db, H, 5000, 1_000_000);
    five(db, H + 300, 5200, 1_004_000);
    // 10:10 没拍到。
    five(db, H + 900, 5100, 1_010_000);
    five(db, H + 1200, 5100, 1_009_000); // 累计成交往回走了:记 0
    const k = readMarketKline(db, CID, "5m", NOW);
    expect(k.status).toBe("ok");
    expect(k.asOf).toBe(SWEEP);
    expect(k.to).toBe(SWEEP + 300);
    // 市场一小时前才进字典:从那一刻起,不是 12 小时前。
    expect(k.from).toBe(H - 3600);
    expect(k.bars).toHaveLength(17);
    expect(k.running).toBe(false);
    const at = (ts: number) => k.bars.find((b) => b.ts === ts);
    expect(at(H)).toMatchObject({ o: 0.5, c: 0.5, vol: null, n: 1 });
    expect(at(H + 300)).toMatchObject({
      o: 0.5,
      h: 0.52,
      l: 0.5,
      c: 0.52,
      vol: 4_000,
    });
    expect(at(H + 600)).toMatchObject({ o: null, c: null, vol: null, n: 0 });
    expect(at(H + 900)).toMatchObject({ o: 0.51, c: 0.51, vol: null });
    expect(at(H + 1200)).toMatchObject({ o: 0.51, c: 0.51, vol: 0 });
    expect(k.flowSince).toBeNull();
    expect(k.bars.every((b) => b.flow == null)).toBe(true);
    db.close();
  });

  it("小时线:卷好的读表,卷线之后的小时从 5 分钟快照现卷;最后一根还没走完", () => {
    const db = openDb(":memory:");
    market(db, H - 30 * 86_400);
    sweep(db, SWEEP);
    rolled(db, H - 2 * 3600);
    bar(db, "series_market_1h", H - 3 * 3600, {
      o: 4000,
      h: 4200,
      l: 3900,
      c: 4100,
      vol: 900_000,
      n: 12,
    });
    bar(
      db,
      "series_market_1h",
      H - 2 * 3600,
      { o: 4100, h: 4600, l: 4100, c: 4500, vol: 950_000, n: 5 },
      2_000_000,
    );
    // 09:00 这一小时还没卷:只有 OI 循环插的那一行(n = 0)和 5 分钟快照。
    db.prepare(
      `INSERT INTO series_market_1h (market_id, ts, oi, n) VALUES (?, ?, ?, 0)`,
    ).run(MID, H - 3600, 2_100_000);
    five(db, H - 3600, 4500, 960_000);
    five(db, H - 3600 + 300, 4800, 970_000);
    five(db, H - 600, 4700, 980_000);
    // 10:00 这一小时。
    five(db, H, 4700, 981_000);
    five(db, H + 1200, 4900, 990_000);
    const k = readMarketKline(db, CID, "1h", NOW);
    expect(k.to).toBe(H + 3600);
    expect(k.from).toBe(H + 3600 - KLINE_BARS["1h"] * 3600);
    expect(k.bars).toHaveLength(KLINE_BARS["1h"]);
    expect(k.running).toBe(true);
    const at = (ts: number) => k.bars.find((b) => b.ts === ts);
    expect(at(H - 3 * 3600)).toMatchObject({ o: 0.4, c: 0.41, vol: null });
    expect(at(H - 2 * 3600)).toMatchObject({
      o: 0.41,
      h: 0.46,
      c: 0.45,
      vol: 50_000,
      n: 5,
    });
    expect(at(H - 3600)).toMatchObject({
      o: 0.45,
      h: 0.48,
      l: 0.45,
      c: 0.47,
      vol: 30_000,
      n: 3,
    });
    expect(at(H)).toMatchObject({ o: 0.47, c: 0.49, vol: 10_000, n: 2 });
    expect(at(H - 4 * 3600)).toMatchObject({ n: 0, c: null });
    // 未平仓量:点在那一小时中间。
    expect(k.oi).toEqual([
      { t: H - 2 * 3600 + 1800, v: 2_000_000 },
      { t: H - 3600 + 1800, v: 2_100_000 },
    ]);
    expect(barPartial(at(H - 2 * 3600)!, "1h", false)).toBe(true);
    expect(barPartial(at(H - 3 * 3600)!, "1h", false)).toBe(false);
    db.close();
  });

  it("日线:当天那一根并上还没卷的小时;未平仓量一天取最后一个", () => {
    const db = openDb(":memory:");
    market(db, DAY - 5 * 86_400 + 7200);
    sweep(db, SWEEP);
    rolled(db, H - 2 * 3600);
    bar(db, "series_market_1d", DAY - 86_400, {
      o: 3000,
      h: 4000,
      l: 2900,
      c: 3900,
      vol: 800_000,
      n: 288,
    });
    bar(db, "series_market_1d", DAY, {
      o: 3900,
      h: 4200,
      l: 3800,
      c: 4100,
      vol: 900_000,
      n: 96,
    });
    five(db, H - 3600, 4300, 910_000);
    five(db, H + 1200, 3700, 950_000);
    db.prepare(
      `INSERT INTO series_market_1h (market_id, ts, oi, n) VALUES (?, ?, ?, 0)`,
    ).run(MID, DAY - 3600, 1_500_000);
    db.prepare(
      `INSERT INTO series_market_1h (market_id, ts, oi, n) VALUES (?, ?, ?, 0)`,
    ).run(MID, DAY - 7200, 1_400_000);
    db.prepare(
      `INSERT INTO series_market_1h (market_id, ts, oi, n) VALUES (?, ?, ?, 0)`,
    ).run(MID, H, 1_600_000);
    const k = readMarketKline(db, CID, "1d", NOW);
    // 进字典那天起。
    expect(k.from).toBe(DAY - 5 * 86_400);
    expect(k.to).toBe(DAY + 86_400);
    expect(k.bars).toHaveLength(6);
    const today = k.bars[5];
    expect(today).toMatchObject({
      ts: DAY,
      o: 0.39,
      h: 0.43,
      l: 0.37,
      c: 0.37,
      vol: 150_000,
      n: 98,
    });
    expect(k.bars[4]).toMatchObject({ c: 0.39, vol: null });
    expect(k.oi).toEqual([
      { t: DAY - 3600 + 1800, v: 1_500_000 },
      // 现在这一小时的读数落在 asOf(10:20),不在 10:30。
      { t: SWEEP, v: 1_600_000 },
    ]);
    db.close();
  });

  it("大单流向:三档分开记,读全了几个小时、本该有几个都写明;没读到的小时不算 0", () => {
    const db = openDb(":memory:");
    market(db, H - 5 * 3600 + 600);
    sweep(db, SWEEP);
    rolled(db, H - 3600);
    // 本站从 6 小时前开始记;市场 5 小时前那一小时里才进字典。
    flowHour(db, H - 6 * 3600);
    flowHour(db, H - 5 * 3600);
    flowHour(db, H - 4 * 3600);
    // 3 小时前那一小时没读到。
    flowHour(db, H - 2 * 3600);
    flowHour(db, H - 3600);
    flowHour(db, H, NOW - 120);
    flow(db, H - 5 * 3600, 1, 5_000, 0, 0, 0);
    flow(db, H - 4 * 3600, 2, 20_000, 0, 0, 5_000, 2);
    flow(db, H - 4 * 3600, 3, 0, 60_000, 0, 0);
    flow(db, H - 4 * 3600, 4, 99_000, 0, 0, 0); // 聪明钱层:不加进三档
    flow(db, H, 1, 0, 0, 3_000, 0);
    const k = readMarketKline(db, CID, "1h", NOW);
    const at = (ts: number) => k.bars.find((b) => b.ts === ts)!;
    expect(k.flowSince).toBe(H - 6 * 3600);
    expect(at(H - 5 * 3600).flow).toMatchObject({ whole: 1, read: 1, span: 1 });
    expect(at(H - 5 * 3600).flow!.tiers[0]).toEqual({
      in: 5_000,
      out: 0,
      n: 1,
    });
    const f4 = at(H - 4 * 3600).flow!;
    expect(f4.tiers).toEqual([
      { in: 0, out: 0, n: 0 },
      { in: 25_000, out: 0, n: 2 },
      { in: 0, out: 60_000, n: 1 },
    ]);
    expect(flowAtTier(f4, 0)).toEqual({
      in: 25_000,
      out: 60_000,
      net: -35_000,
      n: 3,
    });
    expect(flowAtTier(f4, 2).net).toBe(-60_000);
    expect(at(H - 3 * 3600).flow).toBeNull();
    // 有这一小时的行、这个市场没有成交:0,不是没读到。
    expect(flowAtTier(at(H - 2 * 3600).flow!, 0).net).toBe(0);
    // 现在这一小时:还在读,是下限。
    const now = at(H).flow!;
    expect(now).toMatchObject({ whole: 0, read: 1, span: 1 });
    expect(flowLower(now)).toBe(true);
    expect(flowAtTier(now, 0).net).toBe(-3_000);
    // 进字典之前那一小时连根都不给。
    expect(k.bars[0].ts).toBe(H - 5 * 3600);
    db.close();
  });

  it("日线的大单流向:一天里没读到的小时让这一天成下限", () => {
    const db = openDb(":memory:");
    market(db, DAY - 86_400);
    sweep(db, SWEEP);
    rolled(db, H - 3600);
    for (let h = DAY - 86_400; h < DAY; h += 3600) {
      if (h !== DAY - 5 * 3600) flowHour(db, h);
    }
    flow(db, DAY - 10 * 3600, 3, 70_000, 0, 0, 0);
    const k = readMarketKline(db, CID, "1d", NOW);
    const y = k.bars.find((b) => b.ts === DAY - 86_400)!.flow!;
    expect(y).toMatchObject({ whole: 23, read: 23, span: 24 });
    expect(flowLower(y)).toBe(true);
    expect(flowAtTier(y, 2).net).toBe(70_000);
    db.close();
  });

  it("不在快照里了:K 线停在最后一次见到它的那一轮,不算还在走", () => {
    const db = openDb(":memory:");
    const seen = H - 5 * 3600 + 400;
    market(db, H - 2 * 86_400, seen);
    sweep(db, SWEEP);
    rolled(db, H - 3600);
    const k = readMarketKline(db, CID, "1h", NOW);
    expect(k.live).toBe(false);
    expect(k.asOf).toBe(H - 5 * 3600 + 300);
    expect(k.to).toBe(H - 4 * 3600);
    expect(k.running).toBe(false);
    db.close();
  });

  it("market_latest 里已经清掉了:停在最后一根有快照的小时线", () => {
    const db = openDb(":memory:");
    market(db, H - 3 * 86_400, null);
    bar(db, "series_market_1h", H - 50 * 3600, {
      o: 9000,
      h: 9900,
      l: 9000,
      c: 9900,
      vol: 5_000_000,
      n: 12,
    });
    const k = readMarketKline(db, CID, "1h", NOW);
    expect(k.live).toBe(false);
    expect(k.asOf).toBe(H - 49 * 3600 - 300);
    expect(k.to).toBe(H - 49 * 3600);
    expect(k.bars.at(-1)).toMatchObject({ c: 0.99, n: 12 });
    db.close();
  });
});

describe("readMarketKline 的告警和叠层", () => {
  function alert(db: DB, type: string, createdAt: number, payload: object) {
    db.prepare(
      "INSERT INTO alerts (type, dedup_key, payload, created_at) VALUES (?, ?, ?, ?)",
    ).run(type, `${type}:${createdAt}`, JSON.stringify(payload), createdAt);
  }

  it("按市场读本站告警:另一边换成 1 − p,组告警用最后一笔的时刻;窗口外和别的市场不要", () => {
    const db = openDb(":memory:");
    market(db, H - 3 * 86_400);
    sweep(db, SWEEP);
    rolled(db, H - 3600);
    alert(db, "large", H - 2 * 3600 + 120, {
      conditionId: CID,
      outcomeIndex: 1,
      outcome: "No",
      side: "BUY",
      price: 0.3,
      size: 100_000,
      timestamp: H - 2 * 3600,
    });
    alert(db, "consensus", H - 3600 + 300, {
      conditionId: CID,
      outcomeIndex: 0,
      outcome: "Yes",
      avgBuyPrice: 0.62,
      totalNetUsd: 80_000,
      lastTs: H - 3600 + 100,
    });
    // 窗口(近 7 天,但市场三天前才进字典)之前的、别的市场的。
    alert(db, "large", H - 5 * 86_400, {
      conditionId: CID,
      price: 0.5,
      size: 1,
      timestamp: H - 5 * 86_400,
    });
    alert(db, "large", H - 3600, {
      conditionId: `0x${"cd".repeat(32)}`,
      price: 0.5,
      size: 1,
      timestamp: H - 3600,
    });
    db.prepare(
      `INSERT INTO market_tilt_history (condition_id, ts, lead_outcome, minor_outcome, minor_net_usd, tilt_pct)
       VALUES (?, ?, 'No', 'Yes', 6000, 0.7)`,
    ).run(CID, H - 1800);
    const k = readMarketKline(db, CID, "1h", NOW);
    expect(
      k.marks.map((m) => [m.type, m.ts, m.price, m.mappedFromOtherSide]),
    ).toEqual([
      ["large", H - 2 * 3600, 0.7, true],
      ["consensus", H - 3600 + 100, 0.62, false],
    ]);
    expect(k.marks[0].usd).toBe(30_000);
    expect(k.marksCapped).toBe(false);
    // 分歧轨迹:领先的是 No,曲线那一边(Yes)的占比是 0.3。
    // 只带时刻和占比。
    expect(k.overlay?.tilt).toEqual([{ ts: H - 1800, share: 0.3 }]);
    db.close();
  });

  it("拆单累计过档换成标记(另一边按 1 − p,没取到价的不标),和告警按时刻排;UMA 只要四个阶段", () => {
    const db = openDb(":memory:");
    market(db, H - 3 * 86_400);
    sweep(db, SWEEP);
    rolled(db, H - 3600);
    const accum = db.prepare(
      `INSERT INTO accum_alerts (wallet, condition_id, outcome_index, outcome, tier_usd, exposure_usd,
         buy_usd, sell_usd, buy_count, max_buy_usd, avg_buy_price, price_at, first_ts, last_ts,
         window_sec, floor_usd, rule_version, created_at)
       VALUES ('0xw', ?, ?, ?, 25000, ?, 30000, 0, 9, 4000, 0.4, ?, 0, 0, 86400, 500, 1, ?)`,
    );
    accum.run(CID, 1, "No", 26_000, 0.4, H - 3 * 3600);
    accum.run(CID, 0, "Yes", 51_000, null, H - 2 * 3600);
    accum.run(`0x${"cd".repeat(32)}`, 0, "Yes", 51_000, 0.5, H - 2 * 3600);
    alert(db, "large", H - 3600 + 60, {
      conditionId: CID,
      outcomeIndex: 0,
      outcome: "Yes",
      side: "SELL",
      price: 0.55,
      size: 40_000,
      timestamp: H - 3600,
    });
    const change = db.prepare(
      `INSERT INTO settlement_changes (condition_id, at, from_phase, to_phase, verdict, contested, title)
       VALUES (?, ?, ?, ?, ?, 0, 't')`,
    );
    change.run(CID, H - 4 * 3600, null, "proposed", "1");
    change.run(CID, H - 3600, "proposed", "unknown", null);
    change.run(CID, H - 1800, "proposed", "challenged", null);
    change.run(CID, H - 10 * 86_400, null, "proposed", "0");
    const k = readMarketKline(db, CID, "1h", NOW);
    expect(
      k.marks.map((m) => [m.type, m.ts, m.price, m.mappedFromOtherSide]),
    ).toEqual([
      ["accum", H - 3 * 3600, 0.6, true],
      ["large", H - 3600, 0.55, false],
    ]);
    expect(k.marks[0]).toMatchObject({
      side: "BUY",
      usd: 26_000,
      outcome: "No",
    });
    expect(k.uma).toEqual([
      { ts: H - 4 * 3600, phase: "proposed", verdict: 1 },
      { ts: H - 1800, phase: "challenged", verdict: null },
    ]);
    db.close();
  });

  it("没进过行情快照的市场没有标记、UMA 和叠层", () => {
    const db = openDb(":memory:");
    const k = readMarketKline(db, CID, "1h", NOW);
    expect(k.status).toBe("none");
    expect(k.marks).toEqual([]);
    expect(k.uma).toEqual([]);
    expect(k.overlay).toBeNull();
    db.close();
  });
});

describe("marketKlineRules", () => {
  it("认得三种粒度", () => {
    expect(parseKlineInterval("5m")).toBe("5m");
    expect(parseKlineInterval("1d")).toBe("1d");
    expect(parseKlineInterval("4h")).toBeNull();
    expect(parseKlineInterval(null)).toBeNull();
  });

  it("还在走的一根总是画浅;一根一个快照都没有的不算浅(那是没读到)", () => {
    const b = { ts: 0, o: 1, h: 1, l: 1, c: 1, vol: 0, n: 12, flow: null };
    expect(barPartial(b, "1h", true)).toBe(true);
    expect(barPartial({ ...b, n: 6 }, "1h", false)).toBe(false);
    expect(barPartial({ ...b, n: 5 }, "1h", false)).toBe(true);
    expect(barPartial({ ...b, n: 0 }, "1h", false)).toBe(false);
  });
});

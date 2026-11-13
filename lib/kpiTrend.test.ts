import { describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import { readHomeKpiTrend, TREND_HOURS } from "./kpiTrend";
import { readOverviewSource } from "./overview";
import { DAY_SEC, HOUR_SEC } from "./seriesRollup";

// 2026-11-10 12:20:00 UTC:小时段横轴从 11-09 12:00 起,最后一段是 12:00–13:00。
const NOW = Date.UTC(2026, 10, 10, 12, 20, 0) / 1000;
const H12 = NOW - 20 * 60;
const FROM = H12 - 24 * HOUR_SEC;

const cid = (n: number): string => "0x" + n.toString(16).padStart(64, "0");
const wallet = (n: number): string => "0x" + n.toString(16).padStart(40, "0");

const empty = { smartAt: null, smartMinUsd: 1_000, rows: null };

function globalOi(db: DB, ts: number, oi: number | null): void {
  db.prepare(
    "INSERT INTO series_global (ts, oi, pusd, read_at) VALUES (?, ?, NULL, ?)",
  ).run(ts, oi, ts);
}

function cat(db: DB, ts: number, category: string, vol24: number | null): void {
  db.prepare(
    `INSERT INTO series_cat_1h (ts, category, subcategory, markets, events, vol24, liq, oi)
     VALUES (?, ?, '', 1, 1, ?, NULL, NULL)`,
  ).run(ts, category, vol24);
}

function flowHour(
  db: DB,
  ts: number,
  usd: number,
  through: number = ts + HOUR_SEC,
): void {
  db.prepare(
    "INSERT INTO series_flow_hour (ts, through, fills, usd, updated_at) VALUES (?, ?, 3, ?, ?)",
  ).run(ts, through, usd, through + 600);
}

function compared(db: DB, at: number): void {
  db.prepare(
    "INSERT OR REPLACE INTO smart_positions_wallets (wallet, fetched_at, complete, held_at) VALUES (?, ?, 1, ?)",
  ).run(wallet(1), at, at);
}

function move(db: DB, ts: number, n: number, kind: string, usd: number): void {
  db.prepare(
    `INSERT INTO smart_position_moves
       (ts, prev_ts, wallet, condition_id, outcome_index, kind, size_before, size_after,
        cost_before, cost_after, price, usd, outcome, title, confirmed_at)
     VALUES (?, ?, ?, ?, 0, ?, 100, 200, 50, 100, 0.5, ?, 'Yes', 't', NULL)`,
  ).run(ts, ts - HOUR_SEC, wallet(n), cid(n), kind, usd);
}

describe("readHomeKpiTrend", () => {
  it("新库:横轴照给,读数都是 null(没读到不是 0),没比过持仓、没有快照是 null", () => {
    const t = readHomeKpiTrend(openDb(":memory:"), NOW, empty);
    expect(t.from).toBe(FROM);
    // 一个读数都没有:一格也不留。
    expect(t.oi).toEqual([]);
    expect(t.vol24).toHaveLength(TREND_HOURS);
    expect(t.vol24.every((v) => v === null)).toBe(true);
    expect(t.whale.every((v) => v === null)).toBe(true);
    expect(t.smart).toBeNull();
    expect(t.ending).toBeNull();
  });

  it("全站未平仓量:落在 10 分钟格上的读数,缺的格是 null,现在以后的不要,最后一个读数后面不留格", () => {
    const db = openDb(":memory:");
    globalOi(db, FROM, 400e6);
    globalOi(db, FROM + 600, 401e6);
    globalOi(db, FROM - 600, 1); // 横轴以前
    globalOi(db, H12, 410e6);
    globalOi(db, H12 + 1800, 999); // 还没到
    globalOi(db, H12 + 600, null);
    const t = readHomeKpiTrend(db, NOW, empty);
    expect(t.oi[0]).toBe(400e6);
    expect(t.oi[1]).toBe(401e6);
    expect(t.oi[2]).toBeNull();
    expect(t.oi[24 * 6]).toBe(410e6);
    expect(t.oi).toHaveLength(24 * 6 + 1);
  });

  it("24h 成交合计:每个整点各品类加起来,没拍到的整点是 null", () => {
    const db = openDb(":memory:");
    cat(db, FROM, "Sports", 60e6);
    cat(db, FROM, "Politics", 40e6);
    cat(db, H12, "Sports", 70e6);
    cat(db, H12 - HOUR_SEC, "Crypto", null);
    const t = readHomeKpiTrend(db, NOW, empty);
    expect(t.vol24[0]).toBe(100e6);
    expect(t.vol24[1]).toBeNull();
    expect(t.vol24[23]).toBeNull();
    expect(t.vol24[24]).toBe(70e6);
  });

  it("大单:读全了的小时 whole,没读全的(包括这一小时)不是,没有行是 null", () => {
    const db = openDb(":memory:");
    flowHour(db, FROM, 5e6);
    flowHour(db, FROM + HOUR_SEC, 2e6, FROM + HOUR_SEC + 1200);
    flowHour(db, H12, 1e6, NOW);
    const t = readHomeKpiTrend(db, NOW, empty);
    expect(t.whale[0]).toEqual({ usd: 5e6, fills: 3, whole: true });
    expect(t.whale[1]).toMatchObject({ usd: 2e6, whole: false });
    expect(t.whale[2]).toBeNull();
    expect(t.whale[24]).toMatchObject({ usd: 1e6, whole: false });
  });

  it("聪明钱:按记下的那一刻落小时,加仓减仓相抵;门槛和起点和指标条一样", () => {
    const db = openDb(":memory:");
    const at = H12 + 600;
    move(db, H12 + 300, 1, "open", 50_000);
    move(db, H12 + 300, 2, "exit", 20_000);
    move(db, H12 + 300, 3, "add", 999); // 不够 $1,000
    move(db, H12 - 3 * HOUR_SEC, 4, "reduce", 8_000);
    move(db, at - DAY_SEC - 60, 5, "open", 1e6); // 24 小时以前
    const t = readHomeKpiTrend(db, NOW, { ...empty, smartAt: at });
    expect(t.smart).toMatchObject({
      from: FROM,
      since: at - DAY_SEC,
      through: at,
    });
    expect(t.smart!.hours[24]).toEqual({ net: 30_000, moves: 2 });
    expect(t.smart!.hours[21]).toEqual({ net: -8_000, moves: 1 });
    expect(t.smart!.hours[0]).toBeNull();
  });
});

describe("和指标条上的数对得上", () => {
  it("聪明钱每小时的净变动加起来就是指标条上的加减之差", () => {
    const db = openDb(":memory:");
    const at = H12 + 600;
    compared(db, at);
    move(db, H12 + 300, 1, "open", 50_000);
    move(db, H12 + 300, 2, "exit", 20_000);
    move(db, H12 - 5 * HOUR_SEC, 3, "add", 12_500);
    move(db, H12 - 5 * HOUR_SEC, 4, "reduce", 2_500);
    const src = readOverviewSource(db, NOW);
    const k = src.kpi.smart!;
    const sum = src.trend.smart!.hours.reduce((s, h) => s + (h?.net ?? 0), 0);
    expect(sum).toBe(k.buyUsd - k.sellUsd);
    expect(sum).toBe(40_000);
  });
});

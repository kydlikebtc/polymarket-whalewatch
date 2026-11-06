import { describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import {
  loadReplayOverlay,
  OVERLAY_RULES,
  tiltShare,
  utcDayOf,
  withLeadIn,
} from "./replayOverlay";

const CID = "0x" + "ab".repeat(32);
const OTHER = "0x" + "cd".repeat(32);
// 2026-11-06 12:00:00 UTC
const END = Date.UTC(2026, 10, 6, 12) / 1000;
const START = END - 7 * 86_400;

function seedTilt(
  db: DB,
  cid: string,
  ts: number,
  lead: string | null,
  minor: string | null,
  tiltPct: number | null,
  minorNetUsd: number | null = 6_000,
) {
  db.prepare(
    `INSERT INTO market_tilt_history (condition_id, ts, lead_outcome, minor_outcome, minor_net_usd, tilt_pct)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(cid, ts, lead, minor, minorNetUsd, tiltPct);
}

function seedDaily(
  db: DB,
  day: string,
  idx: number,
  wallets: number,
  value: number,
  cost: number,
  snapshotTs: number,
  cid = CID,
) {
  db.prepare(
    `INSERT INTO smart_positions_daily (day, condition_id, outcome_index, outcome, title, wallets, value_usd, cost_usd, size, snapshot_ts)
     VALUES (?, ?, ?, ?, 'T', ?, ?, ?, 100, ?)`,
  ).run(
    day,
    cid,
    idx,
    idx === 0 ? "Yes" : "No",
    wallets,
    value,
    cost,
    snapshotTs,
  );
}

function seedOi(
  db: DB,
  day: string,
  value: number,
  readAt: number,
  negRisk: number | null = 0,
  cid = CID,
) {
  db.prepare(
    "INSERT INTO market_oi (snap_day, condition_id, value, read_at, neg_risk) VALUES (?, ?, ?, ?, ?)",
  ).run(day, cid, value, readAt, negRisk);
}

const load = (
  db: DB,
  over: Partial<Parameters<typeof loadReplayOverlay>[2]> = {},
) =>
  loadReplayOverlay(db, CID, {
    startTs: START,
    endTs: END,
    curveOutcome: "Yes",
    otherOutcome: "No",
    binary: true,
    ...over,
  });

describe("tiltShare", () => {
  it("曲线那一边领先 = tilt_pct;落后 = 1 − tilt_pct", () => {
    expect(tiltShare({ lead: "Yes", minor: "No", tiltPct: 0.8 }, "Yes")).toBe(
      0.8,
    );
    expect(
      tiltShare({ lead: "No", minor: "Yes", tiltPct: 0.8 }, "Yes"),
    ).toBeCloseTo(0.2, 10);
  });

  it("名字比较不分大小写、去两头空白", () => {
    expect(tiltShare({ lead: " yes ", minor: "No", tiltPct: 0.6 }, "YES")).toBe(
      0.6,
    );
  });

  it("对不上、占比越界或曲线名为空 = null", () => {
    expect(
      tiltShare({ lead: "Over", minor: "Under", tiltPct: 0.6 }, "Yes"),
    ).toBeNull();
    expect(
      tiltShare({ lead: "Yes", minor: "No", tiltPct: 1.2 }, "Yes"),
    ).toBeNull();
    expect(
      tiltShare({ lead: "Yes", minor: "No", tiltPct: Number.NaN }, "Yes"),
    ).toBeNull();
    expect(
      tiltShare({ lead: "Yes", minor: "No", tiltPct: 0.6 }, " "),
    ).toBeNull();
  });
});

describe("withLeadIn", () => {
  const pts = [{ ts: 1 }, { ts: 5 }, { ts: 10 }, { ts: 20 }, { ts: 30 }];

  it("窗口里的点加上窗口前最近的一个", () => {
    expect(withLeadIn(pts, 8, 20).map((p) => p.ts)).toEqual([5, 10, 20]);
  });

  it("窗口前没有点就只给窗口里的", () => {
    expect(withLeadIn(pts, 0, 6).map((p) => p.ts)).toEqual([1, 5]);
  });

  it("窗口里没有点也给出窗口前那一个(阶梯线从左边界画到右边界)", () => {
    expect(withLeadIn(pts, 11, 19).map((p) => p.ts)).toEqual([10]);
  });

  it("窗口之后的点不要", () => {
    expect(withLeadIn(pts, 25, 26).map((p) => p.ts)).toEqual([20]);
  });
});

describe("utcDayOf", () => {
  it("按 UTC 切日", () => {
    expect(utcDayOf(END)).toBe("2026-11-06");
    expect(utcDayOf(Date.UTC(2026, 10, 6) / 1000 - 1)).toBe("2026-11-05");
  });
});

describe("loadReplayOverlay · 分歧轨迹", () => {
  it("折成曲线那一边的占比,旧的在前;窗口前一个断线间隔内的也读进来", () => {
    const db = openDb(":memory:");
    seedTilt(db, CID, START - OVERLAY_RULES.tiltGapSec - 1, "Yes", "No", 0.9);
    seedTilt(db, CID, START - 60, "Yes", "No", 0.7);
    seedTilt(db, CID, START + 240, "No", "Yes", 0.75, 8_000);
    seedTilt(db, CID, END + 300, "Yes", "No", 0.6);
    seedTilt(db, OTHER, START + 240, "Yes", "No", 0.99);
    const o = load(db);
    expect(o.tiltUnsupported).toBeNull();
    expect(o.tilt.map((p) => p.ts)).toEqual([START - 60, START + 240]);
    expect(o.tilt[0]).toMatchObject({ share: 0.7, lead: "Yes" });
    expect(o.tilt[1].share).toBeCloseTo(0.25, 10);
    expect(o.tilt[1]).toMatchObject({ lead: "No", minorNetUsd: 8_000 });
    expect(o.tiltSkipped).toBe(0);
  });

  it("残缺行和结果名对不上的行跳过并计数", () => {
    const db = openDb(":memory:");
    seedTilt(db, CID, START + 100, "Yes", "No", null);
    seedTilt(db, CID, START + 400, null, "No", 0.6);
    seedTilt(db, CID, START + 700, "Over", "Under", 0.6);
    seedTilt(db, CID, START + 1000, "Yes", "No", 0.6, null);
    seedTilt(db, CID, START + 1300, "Yes", "No", 0.65);
    const o = load(db);
    expect(o.tilt.map((p) => p.ts)).toEqual([START + 1300]);
    expect(o.tiltSkipped).toBe(4);
  });

  it("库里是大写的 condition_id 也能对上", () => {
    const db = openDb(":memory:");
    const upper = "0x" + "AB".repeat(32);
    seedTilt(db, upper, START + 100, "Yes", "No", 0.8);
    const o = loadReplayOverlay(db, upper, {
      startTs: START,
      endTs: END,
      curveOutcome: "Yes",
      binary: true,
    });
    expect(o.tilt).toHaveLength(1);
  });

  it("非二元市场、或不知道曲线那一边的结果名:不画,说明原因", () => {
    const db = openDb(":memory:");
    seedTilt(db, CID, START + 100, "Yes", "No", 0.8);
    expect(load(db, { binary: false })).toMatchObject({
      tilt: [],
      tiltUnsupported: "non_binary",
    });
    expect(load(db, { curveOutcome: null })).toMatchObject({
      tilt: [],
      tiltUnsupported: "no_outcome",
    });
    expect(load(db, { curveOutcome: "  " })).toMatchObject({
      tilt: [],
      tiltUnsupported: "no_outcome",
    });
  });
});

describe("loadReplayOverlay · 聪明钱持仓", () => {
  it("按天合成一个点(两边各一份),外加窗口开始前那一天", () => {
    const db = openDb(":memory:");
    // 窗口开始前两天:不读
    seedDaily(db, utcDayOf(START - 2 * 86_400), 0, 3, 1, 1, START - 2 * 86_400);
    // 窗口开始前那一天(最后一张快照在 START 之前)
    const d0 = utcDayOf(START - 86_400);
    seedDaily(db, d0, 0, 2, 10_000, 8_000, START - 3_600);
    // 窗口里的一天,两边都有,快照时刻取较晚的那个
    const d1 = utcDayOf(START + 86_400);
    seedDaily(db, d1, 0, 4, 40_000, 30_000, START + 86_400 + 100);
    seedDaily(db, d1, 1, 2, 9_000, 12_000, START + 86_400 + 200);
    // 别的市场:不读
    seedDaily(db, d1, 0, 9, 99_000, 99_000, START + 86_400, OTHER);
    const o = load(db);
    expect(o.holdings.map((p) => p.day)).toEqual([d0, d1]);
    expect(o.holdings[0]).toMatchObject({
      curve: { valueUsd: 10_000, costUsd: 8_000, wallets: 2 },
      other: null,
    });
    expect(o.holdings[1]).toMatchObject({
      ts: START + 86_400 + 200,
      curve: { valueUsd: 40_000, wallets: 4 },
      other: { valueUsd: 9_000, costUsd: 12_000, wallets: 2 },
    });
  });

  it("窗口开始那天的快照有的在开始之前:最近的那张当引子,其余照常", () => {
    const db = openDb(":memory:");
    const dStart = utcDayOf(START);
    const dPrev = utcDayOf(START - 86_400);
    seedDaily(db, dPrev, 0, 2, 5_000, 5_000, START - 86_400);
    // 开始那天最后一张快照在 START 之后
    seedDaily(db, dStart, 0, 3, 7_000, 6_000, START + 60);
    const o = load(db);
    expect(o.holdings.map((p) => p.day)).toEqual([dPrev, dStart]);
  });
});

describe("loadReplayOverlay · 未平仓量", () => {
  it("窗口里的读数加窗口前最近一个;非法值丢掉;负风险标记取最新一条", () => {
    const db = openDb(":memory:");
    seedOi(db, utcDayOf(START - 3 * 86_400), 1, START - 3 * 86_400);
    seedOi(db, utcDayOf(START - 86_400), 100_000, START - 86_400 + 600, null);
    seedOi(db, utcDayOf(START), 120_000, START + 600, 0);
    seedOi(db, utcDayOf(START + 86_400), -5, START + 86_400 + 600, 1);
    seedOi(db, utcDayOf(START + 2 * 86_400), 150_000, START + 2 * 86_400, 1);
    seedOi(db, utcDayOf(START), 1_000_000, START + 600, 0, OTHER);
    const o = load(db);
    expect(o.oi.map((p) => p.valueUsd)).toEqual([100_000, 120_000, 150_000]);
    expect(o.oiNegRisk).toBe(true);
  });

  it("全是 null 的负风险标记 = 不知道", () => {
    const db = openDb(":memory:");
    seedOi(db, utcDayOf(START), 120_000, START + 600, null);
    expect(load(db).oiNegRisk).toBeNull();
  });
});

describe("loadReplayOverlay · 空库", () => {
  it("三条都空,结果名照抄", () => {
    const o = load(openDb(":memory:"));
    expect(o).toMatchObject({
      curveOutcome: "Yes",
      otherOutcome: "No",
      tilt: [],
      tiltUnsupported: null,
      tiltSkipped: 0,
      holdings: [],
      oi: [],
      oiNegRisk: null,
    });
    expect(o.rules).toBe(OVERLAY_RULES);
  });
});

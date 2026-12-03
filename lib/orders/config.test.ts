import { describe, expect, it } from "vitest";
import { openDb } from "../db";
import {
  DEFAULT_ORDER_ENGINE,
  getOrderEngineConfig,
  inRanges,
  markPushAlertIds,
  normalizeOrderEngineConfig,
  ORDER_ENGINE_KEY,
  ORDER_PUSH_ALERT_IDS_KEY,
  ORDER_PUSH_PERIODS_KEY,
  orderFetchFloor,
  orderPushLive,
  pushSince,
  readPushAlertIds,
  readPushPeriods,
  setOrderEngineConfig,
} from "./config";
import { DEFAULT_TIERS_USD } from "./tiers";

// 合单引擎的配置（拆单聚合 S10）：坏的、缺的、越界的值一律按默认值读，引擎不会因为这一行坏了
// 而停；保存时真有改动才记 config_history。

describe("normalizeOrderEngineConfig", () => {
  it("没有配置、坏输入：全部按规格的默认值", () => {
    for (const raw of [null, undefined, 42, "x", [], [1, 2]]) {
      expect(normalizeOrderEngineConfig(raw)).toEqual(DEFAULT_ORDER_ENGINE);
    }
    expect(DEFAULT_ORDER_ENGINE).toMatchObject({
      enabled: true,
      push: "off",
      gapSec: 120,
      maxSpanSec: 600,
      floorUsd: 2000,
      trackHours: 24,
      followMinGapSec: 60,
      editMinGapSec: 10,
      smallOnlyPush: false,
      quoteAfterSec: 60,
      staleRetention: 0.5,
      rereadOnFire: false,
      rereadSet: false,
    });
    expect(DEFAULT_ORDER_ENGINE.tiers).toEqual(DEFAULT_TIERS_USD);
  });

  it("点名补读的开关：明确设过（rereadSet）才按存下的值，否则跟着代码里的默认值", () => {
    const d = DEFAULT_ORDER_ENGINE.rereadOnFire;
    // 旧的一行（P13 之前整份存下的）带着当时的默认值，没有 rereadSet：按现在的默认值读。
    for (const v of [true, false]) {
      expect(normalizeOrderEngineConfig({ rereadOnFire: v }).rereadOnFire).toBe(
        d,
      );
      expect(
        normalizeOrderEngineConfig({ rereadOnFire: v, rereadSet: true }),
      ).toMatchObject({ rereadOnFire: v, rereadSet: true });
    }
    expect(
      normalizeOrderEngineConfig({ rereadOnFire: "yes", rereadSet: true }),
    ).toMatchObject({ rereadOnFire: d, rereadSet: true });
    expect(
      normalizeOrderEngineConfig({ rereadOnFire: !d, rereadSet: 1 }),
    ).toMatchObject({ rereadOnFire: d, rereadSet: false });
    // 存进去再读出来：设过的一直按设的值。
    const db = openDb(":memory:");
    setOrderEngineConfig(db, {
      ...DEFAULT_ORDER_ENGINE,
      rereadOnFire: !d,
      rereadSet: true,
    });
    expect(getOrderEngineConfig(db)).toMatchObject({
      rereadOnFire: !d,
      rereadSet: true,
    });
    db.close();
  });

  it("每个字段单独判：认得的留下，认不出或越界的取默认值，其余字段不受牵连", () => {
    const c = normalizeOrderEngineConfig({
      enabled: false,
      push: "on",
      gapSec: 90,
      maxSpanSec: 99_999, // 越界
      floorUsd: "5000", // 类型不对
      trackHours: 0, // 越界
      followMinGapSec: 30.4,
      smallOnlyPush: "yes", // 类型不对
      staleRetention: 0.3,
    });
    expect(c).toMatchObject({
      enabled: false,
      push: "on",
      gapSec: 90,
      maxSpanSec: 600,
      floorUsd: 2000,
      trackHours: 24,
      followMinGapSec: 30,
      smallOnlyPush: false,
      staleRetention: 0.3,
    });
    expect(normalizeOrderEngineConfig({ push: "live" }).push).toBe("off");
    expect(
      normalizeOrderEngineConfig({ staleRetention: 1.5 }).staleRetention,
    ).toBe(0.5);
  });

  it("两端都算在范围里", () => {
    const lo = normalizeOrderEngineConfig({
      gapSec: 10,
      maxSpanSec: 60,
      floorUsd: 500,
    });
    expect([lo.gapSec, lo.maxSpanSec, lo.floorUsd]).toEqual([10, 60, 500]);
    const hi = normalizeOrderEngineConfig({
      gapSec: 600,
      maxSpanSec: 3600,
      floorUsd: 100_000,
    });
    expect([hi.gapSec, hi.maxSpanSec, hi.floorUsd]).toEqual([
      600, 3600, 100_000,
    ]);
    expect(normalizeOrderEngineConfig({ gapSec: 9 }).gapSec).toBe(120);
    expect(normalizeOrderEngineConfig({ floorUsd: 100_001 }).floorUsd).toBe(
      2000,
    );
  });

  it("最长时长短于间隔时按间隔算", () => {
    const c = normalizeOrderEngineConfig({ gapSec: 300, maxSpanSec: 120 });
    expect(c.gapSec).toBe(300);
    expect(c.maxSpanSec).toBe(300);
  });

  it("档位：1 到 12 个从小到大的正数，否则整组用默认档位", () => {
    expect(
      normalizeOrderEngineConfig({ tiers: [10_000, 20_000] }).tiers,
    ).toEqual([10_000, 20_000]);
    for (const bad of [
      [],
      [0, 10],
      [10, 10],
      [20, 10],
      ["1"],
      Array(13)
        .fill(1)
        .map((_, i) => i + 1),
    ]) {
      expect(normalizeOrderEngineConfig({ tiers: bad }).tiers).toEqual(
        DEFAULT_TIERS_USD,
      );
    }
  });
});

describe("getOrderEngineConfig / setOrderEngineConfig", () => {
  it("没有这一行、或者 JSON 坏了：按默认值读", () => {
    const db = openDb(":memory:");
    expect(getOrderEngineConfig(db)).toEqual(DEFAULT_ORDER_ENGINE);
    db.prepare("INSERT INTO config (key, value) VALUES (?, ?)").run(
      ORDER_ENGINE_KEY,
      "{oops",
    );
    expect(getOrderEngineConfig(db)).toEqual(DEFAULT_ORDER_ENGINE);
    db.close();
  });

  it("存进去的是整理过的完整配置；真有改动才记一行 config_history", () => {
    const db = openDb(":memory:");
    const saved = setOrderEngineConfig(
      db,
      { ...DEFAULT_ORDER_ENGINE, gapSec: 90, maxSpanSec: 80 },
      1_000,
    );
    expect(saved.gapSec).toBe(90);
    expect(saved.maxSpanSec).toBe(90);
    expect(getOrderEngineConfig(db)).toEqual(saved);
    setOrderEngineConfig(db, saved, 2_000);
    setOrderEngineConfig(db, { ...saved, enabled: false }, 3_000);
    const hist = db
      .prepare(
        "SELECT value, changed_at FROM config_history WHERE key = ? ORDER BY id",
      )
      .all(ORDER_ENGINE_KEY) as { value: string; changed_at: number }[];
    expect(hist.map((h) => h.changed_at)).toEqual([1_000, 3_000]);
    expect(JSON.parse(hist[1].value).enabled).toBe(false);
    db.close();
  });
});

describe("orderFetchFloor", () => {
  it("引擎开着取现有下限和 floorUsd 里较小的一个，关着时就是现有下限", () => {
    expect(orderFetchFloor(10_000, { enabled: true, floorUsd: 2_000 })).toBe(
      2_000,
    );
    expect(orderFetchFloor(1_500, { enabled: true, floorUsd: 2_000 })).toBe(
      1_500,
    );
    expect(orderFetchFloor(10_000, { enabled: false, floorUsd: 2_000 })).toBe(
      10_000,
    );
  });
});

describe("合单推送的时段（S11）", () => {
  const on = { ...DEFAULT_ORDER_ENGINE, push: "on" as const };
  const off = { ...DEFAULT_ORDER_ENGINE, push: "off" as const };

  it("推送开着 = 引擎开着并且 push 是 on", () => {
    expect(orderPushLive(on)).toBe(true);
    expect(orderPushLive(off)).toBe(false);
    expect(orderPushLive({ ...on, enabled: false })).toBe(false);
  });

  it("从关到开记一段的起点，从开到关收尾；关掉引擎也算推送关上", () => {
    const db = openDb(":memory:");
    expect(readPushPeriods(db)).toEqual([]);
    setOrderEngineConfig(db, off, 1_000);
    expect(readPushPeriods(db)).toEqual([]);
    setOrderEngineConfig(db, on, 2_000);
    expect(readPushPeriods(db)).toEqual([[2_000, null]]);
    expect(pushSince(readPushPeriods(db))).toBe(2_000);
    // 改别的配置项不动时段。
    setOrderEngineConfig(db, { ...on, gapSec: 90 }, 2_500);
    expect(readPushPeriods(db)).toEqual([[2_000, null]]);
    setOrderEngineConfig(db, { ...on, gapSec: 90, enabled: false }, 3_000);
    expect(readPushPeriods(db)).toEqual([[2_000, 3_000]]);
    expect(pushSince(readPushPeriods(db))).toBeNull();
    setOrderEngineConfig(db, on, 4_000);
    setOrderEngineConfig(db, off, 5_000);
    const periods = readPushPeriods(db);
    expect(periods).toEqual([
      [2_000, 3_000],
      [4_000, 5_000],
    ]);
    expect(inRanges(periods, 1_999)).toBe(false);
    expect(inRanges(periods, 2_000)).toBe(true);
    expect(inRanges(periods, 2_999)).toBe(true);
    expect(inRanges(periods, 3_000)).toBe(false);
    expect(inRanges(periods, 4_500)).toBe(true);
    expect(inRanges([[6_000, null]], 9_999_999)).toBe(true);
  });

  it("收尾超过 8 天的时段在下一次翻动时清掉；坏的一行当没有", () => {
    const db = openDb(":memory:");
    setOrderEngineConfig(db, on, 1_000);
    setOrderEngineConfig(db, off, 2_000);
    const later = 2_000 + 8 * 86_400 + 1;
    setOrderEngineConfig(db, on, later);
    expect(readPushPeriods(db)).toEqual([[later, null]]);
    db.prepare("UPDATE config SET value = ? WHERE key = ?").run(
      "not json",
      ORDER_PUSH_PERIODS_KEY,
    );
    expect(readPushPeriods(db)).toEqual([]);
    db.prepare("UPDATE config SET value = ? WHERE key = ?").run(
      JSON.stringify([[1, 2], "x", [3], ["a", null], [5, null]]),
      ORDER_PUSH_PERIODS_KEY,
    );
    expect(readPushPeriods(db)).toEqual([
      [1, 2],
      [5, null],
    ]);
  });
});

// 合单推送开着的那些轮里逐笔规则记下的提醒行：Discord 按这个分逐笔事件和合单事件，和 Telegram
// 那一轮推没推是同一个判断。
describe("合单推送那些轮的提醒编号", () => {
  const NOW = 1_800_000_000;
  const alert = (db: ReturnType<typeof openDb>, createdAt = NOW) =>
    Number(
      db
        .prepare(
          "INSERT INTO alerts (type, dedup_key, payload, created_at) VALUES ('large', ?, '{}', ?)",
        )
        .run(`k${Math.random()}`, createdAt).lastInsertRowid,
    );

  it("只在翻动时写：开一段从下一个要分配的编号起，收尾在下一个编号上", () => {
    const db = openDb(":memory:");
    markPushAlertIds(db, false, NOW);
    expect(
      db
        .prepare("SELECT value FROM config WHERE key = ?")
        .get(ORDER_PUSH_ALERT_IDS_KEY),
    ).toBeUndefined();
    alert(db);
    const deleted = alert(db);
    // 最后一行删了也不回退：编号是 AUTOINCREMENT 分配的。
    db.prepare("DELETE FROM alerts WHERE id = ?").run(deleted);
    markPushAlertIds(db, true, NOW);
    expect(readPushAlertIds(db)).toEqual([[deleted + 1, null]]);
    const a = alert(db);
    const b = alert(db);
    expect(a).toBe(deleted + 1);
    markPushAlertIds(db, true, NOW + 4);
    expect(readPushAlertIds(db)).toEqual([[deleted + 1, null]]);
    markPushAlertIds(db, false, NOW + 8);
    const c = alert(db);
    const ranges = readPushAlertIds(db);
    expect(ranges).toEqual([[deleted + 1, b + 1]]);
    expect([deleted - 1, a, b, c].map((id) => inRanges(ranges, id))).toEqual([
      false,
      true,
      true,
      false,
    ]);
    markPushAlertIds(db, false, NOW + 12);
    markPushAlertIds(db, true, NOW + 16);
    expect(readPushAlertIds(db)).toEqual([
      [deleted + 1, b + 1],
      [c + 1, null],
    ]);
  });

  it("翻动时清掉 Discord 再也读不到的范围（编号都比 8 天内最早的提醒小）；坏的一行当没有", () => {
    const db = openDb(":memory:");
    markPushAlertIds(db, true, NOW);
    alert(db, NOW);
    markPushAlertIds(db, false, NOW);
    expect(readPushAlertIds(db)).toEqual([[1, 2]]);
    const later = NOW + 8 * 86_400 + 1;
    const recent = alert(db, later);
    markPushAlertIds(db, true, later);
    expect(readPushAlertIds(db)).toEqual([[recent + 1, null]]);
    db.prepare("UPDATE config SET value = ? WHERE key = ?").run(
      "not json",
      ORDER_PUSH_ALERT_IDS_KEY,
    );
    expect(readPushAlertIds(db)).toEqual([]);
  });
});

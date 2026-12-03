import { describe, expect, it } from "vitest";
import { openDb } from "../db";
import {
  DEFAULT_ORDER_ENGINE,
  getOrderEngineConfig,
  normalizeOrderEngineConfig,
  ORDER_ENGINE_KEY,
  orderFetchFloor,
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
    });
    expect(DEFAULT_ORDER_ENGINE.tiers).toEqual(DEFAULT_TIERS_USD);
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

import { describe, expect, it } from "vitest";
import type { FlowCatDaily } from "../../lib/flowCatDaily";
import { flowCatModel } from "./flowCatView";

const D = 86_400;
const T0 = Date.UTC(2026, 10, 10) / 1000;

describe("flowCatModel", () => {
  it("一天一格:没读全的小时那天是下限,一个都没读全的那天是缺口;合计不加缺口", () => {
    const c: FlowCatDaily = {
      minUsd: 2000,
      keys: ["Sports", null],
      t0: T0,
      net: [
        [100, null, -40, 5],
        [-10, null, 20, 0],
      ],
      gross: [500, 200],
      hours: [24, 0, 24, 9],
      end: T0 + 3 * D + 9 * 3600,
    };
    const m = flowCatModel(c);
    expect(m.slots).toHaveLength(4);
    expect(m.slots[0]).toEqual({
      t0: T0,
      t1: T0 + D,
      partial: false,
      missing: false,
    });
    expect(m.slots[1].missing).toBe(true);
    expect(m.slots[3].partial).toBe(true);
    expect(m.lastIdx).toBe(3);
    expect(m.sums).toEqual([65, 10]);
  });

  it("一天都没读到:lastIdx 是 −1", () => {
    const m = flowCatModel({
      minUsd: 2000,
      keys: [null],
      t0: T0,
      net: [[null]],
      gross: [0],
      hours: [0],
      end: T0 + 3600,
    });
    expect(m.lastIdx).toBe(-1);
  });
});

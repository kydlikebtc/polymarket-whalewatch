import { describe, expect, it } from "vitest";
import type { OiCatStack } from "../../lib/oiCatStack";
import { catStackModel, layerColor, slotTotal } from "./catStackView";

const H = 3600;
const DAY = 86_400;

function stack(n: number): OiCatStack {
  return {
    keys: ["Sports", null],
    hourly: {
      t0: 1_000 * H,
      step: H,
      values: [
        Array.from({ length: n }, (_, i) => (i === n - 1 ? null : i)),
        Array.from({ length: n }, () => null),
      ],
    },
    daily: {
      t0: 10 * DAY,
      step: DAY,
      values: [
        [1, null, 3],
        [0, null, 1],
      ],
    },
    since: 1_000 * H,
    latest: null,
  };
}

describe("catStackModel", () => {
  it("按小时的区间取最后 24 / 168 / 720 格;不够就全给", () => {
    const m = catStackModel(stack(200), "1d")!;
    expect(m.unit).toBe("hour");
    expect(m.slots).toHaveLength(24);
    expect(m.slots[0]).toEqual({
      t0: (1_000 + 176) * H,
      t1: (1_000 + 177) * H,
    });
    expect(m.values[0][0]).toBe(176);
    // 最后一格没读数:最后有读数的是倒数第二格。
    expect(m.lastIdx).toBe(22);
    expect(catStackModel(stack(200), "30d")!.slots).toHaveLength(200);
  });

  it("全部:一天一格(UTC)", () => {
    const m = catStackModel(stack(5), "all")!;
    expect(m.unit).toBe("utcDay");
    expect(m.slots.map((s) => s.t0)).toEqual([10 * DAY, 11 * DAY, 12 * DAY]);
    expect(m.lastIdx).toBe(2);
    expect(slotTotal(m.values, 0)).toBe(1);
    expect(slotTotal(m.values, 1)).toBeNull();
    expect(slotTotal(m.values, 2)).toBe(4);
  });

  it("没有读数:null", () => {
    expect(
      catStackModel(
        { keys: [], hourly: null, daily: null, since: null, latest: null },
        "7d",
      ),
    ).toBeNull();
  });

  it("颜色:前几个品类按层用系列色,「其他」灰", () => {
    expect(layerColor("Sports", 0)).toBe("var(--ww-series-1)");
    expect(layerColor("Crypto", 3)).toBe("var(--ww-series-4)");
    expect(layerColor(null, 4)).toBe("var(--ww-series-other)");
  });
});

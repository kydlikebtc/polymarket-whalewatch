import { describe, expect, it } from "vitest";
import type { CalibrationBand } from "../../lib/calibration";
import {
  calibrationPoints,
  calibrationVerdict,
  isSignificant,
} from "./calibrationView";

function band(
  lo: number,
  over: Partial<CalibrationBand> = {},
): CalibrationBand {
  const implied = lo + 0.05;
  return {
    band: `${Math.round(lo * 100)}–${Math.round(lo * 100 + 10)}¢`,
    lo,
    hi: lo + 0.1,
    n: 40,
    markets: 20,
    wins: Math.round(40 * implied),
    observed: implied,
    implied,
    gap: 0,
    ciLo: implied - 0.1,
    ciHi: implied + 0.1,
    ...over,
  };
}

describe("calibrationPoints", () => {
  it("只画有观察的带,按赔率从低到高", () => {
    const pts = calibrationPoints([band(0.5), band(0.1, { n: 0 }), band(0.2)]);
    expect(pts.map((p) => p.band.lo)).toEqual([0.2, 0.5]);
  });

  it("显著和表里同一个判据:隐含均值落在区间之外", () => {
    const hot = band(0.8, {
      implied: 0.84,
      observed: 0.92,
      gap: 0.08,
      ciLo: 0.86,
      ciHi: 0.96,
    });
    const cold = band(0.1, {
      implied: 0.15,
      observed: 0.08,
      gap: -0.07,
      ciLo: 0.04,
      ciHi: 0.13,
    });
    const edge = band(0.4, { implied: 0.45, ciLo: 0.45, ciHi: 0.6 });
    expect(isSignificant(hot)).toBe(true);
    expect(isSignificant(cold)).toBe(true);
    // 正好落在区间端点上不算
    expect(isSignificant(edge)).toBe(false);
    expect(calibrationVerdict(hot)).toBe("under");
    expect(calibrationVerdict(cold)).toBe("over");
    expect(calibrationVerdict(edge)).toBe("within");
    const pts = calibrationPoints([hot, cold, edge]);
    expect(pts.map((p) => p.significant)).toEqual([true, false, true]);
    // 对角线上方的名字写左边,下方的写右边
    expect(pts.map((p) => p.labelSide)).toEqual(["r", "l", "l"]);
  });
});

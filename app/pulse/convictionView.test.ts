import { describe, expect, it } from "vitest";
import {
  axisFor,
  convictionBand,
  convictionDelta,
  dayAxis,
  dayStart,
  seriesPoints,
} from "./convictionView";

describe("convictionBand", () => {
  it("五档,边界归上一档", () => {
    expect(
      [0, 19, 20, 39, 40, 59, 60, 79, 80, 100].map(convictionBand),
    ).toEqual([
      "很确信",
      "很确信",
      "偏确信",
      "偏确信",
      "居中",
      "居中",
      "偏激辩",
      "偏激辩",
      "很激辩",
      "很激辩",
    ]);
  });
});

describe("convictionDelta", () => {
  const series = [
    { day: "2026-11-05", score: 30 },
    { day: "2026-11-11", score: 50 },
    { day: "2026-11-12", score: 44 },
  ];
  it("比日历上那一天,不是序列里往前数", () => {
    expect(convictionDelta(series, "2026-11-12", 1)).toBe(-6);
    expect(convictionDelta(series, "2026-11-12", 7)).toBe(14);
  });
  it("那一天没有分、或者最新那天不在序列里:null", () => {
    expect(convictionDelta(series, "2026-11-12", 3)).toBeNull();
    expect(convictionDelta(series, "2026-11-13", 1)).toBeNull();
  });
});

describe("dayAxis / seriesPoints / axisFor", () => {
  it("连续的 UTC 日;缺席的那天是缺口,点画在正午", () => {
    const axis = dayAxis("2026-11-10", "2026-11-12");
    expect(axis.days).toEqual(["2026-11-10", "2026-11-11", "2026-11-12"]);
    expect(axis.from).toBe(dayStart("2026-11-10"));
    expect(axis.to).toBe(dayStart("2026-11-13"));
    const pts = seriesPoints(axis, [
      { day: "2026-11-10", score: 40 },
      { day: "2026-11-12", score: 60 },
    ]);
    expect(pts).toEqual([
      { t: dayStart("2026-11-10") + 43_200, v: 40 },
      null,
      { t: dayStart("2026-11-12") + 43_200, v: 60 },
    ]);
  });
  it("几条序列取最早的那天到 latestDay;都空是 null", () => {
    const a = axisFor(
      [[{ day: "2026-11-11", score: 1 }], [{ day: "2026-11-09", score: 2 }]],
      "2026-11-12",
    );
    expect(a?.days[0]).toBe("2026-11-09");
    expect(a?.days.at(-1)).toBe("2026-11-12");
    expect(axisFor([[], []], "2026-11-12")).toBeNull();
  });
});

import { describe, expect, it } from "vitest";
import {
  changeTone,
  indexChangeText,
  indexChartModel,
  indexCitation,
  parseIndexChartRange,
  scopeName,
} from "./indexView";

describe("指数页的文字", () => {
  it("和前一天比：占比写百分点，金额写带号的简写，计数写带号的整数；前一天没有给 null", () => {
    expect(indexChangeText("share", 0.612, 0.6)).toBe("+1.2 pp");
    expect(indexChangeText("share", 0.6, 0.612)).toBe("−1.2 pp");
    expect(indexChangeText("share", 0.6, 0.6)).toBe("±0.0 pp");
    expect(indexChangeText("usd", -1_250_000, 400_000)).toBe("−$1.7M");
    expect(indexChangeText("usd", 5_000, 4_999.6)).toBe("±$0");
    expect(indexChangeText("count", 7, 3)).toBe("+4");
    expect(indexChangeText("count", 3, null)).toBeNull();
    expect(indexChangeText("count", null, 3)).toBeNull();
    expect(changeTone(2, 1)).toBe("up");
    expect(changeTone(1, 2)).toBe("down");
    expect(changeTone(1, null)).toBe("muted");
  });

  it("范围名、区间参数、引用格式", () => {
    expect(scopeName("site", "全站")).toBe("全站");
    expect(scopeName("cat:Sports", "全站")).toBe("Sports");
    expect(parseIndexChartRange("90d")).toBe("90d");
    expect(parseIndexChartRange("1d")).toBeNull();
    expect(
      indexCitation(
        { nameEn: "Whale net inflow", slug: "whale-net-inflow", version: 1 },
        "https://whalewatch.wired.fund",
        "2026-12-17",
      ),
    ).toBe(
      "WhaleWatch, “Whale net inflow” (whale-net-inflow, v1), whalewatch.wired.fund/indices/whale-net-inflow, retrieved 2026-12-17. CC BY 4.0.",
    );
  });
});

describe("走势图的几何", () => {
  const pts = [
    { day: "2026-12-10", value: null },
    { day: "2026-12-11", value: 1 },
    { day: "2026-12-12", value: 2 },
    { day: "2026-12-13", value: null },
    { day: "2026-12-14", value: 5 },
    { day: "2026-12-15", value: null },
  ];

  it("缺的天断开，末尾的缺口不画；变化只跟紧挨着的前一天比", () => {
    const m = indexChartModel(pts, "30d")!;
    expect(m.from).toBe(Date.parse("2026-12-10T00:00:00Z") / 1000);
    expect(m.to).toBe(Date.parse("2026-12-16T00:00:00Z") / 1000);
    expect(m.line.map((p) => (p ? p.v : null))).toEqual([1, 2, null, 5]);
    expect(m.line[0]!.t).toBe(Date.parse("2026-12-11T12:00:00Z") / 1000);
    expect(m.periods.map((p) => p.change)).toEqual([
      null,
      null,
      1,
      null,
      null,
      null,
    ]);
    expect(m).toMatchObject({
      first: { day: "2026-12-11", value: 1 },
      last: { day: "2026-12-14", value: 5 },
      lo: 1,
      hi: 5,
    });
  });

  it("「全部」从第一个有值的天起画；一个值都没有给 null", () => {
    expect(indexChartModel(pts, "all")!.periods[0].day).toBe("2026-12-11");
    expect(indexChartModel([{ day: "2026-12-10", value: null }], "all")).toBe(
      null,
    );
    expect(indexChartModel([], "90d")).toBeNull();
  });
});

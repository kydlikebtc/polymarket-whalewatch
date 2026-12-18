import { describe, expect, it } from "vitest";
import type { PerpsDepthPoint } from "../../lib/perps/depth";
import {
  bpsAxis,
  bpsText,
  DEPTH_MEDIAN_MIN_HOURS,
  depthBars,
  depthModel,
  depthSummary,
  parseDepthBand,
  spreadLine,
} from "./depthView";

// 品种页「盘口深度（近 7 天）」的分段和摘要（Z8）。

const HOUR = 1_797_595_200; // 2026-12-18 12:00 UTC，这一小时
const FROM = HOUR - 168 * 3600;
const NOW = HOUR + 1800;

const bands = (a: number) => ({
  "5": a,
  "10": a * 2,
  "20": a * 3,
  "50": a * 4,
  "100": a * 5,
});
const pt = (
  t: number,
  bid: number,
  ask: number,
  extra: Partial<PerpsDepthPoint> = {},
): PerpsDepthPoint => ({
  t,
  samples: 120,
  mid: 100,
  spreadBps: 0.5,
  bid: bands(bid),
  ask: bands(ask),
  ...extra,
});

describe("depthModel", () => {
  it("lays out 169 hourly slots: unread hours grey only after upstream's first row, the open hour light", () => {
    const first = FROM + 10 * 3600;
    const m = depthModel({
      from: FROM,
      to: HOUR + 3600,
      updatedAt: NOW,
      points: [
        pt(first, 100, 100),
        pt(first + 3600, 0, 0, {
          mid: null,
          spreadBps: null,
          bid: null,
          ask: null,
        }),
        pt(HOUR - 3600, 200, 300),
        pt(HOUR, 50, 60, { samples: 61 }),
        pt(FROM - 3600, 1, 1), // 窗口外：不进图
      ],
    });
    expect(m.hours).toHaveLength(169);
    expect(m.slots).toHaveLength(169);
    expect(m.firstAt).toBe(first);
    expect(m.read).toBe(3);
    // 上游第一条以前：不垫灰底。
    expect(m.slots[0]).toMatchObject({ missing: false, partial: false });
    expect(m.hours[0].before).toBe(true);
    // 第一条：有读数。
    expect(m.slots[10]).toMatchObject({ missing: false, partial: false });
    // 上游给了这一小时但两边都没挂单：灰底。
    expect(m.slots[11]).toMatchObject({ missing: true });
    // 上游没给的小时（第一条以后）：灰底。
    expect(m.slots[12]).toMatchObject({ missing: true });
    // 正在走的这一小时有读数：画浅，不垫灰底。
    expect(m.slots[168]).toMatchObject({ partial: true, missing: false });
    expect(m.hours[168].open).toBe(true);
  });

  it("does not grey the open hour that upstream has not answered yet", () => {
    const m = depthModel({
      from: FROM,
      to: HOUR + 3600,
      updatedAt: HOUR + 30,
      points: [pt(HOUR - 3600, 1, 1)],
    });
    expect(m.slots[168]).toMatchObject({ missing: false, partial: false });
    expect(m.slots[167]).toMatchObject({ missing: false });
  });
});

describe("bars, spread line and summary", () => {
  const points: PerpsDepthPoint[] = [];
  for (let i = 0; i < 168; i++) points.push(pt(FROM + i * 3600, 100 + i, 100));
  points.push(pt(HOUR, 1, 1, { samples: 30 }));
  const m = depthModel({ from: FROM, to: HOUR + 3600, updatedAt: NOW, points });

  it("puts bids up and asks down for the picked band", () => {
    const b = depthBars(m, "20");
    expect(b.up[0]).toBe(300);
    expect(b.down[0]).toBe(300);
    expect(b.up[167]).toBe((100 + 167) * 3);
    const b5 = depthBars(m, "5");
    expect(b5.up[1]).toBe(101);
  });

  it("draws the spread at the middle of each hour and breaks on hours without one", () => {
    const withGap = depthModel({
      from: FROM,
      to: HOUR + 3600,
      updatedAt: NOW,
      points: [pt(FROM, 1, 1), pt(FROM + 7200, 1, 1, { spreadBps: 1.25 })],
    });
    const line = spreadLine(withGap);
    expect(line[0]).toEqual({ t: FROM + 1800, v: 0.5 });
    expect(line[1]).toBeNull();
    expect(line[2]).toEqual({ t: FROM + 7200 + 1800, v: 1.25 });
  });

  it("summarises the latest finished hour against the median of finished hours", () => {
    const s = depthSummary(m, "5");
    // 最近一个走完的小时是 11:00（12:00 那一小时还没走完）。
    expect(s?.at).toBe(HOUR - 3600);
    expect(s?.bid).toBe(267);
    expect(s?.ask).toBe(100);
    expect(s?.hours).toBe(168);
    // 合计 200…367，中位数 (283 + 284) / 2 = 283.5。
    expect(s?.medianTotal).toBe(283.5);
    expect(s?.vsMedian).toBeCloseTo(367 / 283.5 - 1, 10);
  });

  it("skips the median until a day of finished hours is in", () => {
    const short = depthModel({
      from: FROM,
      to: HOUR + 3600,
      updatedAt: NOW,
      points: points.slice(168 - (DEPTH_MEDIAN_MIN_HOURS - 1)),
    });
    const s = depthSummary(short, "20");
    expect(s?.hours).toBe(DEPTH_MEDIAN_MIN_HOURS - 1);
    expect(s?.medianTotal).toBeNull();
    expect(s?.vsMedian).toBeNull();
    // 只有正在走的这一小时：没有摘要。
    const onlyOpen = depthModel({
      from: FROM,
      to: HOUR + 3600,
      updatedAt: NOW,
      points: [pt(HOUR, 1, 1)],
    });
    expect(depthSummary(onlyOpen, "20")).toBeNull();
  });
});

describe("helpers", () => {
  it("parses the band and writes bp", () => {
    expect(parseDepthBand("5")).toBe("5");
    expect(parseDepthBand("100")).toBe("100");
    expect(parseDepthBand("10")).toBe("20");
    expect(parseDepthBand(null)).toBe("20");
    expect(bpsText(0.2301)).toBe("0.23");
    expect(bpsText(3.14)).toBe("3.1");
    expect(bpsText(42.4)).toBe("42");
    expect(bpsText(null)).toBe("—");
    expect(bpsAxis(0)).toBe("0");
    expect(bpsAxis(0.5)).toBe("0.5");
    expect(bpsAxis(1)).toBe("1");
    expect(bpsAxis(7.25)).toBe("7.3");
  });
});

import { describe, expect, it } from "vitest";
import { gaugeAngle, gaugeGeometry, polar, ringSegment } from "./gaugeGeometry";

describe("gaugeAngle", () => {
  it("0 在左(π),50 在正上方,100 在右(0);超出夹住", () => {
    expect(gaugeAngle(0)).toBeCloseTo(Math.PI);
    expect(gaugeAngle(50)).toBeCloseTo(Math.PI / 2);
    expect(gaugeAngle(100)).toBeCloseTo(0);
    expect(gaugeAngle(-5)).toBeCloseTo(Math.PI);
    expect(gaugeAngle(140)).toBeCloseTo(0);
  });
});

describe("polar", () => {
  it("y 往下长:正上方是 cy − r", () => {
    expect(polar(100, 100, 50, Math.PI / 2)).toEqual({ x: 100, y: 50 });
    expect(polar(100, 100, 50, Math.PI)).toEqual({ x: 50, y: 100 });
  });
});

describe("ringSegment", () => {
  it("外弧顺时针、内弧逆时针,闭合", () => {
    const d = ringSegment(100, 100, 50, 40, Math.PI, 0);
    expect(
      d.startsWith("M50,100 A50,50 0 0 1 150,100 L140,100 A40,40 0 0 0 60,100"),
    ).toBe(true);
    expect(d.endsWith("Z")).toBe(true);
  });
});

describe("gaugeGeometry", () => {
  it("半圈放得进给的宽高;读数 50 的指针朝正上方", () => {
    const g = gaugeGeometry(50, 260, 130);
    expect(g.cx).toBe(130);
    expect(g.rOuter).toBeLessThanOrEqual(130 - 8);
    expect(g.cy - g.rOuter).toBeGreaterThanOrEqual(6);
    expect(g.needle!.x1).toBeCloseTo(g.cx, 0);
    expect(g.needle!.y2).toBeLessThan(g.needle!.y1);
    expect(g.fill).not.toBeNull();
    expect(g.ticks.map((t) => t.v)).toEqual([0, 25, 50, 75, 100]);
  });

  it("没有读数只画槽;读数 0 没有填充但有指针", () => {
    const none = gaugeGeometry(null, 260, 130);
    expect(none.fill).toBeNull();
    expect(none.needle).toBeNull();
    const zero = gaugeGeometry(0, 260, 130);
    expect(zero.fill).toBeNull();
    expect(zero.needle).not.toBeNull();
  });
});

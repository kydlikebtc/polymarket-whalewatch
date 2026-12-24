import { describe, expect, it } from "vitest";
import { stripBackground, stripIndex, type StripCell } from "./heatStrip";

const up = (ink: number): StripCell => ({ ink, cover: "full", tone: "up" });
const none: StripCell = { ink: 0, cover: "none" };

describe("stripBackground", () => {
  it("相邻同色的并成一段,段之间是硬边,没有读数的留空", () => {
    expect(
      stripBackground([
        up(10),
        up(11),
        none,
        { ink: 64, cover: "full", tone: "down" },
      ]),
    ).toBe(
      "linear-gradient(90deg, var(--hs-u2) 0% 50%, transparent 50% 75%, var(--hs-d8) 75% 100%)",
    );
  });

  it("0 是灰的;颜色最深封在第八档;空行没有背景", () => {
    expect(stripBackground([{ ink: 3, cover: "full" }])).toBe(
      "linear-gradient(90deg, var(--hs-z) 0% 100%)",
    );
    expect(stripBackground([up(100)])).toContain("--hs-u8");
    expect(stripBackground([up(0)])).toContain("--hs-u1");
    expect(stripBackground([])).toBe("none");
  });
});

describe("stripIndex", () => {
  it("按位置找格子,出界是 null", () => {
    expect(stripIndex(0, 168, 168)).toBe(0);
    expect(stripIndex(167.9, 168, 168)).toBe(167);
    expect(stripIndex(50, 100, 4)).toBe(2);
    expect(stripIndex(100, 100, 4)).toBeNull();
    expect(stripIndex(-1, 100, 4)).toBeNull();
    expect(stripIndex(1, 0, 4)).toBeNull();
  });
});

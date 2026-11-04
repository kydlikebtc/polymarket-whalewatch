import { describe, expect, it } from "vitest";
import { durText, lagText } from "./format";

describe("durText", () => {
  it("秒 / 分 / 时 / 天四档,分钟向下取整", () => {
    expect(durText(null)).toBe("—");
    expect(durText(45)).toBe("45s");
    expect(durText(164)).toBe("2m");
    expect(durText(5400)).toBe("1.5h");
    expect(durText(3 * 86_400)).toBe("3d");
  });
});

describe("lagText", () => {
  it("一小时以内把秒补上:刚过 2 分钟红线的延迟不再读成「2m」", () => {
    expect(lagText(undefined)).toBe("—");
    expect(lagText(2)).toBe("2s");
    expect(lagText(3.25)).toBe("3.3s");
    expect(lagText(120)).toBe("2m");
    expect(lagText(121)).toBe("2m 1s");
    expect(lagText(164)).toBe("2m 44s");
    expect(lagText(449.2)).toBe("7m 29s");
  });

  it("一小时起与 durText 同一种写法", () => {
    expect(lagText(5400)).toBe(durText(5400));
    expect(lagText(2 * 86_400)).toBe("2d");
  });
});

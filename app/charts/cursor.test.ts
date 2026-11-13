import { describe, expect, it } from "vitest";
import { stepCursor, svgX } from "./cursor";

describe("stepCursor", () => {
  it("还没选中时从最后一段算起", () => {
    expect(stepCursor("ArrowLeft", null, 5)).toBe(3);
    expect(stepCursor("ArrowRight", null, 5)).toBe(4);
  });

  it("左右挪一格,到两头停住", () => {
    expect(stepCursor("ArrowLeft", 2, 5)).toBe(1);
    expect(stepCursor("ArrowLeft", 0, 5)).toBe(0);
    expect(stepCursor("ArrowRight", 4, 5)).toBe(4);
  });

  it("Home、End 到两头", () => {
    expect(stepCursor("Home", 3, 5)).toBe(0);
    expect(stepCursor("End", 0, 5)).toBe(4);
  });

  it("别的键不归图管;没有段时什么键都不管", () => {
    expect(stepCursor("Enter", 2, 5)).toBeNull();
    expect(stepCursor("ArrowLeft", null, 0)).toBeNull();
  });
});

describe("svgX", () => {
  it("元素被缩放时按比例换算", () => {
    expect(svgX(150, 100, 200, 400)).toBe(100);
    expect(svgX(100, 100, 0, 400)).toBe(0);
  });
});

import { describe, expect, it } from "vitest";
import { rowLimit } from "./rowPager";

describe("rowLimit", () => {
  it("手机:先 30 行,点一次添 30 行,到头为止", () => {
    const o = { narrow: true, cap: 300 };
    expect(rowLimit(200, { ...o, clicks: 0 })).toBe(30);
    expect(rowLimit(200, { ...o, clicks: 1 })).toBe(60);
    expect(rowLimit(200, { ...o, clicks: 9 })).toBe(200);
    expect(rowLimit(12, { ...o, clicks: 0 })).toBe(12);
  });

  it("手机:自己定了先画几行的(首页的榜)按它来,不超过桌面那一份", () => {
    expect(rowLimit(50, { narrow: true, cap: 50, clicks: 0, first: 5 })).toBe(
      5,
    );
    expect(rowLimit(50, { narrow: true, cap: 50, clicks: 1, first: 5 })).toBe(
      35,
    );
    expect(rowLimit(50, { narrow: true, cap: 10, clicks: 0 })).toBe(10);
  });

  it("桌面:先画 cap 行,点一次全部画出来", () => {
    expect(rowLimit(500, { narrow: false, cap: 300, clicks: 0 })).toBe(300);
    expect(rowLimit(500, { narrow: false, cap: 300, clicks: 1 })).toBe(500);
    expect(rowLimit(40, { narrow: false, cap: 300, clicks: 0 })).toBe(40);
  });
});

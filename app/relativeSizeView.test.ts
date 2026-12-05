import { describe, expect, it } from "vitest";
import { fmtMultiple, fmtShare, relativeCell } from "./relativeSizeView";

const t = (s: string, v?: Record<string, string | number>): string =>
  s.replace(/\{(\w+)\}/g, (_, k: string) => String(v?.[k] ?? `{${k}}`));

describe("相对大小那一格", () => {
  it("倍数：10 倍以上取整，以下一位，不到 0.1 写「< 0.1×」", () => {
    expect(fmtMultiple(14.6)).toBe("15×");
    expect(fmtMultiple(10)).toBe("10×");
    expect(fmtMultiple(3.24)).toBe("3.2×");
    expect(fmtMultiple(0.1)).toBe("0.1×");
    expect(fmtMultiple(0.04)).toBe("< 0.1×");
  });

  it("占比：不到 0.1% 写「< 0.1%」", () => {
    expect(fmtShare(0.0005)).toBe("< 0.1%");
    expect(fmtShare(0.001)).toBe("0.1%");
    expect(fmtShare(0.0432)).toBe("4.3%");
    expect(fmtShare(0.25)).toBe("25%");
    expect(fmtShare(1.4)).toBe("140%");
  });

  it("到 10 倍加粗，提示里说是几张", () => {
    const c = relativeCell(
      { wallet: 12, walletOrders: 7, market: 0.0432, marketNote: null },
      t,
    );
    expect(c).toMatchObject({
      wallet: "钱包 12×",
      walletNote: null,
      bold: true,
      market: "市场 4.3%",
    });
    expect(c.title).toContain("中位数的 12×（7 张，不含这张）");
    expect(
      relativeCell(
        { wallet: 9.96, walletOrders: 7, market: 0.0005, marketNote: null },
        t,
      ),
    ).toMatchObject({ bold: false, market: "市场 < 0.1%" });
  });

  it("不到 5 张、快照旧、没有这个市场都写「—」，原因在提示里", () => {
    const stale = relativeCell(
      { wallet: null, walletOrders: 3, market: null, marketNote: "stale" },
      t,
    );
    expect(stale).toMatchObject({
      wallet: "钱包 —",
      walletNote: "近 90 天合单不到 5 张",
      bold: false,
      market: "市场 —",
    });
    expect(stale.title).toBe(
      "近 90 天合单不到 5 张（有 3 张），不算倍数。\n行情快照超过 30 分钟，不算占比。",
    );
    expect(
      relativeCell(
        { wallet: 2, walletOrders: 5, market: null, marketNote: "missing" },
        t,
      ).title,
    ).toContain("行情快照里没有这个市场");
  });
});

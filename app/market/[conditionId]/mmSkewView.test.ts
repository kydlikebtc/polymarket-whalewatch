import { describe, expect, it } from "vitest";
import { mmLeadText, mmNetText, mmWalletText, sharesShort } from "./mmSkewView";

// 测试里的 t:把 {x} 换成值,看得见用的是哪一句。
const t = (s: string, v?: Record<string, string | number>) =>
  s.replace(/\{(\w+)\}/g, (_, k: string) => String(v?.[k] ?? `{${k}}`));
const names = { outcome0: "Yes", outcome1: "No" };

describe("mmSkewView", () => {
  it("股数写短", () => {
    expect(sharesShort(950)).toBe("950");
    expect(sharesShort(3_500)).toBe("3.5K");
    expect(sharesShort(35_000)).toBe("35K");
    expect(sharesShort(-1_250_000)).toBe("1.3M");
  });

  it("净多那一句、持平、24 小时前的短句", () => {
    expect(
      mmNetText({ longIdx: 0, shares: 35_000, usd: 14_000 }, 3, names, t),
    ).toBe("已识别做市商 3 个，合计净多「Yes」35K 股（约 $14K）");
    expect(
      mmNetText({ longIdx: 1, shares: 19_000, usd: 9_500 }, 2, names, t, true),
    ).toBe("净多「No」19K 股（约 $9.5K）");
    expect(
      mmNetText({ longIdx: null, shares: 100, usd: 40 }, 1, names, t),
    ).toBe("已识别做市商 1 个，两边大致持平（净差不到 $1,000）");
    expect(
      mmNetText({ longIdx: null, shares: 0, usd: 0 }, 1, names, t, true),
    ).toBe("大致持平");
    expect(
      mmNetText(
        { longIdx: 1, shares: 5_000, usd: 3_000 },
        1,
        { outcome0: null, outcome1: null },
        t,
        true,
      ),
    ).toBe("净多「#1」5K 股（约 $3K）");
  });

  it("单个做市商和回看那一句", () => {
    const w = "0x" + "a1".repeat(20);
    expect(mmWalletText({ wallet: w, net: -8_000, usd: 4_800 }, names, t)).toBe(
      "0xa1a1…a1a1 净多「No」$4.8K",
    );
    expect(mmWalletText({ wallet: w, net: 0, usd: 0 }, names, t)).toBe(
      "0xa1a1…a1a1 两边持平",
    );
    expect(
      mmLeadText(
        {
          days: 30,
          markets: 42,
          readings: 300,
          hitRate: 0.38,
          interval: { lo: 0.3, hi: 0.46 },
          minUsd: 5_000,
        },
        t,
      ),
    ).toBe(
      "回看最近 30 天（42 个市场）：做市商净多超过 $5K 以后 24 小时，价格往它多的那边走的占 38%（95% 区间 30%–46%），其余往反方向走（没动的不算）。",
    );
    expect(
      mmLeadText(
        {
          days: 30,
          markets: 42,
          readings: 3,
          hitRate: null,
          interval: null,
          minUsd: 5_000,
        },
        t,
      ),
    ).toBeNull();
  });
});

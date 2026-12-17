import { describe, expect, it } from "vitest";
import { verdictText, verdictTitle, verdictTone } from "./verdictView";

const t = (zh: string, p?: Record<string, string | number>) =>
  zh.replace(/\{(\w+)\}/g, (_, k: string) => String(p?.[k] ?? `{${k}}`));

describe("跟单参考标签", () => {
  it("贵了、别追是琥珀色，可跟、不评是灰色", () => {
    expect(verdictTone("pricey")).toBe("warn");
    expect(verdictTone("avoid")).toBe("warn");
    expect(verdictTone("follow")).toBe("plain");
    expect(verdictTone("none")).toBe("plain");
  });

  it("标签和悬停文字", () => {
    const v = {
      verdict: "pricey" as const,
      reasons: ["chase_over_lower" as const],
      ask: 0.615,
      vwap: 0.6,
      chaseCents: 1.5,
    };
    expect(verdictText(v, t)).toBe("跟单参考：贵了");
    expect(verdictTitle(v, t)).toBe(
      "提醒入库后读到的卖一价 61.5¢，鲸鱼均价 60.0¢ · 贵 1.5¢ · 理由：追价超过下限 · 只是读数，不是买入建议；结算后按这个卖一价记对错。",
    );
    expect(
      verdictTitle(
        {
          ...v,
          verdict: "none",
          reasons: ["no_book"],
          ask: null,
          chaseCents: null,
        },
        t,
      ),
    ).toBe(
      "理由：读不到盘口 · 只是读数，不是买入建议；结算后按这个卖一价记对错。",
    );
    expect(verdictTitle({ ...v, chaseCents: -2 }, t)).toContain("便宜 2.0¢");
    expect(verdictTitle({ ...v, chaseCents: 0 }, t)).toContain("· 持平 ·");
  });
});

import { describe, expect, it } from "vitest";
import {
  basisLabel,
  followSortValue,
  followSub,
  legShown,
  retText,
  verdictLabel,
  verdictTag,
} from "./walletFollowView";

// 「跟得上」在页面上怎么写(下一轮脑暴 W7)。t 用一个照抄中文、填变量的假函数。
const t = (zh: string, vars?: Record<string, string | number>) =>
  zh.replace(/\{(\w+)\}/g, (_, k: string) => String(vars?.[k] ?? `{${k}}`));

describe("walletFollowView", () => {
  it("结论的名字和标签颜色:跟不上是琥珀,样本不够不画标签", () => {
    expect(verdictLabel("followable", t)).toBe("跟得上");
    expect(verdictLabel("runsAway", t)).toBe("跟不上");
    expect(verdictLabel("unprofitable", t)).toBe("本身不赚");
    expect(verdictLabel("thin", t)).toBe("样本不够");
    expect(verdictTag("followable")).toBe("default");
    expect(verdictTag("runsAway")).toBe("warn");
    expect(verdictTag("unprofitable")).toBe("default");
    expect(verdictTag("thin")).toBeNull();
  });

  it("排序值:样本不够和没有读数的不参与;别的按扣费后的回报", () => {
    const cell = {
      verdict: "followable" as const,
      basis: "5m" as const,
      followRet: 0.12,
      n: 23,
      markets: 9,
    };
    expect(followSortValue(cell)).toBe(0.12);
    expect(followSortValue({ ...cell, verdict: "thin" })).toBeNull();
    expect(followSortValue(null)).toBeNull();
    expect(followSub(cell, t)).toBe("晚 5 分钟 · 23 条 · 9 个市场");
    expect(basisLabel("push", t)).toBe("推送那一刻");
  });

  it("回报写成带符号的百分数;一条都没有的档不画", () => {
    expect(retText(0.123)).toBe("+12%");
    expect(retText(-0.034)).toBe("−3.4%");
    expect(retText(null)).toBe("—");
    expect(legShown(undefined)).toBe(false);
    expect(
      legShown({
        n: 0,
        markets: 0,
        whaleRet: null,
        followRet: null,
        medianRetention: null,
      }),
    ).toBe(false);
    expect(
      legShown({
        n: 1,
        markets: 1,
        whaleRet: 0,
        followRet: 0,
        medianRetention: 1,
      }),
    ).toBe(true);
  });
});

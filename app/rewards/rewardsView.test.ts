import { describe, expect, it } from "vitest";
import {
  aprText,
  centsText,
  compText,
  dailyUsd,
  DEFAULT_REWARDS_QUERY,
  estimateReason,
  inRewardsScope,
  isThinBook,
  parseRewardsQuery,
  rewardsCategoryOptions,
  rewardsQueryEntries,
  rewardsStats,
  shareText,
} from "./rewardsView";

const cid = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;
const est = { daily: 3, apr: 1.1, oneSided: false, share: 0.02, bookAt: 1 };

describe("筛选", () => {
  it("品类和自选", () => {
    const r = { conditionId: cid(1), category: "Sports" };
    expect(inRewardsScope(r, { cat: null, watch: null })).toBe(true);
    expect(inRewardsScope(r, { cat: "Sports", watch: null })).toBe(true);
    expect(inRewardsScope(r, { cat: "Crypto", watch: null })).toBe(false);
    expect(inRewardsScope(r, { cat: null, watch: new Set([cid(2)]) })).toBe(
      false,
    );
    // 没有品类的归「其他」
    expect(
      inRewardsScope(
        { conditionId: cid(3), category: null },
        { cat: "other", watch: null },
      ),
    ).toBe(true);
  });

  it("品类下拉：每个品类几个市场，从多到少", () => {
    expect(
      rewardsCategoryOptions([
        { category: "Sports" },
        { category: null },
        { category: "Sports" },
        { category: "Crypto" },
      ]),
    ).toEqual([
      { key: "Sports", markets: 2 },
      { key: "Crypto", markets: 1 },
      { key: "other", markets: 1 },
    ]);
  });

  it("合计跟着表里这一批行", () => {
    expect(
      rewardsStats([
        { rate: 100, competitiveness: 0, est },
        { rate: 50.5, competitiveness: 2, est: null },
        { rate: 10, competitiveness: 0, est: null },
      ]),
    ).toEqual({
      markets: 3,
      totalRate: 160.5,
      zeroComp: 2,
      zeroCompRate: 110,
      withEst: 1,
    });
  });
});

describe("estimateReason", () => {
  const check = { at: 1, top: 100, n: 98, rho: 0.95, passed: true };
  it("显示着、没读过、不够 30 个、相关太低、读数太旧", () => {
    expect(estimateReason({ estimate: true, check })).toBe("shown");
    expect(estimateReason({ estimate: false, check: null })).toBe("unread");
    expect(
      estimateReason({
        estimate: false,
        check: { ...check, n: 12, passed: false },
      }),
    ).toBe("few");
    expect(
      estimateReason({
        estimate: false,
        check: { ...check, rho: null, passed: false },
      }),
    ).toBe("few");
    expect(
      estimateReason({
        estimate: false,
        check: { ...check, rho: 0.42, passed: false },
      }),
    ).toBe("low");
    expect(estimateReason({ estimate: false, check })).toBe("stale");
  });
});

describe("写法", () => {
  it("每天多少美元", () => {
    expect(dailyUsd(4114.2)).toBe("$4,114");
    expect(dailyUsd(12.46)).toBe("$12.5");
    expect(dailyUsd(3)).toBe("$3");
    expect(dailyUsd(0.416)).toBe("$0.42");
    expect(dailyUsd(null)).toBe("—");
  });

  it("年化", () => {
    expect(aprText(113.9)).toBe("11,390%");
    expect(aprText(0.45)).toBe("45%");
    expect(aprText(0.034)).toBe("3.4%");
    expect(aprText(0)).toBe("0%");
    expect(aprText(null)).toBe("—");
  });

  it("占全体的比例和盘口薄：按写出来的整数百分比判", () => {
    expect(shareText(0)).toBe("0%");
    expect(shareText(0.0004)).toBe("<0.1%");
    expect(shareText(0.003)).toBe("0.3%");
    expect(shareText(0.042)).toBe("4.2%");
    expect(shareText(0.5912)).toBe("59%");
    expect(shareText(1)).toBe("100%");
    expect(shareText(null)).toBe("—");
    expect(isThinBook(0.4949)).toBe(false);
    expect(isThinBook(0.4998)).toBe(true);
    expect(shareText(0.4998)).toBe("50%");
    expect(isThinBook(1)).toBe(true);
    expect(isThinBook(null)).toBe(false);
  });

  it("美分和竞争度", () => {
    expect(centsText(3.5)).toBe("3.5¢");
    expect(centsText(1)).toBe("1¢");
    expect(centsText(0.1)).toBe("0.1¢");
    expect(centsText(null)).toBe("—");
    expect(compText(1234.5)).toBe("1,235");
    expect(compText(116.237)).toBe("116.2");
    expect(compText(1.78172)).toBe("1.78");
    expect(compText(0)).toBe("0");
    expect(compText(null)).toBe("—");
  });
});

describe("地址栏", () => {
  it("读：认不出来的回到默认", () => {
    expect(parseRewardsQuery("")).toEqual(DEFAULT_REWARDS_QUERY);
    expect(parseRewardsQuery("?reward=50&sort=comp&dir=asc")).toEqual({
      min: 50,
      sort: { key: "comp", dir: "asc" },
    });
    expect(parseRewardsQuery("?reward=7&sort=nope")).toEqual(
      DEFAULT_REWARDS_QUERY,
    );
  });

  it("写：等于默认的不写，读回来是同一个", () => {
    expect(rewardsQueryEntries(DEFAULT_REWARDS_QUERY)).toEqual([
      ["reward", null],
      ["sort", null],
      ["dir", null],
    ]);
    expect(
      rewardsQueryEntries({ min: 10, sort: { key: "rate", dir: "desc" } }),
    ).toEqual([
      ["reward", null],
      ["sort", null],
      ["dir", null],
    ]);
    const q = {
      min: 100 as const,
      sort: { key: "estApr", dir: "desc" as const },
    };
    const back = parseRewardsQuery(
      "?" +
        rewardsQueryEntries(q)
          .filter(([, v]) => v != null)
          .map(([k, v]) => `${k}=${v}`)
          .join("&"),
    );
    expect(back).toEqual(q);
  });
});

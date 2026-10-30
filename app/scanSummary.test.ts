import { describe, expect, it } from "vitest";
import { activeMoreFilters, summarizeTrades } from "./scanSummary";

type T = { id: string; usd: number; side: "BUY" | "SELL" };
const tr = (id: string, usd: number, side: "BUY" | "SELL"): T => ({
  id,
  usd,
  side,
});

describe("summarizeTrades", () => {
  it("合计 / 买卖 / 最大单都对表里这一批算", () => {
    const s = summarizeTrades([
      tr("a", 12_600, "BUY"),
      tr("b", 23_326, "SELL"),
      tr("c", 55_000, "BUY"),
    ]);
    expect(s.count).toBe(3);
    expect(s.totalUsd).toBe(90_926);
    expect(s.buyUsd).toBe(67_600);
    expect(s.sellUsd).toBe(23_326);
    expect(s.buyShare).toBeCloseTo(67_600 / 90_926, 10);
    expect(s.maxTrade?.id).toBe("c");
  });

  it("空表:买方占比是 null(判不了),不是 0% —— 0% 会被读成「全是卖单」", () => {
    const s = summarizeTrades<T>([]);
    expect(s.count).toBe(0);
    expect(s.totalUsd).toBe(0);
    expect(s.buyShare).toBeNull();
    expect(s.maxTrade).toBeNull();
  });

  it("最大单同额时取先出现的那笔(与 /api/scan computeStats 的 > 比较一致)", () => {
    const s = summarizeTrades([
      tr("first", 50_000, "BUY"),
      tr("second", 50_000, "SELL"),
    ]);
    expect(s.maxTrade?.id).toBe("first");
  });

  it("全是卖单时买方占比是 0 而不是 null —— 这时 0% 是真实读数", () => {
    expect(summarizeTrades([tr("a", 10_000, "SELL")]).buyShare).toBe(0);
  });
});

describe("activeMoreFilters", () => {
  const none = { minPrice: "", maxPrice: "", category: null, maxAgeDays: null };

  it("全部默认 = 没有生效项", () => {
    expect(activeMoreFilters(none)).toEqual([]);
  });

  it("价格区间任一端填了合法数字就算生效;非数字不算(与表格筛选同一口径)", () => {
    expect(activeMoreFilters({ ...none, minPrice: "0.2" })).toEqual(["price"]);
    expect(activeMoreFilters({ ...none, maxPrice: "0.8" })).toEqual(["price"]);
    expect(activeMoreFilters({ ...none, minPrice: "abc" })).toEqual([]);
  });

  it("地址年龄 0 天是合法上限,必须算生效(不能被当成 falsy 漏掉)", () => {
    expect(activeMoreFilters({ ...none, maxAgeDays: 0 })).toEqual(["age"]);
  });

  it("三项同开时按面板顺序返回", () => {
    expect(
      activeMoreFilters({
        minPrice: "0.5",
        maxPrice: "",
        category: "体育",
        maxAgeDays: 7,
      }),
    ).toEqual(["price", "category", "age"]);
  });
});

import { describe, expect, it } from "vitest";
import {
  DAY_SEC,
  feePerShare,
  HOLDING_REWARD_RATE,
  holdingRewardApr,
  rewardPaybackDays,
  rewardSides,
  sumEdges,
  tailBookOrder,
  tailEntry,
  tailLead,
  tailListable,
  YEAR_SEC,
  type TailEntry,
  type TailInput,
} from "./yieldRules";

const NOW = 1_800_000_000;

const input = (over: Partial<TailInput> = {}): TailInput => ({
  price: 0.95,
  price1: 0.05,
  bid: 0.94,
  ask: 0.96,
  endTs: NOW + 10 * DAY_SEC,
  accepting: true,
  shortWindow: false,
  feesEnabled: false,
  feeRate: null,
  feeExponent: null,
  ...over,
});

describe("tailEntry", () => {
  it("第一个结果领先:按它的卖一买进,收益率 = (1 − 买进价) ÷ 买进价,按剩下的天数折成年化", () => {
    const e = tailEntry(input(), NOW)!;
    expect(e.side).toBe(0);
    expect(e.lead).toBe(0.95);
    expect(e.entry).toBe(0.96);
    expect(e.fee).toBe(0);
    expect(e.ret).toBeCloseTo(0.04 / 0.96, 10);
    expect(e.secs).toBe(10 * DAY_SEC);
    expect(e.apr).toBeCloseTo(((0.04 / 0.96) * YEAR_SEC) / (10 * DAY_SEC), 10);
  });

  it("第二个结果领先:买进价是 1 − 第一个结果的买一(落到万分之一,不带浮点尾巴)", () => {
    const e = tailEntry(input({ price: 0.06, price1: 0.94, bid: 0.07 }), NOW)!;
    expect(e.side).toBe(1);
    expect(e.lead).toBe(0.94);
    expect(e.entry).toBe(0.93);
    // 第二个结果没有展示价:拿 1 减第一个的。
    expect(
      tailEntry(input({ price: 0.06, price1: null, bid: 0.05 }), NOW)!.lead,
    ).toBeCloseTo(0.94, 10);
  });

  it("正好 90¢ 的两边都算尾盘(浮点上 1 − 0.9 比 0.1 小一点点)", () => {
    expect(tailLead({ price: 0.9, price1: 0.1 })).toEqual({
      side: 0,
      lead: 0.9,
    });
    expect(tailLead({ price: 0.1, price1: 0.9 })).toEqual({
      side: 1,
      lead: 0.9,
    });
    expect(tailLead({ price: 0.8999, price1: 0.1001 })).toBeNull();
  });

  it("开了收费:买一股的手续费 = 费率 × p × (1 − p),从收益里扣,也算进成本", () => {
    const e = tailEntry(
      input({ feesEnabled: true, feeRate: 0.05, feeExponent: 1 }),
      NOW,
    )!;
    const fee = 0.05 * 0.96 * 0.04;
    expect(e.fee).toBeCloseTo(fee, 12);
    expect(e.ret).toBeCloseTo((0.04 - fee) / (0.96 + fee), 12);
  });

  it("开了收费、费率读不懂:手续费、收益率、年化都是 null,不当 0", () => {
    const e = tailEntry(input({ feesEnabled: true }), NOW)!;
    expect(e.fee).toBeNull();
    expect(e.ret).toBeNull();
    expect(e.apr).toBeNull();
    expect(
      tailEntry(
        input({ feesEnabled: true, feeRate: 0.05, feeExponent: 2 }),
        NOW,
      )!.fee,
    ).toBeNull();
  });

  it("已经过了截止(在等结算):秒数是负的,年化是 null,收益率照算", () => {
    const e = tailEntry(input({ endTs: NOW - 3600 }), NOW)!;
    expect(e.secs).toBe(-3600);
    expect(e.apr).toBeNull();
    expect(e.ret).toBeCloseTo(0.04 / 0.96, 10);
  });

  it("不算的:两边都不到 90¢、不收单、短周期盘、没有截止时间、没有卖一、卖一到了 $1", () => {
    expect(tailEntry(input({ price: 0.5, price1: 0.5 }), NOW)).toBeNull();
    expect(tailEntry(input({ accepting: false }), NOW)).toBeNull();
    expect(tailEntry(input({ shortWindow: true }), NOW)).toBeNull();
    expect(tailEntry(input({ endTs: null }), NOW)).toBeNull();
    expect(tailEntry(input({ ask: null }), NOW)).toBeNull();
    expect(tailEntry(input({ ask: 1 }), NOW)).toBeNull();
    expect(tailEntry(input({ price: null }), NOW)).toBeNull();
    expect(
      tailEntry(input({ price: 0.05, price1: 0.95, bid: null }), NOW),
    ).toBeNull();
  });
});

describe("feePerShare", () => {
  const on = { feesEnabled: true, feeRate: 0.04, feeExponent: 1 };
  it("没开收费是 0;0 和 1 上公式给 0;读不懂的费率是 null", () => {
    expect(feePerShare(0.5, { ...on, feesEnabled: false })).toBe(0);
    expect(feePerShare(0.5, on)).toBeCloseTo(0.01, 12);
    expect(feePerShare(1, on)).toBe(0);
    expect(feePerShare(0, on)).toBe(0);
    expect(feePerShare(0.5, { ...on, feeRate: null })).toBeNull();
    expect(feePerShare(1, { ...on, feeExponent: 2 })).toBeNull();
  });
});

describe("tailBookOrder / tailListable", () => {
  const e = (apr: number | null, ret: number | null): TailEntry => ({
    side: 0,
    lead: 0.95,
    entry: 0.96,
    fee: 0,
    ret,
    secs: apr == null ? -1 : DAY_SEC,
    apr,
  });
  it("年化从高到低,算不出年化的按收益率排在后面", () => {
    const rows = [e(null, 0.01), e(0.5, 0.01), e(null, 0.03), e(2, 0.02)];
    expect([...rows].sort(tailBookOrder).map((r) => [r.apr, r.ret])).toEqual([
      [2, 0.02],
      [0.5, 0.01],
      [null, 0.03],
      [null, 0.01],
    ]);
  });
  it("收益率是正的才列;算不出来的也列(照实写手续费不明)", () => {
    expect(tailListable(e(1, 0.02))).toBe(true);
    expect(tailListable(e(null, null))).toBe(true);
    expect(tailListable(e(0, 0))).toBe(false);
    expect(tailListable(e(-1, -0.01))).toBe(false);
  });
});

describe("sumEdges", () => {
  it("买齐 = $1 − 卖一加总,卖齐 = 买一加总 − $1,再各扣手续费;取扣费后大的那个", () => {
    const s = sumEdges({ ask: 0.97, bid: 1.02, feeAsk: 0.005, feeBid: 0.004 });
    expect(s.buy).toBeCloseTo(0.03, 12);
    expect(s.sell).toBeCloseTo(0.02, 12);
    expect(s.buyNet).toBeCloseTo(0.025, 12);
    expect(s.sellNet).toBeCloseTo(0.016, 12);
    expect(s.best).toBeCloseTo(0.025, 12);
  });
  it("一边算不出:另一边就是最好的;手续费不明的那一边没有扣费后的数", () => {
    expect(
      sumEdges({ ask: null, bid: 0.98, feeAsk: null, feeBid: 0 }).best,
    ).toBeCloseTo(-0.02, 12);
    const s = sumEdges({ ask: 0.99, bid: 0.97, feeAsk: null, feeBid: 0.001 });
    expect(s.buy).toBeCloseTo(0.01, 12);
    expect(s.buyNet).toBeNull();
    expect(s.best).toBeCloseTo(-0.031, 12);
    expect(
      sumEdges({ ask: null, bid: null, feeAsk: null, feeBid: null }).best,
    ).toBeNull();
  });
});

describe("持仓奖励", () => {
  it("奖励年化 = 年化 × 中间价 ÷ 买进花的钱;读不出来是 null", () => {
    expect(HOLDING_REWARD_RATE).toBe(0.05);
    expect(holdingRewardApr(0.95, 0.96)).toBeCloseTo((0.05 * 0.95) / 0.96, 12);
    expect(holdingRewardApr(0, 0.5)).toBeNull();
    expect(holdingRewardApr(0.5, 0)).toBeNull();
  });

  it("回本天数 = 一来一回的成本 ÷ 每天的奖励", () => {
    // 1¢ 的价差,中间价 95¢:一天奖励 0.05 × 0.95 / 365 美元一股。
    expect(rewardPaybackDays(0.01, 0.95)).toBeCloseTo(
      0.01 / ((0.05 * 0.95) / 365),
      9,
    );
    expect(rewardPaybackDays(0, 0.5)).toBe(0);
    expect(rewardPaybackDays(0.01, 0)).toBeNull();
    expect(rewardPaybackDays(-1, 0.5)).toBeNull();
  });

  it("两边:第一个结果按卖一买、买一卖;第二个按 1 − 买一买、1 − 卖一卖;手续费两头都扣", () => {
    const [yes, no] = rewardSides({
      price: 0.4,
      price1: 0.6,
      bid: 0.39,
      ask: 0.41,
      feesEnabled: true,
      feeRate: 0.02,
      feeExponent: 1,
    });
    const fee = (p: number) => 0.02 * p * (1 - p);
    expect(yes!.buy).toBe(0.41);
    expect(yes!.sell).toBe(0.39);
    expect(yes!.fees).toBeCloseTo(fee(0.41) + fee(0.39), 12);
    expect(yes!.apr).toBeCloseTo((0.05 * 0.4) / (0.41 + fee(0.41)), 12);
    expect(yes!.payback).toBeCloseTo(
      (0.02 + fee(0.41) + fee(0.39)) / ((0.05 * 0.4) / 365),
      9,
    );
    expect(no!.mid).toBe(0.6);
    expect(no!.buy).toBe(0.61);
    expect(no!.sell).toBe(0.59);
  });

  it("费率读不懂:年化按不收费算,回本天数是 null;缺买一或卖一那一边是 null", () => {
    const [yes] = rewardSides({
      price: 0.4,
      price1: null,
      bid: 0.39,
      ask: 0.41,
      feesEnabled: true,
      feeRate: null,
      feeExponent: null,
    });
    expect(yes!.fees).toBeNull();
    expect(yes!.apr).toBeCloseTo((0.05 * 0.4) / 0.41, 12);
    expect(yes!.payback).toBeNull();
    const sides = rewardSides({
      price: 0.4,
      price1: null,
      bid: null,
      ask: 0.41,
      feesEnabled: false,
      feeRate: null,
      feeExponent: null,
    });
    expect(sides).toEqual([null, null]);
  });
});

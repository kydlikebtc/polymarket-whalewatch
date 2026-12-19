import { describe, expect, it } from "vitest";
import {
  bookScore,
  estimateReward,
  qMinOf,
  rewardMid,
  sideScore,
  spearman,
} from "./rewardsEstimate";

const lv = (price: number, size: number) => ({ price, size });

describe("rewardMid（按最小份数调整过的中间价）", () => {
  it("去掉不到最小份数的档以后取买一卖一中点", () => {
    const book = {
      bids: [lv(0.5, 5), lv(0.48, 100)],
      asks: [lv(0.51, 3), lv(0.54, 50)],
    };
    expect(rewardMid(book, 20)).toBeCloseTo(0.51, 10);
  });

  it("有一边一档都不够最小份数：退回原始的买一卖一中点", () => {
    const book = { bids: [lv(0.5, 5)], asks: [lv(0.52, 500)] };
    expect(rewardMid(book, 20)).toBeCloseTo(0.51, 10);
  });

  it("有一边没挂单：算不出", () => {
    expect(rewardMid({ bids: [], asks: [lv(0.5, 100)] }, 20)).toBeNull();
    expect(rewardMid({ bids: [lv(0.5, 100)], asks: [] }, 20)).toBeNull();
  });
});

describe("sideScore（一边挂单的分）", () => {
  it("((v − s) / v)² × 份数；不到最小份数、离得不比 v 近的不算", () => {
    const bids = [
      lv(0.49, 100), // s = 1¢：(2/3)² × 100
      lv(0.48, 10), // 不到最小份数
      lv(0.47, 50), // s = 3¢ = v：不算
      lv(0.46, 1000), // s = 4¢：不算
    ];
    expect(sideScore(bids, 0.5, 3, 20)).toBeCloseTo((4 / 9) * 100, 6);
  });

  it("最大价差不是正数：0", () => {
    expect(sideScore([lv(0.49, 100)], 0.5, 0, 20)).toBe(0);
  });
});

describe("qMinOf（官方的 Q_min）", () => {
  it("中间价在 [0.10, 0.90]：只挂一边也算，打三折", () => {
    expect(qMinOf(90, 30, 0.5)).toBe(30);
    expect(qMinOf(90, 0, 0.5)).toBe(30);
    expect(qMinOf(90, 60, 0.5)).toBe(60);
    // 区间两头都算在里面
    expect(qMinOf(90, 0, 0.1)).toBe(30);
    expect(qMinOf(90, 0, 0.9)).toBe(30);
  });

  it("中间价在区间外：两边都要挂", () => {
    expect(qMinOf(90, 0, 0.95)).toBe(0);
    expect(qMinOf(90, 60, 0.95)).toBe(60);
    expect(qMinOf(0, 90, 0.05)).toBe(0);
  });
});

describe("bookScore", () => {
  it("一本盘口的两边各算各的，再取 Q_min", () => {
    const book = {
      bids: [lv(0.49, 100), lv(0.48, 300)],
      asks: [lv(0.51, 200)],
    };
    const s = bookScore(book, 3, 20)!;
    expect(s.mid).toBeCloseTo(0.5, 10);
    expect(s.q1).toBeCloseTo((4 / 9) * 100 + (1 / 9) * 300, 6);
    expect(s.q2).toBeCloseTo((4 / 9) * 200, 6);
    expect(s.q).toBeCloseTo(Math.min(s.q1, s.q2), 6);
  });

  it("算不出中间价：null", () => {
    expect(bookScore({ bids: [], asks: [lv(0.5, 100)] }, 3, 20)).toBeNull();
  });
});

describe("estimateReward（中间价上下 1¢ 各挂 $500）", () => {
  it("两边都够最小份数：按两边算", () => {
    const e = estimateReward({
      rate: 100,
      mid: 0.5,
      maxSpread: 3,
      minSize: 20,
      bookQ: 1000,
    })!;
    const shares = 500 / 0.49;
    const own = (4 / 9) * shares;
    expect(e.bidCounts).toBe(true);
    expect(e.askCounts).toBe(true);
    expect(e.q).toBeCloseTo(own, 6);
    expect(e.daily).toBeCloseTo((100 * own) / (own + 1000), 6);
    expect(e.apr).toBeCloseTo((e.daily * 365) / 1000, 9);
    expect(e.share).toBeCloseTo(own / (own + 1000), 9);
  });

  it("只有一边够最小份数：中间价在区间里，打三折", () => {
    // 买单 $500 / 0.79 = 633 份 < 1,000；卖单一边用 No 的买单挂：$500 / 0.19 = 2,632 份
    const e = estimateReward({
      rate: 300,
      mid: 0.8,
      maxSpread: 3,
      minSize: 1000,
      bookQ: 2000,
    })!;
    const q2 = (4 / 9) * (500 / 0.19);
    expect(e.bidCounts).toBe(false);
    expect(e.askCounts).toBe(true);
    expect(e.q).toBeCloseTo(q2 / 3, 6);
    expect(e.daily).toBeCloseTo((300 * (q2 / 3)) / (q2 / 3 + 2000), 6);
  });

  it("中间价在区间外：只有一边够就一分不得", () => {
    const e = estimateReward({
      rate: 300,
      mid: 0.95,
      maxSpread: 3,
      minSize: 1000,
      bookQ: 2000,
    })!;
    expect(e.bidCounts).toBe(false);
    expect(e.askCounts).toBe(true);
    expect(e.q).toBe(0);
    expect(e.daily).toBe(0);
    expect(e.apr).toBe(0);
    expect(e.share).toBe(0);
  });

  it("盘口里没有合格挂单：估算是全部奖励", () => {
    const e = estimateReward({
      rate: 50,
      mid: 0.5,
      maxSpread: 3,
      minSize: 20,
      bookQ: 0,
    })!;
    expect(e.daily).toBeCloseTo(50, 9);
    expect(e.share).toBe(1);
  });

  it("挂得不比最大价差近：一分不得", () => {
    const e = estimateReward({
      rate: 50,
      mid: 0.5,
      maxSpread: 1,
      minSize: 20,
      bookQ: 10,
    })!;
    expect(e.q).toBe(0);
    expect(e.daily).toBe(0);
  });

  it("输入不成立：null", () => {
    const base = { rate: 50, mid: 0.5, maxSpread: 3, minSize: 20, bookQ: 10 };
    expect(estimateReward({ ...base, rate: 0 })).toBeNull();
    expect(estimateReward({ ...base, mid: 1.2 })).toBeNull();
    expect(estimateReward({ ...base, bookQ: Number.NaN })).toBeNull();
    expect(estimateReward({ ...base, maxSpread: 0 })).toBeNull();
  });
});

describe("spearman", () => {
  it("同向 1、反向 −1", () => {
    expect(spearman([1, 2, 3, 4], [10, 20, 30, 40])).toBeCloseTo(1, 12);
    expect(spearman([1, 2, 3, 4], [40, 30, 20, 10])).toBeCloseTo(-1, 12);
  });

  it("只看排名，不看比例", () => {
    expect(spearman([1, 2, 3, 4], [1, 100, 1000, 1e6])).toBeCloseTo(1, 12);
  });

  it("同值取平均名次", () => {
    // 名次 [1, 2.5, 2.5, 4] 对 [1, 2, 3, 4]：4.5 / √(4.5 × 5)
    expect(spearman([1, 2, 2, 3], [10, 20, 30, 40])).toBeCloseTo(
      4.5 / Math.sqrt(22.5),
      12,
    );
  });

  it("不到 3 对、长度对不上、一边全一样：null", () => {
    expect(spearman([1, 2], [1, 2])).toBeNull();
    expect(spearman([1, 2, 3], [1, 2])).toBeNull();
    expect(spearman([5, 5, 5], [1, 2, 3])).toBeNull();
    expect(spearman([1, 2, Number.NaN], [1, 2, 3])).toBeNull();
  });
});

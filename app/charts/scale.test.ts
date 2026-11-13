import { describe, expect, it } from "vitest";
import {
  linear,
  nextNiceStep,
  niceDomain,
  niceStep,
  paddedDomain,
  placeTickLabels,
  spreadLabels,
  symmetricDomain,
  textWidth,
  tightDomain,
  timeTicks,
  tickCountFor,
  tipLeft,
  zeroDomain,
} from "./scale";

describe("nextNiceStep", () => {
  it("1 → 2 → 2.5 → 5 → 10", () => {
    expect(nextNiceStep(1)).toBe(2);
    expect(nextNiceStep(2)).toBe(2.5);
    expect(nextNiceStep(2.5)).toBe(5);
    expect(nextNiceStep(5)).toBe(10);
    expect(nextNiceStep(0.1)).toBe(0.2);
    expect(nextNiceStep(250_000)).toBe(500_000);
  });
});

describe("niceStep", () => {
  it("取 1、2、2.5、5 乘 10 的幂里不小于每段长度的那个", () => {
    expect(niceStep(100, 4)).toBe(25);
    expect(niceStep(18, 3)).toBe(10);
    expect(niceStep(0.3, 3)).toBe(0.1);
    expect(niceStep(7_000_000, 3)).toBe(2_500_000);
    expect(niceStep(9, 2)).toBe(5);
  });

  it("跨度不是正数时退回 1", () => {
    expect(niceStep(0, 3)).toBe(1);
    expect(niceStep(Number.NaN, 3)).toBe(1);
  });
});

describe("niceDomain", () => {
  it("两端扩到整数刻度,刻度含两端", () => {
    const d = niceDomain(581, 599, 3);
    expect(d).toEqual({ lo: 580, hi: 600, step: 10, ticks: [580, 590, 600] });
  });

  it("小数刻度没有浮点尾巴", () => {
    expect(niceDomain(0.1, 0.7, 3).ticks).toEqual([0, 0.25, 0.5, 0.75]);
    expect(niceDomain(0.1, 0.7, 4).ticks).toEqual([0, 0.2, 0.4, 0.6, 0.8]);
  });

  it("两头往外取整多出来的段换大一档的步长补回来:不超过 count 段", () => {
    // 88…102 按 2 段:步长 10 会扩成 80…110 三段,换大一档的 20 成 80…120 两段。
    expect(niceDomain(88, 102, 2)).toEqual({
      lo: 80,
      hi: 120,
      step: 20,
      ticks: [80, 100, 120],
    });
    for (const [lo, hi, n] of [
      [581, 599, 3],
      [3, 97, 2],
      [0.013, 0.92, 4],
      [-7, 12, 3],
    ] as const) {
      const g = niceDomain(lo, hi, n);
      expect(g.ticks.length - 1, `${lo}…${hi}`).toBeLessThanOrEqual(n);
      expect(g.lo).toBeLessThanOrEqual(lo);
      expect(g.hi).toBeGreaterThanOrEqual(hi);
    }
  });

  it("只有一个读数时上下撑开一点;0 不往负的那边撑", () => {
    const one = niceDomain(50, 50, 2);
    expect(one.lo).toBeLessThan(50);
    expect(one.hi).toBeGreaterThan(50);
    expect(niceDomain(0, 0, 2)).toMatchObject({ lo: 0, hi: 1 });
  });

  it("两端给反了照样排好", () => {
    expect(niceDomain(10, 0, 2)).toMatchObject({ lo: 0, hi: 10 });
  });
});

describe("paddedDomain", () => {
  it("按读数的范围各留 8%,不从 0 起", () => {
    const d = paddedDomain([580e6, 600e6], 3);
    expect(d.lo).toBeGreaterThan(0);
    expect(d.lo).toBeLessThanOrEqual(580e6 - 20e6 * 0.08);
    expect(d.hi).toBeGreaterThanOrEqual(600e6 + 20e6 * 0.08);
  });

  it("全是非负的读数,下端不低于 0", () => {
    expect(paddedDomain([0, 10], 2).lo).toBe(0);
  });

  it("有负数的读数可以往下撑", () => {
    expect(paddedDomain([-5, 10], 3).lo).toBeLessThan(-5);
  });

  it("给了 max:留白不越过它(价格不过 100¢);读数越过了照撑", () => {
    expect(paddedDomain([28, 97], 3).hi).toBeGreaterThan(100);
    expect(paddedDomain([28, 97], 3, { max: 100 }).hi).toBe(100);
    expect(paddedDomain([28, 120], 4, { max: 100 }).hi).toBeGreaterThan(120);
  });

  it("参考线框进来", () => {
    const d = paddedDomain([0.2, 0.3], 2, { extra: [0.5] });
    expect(d.hi).toBeGreaterThanOrEqual(0.5);
  });

  it("没有读数是 0…1", () => {
    expect(paddedDomain([], 2)).toMatchObject({ lo: 0, hi: 1 });
  });
});

describe("zeroDomain / symmetricDomain", () => {
  it("从 0 起,上端取整", () => {
    expect(zeroDomain(73, 3)).toMatchObject({ lo: 0, hi: 75 });
    expect(zeroDomain(0, 3)).toMatchObject({ lo: 0, hi: 1 });
  });

  it("正负对称,刻度只有两头和 0", () => {
    expect(symmetricDomain(7.3e6)).toEqual({
      lo: -10e6,
      hi: 10e6,
      step: 10e6,
      ticks: [-10e6, 0, 10e6],
    });
  });
});

describe("tightDomain", () => {
  it("padded:最低到最高上下各留一成,不取整,没有刻度", () => {
    expect(tightDomain([100, 110, 120], "padded")).toEqual({
      lo: 98,
      hi: 122,
      step: 24,
      ticks: [],
    });
  });

  it("padded:非负的读数下端不低于 0;有负数可以往下撑", () => {
    expect(tightDomain([1, 100], "padded").lo).toBe(0);
    expect(tightDomain([-10, 10], "padded")).toMatchObject({ lo: -12, hi: 12 });
  });

  it("padded:全是同一个数上下撑 5%,0 撑到 1;没有读数是 0…1", () => {
    expect(tightDomain([200, 200], "padded")).toMatchObject({
      lo: 190,
      hi: 210,
    });
    expect(tightDomain([0], "padded")).toMatchObject({ lo: 0, hi: 1 });
    expect(tightDomain([NaN], "padded")).toMatchObject({ lo: 0, hi: 1 });
  });

  it("zero 从 0 到最高;symmetric 两头是最大绝对值;全是 0 退回 1", () => {
    expect(tightDomain([3, 7], "zero")).toMatchObject({ lo: 0, hi: 7 });
    expect(tightDomain([0], "zero")).toMatchObject({ lo: 0, hi: 1 });
    expect(tightDomain([-9, 4], "symmetric")).toMatchObject({ lo: -9, hi: 9 });
    expect(tightDomain([0], "symmetric")).toMatchObject({ lo: -1, hi: 1 });
  });
});

describe("tickCountFor", () => {
  it("矮的格两段,高的四段", () => {
    expect(tickCountFor(56)).toBe(2);
    expect(tickCountFor(120)).toBe(3);
    expect(tickCountFor(200)).toBe(4);
  });
});

describe("linear", () => {
  it("纵轴传 bottom, top:大的数在上面", () => {
    const y = linear(0, 100, 200, 100);
    expect(y(0)).toBe(200);
    expect(y(50)).toBe(150);
    expect(y(100)).toBe(100);
  });
});

describe("textWidth", () => {
  it("汉字一个字号宽,拉丁字母窄一些", () => {
    expect(textWidth("体育", 10)).toBe(20);
    expect(textWidth("ab", 10)).toBeCloseTo(11);
    expect(textWidth("AB 1", 10)).toBeCloseTo(6.2 * 3 + 3);
  });
});

describe("spreadLabels", () => {
  it("挨得太近的往下推开,顺序和输入一致", () => {
    expect(spreadLabels([50, 52, 100], 12, 0, 200)).toEqual([50, 62, 100]);
    expect(spreadLabels([52, 50], 12, 0, 200)).toEqual([62, 50]);
  });

  it("出了底整体往上挪", () => {
    expect(spreadLabels([195, 198], 12, 0, 200)).toEqual([188, 200]);
  });

  it("夹在上沿下面", () => {
    expect(spreadLabels([-10], 12, 5, 200)).toEqual([5]);
  });
});

describe("placeTickLabels", () => {
  it("贴着两头的往里收", () => {
    const p = placeTickLabels([0, 100, 200], [30, 30, 30], 200);
    expect(p.map((q) => q.anchor)).toEqual(["start", "middle", "end"]);
    expect(p[0].x).toBe(1);
    expect(p[2].x).toBe(199);
    expect(p.every((q) => q.show)).toBe(true);
  });

  it("挤在一起的藏掉:先保零,再从左往右", () => {
    // 五个字各 30 宽、间距 20:从左往右隔一个写一个。
    const xs = [40, 60, 80, 100, 120];
    expect(
      placeTickLabels(
        xs,
        xs.map(() => 30),
        300,
      ).map((q) => q.show),
    ).toEqual([true, false, true, false, true]);
    // 零在第二个:先放零,它左右两个让开。
    expect(
      placeTickLabels(
        xs,
        xs.map(() => 30),
        300,
        6,
        1,
      ).map((q) => q.show),
    ).toEqual([false, true, false, true, false]);
  });
});

describe("timeTicks", () => {
  it("取段数不超过要求的整步长,刻度落在整点上", () => {
    const h = 3600;
    // 三小时、最多 6 段:半小时一个,从 10:00 起。
    expect(timeTicks(10 * h, 13 * h, 6)).toEqual([
      10 * h,
      10.5 * h,
      11 * h,
      11.5 * h,
      12 * h,
      12.5 * h,
      13 * h,
    ]);
    // 最多 3 段:一小时一个;不整的两头往里收。
    expect(timeTicks(10 * h + 600, 13 * h + 60, 3)).toEqual([
      11 * h,
      12 * h,
      13 * h,
    ]);
    // 一周、最多 7 段:一天一个。
    expect(timeTicks(0, 7 * 86400, 7)).toHaveLength(8);
    expect(timeTicks(5, 5, 4)).toEqual([]);
  });
});

describe("tipLeft", () => {
  it("夹在整张图里,不让提示框出界", () => {
    expect(tipLeft(10, 600)).toBe(120);
    expect(tipLeft(590, 600)).toBe(480);
    expect(tipLeft(300, 600)).toBe(300);
  });

  it("图比提示框还窄时放在正中", () => {
    expect(tipLeft(10, 200)).toBe(100);
    expect(tipLeft(190, 200)).toBe(100);
  });
});

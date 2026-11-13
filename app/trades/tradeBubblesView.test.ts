import { describe, expect, it } from "vitest";
import {
  amountAxis,
  amountTicks,
  bubbleWindow,
  pickBubbles,
} from "./tradeBubblesView";

const T0 = 1_763_000_000;

describe("pickBubbles", () => {
  it("没超过上限全画,金额从大到小;一样大的新的在前", () => {
    const p = pickBubbles(
      [
        { usd: 20_000, ts: T0 },
        { usd: 90_000, ts: T0 + 5 },
        { usd: 20_000, ts: T0 + 9 },
      ],
      5,
    );
    expect(p.drawn.map((t) => [t.usd, t.ts])).toEqual([
      [90_000, T0 + 5],
      [20_000, T0 + 9],
      [20_000, T0],
    ]);
    expect(p.hidden).toBe(0);
    expect(p.cutoff).toBeNull();
  });

  it("超了留金额最大的那些,说清没画几笔、画出来的最小一笔是多少", () => {
    const trades = [5, 1, 9, 3, 7].map((k) => ({
      usd: k * 10_000,
      ts: T0 + k,
    }));
    const p = pickBubbles(trades, 3);
    expect(p.drawn.map((t) => t.usd)).toEqual([90_000, 70_000, 50_000]);
    expect(p.hidden).toBe(2);
    expect(p.cutoff).toBe(50_000);
    // 不改动传进来的那一批(表还按它自己的顺序排)。
    expect(trades.map((t) => t.usd)).toEqual([
      50_000, 10_000, 90_000, 30_000, 70_000,
    ]);
  });
});

describe("bubbleWindow", () => {
  it("用服务端给的起点:横轴从起点到读窗口那一刻,右头多留一点", () => {
    const w = bubbleWindow(
      6,
      [{ usd: 1, ts: T0 - 60 }],
      T0 - 6 * 3600,
      T0 - 6 * 3600,
      false,
    )!;
    expect(w.from).toBe(T0 - 6 * 3600);
    expect(w.to).toBe(T0);
    expect(w.min).toBe(w.from);
    expect(w.max).toBeGreaterThan(T0);
    expect(w.max - T0).toBeLessThan(0.05 * 6 * 3600);
    expect(w.coveredFrom).toBeNull();
  });

  it("截断了,起点到两边都读全的那一刻是没读全的一段;没截断就算给了也不画", () => {
    const since = T0 - 24 * 3600;
    const cut = bubbleWindow(24, [], since, T0 - 3 * 3600, true)!;
    expect(cut.coveredFrom).toBe(T0 - 3 * 3600);
    expect(bubbleWindow(24, [], since, since, true)!.coveredFrom).toBeNull();
    expect(
      bubbleWindow(24, [], since, T0 - 3 * 3600, false)!.coveredFrom,
    ).toBeNull();
  });

  it("没给起点(老接口)从最新一笔往前推;比窗口还新的一笔也在图里", () => {
    const w = bubbleWindow(
      1,
      [
        { usd: 1, ts: T0 },
        { usd: 1, ts: T0 - 100 },
      ],
      undefined,
      undefined,
      false,
    )!;
    expect(w.from).toBe(T0 - 3600);
    expect(w.to).toBe(T0);
    const late = bubbleWindow(
      1,
      [{ usd: 1, ts: T0 + 30 }],
      T0 - 3600,
      undefined,
      false,
    )!;
    expect(late.to).toBe(T0 + 30);
    expect(bubbleWindow(1, [], undefined, undefined, false)).toBeNull();
  });
});

describe("amountTicks", () => {
  it("按实际跨的数量级挑:不到一个半 1、2、5,一个半到三个 1 和 5,三个以上只写 10 的幂", () => {
    expect(amountTicks(10_000, 300_000)).toEqual([
      10_000, 20_000, 50_000, 100_000, 200_000,
    ]);
    // $11K 到 $1.13M 只跨两个数量级出头:不是按取整后的 3 个算。
    expect(amountTicks(11_000, 1_130_000)).toEqual([
      50_000, 100_000, 500_000, 1_000_000,
    ]);
    expect(amountTicks(10_000, 20_000_000)).toEqual([
      10_000, 100_000, 1_000_000, 10_000_000,
    ]);
    expect(amountTicks(0, 10)).toEqual([]);
  });
});

describe("amountAxis", () => {
  it("底是门槛往下让一点,顶是最大一笔的两倍,至少比底高一个数量级;刻度从门槛起", () => {
    const a = amountAxis(10_000, null, 400_000);
    expect(a.min).toBeCloseTo(10_000 / 1.15);
    expect(a.max).toBe(800_000);
    expect(a.ticks).toEqual([10_000, 50_000, 100_000, 500_000]);
    expect(amountAxis(10_000, null, 12_000).max).toBe(100_000);
  });

  it("截了就从画出来的最小一笔起", () => {
    const a = amountAxis(10_000, 40_000, 60_000);
    expect(a.min).toBeCloseTo(40_000 / 1.15);
    expect(a.ticks[0]).toBe(50_000);
  });
});

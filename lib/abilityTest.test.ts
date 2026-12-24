import { describe, expect, it } from "vitest";
import {
  countAtLeast,
  passFdr,
  prepare,
  rngOf,
  runAbilityTest,
  seedOf,
  type AbilityPosition,
} from "./abilityTest";

/** n 个事件，每个按 avg 买 1,000 份，前 wins 个赢。 */
const held = (n: number, avg: number, wins: number): AbilityPosition[] =>
  Array.from({ length: n }, (_, i) => ({
    event: `e${i}`,
    shares: 1_000,
    avg,
    pnl: i < wins ? 1_000 * (1 - avg) : -1_000 * avg,
    held: true,
  }));

describe("能力检验", () => {
  it("50¢ 买 200 次赢 130 次：两道都明显高于随机", async () => {
    const r = await runAbilityTest("0xa", held(200, 0.5, 130));
    expect(r.events).toBe(200);
    expect(r.draws).toBe(10_000);
    expect(r.p).toBeLessThan(0.001);
  });

  it("赢的次数正好等于买入价：p 值在一半上下，抽 1,000 次就停", async () => {
    const r = await runAbilityTest("0xa", held(200, 0.4, 81));
    expect(r.p).toBeGreaterThan(0.3);
    expect(r.draws).toBe(1_000);
  });

  it("专买 95¢、19 次全赢：打乱方向说不可能是运气，按价重抽说很常见，取后者", async () => {
    const r = await runAbilityTest("0xa", held(19, 0.95, 19));
    expect(r.pSign).toBeLessThan(0.01);
    // 0.95^19 ≈ 0.377
    expect(r.pFair).toBeGreaterThan(0.3);
    expect(r.pFair).toBeLessThan(0.45);
    expect(r.p).toBe(r.pFair);
  });

  it("同一个事件拆成很多个持仓，不会让证据变多", async () => {
    const one: AbilityPosition[] = Array.from({ length: 100 }, () => ({
      event: "same",
      shares: 100,
      avg: 0.5,
      pnl: 50,
      held: true,
    }));
    const r = await runAbilityTest("0xa", one);
    expect(r.events).toBe(1);
    expect(r.p).toBeGreaterThan(0.4);
  });

  it("没赚钱的、没有持仓的直接是 1，不抽", async () => {
    expect((await runAbilityTest("0xa", held(50, 0.5, 20))).p).toBe(1);
    expect(await runAbilityTest("0xa", [])).toMatchObject({
      p: 1,
      draws: 0,
      events: 0,
    });
  });

  it("中途卖掉的按盈亏随机取正负；价格出界、份额为零的不算", () => {
    const d = prepare([
      { event: "a", shares: 10, avg: 0.3, pnl: 2, held: false },
      { event: "b", shares: 10, avg: 1, pnl: 2, held: true },
      { event: "c", shares: 0, avg: 0.3, pnl: 2, held: true },
      { event: "d", shares: 1, avg: 0.3, pnl: Number.NaN, held: true },
    ]);
    expect(d.events).toBe(1);
    expect(d.avg[0]).toBe(0.5);
    expect([d.up[0], d.down[0]]).toEqual([2, -2]);
    const c = countAtLeast(d, 2_000, rngOf(1));
    expect(c.sign / 2_000).toBeCloseTo(0.5, 1);
    expect(c.fair).toBe(c.sign);
  });

  it("同一个地址重跑结果一样；算久了会让出事件循环", async () => {
    let t = 0;
    let pauses = 0;
    const opts = {
      clock: () => (t += 20),
      pause: async () => {
        pauses++;
      },
    };
    const a = await runAbilityTest("0xAbC", held(80, 0.5, 48), opts);
    const b = await runAbilityTest("0xabc", held(80, 0.5, 48));
    expect(a).toEqual(b);
    expect(pauses).toBeGreaterThan(5);
    expect(seedOf("0xabc")).not.toBe(seedOf("0xabd"));
  });
});

describe("passFdr", () => {
  it("按 Benjamini–Hochberg 过线", () => {
    // 阈值依次是 0.02 0.04 0.06 0.08 0.1
    expect([...passFdr([0.5, 0.001, 0.03, 0.055, 0.9], 0.1)].sort()).toEqual([
      1, 2, 3,
    ]);
    expect(passFdr([0.3, 0.4], 0.1).size).toBe(0);
    expect(passFdr([], 0.1).size).toBe(0);
  });

  it("后面的过线会带上前面没过线的", () => {
    // 第 1 个 0.045 > 0.0333，第 3 个 0.09 ≤ 0.1，整段都算。
    expect(passFdr([0.045, 0.07, 0.09], 0.1).size).toBe(3);
  });
});

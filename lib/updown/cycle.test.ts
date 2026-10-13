import { describe, expect, it } from "vitest";
import type { AssetBook } from "./bookState";
import {
  applyUpdate,
  closeCycle,
  fillsOf,
  openCycle,
  settleFromFills,
  triggersOf,
  type CycleConfig,
} from "./cycle";
import type { Variant } from "./types";

const FEE = {
  feesEnabled: true,
  schedule: { exponent: 1, rate: 0.07, takerOnly: true, rebateRate: 0.2 },
};
const KEEP: Variant = { code: "stop10_keep", stopPrice: 0.1, policy: "keep", primary: true };
const CANCEL: Variant = { code: "stop10_cancel", stopPrice: 0.1, policy: "cancel", primary: false };
const T0 = 1_800_000_000_000;
const cfg = (over: Partial<CycleConfig> = {}): CycleConfig => ({
  variant: KEEP,
  notional: 20,
  execDelayMs: 0,
  windowStartMs: T0,
  windowEndMs: T0 + 300_000,
  fee: FEE,
  ...over,
});
const book = (bestBid: number, opts: { size?: number; lastTrade?: number } = {}): AssetBook => {
  const size = opts.size ?? 500;
  const second = Math.max(0.01, Math.round((bestBid - 0.01) * 100) / 100);
  return {
    bids: [{ price: bestBid, size }, { price: second, size }],
    asks: [{ price: bestBid + 0.01, size }],
    bestBid,
    bestAsk: bestBid + 0.01,
    lastTrade: opts.lastTrade ?? bestBid,
    tsMs: 0,
  };
};
/** 手工盘口:bestBid 以 feed 为准,本地阶梯可以缺该档、各档量可以不同。 */
const ladder = (bestBid: number | null, bids: AssetBook["bids"]): AssetBook => ({
  bids,
  asks: [],
  bestBid,
  bestAsk: null,
  lastTrade: null,
  tsMs: 0,
});

describe("cycle 状态机", () => {
  it("只认买一:最新成交 0.05 但买一 0.11 不触发;买一 0.10 触发(严格 ≤)", () => {
    const s0 = openCycle(cfg());
    const r1 = applyUpdate(s0, "down", book(0.11, { lastTrade: 0.05 }), T0 + 60_000);
    expect(triggersOf(r1.state)).toEqual([]);
    const r2 = applyUpdate(r1.state, "down", book(0.1), T0 + 61_000);
    expect(triggersOf(r2.state)).toEqual([{ side: "down", tsMs: T0 + 61_000 }]);
  });

  it("延迟 0:触发即按阶梯成交 20 股 @0.10,费 0.126,滑点 0,记录触发/执行买一与深度", () => {
    const r = applyUpdate(openCycle(cfg()), "down", book(0.1, { size: 798.4 }), T0 + 61_000);
    expect(r.fill).toMatchObject({
      side: "down",
      trigger_ts_ms: T0 + 61_000,
      trigger_bid: 0.1,
      exec_ts_ms: T0 + 61_000,
      exec_bid: 0.1,
      shares_sold: 20,
      levels: 1,
      partial: false,
      depth_at_bid: 798.4,
    });
    expect(r.fill!.avg_price).toBeCloseTo(0.1, 9);
    expect(r.fill!.fee).toBeCloseTo(20 * 0.07 * 0.1 * 0.9, 9);
    expect(r.fill!.slippage_usd).toBeCloseTo(0, 9);
    expect(r.fill!.spread).toBeCloseTo(0.01, 9);
    expect(r.state.down.armed).toBe(false);
    expect(r.state.up.armed).toBe(true);
  });

  it("延迟 250ms:触发时不成交,250ms 内的更新也不成交,之后第一条更新按当时阶梯成交(崩盘中更差)", () => {
    const s0 = openCycle(cfg({ execDelayMs: 250 }));
    const r1 = applyUpdate(s0, "down", book(0.1), T0 + 100_000);
    expect(r1.fill).toBeNull();
    expect(triggersOf(r1.state)).toHaveLength(1);
    const r2 = applyUpdate(r1.state, "down", book(0.08), T0 + 100_100);
    expect(r2.fill).toBeNull();
    const r3 = applyUpdate(r2.state, "down", book(0.06), T0 + 100_300);
    expect(r3.fill).toMatchObject({ trigger_bid: 0.1, exec_bid: 0.06, exec_ts_ms: T0 + 100_300 });
    expect(r3.fill!.avg_price).toBeCloseTo(0.06, 9);
    expect(r3.fill!.slippage_usd).toBeCloseTo((0.1 - 0.06) * 20, 9);
    // 成交后再来更新:不再触发、不再成交
    const r4 = applyUpdate(r3.state, "down", book(0.01), T0 + 101_000);
    expect(r4.fill).toBeNull();
    expect(fillsOf(r4.state)).toHaveLength(1);
  });

  it("窗口外的更新一律忽略(T0 之前、T1 及之后)", () => {
    const s0 = openCycle(cfg());
    expect(applyUpdate(s0, "down", book(0.05), T0 - 1).fill).toBeNull();
    expect(applyUpdate(s0, "down", book(0.05), T0 + 300_000).fill).toBeNull();
    expect(triggersOf(applyUpdate(s0, "up", book(0.05), T0 + 300_000).state)).toEqual([]);
  });

  it("keep:第一边成交后另一边仍可触发(两边都卖);cancel:另一边被撤销", () => {
    const keep1 = applyUpdate(openCycle(cfg()), "down", book(0.1), T0 + 10_000);
    const keep2 = applyUpdate(keep1.state, "up", book(0.1), T0 + 200_000);
    expect(keep2.fill?.side).toBe("up");
    expect(fillsOf(keep2.state)).toHaveLength(2);

    const c1 = applyUpdate(openCycle(cfg({ variant: CANCEL })), "down", book(0.1), T0 + 10_000);
    expect(c1.state.up.armed).toBe(false);
    const c2 = applyUpdate(c1.state, "up", book(0.1), T0 + 200_000);
    expect(c2.fill).toBeNull();
    expect(fillsOf(c2.state)).toHaveLength(1);
  });

  it("closeCycle:挂起未执行的触发按最后已知盘口成交;没有盘口就不卖;两边撤销", () => {
    const s0 = openCycle(cfg({ execDelayMs: 250 }));
    const r1 = applyUpdate(s0, "down", book(0.09), T0 + 299_900);
    const closed = closeCycle(r1.state, T0 + 300_000);
    expect(closed.fills).toHaveLength(1);
    expect(closed.fills[0]).toMatchObject({ side: "down", exec_ts_ms: T0 + 300_000 });
    expect(closed.state.up.armed).toBe(false);
    expect(closed.state.down.armed).toBe(false);

    const noBook = { ...book(0.09), bids: [] };
    const r2 = applyUpdate(s0, "down", noBook, T0 + 299_900);
    const closed2 = closeCycle(r2.state, T0 + 300_000);
    expect(closed2.fills).toHaveLength(0);
    expect(triggersOf(closed2.state)).toHaveLength(1);
  });

  it("cancel + 延迟 250ms:一触发就撤对侧(不等成交);对侧随后跌穿也不触发;本侧延迟到期照常成交", () => {
    const s0 = openCycle(cfg({ variant: CANCEL, execDelayMs: 250 }));
    const r1 = applyUpdate(s0, "down", book(0.1), T0 + 100_000);
    expect(r1.fill).toBeNull();
    expect(r1.state.up.armed).toBe(false);
    expect(r1.state.firstTrigger).toBe("down");
    const r2 = applyUpdate(r1.state, "up", book(0.02), T0 + 100_100);
    expect(r2.fill).toBeNull();
    expect(triggersOf(r2.state)).toHaveLength(1);
    const r3 = applyUpdate(r2.state, "down", book(0.07), T0 + 100_300);
    expect(r3.fill?.side).toBe("down");
    expect(r3.fill?.exec_bid).toBe(0.07);
  });

  it("closeCycle 按该边最后已知盘口成交(延迟期内新到的 0.07),不是触发时的 0.09", () => {
    const s0 = openCycle(cfg({ execDelayMs: 250 }));
    const r1 = applyUpdate(s0, "down", book(0.09), T0 + 299_900);
    const r2 = applyUpdate(r1.state, "down", book(0.07), T0 + 299_950);
    expect(r2.fill).toBeNull();
    const closed = closeCycle(r2.state, T0 + 300_000);
    expect(closed.fills).toHaveLength(1);
    expect(closed.fills[0]).toMatchObject({
      exec_bid: 0.07,
      trigger_bid: 0.09,
      exec_ts_ms: T0 + 300_000,
    });
    expect(closed.fills[0].avg_price).toBeCloseTo(0.07, 9);
  });

  it("空阶梯不放弃(延迟 0):触发那条买盘为空 → 挂起不成交;下一条有阶梯的更新照样成交", () => {
    const s0 = openCycle(cfg());
    const r1 = applyUpdate(s0, "down", ladder(0.09, []), T0 + 50_000);
    expect(r1.fill).toBeNull();
    expect(triggersOf(r1.state)).toHaveLength(1);
    const r2 = applyUpdate(r1.state, "down", book(0.08), T0 + 50_200);
    expect(r2.fill).toMatchObject({
      trigger_bid: 0.09,
      trigger_ts_ms: T0 + 50_000,
      exec_bid: 0.08,
    });
  });

  it("空阶梯不放弃(延迟 250ms):延迟到期那条买盘为空 → 继续挂起;再下一条有阶梯的更新成交", () => {
    const s0 = openCycle(cfg({ execDelayMs: 250 }));
    const r1 = applyUpdate(s0, "down", book(0.09), T0 + 100_000);
    const r2 = applyUpdate(r1.state, "down", ladder(0.08, []), T0 + 100_300);
    expect(r2.fill).toBeNull();
    expect(r2.state.down.fill).toBeNull();
    expect(r2.state.down.triggeredAtMs).toBe(T0 + 100_000);
    const r3 = applyUpdate(r2.state, "down", book(0.07), T0 + 100_400);
    expect(r3.fill).toMatchObject({ trigger_ts_ms: T0 + 100_000, exec_bid: 0.07 });
  });

  it("负滑点不 clamp:延迟期内买一反弹到 0.13 → 滑点 (0.10 − 0.13) × 20 = −0.6", () => {
    const s0 = openCycle(cfg({ execDelayMs: 250 }));
    const r1 = applyUpdate(s0, "down", book(0.1), T0 + 100_000);
    const r2 = applyUpdate(r1.state, "down", book(0.13), T0 + 100_300);
    expect(r2.fill!.avg_price).toBeCloseTo(0.13, 9);
    expect(r2.fill!.slippage_usd).toBeCloseTo((0.1 - 0.13) * 20, 9);
  });

  it("depth_at_bid 取与 bestBid 同价档的量:阶梯缺该档 → 0(不取 bids[0]);有该档 → 该档量", () => {
    const missing = ladder(0.1, [
      { price: 0.09, size: 300 },
      { price: 0.08, size: 100 },
    ]);
    const r1 = applyUpdate(openCycle(cfg()), "down", missing, T0 + 60_000);
    expect(r1.fill).toMatchObject({ depth_at_bid: 0, exec_bid: 0.1 });
    expect(r1.fill!.avg_price).toBeCloseTo(0.09, 9);

    const present = ladder(0.1, [
      { price: 0.1, size: 123 },
      { price: 0.09, size: 456 },
    ]);
    const r2 = applyUpdate(openCycle(cfg()), "down", present, T0 + 60_000);
    expect(r2.fill!.depth_at_bid).toBe(123);
  });
});

describe("settleFromFills($20 本金、止损 0.10、费率 0.07)", () => {
  const fillDown = {
    side: "down" as const, trigger_ts_ms: T0 + 200_000, trigger_bid: 0.1, exec_ts_ms: T0 + 200_000,
    exec_bid: 0.1, spread: 0.01, depth_at_bid: 500, shares_sold: 20, avg_price: 0.1, proceeds: 2,
    fee: 0.126, slippage_usd: 0, levels: 1, partial: false,
  };
  const fillUp = { ...fillDown, side: "up" as const, trigger_ts_ms: T0 + 250_000, exec_ts_ms: T0 + 250_000 };
  const base = { shares: 20, notional: 20, windowStartMs: T0 };

  it("loser_stopped:输方止损 +$2 毛利、净 +$1.874,赢方 20 股赎回 $20", () => {
    const r = settleFromFills({ ...base, fills: [fillDown], triggers: [{ side: "down", tsMs: T0 + 200_000 }] }, "up");
    expect(r.scenario).toBe("loser_stopped");
    expect(r.redeemUsd).toBe(20);
    expect(r.pnlGross).toBeCloseTo(2, 9);
    expect(r.pnlNet).toBeCloseTo(1.874, 9);
    expect(r.downSold).toBe(20);
    expect(r.flags).toEqual([]);
  });

  it("winner_stopped:止损打在赢方,持有的输方赎回 0,净 −$18.126", () => {
    const r = settleFromFills({ ...base, fills: [fillDown], triggers: [{ side: "down", tsMs: T0 + 200_000 }] }, "down");
    expect(r.scenario).toBe("winner_stopped");
    expect(r.redeemUsd).toBe(0);
    expect(r.pnlNet).toBeCloseTo(-18.126, 9);
  });

  it("both_stopped:两边各卖 20 股,净 −$16.252", () => {
    const r = settleFromFills(
      { ...base, fills: [fillDown, fillUp], triggers: [{ side: "down", tsMs: T0 + 200_000 }, { side: "up", tsMs: T0 + 250_000 }] },
      "up",
    );
    expect(r.scenario).toBe("both_stopped");
    expect(r.pnlGross).toBeCloseTo(-16, 9);
    expect(r.pnlNet).toBeCloseTo(-16.252, 9);
  });

  it("no_trigger:两边持有到结算,盈亏 0", () => {
    const r = settleFromFills({ ...base, fills: [], triggers: [] }, "down");
    expect(r.scenario).toBe("no_trigger");
    expect(r.pnlGross).toBe(0);
    expect(r.pnlNet).toBe(0);
    expect(r.redeemUsd).toBe(20);
  });

  it("标记:early_trigger(15 秒内)、partial、unfilled(触发但没成交);费未知 → pnlNet null", () => {
    const early = { ...fillDown, trigger_ts_ms: T0 + 5_000, partial: true, shares_sold: 10, proceeds: 1, fee: null };
    const r = settleFromFills(
      { ...base, fills: [early], triggers: [{ side: "down", tsMs: T0 + 5_000 }, { side: "up", tsMs: T0 + 290_000 }] },
      "up",
    );
    expect(r.flags.sort()).toEqual(["early_trigger", "partial", "unfilled"]);
    expect(r.feeUsd).toBeNull();
    expect(r.pnlNet).toBeNull();
    expect(r.pnlGross).toBeCloseTo(1 + 20 - 20, 9);
    // 结局按触发数分类,不看成交数:2 触发 1 成交仍是 both_stopped
    expect(r.scenario).toBe("both_stopped");
  });

  it("赢方部分卖出:剩下 10 股按 $1 赎回(不是全有或全无),结局 winner_stopped,标 partial", () => {
    const partialUp = { ...fillUp, shares_sold: 10, proceeds: 1, fee: 0.063, partial: true };
    const r = settleFromFills(
      { ...base, fills: [partialUp], triggers: [{ side: "up", tsMs: T0 + 250_000 }] },
      "up",
    );
    expect(r.redeemUsd).toBe(10);
    expect(r.upSold).toBe(10);
    expect(r.scenario).toBe("winner_stopped");
    expect(r.flags).toContain("partial");
  });
});

import { describe, expect, it } from "vitest";
import { aggregateCells, breakevenReversal, cellKey, equitySeries, type DailyRow } from "./stats";

const row = (over: Partial<DailyRow>): DailyRow => ({
  day: "2026-10-13", variant: "stop10_keep", coin: "btc", duration: "5m",
  n: 0, n_void: 0, n_no_trigger: 0, n_loser_stopped: 0, n_winner_stopped: 0, n_both_stopped: 0,
  n_fills: 0, n_fee_unknown: 0, n_unfilled_loss: 0, pnl_net_sum: 0, pnl_gross_sum: 0, fee_sum: 0, slippage_sum: 0,
  win_sum: 0, n_win: 0, loss_sum: 0, n_loss: 0, ...over,
});

describe("updown stats", () => {
  it("格子聚合:触发率、反转率(含 Wilson 区间)、均值、盈亏平衡", () => {
    const rows = [
      row({ n: 10, n_void: 1, n_no_trigger: 2, n_loser_stopped: 7, n_winner_stopped: 1, n_fills: 8, pnl_net_sum: 7 * 1.874 - 18.126, win_sum: 7 * 1.874, n_win: 7, loss_sum: -18.126, n_loss: 1, slippage_sum: 0.4, fee_sum: 1.0 }),
      row({ day: "2026-10-14", n: 5, n_loser_stopped: 5, n_fills: 5, pnl_net_sum: 5 * 1.874, win_sum: 5 * 1.874, n_win: 5 }),
    ];
    const [c] = aggregateCells(rows);
    expect(c.key).toBe(cellKey("stop10_keep", "btc", "5m"));
    expect(c.n).toBe(15);
    expect(c.nVoid).toBe(1);
    expect(c.nTrigger).toBe(13);
    expect(c.triggerRate).toBeCloseTo(13 / 15, 9);
    expect(c.reversals).toBe(1);
    expect(c.reversalRate).toBeCloseTo(1 / 13, 9);
    expect(c.reversalLo).toBeGreaterThanOrEqual(0);
    expect(c.reversalHi).toBeLessThanOrEqual(1);
    expect(c.avgPnl).toBeCloseTo((12 * 1.874 - 18.126) / 15, 9);
    expect(c.avgSlippage).toBeCloseTo(0.4 / 13, 9);
    expect(c.avgWin).toBeCloseTo(1.874, 9);
    expect(c.avgLoss).toBeCloseTo(18.126, 9);
    expect(c.breakeven).toBeCloseTo(1.874 / (1.874 + 18.126), 9);
    // 四种结局计数原样露出(日汇总按结局标签计,与 n 一起恰好划分)。
    expect(c).toMatchObject({ nNoTrigger: 2, nLoserStopped: 12, nWinnerStopped: 1, nBothStopped: 0 });
  });

  it("未成交的反转轮不计反转:winner_stopped=2 其中 1 轮 unfilled → reversals=1", () => {
    const [c] = aggregateCells([row({ n: 4, n_loser_stopped: 2, n_winner_stopped: 2, n_unfilled_loss: 1, n_fills: 3 })]);
    expect(c.nTrigger).toBe(4);
    expect(c.reversals).toBe(1);
    expect(c.nUnfilledLoss).toBe(1);
    expect(c.reversalRate).toBeCloseTo(0.25, 9);
    // 结局计数按标签记:未成交的那轮仍算 winner_stopped,只是不计反转。
    expect(c).toMatchObject({ nNoTrigger: 0, nLoserStopped: 2, nWinnerStopped: 2, nBothStopped: 0 });
  });

  it("按变体汇总把 16 个市场类型折成一行;空样本的率为 null", () => {
    const rows = [row({ n: 1, n_loser_stopped: 1 }), row({ coin: "eth", duration: "15m", n: 2, n_no_trigger: 2 })];
    const byVariant = aggregateCells(rows, "variant");
    expect(byVariant).toHaveLength(1);
    expect(byVariant[0]).toMatchObject({ coin: null, duration: null, n: 3, nTrigger: 1 });
    expect(byVariant[0]).toMatchObject({ nNoTrigger: 2, nLoserStopped: 1, nWinnerStopped: 0, nBothStopped: 0 });
    const empty = aggregateCells([row({ n: 0 })])[0];
    expect(empty.triggerRate).toBeNull();
    expect(empty.reversalRate).toBeNull();
    expect(empty.breakeven).toBeNull();
  });

  it("四种结局计数跨日累加;按变体汇总把各格加总", () => {
    const rows = [
      row({ n: 4, n_no_trigger: 1, n_loser_stopped: 1, n_winner_stopped: 1, n_both_stopped: 1 }),
      row({ day: "2026-10-14", n: 3, n_no_trigger: 2, n_both_stopped: 1 }),
      row({ coin: "eth", n: 2, n_loser_stopped: 2 }),
    ];
    const btc = aggregateCells(rows).find((c) => c.coin === "btc")!;
    expect(btc).toMatchObject({ n: 7, nNoTrigger: 3, nLoserStopped: 1, nWinnerStopped: 1, nBothStopped: 2 });
    const [total] = aggregateCells(rows, "variant");
    expect(total).toMatchObject({ n: 9, nNoTrigger: 3, nLoserStopped: 3, nWinnerStopped: 1, nBothStopped: 2 });
  });

  it("净值曲线按日累计", () => {
    const m = equitySeries([
      row({ day: "2026-10-14", pnl_net_sum: -3 }),
      row({ day: "2026-10-13", pnl_net_sum: 5 }),
      row({ coin: "eth", day: "2026-10-13", pnl_net_sum: 1 }),
    ]);
    expect(m.get(cellKey("stop10_keep", "btc", "5m"))).toEqual([
      { day: "2026-10-13", cum: 5 },
      { day: "2026-10-14", cum: 2 },
    ]);
    expect(m.get(cellKey("stop10_keep", "eth", "5m"))).toEqual([{ day: "2026-10-13", cum: 1 }]);
  });

  it("breakevenReversal:缺一边或非正 → null", () => {
    expect(breakevenReversal(1.874, 18.126)).toBeCloseTo(0.0937, 4);
    expect(breakevenReversal(null, 18)).toBeNull();
    expect(breakevenReversal(0, 18)).toBeNull();
  });
});

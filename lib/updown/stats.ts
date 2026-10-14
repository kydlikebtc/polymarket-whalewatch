import { wilsonInterval } from "../outcomeStats";
import type { Duration, Scenario } from "./types";

/** updown_daily 一行(列名原样)。 */
export interface DailyRow {
  day: string;
  variant: string;
  coin: string;
  duration: Duration;
  n: number;
  n_void: number;
  n_no_trigger: number;
  n_loser_stopped: number;
  n_winner_stopped: number;
  n_both_stopped: number;
  n_fills: number;
  n_fee_unknown: number;
  /** 亏损结局(winner_stopped / both_stopped)里赢方始终未成交的轮数:不计反转、不进亏损均值。 */
  n_unfilled_loss: number;
  pnl_net_sum: number;
  pnl_gross_sum: number;
  fee_sum: number;
  slippage_sum: number;
  win_sum: number;
  n_win: number;
  loss_sum: number;
  n_loss: number;
}

export interface CellStats {
  key: string;
  variant: string;
  coin: string | null;
  duration: Duration | null;
  n: number;
  nVoid: number;
  nTrigger: number;
  /** = winner_stopped + both_stopped − 其中未成交的轮。 */
  reversals: number;
  nUnfilledLoss: number;
  /** 四种结局各自的轮数:日汇总按结局标签计,与 n 恰好划分(/updown 详情弹窗的结局分布)。 */
  nNoTrigger: number;
  nLoserStopped: number;
  nWinnerStopped: number;
  nBothStopped: number;
  triggerRate: number | null;
  reversalRate: number | null;
  reversalLo: number | null;
  reversalHi: number | null;
  pnlNet: number;
  pnlGross: number;
  fee: number;
  avgPnl: number | null;
  /** 每笔成交的平均滑点(美元)。 */
  avgSlippage: number | null;
  avgWin: number | null;
  /** 正数:平均一次反转亏多少。 */
  avgLoss: number | null;
  breakeven: number | null;
}

export const cellKey = (variant: string, coin: string | null, duration: Duration | null): string =>
  `${variant}|${coin ?? "*"}|${duration ?? "*"}`;

/** 盈亏平衡反转率 = 平均单次盈利 / (平均盈利 + 平均亏损);任一边缺失或非正 → null。 */
export function breakevenReversal(avgWin: number | null, avgLoss: number | null): number | null {
  if (avgWin == null || avgLoss == null || avgWin <= 0 || avgLoss <= 0) return null;
  return avgWin / (avgWin + avgLoss);
}

interface Acc {
  variant: string;
  coin: string | null;
  duration: Duration | null;
  n: number;
  nVoid: number;
  noTrigger: number;
  loser: number;
  winner: number;
  both: number;
  unfilledLoss: number;
  fills: number;
  pnlNet: number;
  pnlGross: number;
  fee: number;
  slip: number;
  win: number;
  nWin: number;
  loss: number;
  nLoss: number;
}

export function aggregateCells(rows: DailyRow[], by: "cell" | "variant" = "cell"): CellStats[] {
  const acc = new Map<string, Acc>();
  for (const r of rows) {
    const coin = by === "cell" ? r.coin : null;
    const duration = by === "cell" ? r.duration : null;
    const key = cellKey(r.variant, coin, duration);
    const a = acc.get(key) ?? {
      variant: r.variant, coin, duration, n: 0, nVoid: 0, noTrigger: 0, loser: 0, winner: 0, both: 0,
      unfilledLoss: 0, fills: 0, pnlNet: 0, pnlGross: 0, fee: 0, slip: 0, win: 0, nWin: 0, loss: 0, nLoss: 0,
    };
    a.n += r.n;
    a.nVoid += r.n_void;
    a.noTrigger += r.n_no_trigger;
    a.loser += r.n_loser_stopped;
    a.winner += r.n_winner_stopped;
    a.both += r.n_both_stopped;
    a.unfilledLoss += r.n_unfilled_loss;
    a.fills += r.n_fills;
    a.pnlNet += r.pnl_net_sum;
    a.pnlGross += r.pnl_gross_sum;
    a.fee += r.fee_sum;
    a.slip += r.slippage_sum;
    a.win += r.win_sum;
    a.nWin += r.n_win;
    a.loss += r.loss_sum;
    a.nLoss += r.n_loss;
    acc.set(key, a);
  }
  return [...acc.entries()].map(([key, a]) => {
    const nTrigger = a.n - a.noTrigger;
    const reversals = Math.max(0, a.winner + a.both - a.unfilledLoss);
    const ci = nTrigger > 0 ? wilsonInterval(reversals, nTrigger) : null;
    const avgWin = a.nWin > 0 ? a.win / a.nWin : null;
    const avgLoss = a.nLoss > 0 ? -a.loss / a.nLoss : null;
    return {
      key,
      variant: a.variant,
      coin: a.coin,
      duration: a.duration,
      n: a.n,
      nVoid: a.nVoid,
      nTrigger,
      reversals,
      nUnfilledLoss: a.unfilledLoss,
      nNoTrigger: a.noTrigger,
      nLoserStopped: a.loser,
      nWinnerStopped: a.winner,
      nBothStopped: a.both,
      triggerRate: a.n > 0 ? nTrigger / a.n : null,
      reversalRate: nTrigger > 0 ? reversals / nTrigger : null,
      reversalLo: ci?.lo ?? null,
      reversalHi: ci?.hi ?? null,
      pnlNet: a.pnlNet,
      pnlGross: a.pnlGross,
      fee: a.fee,
      avgPnl: a.n > 0 ? a.pnlNet / a.n : null,
      avgSlippage: a.fills > 0 ? a.slip / a.fills : null,
      avgWin,
      avgLoss,
      breakeven: breakevenReversal(avgWin, avgLoss),
    };
  });
}

/** 按日累计净盈亏,键 = cellKey(variant, coin, duration)。 */
export function equitySeries(rows: DailyRow[]): Map<string, { day: string; cum: number }[]> {
  const byKey = new Map<string, DailyRow[]>();
  for (const r of rows) {
    const k = cellKey(r.variant, r.coin, r.duration);
    byKey.set(k, [...(byKey.get(k) ?? []), r]);
  }
  const out = new Map<string, { day: string; cum: number }[]>();
  for (const [k, list] of byKey) {
    let cum = 0;
    out.set(
      k,
      [...list]
        .sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0))
        .map((r) => {
          cum += r.pnl_net_sum;
          return { day: r.day, cum };
        }),
    );
  }
  return out;
}

/** 止损时点分布的桶数(固定):5m 每桶 30 秒、15m 每桶 90 秒。 */
export const TIMING_BUCKET_COUNT = 10;

/**
 * 进止损时点分布的一轮。read.ts 的 SQL 只取这几列(不读 fills / triggers JSON);
 * winnerSold = 该轮赢方卖出的股数(市场 winner 那一边的 up_sold / down_sold)。
 */
export interface TimingRow {
  triggerOffsetSec: number | null;
  scenario: Scenario | null;
  status: string;
  /** null = 费率未知:按毛利计,与日汇总 pnl_net_sum 同口径。 */
  pnlNet: number | null;
  pnlGross: number | null;
  winnerSold: number;
}

export interface TimingBucket {
  /** 桶覆盖的窗口内秒数 [from, to)。 */
  from: number;
  to: number;
  /** 首个止损触发落在本桶、已结算的轮数(= 三种结局之和)。 */
  n: number;
  loserStopped: number;
  winnerStopped: number;
  bothStopped: number;
  /** 赢方被卖出的轮数:与 aggregateCells 的 reversals(winner + both − 未成交亏损)同一判据。 */
  reversals: number;
  /** reversals / n;n = 0 时为 null。 */
  reversalRate: number | null;
  /** 本桶净盈亏合计(费未知的轮按毛利,同日汇总)。 */
  pnlNet: number;
}

const TRIGGERED: readonly Scenario[] = ["loser_stopped", "winner_stopped", "both_stopped"];

/**
 * 止损时点分布:已结算且触发的轮按首个止损触发在窗口内的秒数(trigger_offset_sec)分进 10 个等宽桶。
 * offset ≥ durationSec 归末桶、< 0 归首桶(都不该出现,出现也不丢轮)。反转与日汇总同一判据:
 * 结局是 winner_stopped / both_stopped 且赢方真的卖出了(赢方始终未成交的轮盈亏与持有到结算相同,不计反转;
 * 赢方卖出、输方触发未成交的 both_stopped 带 unfilled 标记,但仍是反转 —— 所以不能按 flags 判)。
 * 偏移非空而结局不是三种触发结局之一的脏行不进分布,保证堆叠三段之和恒等于 n。durationSec ≤ 0 → []。
 */
export function triggerTimingBuckets(rows: readonly TimingRow[], durationSec: number): TimingBucket[] {
  if (!(durationSec > 0)) return [];
  const width = durationSec / TIMING_BUCKET_COUNT;
  const items = rows.flatMap((r) => {
    const offset = r.triggerOffsetSec;
    if (r.status !== "settled" || offset == null || !Number.isFinite(offset)) return [];
    if (r.scenario == null || !TRIGGERED.includes(r.scenario)) return [];
    return [
      {
        bucket: Math.min(TIMING_BUCKET_COUNT - 1, Math.max(0, Math.floor(offset / width))),
        scenario: r.scenario,
        reversal: (r.scenario === "winner_stopped" || r.scenario === "both_stopped") && r.winnerSold > 0,
        pnl: r.pnlNet ?? r.pnlGross ?? 0,
      },
    ];
  });
  return Array.from({ length: TIMING_BUCKET_COUNT }, (_, i) => {
    const inBucket = items.filter((x) => x.bucket === i);
    const n = inBucket.length;
    const reversals = inBucket.filter((x) => x.reversal).length;
    const count = (s: Scenario) => inBucket.filter((x) => x.scenario === s).length;
    return {
      from: i * width,
      to: (i + 1) * width,
      n,
      loserStopped: count("loser_stopped"),
      winnerStopped: count("winner_stopped"),
      bothStopped: count("both_stopped"),
      reversals,
      reversalRate: n > 0 ? reversals / n : null,
      pnlNet: inBucket.reduce((a, x) => a + x.pnl, 0),
    };
  });
}

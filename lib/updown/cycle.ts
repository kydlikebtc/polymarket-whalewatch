import type { AssetBook } from "./bookState";
import { simulateBookSell } from "./fill";
import type { FeeInfo, Fill, Scenario, Side, Trigger, Variant } from "./types";

/** 窗口开始 15 秒内触发 → early_trigger(开盘薄盘口可能是噪音,统计默认包含、页面可筛)。 */
export const EARLY_TRIGGER_MS = 15_000;

export interface CycleConfig {
  variant: Variant;
  notional: number;
  execDelayMs: number;
  windowStartMs: number;
  windowEndMs: number;
  fee: FeeInfo;
}

export interface SideState {
  armed: boolean;
  triggeredAtMs: number | null;
  triggerBid: number | null;
  fill: Fill | null;
  lastBook: AssetBook | null;
}

export interface CycleState {
  cfg: CycleConfig;
  /** 拆分:$N 换 N 股 Up + N 股 Down。 */
  shares: number;
  up: SideState;
  down: SideState;
  firstTrigger: Side | null;
}

const freshSide = (): SideState => ({
  armed: true,
  triggeredAtMs: null,
  triggerBid: null,
  fill: null,
  lastBook: null,
});

export function openCycle(cfg: CycleConfig): CycleState {
  return { cfg, shares: cfg.notional, up: freshSide(), down: freshSide(), firstTrigger: null };
}

const other = (s: Side): Side => (s === "up" ? "down" : "up");

/** 按 book 的买盘把该边剩余份额全部市价卖出;没有买盘就保持挂起(等下一条)。 */
function execute(state: CycleState, side: Side, book: AssetBook, tsMs: number): CycleState {
  const s = state[side];
  const sell = simulateBookSell(book.bids, state.shares, state.cfg.fee);
  if (!sell) return { ...state, [side]: { ...s, lastBook: book } };
  const fill: Fill = {
    side,
    trigger_ts_ms: s.triggeredAtMs ?? tsMs,
    trigger_bid: s.triggerBid ?? (book.bestBid ?? sell.avgPrice),
    exec_ts_ms: tsMs,
    exec_bid: book.bestBid,
    spread: book.bestAsk != null && book.bestBid != null ? book.bestAsk - book.bestBid : null,
    depth_at_bid:
      book.bestBid == null
        ? 0
        : (book.bids.find((l) => Math.abs(l.price - (book.bestBid as number)) < 1e-9)?.size ?? 0),
    shares_sold: sell.sharesSold,
    avg_price: sell.avgPrice,
    proceeds: sell.proceeds,
    fee: sell.fee,
    slippage_usd: (state.cfg.variant.stopPrice - sell.avgPrice) * sell.sharesSold,
    levels: sell.levels,
    partial: sell.partial,
  };
  return { ...state, [side]: { ...s, armed: false, fill, lastBook: book } };
}

export interface UpdateResult {
  state: CycleState;
  fill: Fill | null;
}

/**
 * 一条盘口更新进来。顺序:记最后盘口 → 已成交则忽略 → 未触发则看买一是否 ≤ 止损价
 * (严格 ≤,只看 bestBid)→ 触发后等 execDelayMs 再按当时阶梯成交。
 * 窗口外([T0, T1) 之外)的更新一律忽略:止损只在窗口内挂着。
 */
export function applyUpdate(
  state: CycleState,
  side: Side,
  book: AssetBook,
  tsMs: number,
): UpdateResult {
  const { windowStartMs, windowEndMs, execDelayMs, variant } = state.cfg;
  if (tsMs < windowStartMs || tsMs >= windowEndMs) return { state, fill: null };
  let next: CycleState = { ...state, [side]: { ...state[side], lastBook: book } };
  const s = next[side];
  if (s.fill) return { state: next, fill: null };
  if (s.triggeredAtMs == null) {
    if (!s.armed) return { state: next, fill: null };
    if (book.bestBid == null || book.bestBid > variant.stopPrice + 1e-9) {
      return { state: next, fill: null };
    }
    next = {
      ...next,
      [side]: { ...s, triggeredAtMs: tsMs, triggerBid: book.bestBid },
      firstTrigger: next.firstTrigger ?? side,
    };
    if (variant.policy === "cancel" && state.firstTrigger == null) {
      const o = other(side);
      next = { ...next, [o]: { ...next[o], armed: false } };
    }
    if (execDelayMs > 0) return { state: next, fill: null };
  }
  const t = next[side];
  if (tsMs < (t.triggeredAtMs as number) + execDelayMs) return { state: next, fill: null };
  const executed = execute(next, side, book, tsMs);
  return { state: executed, fill: executed[side].fill };
}

/** 窗口结束:挂起未执行的触发按最后已知盘口成交(无盘口则不卖),两边撤销。 */
export function closeCycle(state: CycleState, tsMs: number): { state: CycleState; fills: Fill[] } {
  let next = state;
  const fills: Fill[] = [];
  for (const side of ["up", "down"] as const) {
    const s = next[side];
    if (s.triggeredAtMs != null && !s.fill && s.lastBook) {
      const ex = execute(next, side, s.lastBook, tsMs);
      if (ex[side].fill) {
        next = ex;
        fills.push(ex[side].fill as Fill);
      }
    }
    next = { ...next, [side]: { ...next[side], armed: false } };
  }
  return { state: next, fills };
}

export function triggersOf(state: CycleState): Trigger[] {
  return (["up", "down"] as const)
    .filter((s) => state[s].triggeredAtMs != null)
    .map((s) => ({ side: s, tsMs: state[s].triggeredAtMs as number }))
    .sort((a, b) => a.tsMs - b.tsMs);
}

export function fillsOf(state: CycleState): Fill[] {
  return (["up", "down"] as const)
    .map((s) => state[s].fill)
    .filter((f): f is Fill => f != null)
    .sort((a, b) => a.exec_ts_ms - b.exec_ts_ms);
}

export interface SettleInput {
  shares: number;
  notional: number;
  fills: Fill[];
  triggers: Trigger[];
  windowStartMs: number;
}

export interface CycleResult {
  fills: Fill[];
  triggers: Trigger[];
  upSold: number;
  downSold: number;
  proceeds: number;
  feeUsd: number | null;
  slippageUsd: number;
  redeemUsd: number;
  pnlGross: number;
  pnlNet: number | null;
  scenario: Scenario;
  flags: string[];
}

/**
 * 结算:赢方剩余份额每股 $1,输方 $0。只依赖落库字段(fills/triggers/shares/notional),
 * 引擎重启后照样能从 updown_cycles 行结算,不依赖内存状态。
 */
export function settleFromFills(input: SettleInput, winner: Side): CycleResult {
  const sold = (side: Side) =>
    input.fills.filter((f) => f.side === side).reduce((a, f) => a + f.shares_sold, 0);
  const upSold = sold("up");
  const downSold = sold("down");
  const proceeds = input.fills.reduce((a, f) => a + f.proceeds, 0);
  const feeUsd = input.fills.reduce<number | null>(
    (a, f) => (a == null || f.fee == null ? null : a + f.fee),
    0,
  );
  const slippageUsd = input.fills.reduce((a, f) => a + f.slippage_usd, 0);
  const redeemUsd = Math.max(0, input.shares - (winner === "up" ? upSold : downSold));
  const pnlGross = proceeds + redeemUsd - input.notional;
  const pnlNet = feeUsd == null ? null : pnlGross - feeUsd;
  const t = input.triggers;
  const scenario: Scenario =
    t.length === 0
      ? "no_trigger"
      : t.length >= 2
        ? "both_stopped"
        : t[0].side === winner
          ? "winner_stopped"
          : "loser_stopped";
  const flags: string[] = [];
  if (t.some((x) => x.tsMs - input.windowStartMs < EARLY_TRIGGER_MS)) flags.push("early_trigger");
  if (input.fills.some((f) => f.partial)) flags.push("partial");
  if (t.length > input.fills.length) flags.push("unfilled");
  return {
    fills: input.fills,
    triggers: t,
    upSold,
    downSold,
    proceeds,
    feeUsd,
    slippageUsd,
    redeemUsd,
    pnlGross,
    pnlNet,
    scenario,
    flags,
  };
}

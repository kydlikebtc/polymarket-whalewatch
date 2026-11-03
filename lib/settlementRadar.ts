import type { DB } from "./db";
import type { PendingPublishedSignal } from "./recordFeed";
import { strategyCode } from "./strategyCodes";
import type {
  ResolutionBatch,
  ResolutionPhase,
  ResolutionState,
} from "./resolutions";

// 结算雷达(2026-11-03):/record 上「已发布、还没结算的信号,市场走到 UMA
// 结算的哪一步」。两个列表:
//   - 即将结算:提议在挑战期内(含重新提议),按预计结算时间排;
//   - 争议中:提议被质疑、等重新提议,或已交 UMA 投票。
//
// **只展示,不改战绩。** 信号的结算回填仍只走 follow 结算段(gamma 判据);
// 雷达上「上游已结算」的市场也只是计数,不回填任何一行。
//
// 本模块是纯组装 + 本地读;打上游的只有 lib/resolutions,路由负责把两边接起来。

/** 一次最多查多少个市场(每个市场 1 个上游请求,缓存命中不算)。 */
export const RADAR_MAX_MARKETS = 60;

/** 提议(或终局)与本站信号押的那边比:同向、反向、五五开,或几档押了不同边。 */
export type Alignment = "with" | "against" | "split" | "mixed";

export interface RadarSignalGroup {
  outcome: string;
  /** 在这个结果上发过信号的档位名(中文展示名,运营可改)。 */
  strategies: string[];
  /**
   * 同序的对外档位码(lib/strategyCodes,与 strategies 一一对应;运营手工建、
   * 未登记码的档为 null)。2026-11-03 起本路由进对外契约,认档用它,不用名字。
   */
  codes: (string | null)[];
}

export interface RadarRow {
  conditionId: string;
  title: string;
  phase: ResolutionPhase;
  status: string;
  /** 提议(或终局)落在的结果下标;五五开或读不出时 null。 */
  verdictIndex: 0 | 1 | null;
  verdictSplit: boolean;
  /** 结果名;本地没缓存结果名时 null(页面退回「第 N 个结果」)。 */
  verdictLabel: string | null;
  alignment: Alignment | null;
  contested: boolean;
  extendedReview: boolean;
  expectedAt: number | null;
  updatedAt: number | null;
  signals: RadarSignalGroup[];
}

export interface SettlementRadar {
  updatedAt: number;
  /** 有已发布未结算信号的市场数(去重),含超出上限没查的。 */
  pendingMarkets: number;
  /** 这次查了几个。 */
  checkedMarkets: number;
  counts: Record<ResolutionPhase | "missing" | "failed", number>;
  upcoming: RadarRow[];
  contested: RadarRow[];
}

/** 本地 gamma 缓存里雷达要用的三样:结果名、结束时间、是否已关。 */
export interface CachedMarketBits {
  outcomes: string[] | null;
  endDate: string | null;
  closed: boolean;
  /** gamma 的 UMA 状态有值(提议过 / 争议 / 已结算)。 */
  umaActive: boolean;
}

/**
 * 读 market_meta 缓存,**不打 gamma**。结果名不会变,所以不管缓存新旧都用;
 * 缺行就缺,页面退回「第 N 个结果」。
 */
export function readCachedMarketBits(
  db: DB,
  conditionIds: string[],
): Map<string, CachedMarketBits> {
  const sel = db.prepare(
    "SELECT meta_json FROM market_meta WHERE condition_id = ?",
  );
  const out = new Map<string, CachedMarketBits>();
  for (const cid of conditionIds) {
    const row = sel.get(cid) as { meta_json: string } | undefined;
    if (!row) continue;
    try {
      const m = JSON.parse(row.meta_json) as Record<string, unknown>;
      const outcomes = Array.isArray(m.outcomes)
        ? (m.outcomes as unknown[]).map(String)
        : null;
      out.set(cid.toLowerCase(), {
        outcomes: outcomes && outcomes.length >= 2 ? outcomes : null,
        endDate: typeof m.endDate === "string" ? m.endDate : null,
        closed: m.closed === true,
        umaActive: m.umaDisputed === true || m.umaDisputed === false,
      });
    } catch {
      // 坏行当没有缓存。
    }
  }
  return out;
}

interface PendingMarket {
  conditionId: string; // 小写
  title: string;
  firstEmittedAt: number;
  signals: PendingPublishedSignal[];
}

/** 按市场归并待结算信号,保持「最早发出」的顺序。 */
export function groupPendingByMarket(
  signals: PendingPublishedSignal[],
): PendingMarket[] {
  const byCid = new Map<string, PendingMarket>();
  for (const s of signals) {
    const cid = s.conditionId.toLowerCase();
    let m = byCid.get(cid);
    if (!m) {
      m = {
        conditionId: cid,
        title: s.title,
        firstEmittedAt: s.emittedAt,
        signals: [],
      };
      byCid.set(cid, m);
    }
    if (!m.title && s.title) m.title = s.title;
    m.firstEmittedAt = Math.min(m.firstEmittedAt, s.emittedAt);
    m.signals.push(s);
  }
  return [...byCid.values()].sort(
    (a, b) =>
      a.firstEmittedAt - b.firstEmittedAt ||
      a.conditionId.localeCompare(b.conditionId),
  );
}

/**
 * 超过上限时先查谁:本地缓存显示已过结束时间、已关、或 gamma 已有 UMA 动态的
 * 市场优先(最可能在结算流程里),其余按信号发出先后。都是本地读,零上游。
 */
export function pickMarketsToCheck(
  markets: PendingMarket[],
  bits: Map<string, CachedMarketBits>,
  nowSec: number,
  max: number = RADAR_MAX_MARKETS,
): PendingMarket[] {
  const due = (m: PendingMarket): boolean => {
    const b = bits.get(m.conditionId);
    if (!b) return false;
    const end = b.endDate ? Date.parse(b.endDate) : NaN;
    return (
      b.closed || b.umaActive || (Number.isFinite(end) && end <= nowSec * 1000)
    );
  };
  // 稳定排序:同一档内保持 groupPendingByMarket 的先后。
  const ranked = markets
    .map((m, i) => ({ m, i, due: due(m) }))
    .sort((a, b) => Number(b.due) - Number(a.due) || a.i - b.i);
  return ranked.slice(0, max).map((x) => x.m);
}

function signalIndex(
  s: PendingPublishedSignal,
  outcomes: string[] | null,
): number | null {
  if (s.outcomeIndex === 0 || s.outcomeIndex === 1) return s.outcomeIndex;
  if (outcomes) {
    const i = outcomes.indexOf(s.outcome);
    if (i === 0 || i === 1) return i;
  }
  return null;
}

function alignmentOf(
  state: ResolutionState,
  signals: PendingPublishedSignal[],
  outcomes: string[] | null,
): Alignment | null {
  const v = state.verdict;
  if (!v) return null;
  if (v.kind === "split") return "split";
  const known = signals
    .map((s) => signalIndex(s, outcomes))
    .filter((i): i is number => i != null);
  if (known.length === 0) return null;
  if (known.every((i) => i === v.index)) return "with";
  if (known.every((i) => i !== v.index)) return "against";
  return "mixed";
}

function verdictLabel(
  state: ResolutionState,
  signals: PendingPublishedSignal[],
  outcomes: string[] | null,
): string | null {
  const v = state.verdict;
  if (!v || v.kind !== "outcome") return null;
  if (outcomes) return outcomes[v.index] ?? null;
  // 没有缓存的结果名时,本站信号自己带着它押的那一边的名字。
  const hit = signals.find((s) => s.outcomeIndex === v.index);
  return hit ? hit.outcome : null;
}

function groupSignals(signals: PendingPublishedSignal[]): RadarSignalGroup[] {
  const byOutcome = new Map<string, Set<string>>();
  for (const s of signals) {
    const set = byOutcome.get(s.outcome) ?? new Set<string>();
    set.add(s.strategy);
    byOutcome.set(s.outcome, set);
  }
  return [...byOutcome.entries()].map(([outcome, set]) => ({
    outcome,
    strategies: [...set],
    codes: [...set].map(strategyCode),
  }));
}

const emptyCounts = (): SettlementRadar["counts"] => ({
  pending: 0,
  proposed: 0,
  challenged: 0,
  disputed: 0,
  resolved: 0,
  unknown: 0,
  missing: 0,
  failed: 0,
});

/** 纯组装:待结算市场 × 结算进度 × 本地结果名 → 两个列表与计数。 */
export function composeSettlementRadar(input: {
  pendingMarkets: number;
  checked: PendingMarket[];
  batch: ResolutionBatch;
  bits: Map<string, CachedMarketBits>;
  nowSec: number;
}): SettlementRadar {
  const counts = emptyCounts();
  const failed = new Set(input.batch.failed.map((c) => c.toLowerCase()));
  const upcoming: RadarRow[] = [];
  const contested: RadarRow[] = [];
  for (const m of input.checked) {
    if (failed.has(m.conditionId)) {
      counts.failed++;
      continue;
    }
    const state = input.batch.states.get(m.conditionId);
    if (state == null) {
      counts.missing++;
      continue;
    }
    counts[state.phase]++;
    if (
      state.phase !== "proposed" &&
      state.phase !== "challenged" &&
      state.phase !== "disputed"
    ) {
      continue;
    }
    const outcomes = input.bits.get(m.conditionId)?.outcomes ?? null;
    const row: RadarRow = {
      conditionId: m.conditionId,
      title: m.title,
      phase: state.phase,
      status: state.status,
      verdictIndex:
        state.verdict?.kind === "outcome" ? state.verdict.index : null,
      verdictSplit: state.verdict?.kind === "split",
      verdictLabel: verdictLabel(state, m.signals, outcomes),
      alignment: alignmentOf(state, m.signals, outcomes),
      contested: state.contested,
      extendedReview: state.extendedReview,
      expectedAt: state.expectedAt,
      updatedAt: state.updatedAt,
      signals: groupSignals(m.signals),
    };
    (state.phase === "proposed" ? upcoming : contested).push(row);
  }
  const nullsLast = (v: number | null) => v ?? Number.POSITIVE_INFINITY;
  upcoming.sort(
    (a, b) =>
      nullsLast(a.expectedAt) - nullsLast(b.expectedAt) ||
      nullsLast(a.updatedAt) - nullsLast(b.updatedAt),
  );
  // 已交 UMA 投票的排前面;同一阶段里最近有动静的在前。
  contested.sort(
    (a, b) =>
      Number(b.phase === "disputed") - Number(a.phase === "disputed") ||
      (b.updatedAt ?? 0) - (a.updatedAt ?? 0),
  );
  return {
    updatedAt: input.nowSec,
    pendingMarkets: input.pendingMarkets,
    checkedMarkets: input.checked.length,
    counts,
    upcoming,
    contested,
  };
}

import type {
  CandidateWallet,
  Detector,
  FollowCandidate,
  FollowSourceKind,
  StrategyParams,
} from "./followCandidate";
import { detectCohortFollowCandidates } from "./sourceCohortFollow";
import { detectConsensusCandidates } from "./sourceConsensus";
import { detectHeavyCandidates } from "./sourceHeavy";
import { detectLopsidedCandidates } from "./sourceLopsided";
import { detectResolvedCandidates } from "./sourceResolved";
import {
  detectEarlyWinnerCandidates,
  detectLoneWolfCandidates,
} from "./sourceWallet";

/**
 * 信号共振(第五批,设计 docs/plans/2026-09-23-strategy-tiers-batch5-design.md
 * §3.1):同一市场同一边,被 ≥minFamilies 个**不同检测族**、≥minDistinctWallets
 * 个**不同钱包**先后看多。
 *
 * 为什么在这里用冻结的参考参数把各族 detector 重跑一遍,而不是读
 * strategy_signals / follow_positions:那两张表只记「过了各档护栏、真的开了仓」
 * 的信号,被 maxPrice / 偏离护栏 / 取价失败拦下的信号不落库,读库会系统性漏计。
 * 也不读「其它已启用档各自的阈值」:同族多档阈值不同,信哪一档没有唯一答案。
 * 参考参数 = 各族最宽松的正向档;反向档、「逆势少数边」(side=minor 的对照)、
 * 共振自身都不计票。
 *
 * 为什么要「不同钱包」:同一钱包的一笔 $50k、评分 90 的单会同时触发巨鲸与
 * 高分独狼,那是一个人说了两遍,不是两个来源的共振。
 *
 * 各族 detector 直接从各自文件导入(不经 followCandidate 的 DETECTORS),
 * 否则 followCandidate → sourceConfluence → followCandidate 会形成运行时环。
 */
export interface ConfluenceRef {
  kind: FollowSourceKind;
  detect: Detector;
  params: Partial<StrategyParams>;
}

/** 子检测回看整个 6h 窗口;共振自身的新鲜度由成立时刻单独判断。 */
const LOOKBACK_SEC = 6 * 3600;

export const CONFLUENCE_REFERENCE: readonly ConfluenceRef[] = [
  // 激进
  {
    kind: "consensus",
    detect: detectConsensusCandidates,
    params: { minWallets: 2, minPerWalletUsd: 5000 },
  },
  // 巨鲸
  {
    kind: "heavy",
    detect: detectHeavyCandidates,
    params: { minSingleFillUsd: 50000 },
  },
  // 一边倒分歧(只跟主导边;逆势少数边是对照档,不计票)
  {
    kind: "lopsided",
    detect: detectLopsidedCandidates,
    params: { minTiltPct: 0.7, side: "lead" },
  },
  // 分歧解除(无可调阈值)
  { kind: "resolved", detect: detectResolvedCandidates, params: {} },
  // 高分独狼
  {
    kind: "lone_wolf",
    detect: detectLoneWolfCandidates,
    params: { minWalletScore: 90, minNetUsd: 10000 },
  },
  // 早期赢家跟投
  {
    kind: "early_winner",
    detect: detectEarlyWinnerCandidates,
    params: { minNetUsd: 5000 },
  },
  // 同批新钱包(门槛缺省 = DEFAULT_COHORT)
  { kind: "cohort_follow", detect: detectCohortFollowCandidates, params: {} },
];

const refParams = (
  base: StrategyParams,
  ref: ConfluenceRef,
): StrategyParams => ({
  id: base.id,
  source: ref.kind,
  sizeUsd: base.sizeUsd,
  exitRule: base.exitRule,
  maxEntryDeviationCents: base.maxEntryDeviationCents,
  maxPrice: base.maxPrice,
  freshSec: LOOKBACK_SEC,
  side: "lead",
  reverse: false,
  ...ref.params,
});

export function makeConfluenceDetector(
  refs: readonly ConfluenceRef[],
): Detector {
  return (trades, params, ctx) => {
    const minFamilies = params.minFamilies ?? 2;
    const minDistinctWallets = params.minDistinctWallets ?? 2;
    // (cid|outcome) → 族 → 该族最早的候选
    const hits = new Map<string, Map<FollowSourceKind, FollowCandidate>>();
    for (const ref of refs) {
      let cands: FollowCandidate[];
      try {
        cands = ref.detect(trades, refParams(params, ref), ctx);
      } catch (e) {
        console.warn(
          `[follow] strategy ${params.id} (confluence) 子检测 ${ref.kind} 抛错,本轮视为未命中:`,
          e,
        );
        continue;
      }
      for (const c of cands) {
        const key = `${c.conditionId}|${c.outcome}`;
        const fam =
          hits.get(key) ?? new Map<FollowSourceKind, FollowCandidate>();
        const prev = fam.get(ref.kind);
        if (!prev || c.formationTs < prev.formationTs) fam.set(ref.kind, c);
        hits.set(key, fam);
      }
    }
    const out: FollowCandidate[] = [];
    let stale = 0;
    for (const fam of hits.values()) {
      if (fam.size < minFamilies) continue;
      // 按形成时刻依次加入:族数与不同钱包数都达标的那一刻 = 共振成立。
      const ordered = [...fam.values()].sort(
        (a, b) => a.formationTs - b.formationTs,
      );
      const wallets = new Map<string, CandidateWallet>();
      // 用普通 for 而不是 forEach:回调里给外层变量赋值,TypeScript 的控制流
      // 分析看不见,会把 completing 收窄成 null/never 导致编译失败。
      let completing: FollowCandidate | null = null;
      for (let i = 0; i < ordered.length; i++) {
        const c = ordered[i];
        for (const w of c.wallets ?? []) {
          const k = w.wallet.toLowerCase();
          const prev = wallets.get(k);
          if (!prev || w.netUsd > prev.netUsd)
            wallets.set(k, { ...w, wallet: k });
        }
        if (
          !completing &&
          i + 1 >= minFamilies &&
          wallets.size >= minDistinctWallets
        ) {
          completing = c;
        }
      }
      if (!completing) continue;
      const done: FollowCandidate = completing;
      if (ctx.nowSec - done.formationTs > params.freshSec) {
        stale++;
        continue;
      }
      const union = [...wallets.values()];
      out.push({
        ...done,
        sourceKind: "confluence",
        walletCount: union.length,
        totalNetUsd: union.reduce((s, w) => s + w.netUsd, 0),
        wallets: union,
      });
    }
    if (stale > 0) {
      console.log(
        `[follow] strategy ${params.id} (confluence) 新鲜度闸门:跳过 ${stale} 个早已成立的共振(不补开历史)`,
      );
    }
    return out;
  };
}

export const detectConfluenceCandidates: Detector =
  makeConfluenceDetector(CONFLUENCE_REFERENCE);

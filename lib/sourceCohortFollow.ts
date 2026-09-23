import {
  DEFAULT_COHORT,
  detectCohorts,
  type CohortOptions,
} from "./cohortBirth";
import type { Detector, FollowCandidate } from "./followCandidate";

/**
 * 同批新钱包(第五批,设计 docs/plans/2026-09-23-strategy-tiers-batch5-
 * design.md §3.2):跟随同批出生检测 —— ≥3 个出生时刻相近、年龄 ≤7 天的新钱包
 * 在同一市场同一边各自净买达标。
 *
 * 直接复用告警侧的纯函数 detectCohorts,同一份窗口、同一份年龄缓存 → 与 cohort
 * 告警逐条一致;不读 alerts 表里的告警,因为 runCohortCycle 在共识循环里排在
 * runFollowCycle 之后,读告警要晚一轮。年龄只认 ctx.walletAges(wallet_age 缓存
 * 裸读,覆盖约 43% 且不随机)—— 这一档看到的是「被查过年龄的新钱包群」,
 * 不是全部新钱包群,只是向前观察的起点。第一个不依赖聪明钱池的档。
 */
export const detectCohortFollowCandidates: Detector = (trades, params, ctx) => {
  const opts: CohortOptions = {
    maxAgeDays: params.maxAgeDays ?? DEFAULT_COHORT.maxAgeDays,
    birthSpanHours: params.birthSpanHours ?? DEFAULT_COHORT.birthSpanHours,
    minWallets: params.minWallets ?? DEFAULT_COHORT.minWallets,
    minPerWalletUsd: params.minPerWalletUsd ?? DEFAULT_COHORT.minPerWalletUsd,
    minTotalUsd: params.minTotalUsd ?? DEFAULT_COHORT.minTotalUsd,
  };
  const out: FollowCandidate[] = [];
  let stale = 0;
  for (const g of detectCohorts(trades, ctx.walletAges, opts, ctx.nowSec)) {
    // lastTs = 组内最后一笔成交(cohortBirth 定性的计时锚点);查重键
    // UNIQUE(strategy,market,outcome) 保证组升级(成员变多)不会重复开仓。
    if (ctx.nowSec - g.lastTs > params.freshSec) {
      stale++;
      continue;
    }
    out.push({
      conditionId: g.conditionId,
      outcome: g.outcome,
      outcomeIndex: g.outcomeIndex,
      asset: g.asset,
      title: g.title,
      slug: g.slug,
      eventSlug: g.eventSlug,
      formationTs: g.lastTs,
      referencePrice: g.avgBuyPrice,
      sourceKind: "cohort_follow",
      walletCount: g.walletCount,
      totalNetUsd: g.totalNetUsd,
      // 新钱包不在聪明钱池,检测时没有评分可记 —— score=null 诚实透传。
      wallets: g.wallets.map((w) => ({
        wallet: w.wallet,
        netUsd: w.netUsd,
        score: null,
      })),
    });
  }
  if (stale > 0) {
    console.log(
      `[follow] strategy ${params.id} (cohort_follow) 新鲜度闸门:跳过 ${stale} 个陈旧同批组`,
    );
  }
  return out;
};

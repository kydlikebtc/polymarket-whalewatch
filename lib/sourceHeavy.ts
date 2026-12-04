import type {
  DetectorCtx,
  FollowCandidate,
  StrategyParams,
} from "./followCandidate";
import { DEFAULT_ORDER_ENGINE } from "./orders/config";
import { sessionize } from "./orders/sessionize";
import { dedupKey, notionalUsd } from "./trades";
import type { Trade } from "./types";

/**
 * 族 B:单笔巨额买入。判据对齐推送侧的 signalFeed.foldHeavy —— 单个白名单钱包
 * 单笔 BUY notional >= minSingleFillUsd(生产阈值 $50k)。这一族上线即补上
 * 「推了不跟」的核心盲区:推送有三种 SignalKind,跟单此前只接了 consensus 一种。
 *
 * 与 foldHeavy 的**唯一有意差异**:不继承「consensus 已覆盖该 market+outcome 就
 * 抑制」那条规则。那是展示逻辑(一个市场不占两张卡),而跟单要的是归因逻辑 ——
 * 只有让 B 族与 A 族在同一市场各开各的仓,才能对比「共识 vs 单笔巨鲸谁更准」;
 * 抑制掉等于让 heavy 只在 consensus 失败的市场取样,样本被系统性偏置。代价是
 * 跨档持仓重叠(设计文档 §9.1 已声明:各档战绩不可相加)。
 *
 * 不受分歧互斥约束:heavy 的语义是「这一笔单本身就是信号」,不依赖别的聪明钱
 * 怎么想。因市场有争议就不跟,等于用 consensus 的世界观去审查 heavy 的信号,
 * 还会让 B 族只在无争议市场取样(样本系统性偏置)。故本函数故意不读 ctx.contested。
 *
 * formationTs = 那一笔的 timestamp(单笔信号,无"形成过程",天然精确)。
 * referencePrice = 那一笔的成交价。
 */
export interface HeavyDetectOptions {
  /**
   * 只给信号共振(lib/sourceConfluence.ts)用,巨鲸各档永远走缺省 false。
   * true 时每个 (市场,方向) 候选的 formationTs 改为「最早一笔达标成交」的
   * ts,其余字段(referencePrice/金额/钱包)仍取金额最大那笔。
   *
   * 为什么共振不能用缺省的 formationTs:折叠取的是金额最大那笔,6h 回看窗口里
   * 它常常晚于首笔达标 —— 共振拿它当「巨鲸族到场时刻」,会把早已成立的共振
   * 看成新鲜(复审实测:T−3h 就成立的共振,因同一钱包 T−5min 又加了一笔更大
   * 的单而被开仓)。共振要的是这一族条件首次成立时刻的下界,见
   * sourceConfluence.ts 文件头。巨鲸档自己仍取最大那笔:那是它的开仓时机与
   * 护栏基准,不能动。
   */
  earliestArrival?: boolean;
}

export function detectHeavyCandidates(
  trades: Trade[],
  params: StrategyParams,
  ctx: DetectorCtx,
  opts: HeavyDetectOptions = {},
): FollowCandidate[] {
  const floor = params.minSingleFillUsd;
  if (floor == null || floor <= 0) {
    console.warn(
      `[follow] strategy ${params.id} (heavy) minSingleFillUsd 缺失或非正,本策略本轮无候选`,
    );
    return [];
  }
  const seen = new Set<string>();
  // 同一 (市场,方向) 折叠成一个候选,取 notional 最大的那笔 —— 一个方向只开一仓,
  // 多笔达标时最大那笔是最强的证据,它的 ts/price 即候选的 formationTs/referencePrice。
  const byKey = new Map<string, FollowCandidate>();
  // 每个 (市场,方向) 最早一笔达标成交的 ts(earliestArrival 用)。每一笔过了
  // 全部判据的成交都要记,不受下面「只留最大那笔」折叠的影响;缺省路径只记
  // 不用,输出不变。
  const firstQualifiedTs = new Map<string, number>();
  // B3 质量门槛(minWalletScore)的剔除计数。这是本函数里唯一一个从「候选数 vs
  // 输入笔数」反推不出效果的决策点(BUY/白名单/MM/新鲜度的效果多少能从笔数变化
  // 估出来),不单独计数就没法回答调试时最常问的问题:这一轮没候选,到底是没
  // 巨鲸,还是巨鲸分数不够。
  let scoreGated = 0;
  for (const t of trades) {
    if (t.side !== "BUY") continue;
    const wallet = t.proxyWallet.toLowerCase();
    const tag = ctx.smart.get(wallet);
    // MM 剔除:与 detectConsensus/detectDisagreement 同一道闸(P0.5)。做市商的
    // 大额吃单是库存再平衡,不是方向性意见。
    if (!tag || tag.isMarketMaker) continue;
    // B3 质量门槛:score===null(未知)视为不达标,与 A3 同纪律 —— 宁可漏跟
    // 不可误开。
    if (
      params.minWalletScore != null &&
      (tag.score == null || tag.score < params.minWalletScore)
    ) {
      scoreGated++;
      continue;
    }
    // 分页边界会重发同一行,一个 tx 也可能含多笔 fill —— 先去重再比阈值,
    // 与 detectConsensus 的既有顺序一致。
    const dk = dedupKey(t);
    if (seen.has(dk)) continue;
    seen.add(dk);

    const usd = notionalUsd(t);
    if (usd < floor) continue;
    if (ctx.nowSec - t.timestamp > params.freshSec) continue;

    const key = `${t.conditionId}|${t.outcome}`;
    const first = firstQualifiedTs.get(key);
    if (first == null || t.timestamp < first)
      firstQualifiedTs.set(key, t.timestamp);
    const prev = byKey.get(key);
    if (prev && prev.totalNetUsd >= usd) continue;
    byKey.set(key, {
      conditionId: t.conditionId,
      outcome: t.outcome,
      outcomeIndex: t.outcomeIndex,
      asset: t.asset,
      title: t.title,
      slug: t.slug,
      eventSlug: t.eventSlug,
      formationTs: t.timestamp,
      referencePrice: t.price,
      sourceKind: "heavy",
      walletCount: 1,
      totalNetUsd: usd,
      // 向前落库快照:那一笔的钱包与检测时可见评分(纯归因,不参与判定)。
      wallets: [{ wallet, netUsd: usd, score: tag.score }],
    });
  }
  if (scoreGated > 0) {
    console.log(
      `[follow] strategy ${params.id} (heavy) 质量门槛:剔除 ${scoreGated} 笔` +
        `(score>=${params.minWalletScore} 不达标)`,
    );
  }
  const out = [...byKey.values()];
  if (!opts.earliestArrival) return out;
  // 候选那一笔本身就达标,firstQualifiedTs 必有这个键;?? 只是给类型系统看的。
  return out.map((c) => ({
    ...c,
    formationTs:
      firstQualifiedTs.get(`${c.conditionId}|${c.outcome}`) ?? c.formationTs,
  }));
}

/**
 * 拆单聚合 P23:「巨鲸（合单影子）」的判据 —— 巨鲸档按合单的版本,只给影子档用。
 * detectHeavyCandidates 一个字节不动;信号共振也不调这个函数。
 *
 *  - 白名单钱包的买入:在聪明钱池里、不是做市商,minWalletScore 有就照判 —— 和巨鲸档同一道闸,
 *    同一个先后(先过闸,再按 dedupKey 去重)。
 *  - 在策略循环读的那个窗口上按归并键(钱包、结果代币、方向)现切成合单,间隔和最长时长读
 *    ctx.orderRule(缺失时用合单引擎的默认值)。不读 orders 表。
 *  - 一张合单从首笔往后累加,加到某一笔时合计不少于 minOrderUsd,这一笔就是过线的那一笔。
 *    formationTs = 过线那一笔的成交时间;referencePrice = 首笔到这一笔的金额加权均价
 *    (Σ金额 ÷ Σ股数);新鲜度按 formationTs 判。
 *  - 同一个(市场、方向)有几张过线的合单,取合计最大的一张(合计相同取先开张的),和巨鲸档取
 *    金额最大那一笔同一个思路。totalNetUsd 和 wallets[0].netUsd 记这张合单在窗口里的合计。
 *  - 窗口只看得到 $2,000 以上的成交,合计是下限;一笔就过线的合单和巨鲸档那一笔是同一个候选。
 */
export function detectHeavyOrderCandidates(
  trades: Trade[],
  params: StrategyParams,
  ctx: DetectorCtx,
): FollowCandidate[] {
  const floor = params.minOrderUsd;
  if (floor == null || floor <= 0) {
    console.warn(
      `[follow] strategy ${params.id} (heavy_order) minOrderUsd 缺失或非正,本策略本轮无候选`,
    );
    return [];
  }
  const rule = ctx.orderRule ?? {
    gapSec: DEFAULT_ORDER_ENGINE.gapSec,
    maxSpanSec: DEFAULT_ORDER_ENGINE.maxSpanSec,
  };
  const seen = new Set<string>();
  type Fill = {
    wallet: string;
    asset: string;
    side: "BUY" | "SELL";
    ts: number;
    trade: Trade;
    usd: number;
    score: number | null;
  };
  const fills: Fill[] = [];
  let scoreGated = 0;
  for (const t of trades) {
    if (t.side !== "BUY") continue;
    const wallet = t.proxyWallet.toLowerCase();
    const tag = ctx.smart.get(wallet);
    if (!tag || tag.isMarketMaker) continue;
    if (
      params.minWalletScore != null &&
      (tag.score == null || tag.score < params.minWalletScore)
    ) {
      scoreGated++;
      continue;
    }
    const dk = dedupKey(t);
    if (seen.has(dk)) continue;
    seen.add(dk);
    fills.push({
      wallet,
      asset: t.asset,
      side: t.side,
      ts: t.timestamp,
      trade: t,
      usd: notionalUsd(t),
      score: tag.score,
    });
  }
  if (scoreGated > 0) {
    console.log(
      `[follow] strategy ${params.id} (heavy_order) 质量门槛:剔除 ${scoreGated} 笔` +
        `(score>=${params.minWalletScore} 不达标)`,
    );
  }

  const byKey = new Map<string, FollowCandidate>();
  for (const order of sessionize(fills, rule)) {
    let cumUsd = 0;
    let cumShares = 0;
    let crossing: Fill | null = null;
    let crossingUsd = 0;
    let crossingShares = 0;
    for (const f of order.fills) {
      cumUsd += f.usd;
      cumShares += f.trade.size;
      if (crossing == null && cumUsd >= floor) {
        crossing = f;
        crossingUsd = cumUsd;
        crossingShares = cumShares;
      }
    }
    if (crossing == null) continue;
    if (ctx.nowSec - crossing.ts > params.freshSec) continue;
    const t = crossing.trade;
    const key = `${t.conditionId}|${t.outcome}`;
    const prev = byKey.get(key);
    if (prev && prev.totalNetUsd >= cumUsd) continue;
    byKey.set(key, {
      conditionId: t.conditionId,
      outcome: t.outcome,
      outcomeIndex: t.outcomeIndex,
      asset: t.asset,
      title: t.title,
      slug: t.slug,
      eventSlug: t.eventSlug,
      formationTs: crossing.ts,
      referencePrice:
        crossingShares > 0 ? crossingUsd / crossingShares : t.price,
      sourceKind: "heavy_order",
      walletCount: 1,
      totalNetUsd: cumUsd,
      wallets: [
        { wallet: crossing.wallet, netUsd: cumUsd, score: crossing.score },
      ],
    });
  }
  return [...byKey.values()];
}

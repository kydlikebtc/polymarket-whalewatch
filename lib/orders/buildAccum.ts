import { accumTier, type BuildAccumCandidate } from "../accumAlerts";
import type { DB } from "../db";
import {
  assetMetaReader,
  BUILD_RULES,
  buildPositions,
  readBuildOrders,
  type PositionBuild,
} from "./builds";

// 建仓层并进拆单累计的推送（拆单聚合 S27 留下的那一半，2026-12-07）。P25 的建仓层先只做展示，
// 并不并进拆单累计的推送要等拆单累计评估（S9）的结论，由运营者决定。这里把「并进去」做好，挂在合单
// 引擎配置的 buildAccum 开关上，默认关：关着时引擎不调这里，拆单累计的记录和推送逐字节不变。
//
// 开着时，拆单累计每一轮（5 分钟一次，和近 6 小时窗口的那一种同一轮）再看一遍刚有动静的建仓：
// - 只看刚有买入的钱包：引擎记的买入合单里，末笔在 activeSec（30 分钟）以内的那些钱包，一轮最多
//   maxWallets 个，按末笔新的在前。
// - 建仓按 P25 的规则串（lib/orders/builds.ts：相隔 ≤ 48 小时、最长 14 天、卖出过半断开）。
// - 能记的建仓：还在加；末笔在 activeSec 以内（这一轮才有的动静）；至少 minOrders 张买入合单；
//   首笔到末笔长过近 6 小时的窗口（短的那一种窗口自己看得到，这里不重复）；里面没有单笔
//   ≥ $10,000 的成交（到了那一笔本身就进大额告警，和拆单累计「每一笔都不到 $10k」是同一条线）。
// - 金额按留存成本：（买入份额 − 断开前卖出的份额）× 金额加权均价，和拆单累计同一套档。
// - 同一钱包同一市场里另一个结果上也有同期的建仓，算对冲嫌疑，不记（拆单累计也不记对冲嫌疑）。
// - 过档去重、做市钱包、推送和记录都走 runAccumCycle：同一钱包、市场、结果 24 小时内只在升档时
//   再记，窗口里那一种先判，建仓层的排在后面。
//
// 只读：不碰上游，不写任何表（写 accum_alerts 的是 runAccumCycle，source = 'build'）。

export const BUILD_ACCUM_RULES = {
  /** 建仓的末笔要在这么多秒以内才在这一轮记（这一轮才有的动静）。 */
  activeSec: 30 * 60,
  /** 一轮最多看几个钱包。 */
  maxWallets: 100,
  /** 至少几张买入合单。 */
  minOrders: 2,
  /** 单笔不小于它的建仓不记（大额告警的线）。 */
  bigFillUsd: BUILD_RULES.bigFillUsd,
} as const;

/** 近 6 小时窗口的长度（和 worker/embeddedEngine.ts 的 consensus 循环一致，调用方会传真值）。 */
const DEFAULT_WINDOW_SEC = 6 * 3600;

/** 一次建仓的留存成本：断开前没卖掉的份额 × 均价。 */
export function buildExposureUsd(b: PositionBuild): number {
  if (b.vwap == null) return 0;
  return Math.max(0, b.shares - b.soldShares) * b.vwap;
}

type MetaBuild = PositionBuild & {
  conditionId: string | null;
  outcomeIndex: number | null;
};

/** 纯函数：一个钱包的建仓（带上市场和结果序号）→ 能记的候选。meta 取名字。 */
export function pickBuildAccum(
  builds: readonly MetaBuild[],
  nowSec: number,
  meta: (b: PositionBuild) => {
    title: string;
    outcome: string | null;
    slug: string | null;
    eventSlug: string | null;
  },
  opts: { windowSec?: number } = {},
): BuildAccumCandidate[] {
  const windowSec = opts.windowSec ?? DEFAULT_WINDOW_SEC;
  const R = BUILD_ACCUM_RULES;
  const out: BuildAccumCandidate[] = [];
  for (const b of builds) {
    if (!b.adding || b.exited) continue;
    if (nowSec - b.lastTs > R.activeSec) continue;
    if (b.orders < R.minOrders) continue;
    if (b.lastTs - b.firstTs <= windowSec) continue;
    if (b.maxFillUsd >= R.bigFillUsd) continue;
    if (b.conditionId == null || b.outcomeIndex == null || b.vwap == null) {
      continue;
    }
    const hedge = builds.some(
      (o) =>
        o !== b &&
        o.wallet === b.wallet &&
        o.conditionId === b.conditionId &&
        o.asset !== b.asset &&
        o.firstTs <= b.lastTs &&
        o.lastTs >= b.firstTs,
    );
    if (hedge) continue;
    const exposureUsd = buildExposureUsd(b);
    const tierUsd = accumTier(exposureUsd);
    if (tierUsd == null) continue;
    const m = meta(b);
    out.push({
      source: "build",
      wallet: b.wallet,
      conditionId: b.conditionId,
      outcomeIndex: b.outcomeIndex,
      outcome: m.outcome ?? "",
      asset: b.asset,
      title: m.title,
      slug: m.slug ?? "",
      eventSlug: m.eventSlug ?? "",
      tierUsd,
      exposureUsd,
      buyUsd: b.usd,
      sellUsd: b.soldUsd,
      buyCount: b.orders,
      maxBuyUsd: b.maxFillUsd,
      avgBuyPrice: b.vwap,
      firstTs: b.firstTs,
      lastTs: b.lastTs,
      windowSec: b.lastTs - b.firstTs,
    });
  }
  return out;
}

/**
 * 这一轮建仓层能记的候选，留存成本大的在前。读失败时抛错（调用方隔离）。
 */
export function detectBuildAccumCandidates(
  db: DB,
  nowSec: number,
  opts: { windowSec?: number } = {},
): BuildAccumCandidate[] {
  const R = BUILD_ACCUM_RULES;
  const since = nowSec - R.activeSec;
  // 合单触发不早于首笔，末笔离首笔不超过引擎的最长时长（远小于一天）：fired_at 的下界只为走索引。
  const wallets = (
    db
      .prepare(
        `SELECT wallet, MAX(last_ts) AS t FROM orders
          WHERE fired_at >= ? AND last_ts >= ? AND side = 'BUY'
          GROUP BY wallet ORDER BY t DESC LIMIT ?`,
      )
      .all(since - 86_400, since, R.maxWallets) as {
      wallet: string;
      t: number;
    }[]
  ).map((r) => r.wallet.toLowerCase());
  if (wallets.length === 0) return [];
  const metaOf = assetMetaReader(db);
  const from = nowSec - BUILD_RULES.maxSpanSec - BUILD_RULES.gapSec;
  const out: BuildAccumCandidate[] = [];
  for (const w of new Set(wallets)) {
    const orders = readBuildOrders(db, w, from).filter(
      (o) => o.wallet === w && o.firstTs <= nowSec,
    );
    const builds: MetaBuild[] = buildPositions(orders, nowSec)
      .filter((b) => b.lastTs >= from)
      .map((b) => {
        const m = metaOf(b);
        return {
          ...b,
          conditionId: m.conditionId,
          outcomeIndex: m.outcomeIndex,
        };
      });
    out.push(...pickBuildAccum(builds, nowSec, metaOf, opts));
  }
  out.sort((a, b) => b.exposureUsd - a.exposureUsd);
  return out;
}

// 24h 扫描页「汇总行」与「更多筛选」的纯逻辑(2026-10-30 UI 评审落地)。
//
// 汇总行:原来表格上方是四张 KPI 卡(笔数 / 总额 / 买卖 / 最大单),数值走
// 服务端 stats —— 那只过了金额 / 方向 / 时间三项服务端筛选;价格区间、类型、
// 地址年龄三项是客户端再筛的,于是 KPI 与紧挨着的表格常常不是同一批成交
// (原 KPI 只好在副行自报「符合筛选 240 笔」来圆)。汇总行贴在表卡顶上,
// 描述的必须就是表里这一批 —— 所以在客户端对 displayedTrades 重算。没有
// 客户端筛选时,输入与 /api/scan 的 computeStats 是同一个数组,结果一致。
//
// 更多筛选:价格区间 / 类型 / 地址年龄三项默认收起(一个决策点同时摆 6 组
// 20 多个选项超出工作记忆);收起时生效中的项必须以标签的形式露在外面,
// 否则访客会对着一张被悄悄筛过的表找不到原因。

export type TradeLike = { usd: number; side: "BUY" | "SELL" };

export type TradeSummary<T> = {
  count: number;
  totalUsd: number;
  buyUsd: number;
  sellUsd: number;
  // 买方金额占比 0–1;买卖都为 0 时 null(「判不了」不是 0%)。
  buyShare: number | null;
  maxTrade: T | null;
};

export function summarizeTrades<T extends TradeLike>(
  trades: readonly T[],
): TradeSummary<T> {
  let totalUsd = 0;
  let buyUsd = 0;
  let sellUsd = 0;
  let maxTrade: T | null = null;
  for (const t of trades) {
    totalUsd += t.usd;
    if (t.side === "BUY") buyUsd += t.usd;
    else sellUsd += t.usd;
    if (!maxTrade || t.usd > maxTrade.usd) maxTrade = t;
  }
  const sideTotal = buyUsd + sellUsd;
  return {
    count: trades.length,
    totalUsd,
    buyUsd,
    sellUsd,
    buyShare: sideTotal > 0 ? buyUsd / sideTotal : null,
    maxTrade,
  };
}

export type MoreFilterKey = "price" | "category" | "age";

/**
 * 收进「更多筛选」的三项里,当前生效的有哪些(顺序 = 面板里的顺序)。
 * 价格区间两个框任一填了合法数字就算生效 —— 与 displayedTrades 的判定
 * (parseFloat 后 isFinite)同一口径,不然会出现「标签说没筛、表却少了行」。
 */
export function activeMoreFilters(f: {
  minPrice: string;
  maxPrice: string;
  category: string | null;
  maxAgeDays: number | null;
}): MoreFilterKey[] {
  const out: MoreFilterKey[] = [];
  if (
    Number.isFinite(parseFloat(f.minPrice)) ||
    Number.isFinite(parseFloat(f.maxPrice))
  ) {
    out.push("price");
  }
  if (f.category != null) out.push("category");
  if (f.maxAgeDays != null) out.push("age");
  return out;
}

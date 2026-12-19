// 流动性奖励的挂单计分和收益估算（Z4，2026-12-18）。纯函数：不碰数据库，不碰网络。
//
// 官方公式（docs.polymarket.com/programs/liquidity-rewards）：
//   - 一张挂单的分 S = ((v − s) / v)² × 份数：v = 最大价差（美分），s = 挂单离「按最小份数调整过的中间价」
//     多远（美分）。不到最小份数、离得不比 v 近的挂单不算。
//   - Q_one = 这个市场第一个结果（Yes）的买单 + 另一个结果（No）的卖单；Q_two = Yes 的卖单 + No 的买单。
//   - 中间价在 [0.10, 0.90]：Q_min = max(min(Q_one, Q_two), max(Q_one / 3, Q_two / 3))，只挂一边也算，打
//     三折；之外只算两边都挂的：Q_min = min(Q_one, Q_two)。
//   - 每分钟抽样一次，按 UTC 天累计；自己分到的 = 每日奖励 × 自己的 Q_min / 所有人的 Q_min 之和。
//
// 12-18 实测：一个市场两个 token 的 /book 互为镜像（No 价位 p 上的买单就是 Yes 价位 1 − p 上的卖单），所以
// 只读第一个结果（token0）的一本：这本的买单一边就是 Q_one 的全部挂单（Yes 的买单，加上折成 Yes 价的 No 的
// 卖单），卖单一边是 Q_two 的全部，不会重复计数。
//
// 「按最小份数调整过的中间价」文档没说怎么调：这里取去掉不到最小份数的档以后的买一卖一中点；有一边一档都不够
// 最小份数，退回原始的买一卖一中点；有一边根本没挂单，算不出中间价，整本不计分。盘口给的是每个价位所有挂单
// 的合计，看不出是几张单，所以「够不够最小份数」按档位合计判断：几张小单凑成一档也会算进去，略偏高。
//
// 全体的 Q_min 是把整本盘口当成一个人的挂单算的；真实的分母是每个挂单的人各算各的 Q_min 再相加（只挂一边的
// 人打三折），两者有出入。所以它只当排名和量级的参考：奖励循环每轮在奖励前 100 的市场上拿它和上游的竞争度
// （market_competitiveness）比排名（Spearman），相关够高才在页面上显示估算（lib/rewardsBooks.ts）。
//
// 只是展示和研究读数：不进评分、信号、推送和战绩。

/** 一个价位：价格 0–1，份数是这个价位上所有挂单的合计。 */
export interface RewardLevel {
  price: number;
  size: number;
}

/** 一本盘口：买单价从高到低、卖单价从低到高（最优在前，lib/marketBook.ts 的 parseBook 就是这样排的）。 */
export interface RewardBook {
  bids: readonly RewardLevel[];
  asks: readonly RewardLevel[];
}

/** 只挂一边打几折（除以几）。 */
export const REWARDS_SINGLE_SIDED_DIVISOR = 3;
/** 中间价在这个区间里只挂一边也算；之外必须两边都挂。 */
export const REWARDS_SINGLE_SIDED_MIN_MID = 0.1;
export const REWARDS_SINGLE_SIDED_MAX_MID = 0.9;
/** 估算假设每边挂多少美元。 */
export const REWARDS_EST_SIDE_USD = 500;
/** 估算假设挂在中间价上下几美分。 */
export const REWARDS_EST_OFFSET_CENTS = 1;
/** 盘口算的竞争度和上游竞争度的排名相关至少这么高，页面才显示估算。 */
export const REWARDS_CHECK_MIN_RHO = 0.6;
/** 至少这么多个市场两样都有读数，相关才算数。 */
export const REWARDS_CHECK_MIN_N = 30;
/**
 * 假设的两张单占到全体分数的这个比例以上，算「盘口薄」：够条件的挂单很少，别人一进来估算就掉很多
 * （12-18 奖励前 200 里有不少这样的市场，估算年化上千、上万）。
 */
export const REWARDS_THIN_SHARE = 0.5;

const EPS = 1e-9;

const counts = (size: number, minSize: number): boolean =>
  size > 0 && size + EPS >= minSize;

/**
 * 按最小份数调整过的中间价：去掉不到最小份数的档以后的买一卖一中点；有一边一档都不够，退回原始的买一卖一
 * 中点；有一边没挂单是 null。
 */
export function rewardMid(book: RewardBook, minSize: number): number | null {
  const bid = book.bids.find((l) => counts(l.size, minSize));
  const ask = book.asks.find((l) => counts(l.size, minSize));
  if (bid && ask && bid.price < ask.price) return (bid.price + ask.price) / 2;
  const rawBid = book.bids[0];
  const rawAsk = book.asks[0];
  if (rawBid && rawAsk) return (rawBid.price + rawAsk.price) / 2;
  return null;
}

/** 一边挂单的分：Σ ((v − s) / v)² × 份数，s = 离中间价几美分；不到最小份数、离得不比 v 近的不算。 */
export function sideScore(
  levels: readonly RewardLevel[],
  mid: number,
  maxSpread: number,
  minSize: number,
): number {
  if (!(maxSpread > 0)) return 0;
  let q = 0;
  for (const l of levels) {
    if (!counts(l.size, minSize)) continue;
    const s = Math.abs(mid - l.price) * 100;
    if (s >= maxSpread) continue;
    q += ((maxSpread - s) / maxSpread) ** 2 * l.size;
  }
  return q;
}

/** 官方的 Q_min：中间价在 [0.10, 0.90] 只挂一边也算（打三折），之外两边都要挂。 */
export function qMinOf(q1: number, q2: number, mid: number): number {
  const both = Math.min(q1, q2);
  if (
    mid + EPS >= REWARDS_SINGLE_SIDED_MIN_MID &&
    mid - EPS <= REWARDS_SINGLE_SIDED_MAX_MID
  ) {
    return Math.max(both, Math.max(q1, q2) / REWARDS_SINGLE_SIDED_DIVISOR);
  }
  return both;
}

export interface BookScore {
  /** 按最小份数调整过的中间价（第一个结果的价）。 */
  mid: number;
  /** 买单一边（Q_one）、卖单一边（Q_two）的分。 */
  q1: number;
  q2: number;
  /** 整本盘口当成一个人算的 Q_min。 */
  q: number;
}

/** 一本盘口的分；算不出中间价（有一边没挂单）是 null。 */
export function bookScore(
  book: RewardBook,
  maxSpread: number,
  minSize: number,
): BookScore | null {
  const mid = rewardMid(book, minSize);
  if (mid == null) return null;
  const q1 = sideScore(book.bids, mid, maxSpread, minSize);
  const q2 = sideScore(book.asks, mid, maxSpread, minSize);
  return { mid, q1, q2, q: qMinOf(q1, q2, mid) };
}

export interface RewardEstimate {
  /** 假设的那两张单自己的 Q_min。 */
  q: number;
  /** 估算每天分到多少（美元）。 */
  daily: number;
  /** 折成年化：每天 × 365 ÷ 两边的本金。 */
  apr: number;
  /** 这两张单占全体分数（自己的 + 盘口的 Q_min）的比例，0–1。 */
  share: number;
  /** 买单一边（Yes 的买单）够不够最小份数。 */
  bidCounts: boolean;
  /** 卖单一边（用 No 的买单挂）够不够最小份数。 */
  askCounts: boolean;
}

/**
 * 估算：在中间价上下 offsetCents 美分各挂 sideUsd 美元，按这一刻的盘口每天分到多少。买单一边是 Yes 的买单
 * （份数 = 本金 ÷ 买价）；卖单一边用 No 的买单挂（不用先有 Yes，份数 = 本金 ÷ No 的买价，No 的买价 = 1 − Yes 的
 * 卖价），官方把它算进 Q_two。不够最小份数的一边不算分。分到的 = 每日奖励 × 自己的 Q_min ÷（自己的 + 盘口的
 * Q_min）：盘口的 Q_min 里没有这两张假设的单。
 *
 * 输入不成立（没有奖励、中间价不在 0–1 之间、盘口的 Q_min 不是数）是 null。
 */
export function estimateReward(input: {
  rate: number;
  mid: number;
  maxSpread: number;
  minSize: number;
  bookQ: number;
  sideUsd?: number;
  offsetCents?: number;
}): RewardEstimate | null {
  const { rate, mid, maxSpread, minSize, bookQ } = input;
  const sideUsd = input.sideUsd ?? REWARDS_EST_SIDE_USD;
  const off = input.offsetCents ?? REWARDS_EST_OFFSET_CENTS;
  if (
    !(rate > 0) ||
    !(mid > 0 && mid < 1) ||
    !(bookQ >= 0) ||
    !(maxSpread > 0) ||
    !(sideUsd > 0) ||
    !(off >= 0)
  ) {
    return null;
  }
  const weight = off < maxSpread ? ((maxSpread - off) / maxSpread) ** 2 : 0;
  const bidPx = mid - off / 100;
  const noPx = 1 - (mid + off / 100);
  const bidShares = bidPx > 0 ? sideUsd / bidPx : 0;
  const askShares = noPx > 0 ? sideUsd / noPx : 0;
  const bidCounts = counts(bidShares, minSize);
  const askCounts = counts(askShares, minSize);
  const q1 = bidCounts ? weight * bidShares : 0;
  const q2 = askCounts ? weight * askShares : 0;
  const q = qMinOf(q1, q2, mid);
  const share = q > 0 ? q / (q + bookQ) : 0;
  const daily = rate * share;
  return {
    q,
    daily,
    apr: (daily * 365) / (2 * sideUsd),
    share,
    bidCounts,
    askCounts,
  };
}

/** 排名（从 1 起），同值取平均名次。 */
function ranks(xs: readonly number[]): number[] {
  const idx = xs.map((x, i) => [x, i] as const).sort((a, b) => a[0] - b[0]);
  const out = new Array<number>(xs.length);
  for (let i = 0; i < idx.length; ) {
    let j = i;
    while (j + 1 < idx.length && idx[j + 1][0] === idx[i][0]) j++;
    for (let k = i; k <= j; k++) out[idx[k][1]] = (i + j) / 2 + 1;
    i = j + 1;
  }
  return out;
}

/**
 * Spearman 排名相关（同值取平均名次，再算皮尔逊相关）。不到 3 对、长度对不上、有一边全是同一个值是 null。
 */
export function spearman(
  xs: readonly number[],
  ys: readonly number[],
): number | null {
  const n = xs.length;
  if (n < 3 || ys.length !== n) return null;
  if (![...xs, ...ys].every(Number.isFinite)) return null;
  const rx = ranks(xs);
  const ry = ranks(ys);
  const mean = (n + 1) / 2;
  let num = 0;
  let dx = 0;
  let dy = 0;
  for (let i = 0; i < n; i++) {
    const a = rx[i] - mean;
    const b = ry[i] - mean;
    num += a * b;
    dx += a * a;
    dy += b * b;
  }
  if (dx === 0 || dy === 0) return null;
  return num / Math.sqrt(dx * dy);
}

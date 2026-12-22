import { z } from "zod";
import { dataApiV2Url } from "./dataApiV2";
import { fetchWithRetry } from "./fetchWithRetry";

// 钱包盈亏拆解(2026-11-03,Data API v2)。档案页「盈亏拆解」一段,点击才取:
// /v2/user-pnl?interval=all&fidelity=1d 一次(全历史日线),/v2/user-stats 一次
// (注册日期、最大单笔盈利、主页浏览量)。只展示,不进评分、不改任何公开数字。
//
// 上游口径(官方文档 + 2026-11-03 线上实测 5 个钱包,原样行见 walletPnl.test.ts):
//   - 每个点的金额都是**截至该时刻的累计值**,点按时间从旧到新;interval=all
//     从第一天给到现在,每天一个点,最后再补一个「此刻」的点(时间不在整天上)。
//     null 表示那一项上游没覆盖,文档要求不能当 0;线上出入金三项全是 null。
//   - 持仓盈亏 position_pnl = 单个市场已实现 + AMM 做市已实现 + 组合单已实现
//     + 持仓浮动,手续费已经算在成本里。
//   - 主页口径 trade_pnl = position_pnl − AMM 做市已实现 − fees_paid。fees_paid
//     是「退还 − 收取」(≤ 0),所以主页口径是**加回手续费**的,也不含返佣和奖励。
//     档案上方的「净盈亏」和评分用的就是它(lib/walletStats.fetchUserPnl)。
//   - 全口径 economic_pnl = position_pnl + wallet_income;wallet_income = 挂单
//     返佣 + 吃单返佣 + 流动性奖励 + 持仓收益 + 推荐收入。
//   - interval=max 与 all 给的是同一条线(11-03 带随机参数实测,点数、首尾都
//     一样)。早先记过「max 停在 9 天前」,那是探测工具缓存了旧副本,不是上游。
//   - /v2/user-stats 的 all_time_pnl 是一个带时间戳的盈亏点,读到的副本落后几天
//     到一个多月(这个路由带不了缓存破坏参数,见 fetchProfileStats,所以分不清是
//     上游还是缓存),不用;join_date 可能是 null(文档:未知是正常状态),曲线
//     也可能比 join_date 更早开始。
//   - 做市商赚的点差落在已实现盈亏里,这里分得出来的只有官方单列的返佣和奖励。

const num = z.number().finite();
const amount = num.nullable().optional();

const PointSchema = z.object({
  timestamp: num,
  realized_market_pnl: amount,
  realized_lp_pnl: amount,
  realized_combo_pnl: amount,
  unrealized_pnl: amount,
  position_pnl: amount,
  trade_pnl: amount,
  economic_pnl: amount,
  wallet_income: amount,
  maker_rebate: amount,
  taker_rebate: amount,
  reward_income: amount,
  yield_income: amount,
  referral_income: amount,
  fees_paid: amount,
  fees_refunded: amount,
  deposits: amount,
  withdrawals: amount,
});

/** 一个日线点,金额都是累计值;null = 上游没覆盖(不是 0)。 */
export interface PnlPoint {
  ts: number;
  realizedMarket: number | null;
  realizedLp: number | null;
  realizedCombo: number | null;
  unrealized: number | null;
  positionPnl: number | null;
  tradePnl: number | null;
  economicPnl: number | null;
  walletIncome: number | null;
  makerRebate: number | null;
  takerRebate: number | null;
  rewardIncome: number | null;
  yieldIncome: number | null;
  referralIncome: number | null;
  /** 退还 − 收取,≤ 0。 */
  feesPaid: number | null;
  feesRefunded: number | null;
  deposits: number | null;
  withdrawals: number | null;
}

const n = (v: number | null | undefined): number | null => v ?? null;

/**
 * `{ data: { points: [...] } }` → 按时间排好、同一时刻去重的点。坏点跳过并计数;
 * 整个结构不对(没有 points 数组)返回 null。
 */
export function parseUserPnl(
  raw: unknown,
): { points: PnlPoint[]; skipped: number } | null {
  const points = (raw as { data?: { points?: unknown } | null } | null)?.data
    ?.points;
  if (!Array.isArray(points)) return null;
  const byTs = new Map<number, PnlPoint>();
  let skipped = 0;
  for (const row of points) {
    const p = PointSchema.safeParse(row);
    if (!p.success) {
      skipped++;
      continue;
    }
    const r = p.data;
    byTs.set(r.timestamp, {
      ts: r.timestamp,
      realizedMarket: n(r.realized_market_pnl),
      realizedLp: n(r.realized_lp_pnl),
      realizedCombo: n(r.realized_combo_pnl),
      unrealized: n(r.unrealized_pnl),
      positionPnl: n(r.position_pnl),
      tradePnl: n(r.trade_pnl),
      economicPnl: n(r.economic_pnl),
      walletIncome: n(r.wallet_income),
      makerRebate: n(r.maker_rebate),
      takerRebate: n(r.taker_rebate),
      rewardIncome: n(r.reward_income),
      yieldIncome: n(r.yield_income),
      referralIncome: n(r.referral_income),
      feesPaid: n(r.fees_paid),
      feesRefunded: n(r.fees_refunded),
      deposits: n(r.deposits),
      withdrawals: n(r.withdrawals),
    });
  }
  return {
    points: [...byTs.values()].sort((a, b) => a.ts - b.ts),
    skipped,
  };
}

const newCacheBust = () =>
  Date.now().toString(36) + Math.floor(Math.random() * 1e9).toString(36);

/**
 * 全历史日线,一次请求。带 `_cb`(见 lib/walletStats.fetchUserPnl):每次一个
 * 从没请求过的 URL,中间哪一层缓存都碰不到。老钱包几百 KB,超时放宽到 15 秒。
 */
export async function fetchPnlHistory(
  wallet: string,
): Promise<{ points: PnlPoint[]; skipped: number }> {
  const url = dataApiV2Url("/user-pnl", {
    user: wallet,
    interval: "all",
    fidelity: "1d",
    _cb: newCacheBust(),
  });
  const res = await fetchWithRetry(url, {
    timeoutMs: 15_000,
    headers: { "User-Agent": "polymarket-whalewatch" },
    label: "walletPnl",
  });
  if (!res.ok) throw new Error(`walletPnl ${res.status}`);
  const parsed = parseUserPnl(await res.json());
  if (!parsed) throw new Error("walletPnl: no points array");
  return parsed;
}

export interface ProfileStats {
  /** 秒;上游不知道时为 null。 */
  joinDate: number | null;
  /** 最大单笔已结算盈利(美元),没有超过 $1 的赢单时上游给 0。 */
  biggestWin: number | null;
  views: number | null;
  /** 交易过的不同市场数。 */
  marketsTraded: number | null;
}

const StatsSchema = z.object({
  trades: num.nullable().optional(),
  biggest_win: num.nullable().optional(),
  views: num.nullable().optional(),
  join_date: num.nullable().optional(),
});

/** `data: null` 是上游的「没有这个用户」→ null。 */
export function parseProfileStats(raw: unknown): ProfileStats | null {
  const data = (raw as { data?: unknown } | null)?.data;
  if (data == null) return null;
  const p = StatsSchema.safeParse(data);
  if (!p.success) return null;
  return {
    joinDate: n(p.data.join_date),
    biggestWin: n(p.data.biggest_win),
    views: n(p.data.views),
    marketsTraded: n(p.data.trades),
  };
}

/**
 * 注册日期、最大单笔盈利、浏览量、交易过的市场数。**不带 `_cb`**:/v2/user-stats
 * 对不认识的参数答 4xx(11-03 实测,带 `nocache` 的请求两次都被拒,同一 URL
 * 不带就是 200;别的 v2 路由带 `nocache` 都照答)。这几项旧一点无妨,
 * lib/walletStats 读同一个路由也从来不带。
 */
export async function fetchProfileStats(
  wallet: string,
): Promise<ProfileStats | null> {
  const url = dataApiV2Url("/user-stats", { user: wallet });
  const res = await fetchWithRetry(url, {
    timeoutMs: 8000,
    headers: { "User-Agent": "polymarket-whalewatch" },
    label: "walletProfile",
  });
  if (!res.ok) throw new Error(`walletProfile ${res.status}`);
  return parseProfileStats(await res.json());
}

// ---------------------------------------------------------------- 回撤

export interface Drawdown {
  /** 从高点到低点跌了多少美元(> 0)。 */
  amount: number;
  peakTs: number;
  peakValue: number;
  troughTs: number;
  troughValue: number;
  /** 之后第一次回到高点的时刻;还没回到就是 null。 */
  recoveredTs: number | null;
}

/**
 * 累计盈亏曲线上的最大回撤(美元):每个点到它之前最高点的距离取最大。跳过
 * null;一路没跌过(或不到 1 美分)返回 null。曲线只从第一个点算起,第一个点
 * 之前的历史不知道,不假设它从 0 开始。
 */
export function maxDrawdown(
  points: { ts: number; v: number | null }[],
): Drawdown | null {
  let peak: { ts: number; v: number } | null = null;
  let best: Omit<Drawdown, "recoveredTs"> | null = null;
  for (const p of points) {
    if (p.v == null) continue;
    if (!peak || p.v > peak.v) {
      peak = { ts: p.ts, v: p.v };
      continue;
    }
    const dd = peak.v - p.v;
    if (dd > (best?.amount ?? 0.005)) {
      best = {
        amount: dd,
        peakTs: peak.ts,
        peakValue: peak.v,
        troughTs: p.ts,
        troughValue: p.v,
      };
    }
  }
  if (!best) return null;
  let recoveredTs: number | null = null;
  for (const p of points) {
    if (p.ts <= best.troughTs || p.v == null) continue;
    if (p.v >= best.peakValue) {
      recoveredTs = p.ts;
      break;
    }
  }
  return { ...best, recoveredTs };
}

// ---------------------------------------------------------------- 组装

/** 一半以上的盈利来自返佣和奖励,就说「主要靠返佣和奖励」。 */
export const INCENTIVE_LED_SHARE = 0.5;
/** 最新的点比这还旧,页面标琥珀:曲线没跟到今天。 */
export const HISTORY_STALE_AFTER_SEC = 2 * 86_400;

/**
 * - trading_led:全口径赚钱,返佣和奖励不到一半;
 * - incentive_led:持仓本身也赚,但一半以上来自返佣和奖励;
 * - incentive_rescued:持仓本身是亏的,靠返佣和奖励转正;
 * - losing:全口径亏损。
 */
export type PnlReading =
  | "trading_led"
  | "incentive_led"
  | "incentive_rescued"
  | "losing";

export interface PnlLatest {
  ts: number;
  realizedMarket: number | null;
  realizedCombo: number | null;
  realizedLp: number | null;
  unrealized: number | null;
  positionPnl: number | null;
  makerRebate: number | null;
  takerRebate: number | null;
  rewardIncome: number | null;
  yieldIncome: number | null;
  referralIncome: number | null;
  walletIncome: number | null;
  economicPnl: number | null;
  tradePnl: number | null;
  /** 手续费净支出(收取 − 退还,≥ 0),已经算在持仓盈亏里。 */
  feesNet: number | null;
  feesRefunded: number | null;
  deposits: number | null;
  withdrawals: number | null;
}

export interface WalletPnlView {
  wallet: string;
  firstTs: number | null;
  asOf: number | null;
  /** 最新的点比 HISTORY_STALE_AFTER_SEC 还旧。 */
  stale: boolean;
  pointCount: number;
  /** 解析时跳过的坏点。 */
  skipped: number;
  /** 画图用:同一组时间上的全口径与主页口径,保留到美分。 */
  series: {
    t: number[];
    economic: (number | null)[];
    trade: (number | null)[];
  };
  latest: PnlLatest | null;
  /** 全口径曲线的最大回撤。 */
  drawdown: Drawdown | null;
  /** 全口径历史最高点,以及现在离它多远(≥ 0)。 */
  peak: { ts: number; value: number; below: number } | null;
  reading: PnlReading | null;
  /** 返佣和奖励占全口径盈利的比例(全口径 > 0 且返佣奖励 > 0 时才有)。 */
  incentiveShare: number | null;
  profile: ProfileStats | null;
}

const cents = (v: number | null): number | null =>
  v == null ? null : Math.round(v * 100) / 100;

export function readPnl(
  positionPnl: number | null,
  walletIncome: number | null,
  economicPnl: number | null,
): { reading: PnlReading | null; incentiveShare: number | null } {
  if (economicPnl == null) return { reading: null, incentiveShare: null };
  if (economicPnl <= 0) return { reading: "losing", incentiveShare: null };
  // 分项没覆盖就不下判断:null 不能当 0。
  if (walletIncome == null || positionPnl == null) {
    return { reading: null, incentiveShare: null };
  }
  const income = walletIncome;
  const incentiveShare = income > 0 ? Math.min(1, income / economicPnl) : null;
  if (positionPnl < 0 && income > 0) {
    return { reading: "incentive_rescued", incentiveShare };
  }
  return {
    reading:
      incentiveShare != null && incentiveShare >= INCENTIVE_LED_SHARE
        ? "incentive_led"
        : "trading_led",
    incentiveShare,
  };
}

export function composeWalletPnl(
  wallet: string,
  points: PnlPoint[],
  profile: ProfileStats | null,
  nowSec: number,
  skipped = 0,
): WalletPnlView {
  const last = points.length > 0 ? points[points.length - 1] : null;
  const latest: PnlLatest | null = last
    ? {
        ts: last.ts,
        realizedMarket: last.realizedMarket,
        realizedCombo: last.realizedCombo,
        realizedLp: last.realizedLp,
        unrealized: last.unrealized,
        positionPnl: last.positionPnl,
        makerRebate: last.makerRebate,
        takerRebate: last.takerRebate,
        rewardIncome: last.rewardIncome,
        yieldIncome: last.yieldIncome,
        referralIncome: last.referralIncome,
        walletIncome: last.walletIncome,
        economicPnl: last.economicPnl,
        tradePnl: last.tradePnl,
        feesNet: last.feesPaid == null ? null : Math.max(0, -last.feesPaid),
        feesRefunded: last.feesRefunded,
        deposits: last.deposits,
        withdrawals: last.withdrawals,
      }
    : null;

  const curve = points.map((p) => ({ ts: p.ts, v: p.economicPnl }));
  let peak: { ts: number; value: number } | null = null;
  for (const p of curve) {
    if (p.v != null && (!peak || p.v > peak.value)) {
      peak = { ts: p.ts, value: p.v };
    }
  }
  const { reading, incentiveShare } = readPnl(
    last?.positionPnl ?? null,
    last?.walletIncome ?? null,
    last?.economicPnl ?? null,
  );
  return {
    wallet,
    firstTs: points.length > 0 ? points[0].ts : null,
    asOf: last?.ts ?? null,
    stale: last != null && nowSec - last.ts > HISTORY_STALE_AFTER_SEC,
    pointCount: points.length,
    skipped,
    series: {
      t: points.map((p) => p.ts),
      economic: points.map((p) => cents(p.economicPnl)),
      trade: points.map((p) => cents(p.tradePnl)),
    },
    latest,
    drawdown: maxDrawdown(curve),
    peak:
      peak && last?.economicPnl != null
        ? {
            ts: peak.ts,
            value: peak.value,
            below: Math.max(0, peak.value - last.economicPnl),
          }
        : null,
    reading,
    incentiveShare,
    profile,
  };
}

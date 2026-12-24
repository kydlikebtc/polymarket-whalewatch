import type { DB } from "./db";
import { inLivePriceBand } from "./liveMarkets";
import {
  orderRuleOf,
  readFeedOrders,
  type FeedOrderRow,
} from "./orders/feedOrders";
import { MARKET_MAKER_MIN_MARKETS } from "./walletStats";

// 首页第一屏的「今天最大的一笔鲸鱼下注」(下一轮优化 R11,2026-12-24)。
//
// 「一笔」是一张合单:同一钱包、同一结果、同一方向的连续买入,读法和鲸鱼动作流「按订单」是
// 同一个函数(lib/orders/feedOrders.ts),所以第一屏上的金额和下面动作流里的那一行是同一个数。
// 「今天」是往回 24 小时。只挑:
//
//   - 买入。卖出是离场,不是下注。
//   - 合计 $10,000 以上。一天里一笔都没有就不摆这一块,不拿小单凑。
//   - 均价在 5¢ 到 95¢ 之间(lib/liveMarkets.ts)。95¢ 以上的多半是收尾,金额大但没有悬念。
//   - 不是做市商(参与过 1,000 个以上市场的钱包):它们的大额成交是挂单被吃,不是押注。
//   - 同一个钱包这 24 小时里没有在同一个市场买过差不多大的另一边,也没有把它卖掉一半以上:
//     那样的一笔已经不是一个方向上的下注。
//
// 赚还是亏:股数 × 现价 − 成本,按「还拿着」算,不含手续费。现价读行情快照(超过 1 小时的不用),
// 市场结算了就按结算价。两样都没有写不知道,不猜。
//
// 只是展示:只读本地表,零上游,不写任何表,不进告警、战绩、评分和推送。

export const TOP_BET_WINDOW_SEC = 24 * 3_600;
export const TOP_BET_MIN_USD = 10_000;
/** 行情快照 5 分钟一轮;超过这么久没见过的市场,价格当作没有。 */
export const TOP_BET_PRICE_MAX_AGE_SEC = 3_600;
/** 另一边买了、或者卖掉了这么大一部分,就不算一个方向上的下注。 */
const UNDONE_SHARE = 0.5;
/** 一天里 $10,000 以上的合单最多看这么多张。 */
const TAKE = 5_000;

export type TopBetState = "open" | "won" | "lost" | "split" | "unknown";

export interface TopBet {
  wallet: string;
  /** 在不在本站的聪明钱名单里(告警时)。 */
  smart: boolean;
  title: string;
  outcome: string;
  conditionId: string;
  eventSlug: string | null;
  /** 合计;atLeast 为真时是下限。 */
  usd: number;
  atLeast: boolean;
  /** 金额加权的买入均价(0–1)。 */
  price: number;
  fills: number;
  /** 最后一笔成交的时刻。 */
  ts: number;
  /** open:还没结算,有现价;won / lost / split:已结算;unknown:没有能用的价格。 */
  state: TopBetState;
  /** 现价或结算价(买的那一边,0–1)。 */
  now: number | null;
  /** 按 now 算的盈亏(美元)和相对成本的比例。 */
  pnlUsd: number | null;
  pnlPct: number | null;
}

export interface TopBetRead {
  nowSec: number;
  bet: TopBet | null;
}

/** 同一个钱包、同一个市场。 */
const spot = (r: FeedOrderRow): string => `${r.wallet}|${r.conditionId}`;

const shares = (r: FeedOrderRow): number =>
  r.vwap != null && r.vwap > 0 ? r.usd / r.vwap : 0;

type Candidate = FeedOrderRow & {
  wallet: string;
  conditionId: string;
  outcome: string;
  vwap: number;
};

const isCandidate = (r: FeedOrderRow): r is Candidate =>
  r.side === "BUY" &&
  r.wallet != null &&
  r.conditionId != null &&
  r.outcome != null &&
  r.title !== "" &&
  r.vwap != null &&
  inLivePriceBand(r.vwap);

/** 同一个市场里反着做过没有:买了差不多大的另一边,或者把这一边卖掉了一半以上。 */
function undone(bet: Candidate, sameSpot: readonly FeedOrderRow[]): boolean {
  let other = 0;
  let sold = 0;
  for (const r of sameSpot) {
    if (r.side === "BUY" && r.outcome !== bet.outcome) other += r.usd;
    if (r.side === "SELL" && r.outcome === bet.outcome && r.ts >= bet.ts)
      sold += shares(r);
  }
  return other >= bet.usd * UNDONE_SHARE || sold >= shares(bet) * UNDONE_SHARE;
}

function isMarketMaker(db: DB, wallet: string): boolean {
  const row = db
    .prepare("SELECT markets_traded AS n FROM wallet_stats WHERE wallet = ?")
    .get(wallet) as { n: number | null } | undefined;
  return row?.n != null && row.n >= MARKET_MAKER_MIN_MARKETS;
}

/** 结算价:提醒的结果跟踪(alert_outcomes)记过这个市场这一边的结果就用它。 */
function settledAt(db: DB, bet: Candidate, since: number): number | null {
  const row = db
    .prepare(
      `SELECT o.won, o.resolution_price AS px
         FROM alerts a JOIN alert_outcomes o ON o.alert_id = a.id
        WHERE a.created_at >= ? AND +a.type IN ('large', 'smart') AND o.resolved = 1
          AND CASE WHEN json_valid(a.payload)
                   THEN lower(json_extract(a.payload, '$.conditionId')) = ?
                    AND json_extract(a.payload, '$.outcome') = ?
                    AND json_extract(a.payload, '$.side') = 'BUY'
              END
        LIMIT 1`,
    )
    .get(since, bet.conditionId, bet.outcome) as
    { won: number | null; px: number | null } | undefined;
  if (!row) return null;
  return row.px ?? (row.won == null ? null : row.won ? 1 : 0);
}

/** 行情快照里买的那一边现在多少钱。 */
function livePrice(db: DB, bet: Candidate, nowSec: number): number | null {
  const m = db
    .prepare(
      `SELECT outcome0, outcome1, price, price1 FROM market_latest
        WHERE condition_id = ? AND seen_at >= ?`,
    )
    .get(bet.conditionId, nowSec - TOP_BET_PRICE_MAX_AGE_SEC) as
    | {
        outcome0: string | null;
        outcome1: string | null;
        price: number | null;
        price1: number | null;
      }
    | undefined;
  if (!m) return null;
  const same = (o: string | null) =>
    o != null && o.trim().toLowerCase() === bet.outcome.trim().toLowerCase();
  if (same(m.outcome0)) return m.price;
  if (same(m.outcome1))
    return m.price1 ?? (m.price == null ? null : 1 - m.price);
  return null;
}

export function readTopBet(db: DB, nowSec: number): TopBetRead {
  const since = nowSec - TOP_BET_WINDOW_SEC;
  const { rows } = readFeedOrders(db, {
    since,
    minUsd: TOP_BET_MIN_USD,
    take: TAKE,
    cat: { sql: "", args: [] },
    rule: orderRuleOf(db),
  });
  const bySpot = new Map<string, FeedOrderRow[]>();
  for (const r of rows) {
    const list = bySpot.get(spot(r));
    if (list) list.push(r);
    else bySpot.set(spot(r), [r]);
  }
  const bet = rows
    .filter(isCandidate)
    .sort((a, b) => b.usd - a.usd || b.ts - a.ts)
    .find(
      (r) =>
        !undone(r, bySpot.get(spot(r)) ?? []) && !isMarketMaker(db, r.wallet),
    );
  if (!bet) return { nowSec, bet: null };

  const settled = settledAt(db, bet, since);
  const now = settled ?? livePrice(db, bet, nowSec);
  const pnlUsd = now == null ? null : shares(bet) * now - bet.usd;
  const state: TopBetState =
    settled != null
      ? settled >= 0.99
        ? "won"
        : settled <= 0.01
          ? "lost"
          : "split"
      : now != null
        ? "open"
        : "unknown";
  return {
    nowSec,
    bet: {
      wallet: bet.wallet,
      smart: bet.smart,
      title: bet.title,
      outcome: bet.outcome,
      conditionId: bet.conditionId,
      eventSlug: bet.eventSlug,
      usd: bet.usd,
      atLeast: bet.order.atLeast,
      price: bet.vwap,
      fills: bet.order.fills,
      ts: bet.ts,
      state,
      now,
      pnlUsd,
      pnlPct: pnlUsd == null ? null : pnlUsd / bet.usd,
    },
  };
}

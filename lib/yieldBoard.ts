import { readLadderInversions, type LadderInversionBoard } from "./ladderBoard";
import { settleOf, verdictOf } from "./calendarBoard";
import type { DB } from "./db";
import { categoriesFor } from "./eventCategory";
import { loadSettlementStates } from "./holdingsSettlement";
import { LATEST_FRESH_SEC } from "./marketSnapshot";
import { SNAPSHOT_STALE_AFTER_SEC } from "./seriesStatus";
import { readTailDbRows, tailInputOf } from "./tailBooks";
import {
  HOLDING_REWARD_RATE,
  HOLDING_REWARD_RATE_SINCE,
  holdingRewardApr,
  NEG_SUM_FRESH_SEC,
  rewardSides,
  sumEdges,
  TAIL_BOOK_FRESH_SEC,
  tailBookOrder,
  tailEligible,
  tailEntry,
  tailLead,
  tailListable,
  type RewardRow,
  type SumRow,
  type TailRow,
  type YieldBoard,
} from "./yieldRules";
import { readYieldRun, YIELD_STALE_AFTER_SEC } from "./yieldSweep";

// 尾盘年化与加总偏离(/yield,Coinglass 方向第三期 ④ G16 + G17,2026-11-11)的读取层。
//
// 两张表都从本地读,零上游:
//   - tail:行情快照里领先一边到了 90¢ 的市场(lib/marketSnapshot.ts 的 market_latest),
//     按卖一买进、拿到结算的收益率和年化现算(lib/yieldRules.ts 的 tailEntry);结算进度
//     和 /calendar 同一套(本站查的 UMA 结算记录优先,没有看 gamma 给的状态);卖一盘口是
//     那条循环最近 30 分钟内读的、读的又是现在领先那一边的才给(lib/tailBooks.ts)。
//   - sums:那条循环最近 30 分钟内读到的负风险事件加总(lib/negRiskSums.ts 的
//     neg_risk_sum),品类按事件现查(和 /category 一样,事件没查过品类就不算任何品类)。
//   - rewards(下一轮脑暴 W5,2026-12-11):行情快照里开了持仓奖励的市场(gamma 的
//     holdingRewardsEnabled),两边各按卖一买、买一卖,算奖励年化和一来一回的成本要拿几天
//     奖励才抵掉。尾盘表的行也带上奖励年化(reward),页面写成「年化 + 奖励」。
//
// 页面按离截止多久、品类、自选在浏览器里筛,这里给全部。只是展示和研究读数:不是建议,
// 不写 alerts,不进战绩、评分、信号总线和推送。

const round = (v: number | null): number | null =>
  v == null ? null : Math.round(v);

interface SumDbRow {
  event_slug: string;
  grp: string;
  read_at: number;
  title: string | null;
  augmented: number;
  markets: number;
  quoted: number;
  inactive: number;
  mid: number | null;
  ask: number | null;
  bid: number | null;
  fee_ask: number | null;
  fee_bid: number | null;
  lead_label: string | null;
  lead_price: number | null;
  vol24: number | null;
  oi: number | null;
  end_ts: number | null;
}

/** 负风险事件的加总:按扣费后的偏离从大到小,算不出的排在后面。 */
export function readSumRows(db: DB, nowSec: number): SumRow[] {
  const rows = db
    .prepare(
      `SELECT event_slug, grp, read_at, title, augmented, markets, quoted, inactive, mid,
              ask, bid, fee_ask, fee_bid, lead_label, lead_price, vol24, oi, end_ts
         FROM neg_risk_sum WHERE read_at >= ?`,
    )
    .all(nowSec - NEG_SUM_FRESH_SEC) as SumDbRow[];
  const cats = categoriesFor(
    db,
    rows.map((r) => r.event_slug),
  );
  const out: (SumRow & { best: number | null })[] = rows.map((r) => {
    const cat = cats[r.event_slug];
    const category = cat?.category || null;
    const row: SumRow = {
      eventSlug: r.event_slug,
      grp: r.grp,
      title: r.title || r.event_slug,
      category,
      subcategory: category ? cat?.subcategory || null : null,
      markets: r.markets,
      quoted: r.quoted,
      inactive: r.inactive,
      augmented: r.augmented === 1,
      mid: r.mid,
      ask: r.ask,
      bid: r.bid,
      feeAsk: r.fee_ask,
      feeBid: r.fee_bid,
      lead:
        r.lead_label != null && r.lead_price != null
          ? { label: r.lead_label, price: r.lead_price }
          : null,
      vol24: r.vol24,
      oi: r.oi,
      endTs: r.end_ts,
      readAt: r.read_at,
    };
    return { ...row, best: sumEdges(row).best };
  });
  out.sort(
    (a, b) =>
      (b.best ?? -Infinity) - (a.best ?? -Infinity) ||
      (b.vol24 ?? -1) - (a.vol24 ?? -1) ||
      (a.eventSlug < b.eventSlug ? -1 : a.eventSlug > b.eventSlug ? 1 : 0) ||
      (a.grp < b.grp ? -1 : 1),
  );
  return out.map(({ best: _best, ...row }) => row);
}

interface RewardDbRow {
  condition_id: string;
  title: string | null;
  event_slug: string | null;
  event_title: string | null;
  category: string | null;
  subcategory: string | null;
  outcome0: string | null;
  outcome1: string | null;
  price: number | null;
  price1: number | null;
  bid: number | null;
  ask: number | null;
  end_ts: number | null;
  neg_risk: number;
  fees_enabled: number;
  fee_rate: number | null;
  fee_exponent: number | null;
  vol24: number | null;
  liq: number | null;
}

/** 行情快照最近一轮(从 floor 起)里开了持仓奖励、在收单的市场,按 24h 成交从大到小。 */
export function readRewardRows(db: DB, floor: number): RewardRow[] {
  const rows = db
    .prepare(
      `SELECT condition_id, title, event_slug, event_title, category, subcategory,
              outcome0, outcome1, price, price1, bid, ask, end_ts, neg_risk,
              fees_enabled, fee_rate, fee_exponent, vol24, liq
         FROM market_latest
        WHERE seen_at >= ? AND holding_rewards = 1 AND accepting = 1
        ORDER BY vol24 DESC, condition_id`,
    )
    .all(floor) as RewardDbRow[];
  return rows.map((r) => ({
    conditionId: r.condition_id,
    title: r.title,
    eventSlug: r.event_slug,
    eventTitle: r.event_title,
    category: r.category,
    subcategory: r.subcategory,
    outcome0: r.outcome0,
    outcome1: r.outcome1,
    price: r.price,
    bid: r.bid,
    ask: r.ask,
    sides: rewardSides({
      price: r.price,
      price1: r.price1,
      bid: r.bid,
      ask: r.ask,
      feesEnabled: r.fees_enabled === 1,
      feeRate: r.fee_rate,
      feeExponent: r.fee_exponent,
    }),
    endTs: r.end_ts,
    negRisk: r.neg_risk === 1,
    vol24: round(r.vol24),
    liq: round(r.liq),
  }));
}

/** 从库里读一份。大约几毫秒:总表一两千行里挑尾盘的,加上一两百行加总。 */
/** 阶梯倒挂表(T35):读不出来不拖累整页,给 null。 */
function readLaddersSafe(db: DB, nowSec: number): LadderInversionBoard | null {
  try {
    return readLadderInversions(db, nowSec);
  } catch (e) {
    console.error("[yield] ladder read failed:", e);
    return null;
  }
}

export function readYieldBoard(db: DB, nowSec: number): YieldBoard {
  const run = readYieldRun(db);
  const passAt = run?.lastOkAt ?? null;
  const asOf =
    (
      db.prepare("SELECT MAX(seen_at) AS at FROM market_latest").get() as {
        at: number | null;
      }
    ).at ?? null;
  const board: YieldBoard = {
    nowSec,
    asOf,
    stale: false,
    partial: false,
    tail: [],
    tailNoQuote: 0,
    sums: readSumRows(db, nowSec),
    rewards: [],
    rewardKnown: false,
    rewardRate: { rate: HOLDING_REWARD_RATE, since: HOLDING_REWARD_RATE_SINCE },
    ladders: readLaddersSafe(db, nowSec),
    passAt,
    passStale: passAt != null && nowSec - passAt > YIELD_STALE_AFTER_SEC,
  };
  if (asOf == null) return board;

  const lastSweep = db
    .prepare("SELECT complete FROM series_sweep ORDER BY ts DESC LIMIT 1")
    .get() as { complete: number } | undefined;
  board.stale = nowSec - asOf > SNAPSHOT_STALE_AFTER_SEC;
  board.partial = lastSweep != null && lastSweep.complete !== 1;

  const floor = asOf - LATEST_FRESH_SEC;
  board.rewards = readRewardRows(db, floor);
  board.rewardKnown =
    board.rewards.length > 0 ||
    db
      .prepare(
        "SELECT 1 FROM market_latest WHERE seen_at >= ? AND holding_rewards IS NOT NULL LIMIT 1",
      )
      .get(floor) != null;

  const states = loadSettlementStates(db);
  const bookFloor = nowSec - TAIL_BOOK_FRESH_SEC;
  for (const r of readTailDbRows(db, floor)) {
    const input = tailInputOf(r);
    const e = tailEntry(input, nowSec);
    if (!e) {
      // 领先一边到了 90¢,却没有能用的卖一(没人挂、或者卖一已经是 $1)。
      if (tailEligible(input) && tailLead(input)) board.tailNoQuote++;
      continue;
    }
    if (!tailListable(e) || r.end_ts == null) continue;
    const settle = settleOf(r.condition_id, r.uma_status, states, nowSec);
    const book =
      r.book_at != null && r.book_at >= bookFloor && r.book_side === e.side
        ? {
            at: r.book_at,
            ask: r.book_ask,
            askUsd: r.book_ask_usd,
            depthUsd: r.book_depth_usd,
          }
        : null;
    const row: TailRow = {
      ...e,
      conditionId: r.condition_id,
      title: r.title,
      eventSlug: r.event_slug,
      eventTitle: r.event_title,
      category: r.category,
      subcategory: r.subcategory,
      outcome: e.side === 0 ? r.outcome0 : r.outcome1,
      endTs: r.end_ts,
      negRisk: r.neg_risk === 1,
      vol24: round(r.vol24),
      liq: round(r.liq),
      settle: settle
        ? {
            phase: settle.phase,
            verdict: verdictOf(settle.stored),
            source: settle.stored ? "resolutions" : "gamma",
          }
        : null,
      book,
      holdingRewards: input.holdingRewards ?? null,
      reward: input.holdingRewards
        ? holdingRewardApr(e.lead, e.entry + (e.fee ?? 0))
        : null,
    };
    board.tail.push(row);
  }
  board.tail.sort(
    (a, b) =>
      tailBookOrder(a, b) ||
      (b.vol24 ?? -1) - (a.vol24 ?? -1) ||
      (a.conditionId < b.conditionId ? -1 : 1),
  );
  return board;
}

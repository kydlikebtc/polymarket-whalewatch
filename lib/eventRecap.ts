import { ALERT_MARKET_EXPR, type DB } from "./db";
import { PRICE_SCALE } from "./marketSnapshot";
import { pushableSql } from "./shadowStrategy";

// 事件复盘（Y28，T18，2026-12-17）。大事件的最后一个市场结算满 24 小时后，把那一刻本站记下的
// 全部相关读数定稿成一页（event_recaps 一行，body 是 JSON），之后不再改写。全部读本地库，零上游。
//
// 什么算大事件（docs/plans/2026-12-17-y-series-phase2.md）：
//   - 事件总成交额 = 结算清零记录（settle_wipeout，只记 $10 万以上的市场）里这个事件各市场的全期
//     成交（gamma volumeNum）之和，不少于 RECAP_MIN_VOLUME_USD。小市场不在里面，所以是下限。
//     持有人门槛先不用（没有全事件持有人数的现成读数）。
//   - 事件下所有市场都已结算：行情字典（series_market）里这个事件的每个市场，要么有结算清零
//     记录，要么重仓结算进度里记了结算时刻，要么 48 小时没再出现在快照里、而且截止时间已过。
//   - 最后一个市场结算满 24 小时（给清零名单和大赢家榜留时间）。
//
// 页面五块（每块都只用本站当时记下的数，钱包只显示地址和 Polymarket 上公开的昵称）：
//   1. 赚得最多（大赢家榜出现记录）和亏得最多（清零记录里每个市场前 10）的钱包，都是下限。
//   2. 聪明钱站对了没有：结算前最后一次持仓存档里，池内钱包在赢的一侧的建仓成本占比。
//   3. 谁在消息出来前进场：结算前至少 24 小时、买在赢的一侧的大额或聪明钱提醒，带钱包年龄。
//   4. 本站当时报过什么：这个事件的提醒和对外推送的策略信号（信号带当天存证链的摘要）。
//   5. 成交最大（负风险事件取结算为「是」的）那个市场赢的一侧的日线和几个关键时点。

export const RECAP_VERSION = 1;
export const RECAP_MIN_VOLUME_USD = 5_000_000;
/** 最后一个市场结算后等多久再定稿。 */
export const RECAP_SETTLE_WAIT_SEC = 24 * 3600;
/** 只看最近多少天结算的事件（第一次上线时也只回填这么多）。 */
export const RECAP_LOOKBACK_DAYS = 30;
/** 一轮最多定稿几页。 */
export const RECAP_MAX_PER_ROUND = 5;
/** 快照里多久没再出现、而且截止时间已过，就当它结束了。 */
export const RECAP_STALE_SEC = 48 * 3600;
/** 提醒要比结算早多少才算「消息出来前」。 */
export const RECAP_EARLY_SEC = 24 * 3600;
export const RECAP_TOP_WALLETS = 10;
export const RECAP_MAX_EARLY = 20;
export const RECAP_MAX_ALERTS = 30;
export const RECAP_MAX_MARKETS = 60;

const DAY = 86_400;

export interface RecapMarket {
  conditionId: string;
  title: string | null;
  slug: string | null;
  winner: string | null;
  loser: string | null;
  /** 赢的一侧是第几个结果（0 / 1）。 */
  winnerIndex: number;
  volumeUsd: number | null;
  closedAt: number;
  /** 输的一侧前 100 名持有人里归零的人数；null = 名单没读到。 */
  holders: number | null;
  /** 名单满 100 人：实际只会更多。 */
  capped: boolean;
  /** 归零的建仓成本（读到成本的那部分）。 */
  costUsd: number | null;
}

export interface RecapLoser {
  wallet: string;
  costUsd: number;
  shares: number;
  /** 两边都持有（对冲过）。 */
  bothSides: boolean;
  markets: number;
}

export interface RecapWinner {
  wallet: string;
  /** Polymarket 上公开的昵称（榜上给的）。 */
  name: string | null;
  pnlUsd: number;
  costUsd: number;
  payoutUsd: number;
  markets: number;
}

export interface RecapSmart {
  /** 读的是哪一天的持仓存档（UTC 日）和它的快照时刻。 */
  day: string;
  snapshotTs: number;
  winCostUsd: number;
  totalCostUsd: number;
  /** 赢的一侧占比（0–1）；totalCostUsd 为 0 时 null。 */
  share: number | null;
  winWallets: number;
  loseWallets: number;
  markets: number;
}

export interface RecapAlert {
  id: number;
  at: number;
  type: string;
  conditionId: string;
  title: string | null;
  wallet: string | null;
  side: string;
  outcome: string | null;
  price: number | null;
  usd: number | null;
  /** 1 赢 / 0 输 / null 没判（平局或没结算记录）。 */
  won: number | null;
}

export interface RecapEarly extends RecapAlert {
  hoursBefore: number;
  /** 提醒那一刻钱包有几天（第一次链上活动起算）；null = 没读到。 */
  walletAgeDays: number | null;
}

export interface RecapSignal {
  id: number;
  at: number;
  strategy: string | null;
  conditionId: string;
  title: string | null;
  outcome: string;
  entryPrice: number | null;
  won: number | null;
  /** 发出那天（UTC），当天的存证链摘要（前 16 位）；null = 那天没有存证行。 */
  day: string;
  digest: string | null;
}

export interface RecapPricePoint {
  ts: number;
  /** 赢的一侧的价格（0–1）。 */
  price: number;
}

export interface RecapMoment {
  kind: "first_alert" | "low" | "cross_50" | "last";
  ts: number;
  price: number | null;
}

export interface RecapPrice {
  conditionId: string;
  title: string | null;
  outcome: string | null;
  points: RecapPricePoint[];
  moments: RecapMoment[];
}

export interface RecapBody {
  v: number;
  eventSlug: string;
  title: string | null;
  firstClosedAt: number;
  settledAt: number;
  volumeUsd: number;
  negRisk: boolean;
  markets: RecapMarket[];
  marketCount: number;
  winners: RecapWinner[];
  losers: RecapLoser[];
  smart: RecapSmart | null;
  early: RecapEarly[];
  earlyTotal: number;
  alerts: RecapAlert[];
  alertsTotal: number;
  signals: RecapSignal[];
  price: RecapPrice | null;
}

export interface EventRecap {
  eventSlug: string;
  frozenAt: number;
  body: RecapBody;
}

export interface RecapListItem {
  eventSlug: string;
  title: string | null;
  settledAt: number;
  frozenAt: number;
  volumeUsd: number;
  marketCount: number;
  smartShare: number | null;
  topWinner: RecapWinner | null;
  topLoser: RecapLoser | null;
}

// ---------------------------------------------------------------- 候选

interface WipeRow {
  id: number;
  condition_id: string;
  closed_at: number;
  market_id: number | null;
  slug: string | null;
  title: string | null;
  event_slug: string;
  event_title: string | null;
  loser: number;
  loser_name: string | null;
  winner_name: string | null;
  neg_risk: number;
  vol: number | null;
  holders: number | null;
  capped: number;
  cost: number | null;
}

export interface RecapCandidate {
  eventSlug: string;
  volumeUsd: number;
  settledAt: number;
}

/**
 * 够门槛、最后一个市场结算满 24 小时、还没定稿的事件，按结算时间从早到晚。只看最近
 * RECAP_LOOKBACK_DAYS 天里有市场结算的事件；「都结算了」另外判（allSettled）。
 */
export function recapCandidates(db: DB, nowSec: number): RecapCandidate[] {
  const rows = db
    .prepare(
      `SELECT event_slug AS slug, SUM(COALESCE(vol, 0)) AS total_vol, MAX(closed_at) AS last_close
         FROM settle_wipeout
        WHERE event_slug IS NOT NULL AND event_slug <> ''
          AND event_slug IN (SELECT DISTINCT event_slug FROM settle_wipeout WHERE closed_at >= ?)
          AND event_slug NOT IN (SELECT event_slug FROM event_recaps)
        GROUP BY event_slug
       HAVING total_vol >= ? AND last_close <= ?
        ORDER BY last_close, event_slug`,
    )
    .all(
      nowSec - RECAP_LOOKBACK_DAYS * DAY,
      RECAP_MIN_VOLUME_USD,
      nowSec - RECAP_SETTLE_WAIT_SEC,
    ) as { slug: string; total_vol: number; last_close: number }[];
  return rows.map((r) => ({
    eventSlug: r.slug,
    volumeUsd: r.total_vol,
    settledAt: r.last_close,
  }));
}

/**
 * 事件下在快照里出现过的市场是不是都结算了：每个都有结算清零记录，或者重仓结算进度里有结算
 * 时刻，或者 48 小时没再出现在快照里而且截止时间已过（没有截止时间的也算）。
 */
export function allSettled(db: DB, eventSlug: string, nowSec: number): boolean {
  const open = db
    .prepare(
      `SELECT COUNT(*) AS n FROM series_market m
        WHERE m.event_slug = ?
          AND NOT EXISTS (SELECT 1 FROM settle_wipeout w WHERE w.condition_id = m.condition_id)
          AND NOT EXISTS (SELECT 1 FROM settlement_watch s
                           WHERE s.condition_id = m.condition_id AND s.resolved_at IS NOT NULL)
          AND NOT (m.updated_at < ? AND COALESCE(m.end_ts, 0) < ?)`,
    )
    .get(eventSlug, nowSec - RECAP_STALE_SEC, nowSec) as { n: number };
  return open.n === 0;
}

// ---------------------------------------------------------------- 生成

const num = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;
const str = (v: unknown): string | null =>
  typeof v === "string" && v !== "" ? v : null;
const utcDay = (sec: number) => new Date(sec * 1000).toISOString().slice(0, 10);
const round2 = (n: number) => Math.round(n * 100) / 100;
const round4 = (n: number) => Math.round(n * 10_000) / 10_000;

function wipeRows(db: DB, eventSlug: string): WipeRow[] {
  return db
    .prepare(
      `SELECT id, condition_id, closed_at, market_id, slug, title, event_slug, event_title, loser,
              loser_name, winner_name, neg_risk, vol, holders, capped, cost
         FROM settle_wipeout WHERE event_slug = ?
        ORDER BY COALESCE(vol, 0) DESC, condition_id`,
    )
    .all(eventSlug) as WipeRow[];
}

function readLosers(db: DB, rows: WipeRow[]): RecapLoser[] {
  const byWallet = new Map<
    string,
    { cost: number; shares: number; both: boolean; markets: Set<string> }
  >();
  const q = db.prepare(
    `SELECT wallet, shares, cost, both_sides FROM settle_wipeout_loser
      WHERE closed_at = ? AND wipeout_id = ?`,
  );
  for (const w of rows) {
    for (const l of q.all(w.closed_at, w.id) as {
      wallet: string;
      shares: number;
      cost: number | null;
      both_sides: number;
    }[]) {
      const key = l.wallet.toLowerCase();
      const cur = byWallet.get(key) ?? {
        cost: 0,
        shares: 0,
        both: false,
        markets: new Set<string>(),
      };
      cur.cost += l.cost ?? 0;
      cur.shares += l.shares;
      cur.both = cur.both || l.both_sides === 1;
      cur.markets.add(w.condition_id);
      byWallet.set(key, cur);
    }
  }
  return [...byWallet.entries()]
    .filter(([, v]) => v.cost > 0)
    .sort((a, b) => b[1].cost - a[1].cost || (a[0] < b[0] ? -1 : 1))
    .slice(0, RECAP_TOP_WALLETS)
    .map(([wallet, v]) => ({
      wallet,
      costUsd: Math.round(v.cost),
      shares: Math.round(v.shares),
      bothSides: v.both,
      markets: v.markets.size,
    }));
}

function readWinners(db: DB, eventSlug: string, cids: string[]): RecapWinner[] {
  const marks = cids.map(() => "?").join(",");
  const rows = db
    .prepare(
      `SELECT win_key, wallet, name, pnl_usd, cost_usd, payout_usd, condition_id
         FROM big_win_sightings
        WHERE event_slug = ?${cids.length ? ` OR lower(condition_id) IN (${marks})` : ""}`,
    )
    .all(eventSlug, ...cids) as {
    win_key: string;
    wallet: string;
    name: string | null;
    pnl_usd: number;
    cost_usd: number;
    payout_usd: number;
    condition_id: string | null;
  }[];
  const byWallet = new Map<
    string,
    {
      name: string | null;
      pnl: number;
      cost: number;
      payout: number;
      markets: Set<string>;
    }
  >();
  for (const r of rows) {
    const key = r.wallet.toLowerCase();
    const cur = byWallet.get(key) ?? {
      name: null,
      pnl: 0,
      cost: 0,
      payout: 0,
      markets: new Set<string>(),
    };
    cur.name = cur.name ?? str(r.name);
    cur.pnl += r.pnl_usd;
    cur.cost += r.cost_usd;
    cur.payout += r.payout_usd;
    cur.markets.add(r.condition_id ?? r.win_key);
    byWallet.set(key, cur);
  }
  return [...byWallet.entries()]
    .filter(([, v]) => v.pnl > 0)
    .sort((a, b) => b[1].pnl - a[1].pnl || (a[0] < b[0] ? -1 : 1))
    .slice(0, RECAP_TOP_WALLETS)
    .map(([wallet, v]) => ({
      wallet,
      name: v.name,
      pnlUsd: Math.round(v.pnl),
      costUsd: Math.round(v.cost),
      payoutUsd: Math.round(v.payout),
      markets: v.markets.size,
    }));
}

function readSmart(db: DB, rows: WipeRow[]): RecapSmart | null {
  let winCost = 0;
  let total = 0;
  let winWallets = 0;
  let loseWallets = 0;
  let markets = 0;
  let lastDay: string | null = null;
  let lastTs = 0;
  const q = db.prepare(
    `SELECT day, outcome_index, wallets, cost_usd, snapshot_ts FROM smart_positions_daily
      WHERE day BETWEEN ? AND ? AND condition_id = ? AND snapshot_ts <= ?
      ORDER BY day DESC`,
  );
  for (const w of rows) {
    const all = q.all(
      utcDay(w.closed_at - 3 * DAY),
      utcDay(w.closed_at),
      w.condition_id,
      w.closed_at,
    ) as {
      day: string;
      outcome_index: number;
      wallets: number;
      cost_usd: number;
      snapshot_ts: number;
    }[];
    if (all.length === 0) continue;
    const day = all[0].day;
    markets++;
    for (const r of all.filter((x) => x.day === day)) {
      total += r.cost_usd;
      if (r.outcome_index === 1 - w.loser) {
        winCost += r.cost_usd;
        winWallets += r.wallets;
      } else {
        loseWallets += r.wallets;
      }
      if (r.snapshot_ts > lastTs) {
        lastTs = r.snapshot_ts;
        lastDay = r.day;
      }
    }
  }
  if (markets === 0 || lastDay == null) return null;
  return {
    day: lastDay,
    snapshotTs: lastTs,
    winCostUsd: Math.round(winCost),
    totalCostUsd: Math.round(total),
    share: total > 0 ? round4(winCost / total) : null,
    winWallets,
    loseWallets,
    markets,
  };
}

interface AlertDb {
  id: number;
  type: string;
  payload: string;
  created_at: number;
  won: number | null;
}

interface AlertHit {
  alert: RecapAlert;
  wipe: WipeRow;
  outcomeIndex: number | null;
}

function readAlerts(db: DB, rows: WipeRow[]): AlertHit[] {
  const q = db.prepare(
    `SELECT a.id, a.type, a.payload, a.created_at, ao.won FROM alerts a
       LEFT JOIN alert_outcomes ao ON ao.alert_id = a.id
      WHERE ${ALERT_MARKET_EXPR.replaceAll("payload", "a.payload")} = ?
        AND a.created_at <= ?
        AND a.type IN ('large', 'smart', 'consensus', 'cohort')
      ORDER BY a.created_at, a.id`,
  );
  const out: AlertHit[] = [];
  for (const w of rows) {
    for (const r of q.all(
      w.condition_id.toLowerCase(),
      w.closed_at,
    ) as AlertDb[]) {
      let p: Record<string, unknown>;
      try {
        p = JSON.parse(r.payload) as Record<string, unknown>;
      } catch {
        continue;
      }
      const size = num(p.size);
      const price = num(p.price) ?? num(p.avgBuyPrice);
      const usd =
        num(p.usd) ??
        num(p.totalUsd) ??
        (size != null && price != null ? size * price : null);
      out.push({
        wipe: w,
        outcomeIndex: num(p.outcomeIndex),
        alert: {
          id: r.id,
          at: r.created_at,
          type: r.type,
          conditionId: w.condition_id,
          title: str(p.title) ?? w.title,
          wallet: str(p.proxyWallet)?.toLowerCase() ?? null,
          side: str(p.side) ?? "BUY",
          outcome: str(p.outcome),
          price: price == null ? null : round4(price),
          usd: usd == null ? null : Math.round(usd),
          won: r.won ?? null,
        },
      });
    }
  }
  out.sort((a, b) => a.alert.at - b.alert.at || a.alert.id - b.alert.id);
  return out;
}

function onWinner(
  a: RecapAlert,
  w: WipeRow,
  outcomeIndex: number | null,
): boolean {
  if (outcomeIndex != null) return outcomeIndex === 1 - w.loser;
  return (
    a.outcome != null &&
    w.winner_name != null &&
    a.outcome.toLowerCase() === w.winner_name.toLowerCase()
  );
}

function readEarly(db: DB, alerts: AlertHit[]): RecapEarly[] {
  const age = db.prepare("SELECT first_ts FROM wallet_age WHERE wallet = ?");
  const out: RecapEarly[] = [];
  for (const { alert, wipe, outcomeIndex } of alerts) {
    if (alert.type !== "large" && alert.type !== "smart") continue;
    if (alert.side !== "BUY") continue;
    if (alert.at > wipe.closed_at - RECAP_EARLY_SEC) continue;
    if (!onWinner(alert, wipe, outcomeIndex)) continue;
    const first = alert.wallet
      ? ((age.get(alert.wallet) as { first_ts: number | null } | undefined)
          ?.first_ts ?? null)
      : null;
    out.push({
      ...alert,
      hoursBefore: Math.round(((wipe.closed_at - alert.at) / 3600) * 10) / 10,
      walletAgeDays:
        first != null && first <= alert.at
          ? Math.floor((alert.at - first) / DAY)
          : null,
    });
  }
  return out;
}

function readSignals(db: DB, rows: WipeRow[]): RecapSignal[] {
  if (rows.length === 0) return [];
  const marks = rows.map(() => "?").join(",");
  const sigs = db
    .prepare(
      `SELECT s.id, s.emitted_at, f.name, s.condition_id, s.title, s.outcome, s.entry_price,
              s.reference_price, s.won
         FROM strategy_signals s JOIN follow_strategies f ON f.id = s.strategy_id
        WHERE lower(s.condition_id) IN (${marks}) AND ${pushableSql("f")}
        ORDER BY s.emitted_at, s.id`,
    )
    .all(...rows.map((r) => r.condition_id.toLowerCase())) as {
    id: number;
    emitted_at: number;
    name: string | null;
    condition_id: string;
    title: string | null;
    outcome: string;
    entry_price: number | null;
    reference_price: number | null;
    won: number | null;
  }[];
  const dig = db.prepare("SELECT digest FROM signal_digests WHERE day = ?");
  return sigs.map((s) => {
    const day = utcDay(s.emitted_at);
    const d = dig.get(day) as { digest: string } | undefined;
    const price = s.entry_price ?? s.reference_price;
    return {
      id: s.id,
      at: s.emitted_at,
      strategy: s.name,
      conditionId: s.condition_id,
      title: s.title,
      outcome: s.outcome,
      entryPrice: price == null ? null : round4(price),
      won: s.won ?? null,
      day,
      digest: d ? d.digest.slice(0, 16) : null,
    };
  });
}

/** 负风险事件取结算为「是」的市场里成交最大的；否则取成交最大的。 */
function priceMarket(rows: WipeRow[]): WipeRow | null {
  if (rows.length === 0) return null;
  const yes = rows.filter(
    (r) => r.neg_risk === 1 && (r.winner_name ?? "").toLowerCase() === "yes",
  );
  return (yes.length ? yes : rows)[0];
}

function readPrice(
  db: DB,
  w: WipeRow | null,
  firstAlertAt: number | null,
): RecapPrice | null {
  if (!w) return null;
  const marketId =
    w.market_id ??
    (
      db
        .prepare("SELECT id FROM series_market WHERE condition_id = ?")
        .get(w.condition_id) as { id: number } | undefined
    )?.id ??
    null;
  if (marketId == null) return null;
  const rows = db
    .prepare(
      `SELECT ts, c FROM series_market_1d WHERE market_id = ? AND ts <= ? AND c IS NOT NULL
        ORDER BY ts`,
    )
    .all(marketId, w.closed_at) as { ts: number; c: number }[];
  if (rows.length === 0) return null;
  const winIdx = 1 - w.loser;
  const points = rows.map((r) => {
    const p0 = r.c / PRICE_SCALE;
    return { ts: r.ts, price: round4(winIdx === 0 ? p0 : 1 - p0) };
  });
  const moments: RecapMoment[] = [];
  if (firstAlertAt != null) {
    const at = points.filter((p) => p.ts <= firstAlertAt).at(-1);
    moments.push({
      kind: "first_alert",
      ts: firstAlertAt,
      price: at?.price ?? null,
    });
  }
  const low = points.reduce((m, p) => (p.price < m.price ? p : m), points[0]);
  moments.push({ kind: "low", ts: low.ts, price: low.price });
  const cross = points.find(
    (p, i) => i > 0 && p.price >= 0.5 && points[i - 1].price < 0.5,
  );
  if (cross)
    moments.push({ kind: "cross_50", ts: cross.ts, price: cross.price });
  const last = points[points.length - 1];
  moments.push({ kind: "last", ts: last.ts, price: last.price });
  moments.sort((a, b) => a.ts - b.ts);
  return {
    conditionId: w.condition_id,
    title: w.title,
    outcome: w.winner_name,
    points,
    moments,
  };
}

/** 照本地库此刻的读数生成一个事件的复盘内容；事件没有结算清零记录时 null。 */
export function buildRecap(db: DB, eventSlug: string): RecapBody | null {
  const rows = wipeRows(db, eventSlug);
  if (rows.length === 0) return null;
  const cids = rows.map((r) => r.condition_id.toLowerCase());
  const alerts = readAlerts(db, rows);
  const early = readEarly(db, alerts);
  const pm = priceMarket(rows);
  const firstAlert = pm
    ? (alerts.find((a) => a.wipe.condition_id === pm.condition_id)?.alert.at ??
      null)
    : null;
  return {
    v: RECAP_VERSION,
    eventSlug,
    title: rows.find((r) => r.event_title)?.event_title ?? rows[0].title,
    firstClosedAt: Math.min(...rows.map((r) => r.closed_at)),
    settledAt: Math.max(...rows.map((r) => r.closed_at)),
    volumeUsd: Math.round(rows.reduce((s, r) => s + (r.vol ?? 0), 0)),
    negRisk: rows.some((r) => r.neg_risk === 1),
    marketCount: rows.length,
    markets: rows.slice(0, RECAP_MAX_MARKETS).map((r) => ({
      conditionId: r.condition_id,
      title: r.title,
      slug: r.slug,
      winner: r.winner_name,
      loser: r.loser_name,
      winnerIndex: 1 - r.loser,
      volumeUsd: r.vol,
      closedAt: r.closed_at,
      holders: r.holders,
      capped: r.capped === 1,
      costUsd: r.cost,
    })),
    winners: readWinners(db, eventSlug, cids),
    losers: readLosers(db, rows),
    smart: readSmart(db, rows),
    early: early.slice(0, RECAP_MAX_EARLY),
    earlyTotal: early.length,
    alerts: alerts.slice(0, RECAP_MAX_ALERTS).map((a) => a.alert),
    alertsTotal: alerts.length,
    signals: readSignals(db, rows),
    price: readPrice(db, pm, firstAlert),
  };
}

export interface RecapFreezeResult {
  frozen: string[];
  /** 够门槛、等了 24 小时，但事件里还有市场没结算的。 */
  waiting: number;
}

/**
 * 定稿：够门槛、事件下市场都结算了、最后一个结算满 24 小时的事件，一轮最多 RECAP_MAX_PER_ROUND 个。
 * 主键冲突跳过（已定稿的不改）。
 */
export function freezeRecaps(
  db: DB,
  nowSec: number,
  opts: { max?: number } = {},
): RecapFreezeResult {
  const max = opts.max ?? RECAP_MAX_PER_ROUND;
  const ins = db.prepare(
    `INSERT INTO event_recaps (event_slug, frozen_at, settled_at, volume_usd, title, body)
     VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(event_slug) DO NOTHING`,
  );
  const out: RecapFreezeResult = { frozen: [], waiting: 0 };
  for (const c of recapCandidates(db, nowSec)) {
    if (out.frozen.length >= max) break;
    if (!allSettled(db, c.eventSlug, nowSec)) {
      out.waiting++;
      continue;
    }
    const body = buildRecap(db, c.eventSlug);
    if (!body) continue;
    const r = ins.run(
      c.eventSlug,
      nowSec,
      body.settledAt,
      body.volumeUsd,
      body.title,
      JSON.stringify(body),
    );
    if (r.changes > 0) out.frozen.push(c.eventSlug);
  }
  return out;
}

// ---------------------------------------------------------------- 读

function parseBody(raw: string): RecapBody | null {
  try {
    const b = JSON.parse(raw) as RecapBody;
    return b && typeof b === "object" && typeof b.eventSlug === "string"
      ? b
      : null;
  } catch {
    return null;
  }
}

export function getRecap(db: DB, eventSlug: string): EventRecap | null {
  const row = db
    .prepare(
      "SELECT event_slug, frozen_at, body FROM event_recaps WHERE event_slug = ?",
    )
    .get(eventSlug) as
    | { event_slug: string; frozen_at: number; body: string }
    | undefined;
  if (!row) return null;
  const body = parseBody(row.body);
  return body
    ? { eventSlug: row.event_slug, frozenAt: row.frozen_at, body }
    : null;
}

/** 列表页：按结算时间从新到旧。 */
export function listRecaps(db: DB, limit = 200): RecapListItem[] {
  const rows = db
    .prepare(
      `SELECT event_slug, frozen_at, body FROM event_recaps
        ORDER BY settled_at DESC, event_slug LIMIT ?`,
    )
    .all(limit) as { event_slug: string; frozen_at: number; body: string }[];
  const out: RecapListItem[] = [];
  for (const r of rows) {
    const b = parseBody(r.body);
    if (!b) continue;
    out.push({
      eventSlug: r.event_slug,
      title: b.title,
      settledAt: b.settledAt,
      frozenAt: r.frozen_at,
      volumeUsd: b.volumeUsd,
      marketCount: b.marketCount,
      smartShare: b.smart?.share ?? null,
      topWinner: b.winners[0] ?? null,
      topLoser: b.losers[0] ?? null,
    });
  }
  return out;
}

/** 站点地图：全部定稿过的事件。 */
export function recapSlugs(db: DB): { slug: string; frozenAt: number }[] {
  return (
    db
      .prepare(
        "SELECT event_slug, frozen_at FROM event_recaps ORDER BY settled_at DESC",
      )
      .all() as { event_slug: string; frozen_at: number }[]
  ).map((r) => ({ slug: r.event_slug, frozenAt: r.frozen_at }));
}

/** 地址里的事件短名：小写字母、数字和连字符。 */
export function parseRecapSlug(raw: string): string | null {
  const s = decodeURIComponent(raw).trim().toLowerCase();
  return /^[a-z0-9][a-z0-9-]{0,199}$/.test(s) ? s : null;
}

/** 给 X 帖和分享图用的一句话数字。 */
export function recapHeadline(b: RecapBody): {
  winnerUsd: number | null;
  loserUsd: number | null;
  smartPct: number | null;
} {
  return {
    winnerUsd: b.winners[0]?.pnlUsd ?? null,
    loserUsd: b.losers[0]?.costUsd ?? null,
    smartPct: b.smart?.share == null ? null : round2(b.smart.share * 100),
  };
}

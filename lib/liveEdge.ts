import { ALERT_MARKET_EXPR, type DB } from "./db";
import { clusteredInterval } from "./outcomeStats";
import {
  SPORTS_CAVEAT,
  SPORTS_KEEP_DAYS,
  readGameTimeline,
  readSportsScoresStatus,
  type GameTimeline,
  type SportsScoresStatus,
} from "./sportsScores";

// 比分 × 大单（Y14，T39）：比分变化之后 30 秒内的大额成交标「比分变化后」，市场卡上看先后；/manage 回看这类成交多的
// 钱包（「赛中快手」）准不准。
//
// - 比分变化 = sports_scores 里 change = 'score' 的行（T38 录的；第一次收到的那行和只换节、换状态的不算）。变化的
//   时刻取上游的 last_update（src_ts），没有就用本站收到的时刻（ts）：比分流可能延迟，用本站收到的时刻会把紧跟着
//   比分的成交漏掉。
// - 大额成交 = 本站记下的大额、聪明钱告警（alerts type large / smart），按成交时刻（payload.timestamp）比；同一笔成交
//   既是大额又是聪明钱只算一次。
// - **只展示**：比分流官方说明仅供参考、可能延迟或有误。这个标签不进任何信号、评分、战绩和推送；回看卡只在 /manage。
// - 回看卡：sports_scores 只留 30 天，所以只能回看 30 天。标签成交不少于 10 笔的钱包，押中率和市场当时给的胜率
//   （买 = 成交价，卖 = 1 − 成交价，和信号战绩同一个口径）比，差值是超额；区间按市场聚簇，不到 20 个市场写样本不足。
//   和「事件前异常押注回看」（lib/freshLongshots.ts）同一种做法。

export const LIVE_EDGE_WINDOW_SEC = 30;
export const LIVE_EDGE_LABEL = "比分变化后";
/** 回看多少天：比分只留这么久。 */
export const LIVE_EDGE_DAYS = SPORTS_KEEP_DAYS;
/** 回看卡列出的钱包：标签成交至少这么多笔。 */
export const LIVE_EDGE_MIN_TRADES = 10;
/** 押中率至少要这么多个市场才下结论。 */
export const LIVE_EDGE_MIN_MARKETS = 20;
/** 回看卡最多列这么多个钱包。 */
export const LIVE_EDGE_MAX_WALLETS = 20;
/** 市场卡最多带这么多笔大单。 */
const CARD_MAX_TRADES = 200;
/** 市场卡读比赛前后多久的大单。 */
const CARD_PAD_SEC = 3600;

export interface ScoreChange {
  /** 变化的时刻：上游 last_update，没有就是本站收到的时刻。 */
  at: number;
  score: string | null;
  period: string | null;
}

/**
 * 一笔成交是不是在某次比分变化之后 30 秒内（含 0 秒和 30 秒）：是就返回最近的那次变化，不是返回 null。
 * changes 按 at 从早到晚排好。纯函数。
 */
export function afterScoreChange(
  tradeTs: number,
  changes: readonly ScoreChange[],
  windowSec = LIVE_EDGE_WINDOW_SEC,
): ScoreChange | null {
  // 二分：最后一个 at ≤ tradeTs 的。
  let lo = 0;
  let hi = changes.length - 1;
  let hit = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (changes[mid].at <= tradeTs) {
      hit = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  if (hit < 0) return null;
  const c = changes[hit];
  return tradeTs - c.at <= windowSec ? c : null;
}

/** 时间轴里的比分变化（change = 'score'），按时刻排好。 */
export function scoreChangesOf(t: GameTimeline | null): ScoreChange[] {
  if (!t) return [];
  return t.rows
    .filter((r) => r.change === "score")
    .map((r) => ({ at: r.srcTs ?? r.ts, score: r.score, period: r.period }))
    .sort((a, b) => a.at - b.at);
}

interface AlertRow {
  id: number;
  type: string;
  created_at: number;
  payload: string;
  resolved?: number | null;
  won?: number | null;
}

export interface BigTrade {
  alertId: number;
  type: "large" | "smart";
  at: number;
  wallet: string;
  cid: string;
  eventSlug: string;
  title: string;
  outcome: string;
  side: "BUY" | "SELL";
  price: number;
  usd: number;
  key: string;
  resolved: boolean;
  won: boolean | null;
}

const num = (v: unknown): number | null => {
  const n = typeof v === "string" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : null;
};

function parseTrade(r: AlertRow): BigTrade | null {
  if (r.type !== "large" && r.type !== "smart") return null;
  let p: Record<string, unknown>;
  try {
    p = JSON.parse(r.payload) as Record<string, unknown>;
  } catch {
    return null;
  }
  const price = num(p.price);
  const size = num(p.size);
  if (p.side !== "BUY" && p.side !== "SELL") return null;
  if (typeof p.proxyWallet !== "string" || typeof p.conditionId !== "string")
    return null;
  if (price == null || price <= 0 || price >= 1 || size == null || size <= 0)
    return null;
  const wallet = p.proxyWallet.toLowerCase();
  const at = num(p.timestamp) ?? r.created_at;
  return {
    alertId: r.id,
    type: r.type,
    at,
    wallet,
    cid: p.conditionId.toLowerCase(),
    eventSlug: String(p.eventSlug ?? "").toLowerCase(),
    title: String(p.title ?? ""),
    outcome: String(p.outcome ?? ""),
    side: p.side,
    price,
    usd: size * price,
    key: [
      wallet,
      String(p.transactionHash ?? r.id),
      String(p.asset ?? ""),
      p.side,
      at,
    ].join("|"),
    resolved: r.resolved === 1,
    won: r.won == null ? null : r.won === 1,
  };
}

/** 同一笔成交既是大额又是聪明钱：留一条（聪明钱那条，它多一层意思）。 */
function dedupe(trades: BigTrade[]): BigTrade[] {
  const by = new Map<string, BigTrade>();
  for (const t of trades) {
    const had = by.get(t.key);
    if (!had || (had.type === "large" && t.type === "smart")) by.set(t.key, t);
  }
  return [...by.values()];
}

// ------------------------------------------------------------------ 市场卡

export interface CardTrade {
  alertId: number;
  type: "large" | "smart";
  at: number;
  wallet: string;
  outcome: string;
  side: "BUY" | "SELL";
  price: number;
  usd: number;
  /** 比分变化后 30 秒内：那次变化；不是就是 null。 */
  afterScore: { at: number; score: string | null; lagSec: number } | null;
}

export interface MarketScores {
  conditionId: string;
  eventSlug: string;
  timeline: GameTimeline;
  trades: CardTrade[];
  /** 比赛前后这段时间里本站记下的大单比上限多：只带最后 200 笔。 */
  truncated: boolean;
  windowSec: number;
  caveat: string;
}

function eventSlugOf(db: DB, cid: string): string | null {
  const row = db
    .prepare(
      "SELECT event_slug FROM market_latest WHERE condition_id = ? AND event_slug IS NOT NULL",
    )
    .get(cid) as { event_slug: string } | undefined;
  if (row?.event_slug) return row.event_slug.toLowerCase();
  // 行情快照里没有（结算了、掉出快照）：看这个市场最近一条告警写的事件。
  const a = db
    .prepare(
      `SELECT json_extract(payload, '$.eventSlug') AS slug FROM alerts
        WHERE ${ALERT_MARKET_EXPR} = ? ORDER BY created_at DESC LIMIT 1`,
    )
    .get(cid) as { slug: string | null } | undefined;
  return typeof a?.slug === "string" && a.slug ? a.slug.toLowerCase() : null;
}

/** 市场卡的比分时间轴和这段时间的大单（标上「比分变化后」）。这个市场没有比分就是 null。只读本地表。 */
export function readMarketScores(
  db: DB,
  conditionId: string,
): MarketScores | null {
  const cid = conditionId.toLowerCase();
  const eventSlug = eventSlugOf(db, cid);
  if (!eventSlug) return null;
  const timeline = readGameTimeline(db, eventSlug);
  if (!timeline || timeline.rows.length === 0) return null;
  const changes = scoreChangesOf(timeline);
  const first = timeline.rows[0].ts;
  const last = timeline.rows[timeline.rows.length - 1].ts;
  const rows = db
    .prepare(
      `SELECT id, type, created_at, payload FROM alerts
        WHERE ${ALERT_MARKET_EXPR} = ? AND created_at >= ? AND created_at <= ? AND type IN ('large', 'smart')
        ORDER BY created_at DESC LIMIT ?`,
    )
    .all(
      cid,
      first - CARD_PAD_SEC,
      last + CARD_PAD_SEC,
      CARD_MAX_TRADES * 2 + 1,
    ) as AlertRow[];
  const all = dedupe(
    rows.map(parseTrade).filter((t): t is BigTrade => t != null),
  ).sort((a, b) => a.at - b.at || a.alertId - b.alertId);
  const truncated =
    all.length > CARD_MAX_TRADES || rows.length > CARD_MAX_TRADES * 2;
  const trades = all.slice(-CARD_MAX_TRADES).map((t): CardTrade => {
    const c = afterScoreChange(t.at, changes);
    return {
      alertId: t.alertId,
      type: t.type,
      at: t.at,
      wallet: t.wallet,
      outcome: t.outcome,
      side: t.side,
      price: t.price,
      usd: t.usd,
      afterScore: c ? { at: c.at, score: c.score, lagSec: t.at - c.at } : null,
    };
  });
  return {
    conditionId: cid,
    eventSlug,
    timeline,
    trades,
    truncated,
    windowSec: LIVE_EDGE_WINDOW_SEC,
    caveat: SPORTS_CAVEAT,
  };
}

// ------------------------------------------------------------------ 回看卡「赛中快手」

export interface LiveEdgeStats {
  trades: number;
  markets: number;
  usd: number;
  resolved: number;
  won: number;
  winRate: number | null;
  winInterval: { lo: number; hi: number } | null;
  winMarkets: number;
  /** 结算了的那些，市场当时给这一边的平均胜率（买 = 成交价，卖 = 1 − 成交价）。 */
  implied: number | null;
  /** 押中率 − implied；正数 = 比市场给的胜率准。 */
  edge: number | null;
  enough: boolean;
}

export interface LiveEdgeWallet extends LiveEdgeStats {
  wallet: string;
  /** 这个钱包在这些比赛里一共几笔大单（标签的占几成）。 */
  allTrades: number;
}

export interface LiveEdgeReport {
  since: number;
  days: number;
  rules: { windowSec: number; minTrades: number; minMarkets: number };
  /** 录到比分的比赛（事件）数、比分变化次数。 */
  games: number;
  changes: number;
  /** 这些比赛里本站记下的大单（去重后）、其中标了「比分变化后」的。 */
  bigTrades: number;
  tagged: LiveEdgeStats;
  /** 列出的钱包合起来。 */
  fast: LiveEdgeStats;
  wallets: LiveEdgeWallet[];
  /** 标签成交不少于 10 笔的钱包一共几个（列表只列前 20）。 */
  fastWallets: number;
  status: SportsScoresStatus | null;
  caveat: string;
}

/** 回看用的：sinceSec 之后录到比分的比赛里的大单，每笔标上是不是在比分变化后 30 秒内。只读本地表。 */
export function readLiveEdgeTrades(
  db: DB,
  sinceSec: number,
): {
  trades: (BigTrade & { tagged: boolean })[];
  games: number;
  changes: number;
} {
  const rows = db
    .prepare(
      `SELECT event_slug, COALESCE(src_ts, ts) AS at, score, period FROM sports_scores
        WHERE change = 'score' AND ts >= ? ORDER BY event_slug, at`,
    )
    .all(sinceSec) as {
    event_slug: string;
    at: number;
    score: string | null;
    period: string | null;
  }[];
  const byEvent = new Map<string, ScoreChange[]>();
  for (const r of rows) {
    let list = byEvent.get(r.event_slug);
    if (!list) byEvent.set(r.event_slug, (list = []));
    list.push({ at: r.at, score: r.score, period: r.period });
  }
  if (byEvent.size === 0) return { trades: [], games: 0, changes: 0 };
  const minAt = Math.min(...rows.map((r) => r.at));
  const slugs = [...byEvent.keys()];
  const alerts: AlertRow[] = [];
  for (let i = 0; i < slugs.length; i += 400) {
    const part = slugs.slice(i, i + 400);
    alerts.push(
      ...(db
        .prepare(
          `SELECT a.id, a.type, a.created_at, a.payload, o.resolved, o.won
             FROM alerts a LEFT JOIN alert_outcomes o ON o.alert_id = a.id
            WHERE a.created_at >= ? AND a.type IN ('large', 'smart')
              AND lower(CASE WHEN json_valid(a.payload) THEN json_extract(a.payload, '$.eventSlug') END) IN (${part.map(() => "?").join(", ")})`,
        )
        .all(minAt - CARD_PAD_SEC, ...part) as AlertRow[]),
    );
  }
  const trades = dedupe(
    alerts.map(parseTrade).filter((t): t is BigTrade => t != null),
  ).map((t) => ({
    ...t,
    tagged: afterScoreChange(t.at, byEvent.get(t.eventSlug) ?? []) != null,
  }));
  return { trades, games: byEvent.size, changes: rows.length };
}

function statsOf(trades: readonly BigTrade[]): LiveEdgeStats {
  const markets = new Set<string>();
  const winMk = new Set<string>();
  let usd = 0;
  let resolved = 0;
  let won = 0;
  let implied = 0;
  for (const t of trades) {
    markets.add(t.cid);
    usd += t.usd;
    if (t.resolved && t.won != null) {
      resolved++;
      winMk.add(t.cid);
      implied += t.side === "SELL" ? 1 - t.price : t.price;
      if (t.won) won++;
    }
  }
  const winRate = resolved > 0 ? won / resolved : null;
  const imp = resolved > 0 ? implied / resolved : null;
  return {
    trades: trades.length,
    markets: markets.size,
    usd,
    resolved,
    won,
    winRate,
    winInterval:
      resolved > 0 ? clusteredInterval(won, resolved, winMk.size) : null,
    winMarkets: winMk.size,
    implied: imp,
    edge: winRate != null && imp != null ? winRate - imp : null,
    enough: winMk.size >= LIVE_EDGE_MIN_MARKETS,
  };
}

/** /manage 的「赛中快手」回看卡。只读本地表。 */
export function liveEdgeReport(
  db: DB,
  nowSec: number,
  days = LIVE_EDGE_DAYS,
): LiveEdgeReport {
  const since = nowSec - days * 86_400;
  const { trades, games, changes } = readLiveEdgeTrades(db, since);
  const tagged = trades.filter((t) => t.tagged);
  const byWallet = new Map<string, { all: number; tagged: BigTrade[] }>();
  for (const t of trades) {
    let w = byWallet.get(t.wallet);
    if (!w) byWallet.set(t.wallet, (w = { all: 0, tagged: [] }));
    w.all++;
    if (t.tagged) w.tagged.push(t);
  }
  const fastList = [...byWallet].filter(
    ([, w]) => w.tagged.length >= LIVE_EDGE_MIN_TRADES,
  );
  const wallets = fastList
    .map(
      ([wallet, w]): LiveEdgeWallet => ({
        wallet,
        allTrades: w.all,
        ...statsOf(w.tagged),
      }),
    )
    .sort(
      (a, b) =>
        b.trades - a.trades ||
        b.usd - a.usd ||
        a.wallet.localeCompare(b.wallet),
    );
  return {
    since,
    days,
    rules: {
      windowSec: LIVE_EDGE_WINDOW_SEC,
      minTrades: LIVE_EDGE_MIN_TRADES,
      minMarkets: LIVE_EDGE_MIN_MARKETS,
    },
    games,
    changes,
    bigTrades: trades.length,
    tagged: statsOf(tagged),
    fast: statsOf(fastList.flatMap(([, w]) => w.tagged)),
    wallets: wallets.slice(0, LIVE_EDGE_MAX_WALLETS),
    fastWallets: wallets.length,
    status: readSportsScoresStatus(db),
    caveat: SPORTS_CAVEAT,
  };
}

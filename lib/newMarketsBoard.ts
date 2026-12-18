import { ALERT_MARKET_EXPR, type DB } from "./db";
import { FRESH_AGE_DAYS, SHORT_HISTORY_MAX_MARKETS } from "./freshLongshots";
import {
  NEW_MARKET_WINDOW_SEC,
  PATH_MINUTES,
  PRICE_SCALE,
  parsePath,
  readNewMarketsStatus,
  type PathPoints,
} from "./newMarkets";

// /new 新盘雷达的读层（Y13，T36）。零上游，全部读本地：
//   - new_markets：WebSocket 推来的新盘（短周期涨跌盘不在里面），first_seen 是本站收到的时刻；
//   - alerts：本站的大单告警（large / smart，和首页大单流同一份），按市场走索引，只看上线后 24 小时内的；
//   - wallet_age / wallet_stats：新钱包 = 第一笔活动离这一笔不到 7 天，或到现在一共只做过不超过 5 个市场
//     （和「新钱包押冷门」同一条线）。年龄没读过的钱包不算，所以是下限；
//   - 第一小时的价格路径：WebSocket 记的每分钟价（首个结果）；没记到的，用行情快照的 5 分钟线补
//     （series_market_5m，只有进过全站前 1,000 的市场才有）；都没有就是没有。两种都往后补齐（价没变就没消息）。
// 口径：首批大单只是本站告警门槛以上的成交，不是全部成交；「进场的新钱包」只数打出这些大单的钱包。

export const NEW_BOARD_HOURS = [6, 24] as const;
export type NewBoardHours = (typeof NEW_BOARD_HOURS)[number];
export const NEW_BOARD_LIMIT = 200;
/** 一个市场列几笔首批大单。 */
export const FIRST_TRADES_SHOWN = 3;
/** 引擎写的连接状态这么久没更新，算这条连接没在跑。 */
export const STATUS_STALE_SEC = 5 * 60;

export interface NewMarketTrade {
  ts: number;
  usd: number;
  wallet: string | null;
  side: "BUY" | "SELL" | null;
  outcome: string | null;
  price: number | null;
  smart: boolean;
  fresh: boolean;
}

export interface NewMarketRow {
  conditionId: string;
  title: string;
  slug: string | null;
  eventSlug: string | null;
  eventTitle: string | null;
  category: string | null;
  firstSeen: number;
  outcomes: string[];
  firstTrades: NewMarketTrade[];
  bigCount: number;
  bigUsd: number;
  smartCount: number;
  freshWallets: number;
  wallets: number;
  /** 0–60 分钟每分钟一个价（0–1，首个结果），null = 那一分钟之前还没有读数。整个 null = 没有路径。 */
  path: (number | null)[] | null;
  pathSource: "ws" | "snapshot" | null;
  /** 一小时还没过完（路径还在长）。 */
  pathOpen: boolean;
  price: number | null;
  vol24: number | null;
  resolvedAt: number | null;
  winningOutcome: string | null;
}

export interface NewMarketsBoard {
  hours: NewBoardHours;
  bigOnly: boolean;
  rows: NewMarketRow[];
  /** 窗口里一共多少个新盘（bigOnly 之前）。 */
  total: number;
  withBig: number;
  /** 连接状态：null = 引擎没开这条连接；stale = 5 分钟没更新。 */
  feed: {
    connected: boolean;
    stale: boolean;
    at: number;
    startedAt: number | null;
    shortSkipped: number;
  } | null;
  /** 「新盘首批大单」提醒的站点开关。 */
  alertsOpen: boolean;
  readAt: number;
}

export function parseHours(v: string | null | undefined): NewBoardHours {
  return v === "6" ? 6 : 24;
}

const num = (v: unknown): number | null => {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : null;
};
const text = (v: unknown): string | null =>
  typeof v === "string" && v.trim() !== "" ? v.trim() : null;

function strList(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v)
      ? v.filter((x): x is string => typeof x === "string")
      : [];
  } catch {
    return [];
  }
}

/** [分钟, 万分之一价] 的点 → 61 格，往后补齐；最后一格补到 upto（一小时没过完时只补到现在）。 */
export function fillPath(
  points: PathPoints,
  upto: number,
): (number | null)[] | null {
  if (points.length === 0) return null;
  const out: (number | null)[] = Array.from(
    { length: PATH_MINUTES + 1 },
    () => null,
  );
  const sorted = [...points].sort((a, b) => a[0] - b[0]);
  for (const [m, p] of sorted)
    if (m >= 0 && m <= PATH_MINUTES) out[m] = p / PRICE_SCALE;
  let last: number | null = null;
  const end = Math.max(0, Math.min(PATH_MINUTES, upto));
  for (let i = 0; i <= PATH_MINUTES; i++) {
    if (out[i] != null) last = out[i];
    else if (last != null && i <= end) out[i] = last;
  }
  return out;
}

interface Base {
  condition_id: string;
  question: string | null;
  slug: string | null;
  event_slug: string | null;
  event_title: string | null;
  outcomes: string;
  first_seen: number;
  path: string | null;
  path_done: number;
  resolved_at: number | null;
  winning_outcome: string | null;
  category: string | null;
  price: number | null;
  vol24: number | null;
}

function snapshotPath(db: DB, cid: string, firstSeen: number): PathPoints {
  try {
    const rows = db
      .prepare(
        `SELECT f.ts AS ts, f.price AS price FROM series_market m
           JOIN series_market_5m f ON f.market_id = m.id
          WHERE m.condition_id = ? AND f.ts >= ? AND f.ts <= ? AND f.price IS NOT NULL
          ORDER BY f.ts`,
      )
      .all(cid, firstSeen, firstSeen + PATH_MINUTES * 60) as {
      ts: number;
      price: number;
    }[];
    return rows.map((r) => [Math.floor((r.ts - firstSeen) / 60), r.price]);
  } catch {
    return [];
  }
}

function readTrades(
  db: DB,
  cid: string,
  firstSeen: number,
): { trades: NewMarketTrade[]; wallets: Set<string> } {
  const rows = db
    .prepare(
      `SELECT type, payload, created_at FROM alerts
        WHERE ${ALERT_MARKET_EXPR} = ? AND created_at >= ? AND created_at < ?
          AND type IN ('large', 'smart')
        ORDER BY created_at, id LIMIT 500`,
    )
    .all(cid, firstSeen, firstSeen + NEW_MARKET_WINDOW_SEC) as {
    type: string;
    payload: string;
    created_at: number;
  }[];
  const trades: NewMarketTrade[] = [];
  const wallets = new Set<string>();
  for (const r of rows) {
    let p: Record<string, unknown>;
    try {
      p = JSON.parse(r.payload) as Record<string, unknown>;
    } catch {
      continue;
    }
    const size = num(p.size);
    const price = num(p.price);
    if (size == null || price == null) continue;
    const wallet = text(p.proxyWallet)?.toLowerCase() ?? null;
    if (wallet) wallets.add(wallet);
    trades.push({
      ts: r.created_at,
      usd: size * price,
      wallet,
      side: p.side === "BUY" || p.side === "SELL" ? p.side : null,
      outcome: text(p.outcome),
      price: price > 0 && price <= 1 ? price : null,
      smart: r.type === "smart",
      fresh: false,
    });
  }
  return { trades, wallets };
}

/** 这些钱包里哪些在 ts 时算新钱包（年龄或短历史）。没读过年龄、也没有市场数的不算。 */
function freshSet(db: DB, trades: NewMarketTrade[]): Set<string> {
  const firstTs = new Map<string, number>();
  for (const t of trades)
    if (t.wallet && !firstTs.has(t.wallet)) firstTs.set(t.wallet, t.ts);
  const out = new Set<string>();
  const age = db.prepare("SELECT first_ts FROM wallet_age WHERE wallet = ?");
  const stats = db.prepare(
    "SELECT markets_traded FROM wallet_stats WHERE wallet = ?",
  );
  for (const [w, ts] of firstTs) {
    const a = age.get(w) as { first_ts: number | null } | undefined;
    if (a?.first_ts != null && a.first_ts >= ts - FRESH_AGE_DAYS * 86_400) {
      out.add(w);
      continue;
    }
    const s = stats.get(w) as { markets_traded: number | null } | undefined;
    if (
      s?.markets_traded != null &&
      s.markets_traded <= SHORT_HISTORY_MAX_MARKETS
    )
      out.add(w);
  }
  return out;
}

export function readNewMarkets(
  db: DB,
  nowSec: number,
  opts: { hours?: NewBoardHours; bigOnly?: boolean; limit?: number } = {},
): NewMarketsBoard {
  const hours = opts.hours ?? 24;
  const bigOnly = opts.bigOnly ?? false;
  const limit = opts.limit ?? NEW_BOARD_LIMIT;
  const base = db
    .prepare(
      `SELECT n.condition_id, n.question, n.slug, n.event_slug, n.event_title, n.outcomes, n.first_seen,
              n.path, n.path_done, n.resolved_at, n.winning_outcome,
              COALESCE(l.category, c.category) AS category, l.price AS price, l.vol24 AS vol24
         FROM new_markets n
         LEFT JOIN market_latest l ON l.condition_id = n.condition_id
         LEFT JOIN event_category c ON c.event_slug = n.event_slug
        WHERE n.first_seen >= ?
        ORDER BY n.first_seen DESC, n.condition_id`,
    )
    .all(nowSec - hours * 3600) as Base[];
  const rows: NewMarketRow[] = [];
  let withBig = 0;
  for (const b of base) {
    const { trades, wallets } = readTrades(db, b.condition_id, b.first_seen);
    if (trades.length) withBig++;
    if (bigOnly && trades.length === 0) continue;
    if (rows.length >= limit) continue;
    const fresh = freshSet(db, trades);
    for (const t of trades) t.fresh = t.wallet != null && fresh.has(t.wallet);
    const minutes = Math.floor((nowSec - b.first_seen) / 60);
    let pts = parsePath(b.path);
    let source: NewMarketRow["pathSource"] = pts.length ? "ws" : null;
    if (!pts.length) {
      pts = snapshotPath(db, b.condition_id, b.first_seen);
      if (pts.length) source = "snapshot";
    }
    rows.push({
      conditionId: b.condition_id,
      title: b.question ?? b.slug ?? b.condition_id,
      slug: b.slug,
      eventSlug: b.event_slug,
      eventTitle: b.event_title,
      category: b.category,
      firstSeen: b.first_seen,
      outcomes: strList(b.outcomes),
      firstTrades: trades.slice(0, FIRST_TRADES_SHOWN),
      bigCount: trades.length,
      bigUsd: trades.reduce((s, t) => s + t.usd, 0),
      smartCount: trades.filter((t) => t.smart).length,
      freshWallets: fresh.size,
      wallets: wallets.size,
      path: fillPath(pts, b.path_done ? PATH_MINUTES : minutes),
      pathSource: source,
      pathOpen: !b.path_done && minutes <= PATH_MINUTES,
      price: b.price,
      vol24: b.vol24,
      resolvedAt: b.resolved_at,
      winningOutcome: b.winning_outcome,
    });
  }
  const st = readNewMarketsStatus(db);
  return {
    hours,
    bigOnly,
    rows,
    total: base.length,
    withBig,
    feed: st
      ? {
          connected: st.connected,
          stale: nowSec - st.at > STATUS_STALE_SEC,
          at: st.at,
          startedAt:
            st.startedAtMs == null ? null : Math.floor(st.startedAtMs / 1000),
          shortSkipped: st.shortSkipped,
        }
      : null,
    alertsOpen: configOn(db, "new_market_alerts"),
    readAt: nowSec,
  };
}

/** 直接读 config（不引 lib/newMarketAlerts：那边引 notifications，这个读层要轻）。 */
function configOn(db: DB, key: string): boolean {
  try {
    const row = db
      .prepare("SELECT value FROM config WHERE key = ?")
      .get(key) as { value: string } | undefined;
    return row?.value === "1";
  } catch {
    return false;
  }
}

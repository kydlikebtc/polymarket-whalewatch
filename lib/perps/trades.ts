import type { DB } from "../db";
import {
  getPerpsJson,
  num,
  perpsApiUrl,
  PerpsRateLimited,
  rowsOf,
  type PerpsDeps,
  type PerpsRow,
} from "./client";
import {
  hourOf,
  PERPS_TRADE_HOUR_KEEP_DAYS,
  PERPS_TRADES_KEEP_DAYS,
} from "./store";

// 永续成交与爆仓数据（Z5，2026-12-18；细化见 docs/plans/2026-12-18-z-series-phase-c.md）。
//
// 上游 info/trades 按时间往后读：sort=asc 加 start_timestamp（毫秒，包含这一毫秒），一页 100 行，跟着 cursor
// 翻，最后一页 more 是 false、没有 cursor。请求权重 10（每个 IP 每分钟 1,000），所以分两档：24 小时成交额前 8
// 的品种每 2 分钟读一次，其余每 10 分钟（按品种 id 分 5 组轮流），每轮最多 30 个请求。
//
// 只存三样：上游标了爆仓的每一笔（perps_liquidations，90 天）、名义额 ≥ $50,000 的成交（perps_big_trades，
// 90 天）、品种 × 小时的汇总（perps_trade_hour，400 天）。上游只给保险基金接管（backstop）的成交打
// liquidation_details，盘口上的普通强平和自动减仓没有，所以爆仓是下限。成交行的 side 是主动方；被强平的是哪边
// 按成交价对标记价判断（低于标记价 = 多头）。settlement 为 true 的行（品种结算平仓）不算成交。
//
// 去重：每个品种记下读到的最后一毫秒和这一毫秒见过的 trade_id（config perps_trades_cursor），下一轮从这一毫秒
// 读起，见过的跳过。写明细、累加小时汇总、挪游标在一个事务里。

export const PERPS_TRADES_STEP_SEC = 120;
export const PERPS_TRADES_PAGE = 100;
/** 一个品种一轮最多翻几页。 */
export const PERPS_TRADES_MAX_PAGES = 5;
/** 一轮最多几个请求（权重 10，30 个 = 300，每 2 分钟一轮）。 */
export const PERPS_TRADES_MAX_REQUESTS = 30;
/** 快档：24 小时成交额前几的品种每轮都读。 */
export const PERPS_TRADES_FAST_TOP = 8;
/** 其余品种分几组轮流（每 2 分钟一组 → 每 10 分钟一次）。 */
export const PERPS_TRADES_SLOW_GROUPS = 5;
/** 第一次读一个品种从多久以前读起。 */
export const PERPS_TRADES_FIRST_LOOKBACK_SEC = 3600;
/** 大额成交的门槛（名义额，美元）。 */
export const PERPS_BIG_TRADE_USD = 50_000;
export { PERPS_TRADE_HOUR_KEEP_DAYS, PERPS_TRADES_KEEP_DAYS };
/** /manage：多久没读成功一个品种算过期（5 轮）。 */
export const PERPS_TRADES_STALE_AFTER_SEC = 600;
export const PERPS_TRADES_CURSOR_KEY = "perps_trades_cursor";
export const PERPS_TRADES_RUN_KEY = "perps_trades_run";
/** 游标里一毫秒最多记几个 trade_id。 */
const BOUNDARY_IDS_MAX = 600;

export type PerpsTradeSide = "long" | "short";

export interface PerpsTrade {
  tradeId: number;
  instrumentId: number;
  /** 主动方。 */
  side: PerpsTradeSide;
  price: number;
  /** 合约数。 */
  quantity: number;
  /** 价 × 数量（美元）。 */
  notional: number;
  tsMs: number;
  /** 品种结算时平掉的仓位（不是市场成交）。 */
  settlement: boolean;
  /** 上游标的爆仓（保险基金接管）。 */
  liq: { mark: number | null; method: string | null } | null;
}

export function parseTrade(r: PerpsRow): PerpsTrade | null {
  const tradeId = num(r.trade_id);
  const instrumentId = num(r.instrument_id);
  const price = num(r.price);
  const quantity = num(r.quantity);
  const tsMs = num(r.timestamp);
  const side = r.side === "long" || r.side === "short" ? r.side : null;
  if (
    tradeId == null ||
    !Number.isInteger(tradeId) ||
    instrumentId == null ||
    !Number.isInteger(instrumentId) ||
    price == null ||
    price <= 0 ||
    quantity == null ||
    quantity <= 0 ||
    tsMs == null ||
    tsMs <= 0 ||
    side == null
  ) {
    return null;
  }
  const d = r.liquidation_details;
  const liq =
    d && typeof d === "object" && !Array.isArray(d)
      ? {
          mark: num((d as PerpsRow).mark),
          method:
            typeof (d as PerpsRow).method === "string"
              ? ((d as PerpsRow).method as string)
              : null,
        }
      : null;
  return {
    tradeId,
    instrumentId,
    side,
    price,
    quantity,
    notional: price * quantity,
    tsMs: Math.floor(tsMs),
    settlement: r.settlement === true,
    liq,
  };
}

/**
 * 被强平的是哪边：成交价低于标记价是多头（接管方低于标记价买进多头的仓位），高于是空头；没有标记价或者两价
 * 相等时按主动方（接管方买进 = long = 多头被强平）。
 */
export function liquidatedSide(t: PerpsTrade): PerpsTradeSide {
  const mark = t.liq?.mark;
  if (mark != null && mark > 0 && t.price !== mark) {
    return t.price < mark ? "long" : "short";
  }
  return t.side;
}

export interface PerpsTradesPage {
  rows: PerpsTrade[];
  /** 上游给了多少行（解析前）。 */
  rawRows: number;
  more: boolean;
  cursor: string | null;
}

/** 一页成交，按时间从旧到新。第一页带 start_timestamp，之后跟 cursor。 */
export async function fetchPerpsTradesPage(
  instrumentId: number,
  startMs: number,
  cursor: string | null,
  deps: PerpsDeps = {},
): Promise<PerpsTradesPage> {
  const url = perpsApiUrl("trades", {
    instrument_id: instrumentId,
    sort: "asc",
    start_timestamp: Math.floor(startMs),
    cursor,
  });
  const body = await getPerpsJson(url, deps.fetcher);
  const raw = rowsOf(body) ?? [];
  const rows: PerpsTrade[] = [];
  for (const r of raw) {
    const t = parseTrade(r);
    if (t) rows.push(t);
  }
  const o =
    body && typeof body === "object" && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : {};
  return {
    rows,
    rawRows: raw.length,
    more: o.more === true,
    cursor:
      typeof o.cursor === "string" && o.cursor !== ""
        ? (o.cursor as string)
        : null,
  };
}

// ------------------------------------------------------------------ 游标

export interface PerpsTradesCursorEntry {
  /** 读到的最后一毫秒。 */
  ms: number;
  /** 这一毫秒见过的 trade_id。 */
  ids: number[];
  /** 最近一次读成功的时刻（秒）。 */
  readAt: number;
}

export type PerpsTradesCursor = Record<string, PerpsTradesCursorEntry>;

export function readTradesCursor(db: DB): PerpsTradesCursor {
  const row = db
    .prepare("SELECT value FROM config WHERE key = ?")
    .get(PERPS_TRADES_CURSOR_KEY) as { value: string | null } | undefined;
  if (!row?.value) return {};
  try {
    const parsed = JSON.parse(row.value) as Record<string, unknown>;
    const out: PerpsTradesCursor = {};
    for (const [k, v] of Object.entries(parsed ?? {})) {
      if (!v || typeof v !== "object") continue;
      const e = v as Partial<PerpsTradesCursorEntry>;
      if (typeof e.ms !== "number" || !Number.isFinite(e.ms)) continue;
      out[k] = {
        ms: e.ms,
        ids: Array.isArray(e.ids)
          ? e.ids.filter((x) => Number.isInteger(x))
          : [],
        readAt: typeof e.readAt === "number" ? e.readAt : 0,
      };
    }
    return out;
  } catch {
    return {};
  }
}

function writeTradesCursor(db: DB, c: PerpsTradesCursor): void {
  db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run(
    PERPS_TRADES_CURSOR_KEY,
    JSON.stringify(c),
  );
}

// ------------------------------------------------------------------ 写

export interface TradesWrite {
  /** 新算进来的成交（不含结算行）。 */
  trades: number;
  liqs: number;
  liqUsd: number;
  bigs: number;
}

/**
 * 一批新成交写进三张表（调用方保证没见过）：爆仓一行一笔，大额一行一笔，小时汇总累加。结算行跳过。在调用方的
 * 事务里跑。seenAt 是这一轮开始的时刻（秒），记在爆仓行上，爆仓提醒（Z7）按它往后走。
 */
export function writeTrades(
  db: DB,
  trades: readonly PerpsTrade[],
  seenAt: number = Math.floor(Date.now() / 1000),
): TradesWrite {
  const liqIns = db.prepare(
    `INSERT OR IGNORE INTO perps_liquidations
       (trade_id, instrument_id, ts, ts_ms, side, liq_side, price, quantity, notional, mark, method, seen_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const bigIns = db.prepare(
    `INSERT OR IGNORE INTO perps_big_trades
       (trade_id, instrument_id, ts, ts_ms, side, price, quantity, notional, liq)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const hourUp = db.prepare(
    `INSERT INTO perps_trade_hour
       (instrument_id, hour, buy_usd, sell_usd, trades, liq_long_usd, liq_short_usd, liq_count)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(instrument_id, hour) DO UPDATE SET
       buy_usd = buy_usd + excluded.buy_usd, sell_usd = sell_usd + excluded.sell_usd,
       trades = trades + excluded.trades, liq_long_usd = liq_long_usd + excluded.liq_long_usd,
       liq_short_usd = liq_short_usd + excluded.liq_short_usd, liq_count = liq_count + excluded.liq_count`,
  );
  const hours = new Map<
    string,
    {
      id: number;
      hour: number;
      buy: number;
      sell: number;
      n: number;
      ll: number;
      ls: number;
      lc: number;
    }
  >();
  const out: TradesWrite = { trades: 0, liqs: 0, liqUsd: 0, bigs: 0 };
  for (const t of trades) {
    if (t.settlement) continue;
    out.trades += 1;
    const ts = Math.floor(t.tsMs / 1000);
    const hour = hourOf(ts);
    const key = `${t.instrumentId}:${hour}`;
    let h = hours.get(key);
    if (!h) {
      h = {
        id: t.instrumentId,
        hour,
        buy: 0,
        sell: 0,
        n: 0,
        ll: 0,
        ls: 0,
        lc: 0,
      };
      hours.set(key, h);
    }
    h.n += 1;
    if (t.side === "long") h.buy += t.notional;
    else h.sell += t.notional;
    if (t.liq) {
      const ls = liquidatedSide(t);
      if (ls === "long") h.ll += t.notional;
      else h.ls += t.notional;
      h.lc += 1;
      liqIns.run(
        t.tradeId,
        t.instrumentId,
        ts,
        t.tsMs,
        t.side,
        ls,
        t.price,
        t.quantity,
        t.notional,
        t.liq.mark,
        t.liq.method,
        seenAt,
      );
      out.liqs += 1;
      out.liqUsd += t.notional;
    }
    if (t.notional >= PERPS_BIG_TRADE_USD) {
      bigIns.run(
        t.tradeId,
        t.instrumentId,
        ts,
        t.tsMs,
        t.side,
        t.price,
        t.quantity,
        t.notional,
        t.liq ? 1 : 0,
      );
      out.bigs += 1;
    }
  }
  for (const h of hours.values()) {
    hourUp.run(h.id, h.hour, h.buy, h.sell, h.n, h.ll, h.ls, h.lc);
  }
  return out;
}

// ------------------------------------------------------------------ 一轮

export interface PerpsTradesRun {
  /** 这一轮开始的时刻（秒）。 */
  at: number;
  ms: number;
  /** 这一轮该读的品种。 */
  due: number;
  /** 读成功的品种。 */
  read: number;
  requests: number;
  /** 上游给了几行（含见过的）。 */
  rows: number;
  /** 新算进来的成交。 */
  fresh: number;
  liqs: number;
  liqUsd: number;
  bigs: number;
  /** 读满 5 页、还有更多的品种（下一轮接着读）。 */
  capped: number;
  /** 该读但这一轮请求数用完、没轮到的品种。 */
  skipped: number;
  failed: number;
  /** 读成功的品种里，读完以后游标离现在最远的秒数（读得最落后的那个）。 */
  lagSec: number | null;
  rateLimited: boolean;
  error: string | null;
  /** 最近一次至少读成功一个品种的时刻。 */
  lastOkAt: number | null;
}

export function readTradesRun(db: DB): PerpsTradesRun | null {
  const row = db
    .prepare("SELECT value FROM config WHERE key = ?")
    .get(PERPS_TRADES_RUN_KEY) as { value: string | null } | undefined;
  if (!row?.value) return null;
  try {
    const v = JSON.parse(row.value) as Partial<PerpsTradesRun>;
    if (typeof v.at !== "number") return null;
    return {
      at: v.at,
      ms: v.ms ?? 0,
      due: v.due ?? 0,
      read: v.read ?? 0,
      requests: v.requests ?? 0,
      rows: v.rows ?? 0,
      fresh: v.fresh ?? 0,
      liqs: v.liqs ?? 0,
      liqUsd: v.liqUsd ?? 0,
      bigs: v.bigs ?? 0,
      capped: v.capped ?? 0,
      skipped: v.skipped ?? 0,
      failed: v.failed ?? 0,
      lagSec: v.lagSec ?? null,
      rateLimited: v.rateLimited === true,
      error: v.error ?? null,
      lastOkAt: v.lastOkAt ?? null,
    };
  } catch {
    return null;
  }
}

interface Candidate {
  id: number;
  volume: number | null;
}

/**
 * 这一轮读哪些品种、按什么顺序：快档（24 小时成交额前 8）在前，快档里上一轮没轮到的先读；其余品种里上一次读离现在
 * 超过一个周期（10 分钟）的按欠得多少排在后面，再后面是轮到这一组（id % 5 = 这一轮的序号）的。没读过的品种算欠得
 * 最多。
 */
export function tradesDue(
  candidates: readonly Candidate[],
  cursor: PerpsTradesCursor,
  nowSec: number,
): number[] {
  const byVol = [...candidates].sort(
    (a, b) => (b.volume ?? -1) - (a.volume ?? -1) || a.id - b.id,
  );
  const readAt = (id: number) => cursor[String(id)]?.readAt ?? 0;
  // 快档里上一轮没轮到（或者读到一半被限流）的排前面，其余按成交额。
  const fast = byVol
    .slice(0, PERPS_TRADES_FAST_TOP)
    .sort(
      (a, b) =>
        readAt(a.id) - readAt(b.id) ||
        (b.volume ?? -1) - (a.volume ?? -1) ||
        a.id - b.id,
    )
    .map((c) => c.id);
  const fastSet = new Set(fast);
  const slot =
    Math.floor(nowSec / PERPS_TRADES_STEP_SEC) % PERPS_TRADES_SLOW_GROUPS;
  const cycle = PERPS_TRADES_STEP_SEC * PERPS_TRADES_SLOW_GROUPS;
  const rest = candidates.filter((c) => !fastSet.has(c.id));
  const overdue = rest
    .filter((c) => nowSec - readAt(c.id) > cycle)
    .sort((a, b) => readAt(a.id) - readAt(b.id) || a.id - b.id)
    .map((c) => c.id);
  const overdueSet = new Set(overdue);
  const inSlot = rest
    .filter(
      (c) => c.id % PERPS_TRADES_SLOW_GROUPS === slot && !overdueSet.has(c.id),
    )
    .map((c) => c.id)
    .sort((a, b) => a - b);
  return [...fast, ...overdue, ...inSlot];
}

export interface PerpsTradesDeps extends PerpsDeps {
  nowMs?: () => number;
}

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * 读一轮。品种取没下架、已经开盘的；一个品种从游标那一毫秒（第一次是 1 小时前）往后读，最多 5 页；整轮最多 30
 * 个请求。每读完一个品种就在一个事务里写三张表、挪它的游标。429 停下整轮（rateLimited，调用方进退避）；别的错误
 * 这个品种算失败，接着读下一个。运行记录写进 config perps_trades_run。从不抛。
 */
export async function runPerpsTradesRound(
  db: DB,
  deps: PerpsTradesDeps = {},
): Promise<PerpsTradesRun> {
  const nowMs = deps.nowMs ?? (() => Date.now());
  const t0 = nowMs();
  const nowSec = Math.floor(t0 / 1000);
  const prev = readTradesRun(db);
  const run: PerpsTradesRun = {
    at: nowSec,
    ms: 0,
    due: 0,
    read: 0,
    requests: 0,
    rows: 0,
    fresh: 0,
    liqs: 0,
    liqUsd: 0,
    bigs: 0,
    capped: 0,
    skipped: 0,
    failed: 0,
    lagSec: null,
    rateLimited: false,
    error: null,
    lastOkAt: prev?.lastOkAt ?? null,
  };
  const candidates = db
    .prepare(
      `SELECT instrument_id AS id, volume_24h AS volume FROM perps_instruments
        WHERE COALESCE(settled, 0) = 0 AND (opens_at IS NULL OR opens_at <= ?)
        ORDER BY instrument_id`,
    )
    .all(nowSec) as Candidate[];
  const cursor = readTradesCursor(db);
  const due = tradesDue(candidates, cursor, nowSec);
  run.due = due.length;

  for (let i = 0; i < due.length; i++) {
    if (run.requests >= PERPS_TRADES_MAX_REQUESTS) {
      run.skipped = due.length - i;
      break;
    }
    const id = due[i];
    const key = String(id);
    const was = cursor[key];
    const startMs =
      was?.ms ?? (nowSec - PERPS_TRADES_FIRST_LOOKBACK_SEC) * 1000;
    // 这一毫秒上一轮见过的，加上这一轮已经收下的（翻页万一有重叠也不会算两遍）。
    const seen = new Set(was?.ids ?? []);
    const fresh: PerpsTrade[] = [];
    let lastMs = startMs;
    let lastIds = new Set(was ? was.ids : []);
    let pages = 0;
    let more = false;
    let next: string | null = null;
    let failed = false;
    try {
      do {
        const page = await fetchPerpsTradesPage(id, startMs, next, deps);
        run.requests += 1;
        pages += 1;
        run.rows += page.rows.length;
        for (const t of page.rows) {
          if (t.tsMs < startMs || seen.has(t.tradeId)) continue;
          seen.add(t.tradeId);
          if (t.tsMs > lastMs) {
            lastMs = t.tsMs;
            lastIds = new Set();
          }
          if (t.tsMs === lastMs) lastIds.add(t.tradeId);
          fresh.push(t);
        }
        more = page.more && page.cursor != null && page.rows.length > 0;
        next = page.cursor;
      } while (
        more &&
        pages < PERPS_TRADES_MAX_PAGES &&
        run.requests < PERPS_TRADES_MAX_REQUESTS
      );
    } catch (e) {
      if (e instanceof PerpsRateLimited) {
        // 这个品种（可能读了几页）和后面的都留到下一轮。
        run.rateLimited = true;
        run.error = msg(e);
        run.skipped = due.length - i;
      } else {
        run.failed += 1;
        run.error = `${id}: ${msg(e)}`.slice(0, 200);
      }
      failed = true;
    }
    // 读到的照样写（429 或出错前的那几页也算），游标挪到读到的地方。
    if (fresh.length > 0 || (!failed && !was)) {
      const ids = [...lastIds].slice(-BOUNDARY_IDS_MAX);
      db.transaction(() => {
        const w = writeTrades(db, fresh, nowSec);
        run.fresh += w.trades;
        run.liqs += w.liqs;
        run.liqUsd += w.liqUsd;
        run.bigs += w.bigs;
        const c = readTradesCursor(db);
        c[key] = {
          ms: lastMs,
          ids,
          readAt: failed ? (was?.readAt ?? 0) : nowSec,
        };
        writeTradesCursor(db, c);
      })();
    } else if (!failed && was) {
      // 没有新成交：只记这次读过。
      const c = readTradesCursor(db);
      c[key] = { ...was, readAt: nowSec };
      writeTradesCursor(db, c);
    }
    if (!failed) {
      run.read += 1;
      // 读满上限（或者这一轮的请求数用完）还有更多：游标停在读到的地方，落后多少记下来；读到头的品种不算落后。
      if (more) {
        run.capped += 1;
        const lag = Math.max(0, nowSec - Math.floor(lastMs / 1000));
        run.lagSec = Math.max(run.lagSec ?? 0, lag);
      } else {
        run.lagSec ??= 0;
      }
    }
    if (run.rateLimited) break;
  }
  if (run.read > 0) run.lastOkAt = nowSec;
  run.ms = Math.max(0, nowMs() - t0);
  db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run(
    PERPS_TRADES_RUN_KEY,
    JSON.stringify(run),
  );
  return run;
}

export function perpsTradesLogLine(r: PerpsTradesRun): string {
  return (
    `[perps] trades ${r.read}/${r.due} instruments, ${r.requests} requests, ${r.fresh} new trades ` +
    `(${r.liqs} liquidations $${Math.round(r.liqUsd)}, ${r.bigs} ≥ $50k) in ${r.ms} ms` +
    (r.capped ? `; ${r.capped} hit the page cap` : "") +
    (r.skipped ? `; ${r.skipped} left for next round` : "") +
    (r.failed ? `; ${r.failed} failed` : "") +
    (r.rateLimited ? "; rate limited" : "") +
    (r.error ? `; error: ${r.error}` : "")
  );
}

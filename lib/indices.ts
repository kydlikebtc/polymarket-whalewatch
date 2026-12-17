import type { DB } from "./db";
import { readLongshotBets } from "./freshLongshots";
import {
  categoryScope,
  INDEX_BY_ID,
  INDEX_DEFS,
  INDEX_FRESH_PUBLIC_KEY,
  SITE_SCOPE,
  type IndexDef,
  type IndexId,
} from "./indexLabels";
import { readWipeoutCoverage } from "./settleWipeout";
import { logSwitch, onOff } from "./switchLog";

export { initializeIndicesSchema } from "./indicesSchema";

// 指数引擎（Y27，T16，2026-12-17；细化见 docs/plans/2026-12-17-y-series-phase2.md）。
//
// 四个指数每个 UTC 日定稿一次，写进 index_daily，之后不改写。口径（版本 1）：
//   - 聪明钱买入占比：series_flow_hour 当天 24 个整点小时 smart_buy 之和 ÷ smart_usd 之和；品类值从
//     series_flow_1h 的 4 档（聪明钱）按市场所属品类汇总（market_id 0、−1 只进全站）。
//   - 鲸鱼净流入：series_flow_hour 当天 buy_10k − (usd_10k − buy_10k) 之和。
//   - 结算清零额：closed_at 落在当天的 settle_wipeout 行的 cost 之和（下限）。
//   - 新钱包押冷门数：lib/freshLongshots.ts 的「新钱包或短历史」那一组，当天的笔数。
// 读不到的那天不写行，不写 0：资金流的两个指数要 24 个小时都完整且定稿；结算清零额要当天在记录覆盖范围
// 里、至少有一个市场；新钱包押冷门数要当天至少有一条大额或聪明钱告警（引擎在跑）。
//
// 定稿挂在引擎的 30 秒投递循环上（和周报冻结一样）：每个指数自己的游标（config index_cursor:<id>）记到
// 哪一天处理过（写了行或确定不写），之后不再回头。首次运行从数据最早的那天回填，一轮最多 120 天、
// 限时 20 秒，没补完下一轮接着补。
//
// 新钱包押冷门数的公开看 config index_fresh_public（默认关），开关总表里是人工项。只是研究读数，不发信号、
// 不推送。

export const INDEX_CURSOR_PREFIX = "index_cursor:";
export const INDEX_BACKFILL_DAYS_PER_ROUND = 120;
export const INDEX_ROUND_BUDGET_MS = 20_000;
/** 新钱包押冷门数能回填多少天（告警表的回看窗口）。 */
export const FRESH_BACKFILL_DAYS = 90;

const DAY = 86_400;
const HOUR = 3_600;
/** 一小时定稿：结束后 10 分钟（lib/flowBuckets.ts）。 */
const FLOW_FINAL_AFTER = HOUR + 600;

export const utcDay = (sec: number): string =>
  new Date(sec * 1000).toISOString().slice(0, 10);
export const dayStartSec = (day: string): number =>
  Math.floor(Date.parse(`${day}T00:00:00Z`) / 1000);

export interface IndexRow {
  scope: string;
  value: number;
  parts: Record<string, unknown>;
}

const round4 = (x: number) => Math.round(x * 10_000) / 10_000;

interface FlowHourRow {
  ts: number;
  through: number;
  updated_at: number;
  smart_usd: number | null;
  smart_buy: number | null;
  usd_10k: number | null;
  buy_10k: number | null;
}

/** 当天 24 个整点小时都完整且定稿时给出这些行，否则 null。 */
function wholeFlowDay(db: DB, day: string): FlowHourRow[] | null {
  const d0 = dayStartSec(day);
  const rows = db
    .prepare(
      `SELECT ts, through, updated_at, smart_usd, smart_buy, usd_10k, buy_10k
         FROM series_flow_hour WHERE ts >= ? AND ts < ? ORDER BY ts`,
    )
    .all(d0, d0 + DAY) as FlowHourRow[];
  if (rows.length !== 24) return null;
  for (const r of rows) {
    if (r.through < r.ts + HOUR || r.updated_at < r.ts + FLOW_FINAL_AFTER) {
      return null;
    }
  }
  return rows;
}

export function computeSmartBuyShare(db: DB, day: string): IndexRow[] {
  const hours = wholeFlowDay(db, day);
  if (!hours || hours.some((h) => h.smart_usd == null || h.smart_buy == null)) {
    return [];
  }
  const buy = hours.reduce((s, h) => s + (h.smart_buy ?? 0), 0);
  const total = hours.reduce((s, h) => s + (h.smart_usd ?? 0), 0);
  if (total <= 0) return [];
  const out: IndexRow[] = [
    {
      scope: SITE_SCOPE,
      value: round4(buy / total),
      parts: { buy, total, hours: 24 },
    },
  ];
  const d0 = dayStartSec(day);
  const cats = db
    .prepare(
      `SELECT COALESCE(ec.category, ml.category) AS cat,
              SUM(f.buy0 + f.buy1) AS buy,
              SUM(f.buy0 + f.buy1 + f.sell0 + f.sell1) AS total,
              COUNT(DISTINCT f.market_id) AS markets
         FROM series_flow_1h f
         JOIN series_market sm ON sm.id = f.market_id
         LEFT JOIN event_category ec ON ec.event_slug = sm.event_slug
         LEFT JOIN market_latest ml ON ml.condition_id = sm.condition_id
        WHERE f.ts >= ? AND f.ts < ? AND f.bucket = 4 AND f.market_id > 0
        GROUP BY 1
        HAVING cat IS NOT NULL AND cat <> '' AND total > 0
        ORDER BY 1`,
    )
    .all(d0, d0 + DAY) as {
    cat: string;
    buy: number;
    total: number;
    markets: number;
  }[];
  for (const c of cats) {
    out.push({
      scope: categoryScope(c.cat),
      value: round4(c.buy / c.total),
      parts: { buy: c.buy, total: c.total, markets: c.markets },
    });
  }
  return out;
}

export function computeWhaleNetInflow(db: DB, day: string): IndexRow[] {
  const hours = wholeFlowDay(db, day);
  if (!hours || hours.some((h) => h.usd_10k == null || h.buy_10k == null)) {
    return [];
  }
  const buy = hours.reduce((s, h) => s + (h.buy_10k ?? 0), 0);
  const total = hours.reduce((s, h) => s + (h.usd_10k ?? 0), 0);
  const sell = total - buy;
  return [
    { scope: SITE_SCOPE, value: buy - sell, parts: { buy, sell, hours: 24 } },
  ];
}

export function computeWipeoutCost(db: DB, day: string): IndexRow[] {
  const d0 = dayStartSec(day);
  const d1 = d0 + DAY;
  const cov = readWipeoutCoverage(db);
  if (cov.since == null || cov.since > d0) return [];
  if (cov.gaps.some((g) => g.from < d1 && g.to > d0)) return [];
  const r = db
    .prepare(
      `SELECT COUNT(*) AS markets, COALESCE(SUM(cost), 0) AS cost,
              COALESCE(SUM(capped), 0) AS capped,
              COALESCE(SUM(CASE WHEN holders IS NULL THEN 1 ELSE 0 END), 0) AS unread,
              COALESCE(SUM(cost_holders), 0) AS cost_holders
         FROM settle_wipeout WHERE closed_at >= ? AND closed_at < ?`,
    )
    .get(d0, d1) as {
    markets: number;
    cost: number;
    capped: number;
    unread: number;
    cost_holders: number;
  };
  if (r.markets === 0) return [];
  return [
    {
      scope: SITE_SCOPE,
      value: r.cost,
      parts: {
        markets: r.markets,
        capped: r.capped,
        unread: r.unread,
        costHolders: r.cost_holders,
        lowerBound: true,
      },
    },
  ];
}

export function computeFreshLongshotBets(
  db: DB,
  day: string,
  opts: { backfilled?: boolean } = {},
): IndexRow[] {
  const d0 = dayStartSec(day);
  const d1 = d0 + DAY;
  const any = db
    .prepare(
      "SELECT 1 FROM alerts WHERE created_at >= ? AND created_at < ? AND type IN ('large', 'smart') LIMIT 1",
    )
    .get(d0, d1);
  if (!any) return [];
  const all = readLongshotBets(db, d0, d1);
  const fresh = all.filter((b) => b.cohort === "fresh");
  return [
    {
      scope: SITE_SCOPE,
      value: fresh.length,
      parts: {
        bets: fresh.length,
        wallets: new Set(fresh.map((b) => b.wallet)).size,
        markets: new Set(fresh.map((b) => b.cid)).size,
        longshots: all.length,
        unknown: all.filter((b) => b.cohort === "unknown").length,
        ...(opts.backfilled ? { backfilled: true } : {}),
      },
    },
  ];
}

export function computeIndex(
  db: DB,
  id: IndexId,
  day: string,
  opts: { backfilled?: boolean } = {},
): IndexRow[] {
  switch (id) {
    case "smart_buy_share_v1":
      return computeSmartBuyShare(db, day);
    case "whale_net_inflow_v1":
      return computeWhaleNetInflow(db, day);
    case "wipeout_cost_v1":
      return computeWipeoutCost(db, day);
    case "fresh_longshot_bets_v1":
      return computeFreshLongshotBets(db, day, opts);
  }
}

// ---------------------------------------------------------------- 定稿

const cfg = (db: DB, key: string): string | null =>
  (
    db.prepare("SELECT value FROM config WHERE key = ?").get(key) as
      | { value: string | null }
      | undefined
  )?.value ?? null;

const putCfg = (db: DB, key: string, value: string) =>
  db
    .prepare(
      "INSERT INTO config (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    )
    .run(key, value);

/** 最晚能定稿的那一天：现在已过「那天之后一天的 0 点 + freezeAtMin」。 */
export function lastFreezableDay(def: IndexDef, nowSec: number): string {
  return utcDay(nowSec - def.freezeAtMin * 60 - DAY);
}

/** 数据从哪一天起有：首次回填的起点；读不出来给 null（先不回填，等有数）。 */
export function firstDataDay(
  db: DB,
  def: IndexDef,
  nowSec: number,
): string | null {
  switch (def.id) {
    case "smart_buy_share_v1":
    case "whale_net_inflow_v1": {
      const r = db
        .prepare("SELECT MIN(ts) AS ts FROM series_flow_hour")
        .get() as { ts: number | null };
      return r.ts == null ? null : utcDay(r.ts);
    }
    case "wipeout_cost_v1": {
      const since = readWipeoutCoverage(db).since;
      return since == null ? null : utcDay(since);
    }
    case "fresh_longshot_bets_v1":
      return utcDay(nowSec - FRESH_BACKFILL_DAYS * DAY);
  }
}

const nextDay = (day: string) => utcDay(dayStartSec(day) + DAY);

export interface FreezeResult {
  /** 每个指数这一轮处理到哪天、写了几行。 */
  byIndex: Record<
    string,
    { days: number; rows: number; cursor: string | null }
  >;
  rows: number;
  /** 还有天没处理（限时或一轮上限停下）。 */
  more: boolean;
}

/**
 * 定稿：每个指数从游标的下一天处理到最晚能定稿的那天。处理过的天游标前移，之后不再看；主键冲突
 * 时跳过（已定稿的行不改）。没有游标的指数从数据最早的那天开始（首次回填，行带 backfilled 标记的只有
 * 新钱包押冷门数）。平时每轮只读四个配置键就返回。
 */
export function freezeIndices(
  db: DB,
  nowSec: number,
  opts: { maxDays?: number; budgetMs?: number; clock?: () => number } = {},
): FreezeResult {
  const maxDays = opts.maxDays ?? INDEX_BACKFILL_DAYS_PER_ROUND;
  const budget = opts.budgetMs ?? INDEX_ROUND_BUDGET_MS;
  const clock = opts.clock ?? Date.now;
  const started = clock();
  const out: FreezeResult = { byIndex: {}, rows: 0, more: false };
  const ins = db.prepare(
    `INSERT INTO index_daily (index_id, scope, day, value, parts, version, frozen_at)
     VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(index_id, scope, day) DO NOTHING`,
  );
  let days = 0;
  for (const def of INDEX_DEFS) {
    const key = INDEX_CURSOR_PREFIX + def.id;
    const cursor = cfg(db, key);
    const last = lastFreezableDay(def, nowSec);
    const day0 =
      cursor == null ? firstDataDay(db, def, nowSec) : nextDay(cursor);
    const stat = { days: 0, rows: 0, cursor };
    out.byIndex[def.id] = stat;
    if (day0 == null) continue;
    let day = day0;
    while (day <= last) {
      if (days >= maxDays || clock() - started > budget) {
        out.more = true;
        break;
      }
      // 比正常定稿时刻晚了一天以上才算出来的：回填的行（只有新钱包押冷门数在 parts 里标出来）。
      const backfilled =
        dayStartSec(day) + DAY + def.freezeAtMin * 60 < nowSec - DAY;
      const rows = computeIndex(db, def.id, day, { backfilled });
      const d = day;
      db.transaction(() => {
        for (const r of rows) {
          stat.rows += ins.run(
            def.id,
            r.scope,
            d,
            r.value,
            JSON.stringify(r.parts),
            def.version,
            nowSec,
          ).changes;
        }
        putCfg(db, key, d);
      })();
      stat.cursor = d;
      stat.days++;
      days++;
      day = nextDay(day);
    }
  }
  out.rows = Object.values(out.byIndex).reduce((s, b) => s + b.rows, 0);
  return out;
}

export function freezeLogLine(r: FreezeResult): string {
  const parts = Object.entries(r.byIndex)
    .filter(([, b]) => b.days > 0)
    .map(([id, b]) => `${id} ${b.days} 天 ${b.rows} 行（到 ${b.cursor}）`);
  return `[indices] 定稿 ${parts.join("；")}${r.more ? "；还有没补完的天，下一轮接着补" : ""}`;
}

// ---------------------------------------------------------------- 读

export interface IndexPoint {
  day: string;
  value: number;
  parts: Record<string, unknown>;
  version: number;
  frozenAt: number;
}

export function readIndexSeries(
  db: DB,
  id: IndexId,
  scope: string = SITE_SCOPE,
  range: { from?: string; to?: string } = {},
): IndexPoint[] {
  const rows = db
    .prepare(
      `SELECT day, value, parts, version, frozen_at FROM index_daily
        WHERE index_id = ? AND scope = ? AND day >= ? AND day <= ?
        ORDER BY day`,
    )
    .all(id, scope, range.from ?? "0000-00-00", range.to ?? "9999-99-99") as {
    day: string;
    value: number;
    parts: string;
    version: number;
    frozen_at: number;
  }[];
  return rows.map((r) => ({
    day: r.day,
    value: r.value,
    parts: safeParse(r.parts),
    version: r.version,
    frozenAt: r.frozen_at,
  }));
}

export function readIndexScopes(db: DB, id: IndexId): string[] {
  return (
    db
      .prepare(
        "SELECT DISTINCT scope FROM index_daily WHERE index_id = ? ORDER BY scope = 'site' DESC, scope",
      )
      .all(id) as { scope: string }[]
  ).map((r) => r.scope);
}

function safeParse(s: string): Record<string, unknown> {
  try {
    const v = JSON.parse(s) as unknown;
    return v && typeof v === "object" ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** 定稿游标：处理到了哪一天（含）；还没开始是 null。 */
export function readIndexCursor(db: DB, id: IndexId): string | null {
  return cfg(db, INDEX_CURSOR_PREFIX + id);
}

// ---------------------------------------------------------------- 公开开关

export function getIndexFreshPublic(db: DB): boolean {
  return cfg(db, INDEX_FRESH_PUBLIC_KEY) === "1";
}

export function setIndexFreshPublic(db: DB, open: boolean): void {
  logSwitch(
    db,
    INDEX_FRESH_PUBLIC_KEY,
    onOff(getIndexFreshPublic(db)),
    onOff(open),
  );
  putCfg(db, INDEX_FRESH_PUBLIC_KEY, open ? "1" : "0");
}

/** 这个指数现在能不能公开（看它的 publicKey）。 */
export function indexIsPublic(db: DB, id: IndexId): boolean {
  const def = INDEX_BY_ID.get(id);
  if (!def) return false;
  if (def.publicKey == null) return true;
  return def.publicKey === INDEX_FRESH_PUBLIC_KEY && getIndexFreshPublic(db);
}

// ---------------------------------------------------------------- 管理页

export interface IndexStatusLine {
  id: IndexId;
  name: string;
  cursor: string | null;
  lastFreezable: string;
  /** 最近 14 个能定稿的天：有值的给值，没有行的给 null。 */
  recent: { day: string; value: number | null }[];
  rows: number;
  firstDay: string | null;
}

export interface IndexStatus {
  lines: IndexStatusLine[];
  freshPublic: boolean;
}

export function readIndexStatus(db: DB, nowSec: number): IndexStatus {
  const lines = INDEX_DEFS.map((def) => {
    const last = lastFreezableDay(def, nowSec);
    const recentDays: string[] = [];
    for (let i = 13; i >= 0; i--)
      recentDays.push(utcDay(dayStartSec(last) - i * DAY));
    const have = new Map(
      readIndexSeries(db, def.id, SITE_SCOPE, {
        from: recentDays[0],
        to: last,
      }).map((p) => [p.day, p.value]),
    );
    const agg = db
      .prepare(
        "SELECT COUNT(*) AS n, MIN(day) AS first FROM index_daily WHERE index_id = ? AND scope = 'site'",
      )
      .get(def.id) as { n: number; first: string | null };
    return {
      id: def.id,
      name: def.name,
      cursor: cfg(db, INDEX_CURSOR_PREFIX + def.id),
      lastFreezable: last,
      recent: recentDays.map((day) => ({ day, value: have.get(day) ?? null })),
      rows: agg.n,
      firstDay: agg.first,
    };
  });
  return { lines, freshPublic: getIndexFreshPublic(db) };
}

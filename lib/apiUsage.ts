import type { DB } from "./db";

// API 计量(Y30,T21)。每把 key 每天每组接口的调用数,给用量面板和管理页客户表看。
//
// 计数先记在内存里,每 60 秒合并写一次库(api_usage_day,calls = calls + 新增)。写之前
// 先把整张计数表换成一张新的空表:写库的过程中进来的计数落在新表里,不会丢也不会被
// 写两次。进程退出时最多少记一分钟 —— 用量面板上写明这一点。
//
// 只计带 key 的调用(lib/feedAuth.ts 认出 key 之后调 countApiCall)。计数不进任何响应。
// 接口按组记,不按路径:组是用量面板上的五种颜色。

export const API_USAGE_GROUPS = [
  "signals",
  "market",
  "wallet",
  "data",
  "stream",
] as const;
export type ApiUsageGroup = (typeof API_USAGE_GROUPS)[number];

/** 多久合并写一次库。 */
export const API_USAGE_FLUSH_MS = 60_000;
/** 保留多久(和存储台账一致)。 */
export const API_USAGE_KEEP_DAYS = 400;

/** 一个路径属于哪一组;不是带 key 的对外接口就是 null(不计)。 */
export function usageGroupOf(pathname: string): ApiUsageGroup | null {
  if (pathname === "/api/signals" || pathname.startsWith("/api/signals/"))
    return "signals";
  if (pathname === "/api/orders" || pathname.startsWith("/api/orders/"))
    return "signals";
  if (pathname === "/api/stream") return "stream";
  if (pathname.startsWith("/api/data/")) return "data";
  if (
    pathname.startsWith("/api/wallet-card/") ||
    pathname === "/api/wallets/intel"
  )
    return "wallet";
  if (
    pathname.startsWith("/api/market-card/") ||
    pathname.startsWith("/api/event-card/") ||
    pathname.startsWith("/api/oi-history/") ||
    pathname === "/api/holdings-board" ||
    pathname === "/api/holdings-moves" ||
    pathname === "/api/combo-radar" ||
    pathname === "/api/big-winners"
  )
    return "market";
  return null;
}

export const utcDay = (sec: number): string =>
  new Date(sec * 1000).toISOString().slice(0, 10);

/** 内存里的计数:`keyId|day|group` → 次数。 */
export class UsageMeter {
  private counts = new Map<string, number>();

  add(keyId: number, group: ApiUsageGroup, nowSec: number, n = 1): void {
    if (!Number.isInteger(keyId) || n <= 0) return;
    const k = `${keyId}|${utcDay(nowSec)}|${group}`;
    this.counts.set(k, (this.counts.get(k) ?? 0) + n);
  }

  /** 还没落库的条数(测试和状态卡用)。 */
  pending(): number {
    return this.counts.size;
  }

  /**
   * 落库。先换表再写:换表之后进来的 add 落在新表里。写失败就把这一批加回去,
   * 下一轮再试(和新进来的合并,不会重复,因为这一批根本没写进去)。
   */
  flush(db: DB): number {
    if (this.counts.size === 0) return 0;
    const batch = this.counts;
    this.counts = new Map();
    try {
      const up = db.prepare(
        `INSERT INTO api_usage_day (key_id, day, route_group, calls) VALUES (?, ?, ?, ?)
         ON CONFLICT(key_id, day, route_group) DO UPDATE SET calls = calls + excluded.calls`,
      );
      db.transaction(() => {
        for (const [k, n] of batch) {
          const [id, day, group] = k.split("|");
          up.run(Number(id), day, group, n);
        }
      }).immediate();
      return batch.size;
    } catch (e) {
      for (const [k, n] of batch)
        this.counts.set(k, (this.counts.get(k) ?? 0) + n);
      throw e;
    }
  }
}

// ---------------------------------------------------------------- 进程里的那一个

const meter = new UsageMeter();
let timer: ReturnType<typeof setInterval> | null = null;
let openDbFn: (() => DB) | null = null;

function flushNow(): void {
  if (!openDbFn || meter.pending() === 0) return;
  let db: DB | null = null;
  try {
    db = openDbFn();
    meter.flush(db);
  } catch (e) {
    console.warn("[apiUsage] flush failed, will retry:", e);
  } finally {
    db?.close();
  }
}

/**
 * 记一次调用。第一次调用时起一个 60 秒的定时器(unref,不拦进程退出)和一个 SIGTERM 时
 * 尽力写一次的钩子。openDb 由调用方传进来(lib/feedAuth 已经有库连接,但它会被关掉;
 * 落库要自己开一条)。
 */
export function countApiCall(
  keyId: number,
  pathname: string,
  open: () => DB,
  nowSec: number = Math.floor(Date.now() / 1000),
  n = 1,
): void {
  const group = usageGroupOf(pathname);
  if (!group) return;
  meter.add(keyId, group, nowSec, n);
  if (!openDbFn) openDbFn = open;
  if (!timer) {
    timer = setInterval(flushNow, API_USAGE_FLUSH_MS);
    timer.unref?.();
    process.once?.("SIGTERM", flushNow);
  }
}

/** 测试用:把进程里的计数立刻写进给定的库。 */
export function flushApiUsageForTest(db: DB): number {
  return meter.flush(db);
}

// ---------------------------------------------------------------- 读

export interface UsageDay {
  day: string;
  groups: Record<ApiUsageGroup, number>;
  total: number;
}

/** 一组 key 最近 days 天(含今天)每天的调用数;没有调用的天也给一行 0。 */
export function readUsageDays(
  db: DB,
  keyIds: number[],
  days: number,
  nowSec: number,
): UsageDay[] {
  const out: UsageDay[] = [];
  const byDay = new Map<string, UsageDay>();
  for (let i = days - 1; i >= 0; i--) {
    const day = utcDay(nowSec - i * 86400);
    const row: UsageDay = {
      day,
      groups: { signals: 0, market: 0, wallet: 0, data: 0, stream: 0 },
      total: 0,
    };
    out.push(row);
    byDay.set(day, row);
  }
  if (keyIds.length === 0) return out;
  const rows = db
    .prepare(
      `SELECT day, route_group AS g, SUM(calls) AS n FROM api_usage_day
        WHERE key_id IN (${keyIds.map(() => "?").join(",")}) AND day >= ?
        GROUP BY day, route_group`,
    )
    .all(...keyIds, out[0].day) as { day: string; g: string; n: number }[];
  for (const r of rows) {
    const d = byDay.get(r.day);
    if (!d || !(API_USAGE_GROUPS as readonly string[]).includes(r.g)) continue;
    d.groups[r.g as ApiUsageGroup] += r.n;
    d.total += r.n;
  }
  return out;
}

/** 每把 key 最近 days 天的调用总数。 */
export function readUsageTotals(
  db: DB,
  days: number,
  nowSec: number,
): Map<number, number> {
  const since = utcDay(nowSec - (days - 1) * 86400);
  const rows = db
    .prepare(
      "SELECT key_id, SUM(calls) AS n FROM api_usage_day WHERE day >= ? GROUP BY key_id",
    )
    .all(since) as { key_id: number; n: number }[];
  return new Map(rows.map((r) => [r.key_id, r.n]));
}

let lastPruneSec = 0;

/** 引擎每轮调一次,一小时最多真删一次过了保留期的行。从不抛错。 */
export function maybePruneApiUsage(
  db: DB,
  nowSec: number = Math.floor(Date.now() / 1000),
): void {
  if (nowSec - lastPruneSec < 3600) return;
  lastPruneSec = nowSec;
  try {
    pruneApiUsage(db, nowSec);
  } catch (e) {
    console.error(
      "[api-usage] prune failed:",
      e instanceof Error ? e.message : e,
    );
  }
}

/** 过了保留期的删掉。 */
export function pruneApiUsage(db: DB, nowSec: number): number {
  const cut = utcDay(nowSec - API_USAGE_KEEP_DAYS * 86400);
  return db.prepare("DELETE FROM api_usage_day WHERE day < ?").run(cut).changes;
}

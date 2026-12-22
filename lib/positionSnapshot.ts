import type { DB } from "./db";
import { dataApiV2Url } from "./dataApiV2";
import { fetchWithRetry, retryAfterMs } from "./fetchWithRetry";

// 钱包持仓日历(2026-12-11,下一轮脑暴 W2)。
//
// Data API 12-04 起有 GET /v2/positions/snapshot:一个钱包某个已收盘 UTC 日(2025-12-31 到昨天)收盘
// 时的仓,一天定了就不再变。PR 金丝雀 12-11 量到的形状:
//   - 第一页 {data, pagination, summary};后面的页只有 {data, pagination}。
//   - 行:asset, avg_price, condition_id, cost_basis, event_slug, module, outcome, price,
//     price_source(settlement 结算价 | mark 收盘价 | basis 没价按成本), size, slug, title, value。
//     行不按市值排(第一行是 $0.6 的小仓),要看最大的几个仓得读完。
//   - summary:date, cut(截止时刻), closed_block, positions(仓数), value, cost_basis,
//     value_by_source {settlement, mark, basis}。
//   - 早于 2025-12-31 或今天:400 "date must be a closed UTC day between 2025-12-31 and …"。
//   - 限流很紧:第一次 7 秒(现算),连问两次就 429,retry-after 16 秒。PR 金丝雀 2026-12-11
//     隔 3 / 6 / 12 秒各问 5 天:15 次里 4 次 200,其余 429,retry-after 倒着数(10→7→4→1),
//     一次 200 之后下一次大约要等 25–30 秒:全站大约 30 秒一次。答一次 4–6 秒。一页 1,000 行
//     约 520 KB,行不按市值排;样本钱包一天 82,679 个仓。
//
// 所以全站只按需读:钱包页有人点开某一天才排队去问,一次只跑一个,两次请求之间至少隔
// SNAPSHOT_GAP_MS,上游给了 retry-after 就等够;读到的一天整份存进 wallet_snapshot_days(只留市值
// 最大的 SNAPSHOT_KEEP_ROWS 个仓,合计照上游的),以后再看不再问。表是缓存,上游随时补得回,
// 30 天没人再读就清(写入时顺手清)。只展示,不进评分、信号和战绩。

export const SNAPSHOT_LABEL = "position-snapshot";
/** 上游能问的第一天。 */
export const SNAPSHOT_FIRST_DAY = "2025-12-31";
/** 一页最多多少行(上游上限)。 */
export const SNAPSHOT_PAGE_LIMIT = 1000;
/** 一天最多读几页:3,000 个仓以上的钱包只看前 3,000 个(合计照上游的,不受影响)。 */
export const SNAPSHOT_MAX_PAGES = 3;
/** 存下几个仓:市值最大的这么多个。 */
export const SNAPSHOT_KEEP_ROWS = 500;
/** 两次上游请求之间至少隔这么久(金丝雀 2026-12-11:大约 30 秒才放一次)。 */
export const SNAPSHOT_GAP_MS = 30_000;
/** 上游让等的时间最多等这么久;更久就这一单先失败,让人过会儿再点。 */
export const SNAPSHOT_RETRY_AFTER_MAX_MS = 60_000;
/** 排队最多几单(全站;30 秒一次,排满要等五分钟以上)。 */
export const SNAPSHOT_QUEUE_MAX = 10;
/** 读失败的一单记多久(这段时间里再点直接说失败了,不再排队)。 */
export const SNAPSHOT_FAILED_TTL_MS = 5 * 60_000;
/** 缓存表留多久(按读到的时刻)。 */
export const SNAPSHOT_KEEP_DAYS = 30;

export type PriceSource = "settlement" | "mark" | "basis";

export interface SnapshotRow {
  conditionId: string;
  asset: string;
  outcome: string;
  title: string;
  slug: string | null;
  eventSlug: string | null;
  size: number;
  avgPrice: number | null;
  costBasis: number | null;
  price: number | null;
  priceSource: PriceSource | null;
  value: number;
}

export interface SnapshotSummary {
  date: string;
  /** 截止时刻(ISO);上游没给是 null。 */
  cut: string | null;
  positions: number | null;
  value: number | null;
  costBasis: number | null;
  bySource: Record<PriceSource, number | null>;
}

export interface SnapshotDay {
  wallet: string;
  date: string;
  summary: SnapshotSummary | null;
  /** 市值最大的 SNAPSHOT_KEEP_ROWS 个仓,按市值从大到小。 */
  rows: SnapshotRow[];
  /** 这一天读到了多少行(存下的可能更少)。 */
  rowsRead: number;
  /** 上游还有没读的页。 */
  truncated: boolean;
  fetchedAt: number;
}

const num = (v: unknown): number | null => {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : null;
};
const str = (v: unknown): string | null =>
  typeof v === "string" && v !== "" ? v : null;

const SOURCES: readonly PriceSource[] = ["settlement", "mark", "basis"];
const asSource = (v: unknown): PriceSource | null =>
  typeof v === "string" && (SOURCES as readonly string[]).includes(v)
    ? (v as PriceSource)
    : null;

/** 一行上游的仓;认不出 condition、asset、size 或 value 的丢掉。 */
export function parseSnapshotRow(raw: unknown): SnapshotRow | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const conditionId = str(r.condition_id)?.toLowerCase() ?? null;
  const asset =
    str(r.asset) ?? (typeof r.asset === "number" ? String(r.asset) : null);
  const size = num(r.size);
  const value = num(r.value);
  if (!conditionId || !asset || size == null || value == null) return null;
  return {
    conditionId,
    asset,
    outcome: str(r.outcome) ?? "",
    title: str(r.title) ?? "",
    slug: str(r.slug),
    eventSlug: str(r.event_slug),
    size,
    avgPrice: num(r.avg_price),
    costBasis: num(r.cost_basis),
    price: num(r.price),
    priceSource: asSource(r.price_source),
    value,
  };
}

export function parseSnapshotSummary(raw: unknown): SnapshotSummary | null {
  if (!raw || typeof raw !== "object") return null;
  const s = raw as Record<string, unknown>;
  const date = str(s.date);
  if (!date) return null;
  const by = (s.value_by_source ?? {}) as Record<string, unknown>;
  return {
    date,
    cut: str(s.cut),
    positions: num(s.positions),
    value: num(s.value),
    costBasis: num(s.cost_basis),
    bySource: {
      settlement: num(by.settlement),
      mark: num(by.mark),
      basis: num(by.basis),
    },
  };
}

export interface SnapshotPage {
  summary: SnapshotSummary | null;
  rows: SnapshotRow[];
  /** 上游这一页给了几行(解析前)。 */
  rawRows: number;
  nextCursor: string | null;
}

export function parseSnapshotPage(body: unknown): SnapshotPage {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { summary: null, rows: [], rawRows: 0, nextCursor: null };
  }
  const b = body as Record<string, unknown>;
  const data = Array.isArray(b.data) ? b.data : [];
  const pag = (b.pagination ?? {}) as Record<string, unknown>;
  const cursor = str(pag.next_cursor);
  return {
    summary: parseSnapshotSummary(b.summary),
    rows: data.map(parseSnapshotRow).filter((r): r is SnapshotRow => r != null),
    rawRows: data.length,
    nextCursor: pag.has_more === false ? null : cursor,
  };
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** 昨天(UTC)。 */
export function lastClosedDay(nowSec: number): string {
  return new Date((nowSec - 86_400) * 1000).toISOString().slice(0, 10);
}

/** 上游能问的日子:格式对、是真日期、在 2025-12-31 和昨天之间。 */
export function isSnapshotDay(date: string, nowSec: number): boolean {
  if (!DAY_RE.test(date)) return false;
  const t = Date.parse(`${date}T00:00:00Z`);
  if (!Number.isFinite(t)) return false;
  if (new Date(t).toISOString().slice(0, 10) !== date) return false;
  return date >= SNAPSHOT_FIRST_DAY && date <= lastClosedDay(nowSec);
}

/** 前一天;早于第一天是 null。 */
export function previousDay(date: string): string | null {
  const t = Date.parse(`${date}T00:00:00Z`);
  if (!Number.isFinite(t)) return null;
  const prev = new Date(t - 86_400_000).toISOString().slice(0, 10);
  return prev >= SNAPSHOT_FIRST_DAY ? prev : null;
}

/** 按市值从大到小,只留前 keep 个。 */
export function topByValue(
  rows: readonly SnapshotRow[],
  keep = SNAPSHOT_KEEP_ROWS,
): SnapshotRow[] {
  return [...rows]
    .sort((a, b) => b.value - a.value || a.asset.localeCompare(b.asset))
    .slice(0, keep);
}

// ---------------------------------------------------------------- 读上游

export class SnapshotHttpError extends Error {
  constructor(
    readonly status: number,
    readonly retryAfterMs: number | null,
    message: string,
  ) {
    super(message);
  }
}

export interface SnapshotFetchDeps {
  fetcher?: (url: string) => Promise<Response>;
  /** 每次请求之前等(全站限速);默认不等。 */
  beforeCall?: () => Promise<void>;
  /** 每次请求之后告诉限速器(retry-after 的毫秒数,没有是 null)。 */
  afterCall?: (retryAfter: number | null) => void;
  nowSec?: () => number;
}

const defaultFetcher = (url: string): Promise<Response> =>
  fetchWithRetry(url, {
    // 429 不在这里重试:限速器统一等。
    attempts: 1,
    timeoutMs: 20_000,
    headers: { "User-Agent": "polymarket-whalewatch" },
    label: SNAPSHOT_LABEL,
  });

/** 读一个钱包的一天:最多 SNAPSHOT_MAX_PAGES 页。非 2xx 抛 SnapshotHttpError。 */
export async function fetchSnapshotDay(
  wallet: string,
  date: string,
  deps: SnapshotFetchDeps = {},
): Promise<SnapshotDay> {
  const fetcher = deps.fetcher ?? defaultFetcher;
  const nowSec = deps.nowSec ?? (() => Math.floor(Date.now() / 1000));
  let summary: SnapshotSummary | null = null;
  const rows: SnapshotRow[] = [];
  let rowsRead = 0;
  let cursor: string | null = null;
  let pages = 0;
  let truncated = false;
  for (;;) {
    await deps.beforeCall?.();
    const url = dataApiV2Url(
      "/positions/snapshot",
      cursor == null
        ? { user: wallet, date, limit: SNAPSHOT_PAGE_LIMIT }
        : { user: wallet, date, cursor },
    );
    const res = await fetcher(url);
    const hint = res.status === 429 ? retryAfterMs(res) : null;
    deps.afterCall?.(hint);
    if (!res.ok) {
      let detail = "";
      try {
        const b = (await res.json()) as { error?: unknown };
        if (typeof b?.error === "string") detail = b.error;
      } catch {
        // 不是 JSON
      }
      throw new SnapshotHttpError(
        res.status,
        hint,
        `HTTP ${res.status}${detail ? `: ${detail.slice(0, 160)}` : ""}`,
      );
    }
    const page = parseSnapshotPage(await res.json());
    pages += 1;
    summary ??= page.summary;
    rows.push(...page.rows);
    rowsRead += page.rawRows;
    cursor = page.nextCursor;
    if (cursor == null) break;
    if (pages >= SNAPSHOT_MAX_PAGES) {
      truncated = true;
      break;
    }
  }
  return {
    wallet,
    date,
    summary,
    rows: topByValue(rows),
    rowsRead,
    truncated,
    fetchedAt: nowSec(),
  };
}

// ---------------------------------------------------------------- 存本地

export function storeSnapshotDay(db: DB, day: SnapshotDay): void {
  db.transaction(() => {
    db.prepare(
      `INSERT OR REPLACE INTO wallet_snapshot_days
         (wallet, day, summary_json, rows_json, rows_read, truncated, fetched_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      day.wallet,
      day.date,
      day.summary ? JSON.stringify(day.summary) : null,
      JSON.stringify(day.rows),
      day.rowsRead,
      day.truncated ? 1 : 0,
      day.fetchedAt,
    );
    db.prepare("DELETE FROM wallet_snapshot_days WHERE fetched_at < ?").run(
      day.fetchedAt - SNAPSHOT_KEEP_DAYS * 86_400,
    );
  })();
}

interface DayRow {
  wallet: string;
  day: string;
  summary_json: string | null;
  rows_json: string;
  rows_read: number;
  truncated: number;
  fetched_at: number;
}

const parseJson = <T>(s: string | null, fallback: T): T => {
  if (s == null) return fallback;
  try {
    return JSON.parse(s) as T;
  } catch {
    return fallback;
  }
};

const toDay = (r: DayRow): SnapshotDay => ({
  wallet: r.wallet,
  date: r.day,
  summary: parseJson<SnapshotSummary | null>(r.summary_json, null),
  rows: parseJson<SnapshotRow[]>(r.rows_json, []),
  rowsRead: r.rows_read,
  truncated: r.truncated === 1,
  fetchedAt: r.fetched_at,
});

export function readSnapshotDay(
  db: DB,
  wallet: string,
  date: string,
): SnapshotDay | null {
  const r = db
    .prepare("SELECT * FROM wallet_snapshot_days WHERE wallet = ? AND day = ?")
    .get(wallet, date) as DayRow | undefined;
  return r ? toDay(r) : null;
}

/** 这个钱包已经读过的日子(合计,从早到晚):页面画小走势、列「读过的日子」。 */
export function readSnapshotSummaries(
  db: DB,
  wallet: string,
): { date: string; summary: SnapshotSummary | null }[] {
  const rows = db
    .prepare(
      "SELECT day, summary_json FROM wallet_snapshot_days WHERE wallet = ? ORDER BY day ASC",
    )
    .all(wallet) as { day: string; summary_json: string | null }[];
  return rows.map((r) => ({
    date: r.day,
    summary: parseJson<SnapshotSummary | null>(r.summary_json, null),
  }));
}

// ---------------------------------------------------------------- 和前一天比

export type ChangeKind = "opened" | "added" | "reduced" | "closed";

export interface DayChange {
  kind: ChangeKind;
  /** 两天里哪天有就用哪天的(新开、加减用当天,清仓用前一天)。 */
  row: SnapshotRow;
  sizeBefore: number;
  sizeAfter: number;
}

/** 份额变化小于这个比例不算加减(上游的份额是 6 位小数,合并、赎回会带出零头)。 */
export const CHANGE_MIN_RATIO = 0.01;

/**
 * 两天的仓按 asset(结果代币)对上:新开、加仓、减仓、清仓。只比两边都存下来的仓(各自市值前
 * SNAPSHOT_KEEP_ROWS 个),所以小仓掉出前 N 会被看成清仓:`partial` 说两边有没有截掉的。
 */
export function diffSnapshotDays(
  prev: SnapshotDay,
  cur: SnapshotDay,
): { changes: DayChange[]; partial: boolean } {
  const before = new Map(prev.rows.map((r) => [r.asset, r]));
  const after = new Map(cur.rows.map((r) => [r.asset, r]));
  const changes: DayChange[] = [];
  for (const [asset, r] of after) {
    const p = before.get(asset);
    if (!p) {
      changes.push({
        kind: "opened",
        row: r,
        sizeBefore: 0,
        sizeAfter: r.size,
      });
      continue;
    }
    const d = r.size - p.size;
    if (Math.abs(d) < Math.max(p.size, r.size) * CHANGE_MIN_RATIO) continue;
    changes.push({
      kind: d > 0 ? "added" : "reduced",
      row: r,
      sizeBefore: p.size,
      sizeAfter: r.size,
    });
  }
  for (const [asset, p] of before) {
    if (!after.has(asset)) {
      changes.push({
        kind: "closed",
        row: p,
        sizeBefore: p.size,
        sizeAfter: 0,
      });
    }
  }
  const usdOf = (c: DayChange): number => {
    const price = c.row.price ?? c.row.avgPrice ?? 0;
    return Math.abs(c.sizeAfter - c.sizeBefore) * price;
  };
  changes.sort((a, b) => usdOf(b) - usdOf(a));
  const cut = (d: SnapshotDay) => d.truncated || d.rowsRead > d.rows.length;
  return { changes, partial: cut(prev) || cut(cur) };
}

// ---------------------------------------------------------------- 排队

export type JobState =
  | { state: "queued"; position: number }
  | { state: "running" }
  | { state: "failed"; error: string; status: number | null }
  | { state: "idle" };

interface Job {
  wallet: string;
  date: string;
  /** 429 以后已经重排过一次。 */
  retried?: boolean;
}

export interface SnapshotQueueDeps {
  openDb: () => DB;
  fetchDay?: typeof fetchSnapshotDay;
  nowMs?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

const keyOf = (wallet: string, date: string): string => `${wallet}|${date}`;

/**
 * 全站一条队:一次只读一单,两次上游请求之间至少隔 SNAPSHOT_GAP_MS,429 给了 retry-after 就等够
 * (超过 SNAPSHOT_RETRY_AFTER_MAX_MS 这一单先失败)。读到就存表;失败记 SNAPSHOT_FAILED_TTL_MS。
 * 进程内的(web 和引擎同一个进程),重启就清空,页面会再排一次。
 */
export class SnapshotQueue {
  private readonly jobs: Job[] = [];
  private running: Job | null = null;
  private readonly failed = new Map<
    string,
    { error: string; status: number | null; at: number }
  >();
  private nextCallAt = 0;
  private draining = false;

  constructor(private readonly deps: SnapshotQueueDeps) {}

  private now(): number {
    return (this.deps.nowMs ?? Date.now)();
  }

  private sleep(ms: number): Promise<void> {
    return (this.deps.sleep ?? ((t) => new Promise((r) => setTimeout(r, t))))(
      ms,
    );
  }

  state(wallet: string, date: string): JobState {
    const key = keyOf(wallet, date);
    if (this.running && keyOf(this.running.wallet, this.running.date) === key) {
      return { state: "running" };
    }
    const i = this.jobs.findIndex((j) => keyOf(j.wallet, j.date) === key);
    if (i >= 0) return { state: "queued", position: i + 1 };
    const f = this.failed.get(key);
    if (f && this.now() - f.at < SNAPSHOT_FAILED_TTL_MS) {
      return { state: "failed", error: f.error, status: f.status };
    }
    return { state: "idle" };
  }

  /** 排进队;已经在队里、正在读或刚失败的不重复排。队满返回 false。 */
  enqueue(wallet: string, date: string): boolean {
    const s = this.state(wallet, date);
    if (s.state !== "idle") return true;
    if (this.jobs.length >= SNAPSHOT_QUEUE_MAX) return false;
    this.jobs.push({ wallet, date });
    void this.drain();
    return true;
  }

  get length(): number {
    return this.jobs.length + (this.running ? 1 : 0);
  }

  private async drain(): Promise<void> {
    if (this.draining) return;
    this.draining = true;
    try {
      while (this.jobs.length > 0) {
        const job = this.jobs.shift()!;
        this.running = job;
        try {
          const day = await (this.deps.fetchDay ?? fetchSnapshotDay)(
            job.wallet,
            job.date,
            {
              beforeCall: async () => {
                const wait = this.nextCallAt - this.now();
                if (wait > 0) await this.sleep(wait);
              },
              afterCall: (hint) => {
                this.nextCallAt =
                  this.now() + Math.max(SNAPSHOT_GAP_MS, hint ?? 0);
              },
            },
          );
          const db = this.deps.openDb();
          try {
            storeSnapshotDay(db, day);
          } finally {
            db.close();
          }
          this.failed.delete(keyOf(job.wallet, job.date));
        } catch (e) {
          const status = e instanceof SnapshotHttpError ? e.status : null;
          const hint = e instanceof SnapshotHttpError ? e.retryAfterMs : null;
          // 429:等够了再排一次(只一次;等太久就算失败)。
          if (
            status === 429 &&
            (hint ?? SNAPSHOT_GAP_MS) <= SNAPSHOT_RETRY_AFTER_MAX_MS &&
            !job.retried
          ) {
            this.jobs.unshift({ ...job, retried: true });
          } else {
            this.failed.set(keyOf(job.wallet, job.date), {
              error: e instanceof Error ? e.message : String(e),
              status,
              at: this.now(),
            });
          }
        } finally {
          this.running = null;
        }
      }
    } finally {
      this.draining = false;
    }
  }
}

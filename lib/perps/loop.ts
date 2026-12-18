import type { DB } from "../db";
import {
  defaultPerpsFetcher,
  fetchPerpsExchangeStats,
  fetchPerpsInstruments,
  fetchPerpsLeaderboardTop,
  fetchPerpsPortfolio,
  fetchPerpsPositionsAll,
  fetchPerpsStatistics,
  fetchPerpsTickers,
  PERPS_GAP_MS,
  PerpsRateLimited,
  type PerpsFetcher,
  type PerpsPortfolio,
} from "./client";
import {
  hourOf,
  prunePerps,
  rollupHour,
  writeInstrumentInfo,
  writeInstrumentStats,
  writePositionsRound,
  writeStatsDay,
  writeTickers,
  writeLeaderboardDay,
  writeWeekBoardAccounts,
  PERPS_BOARD_DAY_TOP,
} from "./store";
import { detectPerpsEvents } from "./events";

// 永续采集循环（Y5，T7，2026-12-17）。两条节奏共用一个请求闸门（两次请求之间至少 PERPS_GAP_MS）：
// - 每分钟：tickers 一次 → perps_instruments + perps_series_1m；整点过后把上一小时汇总进 perps_series_1h；
//   每天第一次把昨天（UTC）的 exchange-stats 读进 perps_stats_day；每小时清一次过期行。
// - 每 5 分钟：按 perps_instruments 里的品种把大户仓位读到底，整轮写进 perps_positions。上一轮还没跑完
//   就跳过这一次。
// 碰到 429：这一步停下，之后的请求都等退避期过去，退避从 60 秒起每次加倍，最多 30 分钟；之后一次成功就
// 回到正常。开关是 config 的 perps_collect（缺省开，写 "0" 关）；它只采集，不产生任何对外内容。
// 状态记在 config 的 perps_run（管理页「行情快照」卡读它）。
// T27（Y6）多读三样，按官方接口文档写，12-18 用网页读取工具对过一次真接口（见 client.ts）：每天一次品种信息（instruments）和周盈亏榜
// 第一页（只要 total）；每轮仓位之前一次 24 小时统计（statistics，一个请求拿全部品种）。读失败只记在状态里，
// 不挡后面的仓位扫描。

export const PERPS_COLLECT_KEY = "perps_collect";
export const PERPS_RUN_KEY = "perps_run";
export const PERPS_TICK_SEC = 60;
export const PERPS_POSITIONS_SEC = 300;
export const PERPS_BACKOFF_MIN_SEC = 60;
export const PERPS_BACKOFF_MAX_SEC = 1800;
/** 状态卡：tickers 多久没成功算过期。 */
export const PERPS_STALE_AFTER_SEC = 10 * 60;

export interface PerpsRun {
  tickersAt: number | null;
  tickersOkAt: number | null;
  instruments: number;
  positionsAt: number | null;
  positionsOkAt: number | null;
  positionsMs: number | null;
  positionRows: number;
  positionInstruments: number;
  positionsFailed: number;
  positionsRequests: number;
  /** 这一轮写进 perps_events 的开平仓事件数（T29）。 */
  positionEvents: number;
  rolledHour: number | null;
  statsDay: string | null;
  /** 品种信息读到的那天（UTC）。 */
  infoDay: string | null;
  /** 周盈亏榜总人数读到的那天（UTC）。 */
  boardDay: string | null;
  /** 24 小时统计最近一次读成功的时刻。 */
  statsOkAt: number | null;
  rateLimitedAt: number | null;
  backoffSec: number;
  nextAllowedAt: number;
  lastError: string | null;
  lastErrorAt: number | null;
}

export const EMPTY_PERPS_RUN: PerpsRun = {
  tickersAt: null,
  tickersOkAt: null,
  instruments: 0,
  positionsAt: null,
  positionsOkAt: null,
  positionsMs: null,
  positionRows: 0,
  positionInstruments: 0,
  positionsFailed: 0,
  positionsRequests: 0,
  positionEvents: 0,
  rolledHour: null,
  statsDay: null,
  infoDay: null,
  boardDay: null,
  statsOkAt: null,
  rateLimitedAt: null,
  backoffSec: 0,
  nextAllowedAt: 0,
  lastError: null,
  lastErrorAt: null,
};

export function readPerpsRun(db: DB): PerpsRun | null {
  const row = db
    .prepare("SELECT value FROM config WHERE key = ?")
    .get(PERPS_RUN_KEY) as { value: string | null } | undefined;
  if (!row?.value) return null;
  try {
    return {
      ...EMPTY_PERPS_RUN,
      ...(JSON.parse(row.value) as Partial<PerpsRun>),
    };
  } catch {
    return null;
  }
}

function writeRun(db: DB, run: PerpsRun): void {
  db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run(
    PERPS_RUN_KEY,
    JSON.stringify(run),
  );
}

export function isPerpsCollectOn(db: DB): boolean {
  const row = db
    .prepare("SELECT value FROM config WHERE key = ?")
    .get(PERPS_COLLECT_KEY) as { value: string | null } | undefined;
  return row?.value !== "0";
}

const utcDay = (sec: number) => new Date(sec * 1000).toISOString().slice(0, 10);
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** 两次请求之间至少 gapMs，所有请求排成一队（两条节奏同时跑也不会挤在一起）。 */
export function spacedFetcher(
  base: PerpsFetcher,
  gapMs: number,
  clock: () => number = Date.now,
  sleep: (ms: number) => Promise<void> = (ms) =>
    new Promise((r) => setTimeout(r, ms)),
): PerpsFetcher {
  let chain: Promise<unknown> = Promise.resolve();
  let lastAt = -Infinity;
  return (url) => {
    const run = chain.then(async () => {
      const wait = lastAt + gapMs - clock();
      if (wait > 0) await sleep(wait);
      try {
        return await base(url);
      } finally {
        lastAt = clock();
      }
    });
    chain = run.catch(() => undefined);
    return run;
  };
}

const SHARED_GATE = Symbol.for("whalewatch.perpsGatedFetcher");

/**
 * 进程里共用的那一个闸门（T32）：采集循环、误报核对和网页上按需读的钱包页、排行榜都排在这一队里，两次请求至少隔
 * PERPS_GAP_MS。网页和引擎在同一个进程时，上游看到的就是一个客户端。
 */
export function perpsGatedFetcher(): PerpsFetcher {
  const g = globalThis as unknown as Record<symbol, PerpsFetcher | undefined>;
  return (g[SHARED_GATE] ??= spacedFetcher(defaultPerpsFetcher, PERPS_GAP_MS));
}

export interface PerpsCollectorDeps {
  fetcher?: PerpsFetcher;
  gapMs?: number;
  clockMs?: () => number;
}

export class PerpsCollector {
  private readonly fetcher: PerpsFetcher;
  private readonly clockMs: () => number;
  private positionsBusy = false;
  private lastPruneHour = -1;

  constructor(
    private readonly db: DB,
    deps: PerpsCollectorDeps = {},
  ) {
    this.clockMs = deps.clockMs ?? Date.now;
    this.fetcher =
      deps.fetcher || deps.gapMs != null || deps.clockMs
        ? spacedFetcher(
            deps.fetcher ?? defaultPerpsFetcher,
            deps.gapMs ?? PERPS_GAP_MS,
            this.clockMs,
          )
        : perpsGatedFetcher();
  }

  private nowSec() {
    return Math.floor(this.clockMs() / 1000);
  }

  private run(): PerpsRun {
    return readPerpsRun(this.db) ?? { ...EMPTY_PERPS_RUN };
  }

  private fail(run: PerpsRun, e: unknown, nowSec: number): void {
    if (e instanceof PerpsRateLimited) {
      run.rateLimitedAt = nowSec;
      run.backoffSec = Math.min(
        PERPS_BACKOFF_MAX_SEC,
        Math.max(PERPS_BACKOFF_MIN_SEC, run.backoffSec * 2),
      );
      run.nextAllowedAt = nowSec + run.backoffSec;
    }
    run.lastError = msg(e);
    run.lastErrorAt = nowSec;
  }

  private ok(run: PerpsRun): void {
    run.backoffSec = 0;
    run.nextAllowedAt = 0;
  }

  /** 每分钟一步：tickers、上一小时汇总、昨天的全站统计、清过期行。返回这一步做了没有。 */
  async tick(): Promise<boolean> {
    const db = this.db;
    if (!isPerpsCollectOn(db)) return false;
    const now = this.nowSec();
    let run = this.run();
    if (run.nextAllowedAt > now) return false;
    run.tickersAt = now;
    try {
      const t = await fetchPerpsTickers({ fetcher: this.fetcher });
      run = this.run();
      run.tickersAt = now;
      if (t.rows.length > 0) {
        writeTickers(db, t.rows, now);
        run.tickersOkAt = now;
        run.instruments = t.rows.length;
      } else {
        run.lastError = `tickers 读到 ${t.rawRows} 行，解析出 0 个品种`;
        run.lastErrorAt = now;
      }
      this.ok(run);
    } catch (e) {
      run = this.run();
      run.tickersAt = now;
      this.fail(run, e, now);
      writeRun(db, run);
      return true;
    }
    // 整点过后汇总上一小时（每小时一次；落下的小时补上，最多补 3 个）。
    const prevHour = hourOf(now) - 3600;
    const from = Math.max(
      run.rolledHour != null ? run.rolledHour + 3600 : prevHour,
      prevHour - 2 * 3600,
    );
    for (let h = from; h <= prevHour; h += 3600) rollupHour(db, h);
    if (from <= prevHour) run.rolledHour = prevHour;
    // 昨天（UTC）的全站统计，读到一次就不再读。
    const today0 = Math.floor(now / 86_400) * 86_400;
    const yesterday = utcDay(today0 - 86_400);
    if (run.statsDay !== yesterday) {
      try {
        const s = await fetchPerpsExchangeStats(
          (today0 - 86_400) * 1000,
          today0 * 1000,
          {
            fetcher: this.fetcher,
          },
        );
        writeStatsDay(db, yesterday, s, now);
        run.statsDay = yesterday;
      } catch (e) {
        this.fail(run, e, now);
      }
    }
    // 品种信息和周盈亏榜的人数：每天各读一次（今天 UTC），读到就不再读。
    const today = utcDay(now);
    if (run.infoDay !== today && run.nextAllowedAt <= now) {
      try {
        const info = await fetchPerpsInstruments({ fetcher: this.fetcher });
        if (info.rows.length > 0) {
          writeInstrumentInfo(db, info.rows, now);
          run.infoDay = today;
        }
      } catch (e) {
        this.fail(run, e, now);
      }
    }
    if (run.boardDay !== today && run.nextAllowedAt <= now) {
      try {
        // T32：周盈亏榜前 500 名（20 页，过同一个 250 毫秒闸门），整天存进 perps_leaderboard_day；total 照旧写进
        // perps_stats_day。翻页中途失败就整天不写，下一分钟重来。
        const b = await fetchPerpsLeaderboardTop(
          "week",
          "pnl",
          PERPS_BOARD_DAY_TOP,
          { fetcher: this.fetcher },
        );
        writeWeekBoardAccounts(db, today, b.total, now);
        if (b.rows.length > 0) writeLeaderboardDay(db, today, b.rows, now);
        run.boardDay = today;
      } catch (e) {
        this.fail(run, e, now);
      }
    }
    const h = hourOf(now);
    if (h !== this.lastPruneHour) {
      this.lastPruneHour = h;
      prunePerps(db, now);
    }
    writeRun(db, run);
    return true;
  }

  /**
   * 读一个账户的持仓（info/portfolio，权重 5）。和采集共用一个请求闸门（两次请求至少隔 250 毫秒）。调用方先向
   * 全站预算（lib/perps/portfolioBudget.ts）拿一次，这里不管预算。
   */
  portfolio(address: string): Promise<PerpsPortfolio> {
    return fetchPerpsPortfolio(address, { fetcher: this.fetcher });
  }

  /** 每 5 分钟一步：大户仓位一轮。上一轮还在跑、退避期里、还没有品种时跳过。 */
  async positions(): Promise<boolean> {
    const db = this.db;
    if (this.positionsBusy || !isPerpsCollectOn(db)) return false;
    const round = this.nowSec();
    if (this.run().nextAllowedAt > round) return false;
    const ids = db
      .prepare(
        "SELECT instrument_id FROM perps_instruments ORDER BY instrument_id",
      )
      .all() as { instrument_id: number }[];
    if (ids.length === 0) return false;
    this.positionsBusy = true;
    const t0 = this.clockMs();
    let requests = 0;
    const counted: PerpsFetcher = (u) => {
      requests++;
      return this.fetcher(u);
    };
    const reads: {
      instrumentId: number;
      rows: Awaited<ReturnType<typeof fetchPerpsPositionsAll>>["rows"];
      total: number | null;
    }[] = [];
    // 这一轮没读全的品种（读失败，或者 429 以后没轮到）：记进 perps_position_reads（ok = 0），事件跳过它们。
    const missed: number[] = [];
    let events = 0;
    let failed = 0;
    let stop: unknown = null;
    try {
      // 24 小时统计：一个请求拿全部品种。失败不挡仓位扫描；429 照常进退避。
      try {
        const st = await fetchPerpsStatistics({ fetcher: counted });
        if (st.rows.length > 0) {
          writeInstrumentStats(db, st.rows, round);
          const r0 = this.run();
          r0.statsOkAt = round;
          writeRun(db, r0);
        }
      } catch (e) {
        if (e instanceof PerpsRateLimited) stop = e;
        else {
          const r0 = this.run();
          r0.lastError = msg(e);
          r0.lastErrorAt = round;
          writeRun(db, r0);
        }
      }
      for (const { instrument_id } of stop ? [] : ids) {
        try {
          const r = await fetchPerpsPositionsAll(instrument_id, {
            fetcher: counted,
          });
          reads.push({
            instrumentId: instrument_id,
            rows: r.rows,
            total: r.total,
          });
        } catch (e) {
          failed++;
          missed.push(instrument_id);
          if (e instanceof PerpsRateLimited) {
            stop = e;
            break;
          }
          stop = stop ?? e;
        }
      }
      const done = new Set([...reads.map((r) => r.instrumentId), ...missed]);
      for (const { instrument_id } of ids)
        if (!done.has(instrument_id)) missed.push(instrument_id);
      const rows = writePositionsRound(db, round, reads, missed);
      // 开平仓事件（T29）：只比两轮都读全的品种。出错不挡采集。
      try {
        const ev = detectPerpsEvents(db, round);
        events = ev.events;
      } catch (e) {
        console.error("[perps] events failed:", msg(e));
      }
      const run = this.run();
      run.positionsAt = round;
      run.positionsMs = this.clockMs() - t0;
      run.positionRows = rows;
      run.positionInstruments = reads.length;
      run.positionsFailed =
        failed +
        (stop instanceof PerpsRateLimited
          ? ids.length - reads.length - failed
          : 0);
      run.positionsRequests = requests;
      run.positionEvents = events;
      if (stop) this.fail(run, stop, this.nowSec());
      else {
        run.positionsOkAt = round;
        this.ok(run);
      }
      writeRun(db, run);
      return true;
    } finally {
      this.positionsBusy = false;
    }
  }
}

/** 一行日志。 */
export function perpsLogLine(r: PerpsRun): string {
  return (
    `[perps] ${r.instruments} instruments, positions ${r.positionRows} rows / ${r.positionInstruments} instruments` +
    (r.positionsMs != null ? ` in ${(r.positionsMs / 1000).toFixed(1)}s` : "") +
    ` (${r.positionsRequests} requests${r.positionsFailed ? `, ${r.positionsFailed} failed` : ""})` +
    (r.positionEvents ? `, ${r.positionEvents} position events` : "") +
    (r.backoffSec ? `, backing off ${r.backoffSec}s after 429` : "") +
    (r.lastError ? `, last error: ${r.lastError}` : "")
  );
}

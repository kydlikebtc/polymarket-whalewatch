import type { DB } from "../db";
import {
  defaultPerpsFetcher,
  fetchPerpsExchangeStats,
  fetchPerpsFundingHistory,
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
  writeFundingHistory,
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
import { runPerpsTradesRound, type PerpsTradesRun } from "./trades";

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
// Z2：品种信息改成每小时一次（先上架、后开盘的品种要在开盘前看到 opens_at），品种表里出现还没有品种信息的新品种时
// 最快 5 分钟读一次。每分钟那一步写完状态以后，补资金费率历史：还没补过的品种每次最多 3 个，各往回读 30 天
// （info/funding，100 条一页，30 天约 8 页）；大户仓位那一轮在跑时不补，补完一个品种马上记进状态。
// Z5：每 2 分钟一步成交与爆仓（lib/perps/trades.ts），过同一个闸门；碰到 429 进同一个退避。

export const PERPS_COLLECT_KEY = "perps_collect";
export const PERPS_RUN_KEY = "perps_run";
export const PERPS_TICK_SEC = 60;
export const PERPS_POSITIONS_SEC = 300;
export const PERPS_BACKOFF_MIN_SEC = 60;
export const PERPS_BACKOFF_MAX_SEC = 1800;
/** 状态卡：tickers 多久没成功算过期。 */
export const PERPS_STALE_AFTER_SEC = 10 * 60;
/** 品种信息多久读一次（Z2：从每天一次改成每小时一次）。 */
export const PERPS_INFO_EVERY_SEC = 3600;
/** 品种表里有还没读到品种信息的新品种时，最快多久再读一次。 */
export const PERPS_INFO_NEW_GAP_SEC = 300;
/** 资金费率历史往回补几天（Z2）。 */
export const PERPS_FUNDING_BACKFILL_DAYS = 30;
/** 每一步最多补几个品种（Z2）。 */
export const PERPS_FUNDING_BACKFILL_PER_ROUND = 3;
/** 补一个品种失败（不是 429）以后，过多久再试。 */
export const PERPS_FUNDING_RETRY_SEC = 3600;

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
  /** 品种信息最近一次读成功的时刻（Z2：每小时一次）。 */
  infoAt: number | null;
  /** 品种信息最近一次去读的时刻（成功失败都算）。 */
  infoTriedAt: number | null;
  /** 已经补过资金费率历史的品种（Z2）。 */
  fundingBackfilled: number[];
  /** 补资金费率历史失败的品种 → 最早什么时候再试（秒）。 */
  fundingRetryAt: Record<string, number>;
  /** 最近一次补到的结算记录行数和时刻。 */
  fundingBackfillRows: number;
  fundingBackfillAt: number | null;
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
  infoAt: null,
  infoTriedAt: null,
  fundingBackfilled: [],
  fundingRetryAt: {},
  fundingBackfillRows: 0,
  fundingBackfillAt: null,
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
    const parsed = JSON.parse(row.value) as Partial<PerpsRun>;
    // 数组和对象每次给新的一份：调用方会原地改它们，不能改到 EMPTY_PERPS_RUN 上。
    return {
      ...EMPTY_PERPS_RUN,
      ...parsed,
      fundingBackfilled: Array.isArray(parsed.fundingBackfilled)
        ? parsed.fundingBackfilled.filter((x) => Number.isInteger(x))
        : [],
      fundingRetryAt:
        parsed.fundingRetryAt &&
        typeof parsed.fundingRetryAt === "object" &&
        !Array.isArray(parsed.fundingRetryAt)
          ? { ...parsed.fundingRetryAt }
          : {},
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

/** 品种表里有没有还没读到品种信息的品种（tickers 刚带来的新品种）。 */
function hasInstrumentWithoutInfo(db: DB): boolean {
  return (
    db
      .prepare(
        "SELECT 1 FROM perps_instruments WHERE info_at IS NULL AND COALESCE(settled, 0) = 0 LIMIT 1",
      )
      .get() != null
  );
}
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
  private tradesBusy = false;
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
    return (
      readPerpsRun(this.db) ?? {
        ...EMPTY_PERPS_RUN,
        fundingBackfilled: [],
        fundingRetryAt: {},
      }
    );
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
    // 品种信息：每小时一次（Z2）；品种表里有还没读到品种信息的新品种时，最快 5 分钟读一次。
    // 周盈亏榜的人数：每天一次（今天 UTC），读到就不再读。
    const today = utcDay(now);
    const infoDue =
      run.infoAt == null || now - run.infoAt >= PERPS_INFO_EVERY_SEC;
    const infoNew =
      !infoDue &&
      now - (run.infoTriedAt ?? 0) >= PERPS_INFO_NEW_GAP_SEC &&
      hasInstrumentWithoutInfo(db);
    if ((infoDue || infoNew) && run.nextAllowedAt <= now) {
      run.infoTriedAt = now;
      try {
        const info = await fetchPerpsInstruments({ fetcher: this.fetcher });
        if (info.rows.length > 0) {
          writeInstrumentInfo(db, info.rows, now);
          run.infoDay = today;
          run.infoAt = now;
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
    await this.backfillFunding(now);
    return true;
  }

  /**
   * 补资金费率历史（Z2）：还没补过、已经开盘、没下架的品种，按 id 从小到大每次最多 3 个，各往回读 30 天写进
   * perps_funding_hour。大户仓位那一轮在跑、或者在退避期里时不补。每补完一个品种马上重读状态、记进去再写回（这一步
   * 跨好几次请求，不能拿着一份旧状态最后一起写，会盖掉大户仓位那一轮同时写的状态）。读到 0 条也算补过：上游没有
   * 更早的记录，以后的小时由本站自己记。429 进退避并停下；别的错误这个品种一小时后再试。返回补完了几个品种。
   */
  async backfillFunding(nowSec: number): Promise<number> {
    const db = this.db;
    if (this.positionsBusy) return 0;
    const run0 = this.run();
    if (run0.nextAllowedAt > nowSec) return 0;
    const done = new Set(run0.fundingBackfilled);
    const ids = (
      db
        .prepare(
          `SELECT instrument_id FROM perps_instruments
           WHERE COALESCE(settled, 0) = 0 AND (opens_at IS NULL OR opens_at <= ?)
           ORDER BY instrument_id`,
        )
        .all(nowSec) as { instrument_id: number }[]
    )
      .map((r) => r.instrument_id)
      .filter(
        (id) =>
          !done.has(id) && (run0.fundingRetryAt[String(id)] ?? 0) <= nowSec,
      )
      .slice(0, PERPS_FUNDING_BACKFILL_PER_ROUND);
    let n = 0;
    for (const id of ids) {
      try {
        const hist = await fetchPerpsFundingHistory(
          id,
          (nowSec - PERPS_FUNDING_BACKFILL_DAYS * 86_400) * 1000,
          { fetcher: this.fetcher },
        );
        const rows = writeFundingHistory(db, id, hist.rows);
        const run = this.run();
        if (!run.fundingBackfilled.includes(id)) run.fundingBackfilled.push(id);
        delete run.fundingRetryAt[String(id)];
        run.fundingBackfillRows = rows;
        run.fundingBackfillAt = nowSec;
        writeRun(db, run);
        n++;
      } catch (e) {
        const run = this.run();
        if (e instanceof PerpsRateLimited) {
          this.fail(run, e, nowSec);
          writeRun(db, run);
          break;
        }
        run.fundingRetryAt[String(id)] = nowSec + PERPS_FUNDING_RETRY_SEC;
        run.lastError = `funding ${id}: ${msg(e)}`;
        run.lastErrorAt = nowSec;
        writeRun(db, run);
      }
    }
    return n;
  }

  /**
   * 每 2 分钟一步（Z5）：成交与爆仓一轮（lib/perps/trades.ts）。开关跟着 perps_collect；退避期里、上一轮还在跑时
   * 跳过（返回 null）。和大户仓位那一轮可以同时跑：两边的请求都排在同一个闸门里。碰到 429 这一轮停下，整个采集进
   * 退避（和每分钟行情一样从 60 秒起加倍）；别的错误只记在这一轮的记录里。
   */
  async trades(): Promise<PerpsTradesRun | null> {
    const db = this.db;
    if (this.tradesBusy || !isPerpsCollectOn(db)) return null;
    const now = this.nowSec();
    if (this.run().nextAllowedAt > now) return null;
    this.tradesBusy = true;
    try {
      const r = await runPerpsTradesRound(db, {
        fetcher: this.fetcher,
        nowMs: this.clockMs,
      });
      if (r.rateLimited) {
        const run = this.run();
        this.fail(run, new PerpsRateLimited("trades", null), this.nowSec());
        writeRun(db, run);
      }
      return r;
    } finally {
      this.tradesBusy = false;
    }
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

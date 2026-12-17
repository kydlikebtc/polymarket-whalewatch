import {
  fetchPerpsExchangeStats,
  fetchPerpsPositionsAll,
  fetchPerpsTickers,
  PERPS_GAP_MS,
  PerpsRateLimited,
  type PerpsFetcher,
  type PerpsPosition,
  type PerpsStats,
  type PerpsTicker,
} from "./client";

// 一轮永续采集的纯逻辑（Y5，T6，2026-12-17）：tickers 一次 → 每个品种的大户仓位读到底 → exchange-stats
// 一次。不碰数据库，T7 的循环把结果写表；金丝雀探针 perps-loop 在运行机上把它真跑一遍，量请求数、
// 耗时、429 和限流相关的响应头，用来判关口 P1。
//
// 品种按顺序一个一个读（不并发），两次请求之间可以留间隔（gapMs）。碰到 429 这一轮就停：已经读到的
// 留着，rateLimited 记下是哪条路由。

export interface PerpsRoundOpts {
  fetcher?: PerpsFetcher;
  /** 只读这些品种（缺省全部）。 */
  instrumentIds?: readonly number[];
  /** 两次请求之间的间隔，毫秒（缺省 PERPS_GAP_MS）。 */
  gapMs?: number;
  /** 一个品种一页多少行。 */
  pageSize?: number;
  /** 这一轮最多花多少毫秒，到点就不再开始新的品种。 */
  budgetMs?: number;
  /** exchange-stats 的窗口，缺省是最近 24 小时。 */
  statsWindowMs?: number;
  nowMs?: () => number;
}

export interface PerpsInstrumentRead {
  instrumentId: number;
  symbol: string;
  rows: PerpsPosition[];
  total: number | null;
  pages: number;
  truncated: boolean;
  ms: number;
  error: string | null;
}

export interface PerpsRound {
  startedMs: number;
  tickers: PerpsTicker[];
  tickerRawRows: number;
  positions: PerpsInstrumentRead[];
  stats: PerpsStats | null;
  statsError: string | null;
  requests: number;
  positionRows: number;
  positionsMs: number;
  totalMs: number;
  rateLimited: { route: string; retryAfterSec: number | null } | null;
  /** 预算用完没读的品种数。 */
  skipped: number;
  error: string | null;
}

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

export async function runPerpsRound(
  opts: PerpsRoundOpts = {},
): Promise<PerpsRound> {
  const now = opts.nowMs ?? Date.now;
  const startedMs = now();
  let requests = 0;
  const base = opts.fetcher;
  const fetcher: PerpsFetcher | undefined = async (url) => {
    requests++;
    const gap = opts.gapMs ?? PERPS_GAP_MS;
    if (gap > 0 && requests > 1) await new Promise((r) => setTimeout(r, gap));
    return base
      ? base(url)
      : (await import("./client")).defaultPerpsFetcher(url);
  };
  const round: PerpsRound = {
    startedMs,
    tickers: [],
    tickerRawRows: 0,
    positions: [],
    stats: null,
    statsError: null,
    requests: 0,
    positionRows: 0,
    positionsMs: 0,
    totalMs: 0,
    rateLimited: null,
    skipped: 0,
    error: null,
  };
  const finish = () => {
    round.requests = requests;
    round.positionRows = round.positions.reduce((s, p) => s + p.rows.length, 0);
    round.totalMs = now() - startedMs;
    return round;
  };
  try {
    const t = await fetchPerpsTickers({ fetcher });
    round.tickers = t.rows;
    round.tickerRawRows = t.rawRows;
  } catch (e) {
    if (e instanceof PerpsRateLimited) {
      round.rateLimited = { route: e.route, retryAfterSec: e.retryAfterSec };
    }
    round.error = `tickers: ${msg(e)}`;
    return finish();
  }
  const wanted = opts.instrumentIds ? new Set(opts.instrumentIds) : null;
  const list = round.tickers.filter(
    (t) => !wanted || wanted.has(t.instrumentId),
  );
  const posStart = now();
  for (let i = 0; i < list.length; i++) {
    const t = list[i];
    if (opts.budgetMs != null && now() - startedMs > opts.budgetMs) {
      round.skipped = list.length - i;
      break;
    }
    const t0 = now();
    try {
      const r = await fetchPerpsPositionsAll(t.instrumentId, {
        fetcher,
        pageSize: opts.pageSize,
      });
      round.positions.push({
        instrumentId: t.instrumentId,
        symbol: t.symbol,
        ...r,
        ms: now() - t0,
        error: null,
      });
    } catch (e) {
      round.positions.push({
        instrumentId: t.instrumentId,
        symbol: t.symbol,
        rows: [],
        total: null,
        pages: 0,
        truncated: false,
        ms: now() - t0,
        error: msg(e),
      });
      if (e instanceof PerpsRateLimited) {
        round.rateLimited = { route: e.route, retryAfterSec: e.retryAfterSec };
        round.skipped = list.length - i - 1;
        break;
      }
    }
  }
  round.positionsMs = now() - posStart;
  if (!round.rateLimited) {
    const end = now();
    try {
      round.stats = await fetchPerpsExchangeStats(
        end - (opts.statsWindowMs ?? 86_400_000),
        end,
        { fetcher },
      );
    } catch (e) {
      if (e instanceof PerpsRateLimited) {
        round.rateLimited = { route: e.route, retryAfterSec: e.retryAfterSec };
      }
      round.statsError = msg(e);
    }
  }
  return finish();
}

/** 关口 P1 的四条。 */
export const PERPS_GATE_P1 = {
  positionsMs: 120_000,
  maxRows: 100_000,
} as const;

export interface PerpsGateP1 {
  pass: boolean;
  checks: {
    allInstruments: boolean;
    no429: boolean;
    inTime: boolean;
    rowsOk: boolean;
  };
  text: string;
}

export function judgeGateP1(r: PerpsRound): PerpsGateP1 {
  const failed = r.positions.filter((p) => p.error != null).length;
  const checks = {
    allInstruments:
      r.tickers.length > 0 &&
      r.skipped === 0 &&
      failed === 0 &&
      r.positions.length === r.tickers.length,
    no429: r.rateLimited == null,
    inTime: r.positionsMs <= PERPS_GATE_P1.positionsMs,
    rowsOk: r.positionRows <= PERPS_GATE_P1.maxRows,
  };
  const pass = Object.values(checks).every(Boolean);
  const text =
    `关口 P1 ${pass ? "通过" : "没过"}：品种 ${r.positions.length}/${r.tickers.length}` +
    (failed ? `（${failed} 个读失败）` : "") +
    (r.skipped ? `（${r.skipped} 个没读）` : "") +
    `；429 ${r.rateLimited ? `有（${r.rateLimited.route}）` : "没有"}` +
    `；仓位扫描 ${(r.positionsMs / 1000).toFixed(1)} 秒（上限 ${PERPS_GATE_P1.positionsMs / 1000}）` +
    `；仓位行 ${r.positionRows}（上限 ${PERPS_GATE_P1.maxRows}）；请求 ${r.requests} 次`;
  return { pass, checks, text };
}

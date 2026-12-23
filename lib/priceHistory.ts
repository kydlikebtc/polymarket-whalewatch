import { dataApiV2PageUrl, readV2Page } from "./dataApiV2";
import { fetchWithRetry } from "./fetchWithRetry";
import { mapLimit } from "./mapLimit";
import { parseFineRows, stitchFineRows, type FineRow } from "./priceHistoryV2";

// 历史价格:告警成绩的 10 分钟 / 1 小时 / 24 小时市价和可跟性的 1 / 5 / 15 分钟价
// (lib/alertOutcomes.ts)、纸面跟单的现价、形成价和 markout(lib/follow.ts)、持仓「当前价」
// (/api/current-price)、反事实退出的路径(lib/exitCounterfactual.ts)、持仓核对
// (lib/holdingsValidation.ts)、市场复盘的「全程」视图(lib/replayService.ts)。
//
// 2026-12-11 Polymarket 下线了 CLOB 的 GET /prices-history 和 POST /batch-prices-history:
// 一律回 410,正文指向 Data API 的 /v2/prices-history。本模块从那天起改走 v2,对外的
// 函数、参数和取点规矩不变,调用方一行没动。v2 的规矩(文档,2026-12-11 读):
//   - token_id 加上三选一:interval(1d / 1w / 1m / max / all)、start(+ end,start 含、
//     end 不含,显式窗口最长 15 天)、as_of;bucket_seconds 60–86400;
//   - 保留期下限:1 分钟网格至少 7 天(实测约 7 天 22 小时),5 分钟至少 60 天,30 分钟
//     至少 90 天,3 小时和 12 小时永久;要了存储填不出的粒度,回空页或稀疏页;
//   - interval=max 配 bucket_seconds 10800 或 43200 一次给全程;
//   - 行是 {timestamp, price, resolution_seconds},旧的在前;最后一行可能夹在两格之间
//     (resolution_seconds = 0 的真实成交点,不带 end 时就是最新一笔)。
// 限流 200 次 / 10 秒(CLOB 那边是 1000):后台补数的调用经 createPriceReaders 的一条节拍
// 排队(引擎里一份,见文件末尾)。

const DAY = 86_400;

// 取点窗口:目标时刻前后各这么多秒。CLOB 时代按约 10 分钟一根的蜡烛定的;markout 价格源
// 核对(lib/markoutCrosscheck.ts)也按这个窗口在 v2 上重取。
export const PRICE_AT_WINDOW_SEC = 1800;

/** v2 的网格和保留期下限,从细到粗(文档给的是「至少」)。 */
export const V2_PRICE_GRIDS: readonly { sec: number; keepSec: number }[] = [
  { sec: 60, keepSec: 7 * DAY },
  { sec: 300, keepSec: 60 * DAY },
  // 10 分钟一格由 5 分钟的存储拼出来(按 5 分钟的保留期算);拿不到点时序列会再用永久
  // 网格问一次(fetchPriceSeries)。
  { sec: 600, keepSec: 60 * DAY },
  { sec: 1800, keepSec: 90 * DAY },
  { sec: 10_800, keepSec: Number.POSITIVE_INFINITY },
];
/** 3 小时一格:永久保留,interval=max 一次给全程。 */
export const PERMANENT_GRID_SEC = 10_800;
/** 显式窗口(start + end)每次最多这么长。 */
export const V2_MAX_WINDOW_SEC = 15 * DAY;
/** 一页最多 10000 行;切段时每段最多用一半,离上限远一点。 */
const PAGE_LIMIT = 10_000;
const ROWS_PER_CHUNK = PAGE_LIMIT / 2;
const MAX_PAGES = 3;
/** 一条序列最多切这么多段;再多就改用永久网格一次拿全程。 */
export const MAX_SERIES_CHUNKS = 8;
const CHUNK_CONCURRENCY = 3;

/**
 * 要 wantSec 一格、窗口从 startTs 起:保留期还够得着的、不比要的更细的最细网格。纯函数。
 * 例:要 1 分钟,窗口起点 8 天前 → 5 分钟;要 10 分钟,起点 70 天前 → 30 分钟。
 */
export function pickGrid(
  wantSec: number,
  startTs: number,
  nowSec: number,
): number {
  const age = Math.max(0, nowSec - startTs);
  for (const g of V2_PRICE_GRIDS) {
    if (g.sec >= wantSec && age <= g.keepSec) return g.sec;
  }
  return Math.max(wantSec, PERMANENT_GRID_SEC);
}

/**
 * [startTs, endTs) 按 grid 切段:每段不超过 15 天、也不超过半页行数。endTs 不早于
 * nowSec 时最后一段不带 end(到现在)。窗口是空的(或整个在现在之后)给空数组;段数
 * 超过 MAX_SERIES_CHUNKS 时给 null(改用永久网格一次拿全程)。纯函数。
 */
export function planChunks(
  startTs: number,
  endTs: number,
  grid: number,
  nowSec: number,
): { start: number; end: number | null }[] | null {
  const stop = Math.min(endTs, nowSec);
  if (!(stop > startTs)) return [];
  const span = Math.min(V2_MAX_WINDOW_SEC, ROWS_PER_CHUNK * grid);
  const chunks: { start: number; end: number | null }[] = [];
  for (let s = startTs; s < stop; s += span) {
    const e = s + span;
    chunks.push({
      start: s,
      end: e >= stop ? (endTs >= nowSec ? null : endTs) : e,
    });
    if (chunks.length > MAX_SERIES_CHUNKS) return null;
  }
  return chunks;
}

type Fetcher = (url: string) => Promise<Response>;

const directFetcher: Fetcher = (url) =>
  fetchWithRetry(url, {
    attempts: 3,
    timeoutMs: 15_000,
    headers: { "User-Agent": "polymarket-whalewatch" },
    label: "priceHistory",
  });

interface ReadOpts {
  /** 测试替身用;默认 Date.now()。 */
  nowSec?: number;
  /** 测试替身或后台节拍用;默认直接请求(带重试,尊重 429 的 Retry-After)。 */
  fetcher?: Fetcher;
}

/** 一个窗口(或 interval=max)的全部行,跟 cursor 最多 MAX_PAGES 页;上游非 2xx 抛。 */
async function readRows(
  filters: Record<string, string | number | null>,
  fetcher: Fetcher,
  label: string,
): Promise<FineRow[]> {
  const rows: FineRow[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const res = await fetcher(
      dataApiV2PageUrl("/prices-history", filters, PAGE_LIMIT, cursor),
    );
    if (!res.ok) throw new Error(`${label} ${res.status}`);
    const { rows: raw, nextCursor } = readV2Page(await res.json());
    rows.push(...parseFineRows(raw));
    if (nextCursor == null) return rows;
    if (nextCursor === cursor) break; // 卡住的 cursor 会一直转
    cursor = nextCursor;
  }
  // 页数用完或 cursor 卡住:半截的曲线会被读成「这段时间没成交」,当没取到。
  throw new Error(`${label}: paging did not finish`);
}

/**
 * Market price of a token at (or nearest to) `targetTs`: the point nearest the
 * target within ±PRICE_AT_WINDOW_SEC, read from /v2/prices-history on the finest
 * grid v2 still keeps for that window (1 minute within 7 days). Returns null
 * when the window has no points (inactive/expired token) — settlement backfill
 * covers those separately via gamma. Throws when the upstream answers non-2xx;
 * every caller already catches and retries later.
 *
 * opts.atOrBefore=true 时只在 t <= targetTs 的点里取最近的(无 ≤targetTs 的点
 * 返回 null)。用途:回查共识「形成时刻」的价格 —— 形成后价格通常朝进场方向移动,
 * 取"之后的最近点"会系统性低估延迟成本(前视偏差)。
 *
 * 窗口的尾巴在现在之后(取现价)时不带 end:上游给到现在,末尾那行是最新一笔成交。
 */
export async function fetchPriceAt(
  tokenId: string,
  targetTs: number,
  opts: { atOrBefore?: boolean } & ReadOpts = {},
): Promise<number | null> {
  const nowSec = opts.nowSec ?? Math.floor(Date.now() / 1000);
  const fetcher = opts.fetcher ?? directFetcher;
  const start = targetTs - PRICE_AT_WINDOW_SEC;
  const end = targetTs + PRICE_AT_WINDOW_SEC;
  const grid = pickGrid(60, start, nowSec);
  const rows = await readRows(
    {
      token_id: tokenId,
      start,
      end: end >= nowSec ? null : end,
      bucket_seconds: grid,
    },
    fetcher,
    "fetchPriceAt",
  );
  let best: { t: number; p: number } | null = null;
  for (const pt of stitchFineRows([rows])) {
    if (Math.abs(pt.t - targetTs) > PRICE_AT_WINDOW_SEC) continue;
    // atOrBefore:targetTs 之后的点一律不参赛(防前视,见函数注释)。
    if (opts.atOrBefore && pt.t > targetTs) continue;
    if (!best || Math.abs(pt.t - targetTs) < Math.abs(best.t - targetTs)) {
      best = pt;
    }
  }
  return best ? best.p : null;
}

/**
 * 按给定网格读一个窗口,不挑粒度、不退回粗网格:金丝雀量 v2 各网格实际留多久用
 * (lib/upstreamCanaryProbes.ts 的一分钟探针)。窗口不超过 15 天;上游非 2xx 抛。
 */
export async function fetchGridWindow(
  tokenId: string,
  startTs: number,
  endTs: number,
  gridSec: number,
  opts: ReadOpts = {},
): Promise<{ t: number; p: number }[]> {
  const nowSec = opts.nowSec ?? Math.floor(Date.now() / 1000);
  const rows = await readRows(
    {
      token_id: tokenId,
      start: startTs,
      end: endTs >= nowSec ? null : endTs,
      bucket_seconds: gridSec,
    },
    opts.fetcher ?? directFetcher,
    "fetchGridWindow",
  );
  return stitchFineRows([rows]);
}

/** 一条序列在某个网格上的全部行:能切段就按段问,段太多改用 interval=max。 */
async function readSeriesRows(
  tokenId: string,
  startTs: number,
  endTs: number,
  grid: number,
  nowSec: number,
  fetcher: Fetcher,
): Promise<FineRow[]> {
  const chunks = planChunks(startTs, endTs, grid, nowSec);
  if (chunks == null) {
    const rows = await readRows(
      {
        token_id: tokenId,
        interval: "max",
        bucket_seconds: PERMANENT_GRID_SEC,
      },
      fetcher,
      "fetchPriceSeries",
    );
    return rows.filter((r) => r.t >= startTs && r.t <= endTs);
  }
  const parts = await mapLimit(chunks, CHUNK_CONCURRENCY, (c) =>
    readRows(
      { token_id: tokenId, start: c.start, end: c.end, bucket_seconds: grid },
      fetcher,
      "fetchPriceSeries",
    ),
  );
  return parts.flat();
}

/**
 * 区间内的价格序列,默认约 10 分钟一个点。用途:反事实退出分析的路径回填(价格不可变,
 * 每仓终生只取一次)、持仓核对、复盘的全程视图;fidelityMin = 1 给可跟性的一分钟标记。
 * 返回有效点(时间升序;排序与区间卫生仍由消费方负责),空数组 = 无点(过期/失活
 * token),调用方据此写墓碑。
 *
 * 要的粒度保留期够不着时往粗里挑(pickGrid);窗口长于 15 天就切段,段太多改用 3 小时
 * 网格一次拿全程。细网格一个点都没拿到时,再用 3 小时网格问一次:「这个粒度早没了」
 * 不能读成「这个 token 没成交」——反事实退出会把空路径写成永久墓碑。上游非 2xx 抛。
 */
export async function fetchPriceSeries(
  tokenId: string,
  startTs: number,
  endTs: number,
  fidelityMin = 10,
  opts: ReadOpts = {},
): Promise<{ t: number; p: number }[]> {
  const nowSec = opts.nowSec ?? Math.floor(Date.now() / 1000);
  const fetcher = opts.fetcher ?? directFetcher;
  // 空窗口、整个在现在之后的窗口:没有可问的,不花请求。
  if (!(Math.min(endTs, nowSec) > startTs)) return [];
  const grid = pickGrid(fidelityMin * 60, startTs, nowSec);
  let rows = await readSeriesRows(
    tokenId,
    startTs,
    endTs,
    grid,
    nowSec,
    fetcher,
  );
  if (rows.length === 0 && grid < PERMANENT_GRID_SEC) {
    rows = await readSeriesRows(
      tokenId,
      startTs,
      endTs,
      PERMANENT_GRID_SEC,
      nowSec,
      fetcher,
    );
  }
  return stitchFineRows([rows]);
}

/** 成交后的三个一分钟标记(可跟性报告,拆单聚合 P6):1、5、15 分钟。 */
export const MINUTE_MARKS_SEC: readonly number[] = [60, 300, 900];
/**
 * 相邻两点间隔的中位数不超过这么多秒,才算一分钟粒度。金丝雀的一分钟探针用同一条线
 * (lib/upstreamCanaryProbes.ts 的 MINUTE_MAX_STEP_SEC)。
 */
export const MINUTE_STEP_MAX_SEC = 90;
/** 标记时刻之前最近的点,最多往前找这么久;再早的点不用,宁可留空。 */
export const MINUTE_PICK_TOLERANCE_SEC = 120;
/** 一次请求盖住三个标记:成交前 2 分钟起,到最后一个标记后 1 分钟。 */
const MINUTE_SPAN_BEFORE_SEC = 120;
const MINUTE_SPAN_AFTER_SEC = 60;

/**
 * 从一分钟档的一段价格里取成交后各个标记时刻的价格。纯函数。
 *
 * 只用标记时刻及之前的点(跟单的人在那一刻看到的价,不前视),最多往前找
 * MINUTE_PICK_TOLERANCE_SEC 秒。这一段的点间隔中位数超过 MINUTE_STEP_MAX_SEC 时
 * (上游给的不是一分钟粒度)三个标记全部留空,不拿粗粒度的点冒充;价格不在 (0, 1]
 * 里的点不用(0 也不用,存下来分不出是真价格还是没取到)。取不到的标记是 null,不是 0。
 */
export function pickMinuteMarks(
  points: readonly { t: number; p: number }[],
  fillTs: number,
  marksSec: readonly number[] = MINUTE_MARKS_SEC,
): (number | null)[] {
  const valid = points.filter(
    (pt) =>
      Number.isFinite(pt.t) && Number.isFinite(pt.p) && pt.p > 0 && pt.p <= 1,
  );
  const step = seriesStep(
    valid,
    fillTs - MINUTE_SPAN_BEFORE_SEC,
    fillTs + Math.max(0, ...marksSec) + MINUTE_SPAN_AFTER_SEC,
  );
  if (step.medianStepSec == null || step.medianStepSec > MINUTE_STEP_MAX_SEC) {
    return marksSec.map(() => null);
  }
  return marksSec.map((d) => {
    const target = fillTs + d;
    let best: { t: number; p: number } | null = null;
    for (const pt of valid) {
      if (pt.t > target || pt.t < target - MINUTE_PICK_TOLERANCE_SEC) continue;
      if (!best || pt.t > best.t) best = pt;
    }
    return best ? best.p : null;
  });
}

/**
 * 成交后 1、5、15 分钟的价格,一次请求(1 分钟网格)取齐。上游出错照常抛出,
 * 由调用方决定什么时候再试(lib/alertOutcomes.ts)。成交满 7 天后 v2 不再保证 1 分钟
 * 网格,pickGrid 会挑粗的,pickMinuteMarks 随之全部留空(不拿粗点冒充)。
 */
export async function fetchMinuteMarks(
  tokenId: string,
  fillTs: number,
  opts: ReadOpts = {},
): Promise<(number | null)[]> {
  const points = await fetchPriceSeries(
    tokenId,
    fillTs - MINUTE_SPAN_BEFORE_SEC,
    fillTs + Math.max(0, ...MINUTE_MARKS_SEC) + MINUTE_SPAN_AFTER_SEC,
    1,
    opts,
  );
  return pickMinuteMarks(points, fillTs);
}

/** 一段价格点的粒度读数。 */
export interface SeriesStep {
  /** [startTs, endTs] 里的点数(上游会在 endTs 之后补一个现价点,不算)。 */
  points: number;
  /** 相邻两点间隔的中位数(秒);不到两个点是 null。 */
  medianStepSec: number | null;
}

/** 数 [startTs, endTs] 里有几个点、相邻两点隔多久(中位数)。纯函数,点的顺序不论。 */
export function seriesStep(
  points: readonly { t: number; p: number }[],
  startTs: number,
  endTs: number,
): SeriesStep {
  const ts = points
    .map((pt) => pt.t)
    .filter((t) => Number.isFinite(t) && t >= startTs && t <= endTs)
    .sort((a, b) => a - b);
  const steps: number[] = [];
  for (let i = 1; i < ts.length; i++) steps.push(ts[i] - ts[i - 1]);
  steps.sort((a, b) => a - b);
  const mid = steps.length >> 1;
  const medianStepSec =
    steps.length === 0
      ? null
      : steps.length % 2 === 1
        ? steps[mid]
        : (steps[mid - 1] + steps[mid]) / 2;
  return { points: ts.length, medianStepSec };
}

// ------------------------------------------------------------ 后台补数的节拍

/** 后台补数共用一条节拍:经它发起的请求,开始时刻彼此至少隔这么久(几路合计)。 */
export const BACKGROUND_GAP_MS = 120;

/**
 * 一条节拍上的读价函数(结果回填、反事实退出、持仓核对共用一份):每 gapMs 最多开一个
 * 请求,约 83 次 / 10 秒,给复盘图、跟单现价这些要即时答的调用和 markout 核对留出
 * /v2/prices-history 剩下的额度。要即时答的调用不经这里。
 */
export function createPriceReaders(
  gapMs: number = BACKGROUND_GAP_MS,
  clock: () => number = Date.now,
) {
  let nextAt = 0;
  const fetcher: Fetcher = async (url) => {
    const now = clock();
    const at = Math.max(now, nextAt);
    nextAt = at + gapMs;
    if (at > now) await new Promise((r) => setTimeout(r, at - now));
    return directFetcher(url);
  };
  return {
    fetchPriceAt: (
      tokenId: string,
      targetTs: number,
      opts: { atOrBefore?: boolean } = {},
    ) => fetchPriceAt(tokenId, targetTs, { ...opts, fetcher }),
    fetchPriceSeries: (
      tokenId: string,
      startTs: number,
      endTs: number,
      fidelityMin = 10,
    ) => fetchPriceSeries(tokenId, startTs, endTs, fidelityMin, { fetcher }),
    fetchMinuteMarks: (tokenId: string, fillTs: number) =>
      fetchMinuteMarks(tokenId, fillTs, { fetcher }),
  };
}

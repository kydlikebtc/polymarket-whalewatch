import type { DB } from "./db";
import type { EventMarket, GammaEvent } from "./eventView";
import { PRICE_SCALE } from "./marketSnapshot";
import { fetchHourlySeries } from "./priceHistoryV2";
import { createPromiseCache } from "./promiseCache";
import { HOUR_SEC, ROLLED_HOUR_KEY } from "./seriesRollup";

// 事件页顶部的结果概率走势(图表化 V9,2026-11-13)的读取层。近 7 天每个结果一条线(子市场第一个
// 结果的价格,一小时一个读数),负风险事件多一条全部结果的价格加总。
//
//   - 先读本地:进过行情快照(成交最大的 1,000 个)的子市场,卷好的小时线取收盘
//     (series_market_1h,n > 0),还没卷进小时线的那一两个小时取那一小时最后一次 5 分钟快照
//     (series_market_5m)。零上游。
//   - 本地没有的子市场按现价从高到低,最多 EVENT_TREND_UPSTREAM 个按需读一次上游
//     /v2/prices-history(一小时一行,一次请求;lib/priceHistoryV2 的 fetchHourlySeries),每个
//     token 进程内留 10 分钟。
//   - 线:没结束的子市场按现价从高到低(gamma 事件的顺序)画前 EVENT_TREND_LINES 个,其余只计数。
//   - 加总(负风险事件、至少两个没结束的子市场):每一小时把全部有读数的子市场加起来;有一个
//     有读数的子市场这一小时(往前 EVENT_TREND_CARRY_SEC 内)没读数,这一小时断开,不拿少了一个
//     结果的数去和 100% 比。没读数的子市场现价合计超过 EVENT_TREND_SUM_SLACK 就不画加总。
//
// 只是展示:不写表,不进告警、战绩、评分和信号。

export const EVENT_TREND_HOURS = 168;
/** 最多画几条线(前 4 条用系列色,其余灰)。 */
export const EVENT_TREND_LINES = 10;
export const EVENT_TREND_COLORED = 4;
/** 本地没有读数的子市场,最多按需读几个上游。 */
export const EVENT_TREND_UPSTREAM = 8;
/** 加总时,一个子市场的读数往后顶多沿用这么久(快照漏了一两个小时)。 */
export const EVENT_TREND_CARRY_SEC = 3 * HOUR_SEC;
/** 没读数的子市场现价合计不超过这个数,加总才画(差不多 1 个百分点)。 */
export const EVENT_TREND_SUM_SLACK = 0.01;

export interface TrendPoint {
  /** 这一小时的起点(unix 秒);值是这一小时的收盘。 */
  t: number;
  p: number;
}

export interface EventTrendLine {
  conditionId: string;
  label: string;
  /** gamma 的现价(第一个结果)和 24 小时变动;没有是 null。 */
  price: number | null;
  dayChange: number | null;
  /** local = 本站行情快照;upstream = 这次按需读的上游;none = 都没有。 */
  source: "local" | "upstream" | "none";
  points: TrendPoint[];
}

export interface EventTrend {
  slug: string;
  negRisk: boolean;
  closed: boolean;
  /** 第一个小时的起点、现在这一小时的终点。 */
  from: number;
  to: number;
  step: number;
  lines: EventTrendLine[];
  /** 没结束、没画出来的子市场数。 */
  folded: number;
  /** 价格加总;不适用(不是负风险事件、不到两个没结束的子市场)是 null。 */
  sum: EventTrendSum | null;
  /** 按需读的上游:问了几个、几个没答上来。 */
  upstream: { asked: number; failed: number };
  /** 口径:几个小时、最多几条线、最多读几个上游。 */
  rules: { hours: number; lines: number; upstream: number };
}

export interface EventTrendSum {
  /** 每一小时的加总(1 = 100%);断开的小时不在里面。 */
  points: TrendPoint[];
  /** 没结束的子市场数、其中有读数的。 */
  legs: number;
  covered: number;
  /** 没读数的子市场现在的价格合计。 */
  uncoveredPrice: number;
  /** 没读数的太多(现价合计超过 EVENT_TREND_SUM_SLACK),没画。 */
  dropped: boolean;
}

type Fetch = (token: string, startTs: number) => Promise<TrendPoint[]>;

const upstreamCache = createPromiseCache<TrendPoint[]>(600_000, 512);

const defaultFetch: Fetch = (token, startTs) =>
  upstreamCache(`${token}:${startTs}`, () => fetchHourlySeries(token, startTs));

function readInt(db: DB, key: string): number | null {
  const row = db.prepare("SELECT value FROM config WHERE key = ?").get(key) as
    | { value: string | null }
    | undefined;
  const n = row?.value == null ? NaN : Number(row.value);
  return Number.isFinite(n) ? n : null;
}

const unscale = (v: number): number =>
  Math.round((v / PRICE_SCALE) * 10_000) / 10_000;

/**
 * 一个子市场本地的小时收盘(升序):卷好的小时线 + 还没卷的那几个小时的最后一次 5 分钟快照。
 * 没进过行情快照是 null。
 */
export function readLocalHourly(
  db: DB,
  conditionId: string,
  from: number,
  to: number,
  rolledHour: number | null,
): TrendPoint[] | null {
  const m = db
    .prepare("SELECT id FROM series_market WHERE condition_id = ?")
    .get(conditionId) as { id: number } | undefined;
  if (!m) return null;
  const byHour = new Map<number, number>();
  const rolledTo = rolledHour == null ? from - HOUR_SEC : rolledHour;
  const hours = db
    .prepare(
      `SELECT ts, c FROM series_market_1h
        WHERE market_id = ? AND ts >= ? AND ts <= ? AND n > 0 AND c IS NOT NULL
        ORDER BY ts`,
    )
    .all(m.id, from, Math.min(rolledTo, to - HOUR_SEC)) as {
    ts: number;
    c: number;
  }[];
  for (const h of hours) byHour.set(h.ts, unscale(h.c));
  // 还没卷进小时线的:每个小时最后一次快照。
  const fives = db
    .prepare(
      `SELECT ts, price FROM series_market_5m
        WHERE market_id = ? AND ts >= ? AND ts < ? AND price IS NOT NULL
        ORDER BY ts`,
    )
    .all(m.id, Math.max(from, rolledTo + HOUR_SEC), to) as {
    ts: number;
    price: number;
  }[];
  for (const f of fives) {
    byHour.set(Math.floor(f.ts / HOUR_SEC) * HOUR_SEC, unscale(f.price));
  }
  return [...byHour.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([t, p]) => ({ t, p }));
}

/** 每一小时的加总;有读数的子市场里有一个这一小时(往前沿用 carry 内)没读数,这一小时不给。 */
export function sumByHour(
  series: readonly (readonly TrendPoint[])[],
  from: number,
  to: number,
  carry: number = EVENT_TREND_CARRY_SEC,
): TrendPoint[] {
  const out: TrendPoint[] = [];
  const idx = series.map(() => 0);
  for (let t = from; t < to; t += HOUR_SEC) {
    let total = 0;
    let ok = series.length > 0;
    series.forEach((pts, k) => {
      // 走到 t 为止最后一个读数。
      while (idx[k] < pts.length && pts[idx[k]].t <= t) idx[k]++;
      const last = idx[k] > 0 ? pts[idx[k] - 1] : null;
      if (last == null || t - last.t > carry) ok = false;
      else total += last.p;
    });
    if (ok) out.push({ t, p: Math.round(total * 10_000) / 10_000 });
  }
  return out;
}

export interface EventTrendDeps {
  nowSec?: number;
  fetchSeries?: Fetch;
}

export async function buildEventTrend(
  db: DB,
  event: GammaEvent,
  deps: EventTrendDeps = {},
): Promise<EventTrend> {
  const nowSec = deps.nowSec ?? Math.floor(Date.now() / 1000);
  const fetchSeries = deps.fetchSeries ?? defaultFetch;
  const hour = Math.floor(nowSec / HOUR_SEC) * HOUR_SEC;
  const to = hour + HOUR_SEC;
  const from = to - EVENT_TREND_HOURS * HOUR_SEC;
  const rolled = readInt(db, ROLLED_HOUR_KEY);
  const open = event.markets.filter((m) => !m.closed);

  const local = new Map<string, TrendPoint[]>();
  for (const m of open) {
    const pts = readLocalHourly(db, m.conditionId, from, to, rolled);
    if (pts && pts.length > 0) local.set(m.conditionId, pts);
  }
  // 本地没有的:按现价从高到低(open 已经是这个顺序),最多 EVENT_TREND_UPSTREAM 个。
  const ask = open
    .filter((m) => !local.has(m.conditionId) && m.token0 != null)
    .slice(0, EVENT_TREND_UPSTREAM);
  const upstream = new Map<string, TrendPoint[]>();
  let failed = 0;
  await Promise.all(
    ask.map(async (m) => {
      try {
        const pts = await fetchSeries(m.token0 as string, from);
        const inWindow = pts.filter((p) => p.t >= from && p.t < to);
        if (inWindow.length > 0) upstream.set(m.conditionId, inWindow);
      } catch (e) {
        failed++;
        console.warn(
          `[eventTrend] prices-history failed: ${e instanceof Error ? e.message : String(e)}`,
        );
      }
    }),
  );

  const pointsOf = (m: EventMarket) =>
    local.get(m.conditionId) ?? upstream.get(m.conditionId) ?? null;
  const lines: EventTrendLine[] = open.slice(0, EVENT_TREND_LINES).map((m) => {
    const pts = pointsOf(m);
    return {
      conditionId: m.conditionId,
      label: m.label,
      price: m.prices[0] ?? null,
      dayChange: m.dayChange,
      source: local.has(m.conditionId)
        ? "local"
        : upstream.has(m.conditionId)
          ? "upstream"
          : "none",
      points: pts ?? [],
    };
  });

  let sum: EventTrendSum | null = null;
  if (event.negRisk && open.length >= 2) {
    const covered: TrendPoint[][] = [];
    let uncoveredPrice = 0;
    for (const m of open) {
      const pts = pointsOf(m);
      if (pts) covered.push(pts);
      else uncoveredPrice += m.prices[0] ?? 0;
    }
    uncoveredPrice = Math.round(uncoveredPrice * 10_000) / 10_000;
    const dropped = uncoveredPrice > EVENT_TREND_SUM_SLACK;
    sum = {
      points: dropped ? [] : sumByHour(covered, from, to),
      legs: open.length,
      covered: covered.length,
      uncoveredPrice,
      dropped,
    };
  }

  return {
    slug: event.slug,
    negRisk: event.negRisk,
    closed: event.closed,
    from,
    to,
    step: HOUR_SEC,
    lines,
    folded: Math.max(0, open.length - lines.length),
    sum,
    upstream: { asked: ask.length, failed },
    rules: {
      hours: EVENT_TREND_HOURS,
      lines: EVENT_TREND_LINES,
      upstream: EVENT_TREND_UPSTREAM,
    },
  };
}

const CLOB_API = "https://clob.polymarket.com";

// Half-window searched around the target timestamp. fidelity=10 gives ~10min
// candles, so ±30min reliably brackets a point on any active market. Exported
// for the markout source cross-check (lib/markoutCrosscheck.ts), which re-reads
// the same window from /v2/prices-history.
export const PRICE_AT_WINDOW_SEC = 1800;

/**
 * Market price of a token at (or nearest to) `targetTs`, from the CLOB
 * prices-history endpoint ({history:[{t,p}]} — verified live). Returns null
 * when the market has no points in the window (inactive/expired token) —
 * settlement backfill covers those separately via gamma.
 *
 * opts.atOrBefore=true 时只在 t <= targetTs 的点里取最近的(无 ≤targetTs 的点
 * 返回 null)。用途:回查共识「形成时刻」的价格 —— 形成后价格通常朝进场方向移动,
 * 取"之后的最近点"会系统性低估延迟成本(前视偏差)。默认行为完全不变,现有
 * 调用(alertOutcomes 的 1h/24h 回看、follow 现价)零影响。
 */
export async function fetchPriceAt(
  tokenId: string,
  targetTs: number,
  opts?: { atOrBefore?: boolean },
): Promise<number | null> {
  const url =
    `${CLOB_API}/prices-history?market=${tokenId}` +
    `&startTs=${targetTs - PRICE_AT_WINDOW_SEC}&endTs=${targetTs + PRICE_AT_WINDOW_SEC}&fidelity=10`;
  const res = await fetch(url, {
    signal: AbortSignal.timeout(10_000),
    headers: { "User-Agent": "polymarket-monitor" },
  });
  if (!res.ok) throw new Error(`fetchPriceAt ${res.status}`);
  const raw = (await res.json()) as {
    history?: { t: number; p: number }[];
  };
  const points = Array.isArray(raw.history) ? raw.history : [];
  let best: { t: number; p: number } | null = null;
  for (const pt of points) {
    if (
      typeof pt.t !== "number" ||
      typeof pt.p !== "number" ||
      !Number.isFinite(pt.p)
    ) {
      continue;
    }
    // atOrBefore:targetTs 之后的点一律不参赛(防前视,见函数注释)。
    if (opts?.atOrBefore && pt.t > targetTs) continue;
    if (!best || Math.abs(pt.t - targetTs) < Math.abs(best.t - targetTs)) {
      best = pt;
    }
  }
  return best ? best.p : null;
}

/**
 * 区间内的完整价格序列(默认 ~10min 蜡烛)。用途:反事实退出分析的路径回填 ——
 * 价格不可变,每仓终生只取一次(lib/exitCounterfactual.ts)。返回未过滤的
 * 有效点(t/p 皆有限数),排序与区间卫生由消费方(simulatePosition)负责,
 * 这里只做传输层校验。空数组 = 无点(过期/失活 token),调用方据此写墓碑。
 * fidelityMin 是蜡烛的分钟数(上游的 fidelity 参数),现有调用都用默认的 10;
 * 上游金丝雀拿 1 去探一分钟粒度能回看多久(可跟性报告,拆单聚合 S8)。
 */
export async function fetchPriceSeries(
  tokenId: string,
  startTs: number,
  endTs: number,
  fidelityMin = 10,
): Promise<{ t: number; p: number }[]> {
  const url =
    `${CLOB_API}/prices-history?market=${tokenId}` +
    `&startTs=${startTs}&endTs=${endTs}&fidelity=${fidelityMin}`;
  const res = await fetch(url, {
    signal: AbortSignal.timeout(15_000),
    headers: { "User-Agent": "polymarket-monitor" },
  });
  if (!res.ok) throw new Error(`fetchPriceSeries ${res.status}`);
  const raw = (await res.json()) as { history?: { t: number; p: number }[] };
  const points = Array.isArray(raw.history) ? raw.history : [];
  return points.filter(
    (pt) =>
      typeof pt.t === "number" &&
      typeof pt.p === "number" &&
      Number.isFinite(pt.t) &&
      Number.isFinite(pt.p),
  );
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
 * 成交后 1、5、15 分钟的价格,一次请求(fidelity=1)取齐。上游出错照常抛出,
 * 由调用方决定什么时候再试(lib/alertOutcomes.ts)。
 */
export async function fetchMinuteMarks(
  tokenId: string,
  fillTs: number,
): Promise<(number | null)[]> {
  const points = await fetchPriceSeries(
    tokenId,
    fillTs - MINUTE_SPAN_BEFORE_SEC,
    fillTs + Math.max(0, ...MINUTE_MARKS_SEC) + MINUTE_SPAN_AFTER_SEC,
    1,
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

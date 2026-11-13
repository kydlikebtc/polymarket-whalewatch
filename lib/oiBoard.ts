import type { DB } from "./db";
import { PRICE_SCALE, sweepSlot, SWEEP_STEP_SEC } from "./marketSnapshot";
import { BOARD_OI_FRESH_SEC } from "./marketsBoard";
import { readOiCatStack, type OiCatStack } from "./oiCatStack";
import {
  OI_PAGE_HOURLY_DAYS,
  OI_PAGE_PATH_HOURS,
  OI_PAGE_RECENT_HOURS,
  OI_PAGE_REF_TOLERANCE_SEC,
  OI_PAGE_VOLUME_TOLERANCE_SEC,
  OI_PAGE_WINDOW_HOURS,
} from "./oiRules";
import { GLOBAL_STEP_SEC } from "./seriesGlobal";
import { DAY_SEC, dayOf, HOUR_SEC, hourOf } from "./seriesRollup";
import { GLOBAL_STALE_AFTER_SEC, OI_STALE_AFTER_SEC } from "./seriesStatus";

// 未平仓量页(/oi,Coinglass 方向第三期 ⑦ G10–G12,2026-11-11)的读取层。零上游,两块:
//
// 全站(G11,ETF 资金流的对应物):series_global 每 10 分钟一行的全站未平仓量和 PUSD 总量
// (lib/seriesGlobal.ts)。两个读数各自可能缺,各算各的:
//   - 现在:各自最近一个有读数的格;离现在超过 GLOBAL_STALE_AFTER_SEC 算停了。
//   - 增减:和 1、4、24、168 小时前比,取那一刻前后 OI_PAGE_REF_TOLERANCE_SEC 以内最近的
//     一格;那一段本站没读数就不比(null),不拿更远的格冒充。
//   - 走势:最近 24 小时 10 分钟一格;最近 30 天每个整点小时的最后一个读数;全部历史每个
//     UTC 日的最后一个读数。三份都对齐到格子,没读数的格是 null(画成断开),本站开始
//     记录之前的格不给。按天的净变化柱由页面按访客自己的时区从小时那一份折(「全部」那一档
//     按 UTC 日)。
//
// 市场(G10、G12):逐小时未平仓量那条循环(lib/seriesOi.ts)读的成交前 500 名里,读数还
// 新鲜(BOARD_OI_FRESH_SEC 以内,和总表一样)的二元市场,一行一个:
//   - 增减:最新读数减去 N 小时前那根小时线上的读数(series_market_1h.oi,读数所在的小时
//     往回数 N 个);那一根没读数是 null。
//   - 这一段的成交:行情快照里累计成交(gamma 的 volumeNum,所有成交,不止大单)两头相减,
//     一头在最新读数那一刻、一头在 N 小时前,各取 OI_PAGE_VOLUME_TOLERANCE_SEC 以内最近的
//     一轮;缺一头,或者后一头比前一头小(上游改过数),是 null。
//   页面拿这两个数照 /pulse 那四种读法(lib/oiRules.ts 的 oiReading)判新钱还是换手。
//   - 这一段第一个结果的价格变化(图表化 V12,四象限的横轴):同样两头各取最近一轮有价格的
//     行情快照相减;缺一头是 null。
//   - 近 24 小时的小走势(图表化 V4,表里那一列):读数所在小时往回 OI_PAGE_PATH_HOURS 个整点
//     各一格,是那根小时线上的读数,最后一格是最新读数;没读到的整点是 null(画成断开),本站
//     开始读这个市场以前的整点不给。只画形状,所以写成相对最新读数的万分比(整数)。
//   负风险市场(market_latest.neg_risk = 1)的读数跟着价格动,不列,只数个数和读数合计;
//   短周期盘不在逐小时那条循环里。
//
// 品类、「只看自选」由页面在浏览器里筛(自选的市场 id 不上传)。只是展示和研究读数:不写
// alerts,不进战绩、评分、信号总线和推送。

export type OiCol = "oi" | "pusd";

/** 对齐到格子的一段读数:第 i 格是 t0 + i × step;没读数是 null。 */
export interface OiSeries {
  t0: number;
  step: number;
  oi: (number | null)[];
  pusd: (number | null)[];
}

export interface OiLevel {
  value: number;
  /** 读数所在的 10 分钟格(unix 秒)。 */
  at: number;
  /** 离现在超过 GLOBAL_STALE_AFTER_SEC。 */
  stale: boolean;
}

export interface OiChange {
  /** 拿来比的那一格和它的读数。 */
  refAt: number;
  ref: number;
  delta: number;
  /** delta ÷ ref,四位小数。 */
  pct: number;
}

export interface OiWindowChange {
  hours: number;
  oi: OiChange | null;
  pusd: OiChange | null;
}

export interface OiGlobal {
  /** 本站第一格(两个读数哪个先有算哪个);一格都没有是 null。 */
  since: number | null;
  oi: OiLevel | null;
  pusd: OiLevel | null;
  /** 和 OI_PAGE_WINDOW_HOURS 同序。 */
  changes: OiWindowChange[];
  /** 最近 24 小时,10 分钟一格。 */
  recent: OiSeries;
  /** 最近 30 天,每个整点小时的最后一个读数。 */
  hourly: OiSeries;
  /** 全部,每个 UTC 日的最后一个读数。 */
  daily: OiSeries;
}

export interface OiMarketRow {
  conditionId: string;
  slug: string | null;
  title: string | null;
  eventSlug: string | null;
  eventTitle: string | null;
  category: string | null;
  subcategory: string | null;
  outcome0: string | null;
  /** 第一个结果的价格(行情快照最新一轮),0–1。 */
  price: number | null;
  /** 成交排名(行情快照最新一轮)。 */
  rank: number;
  /** 最新读数(整美元)和读到它的时刻。 */
  oi: number;
  oiAt: number;
  /**
   * 和 OI_PAGE_WINDOW_HOURS 同序,每个时间窗一项:[N 小时前那根小时线上的读数,
   * 这一段的成交]。没有是 null。
   */
  win: [number | null, number | null][];
  /**
   * 和 win 同序:这一段第一个结果的价格变化(0–1,四位小数)。两头是行情快照里的价格,一头在
   * 最新读数那一刻、一头在 N 小时前,各取 OI_PAGE_VOLUME_TOLERANCE_SEC 以内最近的一轮;缺一头是
   * null。
   */
  dp: (number | null)[];
  /**
   * 近 24 小时的小走势:相对最新读数的万分比,path[0] 落在第 pathFrom 格(一共
   * OI_PAGE_PATH_HOURS + 1 格,最后一格是最新读数,是 0);不到两个点是 null。
   */
  pathFrom: number;
  path: (number | null)[] | null;
}

export interface OiBoard {
  nowSec: number;
  global: OiGlobal;
  /** 逐小时那条循环最近一次读到市场的时刻;一次都没读到是 null。 */
  marketsAt: number | null;
  /** marketsAt 离现在超过 OI_STALE_AFTER_SEC。 */
  marketsStale: boolean;
  /** 读数新鲜的二元市场,按成交排名。 */
  markets: OiMarketRow[];
  /** 读数新鲜、但没列的负风险市场:几个、读数加起来多少。 */
  negRisk: { markets: number; oi: number };
  /** 全站未平仓量按品类(图表化 V17,lib/oiCatStack.ts)。 */
  cats: OiCatStack;
}

const round4 = (v: number): number => Math.round(v * 1e4) / 1e4;

// 列名只从这两个里挑,拼进 SQL 是安全的。
const COLS: readonly OiCol[] = ["oi", "pusd"];

function globalStatements(db: DB, col: OiCol) {
  return {
    first: db.prepare(
      `SELECT MIN(ts) AS ts FROM series_global WHERE ${col} IS NOT NULL`,
    ),
    latest: db.prepare(
      `SELECT ts, ${col} AS v FROM series_global
        WHERE ${col} IS NOT NULL ORDER BY ts DESC LIMIT 1`,
    ),
    near: db.prepare(
      `SELECT ts, ${col} AS v FROM series_global
        WHERE ${col} IS NOT NULL AND ts >= ? AND ts <= ?
        ORDER BY ABS(ts - ?), ts LIMIT 1`,
    ),
    // 每一格最后一个读数:SQLite 里只有一个 max() 时,别的列取自 max 的那一行。格宽
    // 写进语句里:绑定的 JS 数字是 REAL,ts / 600.0 就不是整除了。
    closes: (step: number) => {
      if (!Number.isInteger(step) || step <= 0) throw new Error("bad step");
      return db.prepare(
        `SELECT (ts / ${step}) * ${step} AS b, MAX(ts) AS ts, ${col} AS v
           FROM series_global
          WHERE ${col} IS NOT NULL AND ts >= ? AND ts < ?
          GROUP BY b`,
      );
    },
  };
}

type GlobalStatements = ReturnType<typeof globalStatements>;

function seriesOf(
  st: Record<OiCol, GlobalStatements>,
  step: number,
  from: number,
  to: number,
): OiSeries {
  const n = to >= from ? Math.floor((to - from) / step) + 1 : 0;
  const out: OiSeries = { t0: from, step, oi: [], pusd: [] };
  for (const col of COLS) {
    const vals: (number | null)[] = new Array(n).fill(null);
    if (n > 0) {
      const rows = st[col].closes(step).all(from, to + step) as {
        b: number;
        v: number;
      }[];
      for (const r of rows) {
        const i = (r.b - from) / step;
        if (Number.isInteger(i) && i >= 0 && i < n) vals[i] = r.v;
      }
    }
    out[col] = vals;
  }
  return out;
}

export function readOiGlobal(db: DB, nowSec: number): OiGlobal {
  const st = {
    oi: globalStatements(db, "oi"),
    pusd: globalStatements(db, "pusd"),
  };
  const firsts = COLS.map(
    (c) => (st[c].first.get() as { ts: number | null }).ts,
  ).filter((v): v is number => v != null);
  const since = firsts.length > 0 ? Math.min(...firsts) : null;

  const latest = {} as Record<OiCol, { ts: number; v: number } | null>;
  for (const c of COLS) {
    latest[c] =
      (st[c].latest.get() as { ts: number; v: number } | undefined) ?? null;
  }
  const level = (c: OiCol): OiLevel | null => {
    const l = latest[c];
    if (!l) return null;
    return {
      value: l.v,
      at: l.ts,
      stale: nowSec - l.ts > GLOBAL_STALE_AFTER_SEC,
    };
  };
  const changeOf = (c: OiCol, hours: number): OiChange | null => {
    const l = latest[c];
    if (!l) return null;
    const target = l.ts - hours * HOUR_SEC;
    const ref = st[c].near.get(
      target - OI_PAGE_REF_TOLERANCE_SEC,
      target + OI_PAGE_REF_TOLERANCE_SEC,
      target,
    ) as { ts: number; v: number } | undefined;
    if (!ref || !(ref.v > 0)) return null;
    const delta = l.v - ref.v;
    return { refAt: ref.ts, ref: ref.v, delta, pct: round4(delta / ref.v) };
  };

  const slotNow = Math.floor(nowSec / GLOBAL_STEP_SEC) * GLOBAL_STEP_SEC;
  const hourNow = hourOf(nowSec);
  const dayNow = dayOf(nowSec);
  const recentSlots = (OI_PAGE_RECENT_HOURS * HOUR_SEC) / GLOBAL_STEP_SEC;
  const hourlySlots = OI_PAGE_HOURLY_DAYS * 24;
  // 本站开始记录之前的格不给:起点取窗口起点和第一格里晚的那个。
  const start = (windowFrom: number, step: number, to: number): number =>
    since == null
      ? to + step
      : Math.max(windowFrom, Math.floor(since / step) * step);

  return {
    since,
    oi: level("oi"),
    pusd: level("pusd"),
    changes: OI_PAGE_WINDOW_HOURS.map((hours) => ({
      hours,
      oi: changeOf("oi", hours),
      pusd: changeOf("pusd", hours),
    })),
    recent: seriesOf(
      st,
      GLOBAL_STEP_SEC,
      start(
        slotNow - (recentSlots - 1) * GLOBAL_STEP_SEC,
        GLOBAL_STEP_SEC,
        slotNow,
      ),
      slotNow,
    ),
    hourly: seriesOf(
      st,
      HOUR_SEC,
      start(hourNow - (hourlySlots - 1) * HOUR_SEC, HOUR_SEC, hourNow),
      hourNow,
    ),
    daily: seriesOf(
      st,
      DAY_SEC,
      start(Number.NEGATIVE_INFINITY, DAY_SEC, dayNow),
      dayNow,
    ),
  };
}

interface MarketDbRow {
  condition_id: string;
  market_id: number;
  rank: number;
  slug: string | null;
  title: string | null;
  event_slug: string | null;
  event_title: string | null;
  category: string | null;
  subcategory: string | null;
  outcome0: string | null;
  price: number | null;
  oi: number;
  oi_at: number;
  neg_risk: number;
}

/** 一轮行情快照落在 5 分钟格上:从最近的格往两边找,先早后晚。 */
const VOLUME_OFFSETS = (() => {
  const out = [0];
  for (
    let d = SWEEP_STEP_SEC;
    d <= OI_PAGE_VOLUME_TOLERANCE_SEC;
    d += SWEEP_STEP_SEC
  ) {
    out.push(-d, d);
  }
  return out;
})();

/**
 * 一个市场近 24 小时的小走势:bars 是读数所在小时(hour)以前 OI_PAGE_PATH_HOURS 个整点的小时线,
 * latest 是最新读数(落在最后一格)。相对 latest 的万分比;不到两个点、latest 不是正数是 null。
 */
export function oiPath(
  bars: readonly { ts: number; oi: number }[],
  hour: number,
  latest: number,
): { from: number; points: (number | null)[] } | null {
  if (!(latest > 0)) return null;
  const first = hour - OI_PAGE_PATH_HOURS * HOUR_SEC;
  const vals: (number | null)[] = new Array(OI_PAGE_PATH_HOURS + 1).fill(null);
  for (const b of bars) {
    const i = (b.ts - first) / HOUR_SEC;
    if (Number.isInteger(i) && i >= 0 && i < OI_PAGE_PATH_HOURS) vals[i] = b.oi;
  }
  vals[OI_PAGE_PATH_HOURS] = latest;
  const from = vals.findIndex((v) => v != null);
  if (from >= OI_PAGE_PATH_HOURS) return null;
  return {
    from,
    points: vals
      .slice(from)
      .map((v) => (v == null ? null : Math.round((v / latest - 1) * 10_000))),
  };
}

export function readOiMarkets(
  db: DB,
  nowSec: number,
): Pick<OiBoard, "marketsAt" | "marketsStale" | "markets" | "negRisk"> {
  const newest = db
    .prepare(
      "SELECT MAX(oi_at) AS at FROM market_latest WHERE short_window = 0 AND oi IS NOT NULL",
    )
    .get() as { at: number | null };
  const marketsAt = newest.at ?? null;
  const rows = db
    .prepare(
      `SELECT condition_id, market_id, rank, slug, title, event_slug, event_title,
              category, subcategory, outcome0, price, oi, oi_at, neg_risk
         FROM market_latest
        WHERE short_window = 0 AND market_id IS NOT NULL
          AND oi IS NOT NULL AND oi_at >= ?
        ORDER BY rank, condition_id`,
    )
    .all(nowSec - BOARD_OI_FRESH_SEC) as MarketDbRow[];

  const bar = db.prepare(
    "SELECT oi FROM series_market_1h WHERE market_id = ? AND ts = ?",
  );
  const pathBars = db.prepare(
    `SELECT ts, oi FROM series_market_1h
      WHERE market_id = ? AND ts >= ? AND ts < ? AND oi IS NOT NULL`,
  );
  const snap5m = db.prepare(
    "SELECT vol, price FROM series_market_5m WHERE ts = ? AND market_id = ?",
  );
  /** 离 at 最近、这一样有数的一轮快照(先早后晚,10 分钟以内)。 */
  const near = (
    marketId: number,
    at: number,
    key: "vol" | "price",
  ): number | null => {
    const slot = sweepSlot(at);
    for (const d of VOLUME_OFFSETS) {
      const r = snap5m.get(slot + d, marketId) as
        | { vol: number | null; price: number | null }
        | undefined;
      const v = r?.[key];
      if (v != null) return v;
    }
    return null;
  };

  const markets: OiMarketRow[] = [];
  const negRisk = { markets: 0, oi: 0 };
  for (const r of rows) {
    if (r.neg_risk === 1) {
      negRisk.markets++;
      negRisk.oi += r.oi;
      continue;
    }
    const hour = hourOf(r.oi_at);
    const volNow = near(r.market_id, r.oi_at, "vol");
    const priceNow = near(r.market_id, r.oi_at, "price");
    const win = OI_PAGE_WINDOW_HOURS.map(
      (h): [number | null, number | null] => {
        const ref = bar.get(r.market_id, hour - h * HOUR_SEC) as
          | { oi: number | null }
          | undefined;
        const volRef =
          volNow == null
            ? null
            : near(r.market_id, r.oi_at - h * HOUR_SEC, "vol");
        const vol =
          volNow != null && volRef != null && volNow >= volRef
            ? Math.round(volNow - volRef)
            : null;
        return [ref?.oi ?? null, vol];
      },
    );
    const dp = OI_PAGE_WINDOW_HOURS.map((h): number | null => {
      if (priceNow == null) return null;
      const before = near(r.market_id, r.oi_at - h * HOUR_SEC, "price");
      return before == null ? null : round4((priceNow - before) / PRICE_SCALE);
    });
    const path = oiPath(
      pathBars.all(r.market_id, hour - OI_PAGE_PATH_HOURS * HOUR_SEC, hour) as {
        ts: number;
        oi: number;
      }[],
      hour,
      r.oi,
    );
    markets.push({
      conditionId: r.condition_id,
      slug: r.slug,
      title: r.title,
      eventSlug: r.event_slug,
      eventTitle: r.event_title,
      category: r.category,
      subcategory: r.subcategory,
      outcome0: r.outcome0,
      price: r.price,
      rank: r.rank,
      oi: Math.round(r.oi),
      oiAt: r.oi_at,
      win,
      dp,
      pathFrom: path?.from ?? 0,
      path: path?.points ?? null,
    });
  }
  negRisk.oi = Math.round(negRisk.oi);
  return {
    marketsAt,
    marketsStale: marketsAt != null && nowSec - marketsAt > OI_STALE_AFTER_SEC,
    markets,
    negRisk,
  };
}

export function readOiBoard(db: DB, nowSec: number): OiBoard {
  return {
    nowSec,
    global: readOiGlobal(db, nowSec),
    ...readOiMarkets(db, nowSec),
    cats: readOiCatStack(db),
  };
}

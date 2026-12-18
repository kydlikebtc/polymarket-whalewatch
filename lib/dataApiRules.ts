// 数据接口(Coinglass 方向第四期 G30,2026-11-12,docs/api-access.md §23)的规则:按会员档
// 给多深的历史、什么粒度,参数怎么读。纯函数、零依赖:路由和 OpenAPI 路径表
// (lib/openapi/operations.ts)读同一份。
//
// 分档照脑暴文档定的「按现有会员档给历史深度」,不另开 Coinglass 那样的五档:
//   - 不带 key(免费档:免费账户本来就不发 key):日线,往回 7 天;
//   - 付费会员的 key:日线和小时线,往回 90 天;
//   - dev 的 key:日线、小时线和 5 分钟线,本站存着的全部(小时线存 400 天、5 分钟线存
//     14 天,日线一直留)。
// 档位只管历史深度和粒度。此刻的快照(总表、鲸鱼排行)网站上本来就公开,各档一样;
// realtime / delayed 也不分:这些是行情读数,网站上实时公开,延迟档要护着的是信号。

export const DATA_PLANS = ["free", "paid", "dev"] as const;
export type DataPlan = (typeof DATA_PLANS)[number];

export const DATA_INTERVALS = ["1d", "1h", "5m"] as const;
export type DataInterval = (typeof DATA_INTERVALS)[number];

export const DATA_INTERVAL_SEC: Record<DataInterval, number> = {
  "1d": 86_400,
  "1h": 3_600,
  "5m": 300,
};

export interface DataDepth {
  /** 这一档能要的粒度。 */
  intervals: readonly DataInterval[];
  /** 最多往回几天;null = 本站存着的全部(还受每种粒度留多久限制)。 */
  maxDays: number | null;
}

export const DATA_DEPTH: Record<DataPlan, DataDepth> = {
  free: { intervals: ["1d"], maxDays: 7 },
  paid: { intervals: ["1d", "1h"], maxDays: 90 },
  dev: { intervals: ["1d", "1h", "5m"], maxDays: null },
};

/** 每种粒度本站留多少天(lib/seriesRollup 的清理规则);null = 一直留。 */
export const DATA_KEEP_DAYS: Record<DataInterval, number | null> = {
  "1d": null,
  "1h": 400,
  "5m": 14,
};

/** 不给 days 时往回几天。 */
export const DATA_DEFAULT_DAYS = 7;
/** days 能写的最大数(dev 要「全部」时写这个就够:日线从 2026-11 才开始记)。 */
export const DATA_MAX_DAYS_PARAM = 3650;

/** 总表一次最多、默认给几行(一轮快照就是前 1,000 个市场)。 */
export const DATA_MARKETS_MAX_LIMIT = 1000;
export const DATA_MARKETS_DEFAULT_LIMIT = 100;
/** 鲸鱼排行(池内钱包)一次最多、默认给几行。 */
export const DATA_WHALES_MAX_LIMIT = 1000;
export const DATA_WHALES_DEFAULT_LIMIT = 100;
/** 品类名最长几个字(超过当格式不对)。 */
export const DATA_CATEGORY_MAX_LEN = 80;

/** 每条端点给哪几种粒度(5 分钟快照只有单个市场有;品类、全站的读数一小时才一个)。 */
export const DATA_MARKET_INTERVALS: readonly DataInterval[] = [
  "1d",
  "1h",
  "5m",
];
export const DATA_SITE_INTERVALS: readonly DataInterval[] = ["1d", "1h"];
export const DATA_CATEGORY_INTERVALS: readonly DataInterval[] = ["1d", "1h"];
/** 指数（Y27，T17）一天定稿一次，只有日线。 */
export const DATA_INDEX_INTERVALS: readonly DataInterval[] = ["1d"];

/**
 * 每分钟的预算。不带 key 的按 IP 计,带 key 的按 key 计;两种调用方各有一个全站上限
 * (route 不同,桶就不同):一群不带 key 的访客把上限用完,不会挤掉付费的 key。五条数据
 * 端点共用这两份预算。
 */
export const DATA_RATE = {
  anon: { route: "data", perSubject: 30, global: 600 },
  key: { route: "data-key", perSubject: 120, global: 600 },
} as const;

/** 同一份响应在进程里缓存多久(秒);响应头 Cache-Control 也是这么久,而且是 private。 */
export const DATA_CACHE_SEC = 60;

export type Parsed<T> =
  | { ok: true; value: T }
  | { ok: false; status: 400 | 403; error: string };

const bad = (error: string): Parsed<never> => ({
  ok: false,
  status: 400,
  error,
});

/** 正整数参数:不给用默认值,不是 1..max 的整数回 400(不悄悄换成默认值)。 */
export function parseLimit(
  raw: string | null,
  dflt: number,
  max: number,
): Parsed<number> {
  if (raw == null || raw === "") return { ok: true, value: dflt };
  if (!/^\d+$/.test(raw)) return bad(`limit must be an integer 1–${max}`);
  const n = Number(raw);
  if (n < 1 || n > max) return bad(`limit must be an integer 1–${max}`);
  return { ok: true, value: n };
}

/**
 * 品类:不给是 null;去掉首尾空白后为空或太长回 400。读取层比的时候不分大小写;没有品类的
 * 市场叫 other(和站内筛选同一个叫法)。
 */
export function parseCategory(raw: string | null): Parsed<string | null> {
  if (raw == null) return { ok: true, value: null };
  const v = raw.trim();
  if (v === "" || v.length > DATA_CATEGORY_MAX_LEN) {
    return bad(`category must be 1–${DATA_CATEGORY_MAX_LEN} characters`);
  }
  return { ok: true, value: v };
}

/** 这一档、这种粒度最多能往回几天。 */
export function maxDaysFor(plan: DataPlan, interval: DataInterval): number {
  const caps = [
    DATA_DEPTH[plan].maxDays,
    DATA_KEEP_DAYS[interval],
    DATA_MAX_DAYS_PARAM,
  ].filter((v): v is number => v != null);
  return Math.min(...caps);
}

export interface HistoryParams {
  interval: DataInterval;
  /** 实际给的天数(超过这一档的上限就截到上限)。 */
  days: number;
  /** 这一档、这种粒度最多几天(回显给调用方)。 */
  maxDays: number;
}

/**
 * 历史端点的 interval 和 days(路由把 searchParams 里读到的原样传进来)。
 *   - interval:不给是 1d;不认识或这条端点没有这种粒度回 400;这一档拿不到回 403,
 *     error 写明要哪一档(不悄悄降成日线:要了小时线却拿到日线,比报错更难查)。
 *   - days:不给是 7;不是正整数回 400;超过这一档的上限截到上限,响应里回显实际天数。
 */
export function parseHistoryParams(
  raw: { interval: string | null; days: string | null },
  plan: DataPlan,
  offered: readonly DataInterval[],
  /** 400 的说明后面再补一句(比如品类端点:小时线要先给 category)。 */
  offeredNote?: string,
): Parsed<HistoryParams> {
  const interval = (
    raw.interval == null || raw.interval === "" ? "1d" : raw.interval
  ) as DataInterval;
  if (!offered.includes(interval)) {
    const note = offeredNote ? ` (${offeredNote})` : "";
    return bad(`interval must be one of ${offered.join(", ")}${note}`);
  }
  if (!DATA_DEPTH[plan].intervals.includes(interval)) {
    const need = DATA_PLANS.find((p) =>
      DATA_DEPTH[p].intervals.includes(interval),
    );
    return {
      ok: false,
      status: 403,
      error: `interval ${interval} needs a ${need} key (this caller is on the ${plan} plan)`,
    };
  }
  const maxDays = maxDaysFor(plan, interval);
  let days = DATA_DEFAULT_DAYS;
  if (raw.days != null && raw.days !== "") {
    if (!/^\d+$/.test(raw.days) || Number(raw.days) < 1) {
      return bad("days must be a positive integer");
    }
    days = Number(raw.days);
  }
  return {
    ok: true,
    value: { interval, days: Math.min(days, maxDays), maxDays },
  };
}

/**
 * 一段历史的时间窗 [from, to):只给已经过完的桶。
 *   - 1d:to 是最后一个卷完了的 UTC 日的次日 0 点;
 *   - 1h:to 是最后一个卷完了的小时的下一个整点;
 *   - 5m:to 是最近一轮写完的快照之后一格(那一轮本身算在内)。
 * through 是卷到了哪一刻(小时线卷到的那个小时的下一个整点,5 分钟线是那一轮的时刻);
 * 还什么都没有是 null,窗口为空。
 */
export function historyWindow(
  interval: DataInterval,
  days: number,
  through: number | null,
): { from: number; to: number } | null {
  if (through == null) return null;
  const step = DATA_INTERVAL_SEC[interval];
  const to =
    interval === "5m"
      ? Math.floor(through / step) * step + step
      : Math.floor(through / step) * step;
  return { from: to - days * 86_400, to };
}

// ---------------------------------------------------------------- 奖励与永续爆仓（Z10，§28）

/** 奖励列表一次最多、默认给几行（每天 ≥ $1 的市场 7 千多个）。 */
export const DATA_REWARDS_MAX_LIMIT = 1000;
export const DATA_REWARDS_DEFAULT_LIMIT = 100;
/** 「每天奖励至少」最多能写多少美元（再大没有意义：最高的一个市场每天几千美元）。 */
export const DATA_REWARDS_MAX_RATE = 1_000_000;
/** 奖励历史只有日线；rewards_day 留 400 天（lib/rewards.ts 的 REWARDS_DAY_KEEP_DAYS，测试钉着）。 */
export const DATA_REWARDS_INTERVALS: readonly DataInterval[] = ["1d"];
export const DATA_REWARDS_KEEP_DAYS = 400;

/** 永续爆仓汇总的粒度；perps_trade_hour 留 400 天、爆仓明细留 90 天（lib/perps/store.ts，测试钉着）。 */
export const DATA_PERPS_INTERVALS: readonly DataInterval[] = ["1d", "1h"];
export const DATA_PERPS_HOUR_KEEP_DAYS = 400;
export const DATA_PERPS_LIQ_KEEP_DAYS = 90;
/** 爆仓明细一次最多、默认给几行。 */
export const DATA_PERPS_LIQ_MAX_LIMIT = 1000;
export const DATA_PERPS_LIQ_DEFAULT_LIMIT = 100;
/** 「名义额至少」最多能写多少美元。 */
export const DATA_PERPS_MAX_MIN_USD = 1e9;
/** 品种的写法：小写的交易对（btc-usd），和 /perps 页的地址一样。 */
export const DATA_PERPS_INSTRUMENT_RE = /^[a-z0-9._-]{1,40}$/;
export const DATA_PERPS_LIQ_SIDES = ["long", "short"] as const;
export type DataPerpsLiqSide = (typeof DATA_PERPS_LIQ_SIDES)[number];

/** 不小于 0 的金额参数：不给是 dflt；不是 0..max 的数回 400。 */
export function parseAmount(
  raw: string | null,
  name: string,
  dflt: number,
  max: number,
): Parsed<number> {
  if (raw == null || raw === "") return { ok: true, value: dflt };
  if (!/^\d+(\.\d+)?$/.test(raw.trim())) {
    return bad(`${name} must be a number 0–${max}`);
  }
  const n = Number(raw);
  if (!Number.isFinite(n) || n > max)
    return bad(`${name} must be a number 0–${max}`);
  return { ok: true, value: n };
}

/** 永续品种：不给是 null；不分大小写；格式不对回 400（不认识的品种由路由回 404）。 */
export function parsePerpsInstrument(
  raw: string | null,
): Parsed<string | null> {
  if (raw == null || raw === "") return { ok: true, value: null };
  const v = raw.trim().toLowerCase();
  if (!DATA_PERPS_INSTRUMENT_RE.test(v)) {
    return bad("instrument must look like btc-usd");
  }
  return { ok: true, value: v };
}

/** 被强平的一方：不给是 null（两边都要）。 */
export function parseLiqSide(
  raw: string | null,
): Parsed<DataPerpsLiqSide | null> {
  if (raw == null || raw === "") return { ok: true, value: null };
  return (DATA_PERPS_LIQ_SIDES as readonly string[]).includes(raw)
    ? { ok: true, value: raw as DataPerpsLiqSide }
    : bad("side must be long or short");
}

/** 翻页游标：上一页最后一行的 `<毫秒>:<trade_id>`（响应里的 next）。不给是 null。 */
export function parseLiqBefore(
  raw: string | null,
): Parsed<{ tsMs: number; tradeId: number } | null> {
  if (raw == null || raw === "") return { ok: true, value: null };
  const m = /^(\d{1,16}):(\d{1,16})$/.exec(raw);
  if (!m) return bad("before must be the next value of the previous page");
  const tsMs = Number(m[1]);
  const tradeId = Number(m[2]);
  if (!Number.isSafeInteger(tsMs) || !Number.isSafeInteger(tradeId)) {
    return bad("before must be the next value of the previous page");
  }
  return { ok: true, value: { tsMs, tradeId } };
}

/**
 * 爆仓明细往回几天：不给是 7；不是正整数回 400；超过这一档的上限截到上限（免费 7 天，付费和 dev 90 天：明细只留
 * 90 天）。
 */
export function parseLiqDays(
  raw: string | null,
  plan: DataPlan,
): Parsed<{ days: number; maxDays: number }> {
  const maxDays = Math.min(
    DATA_DEPTH[plan].maxDays ?? DATA_PERPS_LIQ_KEEP_DAYS,
    DATA_PERPS_LIQ_KEEP_DAYS,
  );
  let days = DATA_DEFAULT_DAYS;
  if (raw != null && raw !== "") {
    if (!/^\d+$/.test(raw) || Number(raw) < 1) {
      return bad("days must be a positive integer");
    }
    days = Number(raw);
  }
  return { ok: true, value: { days: Math.min(days, maxDays), maxDays } };
}

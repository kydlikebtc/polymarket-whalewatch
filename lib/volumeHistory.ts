import { findCategory } from "./categoryRules";
import type { DB } from "./db";
import { MARKET_DAILY_SHORT_SQL } from "./marketDaily";
import { shiftDay } from "./oiSnapshot";
import { filterCatKey } from "./siteFilterRules";
import {
  VOLUME_HISTORY_MAX_DAYS,
  type VolumeDay,
  type VolumeHistory,
} from "./volumeHistoryRules";

// 成交额历史的读取层(Coinglass 方向第三期 G13,2026-11-11):全站、一个品类、一个市场每天
// 单笔 ≥ $2k 的成交,按单笔金额分三档。只读市场日聚合(market_daily)和事件品类表
// (event_category),零上游,没有新表、没有新循环。形状和口径在 lib/volumeHistoryRules.ts。
//
// 哪一天算「有读数」看全站:那一天日聚合里一行都没有,就是那天没聚合(引擎只补昨天,停过的
// 那几天补不回来),全站、品类、市场那一天都是 null,不是 0。有行的那一天:
//   - 品类那天没有成交的市场是 0;
//   - 单个市场那天没有行是 0(那天没有单笔 ≥ $2k 的成交)。
// 那一天的窗口没盖住全天(truncated,或者往回只翻到零点以后)是同一天所有行共有的,三种范围
// 都标成下限(partial)。
//
// 三档:small_usd 是 $2k–10k,whale_usd 是 ≥ $50k,中间那档是两头以外剩下的。
//
// 品类跟着事件走,和品类页、热力图一样:市场日聚合那一行的事件 slug → event_category。事件在
// event_category 里没有行的市场不算任何品类;有行、没有品类的是「其他」。品类是现查的(不是
// 聚合那天记下的那一列),事件晚一点查到品类,它以前那些天也会算进去。短周期涨跌盘照算,
// 另外记一份 short:加密品类里它们可能占大头。
//
// 读法:全站和品类各是一遍按天的 GROUP BY(一天七八百行,一年三十来万行,几十到一两百毫秒),
// 路由把结果在进程里缓存;单个市场是按天走主键 (day, condition_id) 的点查,不扫别的市场的行。

interface DayAgg {
  usd: number;
  small: number;
  whale: number;
  fills: number;
  markets: number;
  short: number;
}

interface SiteDayAgg extends DayAgg {
  truncated: number | null;
  covered: number | null;
}

const dayStart = (day: string): number => Date.parse(`${day}T00:00:00Z`) / 1000;
const whole = (v: number | null | undefined): number =>
  Math.max(0, Math.round(v ?? 0));

/** 全站日聚合的第一天、最近一天。 */
function dayBounds(db: DB): { first: string | null; last: string | null } {
  const r = db
    .prepare("SELECT MIN(day) AS first, MAX(day) AS last FROM market_daily")
    .get() as { first: string | null; last: string | null } | undefined;
  return { first: r?.first ?? null, last: r?.last ?? null };
}

/** 窗口的第一天:不早于 first,也不早于 last 往前 maxDays − 1 天。 */
function windowStart(first: string, last: string, maxDays: number): string {
  const cap = shiftDay(last, -(maxDays - 1));
  return first > cap ? first : cap;
}

function daysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = shiftDay(d, 1)) out.push(d);
  return out;
}

function dayOf(
  day: string,
  agg: DayAgg | null,
  partial: boolean,
  withMarkets: boolean,
): VolumeDay {
  if (agg == null) {
    return {
      day,
      usd: null,
      small: null,
      mid: null,
      whale: null,
      fills: null,
      ...(withMarkets ? { markets: null, short: null } : {}),
      partial: false,
    };
  }
  const usd = whole(agg.usd);
  const small = Math.min(usd, whole(agg.small));
  const whale = Math.min(usd - small, whole(agg.whale));
  return {
    day,
    usd,
    small,
    mid: usd - small - whale,
    whale,
    fills: whole(agg.fills),
    ...(withMarkets
      ? { markets: whole(agg.markets), short: Math.min(usd, whole(agg.short)) }
      : {}),
    partial,
  };
}

const SUMS = `SUM(d.volume_usd) AS usd,
       SUM(COALESCE(d.small_usd, 0)) AS small,
       SUM(COALESCE(d.whale_usd, 0)) AS whale,
       SUM(d.trades) AS fills,
       COUNT(*) AS markets,
       SUM(CASE WHEN ${MARKET_DAILY_SHORT_SQL} THEN d.volume_usd ELSE 0 END) AS short`;

/**
 * 全站:窗口里每一天(没聚合的那天是 null)。品类和单个市场从这一份借「哪天有读数」。
 * maxDays 缺省是接口的上限;品类小倍图(lib/categoryMultiples.ts)只要最近 30 天。
 */
export function readSiteVolume(
  db: DB,
  maxDays = VOLUME_HISTORY_MAX_DAYS,
): VolumeHistory {
  const { first, last } = dayBounds(db);
  if (first == null || last == null) {
    return { scope: "site", first: null, last: null, days: [] };
  }
  const from = windowStart(first, last, maxDays);
  const rows = db
    .prepare(
      `SELECT d.day AS day, ${SUMS},
              MAX(d.truncated) AS truncated,
              MAX(d.covered_from_sec) AS covered
         FROM market_daily d
        WHERE d.day >= ? AND d.day <= ?
        GROUP BY d.day`,
    )
    .all(from, last) as (SiteDayAgg & { day: string })[];
  const byDay = new Map(rows.map((r) => [r.day, r]));
  return {
    scope: "site",
    first,
    last,
    days: daysBetween(from, last).map((day) => {
      const r = byDay.get(day) ?? null;
      const partial =
        r != null &&
        ((r.truncated ?? 0) > 0 || (r.covered ?? 0) > dayStart(day));
      return dayOf(day, r, partial, true);
    }),
  };
}

/** 各品类按天的合计:品类名(筛选里的写法)→ 日 → 合计。 */
export type CategoryVolumes = Map<string, Map<string, DayAgg>>;

/** 全站那一份的窗口里,每个品类每天的合计(一遍查完,路由缓存)。 */
export function readCategoryVolumes(
  db: DB,
  site: VolumeHistory,
): CategoryVolumes {
  const out: CategoryVolumes = new Map();
  if (site.days.length === 0) return out;
  const rows = db
    .prepare(
      `SELECT d.day AS day, ec.category AS category, ${SUMS}
         FROM market_daily d
         JOIN event_category ec ON ec.event_slug = d.event_slug
        WHERE d.day >= ? AND d.day <= ?
        GROUP BY d.day, ec.category`,
    )
    .all(site.days[0].day, site.days[site.days.length - 1].day) as (DayAgg & {
    day: string;
    category: string | null;
  })[];
  for (const r of rows) {
    const key = filterCatKey(r.category);
    let byDay = out.get(key);
    if (!byDay) out.set(key, (byDay = new Map()));
    // 「其他」可能由 NULL 和空串两种写法凑成,加在一起。
    const prev = byDay.get(r.day);
    byDay.set(
      r.day,
      prev
        ? {
            usd: prev.usd + r.usd,
            small: prev.small + r.small,
            whale: prev.whale + r.whale,
            fills: prev.fills + r.fills,
            markets: prev.markets + r.markets,
            short: prev.short + r.short,
          }
        : {
            usd: r.usd,
            small: r.small,
            whale: r.whale,
            fills: r.fills,
            markets: r.markets,
            short: r.short,
          },
    );
  }
  return out;
}

const ZERO: DayAgg = {
  usd: 0,
  small: 0,
  whale: 0,
  fills: 0,
  markets: 0,
  short: 0,
};

/**
 * 一个品类(地址里的名字,lib/categoryRules.ts)。日聚合里没有这个品类:category 是 null,
 * days 是空的(品类会来会走,不是错误)。
 */
export function categoryVolume(
  site: VolumeHistory,
  cats: CategoryVolumes,
  slug: string,
): VolumeHistory {
  const hit = findCategory(
    [...cats.keys()].map((key) => ({ key })),
    slug,
  );
  const byDay = hit ? cats.get(hit.key) : undefined;
  return {
    scope: "category",
    first: site.first,
    last: site.last,
    category: hit?.key ?? null,
    days: byDay
      ? site.days.map((s) =>
          s.usd == null
            ? dayOf(s.day, null, false, true)
            : dayOf(s.day, byDay.get(s.day) ?? ZERO, s.partial, true),
        )
      : [],
  };
}

interface MarketRow {
  day: string;
  usd: number;
  small: number | null;
  whale: number | null;
  fills: number;
  wallets: number;
  max_fill: number | null;
}

/**
 * 一个市场:从它在窗口里第一次有单笔 ≥ $2k 成交的那天到全站最近一天。按天点查主键
 * (day, condition_id),不扫别的市场的行。conditionId 要是小写(日聚合里存的就是小写)。
 */
export function readMarketVolume(
  db: DB,
  conditionId: string,
  site: VolumeHistory,
): VolumeHistory {
  const base = {
    scope: "market" as const,
    first: site.first,
    last: site.last,
  };
  const known = site.days.filter((d) => d.usd != null).map((d) => d.day);
  if (known.length === 0) return { ...base, days: [] };
  const rows = db
    .prepare(
      `SELECT day, volume_usd AS usd, small_usd AS small, whale_usd AS whale,
              trades AS fills, wallet_count AS wallets, max_fill_usd AS max_fill
         FROM market_daily
        WHERE condition_id = ? AND day IN (${known.map(() => "?").join(",")})`,
    )
    .all(conditionId, ...known) as MarketRow[];
  if (rows.length === 0) return { ...base, days: [] };
  const byDay = new Map(rows.map((r) => [r.day, r]));
  const firstDay = rows.reduce((m, r) => (r.day < m ? r.day : m), rows[0].day);
  return {
    ...base,
    days: site.days
      .filter((s) => s.day >= firstDay)
      .map((s): VolumeDay => {
        if (s.usd == null) return dayOf(s.day, null, false, false);
        const r = byDay.get(s.day);
        const d = dayOf(
          s.day,
          r
            ? {
                usd: r.usd,
                small: r.small ?? 0,
                whale: r.whale ?? 0,
                fills: r.fills,
                markets: 1,
                short: 0,
              }
            : ZERO,
          s.partial,
          false,
        );
        return {
          ...d,
          wallets: r ? whole(r.wallets) : 0,
          maxFill: r?.max_fill != null ? whole(r.max_fill) : null,
        };
      }),
  };
}

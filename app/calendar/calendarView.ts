// 结算与开赛日历(/calendar)的页面模型:纯函数,有测试(./calendarView.test.ts)。
// 读取层是 lib/calendarBoard.ts;这里只做页面的事:按访客自己的时区分天、按事件并、
// 品类和自选的筛选、地址栏里这一页自己的参数。

import type { CalendarMarket, SettlingMarket } from "../../lib/calendarBoard";
import {
  CALENDAR_KINDS,
  CALENDAR_PAGE_DAYS,
  CALENDAR_PARAM,
  type CalendarKind,
  type SettlingPhase,
} from "../../lib/calendarRules";
import { filterCatKey, matchesFilterCat } from "../../lib/siteFilterRules";
import type { SortState } from "../table/tableModel";

const DAY_SEC = 86_400;

/**
 * 访客时区里的第几天:0 = 今天,1 = 明天。offsetMin 是 Date.prototype.getTimezoneOffset()
 * 给的那个数(UTC 减本地,分钟),和首页「未来 24 小时」判断是不是今天用的是同一个。
 */
export function localDayIndex(
  ts: number,
  nowSec: number,
  offsetMin: number,
): number {
  const day = (sec: number): number =>
    Math.floor((sec - offsetMin * 60) / DAY_SEC);
  return day(ts) - day(nowSec);
}

/** 本地第 index 天从哪一秒开始(0 = 今天的零点)。 */
export function localDayStart(
  index: number,
  nowSec: number,
  offsetMin: number,
): number {
  const today = Math.floor((nowSec - offsetMin * 60) / DAY_SEC);
  return (today + index) * DAY_SEC + offsetMin * 60;
}

/* ---------------------------------------------------------------- 筛选 */

/** 品类(null = 全部)和自选(null = 不按自选筛)。 */
export interface CalendarScope {
  cat: string | null;
  watch: ReadonlySet<string> | null;
}

export function inCalendarScope(
  m: { conditionId: string; category: string | null },
  scope: CalendarScope,
): boolean {
  if (scope.watch && !scope.watch.has(m.conditionId)) return false;
  return scope.cat == null || matchesFilterCat(m.category, scope.cat);
}

/**
 * 筛选条品类下拉的选项:这一页列得出来的市场(往后 7 天的和正在结算的)按品类数,
 * 按个数从多到少。数的是市场,不是事件。
 */
export function calendarCategoryOptions(
  markets: readonly CalendarMarket[],
  settling: readonly SettlingMarket[],
  nowSec: number,
  offsetMin: number,
): { key: string; markets: number }[] {
  const seen = new Set<string>();
  const by = new Map<string, number>();
  const add = (m: { conditionId: string; category: string | null }) => {
    if (seen.has(m.conditionId)) return;
    seen.add(m.conditionId);
    const key = filterCatKey(m.category);
    by.set(key, (by.get(key) ?? 0) + 1);
  };
  for (const m of markets) {
    if (localDayIndex(m.at, nowSec, offsetMin) < CALENDAR_PAGE_DAYS) add(m);
  }
  for (const s of settling) add(s);
  return [...by.entries()]
    .map(([key, n]) => ({ key, markets: n }))
    .sort((a, b) => b.markets - a.markets || a.key.localeCompare(b.key));
}

/* ---------------------------------------------------------- 按事件并 */

/** 结算进度三档的先后:越往后越严重,事件里有一个市场到了哪一档,这一行就标哪一档。 */
const PHASE_RANK: Record<SettlingPhase, number> = {
  proposed: 1,
  challenged: 2,
  disputed: 3,
};

export interface CalendarLead {
  conditionId: string;
  /** 结果名(单个市场、比赛盘),或者市场名(负风险事件里的一个结果)。 */
  text: string | null;
  /** 那一边的价格(0–1)。 */
  price: number | null;
}

/** 日历上的一行:一个事件在一天里要截止或开赛的那几个市场。 */
export interface CalendarEvent {
  /** 事件 slug(没有事件的市场是它的 conditionId)加上第几天。 */
  key: string;
  eventSlug: string | null;
  title: string | null;
  category: string | null;
  subcategory: string | null;
  /** 本地第几天(0 = 今天)。 */
  day: number;
  /** 这一天里最早的那个时刻,和它是开赛还是截止。 */
  at: number;
  kind: "start" | "end";
  /** 这一天里有几个市场。 */
  markets: number;
  lead: CalendarLead;
  /** gamma 给的整个事件的 24h 成交;没有就是这几个市场的合计。 */
  vol24: number | null;
  /** gamma 给的整个事件的未平仓量;没有就是这几个市场的合计(负风险市场不算)。 */
  oi: number | null;
  /** 这几个市场里走得最远的结算进度;都不在结算是 null。 */
  settling: SettlingPhase | null;
}

const add = (a: number | null, b: number | null): number | null =>
  a == null ? b : b == null ? a : a + b;

/** 价格高的那一边。 */
function leadSide(m: CalendarMarket): CalendarLead {
  if (m.price == null) {
    return { conditionId: m.conditionId, text: null, price: null };
  }
  return m.price >= 0.5
    ? { conditionId: m.conditionId, text: m.outcome0, price: m.price }
    : { conditionId: m.conditionId, text: m.outcome1, price: 1 - m.price };
}

/**
 * 领先的是什么。一个市场:价格高的那一边。几个市场、全是负风险(一个事件里几个互斥的
 * 结果):价格最高的那个结果(用市场名)。别的(比赛的胜负、让分、大小分):成交最大的
 * 那个市场里价格高的那一边。
 */
export function eventLead(ms: readonly CalendarMarket[]): CalendarLead {
  if (ms.length === 1) return leadSide(ms[0]);
  if (ms.every((m) => m.negRisk)) {
    let best: CalendarMarket | null = null;
    for (const m of ms) {
      if (m.price != null && (best == null || m.price > (best.price ?? -1))) {
        best = m;
      }
    }
    return best
      ? { conditionId: best.conditionId, text: best.title, price: best.price }
      : { conditionId: ms[0].conditionId, text: null, price: null };
  }
  let top = ms[0];
  for (const m of ms) if ((m.vol24 ?? -1) > (top.vol24 ?? -1)) top = m;
  return leadSide(top);
}

/**
 * 按事件和本地的天并成行,只留 days 天以内的(0 = 只要今天)。顺序是每一行第一次出现的
 * 先后(markets 按时刻排,所以行也按时刻排);按什么排是表的事。
 */
export function groupCalendar(
  markets: readonly CalendarMarket[],
  nowSec: number,
  offsetMin: number,
  days: number = CALENDAR_PAGE_DAYS,
): CalendarEvent[] {
  const groups = new Map<string, CalendarMarket[]>();
  const dayOf = new Map<string, number>();
  for (const m of markets) {
    const day = localDayIndex(m.at, nowSec, offsetMin);
    if (day < 0 || day >= days) continue;
    const key = `${m.eventSlug || m.conditionId}@${day}`;
    const g = groups.get(key);
    if (g) g.push(m);
    else {
      groups.set(key, [m]);
      dayOf.set(key, day);
    }
  }
  const out: CalendarEvent[] = [];
  for (const [key, ms] of groups) {
    let first = ms[0];
    let vol: number | null = null;
    let oi: number | null = null;
    let settling: SettlingPhase | null = null;
    let eventVol: number | null = null;
    let eventOi: number | null = null;
    let category: string | null = null;
    let subcategory: string | null = null;
    for (const m of ms) {
      if (m.at < first.at) first = m;
      vol = add(vol, m.vol24);
      oi = add(oi, m.oi);
      eventVol ??= m.eventVol24;
      eventOi ??= m.eventOi;
      category ??= m.category;
      subcategory ??= m.subcategory;
      if (
        m.settling &&
        (settling == null || PHASE_RANK[m.settling] > PHASE_RANK[settling])
      ) {
        settling = m.settling;
      }
    }
    out.push({
      key,
      eventSlug: first.eventSlug,
      title: (ms.length > 1 ? first.eventTitle : null) || first.title,
      category,
      subcategory,
      day: dayOf.get(key) as number,
      at: first.at,
      kind: first.kind,
      markets: ms.length,
      lead: eventLead(ms),
      vol24: eventVol ?? vol,
      oi: eventOi ?? oi,
      settling,
    });
  }
  return out;
}

/** 一天(或全部 7 天)里有几行;日期条上的数。 */
export function eventsPerDay(
  events: readonly CalendarEvent[],
  days: number = CALENDAR_PAGE_DAYS,
): number[] {
  const out = new Array<number>(days).fill(0);
  for (const e of events) if (e.day >= 0 && e.day < days) out[e.day] += 1;
  return out;
}

/** 往后 24 小时里的事件和市场各几个(指标条的第一格)。 */
export function next24h(
  markets: readonly CalendarMarket[],
  nowSec: number,
): { events: number; markets: number } {
  const keys = new Set<string>();
  let n = 0;
  for (const m of markets) {
    if (m.at <= nowSec || m.at > nowSec + DAY_SEC) continue;
    n += 1;
    keys.add(m.eventSlug || m.conditionId);
  }
  return { events: keys.size, markets: n };
}

/** 正在结算的按三档数。 */
export function settlingCounts(
  rows: readonly SettlingMarket[],
): Record<SettlingPhase, number> {
  const out: Record<SettlingPhase, number> = {
    proposed: 0,
    challenged: 0,
    disputed: 0,
  };
  for (const r of rows) out[r.phase] += 1;
  return out;
}

/* ---------------------------------------------------------- 地址栏 */

/** "all" = 往后 7 天全部;数字是本地第几天(0 = 今天)。 */
export type CalendarDay = "all" | number;

export interface CalendarQuery {
  day: CalendarDay;
  kind: CalendarKind;
  /** null = 默认排序(日期,天里按未平仓量)。 */
  sort: SortState | null;
  /** null = 结算表的默认排序(未平仓量)。 */
  settleSort: SortState | null;
}

export const DEFAULT_CALENDAR_QUERY: CalendarQuery = {
  day: "all",
  kind: "all",
  sort: null,
  settleSort: null,
};

/** 日历表能排的列;默认按日期(同一天里按未平仓量,行先按未平仓量排好再交给表)。 */
export const CALENDAR_SORT_KEYS = [
  "day",
  "at",
  "title",
  "markets",
  "lead",
  "vol24",
  "oi",
] as const;
export const DEFAULT_CALENDAR_SORT: SortState = { key: "day", dir: "asc" };

export const SETTLE_SORT_KEYS = [
  "title",
  "phase",
  "expectedAt",
  "endTs",
  "vol24",
  "oi",
] as const;
export const DEFAULT_SETTLE_SORT: SortState = { key: "oi", dir: "desc" };

function parseSort(
  p: URLSearchParams,
  keyParam: string,
  dirParam: string,
  keys: readonly string[],
): SortState | null {
  const key = p.get(keyParam);
  if (!key || !keys.includes(key)) return null;
  return { key, dir: p.get(dirParam) === "asc" ? "asc" : "desc" };
}

/** 读地址栏里这一页自己的那几样;每个参数都验过,认不出来的回到默认。 */
export function parseCalendarQuery(search: string): CalendarQuery {
  const p = new URLSearchParams(search);
  const rawDay = p.get(CALENDAR_PARAM.day);
  let day: CalendarDay = "all";
  if (rawDay != null && /^[0-9]$/.test(rawDay)) {
    const n = Number(rawDay);
    if (n < CALENDAR_PAGE_DAYS) day = n;
  }
  const rawKind = p.get(CALENDAR_PARAM.kind);
  const kind = (CALENDAR_KINDS as readonly string[]).includes(rawKind ?? "")
    ? (rawKind as CalendarKind)
    : "all";
  return {
    day,
    kind,
    sort: parseSort(
      p,
      CALENDAR_PARAM.sort,
      CALENDAR_PARAM.dir,
      CALENDAR_SORT_KEYS,
    ),
    settleSort: parseSort(
      p,
      CALENDAR_PARAM.settleSort,
      CALENDAR_PARAM.settleDir,
      SETTLE_SORT_KEYS,
    ),
  };
}

const sameSort = (a: SortState | null, b: SortState): boolean =>
  a == null || (a.key === b.key && a.dir === b.dir);

/** 写回地址栏的那几对;等于默认的不写。 */
export function calendarQueryEntries(
  q: CalendarQuery,
): [string, string | null][] {
  return [
    [CALENDAR_PARAM.day, q.day === "all" ? null : String(q.day)],
    [CALENDAR_PARAM.kind, q.kind === "all" ? null : q.kind],
    [
      CALENDAR_PARAM.sort,
      q.sort && !sameSort(q.sort, DEFAULT_CALENDAR_SORT) ? q.sort.key : null,
    ],
    [
      CALENDAR_PARAM.dir,
      q.sort && !sameSort(q.sort, DEFAULT_CALENDAR_SORT) ? q.sort.dir : null,
    ],
    [
      CALENDAR_PARAM.settleSort,
      q.settleSort && !sameSort(q.settleSort, DEFAULT_SETTLE_SORT)
        ? q.settleSort.key
        : null,
    ],
    [
      CALENDAR_PARAM.settleDir,
      q.settleSort && !sameSort(q.settleSort, DEFAULT_SETTLE_SORT)
        ? q.settleSort.dir
        : null,
    ],
  ];
}

/**
 * 表要的行:筛过品类、自选、哪一天、开赛还是截止,先按未平仓量从大到小排好(没有读数的
 * 在最后)。表默认按日期排,排序是稳定的,所以同一天里还是按未平仓量。
 */
export function calendarRows(
  events: readonly CalendarEvent[],
  q: Pick<CalendarQuery, "day" | "kind">,
): CalendarEvent[] {
  return events
    .filter(
      (e) =>
        (q.day === "all" || e.day === q.day) &&
        (q.kind === "all" || e.kind === q.kind),
    )
    .sort(
      (a, b) =>
        (b.oi ?? -1) - (a.oi ?? -1) ||
        (b.vol24 ?? -1) - (a.vol24 ?? -1) ||
        a.at - b.at ||
        (a.key < b.key ? -1 : 1),
    );
}

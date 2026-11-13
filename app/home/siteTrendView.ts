import type { SiteTrend, TrendSeries } from "../../lib/siteTrend";
import type { Slot, TimePoint } from "../charts/timePanesGeometry";
import { SHORT_HISTORY_SEC, type LocalDays } from "../oi/oiView";

// 首页「全站走势」(图表化 V6,2026-11-13)的图模型:把 /api/site-trend 的逐小时读数(数法在
// lib/siteTrend.ts 的文件头)分成横轴上的段。纯函数,有测试;组件在 ./SiteTrendPanel.tsx。
//
//   - 1d / 7d:往回 24 / 168 个整点小时,含还没走完的这一小时,一小时一段。
//   - 30d:访客时区的最近 30 天,含今天,一天一段;一小时按它开头那一刻算在哪一天(时差
//     不是整点的时区,一小时会跨日)。
//
// 每一段三样:
//   - 未平仓量:一条线。1d 用 10 分钟一格的读数;7d、30d 用每小时最后一个读数,画在这一小时
//     最后一格上(不晚于现在),和 /oi 的走势图一样。段里最后一个读数是提示框里的数。
//   - 成交:段里各小时加起来。
//   - 大单:段里各小时的主动买入、主动卖出各自加起来;净买入 = 买 − 卖。
// 成交和大单各记 read(有读数的小时)、span(本站开始记这一样以后、到现在为止该有的小时)、
// before(开始记以前的小时)、short(有读数但本身只读到一部分的小时:没走完的这一小时、快照
// 缺了一截、大单没读全)。有读数而 read < span、before > 0 或 short > 0 是下限,画浅;read 是 0
// 不画柱(span 也是 0 是还没开始记,不是没读到)。三样都开始记了、整段一样都没有,垫灰底。

export const TREND_RANGES = ["1d", "7d", "30d"] as const;
export type TrendRange = (typeof TREND_RANGES)[number];

const HOUR = 3600;
const SLOT = 600;

/** 默认看哪一档:平常是近 7 天;刚开始记录(不满 3 天)时是近 24 小时(同 /oi、/flow)。 */
export function defaultTrendRange(
  since: number | null,
  nowSec: number,
): TrendRange {
  return since == null || nowSec - since < SHORT_HISTORY_SEC ? "1d" : "7d";
}

/** 三样里最早开始记的那一刻;一样都没有是 null。 */
export function trendSince(d: Pick<SiteTrend, "since">): number | null {
  const v = [d.since.oi, d.since.vol, d.since.whale].filter(
    (x): x is number => x != null,
  );
  return v.length === 0 ? null : Math.min(...v);
}

export interface Coverage {
  read: number;
  span: number;
  before: number;
  short: number;
}

/** 这一段的数是下限(只记到一部分)。 */
export const lowerBound = (c: Coverage): boolean =>
  c.read > 0 && (c.read < c.span || c.before > 0 || c.short > 0);

export interface TrendSlot extends Slot {
  /** 现在就在这一段里。 */
  open: boolean;
  /** 这一段里最后一个未平仓量读数;没有是 null。 */
  oi: TimePoint | null;
  vol: Coverage & { value: number | null };
  whale: Coverage & { buy: number | null; sell: number | null };
}

export interface TrendModel {
  range: TrendRange;
  unit: "hour" | "day";
  /** 横轴从哪到哪(unix 秒)。 */
  from: number;
  to: number;
  slots: TrendSlot[];
  /** 未平仓量的线;null 把线断开。 */
  oiLine: (TimePoint | null)[];
}

/** 一份对齐的读数里 [from, to) 的点,没读数的格断开(连着的缺口只留一个)。 */
function lineOf(
  s: TrendSeries,
  from: number,
  to: number,
  at: (t: number) => number,
): (TimePoint | null)[] {
  const out: (TimePoint | null)[] = [];
  s.values.forEach((v, i) => {
    const t = at(s.t0 + i * s.step);
    if (t < from || t >= to) return;
    if (v == null) {
      if (out.length > 0 && out[out.length - 1] != null) out.push(null);
      return;
    }
    out.push({ t, v });
  });
  while (out.length > 0 && out[out.length - 1] == null) out.pop();
  return out;
}

interface HourCell {
  vol: number | null;
  volShort: boolean;
  buy: number | null;
  sell: number | null;
  whaleShort: boolean;
}

export function trendModel(
  d: SiteTrend,
  range: TrendRange,
  days: LocalDays,
): TrendModel {
  const { nowSec, hours: h } = d;
  const hourNow = Math.floor(nowSec / HOUR) * HOUR;
  const slotNow = Math.floor(nowSec / SLOT) * SLOT;
  const volShort = new Set(h.volPartial);
  const whaleShort = new Set(h.whalePartial);
  const cell = (hour: number): HourCell | null => {
    const i = (hour - h.t0) / HOUR;
    if (!Number.isInteger(i) || i < 0 || i >= h.vol.length) return null;
    return {
      vol: h.vol[i],
      volShort: volShort.has(i),
      buy: h.buy[i],
      sell: h.sell[i],
      whaleShort: whaleShort.has(i),
    };
  };
  const sinceVol = d.since.vol;
  const sinceWhale = d.since.whale;
  const sinceAll = trendSince(d);

  let from: number;
  let to: number;
  const bounds: [number, number][] = [];
  if (range === "30d") {
    const today = days.start(nowSec);
    from = days.add(today, -29);
    to = days.add(today, 1);
    for (let t = from; t < to; t = days.add(t, 1)) {
      bounds.push([t, days.add(t, 1)]);
    }
  } else {
    const n = range === "1d" ? 24 : 168;
    to = hourNow + HOUR;
    from = to - n * HOUR;
    for (let t = from; t < to; t += HOUR) bounds.push([t, t + HOUR]);
  }

  // 未平仓量:1d 用 10 分钟的格,别的用每小时最后一个读数(画在这一小时最后一格上)。
  const oiLine =
    range === "1d"
      ? lineOf(d.oi.recent, from, to, (t) => t)
      : lineOf(d.oi.hourly, from, to, (t) =>
          Math.min(t + HOUR - SLOT, slotNow),
        );
  const oiPoints = oiLine.filter((p): p is TimePoint => p != null);

  let k = 0;
  const slots = bounds.map(([t0, t1]): TrendSlot => {
    const vol = {
      value: null as number | null,
      read: 0,
      span: 0,
      before: 0,
      short: 0,
    };
    const whale = {
      buy: null as number | null,
      sell: null as number | null,
      read: 0,
      span: 0,
      before: 0,
      short: 0,
    };
    // 段里的整点小时:开头落在 [t0, t1) 里、不晚于现在这一小时的。
    for (
      let hr = Math.ceil(t0 / HOUR) * HOUR;
      hr < t1 && hr <= hourNow;
      hr += HOUR
    ) {
      const c = cell(hr);
      if (sinceVol != null && hr >= sinceVol) vol.span++;
      else vol.before++;
      if (sinceWhale != null && hr >= sinceWhale) whale.span++;
      else whale.before++;
      if (c?.vol != null) {
        vol.value = (vol.value ?? 0) + c.vol;
        vol.read++;
        if (c.volShort) vol.short++;
      }
      if (c?.buy != null && c.sell != null) {
        whale.buy = (whale.buy ?? 0) + c.buy;
        whale.sell = (whale.sell ?? 0) + c.sell;
        whale.read++;
        if (c.whaleShort) whale.short++;
      }
    }
    // 这一段里最后一个未平仓量读数(点是按时刻排好的)。
    let oi: TimePoint | null = null;
    while (k < oiPoints.length && oiPoints[k].t < t1) {
      if (oiPoints[k].t >= t0) oi = oiPoints[k];
      k++;
    }
    const recorded = sinceAll != null && t1 > sinceAll && t0 <= nowSec;
    const missing =
      recorded &&
      oi == null &&
      vol.read === 0 &&
      whale.read === 0 &&
      vol.span + whale.span > 0;
    const open = nowSec >= t0 && nowSec < t1;
    return {
      t0,
      t1,
      partial: lowerBound(vol) || lowerBound(whale) || undefined,
      missing: missing || undefined,
      open,
      oi,
      vol,
      whale,
    };
  });

  return {
    range,
    unit: range === "30d" ? "day" : "hour",
    from,
    to,
    slots,
    oiLine,
  };
}

export interface TrendSummary {
  /** 线上第一个和最后一个读数。 */
  oiFirst: TimePoint | null;
  oiLast: TimePoint | null;
  /** 有读数的段加起来;一段都没有是 null。 */
  vol: number | null;
  buy: number | null;
  sell: number | null;
  /** 有段是下限,或者该有读数的小时有缺的:合计是下限。 */
  volLower: boolean;
  whaleLower: boolean;
}

export function trendSummary(m: TrendModel): TrendSummary {
  const pts = m.oiLine.filter((p): p is TimePoint => p != null);
  let vol: number | null = null;
  let buy: number | null = null;
  let sell: number | null = null;
  let volLower = false;
  let whaleLower = false;
  for (const s of m.slots) {
    if (s.vol.value != null) vol = (vol ?? 0) + s.vol.value;
    if (s.vol.read < s.vol.span || s.vol.short > 0) volLower = true;
    if (s.whale.buy != null && s.whale.sell != null) {
      buy = (buy ?? 0) + s.whale.buy;
      sell = (sell ?? 0) + s.whale.sell;
    }
    if (s.whale.read < s.whale.span || s.whale.short > 0) whaleLower = true;
  }
  return {
    oiFirst: pts[0] ?? null,
    oiLast: pts[pts.length - 1] ?? null,
    vol,
    buy,
    sell,
    volLower: vol != null && volLower,
    whaleLower: buy != null && whaleLower,
  };
}

/** 近 7 天的横轴写字的段:这一小时里跨过了访客时区的 0 点(写那一天的日期)。 */
export function midnightSlots(m: TrendModel, days: LocalDays): number[] {
  if (m.unit !== "hour") return [];
  const out: number[] = [];
  m.slots.forEach((s, i) => {
    if (days.start(s.t1 - 1) >= s.t0) out.push(i);
  });
  return out;
}

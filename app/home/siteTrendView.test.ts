import { describe, expect, it } from "vitest";
import type { SiteTrend } from "../../lib/siteTrend";
import type { LocalDays } from "../oi/oiView";
import {
  defaultTrendRange,
  lowerBound,
  midnightSlots,
  trendModel,
  trendSince,
  trendSummary,
} from "./siteTrendView";

const HOUR = 3600;
const DAY = 86_400;
// 2026-11-13 10:20:00 UTC:这一小时走了 20 分钟。
const NOW = Date.UTC(2026, 10, 13, 10, 20, 0) / 1000;
const H = Date.UTC(2026, 10, 13, 10, 0, 0) / 1000;

/** 固定时差的「本地日子」:offsetH 小时。 */
const daysAt = (offsetH: number): LocalDays => ({
  start: (ts) => {
    const off = offsetH * HOUR;
    return Math.floor((ts + off) / DAY) * DAY - off;
  },
  add: (d, n) => d + n * DAY,
});

/**
 * 从 hours 个小时前起记录的一份读数:每小时成交 1,000、大单买 300 卖 100,未平仓量每 10 分钟
 * 一格(值是格子离 H 的分钟数 + 1,000)、每小时收盘是那一小时最后一格。
 */
function trend(
  hours: number,
  patch: Partial<SiteTrend["hours"]> = {},
): SiteTrend {
  const t0 = H - hours * HOUR;
  const n = hours + 1;
  const recent0 = Math.max(t0, H - 23 * HOUR);
  const recentN = (NOW - 600 - recent0) / 600 + 1;
  const oiAt = (t: number) => 1000 + (t - H) / 60;
  return {
    nowSec: NOW,
    since: { oi: t0, vol: t0, whale: t0 },
    oi: {
      latest: { value: oiAt(NOW - 600), at: NOW - 600, stale: false },
      recent: {
        t0: recent0,
        step: 600,
        values: Array.from({ length: recentN }, (_, i) =>
          oiAt(recent0 + i * 600),
        ),
      },
      hourly: {
        t0,
        step: HOUR,
        values: Array.from({ length: n }, (_, i) =>
          i === n - 1 ? oiAt(NOW - 600) : oiAt(t0 + i * HOUR + 3000),
        ),
      },
    },
    hours: {
      t0,
      vol: new Array(n).fill(1000),
      volPartial: [n - 1],
      buy: new Array(n).fill(300),
      sell: new Array(n).fill(100),
      whalePartial: [n - 1],
      ...patch,
    },
  };
}

describe("defaultTrendRange / trendSince", () => {
  it("记录不满 3 天看近 24 小时,满了看近 7 天;三样里最早的算起点", () => {
    expect(defaultTrendRange(null, NOW)).toBe("1d");
    expect(defaultTrendRange(NOW - 3 * DAY + 1, NOW)).toBe("1d");
    expect(defaultTrendRange(NOW - 3 * DAY, NOW)).toBe("7d");
    expect(trendSince({ since: { oi: null, vol: null, whale: null } })).toBe(
      null,
    );
    expect(trendSince({ since: { oi: 30, vol: 20, whale: null } })).toBe(20);
  });
});

describe("trendModel:一小时一段", () => {
  it("近 24 小时:24 段到这一小时为止;线是 10 分钟的格;这一小时的柱是下限", () => {
    const m = trendModel(trend(40), "1d", daysAt(0));
    expect(m).toMatchObject({
      unit: "hour",
      from: H - 23 * HOUR,
      to: H + HOUR,
    });
    expect(m.slots).toHaveLength(24);
    const last = m.slots[23];
    expect(last).toMatchObject({ t0: H, open: true, partial: true });
    expect(last.vol).toEqual({
      value: 1000,
      read: 1,
      span: 1,
      before: 0,
      short: 1,
    });
    expect(last.whale).toMatchObject({ buy: 300, sell: 100, short: 1 });
    // 这一小时最后一个读数是 10:10 那一格。
    expect(last.oi).toEqual({ t: NOW - 600, v: 1010 });
    const prev = m.slots[22];
    expect(prev).toMatchObject({ open: false, partial: undefined });
    expect(prev.oi).toEqual({ t: H - 600, v: 990 });
    expect(m.oiLine[0]).toEqual({ t: H - 23 * HOUR, v: 1000 - 23 * 60 });
    expect(m.oiLine).toHaveLength(23 * 6 + 2);
  });

  it("本站开始记录以前的段:不算缺,也不画灰底;记录以后整段一样都没有才垫灰底", () => {
    const d = trend(5);
    // 2 小时前那一小时:成交、大单都没有,未平仓量也没有。
    d.hours.vol[3] = null;
    d.hours.buy[3] = null;
    d.hours.sell[3] = null;
    d.oi.recent.values = d.oi.recent.values.map((v, i) => {
      const t = d.oi.recent.t0 + i * 600;
      return t >= H - 2 * HOUR && t < H - HOUR ? null : v;
    });
    const m = trendModel(d, "1d", daysAt(0));
    const before = m.slots[0]; // 23 小时前:还没开始记
    expect(before.vol).toEqual({
      value: null,
      read: 0,
      span: 0,
      before: 1,
      short: 0,
    });
    expect(before.missing).toBeUndefined();
    const gap = m.slots[21]; // 2 小时前
    expect(gap.missing).toBe(true);
    expect(gap.vol).toMatchObject({ value: null, read: 0, span: 1 });
    // 线在缺口那里断开。
    expect(m.oiLine.filter((p) => p == null)).toHaveLength(1);
  });

  it("近 7 天:每小时收盘画在这一小时最后一格上(这一小时的画在现在所在的格);0 点所在的段", () => {
    const m = trendModel(trend(200), "7d", daysAt(0));
    expect(m.slots).toHaveLength(168);
    // 这一小时的收盘(10:10 那一格)画在现在所在的这一格上(和 /oi 一样)。
    expect(m.oiLine[m.oiLine.length - 1]).toEqual({ t: NOW, v: 1010 });
    expect(m.oiLine[m.oiLine.length - 2]).toEqual({
      t: H - 600,
      v: 1000 - 600 / 60,
    });
    const mids = midnightSlots(m, daysAt(0));
    expect(mids).toHaveLength(7);
    for (const i of mids) expect(m.slots[i].t0 % DAY).toBe(0);
    expect(
      midnightSlots(trendModel(trend(200), "30d", daysAt(0)), daysAt(0)),
    ).toEqual([]);
  });
});

describe("trendModel:一天一段(近 30 天)", () => {
  it("按访客时区分日子;开始记录那天和今天是下限;没有读数的日子不画柱", () => {
    // UTC+8:本地今天从 UTC 前一天 16:00 起,到现在是 19 个小时(16:00 … 10:00)。
    const days = daysAt(8);
    const m = trendModel(trend(30), "30d", days);
    expect(m.unit).toBe("day");
    expect(m.slots).toHaveLength(30);
    const today = m.slots[29];
    expect(today.t0).toBe(H - 18 * HOUR);
    expect(today).toMatchObject({ open: true, partial: true });
    expect(today.vol).toEqual({
      value: 19_000,
      read: 19,
      span: 19,
      before: 0,
      short: 1,
    });
    expect(today.whale).toMatchObject({ buy: 19 * 300, sell: 19 * 100 });
    // 昨天:本站从 30 小时前(昨天本地 12:00 … 即 UTC 04:00)起记,前面 12 个小时是记录以前。
    const yesterday = m.slots[28];
    expect(yesterday.vol).toEqual({
      value: 12_000,
      read: 12,
      span: 12,
      before: 12,
      short: 0,
    });
    expect(lowerBound(yesterday.vol)).toBe(true);
    expect(yesterday.partial).toBe(true);
    // 更早的日子:全在记录以前,没有柱、不垫灰底。
    expect(m.slots[27].vol.value).toBeNull();
    expect(m.slots[27].missing).toBeUndefined();
    // 每天最后一个未平仓量读数。
    expect(yesterday.oi?.t).toBe(today.t0 - 600);
  });
});

describe("trendSummary", () => {
  it("有读数的段加起来;有缺的、有下限的段,合计也是下限", () => {
    const full = trendSummary(trendModel(trend(40), "1d", daysAt(0)));
    expect(full).toMatchObject({
      vol: 24_000,
      buy: 24 * 300,
      sell: 24 * 100,
      // 这一小时没走完:是下限。
      volLower: true,
      whaleLower: true,
    });
    expect(full.oiFirst).toEqual({ t: H - 23 * HOUR, v: 1000 - 23 * 60 });
    expect(full.oiLast).toEqual({ t: NOW - 600, v: 1010 });

    const none = trendSummary(
      trendModel(
        trend(40, {
          vol: new Array(41).fill(null),
          volPartial: [],
          buy: new Array(41).fill(null),
          sell: new Array(41).fill(null),
          whalePartial: [],
        }),
        "1d",
        daysAt(0),
      ),
    );
    expect(none).toMatchObject({
      vol: null,
      buy: null,
      volLower: false,
      whaleLower: false,
    });
  });
});

import { describe, expect, it } from "vitest";
import type { OiGlobal, OiMarketRow, OiSeries } from "../../lib/oiBoard";
import { OI_PAGE_HOURLY_DAYS } from "../../lib/oiRules";
import { FILTER_WINDOWS } from "../../lib/siteFilterRules";
import {
  categoryOptions,
  categoryRows,
  chartModel,
  chartRanges,
  chartSummary,
  defaultChartRange,
  DEFAULT_OI_QUERY,
  DEFAULT_OI_SORT,
  marketMove,
  oiQueryEntries,
  parseOiQuery,
  readingRank,
  scopedMoves,
  searchMoves,
  totalsOf,
  windowIndex,
  type LocalDays,
} from "./oiView";

const HOUR = 3600;
const DAY = 86_400;

function row(
  cid: string,
  oi: number,
  win: [number | null, number | null][],
  category: string | null = "Sports",
): OiMarketRow {
  return {
    conditionId: cid,
    slug: null,
    title: cid,
    eventSlug: null,
    eventTitle: null,
    category,
    subcategory: null,
    outcome0: "Yes",
    price: 0.5,
    rank: 1,
    oi,
    oiAt: 0,
    win,
    dp: win.map(() => null),
    pathFrom: 0,
    path: null,
  };
}

const W4 = (
  ref: number | null,
  vol: number | null,
): [number | null, number | null][] => [
  [ref, vol],
  [ref, vol],
  [ref, vol],
  [ref, vol],
];

describe("windowIndex", () => {
  it("四档时间窗依次是 0–3", () => {
    expect(FILTER_WINDOWS.map(windowIndex)).toEqual([0, 1, 2, 3]);
  });
});

describe("marketMove", () => {
  it("增减、比例、读法", () => {
    const m = marketMove(row("a", 160_000, W4(100_000, 100_000)), 2);
    expect(m).toMatchObject({
      ref: 100_000,
      delta: 60_000,
      pct: 0.6,
      vol: 100_000,
      ratio: 0.6,
      reading: "new_money",
    });
  });

  it("成交不够 $10k:不算比例,动静够大就按方向记", () => {
    const m = marketMove(row("a", 120_000, W4(100_000, 5_000)), 0);
    expect(m.ratio).toBeNull();
    expect(m.reading).toBe("new_money");
    expect(marketMove(row("a", 105_000, W4(100_000, 5_000)), 0).reading).toBe(
      null,
    );
  });

  it("成交不知道:不判读法;没有 N 小时前的读数:什么都是 null", () => {
    const m = marketMove(row("a", 300_000, W4(100_000, null)), 1);
    expect(m.delta).toBe(200_000);
    expect(m.reading).toBeNull();
    const n = marketMove(row("a", 300_000, W4(null, 50_000)), 1);
    expect(n).toMatchObject({
      delta: null,
      pct: null,
      ratio: null,
      reading: null,
    });
    // N 小时前是 0:有增减,没有比例。
    expect(marketMove(row("a", 50_000, W4(0, 100_000)), 1).pct).toBeNull();
  });

  it("只用选中那个时间窗的一项", () => {
    const r = row("a", 200_000, [
      [190_000, 50_000],
      [150_000, 400_000],
      [100_000, null],
      [null, null],
    ]);
    expect(marketMove(r, 0).reading).toBe("mixed");
    expect(marketMove(r, 1).reading).toBe("mixed");
    expect(marketMove(r, 1).ratio).toBe(0.125);
    expect(marketMove(r, 3).delta).toBeNull();
  });
});

describe("scopedMoves / totalsOf / categoryRows", () => {
  const rows = [
    row("a", 300_000, W4(200_000, 150_000), "Sports"),
    row("b", 100_000, W4(150_000, 80_000), "Sports"),
    row("c", 500_000, W4(null, null), "Politics"),
    row("d", 100_000, W4(100_000, 2_000_000), null),
  ];

  it("品类和自选在这里筛", () => {
    const all = scopedMoves(rows, 2, { cat: null, watch: null });
    expect(all).toHaveLength(4);
    expect(
      scopedMoves(rows, 2, { cat: "Sports", watch: null }).map(
        (m) => m.row.conditionId,
      ),
    ).toEqual(["a", "b"]);
    expect(
      scopedMoves(rows, 2, { cat: "other", watch: null }).map(
        (m) => m.row.conditionId,
      ),
    ).toEqual(["d"]);
    expect(
      scopedMoves(rows, 2, { cat: null, watch: new Set(["c", "d"]) }).map(
        (m) => m.row.conditionId,
      ),
    ).toEqual(["c", "d"]);
  });

  it("合计:增减只加有 N 小时前读数的市场;读法各数各的", () => {
    const t = totalsOf(scopedMoves(rows, 2, { cat: null, watch: null }));
    expect(t).toEqual({
      markets: 4,
      oi: 1_000_000,
      matched: 3,
      ref: 450_000,
      delta: 50_000,
      readings: { new_money: 1, mixed: 0, turnover: 1, outflow: 1 },
    });
  });

  it("品类表:按未平仓量从大到小,占比是占所有列出的市场", () => {
    const cats = categoryRows(scopedMoves(rows, 2, { cat: null, watch: null }));
    expect(cats.map((c) => [c.key, c.markets, c.oi, c.share])).toEqual([
      ["Politics", 1, 500_000, 0.5],
      ["Sports", 2, 400_000, 0.4],
      ["other", 1, 100_000, 0.1],
    ]);
    expect(cats[1]).toMatchObject({ matched: 2, ref: 350_000, delta: 50_000 });
    expect(categoryOptions(rows)).toEqual([
      { key: "Politics", markets: 1 },
      { key: "Sports", markets: 2 },
      { key: "other", markets: 1 },
    ]);
  });
});

/* ---------------------------------------------------------------- 走势图 */

// 2026-11-11 14:23:20 UTC。
const NOW = Date.UTC(2026, 10, 11, 14, 23, 20) / 1000;
const HOUR_NOW = Math.floor(NOW / HOUR) * HOUR;
const SLOT_NOW = Math.floor(NOW / 600) * 600;
const DAY_NOW = Math.floor(NOW / DAY) * DAY;

/** 固定时差的「本地日子」:offsetH 小时(可以是半小时)。 */
const daysAt = (offsetH: number): LocalDays => ({
  start: (ts) => {
    const off = offsetH * HOUR;
    return Math.floor((ts + off) / DAY) * DAY - off;
  },
  add: (d, n) => d + n * DAY,
});

function series(
  t0: number,
  step: number,
  oi: (number | null)[],
  pusd?: (number | null)[],
): OiSeries {
  return { t0, step, oi, pusd: pusd ?? oi.map(() => null) };
}

function globalOf(p: Partial<OiGlobal>): OiGlobal {
  return {
    since: null,
    oi: null,
    pusd: null,
    changes: [],
    recent: series(SLOT_NOW + 600, 600, []),
    hourly: series(HOUR_NOW + HOUR, HOUR, []),
    daily: series(DAY_NOW + DAY, DAY, []),
    ...p,
  };
}

describe("chartRanges", () => {
  it("「全部」等读数超过小时那一份的天数以后才有", () => {
    expect(chartRanges(null, NOW)).toEqual(["1d", "7d", "30d"]);
    expect(chartRanges(NOW - 3 * DAY, NOW)).toEqual(["1d", "7d", "30d"]);
    expect(chartRanges(NOW - OI_PAGE_HOURLY_DAYS * DAY - 1, NOW)).toEqual([
      "1d",
      "7d",
      "30d",
      "all",
    ]);
  });
});

describe("defaultChartRange", () => {
  it("记录不满 3 天(或还没有读数)默认近 24 小时,满了以后近 7 天", () => {
    expect(defaultChartRange(null, NOW)).toBe("1d");
    expect(defaultChartRange(NOW - 5 * HOUR, NOW)).toBe("1d");
    expect(defaultChartRange(NOW - 3 * DAY + 1, NOW)).toBe("1d");
    expect(defaultChartRange(NOW - 3 * DAY, NOW)).toBe("7d");
    expect(defaultChartRange(NOW - 40 * DAY, NOW)).toBe("7d");
  });
});

describe("chartModel", () => {
  it("1 天:24 个整点小时,线是 10 分钟一格,柱是每小时最后一个读数的差", () => {
    const g = globalOf({
      recent: series(SLOT_NOW - 5 * 600, 600, [100, 101, null, null, 104, 105]),
      hourly: series(HOUR_NOW - 2 * HOUR, HOUR, [90, 101, 105]),
    });
    const m = chartModel(g, "oi", "1d", NOW, daysAt(0));
    expect(m.unit).toBe("hour");
    expect(m.from).toBe(HOUR_NOW - 23 * HOUR);
    expect(m.to).toBe(HOUR_NOW + HOUR);
    expect(m.periods).toHaveLength(24);
    expect(m.line).toEqual([
      { t: SLOT_NOW - 3000, v: 100 },
      { t: SLOT_NOW - 2400, v: 101 },
      null,
      { t: SLOT_NOW - 600, v: 104 },
      { t: SLOT_NOW, v: 105 },
    ]);
    const last = m.periods[23];
    expect(last).toMatchObject({
      t0: HOUR_NOW,
      close: 105,
      prev: 101,
      change: 4,
      open: true,
    });
    expect(m.periods[22]).toMatchObject({ close: 101, prev: 90, change: 11 });
    // 再早一小时:前一小时没读数,没有柱。
    expect(m.periods[21]).toMatchObject({
      close: 90,
      prev: null,
      change: null,
    });
    expect(m.periods[20].close).toBeNull();
  });

  it("7 天:访客时区的 7 个日子;线是每小时最后一个读数,画在这一小时最后一格(不晚于现在)", () => {
    // 东八区:现在是本地 22:23,本地今天从 UTC 前一天 16:00 起。
    const days = daysAt(8);
    const today = days.start(NOW);
    expect(today).toBe(DAY_NOW - 8 * HOUR);
    const t0 = today - 2 * HOUR; // 本地昨天 22:00
    const hourly = series(t0, HOUR, [10, 11, 12, null, 14]);
    const m = chartModel(globalOf({ hourly }), "oi", "7d", NOW, days);
    expect(m.unit).toBe("day");
    expect(m.from).toBe(today - 6 * DAY);
    expect(m.to).toBe(today + DAY);
    expect(m.periods).toHaveLength(7);
    // 本地昨天最后一个读数是 23:00 那一小时的 11(画在 23:50);0 点那一小时的 12 画在
    // 00:50,算今天。
    expect(m.periods[5]).toMatchObject({ close: 11, prev: null, change: null });
    expect(m.periods[6]).toMatchObject({
      close: 14,
      prev: 11,
      change: 3,
      open: true,
    });
    expect(m.line[0]).toEqual({ t: t0 + HOUR - 600, v: 10 });
    expect(m.line[m.line.length - 1]).toEqual({
      t: Math.min(t0 + 5 * HOUR - 600, SLOT_NOW),
      v: 14,
    });
    expect(m.line.filter((p) => p == null)).toHaveLength(1);
  });

  it("时差不是整点的时区:一小时按读数画在哪一刻分日子", () => {
    const days = daysAt(5.5); // 本地 0 点是 UTC 18:30
    const today = days.start(NOW);
    // UTC 18:00 那一小时画在 18:50 = 本地 00:20,算今天。
    const t0 = today - 30 * 60 - HOUR; // UTC 17:00
    const hourly = series(t0, HOUR, [7, 8]);
    const m = chartModel(globalOf({ hourly }), "oi", "7d", NOW, days);
    expect(m.periods[5].close).toBe(7);
    expect(m.periods[6]).toMatchObject({ close: 8, prev: 7, change: 1 });
  });

  it("全部:按 UTC 日", () => {
    const daily = series(DAY_NOW - 2 * DAY, DAY, [5, null, 9], [1, 2, 3]);
    const m = chartModel(globalOf({ daily }), "pusd", "all", NOW, daysAt(8));
    expect(m.unit).toBe("utcDay");
    expect(m.from).toBe(DAY_NOW - 2 * DAY);
    expect(m.periods.map((p) => p.change)).toEqual([null, 1, 1]);
    expect(m.line).toEqual([
      { t: DAY_NOW - DAY - 600, v: 1 },
      { t: DAY_NOW - 600, v: 2 },
      { t: SLOT_NOW, v: 3 },
    ]);
    const oi = chartModel(globalOf({ daily }), "oi", "all", NOW, daysAt(8));
    expect(oi.periods.map((p) => p.change)).toEqual([null, null, null]);
  });

  it("没有读数:线是空的,每一段都没有柱", () => {
    const m = chartModel(globalOf({}), "oi", "30d", NOW, daysAt(0));
    expect(m.line).toEqual([]);
    expect(m.periods).toHaveLength(30);
    expect(m.periods.every((p) => p.change == null)).toBe(true);
  });
});

describe("chartSummary", () => {
  it("首尾差、涨跌各几段", () => {
    const g = globalOf({
      recent: series(SLOT_NOW - 600, 600, [200, 220]),
      hourly: series(HOUR_NOW - 2 * HOUR, HOUR, [210, 200, 220]),
    });
    const s = chartSummary(chartModel(g, "oi", "1d", NOW, daysAt(0)));
    expect(s.first).toEqual({ t: SLOT_NOW - 600, v: 200 });
    expect(s.change).toBe(20);
    expect(s.pct).toBeCloseTo(0.1, 6);
    expect([s.up, s.down]).toEqual([1, 1]);
    expect(
      chartSummary(chartModel(globalOf({}), "oi", "1d", NOW, daysAt(0))),
    ).toMatchObject({ first: null, change: null, pct: null, up: 0, down: 0 });
  });
});

describe("searchMoves / 地址栏", () => {
  const rows = [
    { ...row("0xabcdef01", 1, W4(null, null)), title: "Lakers vs Celtics" },
    { ...row("0x12345678", 1, W4(null, null)), title: "Fed cuts in December?" },
  ];
  const moves = rows.map((r) => marketMove(r, 0));

  it("每个词都要在标题、事件名或 slug 里;0x 开头的词也可以是 conditionId 的开头", () => {
    expect(searchMoves(moves, "").map((m) => m.row.title)).toHaveLength(2);
    expect(
      searchMoves(moves, "lakers celtics").map((m) => m.row.title),
    ).toEqual(["Lakers vs Celtics"]);
    expect(searchMoves(moves, "0x1234").map((m) => m.row.title)).toEqual([
      "Fed cuts in December?",
    ]);
    expect(searchMoves(moves, "lakers fed")).toEqual([]);
  });

  it("排序和搜索词进地址栏,默认的不写;认不出来的列名不要", () => {
    expect(oiQueryEntries(DEFAULT_OI_QUERY)).toEqual([
      ["q", null],
      ["sort", null],
      ["dir", null],
    ]);
    expect(
      oiQueryEntries({ q: " fed ", sort: { key: "oi", dir: "asc" } }),
    ).toEqual([
      ["q", "fed"],
      ["sort", "oi"],
      ["dir", "asc"],
    ]);
    expect(oiQueryEntries({ q: "", sort: DEFAULT_OI_SORT })).toEqual([
      ["q", null],
      ["sort", null],
      ["dir", null],
    ]);
    expect(parseOiQuery("?sort=ratio&dir=asc&q=fed")).toEqual({
      q: "fed",
      sort: { key: "ratio", dir: "asc" },
    });
    expect(parseOiQuery("?sort=evil")).toEqual({ q: "", sort: null });
    expect(parseOiQuery("?sort=reading").sort).toEqual({
      key: "reading",
      dir: "desc",
    });
  });

  it("ranks readings from new money down to money out, unread last", () => {
    const ranked = (["outflow", "new_money", "turnover", "mixed"] as const)
      .map((r) => [r, readingRank(r)] as const)
      .sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0))
      .map(([r]) => r);
    expect(ranked).toEqual(["new_money", "mixed", "turnover", "outflow"]);
    expect(readingRank(null)).toBeNull();
  });
});

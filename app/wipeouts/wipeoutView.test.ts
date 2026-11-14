import { describe, expect, it } from "vitest";
import type {
  WipeoutBoard,
  WipeoutMarketRow,
  WipeoutSeries,
  WipeoutTotals,
} from "../../lib/wipeoutBoard";
import { WIPEOUT_PAGE_HOURLY_DAYS } from "../../lib/wipeoutRules";
import type { LocalDays } from "../oi/oiView";
import {
  addRow,
  categoryOptions,
  categoryRows,
  categorySegments,
  segmentColor,
  costLower,
  dayStartTicks,
  defaultWipeoutRange,
  fillingFrom,
  holdersLower,
  isPartial,
  parseWipeoutQuery,
  periodCostLower,
  rowCostLower,
  rowHoldersLower,
  scopedRows,
  searchRows,
  sortOf,
  totalsOfRows,
  windowIncomplete,
  wipeoutChartModel,
  wipeoutChartRanges,
  wipeoutChartSummary,
  wipeoutQueryEntries,
} from "./wipeoutView";

const HOUR = 3600;
const DAY = 86_400;
// 2026-11-11 14:20 UTC:最近一轮记录。
const END = Date.UTC(2026, 10, 11, 14, 20, 0) / 1000;
const H14 = Date.UTC(2026, 10, 11, 14, 0, 0) / 1000;
const D11 = Date.UTC(2026, 10, 11) / 1000;

const cid = (n: number): string => "0x" + n.toString(16).padStart(64, "0");

const zero: WipeoutTotals = {
  markets: 0,
  unread: 0,
  capped: 0,
  costPartial: 0,
  holders: 0,
  shares: 0,
  cost: 0,
  costHolders: 0,
  vol: 0,
};

function row(n: number, o: Partial<WipeoutMarketRow> = {}): WipeoutMarketRow {
  return {
    conditionId: cid(n),
    closedAt: END - n * 60,
    slug: `m-${n}`,
    title: `Market ${n}?`,
    eventSlug: `e-${n}`,
    eventTitle: `Event ${n}`,
    loser: 1,
    loserName: "No",
    winnerName: "Yes",
    negRisk: false,
    vol: 200_000,
    holders: 10,
    capped: false,
    shares: 1_000,
    cost: 500,
    costHolders: 10,
    category: "Politics",
    subcategory: null,
    top: null,
    ...o,
  };
}

/** 固定时差的「本地日子」:offsetH 小时(可以是半小时)。 */
const daysAt = (offsetH: number): LocalDays => ({
  start: (ts) => {
    const off = offsetH * HOUR;
    return Math.floor((ts + off) / DAY) * DAY - off;
  },
  add: (d, n) => d + n * DAY,
});

/** 近 30 天一小时一格(到 END 所在的那一小时),fill 给几格的读数。 */
function hourly(
  fill: Record<number, Partial<Record<keyof WipeoutTotals, number>>> = {},
): WipeoutSeries {
  const n = WIPEOUT_PAGE_HOURLY_DAYS * 24;
  const t0 = H14 - (n - 1) * HOUR;
  const s: WipeoutSeries = {
    t0,
    step: HOUR,
    markets: new Array<number>(n).fill(0),
    unread: new Array<number>(n).fill(0),
    capped: new Array<number>(n).fill(0),
    costPartial: new Array<number>(n).fill(0),
    holders: new Array<number>(n).fill(0),
    cost: new Array<number>(n).fill(0),
  };
  for (const [ts, v] of Object.entries(fill)) {
    const i = (Number(ts) - t0) / HOUR;
    s.markets[i] = v.markets ?? 1;
    s.unread[i] = v.unread ?? 0;
    s.capped[i] = v.capped ?? 0;
    s.costPartial[i] = v.costPartial ?? 0;
    s.holders[i] = v.holders ?? 0;
    s.cost[i] = v.cost ?? 0;
  }
  return s;
}

type ChartBoard = Pick<
  WipeoutBoard,
  "since" | "gaps" | "cursor" | "runAt" | "end" | "hourly" | "daily"
>;

function board(o: Partial<ChartBoard> = {}): ChartBoard {
  const h = o.hourly ?? hourly();
  return {
    since: END - 10 * DAY,
    gaps: [],
    cursor: END,
    runAt: END,
    end: END,
    hourly: h,
    daily: {
      t0: D11 - 10 * DAY,
      step: DAY,
      markets: new Array<number>(11).fill(0),
      unread: new Array<number>(11).fill(0),
      capped: new Array<number>(11).fill(0),
      costPartial: new Array<number>(11).fill(0),
      holders: new Array<number>(11).fill(0),
      cost: new Array<number>(11).fill(0),
    },
    ...o,
  };
}

describe("下限", () => {
  it("人数:名单满了或者没读到;成本:再加上有人查不到成本", () => {
    expect(holdersLower(zero)).toBe(false);
    expect(costLower(zero)).toBe(false);
    expect(holdersLower({ ...zero, capped: 1 })).toBe(true);
    expect(holdersLower({ ...zero, unread: 1 })).toBe(true);
    expect(holdersLower({ ...zero, costPartial: 1 })).toBe(false);
    expect(costLower({ ...zero, costPartial: 1 })).toBe(true);
  });

  it("时间窗没记全:有一截在开始记录以前,或者碰到了缺口", () => {
    const w = { from: 0, to: 10, totals: zero, before: false, gaps: [] };
    expect(windowIncomplete(w)).toBe(false);
    expect(windowIncomplete({ ...w, before: true })).toBe(true);
    expect(windowIncomplete({ ...w, gaps: [{ from: 1, to: 2 }] })).toBe(true);
  });

  it("还在记:游标在时间窗里才给;游标在窗口开头以前给窗口开头", () => {
    const w = { from: END - DAY, to: END };
    expect(fillingFrom({ cursor: END - 600, runAt: END }, w)).toBe(END - 600);
    expect(fillingFrom({ cursor: END, runAt: END }, w)).toBeNull();
    expect(fillingFrom({ cursor: END - 2 * DAY, runAt: END }, w)).toBe(
      END - DAY,
    );
    // 没有游标(一个市场都没列到过):到最近一轮为止都算记了。
    expect(fillingFrom({ cursor: null, runAt: END - 60 }, w)).toBe(END - 60);
    expect(fillingFrom({ cursor: null, runAt: null }, w)).toBeNull();
  });

  it("一个市场:名单满了人数是下限;有人查不到成本、或者名单满了,成本是下限", () => {
    expect(rowHoldersLower(row(1))).toBe(false);
    expect(rowCostLower(row(1))).toBe(false);
    expect(rowHoldersLower(row(1, { capped: true }))).toBe(true);
    expect(rowCostLower(row(1, { capped: true }))).toBe(true);
    expect(rowCostLower(row(1, { costHolders: 9 }))).toBe(true);
    expect(rowCostLower(row(1, { holders: null, costHolders: null }))).toBe(
      false,
    );
  });
});

describe("合计", () => {
  it("和读取层同一个口径:没读到名单的只算个数", () => {
    const t = totalsOfRows([
      row(1, { capped: true, holders: 100, costHolders: 100, cost: 9_000 }),
      row(2, { costHolders: 7 }),
      row(3, {
        holders: null,
        shares: null,
        cost: null,
        costHolders: null,
        capped: false,
      }),
    ]);
    expect(t).toEqual({
      markets: 3,
      unread: 1,
      capped: 1,
      costPartial: 1,
      holders: 110,
      shares: 2_000,
      cost: 9_500,
      costHolders: 107,
      vol: 600_000,
    });
    const u = { ...zero };
    addRow(u, row(4, { vol: null }));
    expect(u.vol).toBe(0);
    expect(u.markets).toBe(1);
  });
});

describe("筛选、搜索", () => {
  const rows = [
    row(1, { category: "Politics" }),
    row(2, { category: null }),
    row(3, { category: "Sports", title: "Lakers vs Celtics" }),
  ];

  it("品类(没有品类的是「其他」)和自选", () => {
    expect(
      scopedRows(rows, { cat: "other", watch: null }).map((r) => r.slug),
    ).toEqual(["m-2"]);
    expect(
      scopedRows(rows, { cat: null, watch: new Set([cid(3), cid(1)]) }).map(
        (r) => r.slug,
      ),
    ).toEqual(["m-1", "m-3"]);
    expect(scopedRows(rows, { cat: null, watch: null })).toHaveLength(3);
  });

  it("搜标题、事件、slug,conditionId 只认 0x 开头", () => {
    expect(searchRows(rows, "lakers").map((r) => r.slug)).toEqual(["m-3"]);
    expect(searchRows(rows, "e-2").map((r) => r.slug)).toEqual(["m-2"]);
    expect(searchRows(rows, cid(1)).map((r) => r.slug)).toEqual(["m-1"]);
    expect(searchRows(rows, "  ")).toHaveLength(3);
  });
});

describe("地址栏", () => {
  it("认得的排序才收;默认按清零成本从大到小,等于默认的不写", () => {
    expect(parseWipeoutQuery("")).toEqual({ q: "", sort: null });
    expect(parseWipeoutQuery("?sort=holders&dir=asc&q=%20fed%20")).toEqual({
      q: "fed",
      sort: { key: "holders", dir: "asc" },
    });
    expect(parseWipeoutQuery("?sort=nope").sort).toBeNull();
    expect(sortOf({ q: "", sort: null })).toEqual({
      key: "cost",
      dir: "desc",
    });
    expect(wipeoutQueryEntries({ q: "", sort: null })).toEqual([
      ["q", null],
      ["sort", null],
      ["dir", null],
    ]);
    expect(
      wipeoutQueryEntries({ q: " x ", sort: { key: "cost", dir: "asc" } }),
    ).toEqual([
      ["q", "x"],
      ["sort", "cost"],
      ["dir", "asc"],
    ]);
  });
});

describe("按品类", () => {
  it("按清零成本从大到小,占全站多少;没有品类的归「其他」", () => {
    const rows = [
      row(1, { category: "Politics", cost: 100 }),
      row(2, { category: "Sports", cost: 700 }),
      row(3, { category: null, cost: 200 }),
      row(4, { category: "Sports", cost: 0, holders: 0, costHolders: 0 }),
    ];
    const site = totalsOfRows(rows);
    const cats = categoryRows(rows, site);
    expect(cats.map((c) => [c.key, c.totals.markets, c.totals.cost])).toEqual([
      ["Sports", 2, 700],
      ["other", 1, 200],
      ["Politics", 1, 100],
    ]);
    expect(cats.map((c) => c.share)).toEqual([0.7, 0.2, 0.1]);
    expect(categoryRows(rows, null)[0].share).toBeNull();
    expect(categoryRows(rows, { ...zero })[0].share).toBeNull();
    expect(categoryOptions(rows)).toEqual([
      { key: "Sports", markets: 2 },
      { key: "other", markets: 1 },
      { key: "Politics", markets: 1 },
    ]);
  });

  it("成本一样按人数、市场数,再按名字", () => {
    const cats = categoryRows(
      [
        row(1, { category: "B", cost: 0, holders: 0, costHolders: 0 }),
        row(2, { category: "A", cost: 0, holders: 0, costHolders: 0 }),
        row(3, { category: "C", cost: 0, holders: 3, costHolders: 3 }),
      ],
      null,
    );
    expect(cats.map((c) => c.key)).toEqual(["C", "A", "B"]);
  });
});

describe("走势图的区间", () => {
  it("「全部」等记录超过 30 天才有;刚开始记录(不满 3 天)默认近 24 小时", () => {
    expect(wipeoutChartRanges(board())).toEqual(["1d", "7d", "30d"]);
    const long = board();
    long.daily = {
      ...(long.daily as WipeoutSeries),
      markets: new Array<number>(31).fill(0),
    };
    expect(wipeoutChartRanges(long)).toEqual(["1d", "7d", "30d", "all"]);
    expect(wipeoutChartRanges({ daily: null })).toEqual(["1d", "7d", "30d"]);
    expect(defaultWipeoutRange({ since: null, end: END })).toBe("1d");
    expect(defaultWipeoutRange({ since: END - 2 * DAY, end: END })).toBe("1d");
    expect(defaultWipeoutRange({ since: END - 3 * DAY, end: END })).toBe("7d");
  });
});

describe("走势图", () => {
  it("还没有记录:null", () => {
    expect(
      wipeoutChartModel(
        { ...board(), hourly: null, daily: null },
        "1d",
        daysAt(0),
      ),
    ).toBeNull();
  });

  it("近 24 小时:最后一根是 end 所在的那一小时(还没过完),一小时一根", () => {
    const m = wipeoutChartModel(
      board({
        hourly: hourly({
          [H14]: { markets: 2, cost: 300, holders: 5 },
          [H14 - HOUR]: { markets: 1, cost: 100, capped: 1 },
        }),
      }),
      "1d",
      daysAt(0),
    );
    expect(m?.unit).toBe("hour");
    expect(m?.periods).toHaveLength(24);
    expect(m?.from).toBe(H14 - 23 * HOUR);
    expect(m?.to).toBe(H14 + HOUR);
    const last = m?.periods[23];
    expect(last).toMatchObject({
      t0: H14,
      markets: 2,
      cost: 300,
      holders: 5,
      open: true,
      filling: true,
    });
    expect(last && isPartial(last)).toBe(true);
    const prev = m?.periods[22];
    expect(prev).toMatchObject({ markets: 1, cost: 100, capped: 1 });
    expect(prev && isPartial(prev)).toBe(false);
    expect(prev && periodCostLower(prev)).toBe(true);
    // 记了、但是一个市场都没有:0,不是 null。
    expect(m?.periods[0]).toMatchObject({ markets: 0, cost: 0 });
  });

  it("开始记录以前的整段是 null,跨着开始那一刻的是浅的;游标以后的是浅的", () => {
    const m = wipeoutChartModel(
      board({
        since: H14 - 5 * HOUR + 1800,
        cursor: H14 - 2 * HOUR + 600,
      }),
      "1d",
      daysAt(0),
    );
    const p = m?.periods ?? [];
    expect(p[17]).toMatchObject({ t0: H14 - 6 * HOUR, markets: null });
    expect(p[18]).toMatchObject({ t0: H14 - 5 * HOUR, before: true });
    expect(isPartial(p[18])).toBe(true);
    expect(isPartial(p[19])).toBe(false);
    expect(isPartial(p[20])).toBe(false);
    // 游标在 12:10:12 点那一小时以后都可能还没记全。
    expect(p[21]).toMatchObject({ t0: H14 - 2 * HOUR, filling: true });
    expect(isPartial(p[21])).toBe(true);
  });

  it("整段在缺口里是 null;碰到缺口的是浅的", () => {
    const m = wipeoutChartModel(
      board({
        gaps: [{ from: H14 - 10 * HOUR, to: H14 - 8 * HOUR + 900 }],
      }),
      "1d",
      daysAt(0),
    );
    const p = m?.periods ?? [];
    expect(p[13]).toMatchObject({ t0: H14 - 10 * HOUR, markets: null });
    expect(p[14]).toMatchObject({ t0: H14 - 9 * HOUR, markets: null });
    expect(p[15]).toMatchObject({ t0: H14 - 8 * HOUR, gap: true });
    expect(isPartial(p[15])).toBe(true);
    expect(p[16].gap).toBe(false);
  });

  it("近 7 天:168 根;每天 0 点所在的那一小时下面写日期", () => {
    const m = wipeoutChartModel(board(), "7d", daysAt(0));
    expect(m?.periods).toHaveLength(168);
    const ticks = m ? dayStartTicks(m, daysAt(0)) : [];
    expect(ticks).toHaveLength(7);
    expect(ticks.map((i) => (m?.periods[i].t0 ?? -1) % DAY)).toEqual(
      new Array(7).fill(0),
    );
    // 时差 5.5 小时:0 点落在一小时中间,那一小时也算。
    const m2 = wipeoutChartModel(board(), "7d", daysAt(5.5));
    expect(m2 ? dayStartTicks(m2, daysAt(5.5)) : []).toHaveLength(7);
  });

  it("近 30 天:按访客时区分日子,最后一天还没过完", () => {
    const days = daysAt(8); // 本地 0 点是 UTC 16:00
    const m = wipeoutChartModel(
      board({
        hourly: hourly({
          [H14]: { markets: 1, cost: 10 }, // 本地 11-11 22:00
          [H14 - 7 * HOUR]: { markets: 2, cost: 20 }, // 本地 11-11 15:00
          [H14 - 15 * HOUR]: { markets: 4, cost: 40 }, // 本地 11-11 07:00
          [H14 - 23 * HOUR]: { markets: 8, cost: 80 }, // 本地 11-10 23:00
        }),
      }),
      "30d",
      days,
    );
    expect(m?.unit).toBe("day");
    expect(m?.periods).toHaveLength(WIPEOUT_PAGE_HOURLY_DAYS);
    const last = m?.periods[29];
    const today = days.start(END);
    expect(last).toMatchObject({ t0: today, markets: 7, cost: 70, open: true });
    expect(m?.periods[28]).toMatchObject({ markets: 8, cost: 80, open: false });
    expect(m?.to).toBe(today + DAY);
    // since 在 10 天前:更早的日子是 null。
    expect(m?.periods[0].markets).toBeNull();
  });

  it("全部:按 UTC 日,从第一条记录那一天起", () => {
    const b = board();
    const d = b.daily as WipeoutSeries;
    d.markets[10] = 3;
    d.cost[10] = 900;
    const m = wipeoutChartModel(b, "all", daysAt(0));
    expect(m?.unit).toBe("utcDay");
    expect(m?.from).toBe(D11 - 10 * DAY);
    expect(m?.to).toBe(D11 + DAY);
    expect(m?.periods[10]).toMatchObject({ markets: 3, cost: 900, open: true });
    // since 是 END − 10 天,第一天 0 点在它以前:有一截在开始记录以前。
    expect(m?.periods[0].before).toBe(true);
  });

  it("小结:加起来、最高的一段、有没有下限", () => {
    const m = wipeoutChartModel(
      board({
        cursor: END + 60,
        hourly: hourly({
          [H14 - 3 * HOUR]: { markets: 2, cost: 500, holders: 7 },
          [H14 - 2 * HOUR]: { markets: 1, cost: 900, holders: 3 },
        }),
      }),
      "1d",
      daysAt(0),
    );
    if (!m) throw new Error("no model");
    const s = wipeoutChartSummary(m);
    expect(s).toMatchObject({ markets: 3, cost: 1_400, holders: 10 });
    expect(s.peak?.t0).toBe(H14 - 2 * HOUR);
    // 最后一根还没过完:浅的,小结是下限。
    expect(s.partial).toBe(1);
    expect(s.lower).toBe(true);
    const empty = wipeoutChartSummary({ ...m, periods: [] });
    expect(empty.peak).toBeNull();
    expect(empty.lower).toBe(false);
  });
});

describe("categorySegments", () => {
  const row = (key: string, cost: number, share: number | null) => ({
    key,
    totals: { ...zero, markets: 1, cost },
    share,
  });

  it("colours the top four named categories and folds the rest with 其他", () => {
    const segs = categorySegments([
      row("Sports", 500, 0.5),
      row("other", 150, 0.15),
      row("Politics", 100, 0.1),
      row("Crypto", 90, 0.09),
      row("Economy", 80, 0.08),
      row("Tech", 50, 0.05),
      row("Weather", 30, 0.03),
    ]);
    expect(segs.map((s) => [s.keys, s.color])).toEqual([
      [["Sports"], 1],
      [["Politics"], 2],
      [["Crypto"], 3],
      [["Economy"], 4],
      [["other", "Tech", "Weather"], null],
    ]);
    expect(segs[4].cost).toBe(230);
    expect(segs[4].share).toBeCloseTo(0.23);
    expect(segmentColor(segs, "Crypto")).toBe(3);
    expect(segmentColor(segs, "Tech")).toBeNull();
    expect(segmentColor(segs, "other")).toBeNull();
  });

  it("keeps the shares of the site total, so a truncated table does not fill the bar", () => {
    const segs = categorySegments([
      row("Sports", 300, 0.3),
      row("Crypto", 100, 0.1),
    ]);
    expect(segs.reduce((a, s) => a + s.share, 0)).toBeCloseTo(0.4);
    expect(segs.every((s) => s.color != null)).toBe(true);
  });

  it("skips zero-cost categories and draws nothing without a site total", () => {
    expect(
      categorySegments([row("Sports", 0, 0), row("Crypto", 10, 1)]),
    ).toEqual([{ keys: ["Crypto"], cost: 10, share: 1, color: 1 }]);
    expect(categorySegments([row("Sports", 10, null)])).toEqual([]);
    expect(categorySegments([])).toEqual([]);
  });
});

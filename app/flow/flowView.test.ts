import { describe, expect, it } from "vitest";
import type {
  FlowBoard,
  FlowMarketRow,
  FlowQuad,
  FlowSeries,
  FlowSiteWindow,
} from "../../lib/flowBoard";
import type { BoardSmart } from "../../lib/marketsBoard";
import type { LocalDays } from "../oi/oiView";
import {
  categoryOptions,
  categoryRows,
  cumulativeNet,
  dayStartTicks,
  DEFAULT_FLOW_QUERY,
  defaultFlowRange,
  flowChartModel,
  flowChartRanges,
  flowChartSummary,
  flowMove,
  flowQueryEntries,
  holderSplit,
  isPartial,
  listedShare,
  otherRows,
  parseFlowQuery,
  scopedMoves,
  searchMoves,
  sharePct,
  sideOf,
  sortOf,
  viewMoves,
  type FlowChartPeriod,
} from "./flowView";

const HOUR = 3600;
const DAY = 86_400;
// 最近一个读全的整点小时是 2026-11-11 13:00–14:00 UTC。
const END = Date.UTC(2026, 10, 11, 14) / 1000;

const Z: FlowQuad = [0, 0, 0, 0, 0];

function row(
  cid: string,
  o: {
    category?: string | null;
    whale?: FlowQuad | null;
    smart?: FlowQuad | null;
    fresh?: FlowQuad | null;
    holdings?: BoardSmart | null;
    title?: string;
    hours?: number;
  } = {},
): FlowMarketRow {
  const hours = o.hours ?? 24;
  return {
    conditionId: cid,
    slug: `${cid}-slug`,
    title: o.title ?? cid,
    eventSlug: null,
    eventTitle: null,
    category: o.category === undefined ? "Sports" : o.category,
    subcategory: null,
    outcome0: "Yes",
    outcome1: "No",
    price: 0.5,
    rank: 1,
    negRisk: false,
    hours,
    whale: hours > 0 ? (o.whale === undefined ? Z : o.whale) : null,
    smart: hours > 0 ? (o.smart === undefined ? Z : o.smart) : null,
    fresh: hours > 0 ? (o.fresh === undefined ? Z : o.fresh) : null,
    holdings: o.holdings === undefined ? null : o.holdings,
  };
}

function site(buy: number, sell: number): FlowSiteWindow {
  return {
    hours: 24,
    read: 24,
    before: 0,
    missing: 0,
    whale: { buy, sell, fills: 10 },
    smart: { buy: 0, sell: 0, fills: 0 },
    fresh: { buy: 0, sell: 0, fills: 0 },
  };
}

interface Cell {
  read?: number;
  wb?: number;
  ws?: number;
  wf?: number;
  sb?: number;
  ss?: number;
  sf?: number;
}

function series(t0: number, step: number, cells: (Cell | null)[]): FlowSeries {
  const col = (f: (c: Cell) => number) => cells.map((c) => (c ? f(c) : 0));
  return {
    t0,
    step,
    read: col((c) => c.read ?? 1),
    whaleBuy: col((c) => c.wb ?? 0),
    whaleSell: col((c) => c.ws ?? 0),
    whaleFills: col((c) => c.wf ?? 0),
    smartBuy: col((c) => c.sb ?? 0),
    smartSell: col((c) => c.ss ?? 0),
    smartFills: col((c) => c.sf ?? 0),
    freshBuy: col(() => 0),
    freshSell: col(() => 0),
    freshFills: col(() => 0),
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

describe("份额", () => {
  it("整数百分比;两头不写成 0% 和 100%", () => {
    expect(sharePct(null)).toBe("—");
    expect(sharePct(0)).toBe("0%");
    expect(sharePct(0.004)).toBe("<1%");
    expect(sharePct(0.005)).toBe("1%");
    expect(sharePct(0.554)).toBe("55%");
    expect(sharePct(0.996)).toBe(">99%");
    expect(sharePct(1)).toBe("100%");
  });
});

describe("市场", () => {
  it("一层的四个金额折成买卖、流向两个结果和净流", () => {
    expect(sideOf([100, 20, 30, 10, 5])).toEqual({
      buy: 130,
      sell: 30,
      gross: 160,
      to0: 110,
      to1: 50,
      net: 60,
      fills: 5,
    });
    expect(sideOf(null)).toBeNull();
  });

  it("占比:两边都是 0 是 null;持仓快照没有时聪明钱那几样是 null", () => {
    const a = flowMove(
      row("a", {
        whale: [100, 20, 30, 10, 5],
        holdings: { w0: 3, usd0: 300, w1: 1, usd1: 100 },
      }),
    );
    expect(a.traded).toBe(true);
    expect(a.buyShare).toBeCloseTo(130 / 160);
    expect(a.flowShare).toBeCloseTo(110 / 160);
    expect(a.smartUsd).toBe(400);
    expect(a.smartUsdShare).toBe(0.75);
    expect(a.smartWalletShare).toBe(0.75);

    const b = flowMove(
      row("b", { holdings: { w0: 0, usd0: 0, w1: 0, usd1: 0 } }),
    );
    expect(b.traded).toBe(false);
    expect(b.buyShare).toBeNull();
    expect(b.flowShare).toBeNull();
    expect(b.smartUsd).toBe(0);
    expect(b.smartUsdShare).toBeNull();

    const c = flowMove(row("c", { hours: 0 }));
    expect(c.whale).toBeNull();
    expect(c.traded).toBe(false);
    expect(c.smartUsd).toBeNull();
    expect(c.smartWalletShare).toBeNull();
  });

  it("只有聪明钱或新钱包有成交也算这一段有成交", () => {
    expect(flowMove(row("s", { smart: [0, 0, 0, 2_500, 1] })).traded).toBe(
      true,
    );
    expect(flowMove(row("f", { fresh: [2_500, 0, 0, 0, 1] })).traded).toBe(
      true,
    );
  });

  it("品类、自选在浏览器里筛;搜索词和总表同一条", () => {
    const rows = [
      row("0xaaaa1111", { category: "Sports", title: "Lakers win" }),
      row("0xbbbb2222", { category: "Politics", title: "Election" }),
      row("0xcccc3333", { category: null, title: "Odd one" }),
    ];
    const ids = (ms: { row: FlowMarketRow }[]) =>
      ms.map((m) => m.row.conditionId);
    expect(ids(scopedMoves(rows, { cat: null, watch: null }))).toHaveLength(3);
    expect(ids(scopedMoves(rows, { cat: "Politics", watch: null }))).toEqual([
      "0xbbbb2222",
    ]);
    expect(ids(scopedMoves(rows, { cat: "other", watch: null }))).toEqual([
      "0xcccc3333",
    ]);
    expect(
      ids(scopedMoves(rows, { cat: null, watch: new Set(["0xaaaa1111"]) })),
    ).toEqual(["0xaaaa1111"]);
    const all = scopedMoves(rows, { cat: null, watch: null });
    expect(ids(searchMoves(all, "lakers"))).toEqual(["0xaaaa1111"]);
    expect(ids(searchMoves(all, "0xbbbb"))).toEqual(["0xbbbb2222"]);
    expect(ids(searchMoves(all, "  "))).toHaveLength(3);
  });

  it("资金流向只列有成交的,多空比把只有持仓的也列上", () => {
    const moves = [
      flowMove(row("t", { whale: [10, 0, 0, 0, 1] })),
      flowMove(row("h", { holdings: { w0: 1, usd0: 5, w1: 0, usd1: 0 } })),
    ];
    expect(viewMoves(moves, "flow").map((m) => m.row.conditionId)).toEqual([
      "t",
    ]);
    expect(viewMoves(moves, "ls")).toHaveLength(2);
  });
});

describe("地址栏", () => {
  it("看法、排序只认这种看法有的列;等于默认的不写", () => {
    expect(parseFlowQuery("")).toEqual(DEFAULT_FLOW_QUERY);
    const ls = parseFlowQuery("?view=ls&sort=flowShare&dir=asc&q=%20btc%20");
    expect(ls).toEqual({
      q: "btc",
      view: "ls",
      sort: { key: "flowShare", dir: "asc" },
    });
    // 资金流向那边的列,在多空比里不认。
    expect(parseFlowQuery("?view=ls&sort=net").sort).toBeNull();
    expect(parseFlowQuery("?view=bogus&sort=net").view).toBe("flow");
    expect(
      sortOf({ q: "", view: "ls", sort: { key: "net", dir: "asc" } }),
    ).toEqual({ key: "smartUsd", dir: "desc" });
    expect(flowQueryEntries(DEFAULT_FLOW_QUERY)).toEqual([
      ["q", null],
      ["view", null],
      ["sort", null],
      ["dir", null],
    ]);
    expect(flowQueryEntries(ls)).toEqual([
      ["q", "btc"],
      ["view", "ls"],
      ["sort", "flowShare"],
      ["dir", "asc"],
    ]);
    expect(
      flowQueryEntries({
        q: "",
        view: "flow",
        sort: { key: "gross", dir: "desc" },
      }),
    ).toEqual([
      ["q", null],
      ["view", null],
      ["sort", null],
      ["dir", null],
    ]);
  });
});

describe("按品类", () => {
  const moves = [
    flowMove(row("a", { category: "Sports", whale: [100, 20, 30, 10, 5] })),
    flowMove(row("b", { category: "Sports", smart: [50, 0, 0, 0, 1] })),
    flowMove(row("c", { category: "Politics", whale: [500, 0, 0, 0, 2] })),
    flowMove(
      row("d", {
        category: "Politics",
        holdings: { w0: 2, usd0: 100, w1: 1, usd1: 300 },
      }),
    ),
    flowMove(
      row("e", {
        category: null,
        hours: 0,
        holdings: { w0: 1, usd0: 10, w1: 0, usd1: 0 },
      }),
    ),
  ];

  it("只加有成交的市场;占比的分母是全站", () => {
    const rows = categoryRows(moves, site(1_000, 200));
    expect(rows.map((r) => r.key)).toEqual(["Politics", "Sports"]);
    const [pol, sports] = rows;
    expect(pol).toMatchObject({
      markets: 1,
      whale: { buy: 500, sell: 0, fills: 2 },
    });
    expect(pol.share).toBeCloseTo(500 / 1_200);
    expect(sports).toMatchObject({
      markets: 2,
      whale: { buy: 130, sell: 30, fills: 5 },
      smart: { buy: 50, sell: 0, fills: 1 },
    });
    expect(sports.share).toBeCloseTo(160 / 1_200);
    // 全站这一段没有大单:占比是 null。
    expect(categoryRows(moves, site(0, 0))[0].share).toBeNull();
  });

  it("下拉里的数是表里有几个市场(含只有持仓的),一笔都没有的品类排在后面", () => {
    expect(categoryOptions(moves)).toEqual([
      { key: "Politics", markets: 2 },
      { key: "Sports", markets: 2 },
      { key: "other", markets: 1 },
    ]);
  });

  it("没列的几份:三层都没有成交的不写", () => {
    const zero = { buy: 0, sell: 0, fills: 0 };
    const others: FlowBoard["others"] = {
      unlisted: {
        whale: { buy: 10, sell: 5, fills: 1 },
        smart: zero,
        fresh: zero,
        markets: 1,
      },
      outside: { whale: zero, smart: zero, fresh: zero, markets: null },
      short: {
        whale: zero,
        smart: { buy: 5, sell: 0, fills: 1 },
        fresh: zero,
        markets: null,
      },
    };
    const rows = otherRows(others, site(1_000, 200));
    expect(rows.map((r) => r.key)).toEqual(["unlisted", "short"]);
    expect(rows[0].share).toBeCloseTo(15 / 1_200);
    expect(rows[1].share).toBe(0);
  });

  it("表里这些市场占全站大单多少", () => {
    expect(listedShare(moves, site(1_000, 200))).toEqual({
      gross: 660,
      share: 660 / 1_200,
    });
    expect(listedShare(moves, null)).toEqual({ gross: 660, share: null });
  });
});

describe("走势图", () => {
  it("区间:「全部」等记录超过 30 天;不满 3 天默认看近 24 小时", () => {
    expect(flowChartRanges(null, null)).toEqual(["1d", "7d", "30d"]);
    expect(flowChartRanges(END - 30 * DAY, END)).toEqual(["1d", "7d", "30d"]);
    expect(flowChartRanges(END - 30 * DAY - HOUR, END)).toEqual([
      "1d",
      "7d",
      "30d",
      "all",
    ]);
    expect(defaultFlowRange(null, null)).toBe("1d");
    expect(defaultFlowRange(END - 2 * DAY, END)).toBe("1d");
    expect(defaultFlowRange(END - 3 * DAY, END)).toBe("7d");
  });

  it("还没有读全的小时:没有图", () => {
    expect(
      flowChartModel(
        { end: null, since: null, hourly: null, daily: null },
        "whale",
        "1d",
        daysAt(0),
      ),
    ).toBeNull();
  });

  // 本站从 END 往前 20 小时开始记录:近 24 小时里最早 4 个小时在那以前。
  const since = END - 20 * HOUR;
  const cells: (Cell | null)[] = Array.from({ length: 20 }, (_, i) =>
    i === 18 ? { read: 0 } : { wb: 10, ws: 4, wf: 2, sb: 1, ss: 3, sf: 1 },
  );
  cells[19] = { wb: 100, ws: 40, wf: 7, sb: 0, ss: 9, sf: 1 };
  const hourly = series(since, HOUR, cells);
  const daily = series(Date.UTC(2026, 10, 10) / 1000, DAY, [
    { read: 6, wb: 60, ws: 24 },
    { read: 13, wb: 220, ws: 88 },
  ]);
  const board = { end: END, since, hourly, daily };

  it("近 24 小时:一小时一根;开始记录以前的、没读全的都不画", () => {
    const m = flowChartModel(board, "whale", "1d", daysAt(0))!;
    expect(m.unit).toBe("hour");
    expect(m.from).toBe(END - 24 * HOUR);
    expect(m.to).toBe(END);
    expect(m.periods).toHaveLength(24);
    expect(m.periods[0]).toEqual({
      t0: END - 24 * HOUR,
      t1: END - 23 * HOUR,
      buy: null,
      sell: null,
      fills: null,
      span: 0,
      read: 0,
      before: 1,
      open: false,
    });
    expect(m.periods[4]).toMatchObject({
      buy: 10,
      sell: 4,
      fills: 2,
      span: 1,
      read: 1,
    });
    expect(m.periods[22]).toMatchObject({
      buy: null,
      span: 1,
      read: 0,
      before: 0,
    });
    expect(m.periods[23]).toMatchObject({ buy: 100, sell: 40, fills: 7 });
    expect(m.periods.some(isPartial)).toBe(false);

    const s = flowChartSummary(m);
    expect(s).toEqual({
      buy: 18 * 10 + 100,
      sell: 18 * 4 + 40,
      fills: 18 * 2 + 7,
      read: 19,
      span: 20,
      up: 19,
      down: 0,
    });
  });

  it("聪明钱那一层读自己的几列", () => {
    const m = flowChartModel(board, "smart", "1d", daysAt(0))!;
    expect(m.periods[23]).toMatchObject({ buy: 0, sell: 9, fills: 1 });
    const s = flowChartSummary(m);
    expect(s.up).toBe(0);
    expect(s.down).toBe(19);
  });

  it("近 7 天:168 根;日期写在每天 0 点所在的那一小时下面", () => {
    const m = flowChartModel(board, "whale", "7d", daysAt(8))!;
    expect(m.periods).toHaveLength(168);
    // +8 区的 0 点是 UTC 16:00。
    const ticks = dayStartTicks(m, daysAt(8));
    expect(ticks).toHaveLength(7);
    for (const i of ticks) expect(m.periods[i].t0 % DAY).toBe(16 * HOUR);
    // +5:30 区的 0 点是 UTC 18:30,落在 18 点那一小时中间。
    const half = dayStartTicks(m, daysAt(5.5));
    expect(half).toHaveLength(7);
    for (const i of half) expect(m.periods[i].t0 % DAY).toBe(18 * HOUR);
    // 按天的那几档不在这里挑。
    expect(
      dayStartTicks(
        flowChartModel(board, "whale", "30d", daysAt(8))!,
        daysAt(8),
      ),
    ).toEqual([]);
  });

  it("近 30 天:按访客时区一天一根,最后一天到最近一个读全的小时为止", () => {
    // +8 区:END(UTC 14:00)是本地 22:00。本站 UTC 11-10 18:00 开始记录,是本地 11-11 02:00。
    const m = flowChartModel(board, "whale", "30d", daysAt(8))!;
    expect(m.unit).toBe("day");
    expect(m.periods).toHaveLength(30);
    const today = Date.UTC(2026, 10, 10, 16) / 1000; // 本地 11-11 0 点
    expect(m.to).toBe(today + DAY);
    expect(m.from).toBe(today - 29 * DAY);
    const last = m.periods[29];
    expect(last).toEqual({
      t0: today,
      t1: today + DAY,
      buy: 18 * 10 + 100,
      sell: 18 * 4 + 40,
      fills: 18 * 2 + 7,
      span: 20,
      read: 19,
      before: 2,
      open: true,
    });
    expect(isPartial(last)).toBe(true);
    expect(m.periods[28]).toMatchObject({
      buy: null,
      span: 0,
      before: 24,
      read: 0,
    });
  });

  it("下限:有没读全的小时、有一截在开始记录以前、还没过完;一个小时都没读全的不画", () => {
    const p = {
      t0: 0,
      t1: DAY,
      buy: 10,
      sell: 4,
      fills: 2,
      span: 24,
      read: 24,
      before: 0,
      open: false,
    };
    expect(isPartial(p)).toBe(false);
    expect(isPartial({ ...p, read: 23 })).toBe(true);
    expect(isPartial({ ...p, span: 20, read: 20, before: 4 })).toBe(true);
    expect(isPartial({ ...p, span: 20, read: 20, open: true })).toBe(true);
    expect(
      isPartial({
        ...p,
        buy: null,
        sell: null,
        fills: null,
        read: 0,
        open: true,
      }),
    ).toBe(false);
  });

  it("全部:按 UTC 日;开始记录那一天、最后一天都是下限", () => {
    const m = flowChartModel(board, "whale", "all", daysAt(8))!;
    expect(m.unit).toBe("utcDay");
    const d10 = Date.UTC(2026, 10, 10) / 1000;
    expect(m.from).toBe(d10);
    expect(m.to).toBe(d10 + 2 * DAY);
    expect(m.periods[0]).toEqual({
      t0: d10,
      t1: d10 + DAY,
      buy: 60,
      sell: 24,
      fills: 0,
      span: 6,
      read: 6,
      before: 18,
      open: false,
    });
    expect(m.periods[1]).toMatchObject({
      span: 14,
      read: 13,
      before: 0,
      open: true,
    });
    expect(m.periods.map(isPartial)).toEqual([true, true]);
  });
});

describe("前 100 名持有人", () => {
  it("按结果的序号挑两边;一边都对不上是 null", () => {
    const side = (i: number | null, v: number, n: number, capped = false) => ({
      outcomeIndex: i,
      listedValueUsd: v,
      listedCount: n,
      capped,
    });
    expect(
      holderSplit({
        sides: [side(1, 200, 40), side(0, 600, 100, true)],
        fetchedAt: 123,
      }),
    ).toEqual({ v0: 600, v1: 200, n0: 100, n1: 40, capped: true, at: 123 });
    expect(holderSplit({ sides: [side(0, 50, 3)] })).toEqual({
      v0: 50,
      v1: 0,
      n0: 3,
      n1: 0,
      capped: false,
      at: 0,
    });
    expect(holderSplit({ sides: [side(null, 50, 3)] })).toBeNull();
    expect(holderSplit({})).toBeNull();
  });
});

describe("cumulativeNet", () => {
  const per = (
    t0: number,
    buy: number | null,
    sell: number | null,
  ): FlowChartPeriod => ({
    t0,
    t1: t0 + 3600,
    buy,
    sell,
    fills: buy == null ? null : 1,
    span: 1,
    read: buy == null ? 0 : 1,
    before: 0,
    open: false,
  });

  it("从第一段起一路加买入减卖出,点在段的正中;没读数的段断开,后面接着加", () => {
    expect(
      cumulativeNet([
        per(0, 100, 40),
        per(3600, 10, 50),
        per(7200, null, null),
        per(10_800, 5, 0),
      ]),
    ).toEqual([
      { t: 1800, v: 60 },
      { t: 5400, v: 20 },
      null,
      { t: 12_600, v: 25 },
    ]);
  });
});

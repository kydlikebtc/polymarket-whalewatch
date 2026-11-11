import { describe, expect, it } from "vitest";
import type { BoardRow } from "../../lib/marketsBoard";
import { FILTER_WINDOWS, type FilterWindow } from "../../lib/siteFilterRules";
import {
  EMPTY_PREFS,
  visibleKeys,
  type ColumnChoice,
} from "../table/tableModel";
import {
  ALL_SCOPE,
  baseRows,
  boardTotals,
  CAT_OTHER,
  categoryOptions,
  DEFAULT_FILTERS,
  DEFAULT_QUERY,
  filterRows,
  groupEvents,
  marketsQueryEntries,
  parseMarketsQuery,
  queryTokens,
  WINDOW_CHANGE_COLUMN,
} from "./marketsView";

const cid = (k: number): string => "0x" + k.toString(16).padStart(64, "0");

function row(k: number, over: Partial<BoardRow> = {}): BoardRow {
  return {
    conditionId: cid(k),
    marketId: k,
    rank: k,
    slug: `market-${k}`,
    title: `Market ${k}?`,
    eventSlug: `event-${k}`,
    eventTitle: `Event ${k}`,
    category: "Politics",
    subcategory: null,
    outcome0: "Yes",
    outcome1: "No",
    price: 0.4,
    spread: 0.01,
    ch1h: 0,
    ch24h: 0,
    ch7d: 0,
    ch5m: null,
    ch30m: null,
    ch4h: null,
    vol24: 50_000,
    vol1w: 200_000,
    volTotal: 1_000_000,
    liq: 20_000,
    eventOi: null,
    eventVol24: null,
    oi: null,
    oiAt: null,
    oiCh1h: null,
    oiCh4h: null,
    oiCh24h: null,
    flowNet: null,
    flowGross: null,
    flowN: null,
    flowHours: 0,
    quiet1h: null,
    quiet24h: null,
    smart: null,
    endTs: null,
    startTs: null,
    negRisk: false,
    shortWindow: false,
    sports: false,
    umaStatus: null,
    sparkFrom: 0,
    spark: null,
    ...over,
  };
}

const ids = (rows: { conditionId: string }[]): string[] =>
  rows.map((r) => r.conditionId);

describe("默认藏起来的两类行", () => {
  const rows = [
    row(1),
    row(2, { vol24: 999 }),
    row(3, { vol24: null }),
    row(4, { shortWindow: true, marketId: null }),
    row(5, { vol24: 1000 }),
  ];

  it("默认不显示 24h 成交不到 $1k 的、没有成交读数的,和短周期盘", () => {
    expect(ids(baseRows(rows, DEFAULT_FILTERS))).toEqual([cid(1), cid(5)]);
  });

  it("两个开关各管各的", () => {
    expect(ids(baseRows(rows, { thin: true, short: false }))).toEqual([
      cid(1),
      cid(2),
      cid(3),
      cid(5),
    ]);
    expect(ids(baseRows(rows, { thin: false, short: true }))).toEqual([
      cid(1),
      cid(4),
      cid(5),
    ]);
  });
});

describe("filterRows", () => {
  const rows = [
    row(1, {
      title: "Will the Fed cut rates in December?",
      category: "Economy",
    }),
    row(2, {
      title: "Lakers vs Celtics",
      category: "Sports",
      eventSlug: "nba-lal-bos",
    }),
    row(3, { title: "Bitcoin above $120k?", category: null }),
  ];
  const inCat = (cat: string | null) => ({ cat, watch: null });

  it("品类(全局筛选的):按 gamma 的名字;没有品类的归「其他」", () => {
    expect(ids(filterRows(rows, DEFAULT_FILTERS, inCat("Sports")))).toEqual([
      cid(2),
    ]);
    expect(ids(filterRows(rows, DEFAULT_FILTERS, inCat(CAT_OTHER)))).toEqual([
      cid(3),
    ]);
    expect(filterRows(rows, DEFAULT_FILTERS, inCat("Nope"))).toEqual([]);
    // 不给就是全部品类、不按自选筛。
    expect(ids(filterRows(rows, DEFAULT_FILTERS))).toEqual([
      cid(1),
      cid(2),
      cid(3),
    ]);
    expect(ids(filterRows(rows, DEFAULT_FILTERS, ALL_SCOPE))).toEqual([
      cid(1),
      cid(2),
      cid(3),
    ]);
  });

  it("搜索:不分大小写,每个词都要出现;标题、事件名、slug、市场 id 都算", () => {
    const q = (s: string) =>
      ids(filterRows(rows, { ...DEFAULT_FILTERS, q: s }));
    expect(q("fed CUT")).toEqual([cid(1)]);
    expect(q("fed lakers")).toEqual([]);
    expect(q("nba-lal")).toEqual([cid(2)]);
    expect(q("event 3")).toEqual([cid(3)]);
    expect(q(cid(2))).toEqual([cid(2)]);
    expect(q(cid(2).toUpperCase().replace("0X", "0x"))).toEqual([cid(2)]);
    expect(q("   ")).toEqual([cid(1), cid(2), cid(3)]);
    expect(queryTokens("  Fed   CUT ")).toEqual(["fed", "cut"]);
  });

  it("市场 id 不当普通文字搜:「fed」不会带出 id 里碰巧有这三个字母的市场;0x 开头的半截按开头找", () => {
    const withFedInId = "0x" + "fed".padStart(64, "0");
    const more = [
      ...rows,
      {
        ...rows[1],
        conditionId: withFedInId,
        slug: "nba-okc",
        title: "Thunder",
      },
    ];
    const q = (s: string) =>
      ids(filterRows(more, { ...DEFAULT_FILTERS, q: s }));
    expect(q("fed")).toEqual([cid(1)]);
    expect(q("0x0000")).toEqual([cid(1), cid(2), cid(3), withFedInId]);
    expect(q("0x0000 thunder")).toEqual([withFedInId]);
    // 不到 4 位的半截不算(「0x0」能配上一大半市场)。
    expect(q("0x0")).toEqual([]);
    // 开头才算,中间的不算。
    expect(q("0x0fed")).toEqual([]);
  });

  it("只看自选(全局筛选的):给了自选就只留里面的;和品类、搜索词叠着筛", () => {
    const watching = (list: string[], cat: string | null = null) => ({
      cat,
      watch: new Set(list),
    });
    expect(
      ids(filterRows(rows, DEFAULT_FILTERS, watching([cid(3), cid(2)]))),
    ).toEqual([cid(2), cid(3)]);
    expect(filterRows(rows, DEFAULT_FILTERS, watching([]))).toEqual([]);
    expect(
      ids(
        filterRows(rows, DEFAULT_FILTERS, watching([cid(3), cid(2)], "Sports")),
      ),
    ).toEqual([cid(2)]);
    expect(
      ids(
        filterRows(
          rows,
          { ...DEFAULT_FILTERS, q: "bitcoin" },
          watching([cid(3), cid(2)]),
        ),
      ),
    ).toEqual([cid(3)]);
  });
});

describe("categoryOptions", () => {
  it("按 24h 成交从大到小;计数跟着默认筛选走,不跟搜索词", () => {
    const rows = [
      row(1, { category: "Sports", vol24: 10_000 }),
      row(2, { category: "Sports", vol24: 30_000 }),
      row(3, { category: "Politics", vol24: 90_000 }),
      row(4, { category: null, vol24: 5000 }),
      row(5, { category: "Crypto", vol24: 500 }),
    ];
    expect(categoryOptions(rows, DEFAULT_FILTERS)).toEqual([
      { key: "Politics", markets: 1, vol24: 90_000 },
      { key: "Sports", markets: 2, vol24: 40_000 },
      { key: CAT_OTHER, markets: 1, vol24: 5000 },
    ]);
    expect(
      categoryOptions(rows, { thin: true, short: false }).map((o) => o.key),
    ).toEqual(["Politics", "Sports", CAT_OTHER, "Crypto"]);
  });
});

describe("boardTotals", () => {
  it("只加有读数的行;一行读数都没有的合计是 null,不是 0", () => {
    const t = boardTotals([
      row(1, {
        vol24: 10_000,
        liq: 4000,
        oi: 50_000,
        flowGross: 8000,
        flowN: 3,
      }),
      row(2, { vol24: 5000, liq: null, oi: null, flowGross: 0, flowN: 0 }),
      row(3, { vol24: null, liq: 1000 }),
    ]);
    expect(t).toMatchObject({
      markets: 3,
      vol24: 15_000,
      liq: 5000,
      oi: 50_000,
      oiMarkets: 1,
      flowGross: 8000,
      flowN: 3,
      flowMarkets: 2,
    });
    expect(boardTotals([row(1, { vol24: null, liq: null })])).toMatchObject({
      vol24: null,
      liq: null,
      oi: null,
      flowGross: null,
      flowN: null,
    });
    expect(boardTotals([])).toMatchObject({ markets: 0, vol24: null });
  });

  it("未平仓量合计不算负风险盘:它的读数会跟着价格动", () => {
    const t = boardTotals([
      row(1, { oi: 50_000 }),
      row(2, { oi: 900_000, negRisk: true }),
      row(3, { oi: 20_000 }),
    ]);
    expect(t).toMatchObject({ oi: 70_000, oiMarkets: 2 });
    expect(boardTotals([row(2, { oi: 900_000, negRisk: true })])).toMatchObject(
      { oi: null, oiMarkets: 0 },
    );
  });

  it("涨跌家数:±0.5¢ 以内算持平,没有变化读数的不计", () => {
    const t = boardTotals([
      row(1, { ch24h: 0.02 }),
      row(2, { ch24h: 0.006 }),
      row(3, { ch24h: 0.005 }),
      row(4, { ch24h: -0.004 }),
      row(5, { ch24h: -0.3 }),
      row(6, { ch24h: null }),
    ]);
    expect([t.up, t.down, t.flat]).toEqual([2, 1, 2]);
  });
});

describe("groupEvents", () => {
  it("一行一个事件:表内合计、gamma 的事件数、领头市场、最早的截止时间", () => {
    const events = groupEvents([
      row(1, {
        eventSlug: "election",
        eventTitle: "Election 2028",
        vol24: 10_000,
        liq: 1000,
        eventOi: 900_000,
        eventVol24: 70_000,
        endTs: 2000,
      }),
      row(2, {
        eventSlug: "election",
        eventTitle: "Election 2028",
        vol24: 40_000,
        liq: null,
        flowGross: 5000,
        endTs: 1500,
      }),
      row(3, {
        eventSlug: "nba",
        eventTitle: "NBA Finals",
        vol24: 7000,
        endTs: null,
      }),
      row(4, {
        eventSlug: "election",
        eventTitle: "Election 2028",
        vol24: null,
        liq: null,
        endTs: null,
      }),
    ]);
    expect(events.map((e) => e.key)).toEqual(["election", "nba"]);
    expect(events[0]).toMatchObject({
      eventSlug: "election",
      title: "Election 2028",
      markets: 3,
      vol24: 50_000,
      liq: 1000,
      flowGross: 5000,
      eventOi: 900_000,
      eventVol24: 70_000,
      endTs: 1500,
    });
    expect(events[0].lead.conditionId).toBe(cid(2));
    expect(events[1]).toMatchObject({ markets: 1, vol24: 7000, endTs: null });
  });

  it("没有事件的市场自己算一行,标题用市场名", () => {
    const [e] = groupEvents([
      row(9, { eventSlug: null, eventTitle: null, title: "Solo market?" }),
    ]);
    expect(e).toMatchObject({
      key: cid(9),
      eventSlug: null,
      title: "Solo market?",
      markets: 1,
    });
  });
});

describe("URL 状态", () => {
  const keys = (view: string): string[] =>
    view === "event" ? ["vol24", "markets"] : ["vol24", "ch24h", "oi"];

  it("干净的地址就是默认;默认的参数不写回去", () => {
    expect(parseMarketsQuery("", keys)).toEqual(DEFAULT_QUERY);
    expect(marketsQueryEntries(DEFAULT_QUERY).every(([, v]) => v == null)).toBe(
      true,
    );
  });

  it("读回写出去的那一份", () => {
    const q = {
      view: "event" as const,
      sort: { key: "markets", dir: "asc" as const },
      q: "lakers",
      thin: true,
      short: true,
    };
    const qs = new URLSearchParams(
      marketsQueryEntries(q).filter((e): e is [string, string] => e[1] != null),
    ).toString();
    expect(parseMarketsQuery(`?${qs}`, keys)).toEqual(q);
  });

  it("认不出来的参数回到默认", () => {
    const q = parseMarketsQuery(
      "?view=grid&sort=nope&dir=sideways&thin=yes&short=true",
      keys,
    );
    expect(q).toEqual(DEFAULT_QUERY);
    // 排序列要在当前视图里:oi 只在市场视图能排
    expect(parseMarketsQuery("?view=event&sort=oi", keys).sort).toBeNull();
    expect(parseMarketsQuery("?sort=oi", keys).sort).toEqual({
      key: "oi",
      dir: "desc",
    });
    expect(parseMarketsQuery(`?q=${"x".repeat(200)}`, keys).q).toHaveLength(80);
  });

  it("全局筛选的四样不归这一页读写:地址栏里有也不进 MarketsQuery", () => {
    const q = parseMarketsQuery(
      "?cat=Sports&win=4h&min=10000&watch=1&q=fed",
      keys,
    );
    expect(q).toEqual({ ...DEFAULT_QUERY, q: "fed" });
    expect(marketsQueryEntries(q).map(([k]) => k)).toEqual([
      "view",
      "q",
      "sort",
      "dir",
      "thin",
      "short",
    ]);
  });
});

describe("所选时间窗的涨跌列", () => {
  // 和 marketColumns.tsx 里那几列的写法一样:时间窗对着的那一列换成默认显示。
  const cols = (win: FilterWindow): ColumnChoice[] => {
    const k = WINDOW_CHANGE_COLUMN[win];
    return [
      { key: "title", locked: true },
      { key: "ch1h", minor: k !== "ch1h" },
      { key: "ch4h", defaultHidden: k !== "ch4h" },
      { key: "ch24h" },
      { key: "ch7d", minor: k !== "ch7d" },
    ];
  };

  it("四个时间窗各对着一列,互不相同", () => {
    const keys = FILTER_WINDOWS.map((w) => WINDOW_CHANGE_COLUMN[w]);
    expect(keys).toEqual(["ch1h", "ch4h", "ch24h", "ch7d"]);
    expect(new Set(keys).size).toBe(FILTER_WINDOWS.length);
  });

  it("宽屏:4h 那一列只在时间窗是 4h 的时候默认显示", () => {
    expect(visibleKeys(cols("24h"), EMPTY_PREFS)).toEqual([
      "title",
      "ch1h",
      "ch24h",
      "ch7d",
    ]);
    expect(visibleKeys(cols("4h"), EMPTY_PREFS)).toEqual([
      "title",
      "ch1h",
      "ch4h",
      "ch24h",
      "ch7d",
    ]);
  });

  it("手机卡片:平时只放 24h 的涨跌,选了哪个时间窗多放哪一项", () => {
    expect(visibleKeys(cols("24h"), EMPTY_PREFS, true)).toEqual([
      "title",
      "ch24h",
    ]);
    expect(visibleKeys(cols("1h"), EMPTY_PREFS, true)).toEqual([
      "title",
      "ch1h",
      "ch24h",
    ]);
    expect(visibleKeys(cols("4h"), EMPTY_PREFS, true)).toEqual([
      "title",
      "ch4h",
      "ch24h",
    ]);
    expect(visibleKeys(cols("7d"), EMPTY_PREFS, true)).toEqual([
      "title",
      "ch24h",
      "ch7d",
    ]);
  });

  it("只是换了默认:访客自己藏过的还藏着,自己勾过的换了时间窗还在", () => {
    expect(
      visibleKeys(cols("4h"), { shown: [], hidden: ["ch4h"] }),
    ).not.toContain("ch4h");
    expect(visibleKeys(cols("24h"), { shown: ["ch4h"], hidden: [] })).toContain(
      "ch4h",
    );
  });
});

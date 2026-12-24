import { describe, expect, it } from "vitest";
import {
  ALL_MARKETS,
  buildBoardLists,
  buildCalendar,
  endingByHour,
  buildMovers,
  categoryCounts,
  inScope,
  isDefaultRow,
  isNewListing,
  rankMovers,
  rankSurge,
  rowChange,
  surgeRankable,
  surgeRatio,
} from "./boardLists";
import type { BoardRow, MarketsBoard } from "./marketsBoard";
import {
  BOARD_THIN_VOL24_USD,
  CALENDAR_DISPUTED_SHOWN,
  CALENDAR_ITEMS,
  CALENDAR_WINDOW_SEC,
  HOME_TOP_ROWS,
  MOVER_WINDOWS,
  MOVERS_PER_WINDOW,
  SURGE_MIN_VOL24_USD,
  SURGE_ROWS,
} from "./overviewRules";

const NOW = 1_800_000_000;

let seq = 0;
/** 一行总表:默认是一个会显示的普通市场,价格 40¢,什么涨跌都没有读数。 */
const row = (over: Partial<BoardRow> = {}): BoardRow =>
  ({
    conditionId: `0x${(++seq).toString(16).padStart(4, "0")}`,
    title: "Title?",
    eventSlug: null,
    eventTitle: null,
    category: "Politics",
    subcategory: null,
    outcome0: "Yes",
    price: 0.4,
    ch5m: null,
    ch30m: null,
    ch1h: null,
    ch4h: null,
    ch24h: null,
    ch7d: null,
    vol24: 50_000,
    vol1w: 140_000,
    volTotal: 1_000_000,
    eventOi: null,
    eventVol24: null,
    quiet1h: null,
    quiet24h: null,
    endTs: null,
    startTs: null,
    shortWindow: false,
    sports: false,
    umaStatus: null,
    ...over,
  }) as BoardRow;

const REFS = { "5m": NOW - 360, "30m": NOW - 1860, "4h": NOW - 14_460 };
const head = (
  over: Partial<Pick<MarketsBoard, "asOf" | "priceRefs">> = {},
) => ({
  asOf: NOW - 60,
  priceRefs: REFS,
  ...over,
});
const ids = (xs: { conditionId: string }[]): string[] =>
  xs.map((x) => x.conditionId);

describe("哪些市场算数", () => {
  it("默认会显示的:不是短周期盘、24h 成交够 $1k", () => {
    expect(isDefaultRow(row({ vol24: BOARD_THIN_VOL24_USD }))).toBe(true);
    expect(isDefaultRow(row({ vol24: BOARD_THIN_VOL24_USD - 1 }))).toBe(false);
    expect(isDefaultRow(row({ vol24: null }))).toBe(false);
    expect(isDefaultRow(row({ shortWindow: true }))).toBe(false);
  });

  it("品类和自选:两样都要对上;没给就不筛", () => {
    const a = row({ conditionId: "0xa", category: "Sports" });
    const b = row({ conditionId: "0xb", category: null });
    expect(inScope(a, ALL_MARKETS)).toBe(true);
    expect(inScope(b, ALL_MARKETS)).toBe(true);
    expect(inScope(a, { cat: "Sports" })).toBe(true);
    expect(inScope(b, { cat: "Sports" })).toBe(false);
    expect(inScope(b, { cat: "other" })).toBe(true);
    expect(inScope(a, { cat: null, watch: new Set(["0xa"]) })).toBe(true);
    expect(inScope(b, { cat: null, watch: new Set(["0xa"]) })).toBe(false);
    expect(inScope(a, { cat: "Politics", watch: new Set(["0xa"]) })).toBe(
      false,
    );
    // 空的自选是「一个都不要」,不是「不筛」。
    expect(inScope(a, { cat: null, watch: new Set() })).toBe(false);
  });

  it("筛选条的品类下拉:按品类数,24h 成交大的在前;没有品类的归「其他」", () => {
    const rows = [
      row({ category: "Sports", vol24: 3000 }),
      row({ category: "Politics", vol24: 9000 }),
      row({ category: "Sports", vol24: 7000.4 }),
      row({ category: null, vol24: 2000 }),
      row({ category: "Crypto", vol24: null }),
    ];
    expect(categoryCounts(rows)).toEqual([
      { key: "Sports", markets: 2, vol24: 10_000.4 },
      { key: "Politics", markets: 1, vol24: 9000 },
      { key: "other", markets: 1, vol24: 2000 },
      { key: "Crypto", markets: 1, vol24: 0 },
    ]);
    expect(categoryCounts([])).toEqual([]);
  });

  it("品类下拉:成交一样大按名字排,顺序不随行的先后变", () => {
    const a = row({ category: "Tech", vol24: 5000 });
    const b = row({ category: "Economy", vol24: 5000 });
    expect(categoryCounts([a, b]).map((c) => c.key)).toEqual([
      "Economy",
      "Tech",
    ]);
    expect(categoryCounts([b, a]).map((c) => c.key)).toEqual([
      "Economy",
      "Tech",
    ]);
  });
});

describe("异动榜", () => {
  it("每个时间窗读自己那一列", () => {
    const r = row({
      ch5m: 0.01,
      ch30m: 0.02,
      ch1h: 0.03,
      ch4h: 0.04,
      ch24h: 0.05,
      ch7d: 0.06,
    });
    expect(MOVER_WINDOWS.map((w) => rowChange(r, w))).toEqual([
      0.01, 0.02, 0.03, 0.04, 0.05, 0.06,
    ]);
  });

  it("按变化幅度从大到小,涨跌都算;±0.5¢ 以内和没有读数的不上榜", () => {
    const pool = [
      row({ conditionId: "0xup", ch4h: 0.04 }),
      row({ conditionId: "0xdown", ch4h: -0.09 }),
      row({ conditionId: "0xflat", ch4h: 0.005 }),
      row({ conditionId: "0xnone", ch4h: null }),
      row({ conditionId: "0xnoprice", ch4h: 0.5, price: null }),
      row({ conditionId: "0xsmall", ch4h: -0.006 }),
    ];
    const out = rankMovers(pool, "4h");
    expect(ids(out)).toEqual(["0xdown", "0xup", "0xsmall"]);
    expect(out[0]).toEqual({
      conditionId: "0xdown",
      title: "Title?",
      eventSlug: null,
      eventTitle: null,
      category: "Politics",
      subcategory: null,
      outcome0: "Yes",
      price: 0.4,
      ch: -0.09,
      vol24: 50_000,
      quiet: null,
    });
  });

  it("现价走到 5¢ 以下或 95¢ 以上的不排,同一场比赛只留变得最多的一个", () => {
    const pool = [
      row({ conditionId: "0xwon", ch24h: 0.93, price: 0.9995 }),
      row({ conditionId: "0xlost", ch24h: -0.6, price: 0.04 }),
      row({ conditionId: "0xlow", ch24h: -0.3, price: 0.05 }),
      row({ conditionId: "0xhigh", ch24h: 0.2, price: 0.95 }),
      row({ conditionId: "0xml", ch24h: 0.1, eventSlug: "nba-a-b-2026-12-24" }),
      row({
        conditionId: "0xou",
        ch24h: -0.4,
        eventSlug: "nba-a-b-2026-12-24",
      }),
      row({
        conditionId: "0xprop",
        ch24h: 0.35,
        eventSlug: "nba-a-b-2026-12-24-more-markets",
      }),
    ];
    expect(ids(rankMovers(pool, "24h"))).toEqual(["0xou", "0xlow", "0xhigh"]);
  });

  it("变化一样大:成交大的在前,再按市场 id", () => {
    const pool = [
      row({ conditionId: "0xc", ch7d: 0.1, vol24: 2000 }),
      row({ conditionId: "0xb", ch7d: -0.1, vol24: 9000 }),
      row({ conditionId: "0xa", ch7d: 0.1, vol24: 2000 }),
    ];
    expect(ids(rankMovers(pool, "7d"))).toEqual(["0xb", "0xa", "0xc"]);
  });

  it("每个时间窗最多列 MOVERS_PER_WINDOW 个", () => {
    const pool = Array.from({ length: MOVERS_PER_WINDOW + 5 }, (_, i) =>
      row({ ch1h: 0.01 * (i + 1) }),
    );
    expect(rankMovers(pool, "1h")).toHaveLength(MOVERS_PER_WINDOW);
    expect(rankMovers(pool, "1h", 3)).toHaveLength(3);
  });

  it("「期间没有大单」只在 1 小时和 24 小时带出来", () => {
    const r = row({
      ch5m: 0.1,
      ch1h: 0.1,
      ch4h: 0.1,
      ch24h: 0.1,
      ch7d: 0.1,
      quiet1h: true,
      quiet24h: false,
    });
    expect(rankMovers([r], "1h")[0].quiet).toBe(true);
    expect(rankMovers([r], "24h")[0].quiet).toBe(false);
    expect(rankMovers([r], "5m")[0].quiet).toBeNull();
    expect(rankMovers([r], "4h")[0].quiet).toBeNull();
    expect(rankMovers([r], "7d")[0].quiet).toBeNull();
  });

  it("六个窗口各排各的;上游给的三个窗口不看参照", () => {
    const pool = [
      row({ conditionId: "0x1", ch5m: 0.02, ch1h: 0.01, ch4h: -0.03 }),
      row({ conditionId: "0x2", ch30m: 0.02, ch24h: -0.2, ch7d: 0.3 }),
    ];
    const m = buildMovers(head(), pool);
    expect(ids(m["5m"] ?? [])).toEqual(["0x1"]);
    expect(ids(m["30m"] ?? [])).toEqual(["0x2"]);
    expect(ids(m["1h"] ?? [])).toEqual(["0x1"]);
    expect(ids(m["4h"] ?? [])).toEqual(["0x1"]);
    expect(ids(m["24h"] ?? [])).toEqual(["0x2"]);
    expect(ids(m["7d"] ?? [])).toEqual(["0x2"]);
  });

  it("本站自己算的窗口,参照的那一轮没拍到:是 null,不是空榜", () => {
    const pool = [row({ ch5m: 0.02, ch30m: 0.02, ch4h: 0.02, ch1h: 0.02 })];
    const m = buildMovers(
      head({ priceRefs: { "5m": NOW - 360, "30m": null, "4h": null } }),
      pool,
    );
    expect(m["5m"]).toHaveLength(1);
    expect(m["30m"]).toBeNull();
    expect(m["4h"]).toBeNull();
    expect(m["1h"]).toHaveLength(1);
    // 有参照、只是没有市场动:是空榜。
    expect(m["24h"]).toEqual([]);
    expect(m["7d"]).toEqual([]);
  });

  it("没有行情快照,或者没有可以排的市场:六个窗口全是 null", () => {
    const all = Object.fromEntries(MOVER_WINDOWS.map((w) => [w, null]));
    expect(buildMovers(head({ asOf: null }), [row({ ch1h: 0.1 })])).toEqual(
      all,
    );
    expect(buildMovers(head(), [])).toEqual(all);
    expect(buildMovers(head(), [row({ price: null, ch1h: 0.1 })])).toEqual(all);
  });
});

describe("放量榜", () => {
  it("倍数 = 24h 成交 ÷ (7 日成交 ÷ 7);算不了是 null", () => {
    expect(surgeRatio({ vol24: 30_000, vol1w: 70_000 })).toBe(3);
    expect(surgeRatio({ vol24: 70_000, vol1w: 70_000 })).toBe(7);
    expect(surgeRatio({ vol24: 0, vol1w: 70_000 })).toBe(0);
    expect(surgeRatio({ vol24: null, vol1w: 70_000 })).toBeNull();
    expect(surgeRatio({ vol24: 30_000, vol1w: null })).toBeNull();
    expect(surgeRatio({ vol24: 30_000, vol1w: 0 })).toBeNull();
  });

  it("上线不满 7 天:7 日成交占了累计成交的九成五以上", () => {
    expect(isNewListing({ vol1w: 95, volTotal: 100 })).toBe(true);
    expect(isNewListing({ vol1w: 100, volTotal: 100 })).toBe(true);
    expect(isNewListing({ vol1w: 94.9, volTotal: 100 })).toBe(false);
    // 说不准的不当成新市场。
    expect(isNewListing({ vol1w: null, volTotal: 100 })).toBe(false);
    expect(isNewListing({ vol1w: 100, volTotal: null })).toBe(false);
    expect(isNewListing({ vol1w: 0, volTotal: 0 })).toBe(false);
  });

  it("倍数作不作数:24h 成交够大、上线满 7 天", () => {
    const ok = { vol24: SURGE_MIN_VOL24_USD, vol1w: 20_000, volTotal: 500_000 };
    expect(surgeRankable(ok)).toBe(true);
    expect(surgeRankable({ ...ok, vol24: SURGE_MIN_VOL24_USD - 1 })).toBe(
      false,
    );
    expect(surgeRankable({ ...ok, vol24: null })).toBe(false);
    expect(surgeRankable({ ...ok, volTotal: 20_000 })).toBe(false);
  });

  it("从大到小;不到 1 倍、成交太小、新上线的都不排", () => {
    const pool = [
      row({ conditionId: "0x3x", vol24: 30_000, vol1w: 70_000 }),
      row({ conditionId: "0x6x", vol24: 60_000, vol1w: 70_000 }),
      // 正好是日均:没有放量。
      row({ conditionId: "0x1x", vol24: 10_000, vol1w: 70_000 }),
      row({ conditionId: "0xbelow", vol24: 12_000, vol1w: 140_000 }),
      // 翻了五倍,但只有几千美元。
      row({ conditionId: "0xtiny", vol24: 5000, vol1w: 7000 }),
      // 上线第一天:7 日成交就是全部成交,倍数是虚高的。
      row({
        conditionId: "0xnew",
        vol24: 90_000,
        vol1w: 100_000,
        volTotal: 100_000,
      }),
      row({ conditionId: "0xnovol", vol24: 20_000, vol1w: null }),
    ];
    const out = rankSurge(pool);
    expect(ids(out)).toEqual(["0x6x", "0x3x"]);
    expect(out[0]).toEqual({
      conditionId: "0x6x",
      title: "Title?",
      eventSlug: null,
      category: "Politics",
      subcategory: null,
      outcome0: "Yes",
      price: 0.4,
      ch24h: null,
      vol24: 60_000,
      dayAvg: 10_000,
      ratio: 6,
    });
  });

  it("倍数不另外取整(和总表的量比列是同一个数),日均取整;最多列 SURGE_ROWS 个", () => {
    const r = row({ vol24: 25_000, vol1w: 123_457 });
    const [one] = rankSurge([r]);
    expect(one.ratio).toBe(surgeRatio(r));
    expect(one.ratio).toBeCloseTo(1.4175, 4);
    expect(one.dayAvg).toBe(17_637);
    // 先取两位小数再留一位会差出 0.1:5.853 倍在两处都要写成「5.9×」。
    const edge = row({ vol24: 108_971.845, vol1w: 130_332.074 });
    expect(rankSurge([edge])[0].ratio.toFixed(1)).toBe("5.9");
    expect((surgeRatio(edge) as number).toFixed(1)).toBe("5.9");
    const many = Array.from({ length: SURGE_ROWS + 4 }, (_, i) =>
      row({ vol24: 20_000 + i * 1000, vol1w: 70_000 }),
    );
    const out = rankSurge(many);
    expect(out).toHaveLength(SURGE_ROWS);
    expect(out[0].vol24).toBe(20_000 + (SURGE_ROWS + 3) * 1000);
    expect(rankSurge(many, 2)).toHaveLength(2);
  });

  it("现价走到两头的不排,同一个事件只留倍数最大的一个", () => {
    const pool = [
      row({
        conditionId: "0xdead",
        vol24: 70_000,
        vol1w: 70_000,
        price: 0.0005,
      }),
      row({ conditionId: "0xa", vol24: 40_000, vol1w: 70_000, eventSlug: "e" }),
      row({ conditionId: "0xb", vol24: 50_000, vol1w: 70_000, eventSlug: "e" }),
    ];
    expect(ids(rankSurge(pool))).toEqual(["0xb"]);
  });

  it("倍数一样:成交大的在前", () => {
    const pool = [
      row({ conditionId: "0xs", vol24: 20_000, vol1w: 70_000 }),
      row({ conditionId: "0xl", vol24: 40_000, vol1w: 140_000 }),
    ];
    expect(ids(rankSurge(pool))).toEqual(["0xl", "0xs"]);
  });
});

describe("未来 24 小时", () => {
  const soon = NOW + 3600;

  it("体育市场看开赛时刻,别的市场看截止时间;窗口外的不算", () => {
    const { calendar, ending } = buildCalendar(
      [
        row({
          conditionId: "0xgame",
          sports: true,
          startTs: soon,
          endTs: soon + 86_400 * 3,
          title: "Game",
        }),
        row({ conditionId: "0xend", endTs: soon + 60, title: "Ends" }),
        // 不是体育市场:开赛时刻不看,截止又在窗口外。
        row({ startTs: soon, endTs: NOW + CALENDAR_WINDOW_SEC + 1 }),
        row({ endTs: NOW }),
        row({ endTs: null }),
        // 窗口的右边界算在内。
        row({
          conditionId: "0xedge",
          endTs: NOW + CALENDAR_WINDOW_SEC,
          title: "Edge",
        }),
      ],
      NOW,
    );
    expect(
      calendar.items.map((i) => [i.conditionId, i.kind, i.at - NOW]),
    ).toEqual([
      ["0xgame", "start", 3600],
      ["0xend", "end", 3660],
      ["0xedge", "end", CALENDAR_WINDOW_SEC],
    ]);
    expect(ending).toEqual({ markets: 3, events: 3 });
    expect(calendar.events).toBe(3);
  });

  it("endingByHour:按整点小时数市场,和日历同一批,加起来就是那张卡上的数", () => {
    const rows = [
      row({
        conditionId: "0xgame",
        sports: true,
        startTs: soon,
        endTs: soon + 86_400 * 3,
      }),
      row({ conditionId: "0xend", endTs: soon + 60 }),
      row({ conditionId: "0xedge", endTs: NOW + CALENDAR_WINDOW_SEC }),
      row({ conditionId: "0xshort", endTs: soon, shortWindow: true }),
      row({ conditionId: "0xpast", endTs: NOW }),
    ];
    const e = endingByHour(rows, NOW);
    expect(e).toEqual({ from: NOW, hours: expect.any(Array) });
    expect(e.hours).toHaveLength(25);
    expect(e.hours[1]).toBe(2);
    expect(e.hours[24]).toBe(1);
    expect(e.hours.reduce((a, b) => a + b, 0)).toBe(
      buildCalendar(rows, NOW).ending.markets,
    );
    // 不在整点:从现在所在的整点起,还是 25 个小时。
    const off = endingByHour(rows, NOW + 1800);
    expect(off.from).toBe(NOW);
    expect(off.hours).toHaveLength(25);
    expect(off.hours[1]).toBe(2);
    // 同一个整点小时里、没有市场进出窗口,结果就不变(总览的 ETag 看它)。
    expect(endingByHour(rows, NOW + 1801)).toEqual(off);
  });

  it("体育市场的开赛时刻不在窗口里,就看它的截止时间", () => {
    const { calendar } = buildCalendar(
      [row({ sports: true, startTs: NOW - 600, endTs: soon })],
      NOW,
    );
    expect(calendar.items.map((i) => [i.kind, i.at])).toEqual([["end", soon]]);
  });

  it("同一个事件的并成一行:最早的时刻、成交最大的市场、事件自己的成交", () => {
    const { calendar, ending } = buildCalendar(
      [
        row({
          conditionId: "0xsmall",
          eventSlug: "fed-december",
          eventTitle: "Fed decision in December?",
          endTs: soon + 7200,
          vol24: 1000,
          eventVol24: 99_000.4,
          eventOi: 5000,
        }),
        row({
          conditionId: "0xbig",
          eventSlug: "fed-december",
          eventTitle: "Fed decision in December?",
          endTs: soon,
          vol24: 8000,
          eventVol24: 99_000.4,
          eventOi: 5000,
        }),
        row({ conditionId: "0xalone", endTs: soon + 60, vol24: 300 }),
      ],
      NOW,
    );
    expect(calendar.items).toEqual([
      {
        key: "fed-december",
        eventSlug: "fed-december",
        conditionId: "0xbig",
        title: "Fed decision in December?",
        category: "Politics",
        subcategory: null,
        at: soon,
        kind: "end",
        markets: 2,
        vol24: 99_000,
        oi: 5000,
      },
      {
        key: "0xalone",
        eventSlug: null,
        conditionId: "0xalone",
        title: "Title?",
        category: "Politics",
        subcategory: null,
        at: soon + 60,
        kind: "end",
        markets: 1,
        vol24: 300,
        oi: null,
      },
    ]);
    expect(ending).toEqual({ markets: 3, events: 2 });
  });

  it("事件没有自己的成交读数:用窗口里这几个市场的合计", () => {
    const { calendar } = buildCalendar(
      [
        row({ eventSlug: "e", endTs: soon, vol24: 1200 }),
        row({ eventSlug: "e", endTs: soon, vol24: null }),
        row({ eventSlug: "e", endTs: soon, vol24: 300 }),
      ],
      NOW,
    );
    expect(calendar.items[0].vol24).toBe(1500);
    expect(calendar.items[0].markets).toBe(3);
  });

  it("只列成交最大的 CALENDAR_ITEMS 个事件,按时刻排;合计数的是全部", () => {
    const rows = Array.from({ length: CALENDAR_ITEMS + 3 }, (_, i) =>
      row({
        conditionId: `0xe${i.toString().padStart(2, "0")}`,
        // 成交越大的越晚截止:挑的是成交最大的,排的是时刻。
        endTs: NOW + 600 * (i + 1),
        vol24: 1000 * (i + 1),
      }),
    );
    const { calendar, ending } = buildCalendar(rows, NOW);
    expect(calendar.events).toBe(CALENDAR_ITEMS + 3);
    expect(ending.markets).toBe(CALENDAR_ITEMS + 3);
    expect(calendar.items).toHaveLength(CALENDAR_ITEMS);
    expect(calendar.items[0].conditionId).toBe("0xe03");
    expect(calendar.items.at(-1)?.conditionId).toBe(
      `0xe${(CALENDAR_ITEMS + 2).toString().padStart(2, "0")}`,
    );
    const at = calendar.items.map((i) => i.at);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });

  it("短周期盘不上日历,也不进结算进度", () => {
    const { calendar, ending } = buildCalendar(
      [
        row({ shortWindow: true, endTs: soon, umaStatus: "disputed" }),
        row({ shortWindow: true, endTs: soon }),
      ],
      NOW,
    );
    expect(calendar).toEqual({
      events: 0,
      items: [],
      proposed: 0,
      disputed: 0,
      disputedTop: [],
    });
    expect(ending).toEqual({ markets: 0, events: 0 });
  });

  it("结算进度:挑战期里的和被质疑的分开数;被质疑的点名成交最大的几个", () => {
    const rows = [
      row({ umaStatus: "proposed" }),
      row({ umaStatus: "proposed" }),
      row({ umaStatus: "resolved" }),
      ...Array.from({ length: CALENDAR_DISPUTED_SHOWN + 2 }, (_, i) =>
        row({
          conditionId: `0xd${i}`,
          title: `Disputed ${i}`,
          umaStatus: "disputed",
          vol24: 1000 * (i + 1),
        }),
      ),
    ];
    const { calendar } = buildCalendar(rows, NOW);
    expect(calendar.proposed).toBe(2);
    expect(calendar.disputed).toBe(CALENDAR_DISPUTED_SHOWN + 2);
    expect(calendar.disputedTop).toHaveLength(CALENDAR_DISPUTED_SHOWN);
    expect(calendar.disputedTop[0]).toEqual({
      conditionId: `0xd${CALENDAR_DISPUTED_SHOWN + 1}`,
      title: `Disputed ${CALENDAR_DISPUTED_SHOWN + 1}`,
    });
  });
});

describe("首页的几张榜", () => {
  const soon = NOW + 3600;
  const rows = [
    row({
      conditionId: "0xp1",
      category: "Politics",
      vol24: 90_000,
      vol1w: 140_000,
      ch24h: 0.02,
      endTs: soon,
    }),
    row({
      conditionId: "0xs1",
      category: "Sports",
      vol24: 80_000,
      vol1w: 100_000,
      ch24h: -0.3,
      sports: true,
      startTs: soon,
    }),
    row({
      conditionId: "0xs2",
      category: "Sports",
      vol24: 70_000,
      vol1w: 700_000,
      ch24h: 0.1,
    }),
    // 成交太小:不上榜、不进总表预览,但是要截止了,日历上有它。
    row({
      conditionId: "0xs3",
      category: "Sports",
      vol24: 400,
      ch24h: 0.5,
      endTs: soon + 60,
    }),
    // 短周期盘:哪儿都没有它。
    row({
      conditionId: "0xs4",
      category: "Sports",
      shortWindow: true,
      ch24h: 0.9,
      endTs: soon,
    }),
    row({ conditionId: "0xo1", category: null, vol24: 60_000, ch24h: 0.05 }),
  ];
  const board = { asOf: NOW - 60, priceRefs: REFS, rows };

  it("不筛:榜单和预览排默认会显示的市场,日历看全部不是短周期盘的", () => {
    const l = buildBoardLists(board, ALL_MARKETS, NOW);
    expect(l.markets).toBe(4);
    expect(ids(l.top)).toEqual(["0xp1", "0xs1", "0xs2", "0xo1"]);
    expect(ids(l.movers["24h"] ?? [])).toEqual([
      "0xs1",
      "0xs2",
      "0xo1",
      "0xp1",
    ]);
    // 5.6 倍、4.5 倍、3 倍;0xs2 只有平时的七成,不上榜。
    expect(ids(l.surge ?? [])).toEqual(["0xs1", "0xp1", "0xo1"]);
    expect(ids(l.calendar.items)).toEqual(["0xp1", "0xs1", "0xs3"]);
    expect(l.ending).toEqual({ markets: 3, events: 3 });
  });

  it("总表预览里的行就是总表里的那几行(不复制):服务端接着给它们补走势", () => {
    const l = buildBoardLists(board, ALL_MARKETS, NOW);
    expect(l.top[0]).toBe(rows[0]);
  });

  it("按品类:每一张榜都只有这个品类的", () => {
    const l = buildBoardLists(board, { cat: "Sports" }, NOW);
    expect(l.markets).toBe(2);
    expect(ids(l.top)).toEqual(["0xs1", "0xs2"]);
    expect(ids(l.movers["24h"] ?? [])).toEqual(["0xs1", "0xs2"]);
    expect(ids(l.surge ?? [])).toEqual(["0xs1"]);
    expect(ids(l.calendar.items)).toEqual(["0xs1", "0xs3"]);
    expect(l.ending).toEqual({ markets: 2, events: 2 });
    const other = buildBoardLists(board, { cat: "other" }, NOW);
    expect(ids(other.top)).toEqual(["0xo1"]);
    expect(other.calendar.items).toEqual([]);
  });

  it("按自选:只有自选的;再加品类两样都要对上", () => {
    const watch = new Set(["0xp1", "0xs2", "0xs3"]);
    const l = buildBoardLists(board, { cat: null, watch }, NOW);
    expect(l.markets).toBe(2);
    expect(ids(l.top)).toEqual(["0xp1", "0xs2"]);
    expect(ids(l.calendar.items)).toEqual(["0xp1", "0xs3"]);
    const both = buildBoardLists(board, { cat: "Sports", watch }, NOW);
    expect(ids(both.top)).toEqual(["0xs2"]);
    expect(ids(both.calendar.items)).toEqual(["0xs3"]);
  });

  it("筛完一个都不剩:榜是 null(没有可以排的),放量榜是空榜,不是出错", () => {
    const l = buildBoardLists(board, { cat: "Crypto" }, NOW);
    expect(l.markets).toBe(0);
    expect(l.top).toEqual([]);
    expect(l.movers["24h"]).toBeNull();
    expect(l.surge).toEqual([]);
    expect(l.ending).toEqual({ markets: 0, events: 0 });
  });

  it("没有行情快照:放量榜是 null", () => {
    const l = buildBoardLists(
      { asOf: null, priceRefs: REFS, rows: [] },
      ALL_MARKETS,
      NOW,
    );
    expect(l.surge).toBeNull();
    expect(l.movers["1h"]).toBeNull();
    expect(l.markets).toBe(0);
  });

  it("总表预览最多 HOME_TOP_ROWS 行,保持总表原来的顺序", () => {
    const many = Array.from({ length: HOME_TOP_ROWS + 7 }, (_, i) =>
      row({ conditionId: `0xm${i.toString().padStart(3, "0")}` }),
    );
    const l = buildBoardLists(
      { asOf: NOW, priceRefs: REFS, rows: many },
      ALL_MARKETS,
      NOW,
    );
    expect(l.markets).toBe(HOME_TOP_ROWS + 7);
    expect(l.top).toHaveLength(HOME_TOP_ROWS);
    expect(l.top[0].conditionId).toBe("0xm000");
    expect(l.top.at(-1)?.conditionId).toBe(
      `0xm${(HOME_TOP_ROWS - 1).toString().padStart(3, "0")}`,
    );
  });
});

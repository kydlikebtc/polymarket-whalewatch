import { describe, expect, it } from "vitest";
import type { PositionsBoard, PositionRow } from "../../lib/positionsBoard";
import {
  DEFAULT_POSITIONS_QUERY,
  defaultPositionsQuery,
  filterPositions,
  heldDays,
  holdMatches,
  joinPositions,
  marketLabel,
  parsePositionsQuery,
  positionCategoryOptions,
  positionKpis,
  positionMatches,
  positionsQueryEntries,
  type PositionView,
} from "./positionsView";

const DAY = 86_400;
const AT = 1_794_400_000;
const W = (n: number) => `0xab${n.toString(16).padStart(38, "0")}`;
const CID = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;

function pos(p: Partial<PositionRow> = {}): PositionRow {
  return {
    w: 0,
    m: 0,
    side: 0,
    size: 10_000,
    costUsd: 4_000,
    valueUsd: 5_000,
    curPrice: 0.5,
    firstEntryAt: AT - 3 * DAY,
    lastEventAt: AT - 3_600,
    otherUsd: null,
    hedged: false,
    carriedAt: null,
    ...p,
  };
}

function board(positions: PositionRow[]): PositionsBoard {
  return {
    snapshotAt: AT,
    stale: false,
    run: null,
    minUsd: 10_000,
    total: positions.length,
    markets: [
      {
        conditionId: CID(1),
        title: "Fed cuts in December?",
        slug: "fed-dec",
        eventSlug: "fed-december",
        eventTitle: "Fed decision in December",
        groupItemTitle: "25 bps cut",
        endDate: "2026-12-10",
        category: "Economy",
        subcategory: null,
        outcomes: ["Yes", "No"],
      },
      {
        conditionId: CID(2),
        title: "Lakers win the title?",
        slug: "lakers-title",
        eventSlug: "nba-champion",
        eventTitle: "",
        groupItemTitle: "",
        endDate: null,
        category: null,
        subcategory: null,
        outcomes: ["Yes", ""],
      },
    ],
    wallets: [
      { address: W(1), name: "Theo", score: 82, isWhitelist: true },
      { address: W(2), name: null, score: null, isWhitelist: false },
    ],
    positions,
  };
}

describe("joinPositions", () => {
  it("下标接回市场和钱包;均价 = 成本 ÷ 股数,浮盈亏 = 现值 − 成本,持有按快照时刻算", () => {
    const [r] = joinPositions(board([pos({ w: 1, m: 0, side: 1 })]));
    expect(r).toMatchObject({
      key: `${W(2)}:${CID(1)}:1`,
      wallet: W(2),
      name: null,
      conditionId: CID(1),
      outcome: "No",
      category: "Economy",
      stakeUsd: 5_000,
      avgPrice: 0.4,
      pnlUsd: 1_000,
      roi: 0.25,
      heldSec: 3 * DAY,
    });
  });

  it("股数、成本是 0,建仓时间缺:均价、收益率、持有都是 null;建仓晚于快照记 0", () => {
    const rows = joinPositions(
      board([
        pos({ size: 0, costUsd: 0, valueUsd: 2_000, firstEntryAt: null }),
        pos({ m: 1, firstEntryAt: AT + 60 }),
      ]),
    );
    expect(rows[0]).toMatchObject({
      avgPrice: null,
      roi: null,
      heldSec: null,
      pnlUsd: 2_000,
      stakeUsd: 2_000,
    });
    expect(rows[1].heldSec).toBe(0);
  });
});

describe("heldDays / holdMatches", () => {
  it("按天四舍五入,不满半天写 <1;没有建仓时间是 null", () => {
    expect(heldDays(null)).toBeNull();
    expect(heldDays(0.4 * DAY)).toBe("<1");
    expect(heldDays(0.6 * DAY)).toBe("1");
    expect(heldDays(30 * DAY)).toBe("30");
  });

  it("刚建仓 = 7 天以内(含),拿了很久 = 30 天以上(含);不知道的只在「全部」里", () => {
    expect(holdMatches(7 * DAY, "fresh")).toBe(true);
    expect(holdMatches(7 * DAY + 1, "fresh")).toBe(false);
    expect(holdMatches(30 * DAY, "long")).toBe(true);
    expect(holdMatches(30 * DAY - 1, "long")).toBe(false);
    expect(holdMatches(null, "fresh")).toBe(false);
    expect(holdMatches(null, "long")).toBe(false);
    expect(holdMatches(null, "all")).toBe(true);
  });
});

describe("搜索与筛选", () => {
  const rows = joinPositions(
    board([
      pos({ w: 0, m: 0, firstEntryAt: AT - 2 * DAY }),
      pos({ w: 1, m: 1, firstEntryAt: AT - 40 * DAY, valueUsd: 9_000 }),
      pos({ w: 1, m: 0, side: 1, firstEntryAt: null, valueUsd: 1_000 }),
    ]),
  );
  const keys = (rs: PositionView[]) => rs.map((r) => r.key);

  it("0x 开头的词对钱包地址或市场 id 的开头;别的词对市场名、slug、结果名、钱包名;几个词都要对上", () => {
    const [theo, lakers, no] = rows;
    expect(positionMatches(theo, ["theo"])).toBe(true);
    expect(positionMatches(lakers, ["lakers", "title"])).toBe(true);
    expect(positionMatches(lakers, ["lakers", "fed"])).toBe(false);
    expect(positionMatches(no, ["no"])).toBe(true);
    expect(positionMatches(theo, [W(1).slice(0, 8)])).toBe(true);
    expect(positionMatches(lakers, [CID(2).slice(0, 60)])).toBe(true);
    // 地址中间的几位不算
    expect(positionMatches(theo, ["0000000001"])).toBe(false);
  });

  it("持有时长、品类(没查到的算「其他」)、自选、搜索词一起筛,顺序不变", () => {
    const all = { hold: "all" as const, cat: null, watch: null, q: "" };
    expect(keys(filterPositions(rows, all))).toEqual(keys(rows));
    expect(keys(filterPositions(rows, { ...all, hold: "fresh" }))).toEqual([
      rows[0].key,
    ]);
    expect(keys(filterPositions(rows, { ...all, hold: "long" }))).toEqual([
      rows[1].key,
    ]);
    expect(keys(filterPositions(rows, { ...all, cat: "other" }))).toEqual([
      rows[1].key,
    ]);
    expect(keys(filterPositions(rows, { ...all, cat: "Economy" }))).toEqual([
      rows[0].key,
      rows[2].key,
    ]);
    expect(
      keys(filterPositions(rows, { ...all, watch: new Set([CID(2)]) })),
    ).toEqual([rows[1].key]);
    expect(filterPositions(rows, { ...all, watch: new Set() })).toEqual([]);
    expect(
      keys(filterPositions(rows, { ...all, cat: "Economy", q: "theo" })),
    ).toEqual([rows[0].key]);
  });

  it("品类下拉:每个品类几个仓,按市值合计从大到小", () => {
    expect(positionCategoryOptions(rows)).toEqual([
      { key: "other", markets: 1 },
      { key: "Economy", markets: 2 },
    ]);
  });
});

describe("positionKpis", () => {
  it("对这一批算:仓数、钱包数、市场数、合计;±$0.5 以内算持平;刚建仓和对冲另数", () => {
    const k = positionKpis(
      joinPositions(
        board([
          pos({ w: 0, m: 0, valueUsd: 5_000, costUsd: 4_000 }),
          pos({
            w: 0,
            m: 1,
            valueUsd: 1_000,
            costUsd: 3_000,
            firstEntryAt: AT - 10 * DAY,
            hedged: true,
            otherUsd: 900,
          }),
          pos({ w: 1, m: 0, valueUsd: 2_000.3, costUsd: 2_000 }),
        ]),
      ),
    );
    expect(k).toMatchObject({
      positions: 3,
      wallets: 2,
      markets: 2,
      valueUsd: 8_000.3,
      costUsd: 9_000,
      up: 1,
      down: 1,
      fresh: 2,
      freshUsd: 7_000.3,
      hedged: 1,
    });
    // 押中能拿 = 股数合计(一股 $1):三个仓各 10,000 股
    expect(k.payoutUsd).toBe(30_000);
    expect(k.pnlUsd).toBeCloseTo(-999.7, 6);
    expect(positionKpis([])).toMatchObject({
      positions: 0,
      wallets: 0,
      valueUsd: 0,
      pnlUsd: 0,
    });
  });
});

describe("地址栏", () => {
  it("默认什么都不写;认得的照读,认不出来的回到默认", () => {
    expect(parsePositionsQuery("")).toEqual(DEFAULT_POSITIONS_QUERY);
    expect(positionsQueryEntries(DEFAULT_POSITIONS_QUERY)).toEqual([
      ["usd", null],
      ["hold", null],
      ["q", null],
      ["sort", null],
      ["dir", null],
    ]);
    expect(
      parsePositionsQuery(
        "?view=positions&usd=100000&hold=long&q=%20fed%20&sort=pnl&dir=asc&min=3",
      ),
    ).toEqual({
      minUsd: 100_000,
      hold: "long",
      q: "fed",
      sort: { key: "pnl", dir: "asc" },
    });
    expect(
      parsePositionsQuery("?usd=5000&hold=week&sort=nope&dir=asc"),
    ).toEqual(DEFAULT_POSITIONS_QUERY);
    expect(parsePositionsQuery(`?q=${"x".repeat(100)}`).q).toHaveLength(80);
  });

  it("写回:不是默认的才写;默认排序(市值从大到小)不写", () => {
    expect(
      positionsQueryEntries({
        minUsd: 1_000,
        hold: "fresh",
        q: " lakers ",
        sort: { key: "held", dir: "desc" },
      }),
    ).toEqual([
      ["usd", "1000"],
      ["hold", "fresh"],
      ["q", "lakers"],
      ["sort", "held"],
      ["dir", null],
    ]);
    expect(
      positionsQueryEntries({
        ...DEFAULT_POSITIONS_QUERY,
        sort: { key: "value", dir: "desc" },
      }),
    ).toEqual(positionsQueryEntries(DEFAULT_POSITIONS_QUERY));
    // 同一列反过来要写
    expect(
      positionsQueryEntries({
        ...DEFAULT_POSITIONS_QUERY,
        sort: { key: "value", dir: "asc" },
      }).slice(3),
    ).toEqual([
      ["sort", "value"],
      ["dir", "asc"],
    ]);
  });
});

describe("低价埋伏(mode=cheap)", () => {
  it("档位、默认一档和默认排序都是自己的;不是默认的才写", () => {
    expect(defaultPositionsQuery("cheap")).toEqual({
      ...DEFAULT_POSITIONS_QUERY,
      minUsd: 500,
    });
    expect(parsePositionsQuery("?view=cheap", "cheap")).toEqual(
      defaultPositionsQuery("cheap"),
    );
    expect(parsePositionsQuery("?usd=2000", "cheap").minUsd).toBe(2_000);
    // 「按仓位」的档位在这里不认
    expect(parsePositionsQuery("?usd=100000", "cheap").minUsd).toBe(500);
    expect(
      positionsQueryEntries(
        {
          ...defaultPositionsQuery("cheap"),
          sort: { key: "cost", dir: "desc" },
        },
        "cheap",
      ),
    ).toEqual([
      ["usd", null],
      ["hold", null],
      ["q", null],
      ["sort", null],
      ["dir", null],
    ]);
    // 在「低价埋伏」里按市值排要写
    expect(
      positionsQueryEntries(
        {
          ...defaultPositionsQuery("cheap"),
          sort: { key: "value", dir: "desc" },
        },
        "cheap",
      ).slice(3),
    ).toEqual([
      ["sort", "value"],
      ["dir", null],
    ]);
  });
});

describe("marketLabel", () => {
  const base = {
    title: "Will Gavin Newsom win the 2028 Democratic presidential nomination?",
    slug: "newsom-2028",
    conditionId: "0xabc",
    eventTitle: "Democratic Presidential Nominee 2028",
    groupItemTitle: "Gavin Newsom",
  };
  it("多结果事件:写档名,第二行写事件名,整句问题留给悬停", () => {
    expect(marketLabel(base)).toEqual({
      main: "Gavin Newsom",
      event: "Democratic Presidential Nominee 2028",
      full: base.title,
    });
  });
  it("没有档名:照旧写问题;事件名和问题不同才写第二行", () => {
    expect(marketLabel({ ...base, groupItemTitle: "" })).toEqual({
      main: base.title,
      event: "Democratic Presidential Nominee 2028",
      full: null,
    });
    expect(
      marketLabel({ ...base, groupItemTitle: "", eventTitle: base.title }),
    ).toEqual({ main: base.title, event: null, full: null });
    expect(
      marketLabel({ ...base, groupItemTitle: " ", eventTitle: "" }),
    ).toEqual({ main: base.title, event: null, full: null });
    expect(
      marketLabel({ ...base, title: "", groupItemTitle: "", eventTitle: "" })
        .main,
    ).toBe("newsom-2028");
  });
  it("搜索也认事件名和档名", () => {
    const [r] = joinPositions(board([pos({ w: 0, m: 0 })]));
    expect(positionMatches(r, ["december"])).toBe(true);
    expect(positionMatches(r, ["25", "bps"])).toBe(true);
  });
});

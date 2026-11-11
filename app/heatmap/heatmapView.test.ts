import { describe, expect, it } from "vitest";
import {
  HEATGRID_REST,
  HEATMAP_TILES,
  type HeatGrid,
  type HeatTile,
} from "../../lib/heatmapRules";
import { HEAT_CAP } from "../home/overviewView";
import {
  GRID_LABEL_MIN_COLS,
  GRID_MAX_PCT,
  GRID_MIN_PCT,
  GRID_ZERO_PCT,
  TILE_MIN,
  floorIndex,
  gridColLabels,
  gridGaps,
  gridInk,
  gridView,
  groupTiles,
  legendCap,
  tileBudget,
  tileChange,
  tileTone,
  tilesFor,
} from "./heatmapView";

const tile = (n: number, over: Partial<HeatTile> = {}): HeatTile => ({
  conditionId: `0x${n}`,
  title: `Market ${n}?`,
  cat: "Politics",
  subcategory: null,
  vol24: 1_000 * n,
  oi: null,
  negRisk: false,
  price: 0.5,
  ch: [null, null, null, null],
  oiCh: [null, null, null],
  ...over,
});

describe("市场热力图", () => {
  it("tileBudget:一块平均 4,000 像素²,最少 12 块,最多 150 块;没有地方是 0", () => {
    expect(tileBudget(0, 600)).toBe(0);
    expect(tileBudget(800, Number.NaN)).toBe(0);
    expect(tileBudget(100, 100)).toBe(TILE_MIN);
    expect(tileBudget(358, 440)).toBe(39);
    expect(tileBudget(1_400, 620)).toBe(HEATMAP_TILES);
  });

  it("tilesFor:按面积从大到小,没有这种面积的不要", () => {
    const tiles = [
      tile(1, { oi: 50_000 }),
      tile(2, { oi: null }),
      tile(3, { oi: 90_000 }),
      tile(4, { vol24: null, oi: 10_000 }),
    ];
    expect(tilesFor(tiles, "vol").map((x) => x.conditionId)).toEqual([
      "0x3",
      "0x2",
      "0x1",
    ]);
    expect(tilesFor(tiles, "oi").map((x) => x.conditionId)).toEqual([
      "0x3",
      "0x1",
      "0x4",
    ]);
    const many = Array.from({ length: HEATMAP_TILES + 20 }, (_, i) => tile(i + 1));
    expect(tilesFor(many, "vol")).toHaveLength(HEATMAP_TILES);
  });

  it("groupTiles:组按合计从大到小(一样大按名字),组里保持先后;没有二级品类的是 ''", () => {
    const tiles = [
      tile(9, { cat: "Sports", subcategory: "NBA" }),
      tile(5, { cat: "Politics" }),
      tile(4, { cat: "Sports", subcategory: null }),
      tile(3, { cat: "Crypto" }),
      tile(3, { cat: "Weather", conditionId: "0xw" }),
    ];
    const byCat = groupTiles(tiles, "cat", "vol");
    expect(byCat.map((g) => [g.key, g.total])).toEqual([
      ["Sports", 13_000],
      ["Politics", 5_000],
      ["Crypto", 3_000],
      ["Weather", 3_000],
    ]);
    expect(byCat[0].tiles.map((x) => x.conditionId)).toEqual(["0x9", "0x4"]);
    const bySub = groupTiles([tiles[0], tiles[2]], "sub", "vol");
    expect(bySub.map((g) => [g.key, g.total])).toEqual([
      ["NBA", 9_000],
      ["", 4_000],
    ]);
  });

  it("tileChange / tileTone:价格看所选时间窗;未平仓量没有 7 天的,用 24 小时", () => {
    const x = tile(1, {
      ch: [0.01, 0.02, 0.03, 0.04],
      oiCh: [0.001, 0.05, -0.12],
    });
    expect(tileChange(x, "price", "1h")).toBe(0.01);
    expect(tileChange(x, "price", "7d")).toBe(0.04);
    expect(tileChange(x, "oi", "4h")).toBe(0.05);
    expect(tileChange(x, "oi", "7d")).toBe(-0.12);
    // 未平仓量 ±0.5% 以内算持平;价格的死区是 ±0.5¢。
    expect(tileTone(x, "oi", "1h")).toEqual({ tone: "flat", pct: 0 });
    expect(tileTone(x, "oi", "24h").tone).toBe("down");
    expect(tileTone(x, "price", "24h")).toMatchObject({ tone: "up" });
    // 到封顶值是最深的那一档,和首页那张同一个算法。
    const capped = tile(2, { ch: [null, null, HEAT_CAP["24h"] * 3, null] });
    expect(tileTone(capped, "price", "24h").pct).toBe(
      tileTone(tile(3, { ch: [null, null, HEAT_CAP["24h"], null] }), "price", "24h").pct,
    );
    expect(tileTone(tile(4), "price", "1h")).toEqual({ tone: "none", pct: 0 });
  });

  it("legendCap:价格写美分,未平仓量写百分数", () => {
    expect(legendCap("price", "24h")).toBe("10¢");
    expect(legendCap("price", "1h")).toBe("3¢");
    expect(legendCap("oi", "1h")).toBe("4%");
    expect(legendCap("oi", "7d")).toBe("20%");
  });
});

describe("品类 × 时间", () => {
  it("gridInk:和这一行最多的那一格比,按比例走;0 只有一点点,没有读数是 0", () => {
    expect(gridInk(null, 100)).toBe(0);
    expect(gridInk(0, 100)).toBe(GRID_ZERO_PCT);
    expect(gridInk(5, 0)).toBe(GRID_ZERO_PCT);
    expect(gridInk(100, 100)).toBe(GRID_MAX_PCT);
    expect(gridInk(25, 100)).toBe(
      Math.round(GRID_MIN_PCT + (GRID_MAX_PCT - GRID_MIN_PCT) * 0.25),
    );
    expect(gridInk(500, 100)).toBe(GRID_MAX_PCT);
    expect(gridInk(1e-9, 100)).toBeGreaterThanOrEqual(GRID_MIN_PCT);
  });

  it("floorIndex:最小金额对上三档下限", () => {
    expect(floorIndex(2_000)).toBe(0);
    expect(floorIndex(10_000)).toBe(1);
    expect(floorIndex(50_000)).toBe(2);
  });

  const H = 3_600;
  const grid: HeatGrid = {
    cols: [0, H, 2 * H, 3 * H],
    step: H,
    volOk: [false, true, true, true],
    bigCover: ["none", "none", "partial", "full"],
    bigFrom: [null, null, null, null],
    volSince: H,
    bigSince: 2 * H,
    rows: [
      {
        key: HEATGRID_REST,
        rest: 3,
        vol: [null, 900, 900, 900],
        big: [
          [null, null, 1, 1],
          [null, null, 0, 0],
          [null, null, 0, 0],
        ],
      },
      {
        key: "Sports",
        vol: [5, 100, 400, 100],
        big: [
          [null, null, 50_000, 20_000],
          [null, null, 40_000, 10_000],
          [null, null, 0, 0],
        ],
      },
      {
        key: "Politics",
        vol: [null, 300, 300, 300],
        big: [
          [null, null, 2_000, 2_000],
          [null, null, 0, 0],
          [null, null, 0, 0],
        ],
      },
    ],
  };

  it("gridView:取成交或某一档的大单,没有读数的列是 null,行按合计从大到小,「其余」在最后", () => {
    const vol = gridView(grid, "vol", 2_000);
    expect(vol.rows.map((r) => r.key)).toEqual(["Politics", "Sports", HEATGRID_REST]);
    // 没有读数的那一列不管行里写着什么,都是 null。
    expect(vol.rows[1].cells).toEqual([null, 100, 400, 100]);
    expect(vol.rows[1]).toMatchObject({ total: 600, max: 400, rest: null });
    expect(vol.rows[2].rest).toBe(3);
    expect(vol.partial).toBe(false);
    expect(vol.since).toBe(H);
    expect(vol.cover).toEqual(["none", "full", "full", "full"]);

    const big = gridView(grid, "big", 10_000);
    expect(big.rows.map((r) => r.key)).toEqual(["Sports", "Politics", HEATGRID_REST]);
    expect(big.rows[0].cells).toEqual([null, null, 40_000, 10_000]);
    expect(big.partial).toBe(true);
    expect(big.since).toBe(2 * H);
    expect(big.from).toEqual(grid.bigFrom);
  });

  it("gridGaps:有记录以前的列不算缺,之后没有读数的、只读到一部分的各几列", () => {
    expect(gridGaps(gridView(grid, "vol", 2_000))).toEqual({
      before: 1,
      missing: 0,
      partial: 0,
    });
    expect(gridGaps(gridView(grid, "big", 2_000))).toEqual({
      before: 2,
      missing: 0,
      partial: 1,
    });
    // 记录开始以后还有一列没有读数:那是缺。没有记录:全算「以前」。
    const holed = gridView({ ...grid, volOk: [true, false, true, true] }, "vol", 2_000);
    expect(gridGaps(holed)).toEqual({ before: 0, missing: 1, partial: 0 });
    const none = gridView(
      { ...grid, volOk: [false, false, false, false], volSince: null },
      "vol",
      2_000,
    );
    expect(gridGaps(none)).toEqual({ before: 4, missing: 0, partial: 0 });
  });

  it("gridColLabels 按小时:本地时间整 6 点写时刻,零点写日期;离右边太近的不写", () => {
    // 本地时间 = UTC + 2 小时(测试不看机器的时区)。
    const local = (ts: number): number => ((ts / H + 2) % 24 + 24) % 24;
    const cols = Array.from({ length: 30 }, (_, i) => i * H);
    const labels = gridColLabels(
      cols,
      H,
      local,
      (ts) => `d${ts / H}`,
      (ts) => `h${ts / H}`,
    );
    const shown = labels
      .map((l, i) => (l == null ? null : [i, l]))
      .filter((x) => x != null);
    // 本地 6 点 = 第 4 列,12 点 = 10,18 点 = 16,零点 = 22(写日期);第 28 列(6 点)离右边
    // 只剩 2 列,不写。
    expect(shown).toEqual([
      [4, "h4"],
      [10, "h10"],
      [16, "h16"],
      [22, "d22"],
    ]);
    expect(labels).toHaveLength(30);
    expect(30 - 28).toBeLessThan(GRID_LABEL_MIN_COLS);
  });

  it("gridColLabels 按天:从第一列起每 5 列写一个日期", () => {
    const D = 86_400;
    const cols = Array.from({ length: 30 }, (_, i) => i * D);
    const labels = gridColLabels(
      cols,
      D,
      () => 0,
      (ts) => `d${ts / D}`,
      () => "never",
    );
    expect(
      labels.flatMap((l, i) => (l == null ? [] : [i])),
    ).toEqual([0, 5, 10, 15, 20, 25]);
    expect(labels[25]).toBe("d25");
  });
});

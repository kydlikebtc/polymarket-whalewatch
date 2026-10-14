import { describe, expect, it } from "vitest";
import {
  offKeysFor,
  parseCoinsText,
  setCoinSwitches,
  switchMatrix,
  switchSummary,
  toggleSwitch,
  type SwitchRow,
} from "./updownSwitchView";

// /manage 涨跌模拟「策略开关」矩阵的纯逻辑(与渲染分开才测得动 —— updownSessionView 同一纪律)。
// 一条策略 = 币种 × 周期,键 = slugs.marketTypeKey(`btc_5m`);每格两个开关:录制(设置里存关掉的键
// disabledKeys)与露出(存不露出的键 hiddenKeys),[] = 全开 / 全露出。其余函数对「关掉的键集合」通用,
// 两组键各调各的。
describe("parseCoinsText", () => {
  it("按逗号 / 空白切分、去空白、小写、去重,保持输入顺序", () => {
    expect(parseCoinsText(" BTC, eth  sol,,btc\nDOGE ")).toEqual(["btc", "eth", "sol", "doge"]);
  });

  it("空输入 → []", () => {
    expect(parseCoinsText("")).toEqual([]);
    expect(parseCoinsText(" , ")).toEqual([]);
  });
});

describe("switchMatrix", () => {
  it("行 = 币种(输入顺序),列 = 5m / 15m;键与 marketTypeKey 同格式;每格 recording(不在 disabledKeys)与 visible(不在 hiddenKeys)", () => {
    expect(switchMatrix(["eth", "btc"], ["btc_5m"], ["eth_15m", "btc_5m"])).toEqual([
      {
        coin: "eth",
        cells: [
          { duration: "5m", key: "eth_5m", recording: true, visible: true },
          { duration: "15m", key: "eth_15m", recording: true, visible: false },
        ],
      },
      {
        coin: "btc",
        cells: [
          { duration: "5m", key: "btc_5m", recording: false, visible: false },
          { duration: "15m", key: "btc_15m", recording: true, visible: true },
        ],
      },
    ]);
  });

  it("币种列表改动后行随之增减:新币两个开关都默认开,不在列表里的币的键不画", () => {
    const rows = switchMatrix(["btc", "zec"], ["doge_5m", "btc_15m"], ["doge_15m", "btc_5m"]);
    expect(rows.map((r) => r.coin)).toEqual(["btc", "zec"]);
    expect(rows[1].cells.every((c) => c.recording && c.visible)).toBe(true);
    const cells = rows.flatMap((r) => r.cells);
    expect(cells.filter((c) => !c.recording).map((c) => c.key)).toEqual(["btc_15m"]);
    expect(cells.filter((c) => !c.visible).map((c) => c.key)).toEqual(["btc_5m"]);
  });
});

describe("双向互转:键集合 ⇄ 矩阵", () => {
  const coins = ["eth", "btc", "sol"];
  /** 从矩阵读回某一列关掉的键(保存时发出去的就是这个)。 */
  const offFromMatrix = (rows: SwitchRow[], field: "recording" | "visible") =>
    rows.flatMap((r) => r.cells).filter((c) => !c[field]).map((c) => c.key);

  it("键集合 → 矩阵 → 键集合:读回 = offKeysFor 的归一化结果(只留列表里的币,按 coins × [5m, 15m] 排序、去重),两列互不串", () => {
    const disabled = ["sol_15m", "doge_5m", "eth_5m", "eth_5m"];
    const hidden = ["btc_15m", "eth_5m", "xrp_15m"];
    const rows = switchMatrix(coins, disabled, hidden);
    expect(offFromMatrix(rows, "recording")).toEqual(offKeysFor(coins, disabled));
    expect(offFromMatrix(rows, "recording")).toEqual(["eth_5m", "sol_15m"]);
    expect(offFromMatrix(rows, "visible")).toEqual(offKeysFor(coins, hidden));
    expect(offFromMatrix(rows, "visible")).toEqual(["eth_5m", "btc_15m"]);
  });

  it("矩阵 → 键集合 → 矩阵:逐格勾选(两列各自开 → 关 → 开)后再画一遍,格子与勾选一致,另一列不受影响", () => {
    let disabled: string[] = [];
    let hidden: string[] = [];
    // 录制关 sol 15m,露出关 btc 5m 与 sol 15m
    disabled = toggleSwitch(disabled, "sol_15m", false);
    hidden = toggleSwitch(hidden, "btc_5m", false);
    hidden = toggleSwitch(hidden, "sol_15m", false);
    let rows = switchMatrix(coins, disabled, hidden);
    const sol15 = () => rows[2].cells[1];
    expect(sol15()).toEqual({ duration: "15m", key: "sol_15m", recording: false, visible: false });
    expect(rows[1].cells[0]).toMatchObject({ key: "btc_5m", recording: true, visible: false });
    // 只把 sol 15m 的露出打开:录制那一列仍是关的
    hidden = toggleSwitch(hidden, "sol_15m", true);
    rows = switchMatrix(coins, disabled, hidden);
    expect(sol15()).toMatchObject({ recording: false, visible: true });
    // 再把录制打开:回到全开,露出那一列只剩 btc 5m
    disabled = toggleSwitch(disabled, "sol_15m", true);
    rows = switchMatrix(coins, disabled, hidden);
    expect(offFromMatrix(rows, "recording")).toEqual([]);
    expect(offFromMatrix(rows, "visible")).toEqual(["btc_5m"]);
  });

  it("整行按钮各管一列:「录制全关」不动露出,「露出全关」不动录制;全开回到原样", () => {
    const disabled = setCoinSwitches([], "btc", false);
    const hidden = setCoinSwitches(["eth_15m"], "sol", false);
    const rows = switchMatrix(coins, disabled, hidden);
    expect(rows.map((r) => r.cells.map((c) => [c.recording, c.visible]))).toEqual([
      [[true, true], [true, false]], // eth
      [[false, true], [false, true]], // btc:只关了录制
      [[true, false], [true, false]], // sol:只关了露出
    ]);
    expect(setCoinSwitches(disabled, "btc", true)).toEqual([]);
    expect(setCoinSwitches(hidden, "sol", true)).toEqual(["eth_15m"]);
  });
});

describe("toggleSwitch / setCoinSwitches(对任一组关掉的键通用)", () => {
  it("关一格 = 加键,开一格 = 去键;重复操作幂等;不改入参", () => {
    const keys = ["eth_5m"];
    const off = toggleSwitch(keys, "btc_5m", false);
    expect(off).toEqual(["eth_5m", "btc_5m"]);
    expect(toggleSwitch(off, "btc_5m", false)).toEqual(["eth_5m", "btc_5m"]);
    expect(toggleSwitch(off, "eth_5m", true)).toEqual(["btc_5m"]);
    expect(toggleSwitch(off, "sol_5m", true)).toEqual(["eth_5m", "btc_5m"]);
    expect(keys).toEqual(["eth_5m"]);
  });

  it("整行全关 / 全开只动这个币的 5m + 15m,别的币不受影响;不改入参", () => {
    const keys = ["eth_15m", "btc_5m"];
    const allOff = setCoinSwitches(keys, "btc", false);
    expect(allOff).toEqual(["eth_15m", "btc_5m", "btc_15m"]);
    expect(setCoinSwitches(allOff, "btc", true)).toEqual(["eth_15m"]);
    expect(keys).toEqual(["eth_15m", "btc_5m"]);
  });
});

describe("offKeysFor", () => {
  it("保存时只留还在币种列表里的币的键(删掉的币,它的键随之丢掉),按 coins × [5m, 15m] 排序、去重", () => {
    expect(offKeysFor(["eth", "btc"], ["btc_15m", "doge_5m", "eth_5m", "btc_5m", "btc_5m"])).toEqual([
      "eth_5m",
      "btc_5m",
      "btc_15m",
    ]);
  });

  it("全开 → [];币种为空 → []", () => {
    expect(offKeysFor(["btc"], [])).toEqual([]);
    expect(offKeysFor([], ["btc_5m"])).toEqual([]);
  });
});

describe("switchSummary", () => {
  it("关掉的条数只数币种列表里的;总数 = 币种 × 2;录制与露出各算各的", () => {
    expect(switchSummary(["btc", "eth"], ["btc_5m", "doge_5m"])).toEqual({ off: 1, total: 4 });
    expect(switchSummary(["btc", "eth"], ["eth_5m", "eth_15m", "sol_5m"])).toEqual({ off: 2, total: 4 });
    expect(switchSummary([], [])).toEqual({ off: 0, total: 0 });
  });
});

import { describe, expect, it } from "vitest";
import {
  disabledKeysFor,
  parseCoinsText,
  setCoinSwitches,
  switchMatrix,
  switchSummary,
  toggleSwitch,
} from "./updownSwitchView";

// /manage 涨跌模拟「策略开关」矩阵的纯逻辑(与渲染分开才测得动 —— updownSessionView 同一纪律)。
// 一条策略 = 币种 × 周期,键 = slugs.marketTypeKey(`btc_5m`);设置里只存关掉的键(disabledKeys),[] = 全开。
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
  it("行 = 币种(输入顺序),列 = 5m / 15m;键与 marketTypeKey 同格式;不在 disabledKeys 里的格开着", () => {
    expect(switchMatrix(["eth", "btc"], ["btc_5m"])).toEqual([
      {
        coin: "eth",
        cells: [
          { duration: "5m", key: "eth_5m", on: true },
          { duration: "15m", key: "eth_15m", on: true },
        ],
      },
      {
        coin: "btc",
        cells: [
          { duration: "5m", key: "btc_5m", on: false },
          { duration: "15m", key: "btc_15m", on: true },
        ],
      },
    ]);
  });

  it("币种列表改动后行随之增减:新币默认启用,不在列表里的币的键不画", () => {
    const rows = switchMatrix(["btc", "zec"], ["doge_5m", "btc_15m"]);
    expect(rows.map((r) => r.coin)).toEqual(["btc", "zec"]);
    expect(rows[1].cells.every((c) => c.on)).toBe(true);
    expect(rows.flatMap((r) => r.cells).filter((c) => !c.on).map((c) => c.key)).toEqual(["btc_15m"]);
  });
});

describe("toggleSwitch / setCoinSwitches", () => {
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

describe("disabledKeysFor", () => {
  it("保存时只留还在币种列表里的币的键(删掉的币,它的键随之丢掉),按 coins × [5m, 15m] 排序、去重", () => {
    expect(disabledKeysFor(["eth", "btc"], ["btc_15m", "doge_5m", "eth_5m", "btc_5m", "btc_5m"])).toEqual([
      "eth_5m",
      "btc_5m",
      "btc_15m",
    ]);
  });

  it("全开 → [];币种为空 → []", () => {
    expect(disabledKeysFor(["btc"], [])).toEqual([]);
    expect(disabledKeysFor([], ["btc_5m"])).toEqual([]);
  });
});

describe("switchSummary", () => {
  it("关闭条数只数币种列表里的;总数 = 币种 × 2", () => {
    expect(switchSummary(["btc", "eth"], ["btc_5m", "doge_5m"])).toEqual({ off: 1, total: 4 });
    expect(switchSummary([], [])).toEqual({ off: 0, total: 0 });
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";
import { openDb } from "../db";
import {
  allStrategiesOff,
  DEFAULT_UPDOWN_SETTINGS,
  getUpdownSettings,
  isStrategyEnabled,
  isStrategyVisible,
  normalizeStrategyKeys,
  setUpdownSettings,
  STRATEGY_KEY_RE,
  visibleStrategyKeys,
} from "./settings";

describe("updown settings", () => {
  afterEach(vi.restoreAllMocks);

  it("无配置行 → 默认:关、8 币、5m $20 / 15m $60、延迟 250ms、不公开、路径 7 天、轮 90 天、全开、全露出", () => {
    const db = openDb(":memory:");
    expect(getUpdownSettings(db)).toEqual(DEFAULT_UPDOWN_SETTINGS);
    expect(DEFAULT_UPDOWN_SETTINGS).toMatchObject({
      enabled: false,
      coins: ["btc", "eth", "sol", "xrp", "doge", "bnb", "hype", "zec"],
      notional: { "5m": 20, "15m": 60 },
      execDelayMs: 250,
      publicVisible: false,
      showControlGroup: false,
      pathRetentionDays: 7,
      cycleRetentionDays: 90,
      disabledKeys: [],
      hiddenKeys: [],
    });
    db.close();
  });

  it("写入归一化:币种小写去重去空,坏字段逐个回默认,只有真变更才写 config_history", () => {
    const db = openDb(":memory:");
    setUpdownSettings(db, {
      ...DEFAULT_UPDOWN_SETTINGS,
      enabled: true,
      coins: ["BTC", " eth ", "btc", "", "sol"],
      notional: { "5m": 25, "15m": Number.NaN },
      execDelayMs: 99_999,
    });
    const s = getUpdownSettings(db);
    expect(s.enabled).toBe(true);
    expect(s.coins).toEqual(["btc", "eth", "sol"]);
    expect(s.notional).toEqual({ "5m": 25, "15m": 60 });
    expect(s.execDelayMs).toBe(250);
    const hist = () => (db.prepare("SELECT COUNT(*) AS n FROM config_history WHERE key='updown_sim'").get() as { n: number }).n;
    expect(hist()).toBe(1);
    setUpdownSettings(db, s);
    expect(hist()).toBe(1);
    db.close();
  });

  it("损坏的 JSON → 默认值不抛", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const db = openDb(":memory:");
    db.prepare("INSERT INTO config (key, value) VALUES ('updown_sim', '{bad')").run();
    expect(getUpdownSettings(db)).toEqual(DEFAULT_UPDOWN_SETTINGS);
    db.close();
  });

  it("损坏的 JSON → console.warn 恰好一次,带 [updown] 前缀", () => {
    const db = openDb(":memory:");
    db.prepare("INSERT INTO config (key, value) VALUES ('updown_sim', '{bad')").run();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    getUpdownSettings(db);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("[updown]"));
    db.close();
  });

  it("读侧同样归一化:绕过 set 直接写进库的原始行,坏字段逐个回默认、好字段保留", () => {
    const db = openDb(":memory:");
    db.prepare(
      `INSERT INTO config (key, value) VALUES ('updown_sim', '{"enabled":true,"coins":"btc","notional":{"5m":25,"15m":"x"},"execDelayMs":-1,"pathRetentionDays":9999}')`,
    ).run();
    expect(getUpdownSettings(db)).toEqual({
      enabled: true,
      coins: ["btc", "eth", "sol", "xrp", "doge", "bnb", "hype", "zec"],
      notional: { "5m": 25, "15m": 60 },
      execDelayMs: 250,
      publicVisible: false,
      showControlGroup: false,
      pathRetentionDays: 7,
      cycleRetentionDays: 90,
      disabledKeys: [],
      hiddenKeys: [],
    });
    db.close();
  });

  it("数值字段只认有限数字:null / 空串 / 布尔不做 Number() 强转,回各字段默认", () => {
    const db = openDb(":memory:");
    db.prepare(
      `INSERT INTO config (key, value) VALUES ('updown_sim', '{"execDelayMs":null,"cycleRetentionDays":"","pathRetentionDays":true}')`,
    ).run();
    const s = getUpdownSettings(db);
    expect(s.execDelayMs).toBe(250);
    expect(s.cycleRetentionDays).toBe(90);
    expect(s.pathRetentionDays).toBe(7);
    db.close();
  });

  it("config_history:首写记 1 条,之后的真变更再记 1 条,同值重写不记", () => {
    const db = openDb(":memory:");
    const hist = () => (db.prepare("SELECT COUNT(*) AS n FROM config_history WHERE key='updown_sim'").get() as { n: number }).n;
    setUpdownSettings(db, { ...DEFAULT_UPDOWN_SETTINGS, enabled: true });
    expect(hist()).toBe(1);
    setUpdownSettings(db, { ...DEFAULT_UPDOWN_SETTINGS, enabled: false });
    expect(hist()).toBe(2);
    setUpdownSettings(db, { ...DEFAULT_UPDOWN_SETTINGS, enabled: false });
    expect(hist()).toBe(2);
    db.close();
  });
});

describe("updown settings · 每条策略单独开关(disabledKeys)", () => {
  /** 绕过 set 直接写进库的原始行(读侧归一化的用例)。 */
  const rawRow = (value: Record<string, unknown>) => {
    const db = openDb(":memory:");
    db.prepare("INSERT INTO config (key, value) VALUES ('updown_sim', ?)").run(JSON.stringify(value));
    return db;
  };

  it("向后兼容:加字段之前写下的旧配置行没有 disabledKeys → 读成 [](全开),其它字段照旧", () => {
    const db = rawRow({ enabled: true, coins: ["btc", "eth"], notional: { "5m": 25, "15m": 60 } });
    const s = getUpdownSettings(db);
    expect(s.disabledKeys).toEqual([]);
    expect(s).toMatchObject({ enabled: true, coins: ["btc", "eth"], notional: { "5m": 25, "15m": 60 } });
    db.close();
  });

  it("非数组(字符串 / 对象 / null / 数字)→ [],每次读各记一行 [updown] 警告;字段缺失不警告", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const bad of ["btc_5m", { btc_5m: true }, null, 7]) {
      warn.mockClear();
      const db = rawRow({ enabled: true, coins: ["btc"], disabledKeys: bad });
      expect(getUpdownSettings(db).disabledKeys).toEqual([]);
      expect(warn.mock.calls).toEqual([["[updown] settings: disabledKeys malformed, treating as []"]]);
      db.close();
    }
    warn.mockClear();
    const db = rawRow({ enabled: true, coins: ["btc"] });
    expect(getUpdownSettings(db).disabledKeys).toEqual([]);
    expect(warn).not.toHaveBeenCalled();
    db.close();
    warn.mockRestore();
  });

  it("归一化:去空白、小写、去重;非字符串与格式不合法的键丢掉;只留币种在 coins 里的键", () => {
    const db = openDb(":memory:");
    setUpdownSettings(db, {
      ...DEFAULT_UPDOWN_SETTINGS,
      coins: ["btc", "eth", "sol"],
      disabledKeys: [
        " BTC_5m ", // 去空白 + 小写 → btc_5m
        "btc_5m", // 重复
        "eth_15M", // 小写 → eth_15m
        "sol_1h", // 周期不合法
        "sol-5m", // 分隔符不合法
        "b_5m", // 币种太短
        "doge_5m", // 币种不在 coins 里
        42 as unknown as string, // 非字符串
      ],
    });
    expect(getUpdownSettings(db).disabledKeys).toEqual(["btc_5m", "eth_15m"]);
    db.close();
  });

  it("按 coins × [5m, 15m] 的固定顺序落库:同一集合换个顺序保存不算变更,不写 config_history", () => {
    const db = openDb(":memory:");
    const hist = () => (db.prepare("SELECT COUNT(*) AS n FROM config_history WHERE key='updown_sim'").get() as { n: number }).n;
    const base = { ...DEFAULT_UPDOWN_SETTINGS, coins: ["eth", "btc"] };
    setUpdownSettings(db, { ...base, disabledKeys: ["btc_15m", "eth_5m", "btc_5m"] });
    expect(getUpdownSettings(db).disabledKeys).toEqual(["eth_5m", "btc_5m", "btc_15m"]);
    expect(hist()).toBe(1);
    setUpdownSettings(db, { ...base, disabledKeys: ["btc_5m", "btc_15m", "eth_5m"] });
    expect(hist()).toBe(1);
    db.close();
  });

  it("币种从 coins 里删掉,它的键随之消失;再加回来默认是开着的", () => {
    const db = openDb(":memory:");
    setUpdownSettings(db, { ...DEFAULT_UPDOWN_SETTINGS, coins: ["btc", "doge"], disabledKeys: ["doge_5m", "btc_15m"] });
    expect(getUpdownSettings(db).disabledKeys).toEqual(["btc_15m", "doge_5m"]);
    setUpdownSettings(db, { ...getUpdownSettings(db), coins: ["btc"] });
    expect(getUpdownSettings(db).disabledKeys).toEqual(["btc_15m"]);
    setUpdownSettings(db, { ...getUpdownSettings(db), coins: ["btc", "doge"] });
    expect(getUpdownSettings(db).disabledKeys).toEqual(["btc_15m"]);
    db.close();
  });

  it("默认值与读回的设置互不共享数组:改返回值不会改到 DEFAULT_UPDOWN_SETTINGS", () => {
    const db = openDb(":memory:");
    getUpdownSettings(db).disabledKeys.push("btc_5m");
    expect(DEFAULT_UPDOWN_SETTINGS.disabledKeys).toEqual([]);
    expect(getUpdownSettings(db).disabledKeys).toEqual([]);
    db.close();
  });

  it("键格式 = slugs.marketTypeKey(`${coin}_${duration}`);管理 API 的 zod 与归一化共用同一个正则", () => {
    expect(STRATEGY_KEY_RE.test("btc_5m")).toBe(true);
    expect(STRATEGY_KEY_RE.test("hype_15m")).toBe(true);
    for (const bad of ["BTC_5m", "btc_1h", "btc-5m", "b_5m", "abcdefghijk_5m", "btc_5m "]) {
      expect(STRATEGY_KEY_RE.test(bad)).toBe(false);
    }
  });
});

describe("isStrategyEnabled", () => {
  const on = { ...DEFAULT_UPDOWN_SETTINGS, enabled: true, disabledKeys: ["btc_5m"] };

  it("总开关开着:只有 disabledKeys 里的那条是关的,同币另一周期、别的币都开着", () => {
    expect(isStrategyEnabled(on, "btc", "5m")).toBe(false);
    expect(isStrategyEnabled(on, "btc", "15m")).toBe(true);
    expect(isStrategyEnabled(on, "eth", "5m")).toBe(true);
  });

  it("总开关是主闸:关着时每条策略都是关的,不看 disabledKeys", () => {
    const off = { ...on, enabled: false };
    expect(isStrategyEnabled(off, "btc", "5m")).toBe(false);
    expect(isStrategyEnabled(off, "eth", "15m")).toBe(false);
    expect(isStrategyEnabled({ ...off, disabledKeys: [] }, "eth", "15m")).toBe(false);
  });

  it("删掉的币视为关闭:币种不在 coins 里 → false(它留下的 upcoming / 在跑市场按关闭处理)", () => {
    const s = { ...on, coins: ["btc", "eth"], disabledKeys: [] };
    expect(isStrategyEnabled(s, "eth", "5m")).toBe(true);
    expect(isStrategyEnabled(s, "doge", "5m")).toBe(false);
    expect(isStrategyEnabled(s, "doge", "15m")).toBe(false);
  });
});

describe("allStrategiesOff", () => {
  it("disabledKeys 覆盖全部 coins × [5m, 15m] 才算全部关闭(总开关开着时这是合法状态,不是故障)", () => {
    const coins = ["btc", "eth"];
    expect(allStrategiesOff({ coins, disabledKeys: ["btc_5m", "btc_15m", "eth_5m", "eth_15m"] })).toBe(true);
    expect(allStrategiesOff({ coins, disabledKeys: ["btc_5m", "btc_15m", "eth_5m"] })).toBe(false);
    expect(allStrategiesOff({ coins, disabledKeys: [] })).toBe(false);
  });

  it("币种为空不算全部关闭;不在 coins 里的键不参与判定", () => {
    expect(allStrategiesOff({ coins: [], disabledKeys: [] })).toBe(false);
    expect(allStrategiesOff({ coins: ["btc"], disabledKeys: ["btc_5m", "eth_15m"] })).toBe(false);
    expect(allStrategiesOff({ coins: ["btc"], disabledKeys: ["btc_5m", "btc_15m", "eth_15m"] })).toBe(true);
  });
});

describe("normalizeStrategyKeys(录制 disabledKeys 与露出 hiddenKeys 共用)", () => {
  it("去空白、小写、去重;非字符串与格式不合法的键丢掉;只留币种在 coins 里的;按 coins × [5m, 15m] 固定顺序输出", () => {
    expect(
      normalizeStrategyKeys(["eth", "btc"], [" BTC_15m ", "btc_15m", "eth_5M", "sol_5m", "btc-5m", "btc_1h", 42, null]),
    ).toEqual(["eth_5m", "btc_15m"]);
  });

  it("非数组(字符串 / 对象 / null / 数字)→ []", () => {
    for (const bad of ["btc_5m", { btc_5m: true }, null, 7, undefined]) {
      expect(normalizeStrategyKeys(["btc"], bad)).toEqual([]);
    }
  });

  it("两个字段走同一套归一化:同一份原始输入写进 disabledKeys 与 hiddenKeys,读回逐字相同", () => {
    const db = openDb(":memory:");
    const raw = [" ETH_15m", "btc_5m", "btc_5m", "doge_5m", "sol-5m"];
    setUpdownSettings(db, { ...DEFAULT_UPDOWN_SETTINGS, coins: ["btc", "eth"], disabledKeys: raw, hiddenKeys: raw });
    const s = getUpdownSettings(db);
    expect(s.disabledKeys).toEqual(["btc_5m", "eth_15m"]);
    expect(s.hiddenKeys).toEqual(s.disabledKeys);
    db.close();
  });
});

describe("updown settings · 每条策略露出开关(hiddenKeys)", () => {
  const rawRow = (value: Record<string, unknown>) => {
    const db = openDb(":memory:");
    db.prepare("INSERT INTO config (key, value) VALUES ('updown_sim', ?)").run(JSON.stringify(value));
    return db;
  };

  it("向后兼容:加字段之前写下的旧配置行没有 hiddenKeys → 读成 [](全露出),disabledKeys 照旧", () => {
    const db = rawRow({ enabled: true, coins: ["btc", "eth"], disabledKeys: ["btc_5m"] });
    const s = getUpdownSettings(db);
    expect(s.hiddenKeys).toEqual([]);
    expect(s.disabledKeys).toEqual(["btc_5m"]);
    db.close();
  });

  it("非数组 → [] 并记一行 [updown] 警告(只点名坏掉的那个字段);非法键丢掉不警告", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const bad of ["btc_5m", { btc_5m: true }, null, 7]) {
      warn.mockClear();
      const db = rawRow({ coins: ["btc"], disabledKeys: ["btc_5m"], hiddenKeys: bad });
      expect(getUpdownSettings(db)).toMatchObject({ hiddenKeys: [], disabledKeys: ["btc_5m"] });
      expect(warn.mock.calls).toEqual([["[updown] settings: hiddenKeys malformed, treating as []"]]);
      db.close();
    }
    warn.mockClear();
    const db = rawRow({ coins: ["btc"], hiddenKeys: ["BTC_15M", "btc_1h"] });
    expect(getUpdownSettings(db).hiddenKeys).toEqual(["btc_15m"]);
    expect(warn).not.toHaveBeenCalled();
    db.close();
    warn.mockRestore();
  });

  it("与 disabledKeys 互相独立:只改一个,另一个不动;同一个键可以既关录制又不露出", () => {
    const db = openDb(":memory:");
    const base = { ...DEFAULT_UPDOWN_SETTINGS, coins: ["btc", "eth"] };
    setUpdownSettings(db, { ...base, disabledKeys: ["btc_5m"], hiddenKeys: ["eth_15m"] });
    expect(getUpdownSettings(db)).toMatchObject({ disabledKeys: ["btc_5m"], hiddenKeys: ["eth_15m"] });
    setUpdownSettings(db, { ...getUpdownSettings(db), hiddenKeys: ["btc_5m", "eth_15m"] });
    expect(getUpdownSettings(db)).toMatchObject({ disabledKeys: ["btc_5m"], hiddenKeys: ["btc_5m", "eth_15m"] });
    setUpdownSettings(db, { ...getUpdownSettings(db), disabledKeys: [] });
    expect(getUpdownSettings(db)).toMatchObject({ disabledKeys: [], hiddenKeys: ["btc_5m", "eth_15m"] });
    db.close();
  });

  it("币种从 coins 里删掉,它的露出键随之消失(同 disabledKeys);再加回来默认露出", () => {
    const db = openDb(":memory:");
    setUpdownSettings(db, { ...DEFAULT_UPDOWN_SETTINGS, coins: ["btc", "doge"], hiddenKeys: ["doge_15m", "btc_5m"] });
    expect(getUpdownSettings(db).hiddenKeys).toEqual(["btc_5m", "doge_15m"]);
    setUpdownSettings(db, { ...getUpdownSettings(db), coins: ["btc"] });
    expect(getUpdownSettings(db).hiddenKeys).toEqual(["btc_5m"]);
    setUpdownSettings(db, { ...getUpdownSettings(db), coins: ["btc", "doge"] });
    expect(getUpdownSettings(db).hiddenKeys).toEqual(["btc_5m"]);
    db.close();
  });

  it("同一集合换个顺序保存不算变更,不写 config_history", () => {
    const db = openDb(":memory:");
    const hist = () => (db.prepare("SELECT COUNT(*) AS n FROM config_history WHERE key='updown_sim'").get() as { n: number }).n;
    const base = { ...DEFAULT_UPDOWN_SETTINGS, coins: ["eth", "btc"] };
    setUpdownSettings(db, { ...base, hiddenKeys: ["btc_15m", "eth_5m"] });
    expect(hist()).toBe(1);
    setUpdownSettings(db, { ...base, hiddenKeys: ["eth_5m", "btc_15m"] });
    expect(hist()).toBe(1);
    db.close();
  });

  it("默认值与读回的设置互不共享数组:改返回值不会改到 DEFAULT_UPDOWN_SETTINGS", () => {
    const db = openDb(":memory:");
    getUpdownSettings(db).hiddenKeys.push("btc_5m");
    expect(DEFAULT_UPDOWN_SETTINGS.hiddenKeys).toEqual([]);
    expect(getUpdownSettings(db).hiddenKeys).toEqual([]);
    db.close();
  });
});

describe("visibleStrategyKeys / isStrategyVisible", () => {
  const s = { ...DEFAULT_UPDOWN_SETTINGS, coins: ["eth", "btc"], hiddenKeys: ["btc_5m"] };

  it("coins × [5m, 15m] 去掉 hiddenKeys,按 coins 顺序;默认全露出 = 全部键", () => {
    expect(visibleStrategyKeys(s)).toEqual(["eth_5m", "eth_15m", "btc_15m"]);
    expect(visibleStrategyKeys({ coins: ["btc"], hiddenKeys: [] })).toEqual(["btc_5m", "btc_15m"]);
    expect(visibleStrategyKeys({ coins: ["btc"], hiddenKeys: ["btc_5m", "btc_15m"] })).toEqual([]);
  });

  it("不在 coins 里的隐藏键不起作用;与录制开关、总开关、公开可见无关", () => {
    expect(visibleStrategyKeys({ coins: ["btc"], hiddenKeys: ["eth_5m"] })).toEqual(["btc_5m", "btc_15m"]);
    const recordingOff = { ...s, enabled: false, publicVisible: false, disabledKeys: ["eth_5m", "eth_15m"] };
    expect(visibleStrategyKeys(recordingOff)).toEqual(["eth_5m", "eth_15m", "btc_15m"]);
    expect(isStrategyVisible(recordingOff, "eth", "5m")).toBe(true);
  });

  it("isStrategyVisible 与 visibleStrategyKeys 同一判定:隐藏 → false;币种已从 coins 删掉 → false", () => {
    expect(isStrategyVisible(s, "btc", "5m")).toBe(false);
    expect(isStrategyVisible(s, "btc", "15m")).toBe(true);
    expect(isStrategyVisible(s, "eth", "5m")).toBe(true);
    expect(isStrategyVisible(s, "doge", "5m")).toBe(false);
  });
});

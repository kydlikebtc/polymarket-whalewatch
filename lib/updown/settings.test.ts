import { afterEach, describe, expect, it, vi } from "vitest";
import { openDb } from "../db";
import { DEFAULT_UPDOWN_SETTINGS, getUpdownSettings, setUpdownSettings } from "./settings";

describe("updown settings", () => {
  afterEach(vi.restoreAllMocks);

  it("无配置行 → 默认:关、8 币、5m $20 / 15m $60、延迟 250ms、不公开、路径 14 天、轮 90 天", () => {
    const db = openDb(":memory:");
    expect(getUpdownSettings(db)).toEqual(DEFAULT_UPDOWN_SETTINGS);
    expect(DEFAULT_UPDOWN_SETTINGS).toMatchObject({
      enabled: false,
      coins: ["btc", "eth", "sol", "xrp", "doge", "bnb", "hype", "zec"],
      notional: { "5m": 20, "15m": 60 },
      execDelayMs: 250,
      publicVisible: false,
      showControlGroup: false,
      pathRetentionDays: 14,
      cycleRetentionDays: 90,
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
      pathRetentionDays: 14,
      cycleRetentionDays: 90,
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
    expect(s.pathRetentionDays).toBe(14);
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

import { describe, expect, it } from "vitest";
import { openDb } from "../db";
import { DEFAULT_UPDOWN_SETTINGS, getUpdownSettings, setUpdownSettings } from "./settings";

describe("updown settings", () => {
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
    const db = openDb(":memory:");
    db.prepare("INSERT INTO config (key, value) VALUES ('updown_sim', '{bad')").run();
    expect(getUpdownSettings(db)).toEqual(DEFAULT_UPDOWN_SETTINGS);
    db.close();
  });
});

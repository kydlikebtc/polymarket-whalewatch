import { afterEach, describe, expect, it } from "vitest";
import { openDb } from "./db";
import { marketUrl, NO_REFERRAL, getReferralParams } from "./polymarketLinks";
import {
  readReferralStored,
  REFERRAL_CONFIG_KEY,
  REFERRAL_REFRESH_MS,
  refreshReferralParams,
  resetReferralForTests,
  writeReferral,
} from "./referral";

afterEach(() => resetReferralForTests());

const history = (db: ReturnType<typeof openDb>) =>
  db
    .prepare("SELECT value FROM config_history WHERE key = ? ORDER BY id")
    .all(REFERRAL_CONFIG_KEY) as { value: string | null }[];

describe("referral_params 存取", () => {
  it("没有这个键 = 不带参数", () => {
    const db = openDb(":memory:");
    expect(readReferralStored(db)).toEqual({
      prediction: [],
      perps: [],
      source: {},
      updatedAt: null,
    });
    expect(refreshReferralParams(db, { force: true })).toBe(NO_REFERRAL);
  });

  it("写一组不动另一组；真有变化才留 config_history；两组都清掉就删键", () => {
    const db = openDb(":memory:");
    writeReferral(
      db,
      "prediction",
      [["ref", "a"]],
      "https://polymarket.com/?ref=a",
      100,
    );
    writeReferral(
      db,
      "perps",
      [["r", "p"]],
      "https://polymarket.com/perps?r=p",
      200,
    );
    const s = readReferralStored(db);
    expect(s.prediction).toEqual([["ref", "a"]]);
    expect(s.perps).toEqual([["r", "p"]]);
    expect(s.source).toEqual({
      prediction: "https://polymarket.com/?ref=a",
      perps: "https://polymarket.com/perps?r=p",
    });
    expect(s.updatedAt).toBe(200);
    // 写完立刻生效
    expect(marketUrl("e")).toBe("https://polymarket.com/event/e?ref=a");
    expect(history(db)).toHaveLength(2);
    writeReferral(db, "prediction", [], null, 300);
    expect(readReferralStored(db).source).toEqual({
      perps: "https://polymarket.com/perps?r=p",
    });
    expect(marketUrl("e")).toBe("https://polymarket.com/event/e");
    writeReferral(db, "perps", [], null, 400);
    expect(
      db.prepare("SELECT 1 FROM config WHERE key = ?").get(REFERRAL_CONFIG_KEY),
    ).toBeUndefined();
    expect(history(db).at(-1)?.value).toBeNull();
    // 再清一次：没变化，不留记录
    const n = history(db).length;
    writeReferral(db, "perps", [], null, 500);
    expect(history(db)).toHaveLength(n);
  });

  it("库里的坏值当没填；坏 JSON 不抛错", () => {
    const db = openDb(":memory:");
    db.prepare("INSERT INTO config (key, value) VALUES (?, ?)").run(
      REFERRAL_CONFIG_KEY,
      JSON.stringify({
        prediction: [
          ["a b", "1"],
          ["ok", "<x>"],
        ],
        perps: [["r", "1"]],
      }),
    );
    expect(readReferralStored(db).prediction).toEqual([]);
    expect(readReferralStored(db).perps).toEqual([["r", "1"]]);
    db.prepare("UPDATE config SET value = '{' WHERE key = ?").run(
      REFERRAL_CONFIG_KEY,
    );
    expect(readReferralStored(db).prediction).toEqual([]);
  });

  it("刷新按 60 秒节流；读失败保留原值", () => {
    const db = openDb(":memory:");
    refreshReferralParams(db, { nowMs: 1_000_000 });
    db.prepare("INSERT INTO config (key, value) VALUES (?, ?)").run(
      REFERRAL_CONFIG_KEY,
      JSON.stringify({ prediction: [["ref", "z"]], perps: [] }),
    );
    expect(
      refreshReferralParams(db, { nowMs: 1_000_000 + REFERRAL_REFRESH_MS - 1 }),
    ).toBe(NO_REFERRAL);
    expect(
      refreshReferralParams(db, { nowMs: 1_000_000 + REFERRAL_REFRESH_MS })
        .prediction,
    ).toEqual([["ref", "z"]]);
    db.close();
    expect(refreshReferralParams(db, { force: true }).prediction).toEqual([
      ["ref", "z"],
    ]);
    expect(getReferralParams().prediction).toEqual([["ref", "z"]]);
  });
});

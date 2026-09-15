import { describe, it, expect } from "vitest";
import { openDb } from "./db";
import {
  DEFAULT_FOLLOW_DISPLAY,
  getFollowDisplaySettings,
  setFollowDisplaySettings,
  isStrategyVisible,
  strategyKey,
} from "./followDisplaySettings";

const CONFIG_KEY = "follow_display_settings";

describe("followDisplaySettings", () => {
  it("没配过 = 四块全开 · 参数隐藏 · 全档露出", () => {
    const db = openDb(":memory:");
    // 默认值不是随手定的:四个模块全开 = 不改变已经在线上的样子(开关是给
    // 运营之后收的,不是上线即收);showParams=false 才是这一轮的需求本身;
    // visibleCodes=null = 全档露出,与今天的行为一致。
    expect(getFollowDisplaySettings(db)).toEqual(DEFAULT_FOLLOW_DISPLAY);
    expect(DEFAULT_FOLLOW_DISPLAY.showParams).toBe(false);
    expect(DEFAULT_FOLLOW_DISPLAY.visibleCodes).toBeNull();
    db.close();
  });

  it("往返读写", () => {
    const db = openDb(":memory:");
    setFollowDisplaySettings(db, {
      cards: true,
      curve: false,
      matrix: false,
      positions: true,
      showParams: true,
      visibleCodes: ["whale_follow", "mega_whale"],
    });
    const s = getFollowDisplaySettings(db);
    expect(s.curve).toBe(false);
    expect(s.positions).toBe(true);
    expect(s.showParams).toBe(true);
    expect(s.visibleCodes).toEqual(["whale_follow", "mega_whale"]);
    db.close();
  });

  it("坏 JSON 回落默认,不炸", () => {
    const db = openDb(":memory:");
    db.prepare("INSERT INTO config (key, value) VALUES (?, ?)").run(
      CONFIG_KEY,
      "{not json",
    );
    expect(getFollowDisplaySettings(db)).toEqual(DEFAULT_FOLLOW_DISPLAY);
    db.close();
  });

  it("单个字段是脏值时只回退那一个,其余照读", () => {
    const db = openDb(":memory:");
    // 坏配置不该变成意外行为:一个字段写坏不能把整张配置打回默认 ——
    // 那会让运营刚关掉的模块在下次读取时自己开回来。
    db.prepare("INSERT INTO config (key, value) VALUES (?, ?)").run(
      CONFIG_KEY,
      JSON.stringify({ cards: "yes", curve: false, showParams: true }),
    );
    const s = getFollowDisplaySettings(db);
    expect(s.cards).toBe(DEFAULT_FOLLOW_DISPLAY.cards); // 脏值 → 默认
    expect(s.curve).toBe(false); // 合法值 → 照读
    expect(s.showParams).toBe(true);
    db.close();
  });

  it("visibleCodes 非数组 → null(全露出),不是「一档都不露」", () => {
    const db = openDb(":memory:");
    // 这条方向很重要:坏值必须倒向「照常露出」而不是「全藏」——
    // 一个写坏的配置把整个策略中心清空,运营会以为是页面挂了。
    db.prepare("INSERT INTO config (key, value) VALUES (?, ?)").run(
      CONFIG_KEY,
      JSON.stringify({ visibleCodes: "whale_follow" }),
    );
    expect(getFollowDisplaySettings(db).visibleCodes).toBeNull();
    db.close();
  });

  it("visibleCodes 空数组要保留 —— 「一档都不露出」是合法的运营动作", () => {
    const db = openDb(":memory:");
    // 与 cardSettings 的 budgetPerMin=0 同一条纪律:空不是坏值,是决定。
    setFollowDisplaySettings(db, {
      ...DEFAULT_FOLLOW_DISPLAY,
      visibleCodes: [],
    });
    expect(getFollowDisplaySettings(db).visibleCodes).toEqual([]);
    db.close();
  });

  it("visibleCodes 去空白 · 丢空串与非字符串 · 去重", () => {
    const db = openDb(":memory:");
    db.prepare("INSERT INTO config (key, value) VALUES (?, ?)").run(
      CONFIG_KEY,
      JSON.stringify({
        visibleCodes: [" whale_follow ", "whale_follow", "", 42, null],
      }),
    );
    expect(getFollowDisplaySettings(db).visibleCodes).toEqual(["whale_follow"]);
    db.close();
  });

  it("写入留审计行 —— 展示面收窄要能回溯是谁、什么时候改的", () => {
    const db = openDb(":memory:");
    setFollowDisplaySettings(db, { ...DEFAULT_FOLLOW_DISPLAY, curve: false });
    const n = db
      .prepare("SELECT COUNT(*) AS n FROM config_history WHERE key = ?")
      .get(CONFIG_KEY) as { n: number };
    expect(n.n).toBe(1);
    db.close();
  });

  it("写入同一份值不重复记审计 —— 60s 自动刷新不该刷出一串假变更", () => {
    const db = openDb(":memory:");
    setFollowDisplaySettings(db, { ...DEFAULT_FOLLOW_DISPLAY, curve: false });
    setFollowDisplaySettings(db, { ...DEFAULT_FOLLOW_DISPLAY, curve: false });
    const n = db
      .prepare("SELECT COUNT(*) AS n FROM config_history WHERE key = ?")
      .get(CONFIG_KEY) as { n: number };
    expect(n.n).toBe(1);
    db.close();
  });
});

describe("strategyKey", () => {
  it("有 code 的档用 code —— id 跨部署不稳定,禁止拿它认档", () => {
    // 生产库 v1 出生,同一档在新库是 7、在升级库里是 9(见 strategyCodes.ts
    // 顶部注释)。白名单落 id 会在换一台部署时静默指向另一档。
    expect(strategyKey("巨鲸")).toBe("whale_follow");
    expect(strategyKey("反超级巨鲸")).toBe("inverse_mega_whale");
  });

  it("没登记 code 的档(运营手工建)回退到档名,不是丢掉", () => {
    // code 为 null 时谎报一个「像 code 的东西」会在将来真分配 code 时冲突;
    // 但白名单必须仍然能点名这一档,否则手工档永远无法被露出。
    expect(strategyKey("运营临时档")).toBe("运营临时档");
  });
});

describe("isStrategyVisible", () => {
  it("visibleCodes=null → 全部露出", () => {
    expect(isStrategyVisible("巨鲸", null)).toBe(true);
    expect(isStrategyVisible("运营临时档", null)).toBe(true);
  });

  it("白名单按 code 命中", () => {
    expect(isStrategyVisible("巨鲸", ["whale_follow"])).toBe(true);
    expect(isStrategyVisible("超级巨鲸", ["whale_follow"])).toBe(false);
  });

  it("白名单空数组 → 一档都不露", () => {
    expect(isStrategyVisible("巨鲸", [])).toBe(false);
  });

  it("手工档按档名命中", () => {
    expect(isStrategyVisible("运营临时档", ["运营临时档"])).toBe(true);
  });
});

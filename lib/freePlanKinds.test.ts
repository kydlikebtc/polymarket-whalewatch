import { describe, it, expect } from "vitest";
import { openDb } from "./db";
import {
  DM_ENABLED_KINDS,
  clampKindsForPlan,
  freePlanHasAnyKind,
  getFreePlanKinds,
  setFreePlanKinds,
} from "./freePlanKinds";
import { DEFAULT_TG_KINDS, type TgKinds } from "./tgTargets";

const NOW = 1_800_000_000;
const all = (v: boolean): TgKinds =>
  Object.fromEntries(
    Object.keys(DEFAULT_TG_KINDS).map((k) => [k, v]),
  ) as TgKinds;

describe("免费层白名单", () => {
  it("出厂状态全关 —— 免费层初始没有任何可自助订阅项", () => {
    // 「新能力一律默认关」的纪律。开放程度是运营杠杆,不是代码里的产品承诺。
    const db = openDb(":memory:");
    expect(Object.values(getFreePlanKinds(db)).some(Boolean)).toBe(false);
    expect(freePlanHasAnyKind(db)).toBe(false);
  });

  it("打开某类后只有那类可订阅", () => {
    const db = openDb(":memory:");
    setFreePlanKinds(db, { large: true }, NOW);
    const k = getFreePlanKinds(db);
    expect(k.large).toBe(true);
    expect(k.consensus).toBe(false);
    expect(freePlanHasAnyKind(db)).toBe(true);
  });

  it("写入留痕到 config_history", () => {
    const db = openDb(":memory:");
    setFreePlanKinds(db, { large: true }, NOW);
    const h = db
      .prepare("SELECT key, changed_at FROM config_history WHERE key = ?")
      .all("free_plan_kinds") as { key: string; changed_at: number }[];
    expect(h).toHaveLength(1);
    expect(h[0].changed_at).toBe(NOW);
  });

  it("坏 JSON 落回全关,不抛", () => {
    const db = openDb(":memory:");
    db.prepare(
      "INSERT INTO config (key, value) VALUES ('free_plan_kinds', '{不是 json')",
    ).run();
    expect(Object.values(getFreePlanKinds(db)).some(Boolean)).toBe(false);
  });

  it("ops 永不进白名单,手工往库里塞 true 也不认", () => {
    const db = openDb(":memory:");
    db.prepare(
      "INSERT INTO config (key, value) VALUES ('free_plan_kinds', ?)",
    ).run(JSON.stringify({ ...all(false), ops: true }));
    expect(getFreePlanKinds(db).ops).toBe(false);

    setFreePlanKinds(db, { ops: true }, NOW);
    expect(getFreePlanKinds(db).ops).toBe(false);
  });
});

describe("clampKindsForPlan —— 唯一裁剪入口", () => {
  it("免费用户提交白名单外的项被静默丢弃", () => {
    // 用 strategy 做样本：第一期私聊闸只放行它，白名单是它之后的第二道。
    const db = openDb(":memory:");
    setFreePlanKinds(db, { strategy: true }, NOW);
    const got = clampKindsForPlan(db, "free", all(true));
    expect(got.strategy).toBe(true);
    expect(got.consensus).toBe(false);
    expect(got.large).toBe(false);
  });

  it("白名单为空时免费用户什么都订不到", () => {
    const db = openDb(":memory:");
    expect(
      Object.values(clampKindsForPlan(db, "free", all(true))).some(Boolean),
    ).toBe(false);
  });

  it("付费与 dev 不受白名单约束（但仍受第一期私聊闸约束）", () => {
    const db = openDb(":memory:");
    for (const plan of ["paid", "dev"] as const) {
      const got = clampKindsForPlan(db, plan, all(true));
      // 白名单为空也放行 strategy —— 证明白名单没在管付费/dev。
      expect(got.strategy).toBe(true);
      // 其余被第一期闸剥掉，与白名单无关。
      expect(got.large).toBe(false);
    }
  });

  it("⚠️ ops 对所有 plan 都被剥掉 —— dev 也不例外", () => {
    // 运维通知含自检细节、熔断状态、存证摘要。dev 是 API 消费者,不是半个 admin。
    const db = openDb(":memory:");
    setFreePlanKinds(db, all(true), NOW);
    for (const plan of ["free", "paid", "dev"] as const) {
      expect(clampKindsForPlan(db, plan, all(true)).ops).toBe(false);
    }
  });

  it("不改动传入对象 —— 调用方的数据不被就地篡改", () => {
    const db = openDb(":memory:");
    const req = all(true);
    clampKindsForPlan(db, "free", req);
    expect(req.large).toBe(true);
  });
});

// --- 第一期私聊只推策略信号(2026-09-15)-----------------------------------
describe("私聊类型闸", () => {
  it("DM_ENABLED_KINDS 第一期只含 strategy", () => {
    expect([...DM_ENABLED_KINDS]).toEqual(["strategy"]);
  });

  // 页面已经不渲染其余选项，但请求体可以伪造 —— 一个 curl 就能让自己进入
  // 大额成交的私聊扇出，而那正是第一期要避开的量。
  it("⚠️ 伪造请求带上其余类型，一律被剥掉", () => {
    const db = openDb(":memory:");
    const got = clampKindsForPlan(db, "paid", all(true));
    expect(got.strategy).toBe(true);
    expect(got.large).toBe(false);
    expect(got.consensus).toBe(false);
    expect(got.cohort).toBe(false);
    expect(got.pulse).toBe(false);
    expect(got.scorecard).toBe(false);
    expect(got.weekly).toBe(false);
    expect(got.ops).toBe(false);
  });

  it("dev 也不例外", () => {
    const db = openDb(":memory:");
    expect(clampKindsForPlan(db, "dev", all(true)).large).toBe(false);
  });

  // 免费白名单是「第一期闸」之后的第二道：即便运营者把 large 放进免费白名单，
  // 第一期闸也会先把它剥掉。两道闸串联，顺序不可颠倒。
  it("免费白名单开了 large，仍被私聊闸挡住", () => {
    const db = openDb(":memory:");
    setFreePlanKinds(db, { large: true }, NOW);
    expect(clampKindsForPlan(db, "free", all(true)).large).toBe(false);
  });
});

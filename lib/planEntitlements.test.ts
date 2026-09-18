import { describe, it, expect } from "vitest";
import { openDb } from "./db";
import {
  DEFAULT_ENTITLEMENTS,
  effectiveTierFor,
  entitlementFor,
  getEntitlements,
  normalizeEntitlements,
  quotaVerdict,
  setEntitlements,
  viewerTier,
} from "./planEntitlements";

const NOW = 1_800_000_000;

describe("档位权益 · 默认与读写(M5)", () => {
  it("出厂值等于设计 §5.4 的表 —— 与今天的常量逐项相等", () => {
    expect(DEFAULT_ENTITLEMENTS).toEqual({
      anon: {
        keyLimit: 0,
        webhookLimit: 0,
        historyDays: 0,
        budgetMultiplier: 0.5,
      },
      free: {
        keyLimit: 0,
        webhookLimit: 0,
        historyDays: 30,
        budgetMultiplier: 1,
      },
      paid: {
        keyLimit: 5,
        webhookLimit: 5,
        historyDays: null,
        budgetMultiplier: 2,
      },
      dev: {
        keyLimit: 5,
        webhookLimit: 5,
        historyDays: null,
        budgetMultiplier: 2,
      },
    });
    const db = openDb(":memory:");
    expect(getEntitlements(db)).toEqual(DEFAULT_ENTITLEMENTS);
  });

  it("写入后可读回;值未变不重复记审计", () => {
    const db = openDb(":memory:");
    setEntitlements(db, { free: { keyLimit: 1 } }, NOW);
    expect(entitlementFor(db, "free").keyLimit).toBe(1);
    expect(entitlementFor(db, "paid")).toEqual(DEFAULT_ENTITLEMENTS.paid);
    setEntitlements(db, { free: { keyLimit: 1 } }, NOW + 1);
    const n = db
      .prepare(
        "SELECT COUNT(*) AS n FROM config_history WHERE key = 'plan_entitlements'",
      )
      .get() as { n: number };
    expect(n.n).toBe(1);
  });

  it("坏 JSON 回默认;单字段坏值只回退该字段", () => {
    const db = openDb(":memory:");
    db.prepare(
      "INSERT INTO config (key, value) VALUES ('plan_entitlements', '{oops')",
    ).run();
    expect(getEntitlements(db)).toEqual(DEFAULT_ENTITLEMENTS);
    db.prepare(
      "INSERT OR REPLACE INTO config (key, value) VALUES ('plan_entitlements', ?)",
    ).run(JSON.stringify({ paid: { keyLimit: "many", webhookLimit: 7 } }));
    expect(entitlementFor(db, "paid")).toEqual({
      ...DEFAULT_ENTITLEMENTS.paid,
      webhookLimit: 7,
    });
  });

  it("夹取区间:上限 50/50/3650/10,下限 0/0/0/0.1;historyDays null 能存能读", () => {
    const out = normalizeEntitlements({
      paid: {
        keyLimit: 999,
        webhookLimit: -3,
        historyDays: 99_999,
        budgetMultiplier: 0,
      },
      free: { historyDays: null },
    });
    expect(out.paid).toEqual({
      keyLimit: 50,
      webhookLimit: 0,
      historyDays: 3650,
      budgetMultiplier: 0.1,
    });
    expect(out.free.historyDays).toBeNull();
  });

  it("historyDays null 通过数据库 round-trip", () => {
    const db = openDb(":memory:");
    // 先写一个数字值
    setEntitlements(db, { paid: { historyDays: 30 } }, NOW);
    expect(entitlementFor(db, "paid").historyDays).toBe(30);
    // 然后改写成 null
    setEntitlements(db, { paid: { historyDays: null } }, NOW + 1);
    // 验证读回的是 null，不是 0，不是默认值
    const actual = entitlementFor(db, "paid").historyDays;
    expect(actual).toBeNull();
    expect(actual).not.toBe(0);
  });
});

describe("effectiveTierFor · 到期感知的有效档位(F1 最终评审)", () => {
  const DAY = 86_400;

  it("free 恒为 free —— 即便脏数据带了到期值也不看它", () => {
    expect(effectiveTierFor({ plan: "free", planUntil: null }, NOW)).toBe(
      "free",
    );
    // grantPlan 对 free 强制 planUntil=NULL,这里防御性覆盖"万一库里有脏
    // 数据"的情况:free 不存在"到期"这个概念,不该因为一个杂散的未来时刻
    // 而走到期分支(那本来也到不了,因为分支条件已排除 plan==='free')。
    expect(effectiveTierFor({ plan: "free", planUntil: NOW + DAY }, NOW)).toBe(
      "free",
    );
  });

  it("未到期的 paid/dev 返回原档", () => {
    expect(effectiveTierFor({ plan: "paid", planUntil: NOW + DAY }, NOW)).toBe(
      "paid",
    );
    expect(effectiveTierFor({ plan: "dev", planUntil: NOW + DAY }, NOW)).toBe(
      "dev",
    );
  });

  it("planUntil 为 null 的 paid/dev(手工不到期授予)返回原档", () => {
    expect(effectiveTierFor({ plan: "paid", planUntil: null }, NOW)).toBe(
      "paid",
    );
    expect(effectiveTierFor({ plan: "dev", planUntil: null }, NOW)).toBe("dev");
  });

  it("已过期的非 free 档 fail-closed 为 free —— 这是本条修复要堵的洞", () => {
    // 这正是清理槽扫描失败/未跑时库里会长期停留的状态:plan 列仍写着
    // paid/dev,只有 planUntil 早已过去。六个推导点里此前只有 isDeliverable
    // 会拦住这种用户,其余五处照单全收。
    expect(effectiveTierFor({ plan: "paid", planUntil: NOW - 1 }, NOW)).toBe(
      "free",
    );
    expect(effectiveTierFor({ plan: "dev", planUntil: NOW - DAY }, NOW)).toBe(
      "free",
    );
  });

  it("边界:planUntil 恰等于 nowSec 视为已过期 —— 与 expirePlans 的 SQL(<=)、isDeliverable 的判据同一边界", () => {
    expect(effectiveTierFor({ plan: "paid", planUntil: NOW }, NOW)).toBe(
      "free",
    );
  });
});

describe("viewerTier / quotaVerdict", () => {
  it("null → anon;admin → admin;用户 → 它的 plan", () => {
    expect(viewerTier(null)).toBe("anon");
    expect(viewerTier({ kind: "admin" })).toBe("admin");
    expect(viewerTier({ kind: "user", userId: 1, plan: "dev" })).toBe("dev");
  });

  it("limit=0 → 403;达到上限 → 409;否则 ok", () => {
    const copy = { none: "no", full: (n: number) => `max ${n}` };
    expect(quotaVerdict(0, 0, copy)).toEqual({
      ok: false,
      status: 403,
      error: "no",
    });
    expect(quotaVerdict(5, 5, copy)).toEqual({
      ok: false,
      status: 409,
      error: "max 5",
    });
    expect(quotaVerdict(5, 4, copy)).toEqual({ ok: true });
  });
});

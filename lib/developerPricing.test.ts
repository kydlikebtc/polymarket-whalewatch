import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { changelogEntries } from "../app/developers/shared";
import { issueApiKey } from "./apiKeys";
import {
  getApiBusinessOpen,
  issueFreeApiKey,
  setApiBusinessOpen,
  setApiFreeKeysOpen,
} from "./apiPlanStore";
import { createBillingOrder, saveBillingProduct } from "./billing";
import { openDb, type DB } from "./db";
import { readDeveloperPricing } from "./developerPricing";
import { readLastChanges } from "./switchLog";
import { upsertUserByTgChat } from "./users";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// T23(Y30):价格页的按钮规则、两个开关、领免费 key、更新日志的解析。

const MANUAL = { BILLING_MANUAL_ENABLED: "1" } as unknown as NodeJS.ProcessEnv;
let db: DB;
beforeEach(() => {
  db = openDb(":memory:");
});
afterEach(() => db.close());

function apiProduct(id: string, apiPlan: string, active = true) {
  saveBillingProduct(db, {
    id,
    name: `API ${apiPlan}`,
    plan: "paid",
    durationDays: 30,
    amountMinor: 2900,
    currency: "usd",
    currencyDecimals: 2,
    active,
    manualEnabled: true,
    manualInstructions: "转账到 …",
    stripePriceId: null,
    billingMode: "prepaid",
    kind: "api",
    apiPlan,
  } as never);
}

const action = (env = MANUAL) =>
  Object.fromEntries(
    readDeveloperPricing(db, env).rows.map((r) => [r.id, r.action.kind]),
  );

describe("价格页按钮", () => {
  it("出厂:没有商品、两个开关关着 → Free 无按钮,Business 和 Enterprise 联系我们,其余暂未开放", () => {
    expect(action()).toEqual({
      free: "none",
      hobby: "none",
      pro: "none",
      business: "contact",
      enterprise: "contact",
    });
  });

  it("上架了 Hobby 商品且有付款方式 → 购买;下架、没有付款方式都不给", () => {
    apiProduct("api-hobby", "hobby");
    expect(action().hobby).toBe("buy");
    expect(action({} as NodeJS.ProcessEnv).hobby).toBe("none");
    apiProduct("api-hobby", "hobby", false);
    expect(action().hobby).toBe("none");
  });

  it("Business 有商品也要开关开着才给购买;下单在服务端同样被拦", () => {
    apiProduct("api-biz", "business");
    expect(action().business).toBe("contact");
    const u = upsertUserByTgChat(db, { chatId: "1" }, 1000);
    expect(() =>
      createBillingOrder(db, {
        userId: u.id,
        productId: "api-biz",
        provider: "manual",
        requestId: "request-0001-abcd",
      }),
    ).toThrow(/not on sale/);
    setApiBusinessOpen(db, true);
    expect(action().business).toBe("buy");
  });

  it("免费 key 开关开着 → Free 是领免费 key", () => {
    setApiFreeKeysOpen(db, true);
    expect(action().free).toBe("free");
  });
});

describe("两个开关", () => {
  it("默认关;改动记进开关记录,前后一样不记", () => {
    expect(getApiBusinessOpen(db)).toBe(false);
    setApiBusinessOpen(db, false);
    expect(readLastChanges(db).api_business_open).toBeUndefined();
    setApiBusinessOpen(db, true);
    expect(readLastChanges(db).api_business_open).toMatchObject({
      from: "关",
      to: "开",
    });
  });
});

describe("领免费 key", () => {
  const issue = (userId: number) =>
    issueFreeApiKey(db, userId, ["large"], (o) => issueApiKey(db, o));

  it("开关关着 403;开了一人一把,第二次 409;key 是 Free 套餐、延迟档", () => {
    const u = upsertUserByTgChat(db, { chatId: "7" }, 1000);
    expect(issue(u.id)).toMatchObject({ ok: false, status: 403 });
    setApiFreeKeysOpen(db, true);
    const r = issue(u.id);
    expect(r.ok).toBe(true);
    const row = db
      .prepare(
        "SELECT tier, api_plan, bus_types FROM api_keys WHERE owner_user_id = ?",
      )
      .get(u.id);
    expect(row).toEqual({
      tier: "delayed",
      api_plan: "free",
      bus_types: '["large"]',
    });
    expect(issue(u.id)).toMatchObject({ ok: false, status: 409 });
  });
});

describe("更新日志", () => {
  it("从 docs/api-access.md §16 读出条目:日期 + 正文,新的在前,折行并成一行", () => {
    const md = readFileSync(
      join(process.cwd(), "docs", "api-access.md"),
      "utf8",
    );
    const entries = changelogEntries(md);
    expect(entries.length).toBeGreaterThan(20);
    expect(entries[0].date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(entries[0].body).not.toContain("\n");
    expect(entries.some((e) => e.body.includes("API 套餐"))).toBe(true);
  });

  it("没有 §16 是空表", () => {
    expect(changelogEntries("# x\n\n## 1. a\n")).toEqual([]);
  });
});

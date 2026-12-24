import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { recordLatency } from "./alertLatency";
import { issueApiKey, revokeApiKey } from "./apiKeys";
import { setApiFreeKeysOpen } from "./apiPlanStore";
import {
  API_SALE_RULES,
  maybeApiSale,
  readApiSaleReadiness,
  readFreeKeyUse,
} from "./apiSale";
import { utcDay } from "./apiUsage";
import { saveBillingProduct } from "./billing";
import { openDb, type DB } from "./db";
import { upsertUserByTgChat } from "./users";

const DAY = 86_400;
const NOW = 1_800_000_000;
const ENV = { BILLING_MANUAL_ENABLED: "1" } as unknown as NodeJS.ProcessEnv;

let db: DB;
beforeEach(() => {
  db = openDb(":memory:");
});
afterEach(() => db.close());

/** 一把免费 key,近 usedDays 天每天调一次。 */
function freeKey(name: string, usedDays: number, now = NOW) {
  const u = upsertUserByTgChat(db, { chatId: name }, now - 20 * DAY);
  const k = issueApiKey(db, {
    label: "free",
    tier: "delayed",
    ownerUserId: u.id,
    apiPlan: "free",
  });
  for (let i = 0; i < usedDays; i++)
    db.prepare(
      "INSERT INTO api_usage_day (key_id, day, route_group, calls) VALUES (?, ?, 'signals', 5)",
    ).run(k.id, utcDay(now - i * DAY));
  return k.id;
}

function alerts(
  kind: "smart" | "order",
  n: number,
  sec: number,
  delayed = false,
) {
  for (let i = 0; i < n; i++)
    recordLatency(db, {
      alertKey: `${kind}-${sec}-${delayed}-${i}`,
      kind,
      outlet: "telegram",
      tradeTs: NOW - 3600 - sec,
      seenAt: null,
      sentAt: NOW - 3600,
      delayed,
    });
}

const byId = (now = NOW) =>
  Object.fromEntries(
    readApiSaleReadiness(db, now, ENV).checks.map((c) => [c.id, c]),
  );

async function allGreen() {
  await maybeApiSale(db, undefined, NOW - 14 * DAY, ENV);
  alerts("smart", API_SALE_RULES.latencyMinN, 9);
  for (const n of ["a", "b", "c"]) freeKey(n, 3);
}

describe("$29 档的开卖条件", () => {
  it("空库三关都不过,也不说已经能判的话", () => {
    const r = readApiSaleReadiness(db, NOW, ENV);
    expect(r).toMatchObject({ ready: false, onSale: false });
    expect(r.checks.every((c) => !c.ok)).toBe(true);
    expect(byId().latency.text).toContain("判不了");
  });

  it("天数从引擎第一次看到开着算起;关掉清零,再开重新算", async () => {
    await maybeApiSale(db, undefined, NOW - 14 * DAY, ENV);
    expect(byId().free).toMatchObject({ ok: true, text: "已开 14 天" });
    expect(byId(NOW - 1).free.ok).toBe(false);
    setApiFreeKeysOpen(db, false);
    expect(byId().free).toMatchObject({ ok: false, text: "免费 key 现在关着" });
    await maybeApiSale(db, undefined, NOW, ENV);
    setApiFreeKeysOpen(db, true);
    await maybeApiSale(db, undefined, NOW + DAY, ENV);
    expect(byId(NOW + 3 * DAY).free.text).toBe("已开 2 天");
  });

  it("延迟看最慢的一类;不到 20 条的不判,延迟档不算", () => {
    alerts("smart", 20, 9);
    alerts("order", 19, 300);
    alerts("order", 30, 1800, true);
    expect(byId().latency.ok).toBe(true);
    alerts("order", 25, 16);
    expect(byId().latency.ok).toBe(false);
  });

  it("一直在用 = 7 天里用过 3 天;吊销的和 7 天以前的不算", () => {
    freeKey("a", 3);
    freeKey("b", 2);
    freeKey("c", 0);
    revokeApiKey(db, freeKey("d", 7), NOW);
    freeKey("e", 5, NOW - 7 * DAY);
    expect(readFreeKeyUse(db, NOW)).toEqual({ claimed: 4, used: 2, steady: 1 });
  });
});

describe("到了条件提醒一次", () => {
  it("三关都过发一条,写明剩下的两步;以后不再发", async () => {
    await allGreen();
    const send = vi.fn(async () => {});
    expect(await maybeApiSale(db, send, NOW, ENV)).toBe(true);
    const calls = send.mock.calls as unknown as [string][];
    expect(calls[0][0]).toContain("API 套餐 · Hobby");
    expect(calls[0][0]).toContain("付款方式");
    expect(await maybeApiSale(db, send, NOW + DAY, ENV)).toBe(false);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("没过不发;一天只判一次", async () => {
    await maybeApiSale(db, undefined, NOW - 14 * DAY, ENV);
    const send = vi.fn(async () => {});
    expect(await maybeApiSale(db, send, NOW, ENV)).toBe(false);
    alerts("smart", 20, 9);
    for (const n of ["a", "b", "c"]) freeKey(n, 3);
    expect(await maybeApiSale(db, send, NOW + 60, ENV)).toBe(false);
    expect(await maybeApiSale(db, send, NOW + DAY, ENV)).toBe(true);
  });

  it("发送失败不算说过,第二天再发", async () => {
    await allGreen();
    const bad = vi.fn(async () => {
      throw new Error("tg down");
    });
    await expect(maybeApiSale(db, bad, NOW, ENV)).rejects.toThrow("tg down");
    const send = vi.fn(async () => {});
    expect(await maybeApiSale(db, send, NOW + DAY, ENV)).toBe(true);
  });

  it("已经在卖就不提醒", async () => {
    await allGreen();
    saveBillingProduct(db, {
      id: "api-hobby",
      name: "API Hobby",
      plan: "paid",
      durationDays: 30,
      amountMinor: 2900,
      currency: "usd",
      currencyDecimals: 2,
      active: true,
      manualEnabled: true,
      manualInstructions: "转账到 …",
      stripePriceId: null,
      billingMode: "prepaid",
      kind: "api",
      apiPlan: "hobby",
    });
    const send = vi.fn(async () => {});
    expect(await maybeApiSale(db, send, NOW, ENV)).toBe(false);
    expect(readApiSaleReadiness(db, NOW, ENV)).toMatchObject({
      ready: true,
      onSale: true,
    });
    expect(send).not.toHaveBeenCalled();
  });
});

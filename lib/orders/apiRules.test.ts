import { describe, expect, it } from "vitest";
import { ADDRESS_RE, CONDITION_ID_RE } from "../contractAccess";
import {
  formatOrdersCursor,
  ORDERS_ADDRESS_RE,
  ORDERS_CONDITION_ID_RE,
  ORDERS_DEFAULT_LIMIT,
  ORDERS_DEFAULT_MIN_USD,
  ORDERS_DEFAULT_SINCE_SEC,
  ORDERS_MAX_BACK_SEC,
  ORDERS_MAX_LIMIT,
  ORDERS_MAX_MIN_USD,
  parseOrderId,
  parseOrdersCursor,
  parseOrdersParams,
  type OrdersParams,
} from "./apiRules";

// 合单状态查询的参数（拆单聚合 S21，§25）：认不出来回 400，不悄悄换成默认值；since 早于 30 天截到
// 30 天并回显。

const NOW = 1_796_400_000;
const NONE: OrdersParams = {
  since: null,
  minUsd: null,
  wallet: null,
  conditionId: null,
  state: null,
  limit: null,
  cursor: null,
};
const ok = (over: Partial<OrdersParams>) => {
  const r = parseOrdersParams({ ...NONE, ...over }, NOW);
  if (!r.ok) throw new Error(r.error);
  return r.query;
};
const bad = (over: Partial<OrdersParams>) => {
  const r = parseOrdersParams({ ...NONE, ...over }, NOW);
  if (r.ok) throw new Error(`expected 400 for ${JSON.stringify(over)}`);
  return r.error;
};

describe("GET /api/orders 的参数", () => {
  it("都不带：24 小时、链累计 1 万美元、不筛、50 行、第一页", () => {
    expect(ok({})).toEqual({
      since: NOW - ORDERS_DEFAULT_SINCE_SEC,
      minUsd: ORDERS_DEFAULT_MIN_USD,
      wallet: null,
      conditionId: null,
      state: "all",
      limit: ORDERS_DEFAULT_LIMIT,
      cursor: null,
    });
    expect(ORDERS_DEFAULT_SINCE_SEC).toBe(24 * 3600);
    expect(ORDERS_MAX_BACK_SEC).toBe(30 * 86_400);
    expect(ORDERS_DEFAULT_MIN_USD).toBe(10_000);
    expect(ORDERS_DEFAULT_LIMIT).toBe(50);
    expect(ORDERS_MAX_LIMIT).toBe(200);
  });

  it("since：早于 30 天截到 30 天；当下可以；在未来（写成了毫秒）回 400", () => {
    expect(ok({ since: String(NOW - 3600) }).since).toBe(NOW - 3600);
    expect(ok({ since: String(NOW) }).since).toBe(NOW);
    expect(ok({ since: "0" }).since).toBe(NOW - ORDERS_MAX_BACK_SEC);
    expect(ok({ since: String(NOW - 40 * 86_400) }).since).toBe(
      NOW - ORDERS_MAX_BACK_SEC,
    );
    for (const since of [
      String(NOW + 1),
      String(NOW * 1000),
      "",
      "-1",
      "1.5",
      "abc",
    ]) {
      expect(bad({ since }), since).toMatch(/^bad since/);
    }
  });

  it("minUsd：0 到 1 亿，小数可以，别的回 400", () => {
    expect(ok({ minUsd: "0" }).minUsd).toBe(0);
    expect(ok({ minUsd: "250000.5" }).minUsd).toBe(250_000.5);
    expect(ok({ minUsd: String(ORDERS_MAX_MIN_USD) }).minUsd).toBe(
      ORDERS_MAX_MIN_USD,
    );
    for (const minUsd of [
      "",
      "-1",
      "1e5",
      String(ORDERS_MAX_MIN_USD + 1),
      "abc",
    ]) {
      expect(bad({ minUsd }), minUsd).toMatch(/^bad minUsd/);
    }
  });

  it("wallet、conditionId：格式对就转小写，不对回 400（空字符串也算带了）", () => {
    const w = `0x${"AB".repeat(20)}`;
    const c = `0x${"Cd".repeat(32)}`;
    expect(ok({ wallet: w, conditionId: c })).toMatchObject({
      wallet: w.toLowerCase(),
      conditionId: c.toLowerCase(),
    });
    for (const wallet of ["", "0x123", `${w}0`]) {
      expect(bad({ wallet }), wallet).toBe("invalid wallet");
    }
    for (const conditionId of ["", "0xc61", `${c}0`]) {
      expect(bad({ conditionId }), conditionId).toBe("invalid conditionId");
    }
  });

  it("和 lib/contractAccess 的地址、市场正则是同一条", () => {
    expect(ORDERS_ADDRESS_RE.source).toBe(ADDRESS_RE.source);
    expect(ORDERS_CONDITION_ID_RE.source).toBe(CONDITION_ID_RE.source);
  });

  it("state：all、open、closed，别的回 400", () => {
    expect(ok({ state: "open" }).state).toBe("open");
    expect(ok({ state: "closed" }).state).toBe("closed");
    expect(ok({ state: "all" }).state).toBe("all");
    for (const state of ["", "OPEN", "live"]) {
      expect(bad({ state }), state).toMatch(/^bad state/);
    }
  });

  it("limit：1 到 200 的整数，别的回 400", () => {
    expect(ok({ limit: "1" }).limit).toBe(1);
    expect(ok({ limit: "200" }).limit).toBe(200);
    for (const limit of ["", "0", "201", "1.5", "-3"]) {
      expect(bad({ limit }), limit).toMatch(/^bad limit/);
    }
  });

  it("cursor：nextCursor 原样带回来就认，别的回 400", () => {
    const c = { firedAt: NOW - 60, id: 4321 };
    expect(formatOrdersCursor(c)).toBe(`${NOW - 60}.4321`);
    expect(parseOrdersCursor(formatOrdersCursor(c))).toEqual(c);
    expect(ok({ cursor: formatOrdersCursor(c) }).cursor).toEqual(c);
    for (const cursor of ["", "123", "a.b", "1.0", "1.2.3", "-1.2"]) {
      expect(bad({ cursor }), cursor).toMatch(/^bad cursor/);
    }
  });
});

describe("GET /api/orders/{id} 的 id", () => {
  it("正整数才认", () => {
    expect(parseOrderId("1")).toBe(1);
    expect(parseOrderId("8123")).toBe(8123);
    for (const raw of [
      "",
      "0",
      "-1",
      "1.5",
      "abc",
      "1e3",
      "99999999999999999",
    ]) {
      expect(parseOrderId(raw), raw).toBeNull();
    }
  });
});

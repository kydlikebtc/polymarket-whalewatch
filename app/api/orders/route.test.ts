import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { contractErrors } from "../../../scripts/openapi/contractCheck";

// 合单列表(§25):真库(临时文件),零上游,没有 mock。鉴权/tier/范围/限流的一致性在
// lib/contractRoutes.test.ts;这里只看本地开发(全放行)下的形状与参数,每个响应逐字段对一遍
// /api-docs/openapi.json。场景是 lib/orders/fixtures/orderEvents.ts 那个钱包的七张合单(时刻在
// 未来,默认的 24 小时窗口照样包住)。
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
};
const dir = mkdtempSync(join(tmpdir(), "orders-contract-"));
process.env.DASH_DB = join(dir, "test.sqlite");
process.env.PUBLIC_READONLY = "false";
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  process.env.DASH_DB = saved.dashDb;
  process.env.PUBLIC_READONLY = saved.publicReadonly;
});

const { GET } = await import("./route");
const { openDb } = await import("../../../lib/db");
const { ORDER_EVENTS_WALLET, runOrderEvents } =
  await import("../../../lib/orders/fixtures/orderEvents");
const { VIEW_NOTICE } = await import("../../../lib/contractViews");

beforeAll(async () => {
  const db = openDb(process.env.DASH_DB as string);
  try {
    await runOrderEvents(db);
  } finally {
    db.close();
  }
});

const call = async (qs = "") => {
  const res = await GET(new Request(`http://localhost/api/orders${qs}`));
  const body = await res.json();
  expect(contractErrors("/api/orders", res.status, body)).toEqual([]);
  return { res, body: body as Record<string, any> };
};

describe("GET /api/orders", () => {
  it("不带参数:默认值回显,七张合单按触发时刻倒序,带口径和免责声明", async () => {
    const { res, body } = await call();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBeNull();
    expect(body).toMatchObject({
      minUsd: 10_000,
      wallet: null,
      conditionId: null,
      state: "all",
      limit: 50,
      cursor: null,
      nextCursor: null,
      rules: {
        defaultSinceHours: 24,
        maxBackDays: 30,
        defaultMinUsd: 10_000,
        maxLimit: 200,
      },
      notice: VIEW_NOTICE,
    });
    expect(body.since).toBe(body.updatedAt - 24 * 3600);
    expect(body.orders.map((o: { id: number }) => o.id)).toEqual([
      7, 6, 5, 4, 3, 2, 1,
    ]);
    const exit = body.orders.find((o: { id: number }) => o.id === 3);
    expect(exit).toMatchObject({
      rootId: 1,
      role: "exit",
      side: "BUY",
      wallet: ORDER_EVENTS_WALLET,
      chain: { usd: 140_000, exitUsd: 90_000, orders: 2 },
      order: { usd: 90_000, role: "exit", state: "closed" },
      flipOf: null,
    });
    expect(body.orders.find((o: { id: number }) => o.id === 4).flipOf).toBe(1);
  });

  it("翻页:nextCursor 原样带回去接着翻,不丢不重", async () => {
    const seen: number[] = [];
    let qs = "?limit=3";
    for (let i = 0; i < 5; i++) {
      const { res, body } = await call(qs);
      expect(res.status).toBe(200);
      seen.push(...body.orders.map((o: { id: number }) => o.id));
      if (!body.nextCursor) break;
      expect(body.orders).toHaveLength(3);
      qs = `?limit=3&cursor=${encodeURIComponent(body.nextCursor)}`;
      expect((await call(qs)).body.cursor).toBe(body.nextCursor);
    }
    expect(seen).toEqual([7, 6, 5, 4, 3, 2, 1]);
  });

  it("筛选:链累计下限、钱包(大写转小写回显)、状态", async () => {
    const big = await call("?minUsd=100000");
    expect(big.body.orders.map((o: { id: number }) => o.id)).toEqual([3, 2, 1]);
    const w = await call(
      `?wallet=${ORDER_EVENTS_WALLET.toUpperCase().replace("0X", "0x")}`,
    );
    expect(w.body.wallet).toBe(ORDER_EVENTS_WALLET);
    expect(w.body.orders).toHaveLength(7);
    const other = await call(`?wallet=0x${"0".repeat(40)}`);
    expect(other.body.orders).toEqual([]);
    expect((await call("?state=open")).body.orders).toEqual([]);
    expect((await call("?state=closed")).body.orders).toHaveLength(7);
    const cid = `0x${"C".repeat(64)}`;
    const m = await call(`?conditionId=${cid}`);
    expect(m.body.conditionId).toBe(cid.toLowerCase());
    expect(m.body.orders).toEqual([]);
  });

  it("since 早于 30 天截到 30 天并回显", async () => {
    const { body } = await call("?since=0");
    expect(body.since).toBe(body.updatedAt - 30 * 86_400);
  });

  it("参数认不出来一律 400,不静默回落默认值", async () => {
    for (const qs of [
      "?since=99999999999999",
      "?minUsd=-1",
      "?wallet=0x123",
      "?conditionId=0xc61",
      "?state=live",
      "?limit=500",
      "?cursor=abc",
      "?wallet=",
    ]) {
      const { res, body } = await call(qs);
      expect(res.status, qs).toBe(400);
      expect(Object.keys(body), qs).toEqual(["error"]);
    }
  });
});

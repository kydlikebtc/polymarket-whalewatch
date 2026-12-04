import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { contractErrors } from "../../../../scripts/openapi/contractCheck";

// 一张合单(§25):真库(临时文件),零上游,没有 mock。门的一致性在 lib/contractRoutes.test.ts;
// 这里看本地开发(全放行)下的形状,每个响应逐字段对一遍 /api-docs/openapi.json。
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
};
const dir = mkdtempSync(join(tmpdir(), "order-contract-"));
process.env.DASH_DB = join(dir, "test.sqlite");
process.env.PUBLIC_READONLY = "false";
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  process.env.DASH_DB = saved.dashDb;
  process.env.PUBLIC_READONLY = saved.publicReadonly;
});

const { GET } = await import("./route");
const { openDb } = await import("../../../../lib/db");
const { ORDER_EVENTS_T: T, runOrderEvents } =
  await import("../../../../lib/orders/fixtures/orderEvents");
const { ORDER_EVENT_COLUMNS, orderObjects } =
  await import("../../../../lib/orders/object");
const { VIEW_NOTICE } = await import("../../../../lib/contractViews");

beforeAll(async () => {
  const db = openDb(process.env.DASH_DB as string);
  try {
    await runOrderEvents(db);
  } finally {
    db.close();
  }
});

const call = async (id: string) => {
  const res = await GET(new Request(`http://localhost/api/orders/${id}`), {
    params: Promise.resolve({ id }),
  });
  const body = await res.json();
  expect(contractErrors("/api/orders/{id}", res.status, body)).toEqual([]);
  return { res, body: body as Record<string, any> };
};

describe("GET /api/orders/{id}", () => {
  it("一张合单:现在的样子、成交明细、这条链的全部事件、盘口读数、口径", async () => {
    const { res, body } = await call("1");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBeNull();
    expect(body.order).toMatchObject({
      id: 1,
      rootId: 1,
      role: "root",
      side: "BUY",
      order: { usd: 80_000, fills: 2, state: "closed", role: "root" },
      chain: { usd: 140_000, orders: 2, exitUsd: 90_000 },
    });
    expect(body.fills).toEqual([
      expect.objectContaining({
        ts: T,
        usd: 50_000,
        shares: 100_000,
        taker: true,
        counted: true,
        source: "feed",
      }),
      expect.objectContaining({ ts: T + 20, usd: 30_000 }),
    ]);
    expect(body.fillsTruncated).toBe(false);
    expect(body.quotes).toEqual([]);
    expect(body.rules).toEqual({ fillsKeepDays: 90, maxFills: 1000 });
    expect(body.notice).toBe(VIEW_NOTICE);
    // events[] 就是这条链每个事件行的合单对象,和 bus[]、webhook、实时流同一份读法。
    const db = openDb(process.env.DASH_DB as string);
    try {
      const rows = db
        .prepare(
          `SELECT ${ORDER_EVENT_COLUMNS} FROM order_events WHERE root_id = 1 ORDER BY id`,
        )
        .all() as Parameters<typeof orderObjects>[1];
      expect(body.events).toEqual(
        JSON.parse(JSON.stringify(orderObjects(db, rows))),
      );
    } finally {
      db.close();
    }
    expect(body.events.map((e: { event: string }) => e.event)).toEqual([
      "open",
      "final",
      "add",
      "final",
      "exit",
      "final",
    ]);
  });

  it("没有这张合单 → 404;id 不是正整数 → 400", async () => {
    const missing = await call("999");
    expect(missing.res.status).toBe(404);
    expect(missing.body).toEqual({ error: "order not found" });
    for (const id of ["0", "-1", "abc", "1.5"]) {
      const { res, body } = await call(id);
      expect(res.status, id).toBe(400);
      expect(body, id).toEqual({ error: "invalid order id" });
    }
  });
});

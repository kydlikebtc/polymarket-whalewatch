import { describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "./db";
import {
  fetchGlobalOi,
  globalOiUrl,
  GLOBAL_STEP_SEC,
  recordGlobalSeries,
} from "./seriesGlobal";

const T0 = Date.UTC(2026, 10, 10, 3, 0, 0) / 1000;
const rows = (db: DB) =>
  db.prepare("SELECT * FROM series_global ORDER BY ts").all();

describe("fetchGlobalOi", () => {
  it("问 /v2/oi(不带市场),取 GLOBAL 那一行", async () => {
    const fetcher = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            data: [{ condition_id: "GLOBAL", value: 323549729.33 }],
          }),
          { status: 200 },
        ),
    );
    expect(await fetchGlobalOi(T0, fetcher)).toBe(323549729.33);
    expect(fetcher).toHaveBeenCalledWith(globalOiUrl(T0));
    expect(globalOiUrl(T0)).toBe(
      `https://data-api.polymarket.com/v2/oi?_cb=${T0}`,
    );
  });

  it("答了但没有 GLOBAL 那一行是 null;上游答错抛", async () => {
    const other = vi.fn(
      async () =>
        new Response(
          JSON.stringify({ data: [{ condition_id: "0xabc", value: 5 }] }),
          { status: 200 },
        ),
    );
    expect(await fetchGlobalOi(1, other)).toBeNull();
    const down = vi.fn(async () => new Response("busy", { status: 429 }));
    await expect(fetchGlobalOi(1, down)).rejects.toThrow("global oi 429");
  });
});

describe("recordGlobalSeries", () => {
  it("每 10 分钟格存一行,金额取整;同一格两个数都有了就不再问", async () => {
    const db = openDb(":memory:");
    const fetchOi = vi.fn(async () => 323549729.33);
    const fetchSupply = vi.fn(async () => 512000000.75);
    const r = await recordGlobalSeries(db, {
      nowSec: () => T0 + 85,
      fetchOi,
      fetchSupply,
    });
    expect(r).toEqual({
      slot: T0,
      skipped: false,
      oi: 323549729,
      pusd: 512000001,
      stored: true,
    });
    expect(fetchOi).toHaveBeenCalledWith(T0);
    expect(rows(db)).toEqual([
      { ts: T0, oi: 323549729, pusd: 512000001, read_at: T0 + 85 },
    ]);
    // 同一格里的下一轮(5 分钟后):跳过。
    const again = await recordGlobalSeries(db, {
      nowSec: () => T0 + 385,
      fetchOi,
      fetchSupply,
    });
    expect(again).toMatchObject({
      skipped: true,
      stored: false,
      oi: 323549729,
    });
    expect(fetchOi).toHaveBeenCalledTimes(1);
    // 下一格:再存一行。
    await recordGlobalSeries(db, {
      nowSec: () => T0 + GLOBAL_STEP_SEC + 25,
      fetchOi,
      fetchSupply,
    });
    expect(rows(db)).toHaveLength(2);
    db.close();
  });

  it("一个读数没读到就是 NULL,不是 0;同一格里下一轮只补缺的那个", async () => {
    const db = openDb(":memory:");
    const fetchOi = vi.fn(async () => 300_000_000);
    const first = await recordGlobalSeries(db, {
      nowSec: () => T0 + 25,
      fetchOi,
      fetchSupply: async () => {
        throw new Error("rpc down");
      },
    });
    expect(first).toMatchObject({ oi: 300_000_000, pusd: null, stored: true });
    expect(rows(db)).toEqual([
      { ts: T0, oi: 300_000_000, pusd: null, read_at: T0 + 25 },
    ]);
    const second = await recordGlobalSeries(db, {
      nowSec: () => T0 + 325,
      fetchOi,
      fetchSupply: async () => 500_000_000,
    });
    expect(second).toMatchObject({ skipped: false, stored: true });
    expect(fetchOi).toHaveBeenCalledTimes(1);
    expect(rows(db)).toEqual([
      { ts: T0, oi: 300_000_000, pusd: 500_000_000, read_at: T0 + 325 },
    ]);
    db.close();
  });

  it("两个都没读到:不写这一行;0 和负数当没读到", async () => {
    const db = openDb(":memory:");
    const r = await recordGlobalSeries(db, {
      nowSec: () => T0 + 25,
      fetchOi: async () => null,
      fetchSupply: async () => 0,
    });
    expect(r).toEqual({
      slot: T0,
      skipped: false,
      oi: null,
      pusd: null,
      stored: false,
    });
    expect(rows(db)).toEqual([]);
    db.close();
  });
});

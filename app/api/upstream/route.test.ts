import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { contractErrors } from "../../../scripts/openapi/contractCheck";

// 上游健康度路由。只 stub 全局 fetch(网络边界);解析、判断、60 秒共享缓存全真。
// 缓存在模块里,每个用例重新载入路由,互不串。
let GET: typeof import("./route").GET;

beforeEach(async () => {
  vi.resetModules();
  ({ GET } = await import("./route"));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const statusBody = (computedAtMs: number, lagSec: number) => ({
  data: {
    computed_at: new Date(computedAtMs).toISOString(),
    age_seconds: 3,
    serving: {
      lag_seconds: lagSec,
      worst: "pnl",
      mechanisms: [
        { name: "activity_feed", age_seconds: 0 },
        { name: "custody_balances", age_seconds: 1, blocks_behind: 1 },
        { name: "pnl", age_seconds: lagSec, blocks_behind: 1 },
      ],
    },
    ingestion: {
      cursors: 201,
      max_synced_block: 96668702,
      min_synced_block: 96668701,
    },
  },
});

async function call() {
  const res = await GET();
  const body = await res.json();
  expect(contractErrors("/api/upstream", res.status, body)).toEqual([]);
  return { res, body: body as Record<string, any> };
}

describe("GET /api/upstream", () => {
  it("新鲜读数:200、判 ok;60 秒内重复查看不再问上游", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify(statusBody(Date.now() - 5_000, 1)), {
          status: 200,
        }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const { res, body } = await call();
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=30");
    expect(body).toMatchObject({
      verdict: "ok",
      error: null,
      freshness: { lagSec: 1, worst: "pnl", maxSyncedBlock: 96668702 },
      thresholds: { slowLagSec: 120, staleSnapshotSec: 600 },
    });
    await call();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("上游落后超过两分钟 → slow", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify(statusBody(Date.now() - 5_000, 300)), {
            status: 200,
          }),
      ),
    );
    const { body } = await call();
    expect(body.verdict).toBe("slow");
    expect(body.freshness.lagSec).toBe(300);
  });

  it("状态接口没答上来:仍是 200,判 unreachable;这份读数也留 60 秒,过了再问", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-03T12:30:00Z"));
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetchMock = vi.fn(
      async () => new Response("warming up", { status: 503 }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const first = await call();
    expect(first.res.status).toBe(200);
    expect(first.body).toMatchObject({
      verdict: "unreachable",
      error: "dataApiStatus 503",
      freshness: null,
    });
    expect(fetchMock).toHaveBeenCalledTimes(2); // 一次重试

    vi.setSystemTime(new Date("2026-11-03T12:30:59Z"));
    await call();
    expect(fetchMock).toHaveBeenCalledTimes(2);

    vi.setSystemTime(new Date("2026-11-03T12:31:01Z"));
    fetchMock.mockImplementation(
      async () =>
        new Response(JSON.stringify(statusBody(Date.now() - 2_000, 0)), {
          status: 200,
        }),
    );
    const again = await call();
    expect(again.body.verdict).toBe("ok");
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});

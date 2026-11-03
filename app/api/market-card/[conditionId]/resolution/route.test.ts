import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { openDb } from "../../../../../lib/db";
import { __resetResolutionCache } from "../../../../../lib/resolutions";
import { GET } from "./route";

// 对外的结算进度。lib/resolutions 全真,只替换全局 fetch(上游);结果名读真库
// (临时文件)里的 market_meta 缓存。鉴权/tier/范围/限流的一致性在
// lib/contractRoutes.test.ts。
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
};
const dir = mkdtempSync(join(tmpdir(), "market-card-resolution-route-"));
beforeAll(() => {
  process.env.DASH_DB = join(dir, "test.sqlite");
  process.env.PUBLIC_READONLY = "false";
});
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  process.env.DASH_DB = saved.dashDb;
  process.env.PUBLIC_READONLY = saved.publicReadonly;
});
beforeEach(() => __resetResolutionCache());
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const CID = `0x${"e2".repeat(32)}`;

const stubUpstream = (status: number, body: unknown) => {
  const fn = vi.fn(async () => new Response(JSON.stringify(body), { status }));
  vi.stubGlobal("fetch", fn);
  return fn;
};

const proposedRow = {
  condition_id: CID,
  status: "proposed",
  proposed_price: "0",
  reproposed_price: "69",
  price: "69",
  was_disputed: false,
  extended_review: false,
  last_update_timestamp: "1793698612",
  expected_settlement_time: "2026-11-03T11:36:52Z",
};

async function call(conditionId: string) {
  const res = await GET(
    new Request(`http://localhost/api/market-card/${conditionId}/resolution`),
    { params: Promise.resolve({ conditionId }) },
  );
  return { res, body: (await res.json()) as Record<string, any> };
}

describe("GET /api/market-card/[conditionId]/resolution", () => {
  it("坏 id 400,不碰上游", async () => {
    const fetch = stubUpstream(200, { data: [] });
    const { res, body } = await call("0xnope");
    expect(res.status).toBe(400);
    expect(body.error).toBe("invalid conditionId");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("本地没缓存结果名:verdict 只有下标,outcome 为 null", async () => {
    stubUpstream(200, { data: [proposedRow] });
    const { res, body } = await call(CID);
    expect(res.status).toBe(200);
    expect(body.conditionId).toBe(CID);
    expect(body.resolution).toMatchObject({
      status: "proposed",
      phase: "proposed",
      verdict: { kind: "outcome", index: 1, outcome: null },
      contested: false,
      expectedAt: Date.UTC(2026, 10, 3, 11, 36, 52) / 1000,
      resolvedAt: null,
    });
    expect(body.notice).toContain("不是信号");
  });

  it("结果名取本地 market_meta 缓存(不为它打 gamma);同一市场走共享缓存", async () => {
    const db = openDb(process.env.DASH_DB!);
    db.prepare(
      "INSERT OR REPLACE INTO market_meta (condition_id, meta_json, fetched_at) VALUES (?, ?, ?)",
    ).run(CID, JSON.stringify({ outcomes: ["Up", "Down"], closed: false }), 1);
    db.close();
    const fetch = stubUpstream(200, { data: [proposedRow] });
    const { body } = await call(CID.toUpperCase().replace("0X", "0x"));
    expect(body.resolution.verdict).toEqual({
      kind: "outcome",
      index: 1,
      outcome: "Down",
    });
    await call(CID);
    // 只打了一次上游(/v2/resolutions),gamma 一次也没碰。
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("上游没有记录 → resolution: null", async () => {
    stubUpstream(200, { data: [] });
    const { res, body } = await call(CID);
    expect(res.status).toBe(200);
    expect(body.resolution).toBeNull();
  });

  it("上游出错 → 502,不缓存", async () => {
    const fetch = stubUpstream(400, { error: "bad" });
    const first = await call(CID);
    expect(first.res.status).toBe(502);
    expect(first.body.error).toContain("retry shortly");
    await call(CID);
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});

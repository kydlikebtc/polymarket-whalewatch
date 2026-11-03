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
import { __resetResolutionCache } from "../../../../../lib/resolutions";
import { GET } from "./route";

// 市场卡的结算进度。lib/resolutions 全真,只替换全局 fetch(上游)。
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
};
beforeAll(() => {
  process.env.DASH_DB = ":memory:";
  process.env.PUBLIC_READONLY = "false";
});
afterAll(() => {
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

async function call(conditionId: string) {
  const res = await GET(
    new Request(`http://localhost/api/market/${conditionId}/resolution`),
    { params: Promise.resolve({ conditionId }) },
  );
  return { res, body: (await res.json()) as Record<string, any> };
}

describe("GET /api/market/[conditionId]/resolution", () => {
  it("坏 id 400,不碰上游", async () => {
    const fetch = stubUpstream(200, { data: [] });
    const { res, body } = await call("0xnope");
    expect(res.status).toBe(400);
    expect(body.error).toBe("bad conditionId");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("一次查询给出阶段、提议与预计时间;再看一次走缓存", async () => {
    const fetch = stubUpstream(200, {
      data: [
        {
          condition_id: CID,
          status: "proposed",
          proposed_price: "0",
          reproposed_price: "69",
          price: "69",
          was_disputed: false,
          extended_review: false,
          last_update_timestamp: "1793698612",
          expected_settlement_time: "2026-11-03T11:36:52Z",
        },
      ],
    });
    const { res, body } = await call(CID.toUpperCase().replace("0X", "0x"));
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=30");
    expect(body.conditionId).toBe(CID);
    expect(body.state).toMatchObject({
      phase: "proposed",
      verdict: { kind: "outcome", index: 1 },
      expectedAt: Date.UTC(2026, 10, 3, 11, 36, 52) / 1000,
    });
    expect(typeof body.fetchedAt).toBe("number");
    await call(CID);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("上游没有记录 → state: null", async () => {
    stubUpstream(200, { data: [] });
    const { res, body } = await call(CID);
    expect(res.status).toBe(200);
    expect(body.state).toBeNull();
  });

  it("上游出错 → 502,不缓存", async () => {
    const fetch = stubUpstream(400, { error: "bad" });
    const first = await call(CID);
    expect(first.res.status).toBe(502);
    expect(first.body.error).toBe("upstream resolution lookup failed");
    await call(CID);
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});

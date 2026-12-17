import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

// 市场筹码(T11):对外接口一次全读,站内默认只读本地、live=1 才读持有人和盘口。只 mock
// 网络边界(持有人两个上游、gamma 元数据、盘口);组装、缓存、投影全真。鉴权/范围/限流的
// 一致性在 lib/contractRoutes.test.ts。
const up = vi.hoisted(() => ({
  holders: vi.fn(),
  oi: vi.fn(),
  meta: vi.fn(),
  book: vi.fn(),
}));

vi.mock("../../../../../lib/marketHolders", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../../../../lib/marketHolders")>();
  return {
    ...actual,
    fetchMarketHolders: up.holders,
    fetchOpenInterest: up.oi,
  };
});
vi.mock("../../../../../lib/gamma", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../../../../lib/gamma")>();
  return { ...actual, getMarketMeta: up.meta };
});
vi.mock("../../../../../lib/marketBook", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../../../../lib/marketBook")>();
  return { ...actual, buildMarketBook: up.book };
});

import { contractErrors } from "../../../../../scripts/openapi/contractCheck";
import { GET } from "./route";
import { GET as siteGET } from "../../../market/[conditionId]/pretrade/route";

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
beforeEach(() => {
  for (const f of Object.values(up)) f.mockReset();
});

const meta = (cid: string, closed = false) => ({
  [cid]: {
    conditionId: cid,
    outcomes: ["Yes", "No"],
    clobTokenIds: ["111", "222"],
    closed,
  },
});
const groups = () => [
  {
    tokenId: "111",
    served: 2,
    holders: [
      {
        wallet: `0x${"a".repeat(40)}`,
        name: null,
        shares: 100,
        outcomeIndex: 0,
        entryCostUsd: 60,
        valueUsd: 50,
        unrealizedPnlUsd: -10,
      },
      {
        wallet: `0x${"b".repeat(40)}`,
        name: null,
        shares: 300,
        outcomeIndex: 0,
        entryCostUsd: 120,
        valueUsd: 150,
        unrealizedPnlUsd: 30,
      },
    ],
  },
];
const book = (cid: string) => ({
  conditionId: cid,
  outcomeIndex: 0,
  outcome: "Yes",
  outcomes: ["Yes", "No"],
  closed: false,
  bids: [{ price: 0.49, size: 100 }],
  asks: [{ price: 0.51, size: 100 }],
  tickSize: 0.01,
  lastTradePrice: null,
  fetchedAt: 1_900_000_000,
});

async function call(conditionId: string, site?: "local" | "live") {
  const qs = site === "live" ? "?live=1" : "";
  const req = new Request(
    `http://localhost/api/${site ? "market" : "market-card"}/${conditionId}/pretrade${qs}`,
  );
  const ctx = { params: Promise.resolve({ conditionId }) };
  const res = site ? await siteGET(req, ctx) : await GET(req, ctx);
  return { res, body: (await res.json()) as Record<string, any> };
}

describe("GET /api/market-card/[conditionId]/pretrade", () => {
  it("坏 id 400,不碰上游", async () => {
    const { res } = await call("0xnope");
    expect(res.status).toBe(400);
    expect(up.meta).not.toHaveBeenCalled();
  });

  it("不认识的市场 404", async () => {
    const cid = `0x${"9".repeat(64)}`;
    up.meta.mockResolvedValue({});
    const { res, body } = await call(cid);
    expect(res.status).toBe(404);
    expect(
      contractErrors("/api/market-card/{conditionId}/pretrade", 404, body),
    ).toEqual([]);
  });

  it("一次全读:前十大、水下、盘口都有;形状对得上文档;不带 Kalshi", async () => {
    const cid = `0x${"1".repeat(64)}`;
    up.meta.mockResolvedValue(meta(cid));
    up.holders.mockResolvedValue(groups());
    up.oi.mockResolvedValue(1000);
    up.book.mockResolvedValue(book(cid));
    const { res, body } = await call(cid);
    expect(res.status).toBe(200);
    expect(
      contractErrors("/api/market-card/{conditionId}/pretrade", 200, body),
    ).toEqual([]);
    expect(body.topHolders).toEqual({
      topN: 10,
      shareOfOi: 0.2,
      openInterestUsd: 1000,
    });
    expect(body.underwater[0]).toMatchObject({ outcome: "Yes", share: 0.25 });
    expect(body.depth).toMatchObject({ mid: 0.5, bidUsd: 49, askUsd: 51 });
    expect(body.unavailable.map((m: any) => m.reading)).toEqual([
      "smartMoney",
      "whaleFlow24h",
      "yieldToEnd",
    ]);
    expect(body).not.toHaveProperty("kalshi");
    expect(body.notice).toContain("不是信号");
  });

  it("上游读失败只空那几格,整体照常 200", async () => {
    const cid = `0x${"2".repeat(64)}`;
    vi.spyOn(console, "warn").mockImplementation(() => {});
    up.meta.mockResolvedValue(meta(cid));
    up.holders.mockRejectedValue(new Error("holders 503"));
    up.oi.mockResolvedValue(null);
    up.book.mockRejectedValue(new Error("book 503"));
    const { res, body } = await call(cid);
    expect(res.status).toBe(200);
    expect(
      body.unavailable.filter((m: any) => m.reason === "upstream_failed"),
    ).toHaveLength(3);
  });

  it("已结算:不读盘口", async () => {
    const cid = `0x${"3".repeat(64)}`;
    up.meta.mockResolvedValue(meta(cid, true));
    up.holders.mockResolvedValue(groups());
    up.oi.mockResolvedValue(1000);
    const { body } = await call(cid);
    expect(up.book).not.toHaveBeenCalled();
    expect(body.closed).toBe(true);
    expect(body.depth).toBeNull();
    expect(body.underwater).toBeNull();
  });
});

describe("GET /api/market/[conditionId]/pretrade(站内)", () => {
  it("默认零上游:持有人和盘口不读,写 not_read;带 Kalshi 列表", async () => {
    const cid = `0x${"4".repeat(64)}`;
    up.meta.mockResolvedValue(meta(cid));
    const { res, body } = await call(cid, "local");
    expect(res.status).toBe(200);
    expect(up.holders).not.toHaveBeenCalled();
    expect(up.book).not.toHaveBeenCalled();
    expect(body.live).toBe(false);
    expect(body.kalshi).toEqual([]);
    expect(
      body.unavailable
        .filter((m: any) => m.reason === "not_read")
        .map((m: any) => m.reading),
    ).toEqual(["topHolders", "underwater", "depth"]);
  });

  it("live=1 才读上游", async () => {
    const cid = `0x${"5".repeat(64)}`;
    up.meta.mockResolvedValue(meta(cid));
    up.holders.mockResolvedValue(groups());
    up.oi.mockResolvedValue(1000);
    up.book.mockResolvedValue(book(cid));
    const { res, body } = await call(cid, "live");
    expect(res.status).toBe(200);
    expect(body.live).toBe(true);
    expect(body.depth).not.toBeNull();
    expect(up.book).toHaveBeenCalledTimes(1);
  });
});

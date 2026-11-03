import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

// 对外的持仓透视。只 mock 网络边界(两个上游取数与 gamma 元数据)和聪明钱池;
// 组装、共享缓存、投影全真。鉴权/tier/范围/限流的一致性在
// lib/contractRoutes.test.ts。
const up = vi.hoisted(() => ({
  holders: vi.fn(),
  oi: vi.fn(),
  meta: vi.fn(),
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
vi.mock("../../../../../lib/smartWallets", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../../../../lib/smartWallets")>();
  return {
    ...actual,
    getAllSmartTags: () =>
      new Map([
        [
          `0x${"a".repeat(40)}`,
          { score: 88, winRate: 0.7, netPnl: 1, isWhitelist: true },
        ],
      ]),
  };
});

import { GET } from "./route";
import { GET as siteGET } from "../../../market/[conditionId]/holders/route";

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
  up.holders.mockReset();
  up.oi.mockReset();
  up.meta.mockReset();
});

const YES = "111";
const NO = "222";
const SMART = `0x${"a".repeat(40)}`;
const OTHER = `0x${"b".repeat(40)}`;

const meta = (cid: string) => ({
  [cid]: {
    conditionId: cid,
    outcomes: ["Yes", "No"],
    clobTokenIds: [YES, NO],
    closed: false,
  },
});
const groups = () => [
  {
    tokenId: YES,
    served: 1,
    holders: [
      {
        wallet: SMART,
        name: null,
        shares: 500,
        outcomeIndex: 0,
        entryCostUsd: 200,
        valueUsd: 275,
        unrealizedPnlUsd: 75,
      },
    ],
  },
  {
    tokenId: NO,
    served: 1,
    holders: [
      {
        wallet: OTHER,
        name: "whale",
        shares: 1000,
        outcomeIndex: 1,
        entryCostUsd: 400,
        valueUsd: 450,
        unrealizedPnlUsd: 50,
      },
    ],
  },
];

async function call(conditionId: string, site = false) {
  const handler = site ? siteGET : GET;
  const res = await handler(
    new Request(`http://localhost/api/market-card/${conditionId}/holders`),
    { params: Promise.resolve({ conditionId }) },
  );
  return { res, body: (await res.json()) as Record<string, any> };
}

describe("GET /api/market-card/[conditionId]/holders", () => {
  it("坏 id 400,不碰上游", async () => {
    const { res, body } = await call("0xnope");
    expect(res.status).toBe(400);
    expect(body.error).toBe("invalid conditionId");
    expect(up.holders).not.toHaveBeenCalled();
  });

  it("tokenId 对外叫 asset;聪明钱打标换分档;与站内共用同一份上游缓存", async () => {
    const cid = `0x${"1".repeat(64)}`;
    up.holders.mockResolvedValue(groups());
    up.oi.mockResolvedValue(1000);
    up.meta.mockResolvedValue(meta(cid));
    expect((await call(cid, true)).res.status).toBe(200);
    const { res, body } = await call(cid.toUpperCase().replace("0X", "0x"));
    expect(res.status).toBe(200);
    expect(up.holders).toHaveBeenCalledTimes(1);
    expect(body.conditionId).toBe(cid);
    expect(body.sides.map((s: any) => [s.asset, s.outcome])).toEqual([
      [YES, "Yes"],
      [NO, "No"],
    ]);
    expect(body.sides[0].holders[0].smart).toEqual({
      scoreBand: "high",
      winRate: 0.7,
      isMarketMaker: false,
    });
    expect(body.sides[1].holders[0].smart).toBeNull();
    expect(body.openInterestUsd).toBe(1000);
    expect(body.notice).toContain("不是信号");
    expect(JSON.stringify(body)).not.toMatch(/"score"|"tokenId"/);
  });

  it("上游失败 → 502(稍后重试),下一次重新取", async () => {
    const cid = `0x${"3".repeat(64)}`;
    vi.spyOn(console, "warn").mockImplementation(() => {});
    up.holders.mockRejectedValueOnce(new Error("fetchMarketHolders 503"));
    up.oi.mockResolvedValue(null);
    up.meta.mockResolvedValue(meta(cid));
    const first = await call(cid);
    expect(first.res.status).toBe(502);
    expect(first.body.error).toContain("fetchMarketHolders 503");
    up.holders.mockResolvedValue(groups());
    expect((await call(cid)).res.status).toBe(200);
  });
});

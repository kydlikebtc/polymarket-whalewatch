import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

// 持仓透视路由。只 mock 网络边界(两个上游取数函数与 gamma 元数据)和聪明钱
// 池;组装、缓存、限流封套全真。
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

const meta = (cid: string, closed = false) => ({
  [cid]: {
    conditionId: cid,
    outcomes: ["Yes", "No"],
    clobTokenIds: [YES, NO],
    closed,
  },
});

const groups = () => [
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
];

async function call(conditionId: string) {
  const res = await GET(
    new Request(`http://localhost/api/market/${conditionId}/holders`),
    { params: Promise.resolve({ conditionId }) },
  );
  return { res, body: (await res.json()) as Record<string, any> };
}

describe("GET /api/market/[conditionId]/holders", () => {
  it("rejects a malformed condition id before touching upstream", async () => {
    const { res, body } = await call("0xnope");
    expect(res.status).toBe(400);
    expect(body.error).toBe("bad conditionId");
    expect(up.holders).not.toHaveBeenCalled();
  });

  it("composes both sides with outcome labels, smart tags and the OI share", async () => {
    const cid = `0x${"1".repeat(64)}`;
    up.holders.mockResolvedValue(groups());
    up.oi.mockResolvedValue(1000);
    up.meta.mockResolvedValue(meta(cid));
    const { res, body } = await call(cid);
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=60");
    expect(body.sides.map((s: any) => s.outcome)).toEqual(["Yes", "No"]);
    expect(body.sides[0].holders[0].smart).toEqual({
      score: 88,
      winRate: 0.7,
      isMarketMaker: false,
    });
    expect(body.sides[0].smartCount).toBe(1);
    expect(body.sides[1].holders[0].smart).toBeNull();
    expect(body.openInterestUsd).toBe(1000);
    expect(body.topShareOfOi).toBeCloseTo((450 + 275) / 1000);
    expect(body.closed).toBe(false);
    expect(typeof body.fetchedAt).toBe("number");
    expect(up.holders).toHaveBeenCalledWith(cid);
    expect(up.oi).toHaveBeenCalledWith(cid);
  });

  it("serves a repeat view from the cache (no second upstream pair)", async () => {
    const cid = `0x${"2".repeat(64)}`;
    up.holders.mockResolvedValue(groups());
    up.oi.mockResolvedValue(null);
    up.meta.mockResolvedValue(meta(cid, true));
    await call(cid);
    const { body } = await call(cid.toUpperCase().replace("0X", "0x"));
    expect(up.holders).toHaveBeenCalledTimes(1);
    expect(up.oi).toHaveBeenCalledTimes(1);
    expect(body.closed).toBe(true);
    expect(body.topShareOfOi).toBeNull();
  });

  it("an upstream failure is a 500 envelope, and the next view tries again", async () => {
    const cid = `0x${"3".repeat(64)}`;
    vi.spyOn(console, "error").mockImplementation(() => {});
    up.holders.mockRejectedValueOnce(new Error("fetchMarketHolders 503"));
    up.oi.mockResolvedValue(null);
    up.meta.mockResolvedValue(meta(cid));
    const first = await call(cid);
    expect(first.res.status).toBe(500);
    expect(first.body.error).toBe("fetchMarketHolders 503");
    up.holders.mockResolvedValue(groups());
    const second = await call(cid);
    expect(second.res.status).toBe(200);
    expect(up.holders).toHaveBeenCalledTimes(2);
  });

  it("works without gamma meta: sides stay, labels are missing", async () => {
    const cid = `0x${"4".repeat(64)}`;
    up.holders.mockResolvedValue(groups());
    up.oi.mockResolvedValue(null);
    up.meta.mockResolvedValue({});
    const { res, body } = await call(cid);
    expect(res.status).toBe(200);
    expect(body.sides.map((s: any) => [s.outcomeIndex, s.outcome])).toEqual([
      [0, null],
      [1, null],
    ]);
  });
});

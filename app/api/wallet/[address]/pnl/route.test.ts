import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

// 盈亏拆解路由。只 mock 两个上游取数函数(网络边界);组装、缓存、限流封套全真。
const up = vi.hoisted(() => ({ history: vi.fn(), stats: vi.fn() }));

vi.mock("../../../../../lib/walletPnl", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../../../../lib/walletPnl")>();
  return {
    ...actual,
    fetchPnlHistory: up.history,
    fetchProfileStats: up.stats,
  };
});

import { GET } from "./route";
import type { PnlPoint } from "../../../../../lib/walletPnl";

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
  up.history.mockReset();
  up.stats.mockReset();
});

const point = (ts: number, economic: number): PnlPoint => ({
  ts,
  realizedMarket: economic - 10,
  realizedLp: 0,
  realizedCombo: 0,
  unrealized: 0,
  positionPnl: economic - 10,
  tradePnl: economic - 5,
  economicPnl: economic,
  walletIncome: 10,
  makerRebate: 10,
  takerRebate: 0,
  rewardIncome: 0,
  yieldIncome: 0,
  referralIncome: 0,
  feesPaid: -5,
  feesRefunded: 0,
  deposits: null,
  withdrawals: null,
});

const nowSec = () => Math.floor(Date.now() / 1000);

async function call(address: string) {
  const res = await GET(
    new Request(`http://localhost/api/wallet/${address}/pnl`),
    { params: Promise.resolve({ address }) },
  );
  return { res, body: (await res.json()) as Record<string, any> };
}

describe("GET /api/wallet/[address]/pnl", () => {
  it("地址不对 → 400,不碰上游", async () => {
    const { res, body } = await call("0xnope");
    expect(res.status).toBe(400);
    expect(body.error).toBe("bad address");
    expect(up.history).not.toHaveBeenCalled();
  });

  it("组装曲线、回撤、拆解和概况;重复查看走缓存(大小写同一个钱包)", async () => {
    const w = `0x${"a".repeat(40)}`;
    const t = nowSec() - 3 * 86_400;
    up.history.mockResolvedValue({
      points: [
        point(t, 100),
        point(t + 86_400, 300),
        point(t + 2 * 86_400, 150),
      ],
      skipped: 1,
    });
    up.stats.mockResolvedValue({
      joinDate: 1769123843,
      biggestWin: 5000,
      views: 12,
      marketsTraded: 40,
    });
    const { res, body } = await call(w);
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=60");
    expect(body).toMatchObject({
      wallet: w,
      pointCount: 3,
      skipped: 1,
      stale: false,
      drawdown: { amount: 150, peakValue: 300, troughValue: 150 },
      peak: { value: 300, below: 150 },
      reading: "trading_led",
      profile: { views: 12, marketsTraded: 40 },
    });
    expect(body.latest).toMatchObject({ feesNet: 5, deposits: null });
    expect(typeof body.fetchedAt).toBe("number");
    expect(up.history).toHaveBeenCalledWith(w);

    await call(w.toUpperCase().replace("0X", "0x"));
    expect(up.history).toHaveBeenCalledTimes(1);
    expect(up.stats).toHaveBeenCalledTimes(1);
  });

  it("概况取不到只空着概况;曲线取不到是 500,下一次重新取", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    const w = `0x${"b".repeat(40)}`;
    up.history.mockRejectedValueOnce(new Error("walletPnl 503"));
    up.stats.mockResolvedValue(null);
    const first = await call(w);
    expect(first.res.status).toBe(500);
    expect(first.body.error).toBe("walletPnl 503");

    up.history.mockResolvedValue({ points: [point(nowSec(), 50)], skipped: 0 });
    up.stats.mockRejectedValue(new Error("walletProfile 429"));
    const second = await call(w);
    expect(second.res.status).toBe(200);
    expect(second.body.profile).toBeNull();
    expect(second.body.latest.economicPnl).toBe(50);
    expect(up.history).toHaveBeenCalledTimes(2);
  });

  it("没有任何点:200,全空", async () => {
    const w = `0x${"c".repeat(40)}`;
    up.history.mockResolvedValue({ points: [], skipped: 0 });
    up.stats.mockResolvedValue(null);
    const { res, body } = await call(w);
    expect(res.status).toBe(200);
    expect(body).toMatchObject({
      pointCount: 0,
      latest: null,
      drawdown: null,
      reading: null,
      series: { t: [], economic: [], trade: [] },
    });
  });
});

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

// 对外的钱包卡 · 盈亏拆解。只 mock 两个上游取数函数(网络边界);组装、共享缓存、
// 投影全真,本站读数读真库(临时文件)。鉴权/tier/范围/限流的一致性在
// lib/contractRoutes.test.ts。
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
import { GET as siteGET } from "../../../wallet/[address]/pnl/route";
import { openDb } from "../../../../../lib/db";
import type { PnlPoint } from "../../../../../lib/walletPnl";

const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
};
const dir = mkdtempSync(join(tmpdir(), "wallet-card-pnl-route-"));
beforeAll(() => {
  process.env.DASH_DB = join(dir, "test.sqlite");
  process.env.PUBLIC_READONLY = "false";
});
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  process.env.DASH_DB = saved.dashDb;
  process.env.PUBLIC_READONLY = saved.publicReadonly;
});
beforeEach(() => {
  up.history.mockReset();
  up.stats.mockReset();
});

const nowSec = () => Math.floor(Date.now() / 1000);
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

async function call(address: string, site = false) {
  const handler = site ? siteGET : GET;
  const res = await handler(
    new Request(`http://localhost/api/wallet-card/${address}/pnl`),
    { params: Promise.resolve({ address }) },
  );
  return { res, body: (await res.json()) as Record<string, any> };
}

describe("GET /api/wallet-card/[address]/pnl", () => {
  it("地址不对 → 400,不碰上游", async () => {
    const { res, body } = await call("0xnope");
    expect(res.status).toBe(400);
    expect(body.error).toBe("invalid address");
    expect(up.history).not.toHaveBeenCalled();
  });

  it("盈亏读法叫 pnlReading;reading 是本站对这个钱包的读数;与站内共用缓存", async () => {
    const w = `0x${"a".repeat(40)}`;
    const db = openDb(process.env.DASH_DB!);
    db.prepare(
      "INSERT INTO smart_wallets (address, score, win_rate, is_whitelist) VALUES (?, 72, 0.58, 0)",
    ).run(w);
    db.close();
    const t = nowSec() - 2 * 86_400;
    up.history.mockResolvedValue({
      points: [point(t, 100), point(t + 86_400, 300)],
      skipped: 0,
    });
    up.stats.mockResolvedValue(null);
    expect((await call(w, true)).res.status).toBe(200);
    const { res, body } = await call(w.toUpperCase().replace("0X", "0x"));
    expect(res.status).toBe(200);
    expect(up.history).toHaveBeenCalledTimes(1);
    expect(body).toMatchObject({
      wallet: w,
      pointCount: 2,
      pnlReading: "trading_led",
      reading: {
        poolStatus: "pool",
        scoreBand: "mid",
        winRate: 0.58,
        isMarketMaker: false,
      },
      profile: null,
    });
    expect(body.latest).toMatchObject({ economicPnl: 300, tradePnl: 295 });
    expect(body.notice).toContain("不是信号");
    expect(JSON.stringify(body)).not.toMatch(/"score"/);
  });

  it("不在池子里的钱包:reading 为 none,盈亏照给", async () => {
    const w = `0x${"b".repeat(40)}`;
    up.history.mockResolvedValue({ points: [], skipped: 0 });
    up.stats.mockResolvedValue(null);
    const { res, body } = await call(w);
    expect(res.status).toBe(200);
    expect(body).toMatchObject({
      pointCount: 0,
      latest: null,
      pnlReading: null,
      reading: { poolStatus: "none", scoreBand: null },
    });
  });

  it("曲线取不到 → 502(稍后重试),下一次重新取", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const w = `0x${"c".repeat(40)}`;
    up.history.mockRejectedValueOnce(new Error("walletPnl 503"));
    up.stats.mockResolvedValue(null);
    const first = await call(w);
    expect(first.res.status).toBe(502);
    expect(first.body.error).toContain("walletPnl 503");
    up.history.mockResolvedValue({ points: [point(nowSec(), 50)], skipped: 0 });
    expect((await call(w)).res.status).toBe(200);
  });
});

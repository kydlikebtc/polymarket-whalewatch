import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { openDb } from "../../../lib/db";
import { resetRateLimiter } from "../../../lib/apiGuard";
import type { HoldingsSummary } from "../../../lib/holdings";
import type { WalletCompareResponse } from "../../../lib/walletCompare";

// /api/wallet-compare(下一轮脑暴 W16):正常路径读持仓和统计;被限流时零上游,只给本地读数;
// 一个钱包的持仓读失败只让那一个是 null。

const holdingsMock = vi.fn<(w: string) => Promise<HoldingsSummary>>();
vi.mock("../../../lib/holdings", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../../../lib/holdings")>();
  return { ...mod, fetchCurrentHoldings: (w: string) => holdingsMock(w) };
});
// 任何漏网的上游调用(冷钱包的统计)都撞墙:测试里绝不真打 Polymarket。
vi.mock("../../../lib/fetchWithRetry", () => ({
  fetchWithRetry: vi.fn(async () => {
    throw new Error("no real upstream in tests");
  }),
}));

const A = "0x" + "a".repeat(40);
const B = "0x" + "b".repeat(40);
const C = "0x" + "c".repeat(40);
const M = "0x" + "1".repeat(64);
const NOW = Math.floor(Date.now() / 1000);

let dir: string;
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
};

function book(wallet: string, outcome: string): HoldingsSummary {
  return {
    holdings: [
      {
        title: "Seeded market",
        conditionId: M,
        slug: "",
        eventSlug: "ev-1",
        outcome,
        size: 100,
        avgPrice: 0.5,
        curPrice: 0.6,
        currentValue: wallet === A ? 60 : 30,
        cashPnl: 10,
        percentPnl: 20,
        endDate: null,
      },
    ],
    totalValue: wallet === A ? 60 : 30,
    totalCashPnl: 10,
    count: 1,
    truncated: false,
  };
}

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "wallet-compare-"));
  process.env.DASH_DB = join(dir, "t.sqlite");
  const db = openDb(process.env.DASH_DB);
  const ins = db.prepare(
    "INSERT INTO alerts (type, dedup_key, payload, created_at) VALUES ('large', ?, ?, ?)",
  );
  for (const [w, at] of [
    [A, NOW - 7200],
    [B, NOW - 3600],
  ] as const) {
    ins.run(
      `k-${w}`,
      JSON.stringify({
        proxyWallet: w,
        conditionId: M,
        side: "BUY",
        outcome: "Yes",
        size: 1000,
        price: 0.5,
        title: "Seeded market",
        timestamp: at,
      }),
      at + 10,
    );
  }
  // 战绩统计缓存:A 是新的;B 是十天前的(过期),限流时也照读。
  const st = db.prepare(
    `INSERT OR REPLACE INTO wallet_stats (wallet, win_rate, realized_pnl, roi, settled_count, truncated, markets_traded, fetched_at)
     VALUES (?, 0.6, 1000, 0.2, 25, 0, 40, ?)`,
  );
  st.run(A, NOW - 60);
  st.run(B, NOW - 10 * 86400);
  db.prepare(
    "INSERT INTO official_board (period, rank, wallet, name, pnl, volume, read_at) VALUES ('week', 3, ?, 'whale-a', 1, 1, ?)",
  ).run(A, NOW);
  db.close();
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  if (saved.dashDb === undefined) delete process.env.DASH_DB;
  else process.env.DASH_DB = saved.dashDb;
  if (saved.publicReadonly === undefined) delete process.env.PUBLIC_READONLY;
  else process.env.PUBLIC_READONLY = saved.publicReadonly;
});

beforeEach(() => {
  holdingsMock.mockReset();
  resetRateLimiter();
  delete process.env.PUBLIC_READONLY;
});

async function call(w: string) {
  const { GET } = await import("./route");
  return GET(new Request(`http://localhost/api/wallet-compare?w=${w}`));
}

describe("GET /api/wallet-compare", () => {
  it("地址不对答 400", async () => {
    expect((await call(A)).status).toBe(400);
    expect((await call(`${A},nope`)).status).toBe(400);
  });

  it("正常路径:持仓重叠、谁先进场、名字、战绩统计都在", async () => {
    holdingsMock.mockImplementation(async (w) =>
      book(w, w === A ? "Yes" : "No"),
    );
    const res = await call(`${A},${B}`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as WalletCompareResponse;
    expect(body.degraded).toBeNull();
    expect(
      body.wallets.map((w) => [w.address, w.name, w.holdings?.totalValue]),
    ).toEqual([
      [A, "whale-a", 60],
      [B, null, 30],
    ]);
    expect(body.wallets[0].stats?.settledCount).toBe(25);
    expect(body.wallets[0].record).not.toBeNull();
    expect(body.overlap.rows).toHaveLength(1);
    expect(body.overlap.rows[0].relation).toBe("opposite");
    expect(body.leads.rows[0]).toMatchObject({
      conditionId: M,
      first: 0,
      leadSec: 3600,
    });
    expect(body.mainBasis).toBe("fill");
  });

  it("一个钱包的持仓读失败只让它是 null", async () => {
    holdingsMock.mockImplementation(async (w) => {
      if (w === C) throw new Error("upstream 500");
      return book(w, "Yes");
    });
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const body = (await (
      await call(`${A},${C}`)
    ).json()) as WalletCompareResponse;
    err.mockRestore();
    expect(body.wallets[1].holdings).toBeNull();
    expect(body.overlap.rows).toEqual([]);
    expect(body.overlap.perWallet[1].count).toBeNull();
  });

  it("被限流:零上游,持仓是 null,过期的统计缓存照读", async () => {
    process.env.PUBLIC_READONLY = "1";
    // 预算 120/分钟,两个钱包一次花 6:先把这一分钟花完。
    holdingsMock.mockImplementation(async (w) => book(w, "Yes"));
    let res: Response | null = null;
    for (let i = 0; i < 25; i++) res = await call(`${A},${B}`);
    holdingsMock.mockClear();
    res = await call(`${A},${B}`);
    const body = (await res!.json()) as WalletCompareResponse;
    expect(body.degraded).toBe("rate_limited");
    expect(holdingsMock).not.toHaveBeenCalled();
    expect(body.wallets.map((w) => w.holdings)).toEqual([null, null]);
    expect(body.wallets[1].stats?.settledCount).toBe(25);
    expect(body.leads.sharedMarkets).toBe(1);
  });
});

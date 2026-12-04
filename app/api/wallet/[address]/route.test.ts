import {
  describe,
  it,
  expect,
  vi,
  beforeAll,
  afterAll,
  beforeEach,
} from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { openDb } from "../../../../lib/db";
import { recordAlert } from "../../../../lib/seen";
import { guardExpensive, resetRateLimiter } from "../../../../lib/apiGuard";
import { subjectFor } from "../../../../lib/actorGuard";
import type { ActivityTrade } from "../../../../lib/walletProfile";
import { insertMove } from "../../../../lib/positionMoves";

// /api/wallet/[address] 的降级语义。钉三件事:
//   1. 限流/上游故障 ≠ 无数据 —— 回 200 + degraded 标志 + 纯本地档案
//      (alerts 台账、战绩/年龄缓存、温内存缓存),而不是从前的一条红字死端;
//   2. 降级路径**零上游**:战绩缓存过期也照读(只读不回源),miss 不污染缓存;
//   3. 正常路径不回归(profile/holdings/stats 全量返回,无 degraded 字段)。

// 上游三件套全部 mock:profile 的 activity 拉取、holdings、PUSD RPC。
// analyzeTrades 等纯函数保留原实现(importOriginal)。
const fetchRecentTradesMock = vi.fn<(w: string) => Promise<ActivityTrade[]>>();
vi.mock("../../../../lib/walletProfile", async (importOriginal) => {
  const mod =
    await importOriginal<typeof import("../../../../lib/walletProfile")>();
  return {
    ...mod,
    fetchRecentTrades: (w: string) => fetchRecentTradesMock(w),
  };
});
vi.mock("../../../../lib/holdings", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../../../../lib/holdings")>();
  return {
    ...mod,
    fetchCurrentHoldings: vi.fn(async () => ({
      holdings: [],
      totalValue: 500,
      totalCashPnl: 40,
      count: 1,
      truncated: false,
    })),
  };
});
vi.mock("../../../../lib/pusdBalance", () => ({
  fetchPusdBalance: vi.fn(async () => 123),
}));
// 总资产(/v2/value,第二轮 U8):正常路径打一次上游(缓存 60 秒),降级路径只读缓存。
const fetchPortfolioValueMock =
  vi.fn<(w: string) => Promise<{ value: number; at: number }>>();
vi.mock("../../../../lib/portfolioValue", () => ({
  fetchPortfolioValue: (w: string) => fetchPortfolioValueMock(w),
}));
// 出手记录(拆单聚合 P18):真读法,boom 打开时抛错,看接口把它降级成 null。
const walletOrdersBoom = { on: false };
vi.mock("../../../../lib/orders/walletOrders", async (importOriginal) => {
  const mod =
    await importOriginal<
      typeof import("../../../../lib/orders/walletOrders")
    >();
  return {
    ...mod,
    loadWalletOrders: (...args: Parameters<typeof mod.loadWalletOrders>) => {
      if (walletOrdersBoom.on) throw new Error("orders table is gone");
      return mod.loadWalletOrders(...args);
    },
  };
});
// 安全网:任何漏网的上游调用(walletStats/walletAge/gamma 的默认 fetcher)
// 都会撞上这面墙 —— 测试里绝不真打 Polymarket。
vi.mock("../../../../lib/fetchWithRetry", () => ({
  fetchWithRetry: vi.fn(async () => {
    throw new Error("no real upstream in tests");
  }),
}));

const A = "0x" + "a".repeat(40); // 正常路径 + 温缓存降级
const B = "0x" + "b".repeat(40); // 冷缓存降级(限流)
const C = "0x" + "c".repeat(40); // 上游故障降级
const D = "0x" + "d".repeat(40); // 总资产拿不到

let dir: string;
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
};

const NOW = Math.floor(Date.now() / 1000);

function trade(over: Partial<ActivityTrade> = {}): ActivityTrade {
  return {
    timestamp: NOW - 600,
    conditionId: "0xc1",
    side: "BUY",
    size: 100,
    usdcSize: 60,
    price: 0.6,
    title: "Will it rain?",
    outcome: "Yes",
    eventSlug: "ev-1",
    transactionHash: "0xt1",
    ...over,
  };
}

function seed(address: string, opts: { staleStats?: boolean } = {}) {
  const db = openDb(process.env.DASH_DB!);
  // 本站告警台账:payload 里含地址即可命中 LIKE 探针。
  recordAlert(
    db,
    "large",
    `hit-${address}`,
    JSON.stringify({
      proxyWallet: address,
      side: "BUY",
      size: 1000,
      price: 0.5,
      title: "Seeded market",
      outcome: "Yes",
      eventSlug: "ev-1",
    }),
    NOW - 3600,
  );
  // 战绩缓存:staleStats 时把 fetched_at 拨到 10 天前(远超 1 天 TTL)——
  // 降级路径必须仍能读到它(只读缓存,过期胜于没有)。
  db.prepare(
    `INSERT OR REPLACE INTO wallet_stats
       (wallet, win_rate, realized_pnl, roi, settled_count, truncated, markets_traded, fetched_at)
     VALUES (?, 0.6, 1000, 0.2, 25, 0, 40, ?)`,
  ).run(address, opts.staleStats ? NOW - 10 * 86400 : NOW - 60);
  db.prepare(
    "INSERT OR REPLACE INTO wallet_age (wallet, first_ts, fetched_at) VALUES (?, ?, ?)",
  ).run(address, NOW - 90 * 86400, NOW);
  // 事件分类缓存(正常路径 getEventCategories 与降级路径 readEventCategories
  // 都吃它,种上后两条路径都零上游)。
  db.prepare(
    "INSERT OR REPLACE INTO event_category (event_slug, category, subcategory, fetched_at) VALUES ('ev-1','Sports','NBA',?)",
  ).run(NOW);
  // 组合单雷达收录的一笔(腿还没查到)和池内持仓快照 + 一笔变动(第二轮 U8):
  // 两块都是纯本地读,正常 / 降级路径都该给出来。
  db.prepare(
    `INSERT OR REPLACE INTO combo_fills (key, tx_hash, wallet, combo_id, position_id, side, size, price, usd, ts, title, name)
     VALUES (?, ?, ?, '0x03c1', 'P1', 'BUY', 10000, 0.2, 2000, ?, 'A AND B', NULL)`,
  ).run(`cf-${address}`, `0xtx-${address}`, address, NOW - 1200);
  db.prepare(
    "INSERT OR REPLACE INTO smart_positions_wallets (wallet, fetched_at, complete, held_at) VALUES (?, ?, 1, NULL)",
  ).run(address, NOW - 600);
  insertMove(db, {
    ts: NOW - 600,
    prevTs: NOW - 4200,
    wallet: address,
    conditionId: `0x${"1".repeat(64)}`,
    outcomeIndex: 0,
    kind: "open",
    sizeBefore: 0,
    sizeAfter: 5000,
    costBefore: 0,
    costAfter: 2500,
    price: 0.5,
    usd: 2500,
    outcome: "Yes",
    title: "Seeded market",
    slug: "seeded",
    eventSlug: "ev-1",
    endDate: null,
    name: null,
  });
  db.close();
}

type Combos = { combos: number; pendingLegs: number } | null;
type Timeline = { snapshotAt: number | null; total: number } | null;
type Orders = {
  rows: {
    source: string;
    side: string;
    usd: number;
    orders: number;
    atLeast: boolean;
  }[];
  summary: { orders: number };
  since: number | null;
} | null;

beforeAll(() => {
  // 必须是真文件:route 每次自己 openDb,`:memory:` 会让 seed 与被测代码
  // 看到两个不相干的空库。
  dir = mkdtempSync(join(tmpdir(), "wallet-route-"));
  process.env.DASH_DB = join(dir, "test.sqlite");
  process.env.PUBLIC_READONLY = "false";
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  process.env.DASH_DB = saved.dashDb;
  process.env.PUBLIC_READONLY = saved.publicReadonly;
});

beforeEach(() => {
  resetRateLimiter();
  fetchRecentTradesMock.mockReset();
  fetchRecentTradesMock.mockResolvedValue([
    trade(),
    trade({ side: "SELL", usdcSize: 30, timestamp: NOW - 300 }),
  ]);
  fetchPortfolioValueMock.mockReset();
  fetchPortfolioValueMock.mockImplementation(async () => ({
    value: 7_777,
    at: NOW,
  }));
});

const { GET } = await import("./route");

async function get(address: string) {
  const res = await GET(new Request(`http://localhost/api/wallet/${address}`), {
    params: Promise.resolve({ address }),
  });
  return {
    res,
    body: (await res.json()) as Record<string, unknown> & {
      profile: { tradeCount: number } | null;
      stats: { settledCount: number } | null;
      alertHits: unknown[];
      holdings: { count: number };
    },
  };
}

// 灌满 "wallet-profile" 池(与 route 同一 limiter 模块实例、同一匿名主体
// 桶):route 自 M6 起按 subjectFor 解析的主体计费(匿名 → ip:<ip>,上限
// perIp × anon 倍率,出厂 0.5 → 120 × 0.5 = 60),这里必须算出同一个主体键
// 灌同一个桶,否则灌的是一个真实请求永远不会再命中的旧桶。40 × cost3 = 120
// 远超 60,下一次必拒。
function exhaustBudget() {
  const probe = new Request("http://localhost/x");
  const db = openDb(process.env.DASH_DB!);
  const sub = subjectFor(probe, db, { perIp: 120, global: 400, cost: 3 });
  db.close();
  for (let i = 0; i < 40; i++) {
    guardExpensive(
      new Request("http://localhost/x"),
      "wallet-profile",
      { perIp: 120, global: 400, cost: 3 },
      {},
      undefined,
      sub,
    );
  }
}

describe("正常路径(非公开部署,限流不生效)", () => {
  it("全量档案:profile/holdings/stats/alertHits 齐活,无 degraded", async () => {
    seed(A);
    const { res, body } = await get(A);
    expect(res.status).toBe(200);
    expect(body.degraded).toBeUndefined();
    expect(body.profile?.tradeCount).toBe(2);
    expect(body.holdings.count).toBe(1);
    expect(body.pusdBalance).toBe(123);
    expect(body.stats?.settledCount).toBe(25);
    expect(body.alertHits).toHaveLength(1);
    // 分类装饰来自本地 event_category 缓存。
    expect(body.categories).toEqual([
      { category: "Sports", usd: 90, share: 1 },
    ]);
    // 总资产(含组合单)、这个钱包的组合单、池内持仓时间线(第二轮 U8)。
    expect(body.portfolioValue).toEqual({ value: 7_777, at: NOW });
    expect(fetchPortfolioValueMock).toHaveBeenCalledWith(A);
    expect(body.combos as Combos).toMatchObject({ combos: 1, pendingLegs: 1 });
    expect(body.timeline as Timeline).toMatchObject({
      snapshotAt: NOW - 600,
      total: 1,
    });
    // 出手记录(拆单聚合 P18):引擎没跑过,台账里那一行大单现切成一张合单,金额是下限。
    const orders = body.orders as Orders;
    expect(orders?.since).toBeNull();
    expect(orders?.rows).toEqual([
      expect.objectContaining({
        source: "alerts",
        side: "BUY",
        usd: 500,
        orders: 1,
        atLeast: true,
      }),
    ]);
    expect(orders?.summary.orders).toBe(1);
  });

  it("总资产拿不到:portfolioValue = null,档案照常;失败不缓存,下一次再取", async () => {
    seed(D);
    fetchPortfolioValueMock.mockRejectedValueOnce(new Error("value 500"));
    const first = await get(D);
    expect(first.res.status).toBe(200);
    expect(first.body.degraded).toBeUndefined();
    expect(first.body.portfolioValue).toBeNull();
    expect(first.body.holdings.count).toBe(1);
    const second = await get(D);
    expect(second.body.portfolioValue).toEqual({ value: 7_777, at: NOW });
    expect(fetchPortfolioValueMock).toHaveBeenCalledTimes(2);
  });
});

describe("限流降级(公开部署,预算耗尽)", () => {
  it("冷缓存钱包:200 + degraded=rate_limited + 本地字段,零上游", async () => {
    seed(B, { staleStats: true });
    process.env.PUBLIC_READONLY = "true";
    try {
      exhaustBudget();
      const { res, body } = await get(B);
      expect(res.status).toBe(200);
      expect(body.degraded).toBe("rate_limited");
      expect(body.retryAfterSec).toBe(60);
      expect(body.error).toBeUndefined();
      // 实时层缺席……
      expect(body.profile).toBeNull();
      expect(body.holdings.count).toBe(0);
      expect(body.pusdBalance).toBeNull();
      // ……但本地档案在:台账命中 + **过期的**战绩缓存照读(只读不回源)。
      expect(body.alertHits).toHaveLength(1);
      expect(body.stats?.settledCount).toBe(25);
      expect(body.firstTs).toBe(NOW - 90 * 86400);
      // 总资产没有缓存就是 null;组合单和持仓时间线是本地表,照给。
      expect(body.portfolioValue).toBeNull();
      expect(body.combos as Combos).toMatchObject({ combos: 1 });
      expect(body.timeline as Timeline).toMatchObject({ total: 1 });
      expect((body.orders as Orders)?.rows).toHaveLength(1);
      // 降级路径没有打过 activity 上游,也没有打 /v2/value。
      expect(fetchRecentTradesMock).not.toHaveBeenCalled();
      expect(fetchPortfolioValueMock).not.toHaveBeenCalled();
    } finally {
      process.env.PUBLIC_READONLY = "false";
    }
  });

  it("温缓存钱包:降级响应白拿内存里的 profile(含只读分类装饰)", async () => {
    // A 在上一组测试里已被正常路径加载 → profileCache 温着(10min TTL)。
    process.env.PUBLIC_READONLY = "true";
    try {
      exhaustBudget();
      const { body } = await get(A);
      expect(body.degraded).toBe("rate_limited");
      expect(body.profile?.tradeCount).toBe(2);
      expect(body.categories).toEqual([
        { category: "Sports", usd: 90, share: 1 },
      ]);
      expect((body.recent as unknown[]).length).toBeGreaterThan(0);
      // 60 秒内读过的总资产照给,不回源。
      expect(body.portfolioValue).toEqual({ value: 7_777, at: NOW });
      expect(fetchRecentTradesMock).not.toHaveBeenCalled();
      expect(fetchPortfolioValueMock).not.toHaveBeenCalled();
    } finally {
      process.env.PUBLIC_READONLY = "false";
    }
  });
});

describe("上游故障降级", () => {
  it("activity 拉取炸掉:200 + degraded=upstream_error + 本地字段", async () => {
    seed(C);
    fetchRecentTradesMock.mockRejectedValue(new Error("data-api 500"));
    const { res, body } = await get(C);
    expect(res.status).toBe(200);
    expect(body.degraded).toBe("upstream_error");
    expect(body.retryAfterSec).toBe(30);
    expect(body.profile).toBeNull();
    expect(body.alertHits).toHaveLength(1);
    expect(body.stats?.settledCount).toBe(25);
  });
});

describe("出手记录读失败(拆单聚合 P18 验收 5)", () => {
  it("正常路径:orders = null,档案其余部分照常", async () => {
    seed(A);
    walletOrdersBoom.on = true;
    try {
      const { res, body } = await get(A);
      expect(res.status).toBe(200);
      expect(body.error).toBeUndefined();
      expect(body.degraded).toBeUndefined();
      expect(body.orders).toBeNull();
      expect(body.profile?.tradeCount).toBe(2);
      expect(body.alertHits).toHaveLength(1);
      expect(body.combos as Combos).toMatchObject({ combos: 1 });
      expect(body.timeline as Timeline).toMatchObject({ total: 1 });
    } finally {
      walletOrdersBoom.on = false;
    }
  });

  it("降级路径:orders = null,本地字段照给", async () => {
    seed(B, { staleStats: true });
    process.env.PUBLIC_READONLY = "true";
    walletOrdersBoom.on = true;
    try {
      exhaustBudget();
      const { res, body } = await get(B);
      expect(res.status).toBe(200);
      expect(body.degraded).toBe("rate_limited");
      expect(body.orders).toBeNull();
      expect(body.alertHits).toHaveLength(1);
      expect(body.combos as Combos).toMatchObject({ combos: 1 });
      expect(body.timeline as Timeline).toMatchObject({ total: 1 });
    } finally {
      walletOrdersBoom.on = false;
      process.env.PUBLIC_READONLY = "false";
    }
  });
});

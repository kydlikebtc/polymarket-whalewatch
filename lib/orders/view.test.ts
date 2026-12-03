import { describe, expect, it } from "vitest";
import { DEFAULT_CONDITIONS } from "../alertConditions";
import { runAlertCycle } from "../alertEngine";
import { openDb, type DB } from "../db";
import type { MarketMeta } from "../gamma";
import type { Trade } from "../types";
import { DEFAULT_ORDER_ENGINE } from "./config";
import { OrderEngine } from "./engine";
import { CASE_EXPECTED, CASE_TAKER_FEED } from "./fixtures/cases";
import { fakeWallet } from "./fixtures/dec03";
import {
  loadOrderChainView,
  orderMessageExtras,
  walletRecordLabel,
} from "./view";

// 合单消息的取数（拆单聚合 S11）：一条链此刻的样子从库里读，排版要的资质和语境查库或上游。
// 案例 A 的吃单成交按 4 秒一轮喂给逐笔规则和引擎（成交流晚 5 秒），跑到收单。

const W05 = fakeWallet(5);
const A_FEED = CASE_TAKER_FEED.filter((t) => t.proxyWallet === W05);
const T0 = A_FEED[0].timestamp;

async function runCaseA(db: DB, until: number): Promise<number> {
  const engine = new OrderEngine({ db });
  engine.start(T0 - 10, DEFAULT_ORDER_ENGINE.maxSpanSec, T0 - 10);
  for (let now = T0 - 10; now <= until; now += 4) {
    const trades: Trade[] = A_FEED.filter((t) => t.timestamp + 5 <= now).sort(
      (a, b) => b.timestamp - a.timestamp,
    );
    await runAlertCycle({
      db,
      fetchTrades: async () => [...trades],
      conditions: DEFAULT_CONDITIONS,
      getAges: async () => ({}),
      minTimestamp: T0 - 10,
      nowSec: now,
      onMatched: engine.noteMatched,
    });
    await engine.runRound({
      trades,
      conditions: DEFAULT_CONDITIONS,
      config: DEFAULT_ORDER_ENGINE,
      nowSec: now,
    });
  }
  return (
    db.prepare("SELECT id FROM orders WHERE wallet = ?").get(W05) as {
      id: number;
    }
  ).id;
}

const meta = (over: Partial<MarketMeta> = {}): MarketMeta => ({
  conditionId: A_FEED[0].conditionId,
  volume24hr: 1_440_000,
  liquidity: 229_073,
  endDate: new Date((T0 + 5 * 3600) * 1000).toISOString(),
  closed: false,
  category: null,
  outcomes: ["Yes", "No"],
  outcomePrices: [0.57, 0.43],
  clobTokenIds: [],
  feesEnabled: false,
  feeType: null,
  feeSchedule: null,
  umaDisputed: null,
  gameStartTime: null,
  eventStartTime: null,
  ...over,
});

describe("loadOrderChainView", () => {
  it("第一轮看到同一秒的两笔：$147,933、2 笔、同一秒、进行中", async () => {
    const db = openDb(":memory:");
    const root = await runCaseA(db, T0 + 6);
    const v = loadOrderChainView(db, root)!;
    expect(v).toMatchObject({
      rootId: root,
      wallet: W05,
      side: "BUY",
      orders: 1,
      fills: 2,
      firstTs: T0,
      lastTs: T0,
      open: true,
      smallOnly: false,
    });
    expect(Math.round(v.usd)).toBe(CASE_EXPECTED.A.firstUsd);
    expect(v.first.ts).toBe(T0);
    expect(v.fillList).toHaveLength(2);
  });

  it("收单后：$259,307、4 笔、42 秒、已收单，版本号比首发时大", async () => {
    const db = openDb(":memory:");
    const root = await runCaseA(db, T0 + 6);
    const rev0 = loadOrderChainView(db, root)!.rev;
    await runCaseA(db, T0 + 600);
    const v = loadOrderChainView(db, root)!;
    expect(Math.round(v.usd)).toBe(CASE_EXPECTED.A.usd);
    expect(v.fills).toBe(4);
    expect(v.lastTs - v.firstTs).toBe(42);
    expect(v.open).toBe(false);
    expect(v.rev).toBeGreaterThan(rev0);
  });

  it("链不在库里是 null", () => {
    expect(loadOrderChainView(openDb(":memory:"), 99)).toBeNull();
  });

  it("到第几次出手为止（S16 的延迟卡片和 X 用）：案例 C 的三张合单逐张累加，后面开着的合单不算进来", async () => {
    const db = openDb(":memory:");
    const C_FEED = CASE_TAKER_FEED.filter(
      (t) => t.proxyWallet === fakeWallet(3),
    );
    const C0 = C_FEED[0].timestamp;
    const engine = new OrderEngine({ db });
    engine.start(C0 - 10, DEFAULT_ORDER_ENGINE.maxSpanSec, C0 - 10);
    const runTo = async (until: number, from: number) => {
      for (let now = from; now <= until; now += 4) {
        const trades: Trade[] = C_FEED.filter(
          (t) => t.timestamp + 5 <= now,
        ).sort((a, b) => b.timestamp - a.timestamp);
        await runAlertCycle({
          db,
          fetchTrades: async () => [...trades],
          conditions: DEFAULT_CONDITIONS,
          getAges: async () => ({}),
          minTimestamp: C0 - 10,
          nowSec: now,
          onMatched: engine.noteMatched,
        });
        await engine.runRound({
          trades,
          conditions: DEFAULT_CONDITIONS,
          config: DEFAULT_ORDER_ENGINE,
          nowSec: now,
        });
      }
    };
    const third = C_FEED[C_FEED.length - 1].timestamp;
    // 第三次出手刚触发、还开着（成交流晚 5 秒，4 秒一轮）。
    await runTo(third + 8, C0 - 10);
    const root = (
      db.prepare("SELECT id FROM orders WHERE seq = 0").get() as { id: number }
    ).id;
    const at0 = loadOrderChainView(db, root, { throughSeq: 0 })!;
    expect(at0).toMatchObject({ orders: 1, fills: 1, open: false });
    expect(Math.round(at0.usd)).toBe(CASE_EXPECTED.C.orders[0]);
    expect(at0.lastTs).toBe(C0);
    expect(at0.fillList).toHaveLength(1);
    const at1 = loadOrderChainView(db, root, { throughSeq: 1 })!;
    expect(at1).toMatchObject({ orders: 2, open: false });
    expect(Math.round(at1.usd)).toBe(
      CASE_EXPECTED.C.orders[0] + CASE_EXPECTED.C.orders[1],
    );
    const at2 = loadOrderChainView(db, root, { throughSeq: 2 })!;
    expect(at2).toMatchObject({ orders: 3, open: true, lastTs: third });
    await runTo(third + 600, third + 10);
    const all = loadOrderChainView(db, root)!;
    expect(loadOrderChainView(db, root, { throughSeq: 2 })).toEqual(all);
    expect(Math.round(all.usd)).toBe(CASE_EXPECTED.C.chainUsd);
    // 前面几张的样子不随后面的合单变。
    expect(loadOrderChainView(db, root, { throughSeq: 0 })).toEqual({
      ...at0,
      rev: all.rev,
    });
  });
});

describe("orderMessageExtras", () => {
  it("资质、语境、回报都按链的累计算；钱包年龄按时给", async () => {
    const db = openDb(":memory:");
    const root = await runCaseA(db, T0 + 600);
    db.prepare(
      "INSERT INTO wallet_stats (wallet, win_rate, settled_count, truncated, markets_traded, fetched_at) VALUES (?, 0.68, 41, 0, 30, 1)",
    ).run(W05);
    const v = loadOrderChainView(db, root)!;
    const x = await orderMessageExtras(
      {
        db,
        getSmart: (ws) => ({ [ws[0]]: { score: 72, winRate: 0.7, netPnl: 5 } }),
        getMarketMeta: async (ids) => ({ [ids[0]]: meta() }),
        getAges: async (ws) => ({ [ws[0]]: 3 }),
        publicUrl: "https://ww.example",
      },
      v,
      { nowSec: T0 + 600, minUsd: 10_000, lagSec: 120 },
    );
    expect(x.smart).toMatchObject({ score: 72 });
    expect(x.walletRecord).toEqual({
      winRate: 0.68,
      settledCount: 41,
      truncated: false,
      isMarketMaker: false,
      netPnl: null,
      marketsTraded: 30,
    });
    expect(x.walletAgeDays).toBe(3);
    expect(x.ctx?.impact24h).toBeCloseTo(v.usd / 1_440_000, 9);
    expect(x.ctx?.liquidity).toBe(229_073);
    expect(x.ret).toMatchObject({ feeCounted: true });
    expect(Math.round(x.ret!.netUsd)).toBe(195_617);
    expect(x).toMatchObject({
      lagSec: 120,
      minUsd: 10_000,
      publicUrl: "https://ww.example",
    });
  });

  it("上游失败或太慢：语境段不写、回报行未计手续费、没有 🆕；不是聪明钱不读战绩行", async () => {
    const db = openDb(":memory:");
    const root = await runCaseA(db, T0 + 600);
    const v = loadOrderChainView(db, root)!;
    const x = await orderMessageExtras(
      {
        db,
        getSmart: () => ({}),
        getMarketMeta: async () => {
          throw new Error("gamma down");
        },
        getAges: () => new Promise(() => {}),
        ageWaitMs: 20,
      },
      v,
      { nowSec: T0 + 600, minUsd: 10_000 },
    );
    expect(x.smart).toBeNull();
    expect(x.walletRecord).toBeNull();
    expect(x.ctx).toBeNull();
    expect(x.ret?.feeCounted).toBe(false);
    expect(x.walletAgeDays).toBeUndefined();
    expect(x.lagSec).toBeUndefined();
  });

  it("卖出没有回报行", async () => {
    const db = openDb(":memory:");
    const root = await runCaseA(db, T0 + 600);
    const v = { ...loadOrderChainView(db, root)!, side: "SELL" as const };
    const x = await orderMessageExtras({ db }, v, {
      nowSec: T0 + 600,
      minUsd: 10_000,
    });
    expect(x.ret).toBeNull();
  });
});

describe("walletRecordLabel", () => {
  it("没有这一行、没有场数是 null；做过 1,000 个市场以上标做市；带上净盈亏和市场数（S14）", () => {
    const db = openDb(":memory:");
    expect(walletRecordLabel(db, "0xnone")).toBeNull();
    db.prepare(
      "INSERT INTO wallet_stats (wallet, win_rate, settled_count, truncated, markets_traded, realized_pnl) VALUES ('0xmm', 0.5, 300, 1, 1500, -5100), ('0xnew', NULL, NULL, 0, 2, NULL)",
    ).run();
    expect(walletRecordLabel(db, "0xmm")).toEqual({
      winRate: 0.5,
      settledCount: 300,
      truncated: true,
      isMarketMaker: true,
      netPnl: -5100,
      marketsTraded: 1500,
    });
    // 地址大小写不同也读得到（wallet_stats 存小写）。
    expect(walletRecordLabel(db, "0xMM")).toMatchObject({ settledCount: 300 });
    expect(walletRecordLabel(db, "0xnew")).toBeNull();
  });

  it("名单外的钱包也读（S14）：资质里带这一行，聪明钱标签是空的", async () => {
    const db = openDb(":memory:");
    const root = await runCaseA(db, T0 + 600);
    db.prepare(
      "INSERT INTO wallet_stats (wallet, win_rate, settled_count, truncated, markets_traded, realized_pnl, fetched_at) VALUES (?, 0.64, 36, 0, 40, 32700, 1)",
    ).run(W05);
    const v = loadOrderChainView(db, root)!;
    const x = await orderMessageExtras({ db }, v, {
      nowSec: T0 + 600,
      minUsd: 10_000,
    });
    expect(x.smart).toBeNull();
    expect(x.walletRecord).toMatchObject({
      winRate: 0.64,
      settledCount: 36,
      netPnl: 32_700,
    });
  });
});

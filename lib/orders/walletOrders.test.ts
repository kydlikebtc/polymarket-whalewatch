import { describe, expect, it } from "vitest";
import { DEFAULT_CONDITIONS } from "../alertConditions";
import { runAlertCycle } from "../alertEngine";
import { openDb, type DB } from "../db";
import { recordAlert } from "../seen";
import { dedupKey } from "../trades";
import type { Trade } from "../types";
import { DEFAULT_ORDER_ENGINE, ORDER_ENGINE_SINCE_KEY } from "./config";
import { OrderEngine } from "./engine";
import { CASE_EXPECTED } from "./fixtures/cases";
import { fakeTxHash, fakeWallet } from "./fixtures/dec03";
import { DEC03_END, DEC03_START, runDec03 } from "./fixtures/dec03Run";
import { sessionize } from "./sessionize";
import {
  loadWalletOrders,
  summarizeWalletOrders,
  WALLET_ORDERS_RULES,
  type WalletOrderRow,
} from "./walletOrders";

// 钱包页的出手记录（拆单聚合 S20，P18）。一行是这个钱包的一条跟进链；引擎没记过的大额行（引擎上线
// 之前、关着或出错的时段）在告警上现切，一行一张合单。验收：
//   1. 案例 C 的钱包：一行，三次出手，累计 $211,140，标出加码；
//   2. 汇总行的四个数和明细对得上；
//   3. 引擎上线之前的历史只到合单这一层，注明完整记录的起始日期；
//   4. 没有记录的钱包是空的；
//   5. 读失败时接口的 orders 是 null（app/api/wallet/[address]/route.test.ts）。

const DAY = 86_400;

describe("验收 1 · 案例 C 的钱包", () => {
  it("一行：三次出手、4 笔，累计 $211,140，均价 75.7¢，加码记了一次", async () => {
    const db = openDb(":memory:");
    await runDec03(db, true);
    const w = loadWalletOrders(db, fakeWallet(3), DEC03_END);
    expect(w.rows).toHaveLength(1);
    const r = w.rows[0];
    expect(r).toMatchObject({
      source: "chain",
      side: "BUY",
      title: "Kings vs. Suns",
      outcome: "Suns",
      orders: 3,
      fills: 4,
      adds: 1,
      exit: null,
      flipTo: null,
      atLeast: false,
      result: "open",
      resolutionPrice: null,
    });
    expect(Math.round(r.usd)).toBe(CASE_EXPECTED.C.chainUsd);
    expect(r.vwap).toBeCloseTo(CASE_EXPECTED.C.chainVwap, 3);
    // 每次出手：首发和两次加码（9,000 美元那一次没跨档，不单记加码，但算一次出手）。
    expect(r.steps.map((s) => s.role)).toEqual(["root", "add", "add"]);
    expect(r.steps.map((s) => Math.round(s.usd))).toEqual([
      ...CASE_EXPECTED.C.orders,
    ]);
    expect(r.steps.map((s) => s.fills)).toEqual([1, 1, 2]);
    // 加码提醒发在哪一次出手上：只有第三次（$143,640）；页面上前一次写「加单」，和「加码 1 次」对得上。
    expect(r.steps.map((s) => s.alerted)).toEqual([false, false, true]);
    expect(r.moreSteps).toBe(0);
    expect(r.multiOrders).toBe(1);
    // 没结算、没卖出：若中净赚 = 份额 − 累计。
    expect(r.pnl).toBeCloseTo(r.shares - r.usd, 6);
    // 引擎从夹具开头跑起：完整记录从那一刻起。
    expect(w.since).toBe(DEC03_START);
    expect(w.capped).toBe(false);
    expect(w.summary).toMatchObject({
      orders: 3,
      multiOrders: 1,
      samples: 0,
      hits: 0,
      hitRate: null,
      atLeast: false,
    });
    expect(w.summary.avgUsd).toBeCloseTo(r.usd / 3, 6);
    expect(w.summary.multiShare).toBeCloseTo(1 / 3, 9);
    db.close();
  });

  it("钱包地址大小写不论", async () => {
    const db = openDb(":memory:");
    await runDec03(db, true);
    const upper = `0x${fakeWallet(3).slice(2).toUpperCase()}`;
    expect(loadWalletOrders(db, upper, DEC03_END).rows).toHaveLength(1);
    db.close();
  });

  // 验收第一轮 F1：加码提醒常发在首发那一张还在成交的时候（事件记的是发出那一刻链上最新的合单，
  // 也就是根合单）。案例 A：一张 4 笔，首发时看到 $147,933，长到 $259,307 时发了一次加码。
  it("加码提醒发在首发那一张上：一次出手、加码 1 次，首发那一次标出来", async () => {
    const db = openDb(":memory:");
    await runDec03(db, true);
    const w = loadWalletOrders(db, fakeWallet(5), DEC03_END);
    // 这个钱包当天还有一张 $55,738 的单笔（另一个市场，没有加码）。
    const r = w.rows.find((x) => x.title === "Knicks vs. Bucks");
    if (!r) throw new Error("案例 A 那一行没读到");
    expect(r).toMatchObject({ orders: 1, fills: 4, adds: 1 });
    expect(Math.round(r.usd)).toBe(CASE_EXPECTED.A.usd);
    expect(r.steps.map((s) => [s.role, s.alerted])).toEqual([["root", true]]);
    db.close();
  });
});

// ---------------------------------------------------------------------------
// 一个钱包的几种出手：引擎按轮跑一段假成交流（影子期），之前几天的大额行手写进告警表。

const LAG = 5;
const STEP = 4;
const W = 81;
const T = 1_802_600_000;

const trade = (o: {
  n: number;
  m: number;
  ts: number;
  usd: number;
  price?: number;
  side?: "BUY" | "SELL";
  other?: boolean;
  wallet?: number;
}): Trade => {
  const price = o.price ?? 0.5;
  return {
    proxyWallet: fakeWallet(o.wallet ?? W),
    side: o.side ?? "BUY",
    asset: `${o.other ? 8 : 9}${o.m}`,
    conditionId: `0xc8${o.m}`,
    size: o.usd / price,
    price,
    timestamp: o.ts,
    title: `Market ${o.m}`,
    slug: `m-${o.m}`,
    eventSlug: `e-${o.m}`,
    outcome: o.other ? "No" : "Yes",
    outcomeIndex: o.other ? 1 : 0,
    transactionHash: fakeTxHash(8100 + o.n),
  };
};

const FEED: Trade[] = [
  // 市场 1：买 Yes 两笔并成一张（$80,000），过了几分钟加码 $60,000（跨档，记一次加码），再卖出
  // 15 万份（过半，撤退），最后反手买 No。
  trade({ n: 1, m: 1, ts: T, usd: 50_000 }),
  trade({ n: 2, m: 1, ts: T + 20, usd: 30_000 }),
  trade({ n: 3, m: 1, ts: T + 400, usd: 60_000 }),
  trade({ n: 4, m: 1, ts: T + 900, usd: 90_000, price: 0.6, side: "SELL" }),
  trade({ n: 5, m: 1, ts: T + 1500, usd: 40_000, other: true }),
  // 市场 2：一张卖出链。
  trade({ n: 6, m: 2, ts: T + 2000, usd: 30_000, side: "SELL" }),
  // 市场 3：一张买入，结算失手。
  trade({ n: 7, m: 3, ts: T + 2500, usd: 20_000 }),
  // 市场 4：全小单，四笔各 $6,000。
  trade({ n: 8, m: 4, ts: T + 3000, usd: 6_000 }),
  trade({ n: 9, m: 4, ts: T + 3030, usd: 6_000 }),
  trade({ n: 10, m: 4, ts: T + 3060, usd: 6_000 }),
  trade({ n: 11, m: 4, ts: T + 3090, usd: 6_000 }),
];
const RUN_END = T + 3400;

/** 引擎上线之前的一行大额告警（逐笔规则写的那种载荷）。 */
function preEngineAlert(
  db: DB,
  t: Trade,
  type: "large" | "smart" = "large",
): number {
  const r = recordAlert(db, type, dedupKey(t), JSON.stringify(t), t.timestamp);
  return Number(r.lastInsertRowid);
}

/** 这个代币的告警都按 rp 结算（结算回填写的那样：每条告警一行）。 */
function settleAsset(db: DB, asset: string, rp: number): void {
  const ids = (
    db.prepare("SELECT id, payload FROM alerts").all() as {
      id: number;
      payload: string;
    }[]
  )
    .filter(
      (a) => (JSON.parse(a.payload) as { asset?: string }).asset === asset,
    )
    .map((a) => a.id);
  const put = db.prepare(
    `INSERT OR REPLACE INTO alert_outcomes (alert_id, resolved, resolution_price, won, checked_at)
     VALUES (?, 1, ?, NULL, ?)`,
  );
  for (const id of ids) put.run(id, rp, RUN_END);
}

async function scenario(): Promise<DB> {
  const db = openDb(":memory:");
  // 引擎上线之前：市场 5 买入两笔（48 秒之内，一张），其中一笔同时是聪明钱的告警；市场 6 卖出一笔。
  const m5a = trade({ n: 21, m: 5, ts: T - 4 * DAY, usd: 15_000, price: 0.4 });
  const m5b = trade({
    n: 22,
    m: 5,
    ts: T - 4 * DAY + 48,
    usd: 12_000,
    price: 0.4,
  });
  preEngineAlert(db, m5a);
  preEngineAlert(db, m5a, "smart");
  preEngineAlert(db, m5b);
  preEngineAlert(
    db,
    trade({ n: 23, m: 6, ts: T - 2 * DAY, usd: 11_000, side: "SELL" }),
  );
  // 别的钱包的一行：载荷里提到了这个地址（标题里），但成交不是它的。
  const other = trade({ n: 24, m: 7, ts: T - DAY, usd: 50_000, wallet: 82 });
  preEngineAlert(db, { ...other, title: `copying ${fakeWallet(W)}` });

  const engine = new OrderEngine({ db });
  engine.start(T - 10, DEFAULT_ORDER_ENGINE.maxSpanSec, T - 10);
  for (let now = T - 10; now <= RUN_END; now += STEP) {
    const trades = FEED.filter(
      (t) => t.timestamp + LAG <= now && t.timestamp >= now - 3600,
    ).sort((a, b) => b.timestamp - a.timestamp);
    await runAlertCycle({
      db,
      fetchTrades: async () => [...trades],
      conditions: DEFAULT_CONDITIONS,
      getAges: async () => ({}),
      minTimestamp: T - 10,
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

  // 结算：市场 1 的 Yes 赢（No 归零），市场 3 归零，市场 5 赢；市场 2、6 没结算。
  settleAsset(db, "91", 1);
  settleAsset(db, "81", 0);
  settleAsset(db, "93", 0);
  settleAsset(db, "95", 1);
  // 市场 4 是全小单：没有一笔单独过门槛，没有告警行，结算在 order_outcomes 上。
  const m4 = db
    .prepare("SELECT id FROM orders WHERE asset = '94' AND role = 'root'")
    .get() as { id: number };
  db.prepare(
    `INSERT OR REPLACE INTO order_outcomes (order_id, resolved, resolution_price, won, checked_at)
     VALUES (?, 1, 1, 1, ?)`,
  ).run(m4.id, RUN_END);
  return db;
}

const byAsset = (rows: readonly WalletOrderRow[], m: number, other = false) =>
  rows.filter(
    (r) => r.title === `Market ${m}` && (r.outcome === "No") === other,
  );

describe("几种出手：过程、结果和汇总", () => {
  it("链按根合单的触发时刻倒序，现切的排在它们后面（更早）", async () => {
    const db = await scenario();
    const w = loadWalletOrders(db, fakeWallet(W), RUN_END);
    expect(
      w.rows.map((r) => `${r.source}:${r.title}:${r.outcome}:${r.side}`),
    ).toEqual([
      "chain:Market 4:Yes:BUY",
      "chain:Market 3:Yes:BUY",
      "chain:Market 2:Yes:SELL",
      "chain:Market 1:No:BUY",
      "chain:Market 1:Yes:BUY",
      "alerts:Market 6:Yes:SELL",
      "alerts:Market 5:Yes:BUY",
    ]);
    const fired = db.prepare("SELECT fired_at FROM orders WHERE id = ?");
    const chainTs = w.rows.filter((r) => r.source === "chain").map((r) => r.ts);
    expect(chainTs).toEqual([...chainTs].sort((a, b) => b - a));
    for (const r of w.rows.filter((x) => x.source === "chain")) {
      const id = Number(r.key.split(":")[1]);
      expect((fired.get(id) as { fired_at: number }).fired_at).toBe(r.ts);
    }
    // 别的钱包的那一行不进来。
    expect(w.rows.some((r) => r.title.startsWith("copying"))).toBe(false);
    expect(w.since).toBe(T - 10);
    db.close();
  });

  it("过程：加码按加码事件计次，卖出过半写撤退，反手写到对立结果；每次出手按序号列", async () => {
    const db = await scenario();
    const w = loadWalletOrders(db, fakeWallet(W), RUN_END);
    const [m1] = byAsset(w.rows, 1);
    expect(m1).toMatchObject({
      orders: 2,
      fills: 3,
      adds: 1,
      exit: "retreat",
      flipTo: "No",
      multiOrders: 1,
    });
    expect(m1.usd).toBeCloseTo(140_000, 6);
    expect(m1.exitUsd).toBeCloseTo(90_000, 6);
    expect(m1.exitShares).toBeCloseTo(150_000, 6);
    expect(
      m1.steps.map((s) => [s.role, s.side, Math.round(s.usd), s.fills]),
    ).toEqual([
      ["root", "BUY", 80_000, 2],
      ["add", "BUY", 60_000, 1],
      ["exit", "SELL", 90_000, 1],
    ]);
    expect(m1.steps.map((s) => s.alerted)).toEqual([false, true, false]);
    // 反手而来的那条链自己没有加码、撤退、反手。
    const [m1no] = byAsset(w.rows, 1, true);
    expect(m1no).toMatchObject({
      orders: 1,
      adds: 0,
      exit: null,
      flipTo: null,
    });
    db.close();
  });

  it("结果：命中、失手按结算价；买入写若中净赚或已实现，卖出不写盈亏；全小单读 order_outcomes", async () => {
    const db = await scenario();
    const w = loadWalletOrders(db, fakeWallet(W), RUN_END);
    const [m1] = byAsset(w.rows, 1);
    // 命中：剩下 13 万份按 $1 兑付，加卖出的 $90,000，减买入的 $140,000。
    expect(m1).toMatchObject({ result: "hit", resolutionPrice: 1 });
    expect(m1.pnl).toBeCloseTo(130_000 + 90_000 - 140_000, 6);
    const [m1no] = byAsset(w.rows, 1, true);
    expect(m1no).toMatchObject({ result: "miss", resolutionPrice: 0 });
    expect(m1no.pnl).toBeCloseTo(-40_000, 6);
    const [m2] = byAsset(w.rows, 2);
    expect(m2).toMatchObject({ side: "SELL", result: "open", pnl: null });
    const [m3] = byAsset(w.rows, 3);
    expect(m3).toMatchObject({ result: "miss", pnl: -20_000 });
    const [m4] = byAsset(w.rows, 4);
    expect(m4).toMatchObject({
      result: "hit",
      resolutionPrice: 1,
      fills: 4,
      multiOrders: 1,
    });
    expect(m4.pnl).toBeCloseTo(48_000 - 24_000, 6);
    db.close();
  });

  it("引擎上线之前的行现切：同一张里大单和聪明钱两条告警只算一笔，只有规模和结果", async () => {
    const db = await scenario();
    const w = loadWalletOrders(db, fakeWallet(W), RUN_END);
    const [m5] = byAsset(w.rows, 5);
    expect(m5).toMatchObject({
      source: "alerts",
      atLeast: true,
      orders: 1,
      fills: 2,
      multiOrders: 1,
      adds: 0,
      exit: null,
      flipTo: null,
      steps: [],
      moreSteps: 0,
      result: "hit",
      resolutionPrice: 1,
    });
    expect(m5.usd).toBeCloseTo(27_000, 6);
    expect(m5.shares).toBeCloseTo(67_500, 6);
    expect(m5.firstTs).toBe(T - 4 * DAY);
    expect(m5.lastTs).toBe(T - 4 * DAY + 48);
    // 只算看得到的两笔：若中净赚 ≥ 67,500 − 27,000。
    expect(m5.pnl).toBeCloseTo(40_500, 6);
    const [m6] = byAsset(w.rows, 6);
    expect(m6).toMatchObject({
      source: "alerts",
      side: "SELL",
      atLeast: true,
      result: "open",
      pnl: null,
    });
    db.close();
  });

  it("验收 2 · 汇总行的四个数和明细对得上", async () => {
    const db = await scenario();
    const w = loadWalletOrders(db, fakeWallet(W), RUN_END);
    const s = w.summary;
    // 出手次数：2 + 1 + 1 + 1 + 1（引擎的链）+ 2（现切的两张），撤退单不算。
    expect(s.orders).toBe(8);
    expect(s.orders).toBe(w.rows.reduce((n, r) => n + r.orders, 0));
    // 平均每次出手的金额。
    const usd = w.rows.reduce((n, r) => n + r.usd, 0);
    expect(usd).toBeCloseTo(292_000, 6);
    expect(s.avgUsd).toBeCloseTo(usd / s.orders, 6);
    // 多笔合单：市场 1 的首发（2 笔）、市场 4（4 笔）、市场 5（2 笔）。
    expect(s.multiOrders).toBe(3);
    expect(s.multiOrders).toBe(w.rows.reduce((n, r) => n + r.multiOrders, 0));
    expect(s.multiShare).toBeCloseTo(3 / 8, 9);
    // 命中率：已结算的买入合单一张一个样本。市场 1 Yes（两张，命中）、市场 1 No（失手）、
    // 市场 3（失手）、市场 4（命中）、市场 5（命中）；卖出和没结算的不算。
    expect(s.samples).toBe(6);
    expect(s.hits).toBe(4);
    const settledBuy = w.rows.filter(
      (r) => r.side === "BUY" && (r.result === "hit" || r.result === "miss"),
    );
    expect(s.samples).toBe(settledBuy.reduce((n, r) => n + r.orders, 0));
    expect(s.hits).toBe(
      settledBuy
        .filter((r) => r.result === "hit")
        .reduce((n, r) => n + r.orders, 0),
    );
    expect(s.hitRate).toBeCloseTo(4 / 6, 9);
    // 有现切的行：金额和多笔占比是下限。
    expect(s.atLeast).toBe(true);
    // 汇总只由明细算出来。
    expect(summarizeWalletOrders(w.rows)).toEqual(s);
    db.close();
  });
});

// ---------------------------------------------------------------------------

describe("验收 3 · 引擎上线之前的历史只到合单这一层", () => {
  /** 夹具里案例 C 那个钱包过门槛的告警行，按 sessionize() 归并。 */
  function expectedSessions(db: DB) {
    const rows = (
      db
        .prepare(
          "SELECT payload, created_at FROM alerts WHERE type IN ('large', 'smart') ORDER BY id",
        )
        .all() as { payload: string; created_at: number }[]
    )
      .map((r) => ({ ...(JSON.parse(r.payload) as Trade), ts: r.created_at }))
      .filter((p) => p.proxyWallet.toLowerCase() === fakeWallet(3));
    return sessionize(
      rows.map((p) => ({
        wallet: p.proxyWallet,
        asset: p.asset,
        side: p.side,
        ts: p.ts,
        usd: p.size * p.price,
      })),
      {
        gapSec: DEFAULT_ORDER_ENGINE.gapSec,
        maxSpanSec: DEFAULT_ORDER_ENGINE.maxSpanSec,
      },
    );
  }

  it("引擎晚于这些成交才上线：一行一张现切的合单，和 sessionize() 一致，金额是下限，注明起点", async () => {
    const db = openDb(":memory:");
    await runDec03(db, false);
    const since = DEC03_END + 60;
    db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run(
      ORDER_ENGINE_SINCE_KEY,
      String(since),
    );
    const w = loadWalletOrders(db, fakeWallet(3), DEC03_END + 120);
    expect(w.since).toBe(since);
    const sessions = expectedSessions(db);
    // 9,000 美元那一笔没过门槛，看不到：三笔过门槛的行切成两张。
    expect(sessions.map((s) => s.fills.length)).toEqual([1, 2]);
    expect(w.rows).toHaveLength(2);
    const newestFirst = [...sessions].reverse();
    w.rows.forEach((r, i) => {
      const s = newestFirst[i];
      expect(r).toMatchObject({
        source: "alerts",
        atLeast: true,
        orders: 1,
        fills: s.fills.length,
        firstTs: s.firstTs,
        lastTs: s.lastTs,
        ts: s.firstTs,
        adds: 0,
        exit: null,
        flipTo: null,
        steps: [],
        result: "open",
      });
      expect(r.usd).toBeCloseTo(
        s.fills.reduce((n, f) => n + f.usd, 0),
        6,
      );
    });
    expect(w.rows.map((r) => Math.round(r.usd))).toEqual([143_640, 58_500]);
    expect(w.summary).toMatchObject({
      orders: 2,
      multiOrders: 1,
      atLeast: true,
    });
    db.close();
  });

  it("引擎关着（没有起点）：照样现切，起点是 null", async () => {
    const db = openDb(":memory:");
    await runDec03(db, false);
    const w = loadWalletOrders(db, fakeWallet(3), DEC03_END);
    expect(w.since).toBeNull();
    expect(w.rows.map((r) => [r.source, Math.round(r.usd)])).toEqual([
      ["alerts", 143_640],
      ["alerts", 58_500],
    ]);
    db.close();
  });

  it("引擎跑过的行归到链上，不再现切一遍", async () => {
    const db = openDb(":memory:");
    await runDec03(db, true);
    // 引擎关过再开：起点挪到了后面，之前的链照样是链。
    db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run(
      ORDER_ENGINE_SINCE_KEY,
      String(DEC03_END + 60),
    );
    const w = loadWalletOrders(db, fakeWallet(3), DEC03_END + 120);
    expect(w.rows.map((r) => r.source)).toEqual(["chain"]);
    db.close();
  });
});

describe("验收 4 · 没有记录的钱包", () => {
  it("空的：没有行，汇总是零，比例和命中率是 null", async () => {
    const db = openDb(":memory:");
    await runDec03(db, true);
    const w = loadWalletOrders(db, fakeWallet(99), DEC03_END);
    expect(w.rows).toEqual([]);
    expect(w.capped).toBe(false);
    expect(w.summary).toEqual({
      orders: 0,
      usd: 0,
      avgUsd: null,
      multiOrders: 0,
      multiShare: null,
      samples: 0,
      hits: 0,
      hitRate: null,
      atLeast: false,
    });
    expect(w.since).toBe(DEC03_START);
    db.close();
  });
});

describe("窗口和上限", () => {
  const NOW = 1_803_000_000;
  const loose = (n: number, ts: number) =>
    trade({ n: 500 + n, m: 50 + (n % 7), ts, usd: 12_000 });

  it(`只看最近 ${WALLET_ORDERS_RULES.windowDays} 天`, () => {
    const db = openDb(":memory:");
    const edge = NOW - WALLET_ORDERS_RULES.windowDays * DAY;
    preEngineAlert(db, loose(1, edge - 1));
    preEngineAlert(db, loose(2, edge));
    preEngineAlert(db, loose(3, NOW - 10));
    const w = loadWalletOrders(db, fakeWallet(W), NOW);
    expect(w.rows.map((r) => r.firstTs)).toEqual([NOW - 10, edge]);
    db.close();
  });

  it(`最多 ${WALLET_ORDERS_RULES.maxRows} 行，新的在前，列满了 capped`, () => {
    const db = openDb(":memory:");
    const n = WALLET_ORDERS_RULES.maxRows + 5;
    for (let i = 0; i < n; i++)
      preEngineAlert(db, loose(i, NOW - 1000 * (i + 1)));
    const w = loadWalletOrders(db, fakeWallet(W), NOW);
    expect(w.rows).toHaveLength(WALLET_ORDERS_RULES.maxRows);
    expect(w.capped).toBe(true);
    expect(w.rows[0].firstTs).toBe(NOW - 1000);
    expect(w.rows[w.rows.length - 1].firstTs).toBe(
      NOW - 1000 * WALLET_ORDERS_RULES.maxRows,
    );
    // 汇总只算列出来的行。
    expect(w.summary.orders).toBe(WALLET_ORDERS_RULES.maxRows);
    db.close();
  });

  it("一条链的出手太多时只列前面的，多出来的给个数", () => {
    const db = openDb(":memory:");
    const root = 1;
    const put = db.prepare(
      `INSERT INTO orders (id, open_key, root_id, seq, role, wallet, asset, side, condition_id,
                           outcome, title, first_ts, last_ts, fills, usd, shares, vwap, fired_at,
                           mode, rule_version)
       VALUES (?, ?, ?, ?, ?, ?, '9', 'BUY', '0xc8', 'Yes', 'Many', ?, ?, 1, 10000, 20000, 0.5, ?, 'shadow', 1)`,
    );
    const steps = WALLET_ORDERS_RULES.maxSteps + 3;
    for (let i = 0; i < steps; i++) {
      put.run(
        root + i,
        `k${i}`,
        root,
        i,
        i === 0 ? "root" : "add",
        fakeWallet(W),
        NOW - 5000 + i * 200,
        NOW - 5000 + i * 200,
        NOW - 5000 + i * 200 + 5,
      );
    }
    db.prepare(
      `INSERT INTO order_chains (root_id, wallet, asset, side, condition_id, orders, fills, usd, shares,
                                 vwap, tracking_until, mode, updated_at)
       VALUES (?, ?, '9', 'BUY', '0xc8', ?, ?, ?, ?, 0.5, ?, 'shadow', ?)`,
    ).run(
      root,
      fakeWallet(W),
      steps,
      steps,
      10_000 * steps,
      20_000 * steps,
      NOW + DAY,
      NOW,
    );
    const w = loadWalletOrders(db, fakeWallet(W), NOW);
    expect(w.rows).toHaveLength(1);
    expect(w.rows[0].orders).toBe(steps);
    expect(w.rows[0].steps).toHaveLength(WALLET_ORDERS_RULES.maxSteps);
    expect(w.rows[0].moreSteps).toBe(3);
    // 多笔合单数按整条链算，不受列出的上限影响。
    expect(w.rows[0].multiOrders).toBe(0);
    db.close();
  });
});

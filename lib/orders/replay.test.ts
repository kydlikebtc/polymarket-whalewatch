import { describe, expect, it, vi } from "vitest";
import { DEFAULT_CONDITIONS } from "../alertConditions";
import { openDb } from "../db";
import { recordAlert } from "../seen";
import { dedupKey } from "../trades";
import type { Trade } from "../types";
import { DEC03_ALERTABLE, DEC03_FEED, fakeWallet } from "./fixtures/dec03";
import {
  buildOrderReplayReport,
  DEFAULT_REPLAY_RULES,
  loadOrderReplayReport,
  perFillHitRate,
  perOrderHitRate,
  readReplayLedger,
  REPLAY_LEDGER_SQL,
  REPLAY_WINDOW_DAYS,
  replayGap,
  replayLedger,
  replayLegacy,
  replayNotices,
  type ReplayFill,
} from "./replay";
import { sessionize } from "./sessionize";

// S6 账本回放（拆单聚合 P4）。纯函数用表格式用例；夹具是 12 月 3 日的样本（假钱包）。

const fromTrade = (
  t: Trade,
  outcome: Partial<ReplayFill> = {},
): ReplayFill => ({
  wallet: t.proxyWallet,
  asset: t.asset,
  conditionId: t.conditionId,
  side: t.side,
  ts: t.timestamp,
  size: t.size,
  price: t.price,
  usd: t.size * t.price,
  resolved: false,
  resolutionPrice: null,
  won: null,
  ...outcome,
});
const SAMPLE = DEC03_ALERTABLE.map((t) => fromTrade(t));

// 用例表里的成交：同一个钱包、同一个代币，ts 是秒，金额直接给（价格 0.5）。
const W = fakeWallet(1);
const f = (
  ts: number,
  usd: number,
  over: Partial<ReplayFill> = {},
): ReplayFill => ({
  wallet: W,
  asset: "tokA",
  conditionId: "0xc1",
  side: "BUY",
  ts,
  size: usd / 0.5,
  price: 0.5,
  usd,
  resolved: false,
  resolutionPrice: null,
  won: null,
  ...over,
});
const notices = (fills: ReplayFill[], gapSec = 120) =>
  replayNotices(sessionize(fills, { gapSec, maxSpanSec: 600 }), {
    ...DEFAULT_REPLAY_RULES,
    gapSec,
  }).notices.map((n) => [n.kind, n.ts, Math.round(n.usd)]);

describe("回放 12 月 3 日的样本（验收 2、3）", () => {
  it("35 笔可提醒成交：30 秒间隔 28 张，60、120、300 秒都是 25 张", () => {
    const r = replayLedger(SAMPLE);
    expect(r.gaps.map((g) => [g.gapSec, g.orders])).toEqual([
      [30, 28],
      [60, 25],
      [120, 25],
      [300, 25],
    ]);
  });

  it("合单规则：23 条首发、5 条加码，通知覆盖率 95.8%（四档间隔都一样）", () => {
    for (const g of replayLedger(SAMPLE).gaps) {
      expect(g.orderRules.opens).toBe(23);
      expect(g.orderRules.adds).toBe(5);
      expect(g.orderRules.coverage).toBeCloseTo(0.958, 3);
    }
  });

  it("现有规则：23 条推送，覆盖率 61.3%", () => {
    const legacy = replayLegacy(SAMPLE);
    expect(legacy.pushes).toBe(23);
    expect(legacy.coverage).toBeCloseTo(0.613, 3);
  });

  it("五条加码各在哪条链上、写到多少", () => {
    const sessions = sessionize(SAMPLE, { gapSec: 120, maxSpanSec: 600 });
    const adds = replayNotices(sessions, {
      ...DEFAULT_REPLAY_RULES,
      gapSec: 120,
    })
      .notices.filter((n) => n.kind === "add")
      .map((n) => [n.key.split(":")[0], n.ts, Math.round(n.usd)]);
    expect(adds).toEqual([
      // W04 在 Spread: Celtics (-8.5) 上：首条 $13,843，20 秒后累计跨过 2.5 万档。
      [fakeWallet(4), 1796262087, 27_578],
      // W03 在 Kings vs. Suns 上：首条 $58,500，1,551 秒后同一秒两笔把累计推过 10 万档。
      [fakeWallet(3), 1796262568, 202_140],
      // W04 在 O/U 213.5 上：第一次加码立刻发（3 秒后），第二次跨 5 万档时已隔 80 秒。
      [fakeWallet(4), 1796263804, 29_191],
      [fakeWallet(4), 1796263884, 56_677],
      // W05 在 Knicks vs. Bucks 上：首条是同一秒的两笔 $147,933，42 秒后跨过 25 万档。
      [fakeWallet(5), 1796264254, 259_307],
    ]);
  });

  it("120 秒间隔下：4 张多笔合单装着 14 笔、$514,761；笔数和时长的分布", () => {
    const g = replayGap(SAMPLE, 120);
    expect([g.multiOrders, g.multiFills, Math.round(g.multiUsd)]).toEqual([
      4, 14, 514_761,
    ]);
    expect(g.fillCounts.map((b) => [b.lo, b.hi, b.orders])).toEqual([
      [1, 1, 21],
      [2, 2, 1],
      [3, 5, 3],
      [6, 10, 0],
      [11, null, 0],
    ]);
    expect(g.durations.map((b) => [b.lo, b.hi, b.orders])).toEqual([
      [0, 0, 1],
      [1, 30, 0],
      [31, 60, 1],
      [61, 120, 2],
      [121, 300, 0],
      [301, null, 0],
    ]);
  });

  it("整段样本里 95¢ 以上的 13 笔不在账本里，回放只看账本", () => {
    expect(DEC03_FEED.length - DEC03_ALERTABLE.length).toBe(13);
    expect(replayLedger(SAMPLE).gaps[2].orders).toBe(25);
  });
});

describe("合单规则的通知（replayNotices）", () => {
  it.each<[string, ReplayFill[], (string | number)[][]]>([
    ["单笔：只有首条", [f(0, 30_000)], [["open", 0, 30_000]]],
    [
      "同一秒的成交并进首条",
      [f(0, 20_000), f(0, 15_000)],
      [["open", 0, 35_000]],
    ],
    [
      "第一次加码立刻发，哪怕离首条不到 60 秒",
      [f(0, 20_000), f(10, 10_000)],
      [
        ["open", 0, 20_000],
        ["add", 10, 30_000],
      ],
    ],
    [
      "累计不够：多 25% 但没跨档、也没翻倍，不通知",
      [f(0, 11_444), f(30, 11_267)],
      [["open", 0, 11_444]],
    ],
    [
      "第二次加码离上一次不到 60 秒：压到第 60 秒补发，写当时的累计",
      [f(0, 20_000), f(10, 10_000), f(20, 30_000), f(50, 5_000), f(100, 1_000)],
      [
        ["open", 0, 20_000],
        ["add", 10, 30_000],
        ["add", 70, 65_000],
      ],
    ],
    [
      "到点的那一秒正好有成交：先吃进这一笔再补发",
      [f(0, 20_000), f(10, 10_000), f(20, 30_000), f(70, 5_000)],
      [
        ["open", 0, 20_000],
        ["add", 10, 30_000],
        ["add", 70, 65_000],
      ],
    ],
    [
      "合单收单时补发：间隔 30 秒，末笔（第 15 秒）之后 45 秒收单，比上次通知后 60 秒的到点（第 70 秒）早",
      [f(0, 20_000), f(10, 10_000), f(15, 30_000), f(200, 1_000)],
      [
        ["open", 0, 20_000],
        ["add", 10, 30_000],
        ["add", 60, 60_000],
      ],
    ],
    [
      "满 24 小时链结束，之后的成交开新链、发新的首条",
      [f(0, 20_000), f(86_399, 10_000), f(86_400, 10_000)],
      [
        ["open", 0, 20_000],
        ["add", 86_399, 30_000],
        ["open", 86_400, 10_000],
      ],
    ],
    [
      "被压住的加码到点时链已经结束：不再补发",
      [f(0, 20_000), f(86_350, 10_000), f(86_360, 30_000)],
      [
        ["open", 0, 20_000],
        ["add", 86_350, 30_000],
      ],
    ],
    [
      "不同代币、不同方向各是各的链",
      [
        f(0, 20_000),
        f(5, 20_000, { asset: "tokB" }),
        f(9, 20_000, { side: "SELL" }),
      ],
      [
        ["open", 0, 20_000],
        ["open", 5, 20_000],
        ["open", 9, 20_000],
      ],
    ],
  ])("%s", (label, fills, want) => {
    const gap = label.startsWith("合单收单时补发") ? 30 : 120;
    expect(notices(fills, gap)).toEqual(want);
  });

  it("覆盖的金额是每条链最后一次通知写到的累计", () => {
    const fills = [
      f(0, 11_444),
      f(30, 11_267),
      f(40, 20_000, { asset: "tokB" }),
    ];
    const { coveredUsd } = replayNotices(
      sessionize(fills, { gapSec: 120, maxSpanSec: 600 }),
      { ...DEFAULT_REPLAY_RULES, gapSec: 120 },
    );
    expect(coveredUsd).toBe(11_444 + 20_000);
  });
});

describe("现有规则（replayLegacy）", () => {
  it.each<[string, ReplayFill[], number, number]>([
    ["单笔推送", [f(0, 10_000)], 1, 10_000],
    [
      "冷却刚好 30 分钟：还在冷却里，只入库",
      [f(0, 10_000), f(1_800, 20_000)],
      1,
      10_000,
    ],
    ["过了 30 分钟一秒：再推一条", [f(0, 10_000), f(1_801, 20_000)], 2, 30_000],
    [
      "只入库的行也会延长冷却（和引擎的冷却查询一样，看账本里有没有行）",
      [f(0, 10_000), f(1_000, 10_000), f(2_500, 10_000)],
      1,
      10_000,
    ],
    [
      "冷却按钱包和市场：同一市场的另一个结果也在冷却里",
      [f(0, 10_000), f(60, 10_000, { asset: "tokB" })],
      1,
      10_000,
    ],
    [
      "另一个市场不受影响",
      [f(0, 10_000), f(60, 10_000, { conditionId: "0xc2" })],
      2,
      20_000,
    ],
    [
      "同一秒的第二笔只入库（每条推送只写自己这一笔）",
      [f(0, 10_000), f(0, 30_000)],
      1,
      10_000,
    ],
    ["乱序输入先按时间排", [f(1_801, 20_000), f(0, 10_000)], 2, 30_000],
  ])("%s", (_label, fills, pushes, covered) => {
    const r = replayLegacy(fills);
    expect([r.pushes, r.coveredUsd]).toEqual([pushes, covered]);
  });

  it("账本为空：覆盖率是 null，不是 0", () => {
    expect(replayLegacy([])).toEqual({
      pushes: 0,
      coveredUsd: 0,
      coverage: null,
    });
  });
});

describe("命中率：逐笔口径和合单口径", () => {
  const won = (ts: number, usd: number, over: Partial<ReplayFill> = {}) =>
    f(ts, usd, { resolved: true, resolutionPrice: 1, won: true, ...over });
  const lost = (ts: number, usd: number, over: Partial<ReplayFill> = {}) =>
    f(ts, usd, { resolved: true, resolutionPrice: 0, won: false, ...over });

  it("逐笔：每一行一个样本；平局和还在等的不进分母", () => {
    const r = perFillHitRate([
      won(0, 10_000),
      won(10, 10_000),
      lost(20, 10_000, { conditionId: "0xc2" }),
      f(30, 10_000, { resolved: true, resolutionPrice: 0.5, won: null }),
      f(40, 10_000),
    ]);
    expect(r).toMatchObject({
      n: 3,
      hits: 2,
      markets: 2,
      pushes: 1,
      pending: 1,
    });
    expect(r.rate).toBeCloseTo(2 / 3, 10);
    expect(r.lo).not.toBeNull();
    expect(r.hi).not.toBeNull();
  });

  it("没有分出输赢的样本：命中率和区间都是 null", () => {
    expect(perFillHitRate([f(0, 10_000)])).toEqual({
      n: 0,
      hits: 0,
      rate: null,
      lo: null,
      hi: null,
      markets: 0,
      pushes: 0,
      pending: 1,
    });
  });

  it("合单：一张算一个样本；同一张里的两笔只算一次", () => {
    const fills = [
      won(0, 10_000),
      won(10, 10_000),
      lost(500, 10_000, { asset: "tokB" }),
    ];
    const sessions = sessionize(fills, { gapSec: 120, maxSpanSec: 600 });
    expect(perOrderHitRate(sessions)).toMatchObject({
      n: 2,
      hits: 1,
      markets: 1,
    });
    expect(perFillHitRate(fills)).toMatchObject({ n: 3, hits: 2, markets: 1 });
  });

  it("合单按成交均价判输赢：两笔逐笔一输一赢，合起来是赢", () => {
    // 结算价 0.55（非整数结算）：0.40 买的赢，0.60 买的输；均价 0.50，按合单算是赢。
    const a = f(0, 40, {
      size: 100,
      price: 0.4,
      resolved: true,
      resolutionPrice: 0.55,
      won: true,
    });
    const b = f(5, 60, {
      size: 100,
      price: 0.6,
      resolved: true,
      resolutionPrice: 0.55,
      won: false,
    });
    const sessions = sessionize([a, b], { gapSec: 120, maxSpanSec: 600 });
    expect(perOrderHitRate(sessions)).toMatchObject({ n: 1, hits: 1 });
    expect(perFillHitRate([a, b])).toMatchObject({ n: 2, hits: 1 });
  });

  it("合单里只要有一笔回填了结算价就能判；一笔都没有的算还在等", () => {
    const sessions = sessionize(
      [won(0, 10_000), f(10, 10_000), f(900, 10_000)],
      { gapSec: 120, maxSpanSec: 600 },
    );
    expect(perOrderHitRate(sessions)).toMatchObject({
      n: 1,
      hits: 1,
      pending: 1,
    });
  });

  it("卖出的合单：结算价低于均价算赢", () => {
    const sessions = sessionize(
      [
        f(0, 10_000, {
          side: "SELL",
          resolved: true,
          resolutionPrice: 0,
          won: true,
        }),
      ],
      { gapSec: 120, maxSpanSec: 600 },
    );
    expect(perOrderHitRate(sessions)).toMatchObject({ n: 1, hits: 1 });
  });
});

describe("报告", () => {
  it("空账本：没有合单，覆盖率和命中率都是 null，不是 0", () => {
    const r = buildOrderReplayReport({
      fills: [],
      skipped: 0,
      nowSec: 1_000_000,
    });
    expect(r.ledger).toEqual({
      fills: 0,
      skipped: 0,
      usd: 0,
      wallets: 0,
      markets: 0,
      firstTs: null,
      lastTs: null,
    });
    expect(r.legacy.coverage).toBeNull();
    expect(r.perFill.rate).toBeNull();
    for (const g of r.gaps) {
      expect(g.orders).toBe(0);
      expect(g.orderRules.coverage).toBeNull();
      expect(g.perOrder.rate).toBeNull();
    }
    expect(r.window).toEqual({
      fromSec: 1_000_000 - 30 * 86_400,
      toSec: 1_000_000,
      days: 30,
    });
    expect(r.elapsedMs).toBeNull();
    expect(r.declarations.length).toBeGreaterThanOrEqual(7);
    expect(r.declarations.join("")).toContain("账本里只有过门槛的成交");
    // 现有规则是逐笔推送原来的写法：同轮合计和冷却期内的「加码」不在里面，口径要写明。
    expect(r.declarations.join("")).toContain(
      "同轮合计和冷却期内的「加码」不算在里面",
    );
  });

  it("账本概况：笔数、金额、钱包数、市场数、起止时间", () => {
    const r = buildOrderReplayReport({
      fills: SAMPLE,
      skipped: 2,
      nowSec: 1_796_266_000,
    });
    expect(r.ledger).toMatchObject({
      fills: 35,
      skipped: 2,
      wallets: 14,
      markets: 17,
      firstTs: 1796260759,
      lastTs: 1796265493,
    });
    expect(Math.round(r.ledger.usd)).toBe(929_592);
  });
});

// 账本行按告警引擎的写法写：载荷是成交本身加上当时的提醒条件，created_at 是成交时间。
function writeLedger(db: ReturnType<typeof openDb>, trades: readonly Trade[]) {
  for (const t of trades) {
    recordAlert(
      db,
      "large",
      dedupKey(t),
      JSON.stringify({ ...t, params: DEFAULT_CONDITIONS }),
      t.timestamp,
    );
  }
}

describe("读账本（readReplayLedger、loadOrderReplayReport）", () => {
  const NOW = 1_796_266_000;

  it("读账本的查询走 created_at 的索引，只碰窗口里的行", () => {
    const db = openDb(":memory:");
    const plan = (
      db.prepare(`EXPLAIN QUERY PLAN ${REPLAY_LEDGER_SQL}`).all(0, 1) as {
        detail: string;
      }[]
    )
      .map((r) => r.detail)
      .join(" | ");
    expect(plan).toContain("idx_alerts_created_at");
    expect(plan).not.toContain("idx_alerts_type_dedup");
    db.close();
  });

  it("按引擎的写法入库的样本，回放出同样的读数", () => {
    const db = openDb(":memory:");
    writeLedger(db, DEC03_ALERTABLE);
    const r = loadOrderReplayReport(db, NOW);
    expect(r.ledger.fills).toBe(35);
    expect(r.ledger.skipped).toBe(0);
    expect(r.legacy.pushes).toBe(23);
    expect(r.legacy.coverage).toBeCloseTo(0.613, 3);
    const g120 = r.gaps.find((g) => g.gapSec === 120);
    expect(g120).toMatchObject({
      orders: 25,
      orderRules: { opens: 23, adds: 5 },
    });
    expect(g120?.orderRules.coverage).toBeCloseTo(0.958, 3);
    expect(r.elapsedMs).toEqual(expect.any(Number));
    db.close();
  });

  it("只读近 30 天的大额和聪明钱行；坏载荷和缺字段的行计入 skipped；结算结果跟着行走", () => {
    const db = openDb(":memory:");
    const t = (n: number, ts: number): Trade => ({
      ...DEC03_ALERTABLE[0],
      transactionHash: `0x${String(n).padStart(64, "0")}`,
      timestamp: ts,
    });
    const ins = db.prepare(
      "INSERT INTO alerts (type, dedup_key, payload, created_at) VALUES (?, ?, ?, ?)",
    );
    const id = (type: string, trade: Trade) =>
      Number(
        ins.run(type, dedupKey(trade), JSON.stringify(trade), trade.timestamp)
          .lastInsertRowid,
      );
    const inWindow = NOW - 86_400;
    const a = id("large", t(1, inWindow));
    id("smart", t(2, inWindow + 10));
    id("consensus", t(3, inWindow + 20)); // 不是大额行
    id("large", t(4, NOW - REPLAY_WINDOW_DAYS * 86_400 - 1)); // 窗口外
    ins.run("large", "bad", "{not json", inWindow);
    ins.run(
      "large",
      "nosize",
      JSON.stringify({ ...t(5, inWindow), size: null }),
      inWindow,
    );
    db.prepare(
      "INSERT INTO alert_outcomes (alert_id, resolved, resolution_price, won, checked_at) VALUES (?, 1, 1, 1, ?)",
    ).run(a, NOW);
    const { fills, skipped } = readReplayLedger(db, NOW);
    expect(fills).toHaveLength(2);
    expect(skipped).toBe(2);
    expect(fills.map((x) => [x.resolved, x.resolutionPrice, x.won])).toEqual([
      [true, 1, true],
      [false, null, null],
    ]);
    expect(fills[0]).toMatchObject({
      wallet: DEC03_ALERTABLE[0].proxyWallet,
      asset: DEC03_ALERTABLE[0].asset,
      side: "BUY",
      ts: inWindow,
    });
    db.close();
  });

  it("30 天的账本（6 万行）在 2 秒内算完，不调上游", () => {
    const db = openDb(":memory:");
    const rows = 60_000;
    const ins = db.prepare(
      "INSERT INTO alerts (type, dedup_key, payload, created_at) VALUES (?, ?, ?, ?)",
    );
    db.transaction(() => {
      for (let i = 0; i < rows; i++) {
        const ts = NOW - 1 - ((i * 43) % (REPLAY_WINDOW_DAYS * 86_400 - 2));
        const trade: Trade = {
          ...DEC03_ALERTABLE[i % DEC03_ALERTABLE.length],
          proxyWallet: fakeWallet(i % 3_000),
          asset: String(100_000 + (i % 4_000)),
          conditionId: `0x${(i % 2_000).toString(16).padStart(64, "a")}`,
          timestamp: ts,
          transactionHash: `0x${i.toString(16).padStart(64, "0")}`,
        };
        ins.run(
          i % 10 === 0 ? "smart" : "large",
          dedupKey(trade),
          JSON.stringify({ ...trade, params: DEFAULT_CONDITIONS }),
          ts,
        );
      }
    })();
    const upstream = vi.fn(() => {
      throw new Error("回放不该调上游");
    });
    vi.stubGlobal("fetch", upstream);
    try {
      const t0 = performance.now();
      const r = loadOrderReplayReport(db, NOW);
      const ms = performance.now() - t0;
      expect(r.ledger.fills).toBe(rows);
      expect(ms).toBeLessThan(2_000);
      expect(upstream).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
      db.close();
    }
  });
});

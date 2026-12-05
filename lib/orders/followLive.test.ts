import { describe, expect, it } from "vitest";
import { openDb, type DB } from "../db";
import { recordAlert } from "../seen";
import { dedupKey } from "../trades";
import type { Trade } from "../types";
import { fakeTxHash, fakeWallet } from "./fixtures/dec03";
import {
  buildFollowLiveReport,
  classifyPost,
  FOLLOW_LIVE_SQL,
  FOLLOW_LIVE_WINDOW_SQL,
  followLiveSummary,
  loadFollowLiveReport,
  readFollowLiveRows,
  type FollowLiveRow,
} from "./followLive";
import {
  completeQuote,
  queueQuote,
  quoteFigures,
  recordQuote,
  retentionOf,
  type BookReading,
} from "./quotes";
import {
  closeOrder,
  maybePruneOrderFills,
  persistOrder,
  type EngineFill,
} from "./store";

// 看到消息时跟单（拆单聚合 S26，P24）。验收：
//   1. 四组读数的算法各有用例（按卖一价、按鲸鱼均价和跟单成本、按保留率分组、读数覆盖率）；
//   2. 读数覆盖率单独给，读不到卖一价的不计入命中率的分母；
//   3. 判出胜负的不到 30 个的分组写「样本不足」（这里是 rate、mean 为 null；面板的字在
//      app/record/followLiveView.test.ts）；
//   4、5 是面板和接口的事（app/record/followLiveView.test.ts、app/api/record/follow/route.test.ts）。
// 另外锁读库的规则：一条链一行、只算买入链、只读 post 行；结算价先找根合单锚点成交的告警行，全小单
// 的根合单读 order_outcomes，成交明细清掉以后按时间在告警里找。

const T = 1_802_900_000;
const RULE = { gapSec: 120, maxSpanSec: 600 };

const row = (n: number, over: Partial<FollowLiveRow> = {}): FollowLiveRow => ({
  rootId: n,
  eventId: 1_000 + n,
  at: T + n * 60,
  lastFillTs: T + n * 60 - 30,
  status: "ok",
  bestAsk: 0.5,
  vwap: 0.4,
  retention: retentionOf(0.5, 0.4),
  stale: false,
  wallet: fakeWallet(n),
  conditionId: `0xc${n}`,
  title: `Market ${n}`,
  outcome: "Yes",
  resolution: 1,
  settledBy: "alert",
  ...over,
});

const build = (rows: readonly FollowLiveRow[], minSample?: number) =>
  buildFollowLiveReport({
    rows,
    nowSec: T + 86_400,
    rule: RULE,
    quoteAfterSec: 60,
    staleRetention: 0.5,
    minSample,
  });

/** n 行：前 wins 行结算价 1，其余 0；每行一个市场。 */
const settledRows = (
  n: number,
  wins: number,
  over: Partial<FollowLiveRow> = {},
  from = 1,
): FollowLiveRow[] =>
  Array.from({ length: n }, (_, i) =>
    row(from + i, { resolution: i < wins ? 1 : 0, ...over }),
  );

describe("第 1 组 · 按消息发出时的卖一价买入", () => {
  it("命中按 settleWon（买入、价格取卖一价），回报 = 结算价 ÷ 卖一价 − 1，区间按市场数算", () => {
    const r = build(settledRows(40, 25));
    expect(r.atAsk.hit).toMatchObject({
      n: 40,
      hits: 25,
      markets: 40,
      pushes: 0,
      pending: 0,
    });
    expect(r.atAsk.hit.rate).toBeCloseTo(25 / 40, 10);
    expect(r.atAsk.hit.lo).not.toBeNull();
    expect(r.atAsk.hit.hi).not.toBeNull();
    // 25 × (1 ÷ 0.5 − 1) + 15 × (0 ÷ 0.5 − 1) = 25 − 15，平均 10 ÷ 40。
    expect(r.atAsk.ret.n).toBe(40);
    expect(r.atAsk.ret.mean).toBeCloseTo(0.25, 10);
    expect(r.ledger).toMatchObject({
      sent: 40,
      read: 40,
      settled: 40,
      markets: 40,
      skipped: 0,
    });
  });

  it("没结算的算还在等，不进分母；平局（50¢ 附近）不进分母，但回报照算", () => {
    const rows = [
      ...settledRows(30, 20),
      row(31, { resolution: null, settledBy: null }),
      row(32, { resolution: 0.5 }),
    ];
    const r = build(rows);
    expect(r.atAsk.hit).toMatchObject({ n: 30, hits: 20, pushes: 1 });
    expect(r.atAsk.hit.pending).toBe(1);
    // 31 行已结算（含平局）进平均：20 × 1 + 10 × (−1) + (0.5 ÷ 0.5 − 1)。
    expect(r.atAsk.ret.n).toBe(31);
    expect(r.atAsk.ret.mean).toBeCloseTo(10 / 31, 10);
    expect(r.ledger.settled).toBe(31);
  });
});

describe("第 2 组 · 同一批按鲸鱼均价买入，跟单成本 = 第 1 组减它", () => {
  it("0/1 结算：命中一样，成本落在回报上", () => {
    const r = build(settledRows(40, 25));
    expect(r.atWhale.hit.rate).toBeCloseTo(25 / 40, 10);
    // 25 × (1 ÷ 0.4 − 1) + 15 × (−1) = 37.5 − 15，平均 22.5 ÷ 40。
    expect(r.atWhale.ret.mean).toBeCloseTo(0.5625, 10);
    expect(r.cost.hit).toBeCloseTo(0, 10);
    expect(r.cost.ret).toBeCloseTo(0.25 - 0.5625, 10);
  });

  it("分数结算在两个价之间：按鲸鱼价中、按卖一价不中，命中率差出来", () => {
    const rows = [
      ...settledRows(30, 30),
      ...Array.from({ length: 10 }, (_, i) =>
        row(31 + i, { resolution: 0.45 }),
      ),
    ];
    const r = build(rows);
    expect(r.atAsk.hit).toMatchObject({ n: 40, hits: 30 });
    expect(r.atWhale.hit).toMatchObject({ n: 40, hits: 40 });
    expect(r.cost.hit).toBeCloseTo(0.75 - 1, 10);
  });

  it("任一边样本不足：成本是 null", () => {
    const r = build(settledRows(29, 20));
    expect(r.atAsk.hit.rate).toBeNull();
    expect(r.cost).toEqual({ hit: null, ret: null });
  });

  it("链的均价不在 (0, 1) 里的比不了：读到了卖一价也不进四组读数，记 skipped", () => {
    const rows = [
      ...settledRows(30, 15),
      row(31, { vwap: null }),
      row(32, { vwap: 0 }),
      row(33, { vwap: 1 }),
    ];
    const r = build(rows);
    expect(r.ledger).toMatchObject({ sent: 33, read: 33, skipped: 3 });
    expect(r.atAsk.hit.n).toBe(30);
    expect(r.coverage).toEqual({ read: 33, total: 33, rate: 1 });
    const skipped = r.rows.filter((x) => !x.counted).map((x) => x.rootId);
    expect(skipped).toEqual([31, 32, 33]);
  });
});

describe("第 3 组 · 按首发时记下的回报保留率分四组", () => {
  it("边界：下限含、上限不含；比均价便宜的（保留率超过 1）在不低于 90% 那组；没有保留率的不进分组", () => {
    const rs = [0.95, 0.9, 1.2, 0.89, 0.7, 0.69, 0.5, 0.4999, 0.1];
    const rows = [
      ...rs.map((v, i) => row(i + 1, { retention: v })),
      row(20, { retention: null }),
    ];
    const r = build(rows);
    expect(r.retention.map((g) => [g.key, g.rows])).toEqual([
      ["ge90", 3],
      ["70to90", 2],
      ["50to70", 2],
      ["lt50", 2],
    ]);
    expect(r.noRetention).toBe(1);
    expect(r.retention[0].share).toBeCloseTo(3 / 9, 10);
    expect(r.rows.find((x) => x.rootId === 20)?.group).toBeNull();
    expect(r.rows.find((x) => x.rootId === 2)?.group).toBe("ge90");
    expect(r.rows.find((x) => x.rootId === 8)?.group).toBe("lt50");
  });

  it("每组按卖一价买入各给命中率和回报；判出胜负的不到 30 个的组不给", () => {
    const rows = [
      // 不低于 90%：30 个，18 中。
      ...settledRows(30, 18, { retention: 0.95 }),
      // 低于 50%：10 个，全不中。
      ...settledRows(10, 0, { retention: 0.3, stale: true }, 100),
    ];
    const r = build(rows);
    const ge90 = r.retention.find((g) => g.key === "ge90")!;
    const lt50 = r.retention.find((g) => g.key === "lt50")!;
    expect(ge90.atAsk.hit).toMatchObject({ n: 30, hits: 18 });
    expect(ge90.atAsk.hit.rate).toBeCloseTo(0.6, 10);
    expect(ge90.atAsk.ret.mean).toBeCloseTo((18 - 12) / 30, 10);
    expect(lt50.rows).toBe(10);
    expect(lt50.atAsk.hit).toMatchObject({ n: 10, hits: 0, rate: null });
    expect(lt50.atAsk.ret.mean).toBeNull();
    expect(r.ledger.stale).toBe(10);
  });
});

describe("第 4 组 · 读数覆盖率", () => {
  it("读到卖一价的首发 ÷ 全部首发；还在排队读的两边都不进；读不到的不进命中率的分母", () => {
    const rows = [
      ...settledRows(5, 3),
      row(6, { bestAsk: null }), // 卖盘空着
      row(7, { bestAsk: null }),
      row(8, { status: "timeout", bestAsk: null }),
      row(9, { status: "error", bestAsk: null }),
      row(10, { status: "expired", bestAsk: null }),
      row(11, { status: "weird", bestAsk: 0.5 }), // 不认识的状态算出错
      row(12, { bestAsk: 1.5 }), // 卖一不在 (0, 1] 里也算出错
      row(13, { status: "pending", bestAsk: null }),
      row(14, { status: "pending", bestAsk: null }),
    ];
    const r = build(rows);
    expect(r.ledger.sent).toBe(14);
    expect(r.ledger.pending).toBe(2);
    expect(r.ledger.read).toBe(5);
    expect(r.ledger.missed).toEqual({
      timeout: 1,
      error: 3,
      expired: 1,
      emptyAsk: 2,
    });
    expect(r.coverage.read).toBe(5);
    expect(r.coverage.total).toBe(12);
    expect(r.coverage.rate).toBeCloseTo(5 / 12, 10);
    // 读不到的 7 行都结算了，也不进命中率：分母只有读到的 5 行。
    expect(r.atAsk.hit.n + r.atAsk.hit.pushes + r.atAsk.hit.pending).toBe(5);
    expect(r.atWhale.hit.n).toBe(5);
    expect(r.rows.find((x) => x.rootId === 8)).toMatchObject({
      read: false,
      miss: "timeout",
      counted: false,
      atAsk: null,
    });
    expect(r.rows.find((x) => x.rootId === 13)).toMatchObject({
      read: false,
      miss: null,
    });
  });

  it("classifyPost：ok 带卖一价是读到了，ok 不带是卖盘空着，pending 是还在读", () => {
    expect(classifyPost({ status: "ok", bestAsk: 0.3 })).toEqual({
      read: true,
      pending: false,
      miss: null,
    });
    expect(classifyPost({ status: "ok", bestAsk: 1 }).read).toBe(true);
    expect(classifyPost({ status: "ok", bestAsk: 0 }).miss).toBe("error");
    expect(classifyPost({ status: "ok", bestAsk: null }).miss).toBe("emptyAsk");
    expect(classifyPost({ status: "pending", bestAsk: null })).toEqual({
      read: false,
      pending: true,
      miss: null,
    });
    expect(classifyPost({ status: "expired", bestAsk: null }).miss).toBe(
      "expired",
    );
  });
});

describe("样本不足", () => {
  it("判出胜负的 29 个不给命中率和回报，30 个给", () => {
    const thin = build(settledRows(29, 20));
    expect(thin.atAsk.hit).toMatchObject({
      n: 29,
      hits: 20,
      rate: null,
      lo: null,
      hi: null,
    });
    expect(thin.atAsk.ret).toEqual({ n: 29, mean: null });
    expect(thin.atWhale.hit.rate).toBeNull();
    const ok = build(settledRows(30, 20));
    expect(ok.atAsk.hit.rate).toBeCloseTo(20 / 30, 10);
    expect(ok.atAsk.ret.mean).not.toBeNull();
    expect(ok.rules.minSample).toBe(30);
  });
});

describe("窗口、空库和汇总", () => {
  it("一行都没有：0 条首发，覆盖率没有读数，窗口两头是 null，口径说明写推送打开之后才有", () => {
    const r = build([]);
    expect(r.ledger).toMatchObject({ sent: 0, read: 0, pending: 0 });
    expect(r.coverage).toEqual({ read: 0, total: 0, rate: null });
    expect(r.window).toEqual({ firstAt: null, lastAt: null });
    expect(r.atAsk.hit.n).toBe(0);
    expect(r.retention.every((g) => g.rows === 0 && g.share === null)).toBe(
      true,
    );
    expect(r.declarations.join("\n")).toContain("合单推送打开之后才有读数");
  });

  it("窗口是第一行和最后一行首发读数的时刻（还在排队读的也算）", () => {
    const r = build([
      row(3),
      row(1),
      row(9, { status: "pending", bestAsk: null }),
    ]);
    expect(r.window).toEqual({ firstAt: T + 60, lastAt: T + 9 * 60 });
  });

  it("汇总去掉逐条明细和口径说明，其余和完整报告一样", () => {
    const r = build(settledRows(30, 20));
    const s = followLiveSummary(r);
    expect(Object.keys(s).sort()).toEqual(
      [
        "atAsk",
        "atWhale",
        "coverage",
        "cost",
        "ledger",
        "noRetention",
        "nowSec",
        "retention",
        "rules",
        "window",
      ].sort(),
    );
    expect(JSON.stringify(s)).not.toContain(fakeWallet(1));
    expect(s.atAsk).toEqual(r.atAsk);
    expect(s.rules).toEqual({
      gapSec: 120,
      maxSpanSec: 600,
      minSample: 30,
      quoteAfterSec: 60,
      staleRetention: 0.5,
    });
  });
});

// ---------------------------------------------------------------------------
// 读库：真表、真写法（persistOrder、recordAlert、recordQuote、queueQuote、closeOrder）。

const trade = (o: {
  n: number;
  m: number;
  ts: number;
  usd: number;
  price: number;
  wallet: number;
  side?: "BUY" | "SELL";
}): Trade => ({
  proxyWallet: fakeWallet(o.wallet),
  side: o.side ?? "BUY",
  asset: `7${o.m}`,
  conditionId: `0xC7${o.m}`,
  size: o.usd / o.price,
  price: o.price,
  timestamp: o.ts,
  title: `Market ${o.m}`,
  slug: `m-${o.m}`,
  eventSlug: `e-${o.m}`,
  outcome: "Yes",
  outcomeIndex: 0,
  transactionHash: fakeTxHash(7_000 + o.n),
});

const engineFill = (t: Trade, anchored: boolean): EngineFill => ({
  key: dedupKey(t),
  wallet: t.proxyWallet.toLowerCase(),
  asset: t.asset,
  side: t.side,
  conditionId: t.conditionId,
  outcome: t.outcome,
  outcomeIndex: t.outcomeIndex,
  title: t.title,
  slug: t.slug,
  eventSlug: t.eventSlug,
  ts: t.timestamp,
  size: t.size,
  price: t.price,
  usd: t.size * t.price,
  tx: t.transactionHash,
  caughtAt: t.timestamp + 5,
  anchored,
});

const BASE = {
  gapSec: 120,
  maxSpanSec: 600,
  trackHours: 24,
  smart: false,
  mode: "live" as const,
  paramsHash: "h",
  ruleVersion: 1,
};

/** 一张正式模式的根合单：过门槛的成交逐笔规则也写一行告警（锚点）。返回根编号和开链事件。 */
function rootOrder(
  db: DB,
  trades: readonly Trade[],
  anchoredUsd = 10_000,
): { rootId: number; eventId: number } {
  const fills = trades.map((t) => {
    const anchored = t.size * t.price >= anchoredUsd;
    if (anchored) {
      recordAlert(db, "large", dedupKey(t), JSON.stringify(t), t.timestamp);
    }
    return engineFill(t, anchored);
  });
  const r = persistOrder(db, {
    ...BASE,
    fills,
    nowSec: trades[trades.length - 1].timestamp + 5,
    smallOnly: fills.every((f) => !f.anchored),
  })!;
  const ev = db
    .prepare(
      "SELECT id FROM order_events WHERE root_id = ? AND kind IN ('open', 'flip')",
    )
    .get(r.order.id) as { id: number };
  return { rootId: r.order.id, eventId: ev.id };
}

/** 这个代币的告警按 rp 结算。 */
function settleAlerts(db: DB, asset: string, rp: number): void {
  const rows = db.prepare("SELECT id, payload FROM alerts").all() as {
    id: number;
    payload: string;
  }[];
  for (const r of rows) {
    if ((JSON.parse(r.payload) as Trade).asset !== asset) continue;
    db.prepare(
      `INSERT OR REPLACE INTO alert_outcomes (alert_id, resolved, resolution_price, won, checked_at)
       VALUES (?, 1, ?, NULL, 0)`,
    ).run(r.id, rp);
  }
}

const book = (asset: string, at: number, ask: number | null): BookReading => ({
  asset,
  at,
  status: "ok",
  asks: ask == null ? [] : [{ price: ask, size: 10_000 }],
  bids: [{ price: 0.01, size: 100 }],
});

/** 首发：发之前读了盘口，记一行 post 读数（投递就是这样写的）。 */
function postRead(
  db: DB,
  ids: { rootId: number; eventId: number },
  o: {
    asset: string;
    at: number;
    lastFillTs: number;
    vwap: number;
    ask: number | null;
  },
  side: "BUY" | "SELL" = "BUY",
): void {
  const reading = book(o.asset, o.at, o.ask);
  recordQuote(
    db,
    {
      rootId: ids.rootId,
      orderId: ids.rootId,
      eventId: ids.eventId,
      kind: "post",
      lastFillTs: o.lastFillTs,
      vwap: o.vwap,
    },
    reading,
    quoteFigures({
      reading,
      side,
      vwap: o.vwap,
      fees: null,
      staleRetention: 0.5,
    }),
  );
}

describe("readFollowLiveRows", () => {
  it("锚点成交的告警行结算了：读它的结算价；卖一价、均价、保留率按投递写下的读", () => {
    const db = openDb(":memory:");
    const t1 = trade({ n: 1, m: 1, ts: T, usd: 12_000, price: 0.5, wallet: 1 });
    const t2 = trade({
      n: 2,
      m: 1,
      ts: T + 30,
      usd: 4_000,
      price: 0.6,
      wallet: 1,
    });
    const ids = rootOrder(db, [t1, t2]);
    settleAlerts(db, t1.asset, 1);
    postRead(db, ids, {
      asset: t1.asset,
      at: T + 100,
      lastFillTs: T + 30,
      vwap: 0.52,
      ask: 0.62,
    });
    // 同一条链的定稿读数（final）不是首发，不读。
    recordQuote(
      db,
      {
        rootId: ids.rootId,
        orderId: ids.rootId,
        eventId: ids.eventId,
        kind: "final",
        lastFillTs: T + 30,
        vwap: 0.52,
      },
      book(t1.asset, T + 700, 0.7),
      quoteFigures({
        reading: book(t1.asset, T + 700, 0.7),
        side: "BUY",
        vwap: 0.52,
        fees: null,
        staleRetention: 0.5,
      }),
    );
    const rows = readFollowLiveRows(db);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      rootId: ids.rootId,
      eventId: ids.eventId,
      at: T + 100,
      lastFillTs: T + 30,
      status: "ok",
      bestAsk: 0.62,
      vwap: 0.52,
      stale: false,
      wallet: fakeWallet(1),
      conditionId: "0xC71",
      resolution: 1,
      settledBy: "alert",
    });
    expect(rows[0].retention).toBeCloseTo(retentionOf(0.62, 0.52)!, 10);
  });

  it("锚点的告警还没结算：未结算；卖出链不算", () => {
    const db = openDb(":memory:");
    const buy = rootOrder(db, [
      trade({ n: 1, m: 2, ts: T, usd: 15_000, price: 0.4, wallet: 2 }),
    ]);
    postRead(db, buy, {
      asset: "72",
      at: T + 10,
      lastFillTs: T,
      vwap: 0.4,
      ask: 0.41,
    });
    const sell = rootOrder(db, [
      trade({
        n: 2,
        m: 3,
        ts: T,
        usd: 15_000,
        price: 0.4,
        wallet: 3,
        side: "SELL",
      }),
    ]);
    postRead(
      db,
      sell,
      { asset: "73", at: T + 10, lastFillTs: T, vwap: 0.4, ask: 0.41 },
      "SELL",
    );
    settleAlerts(db, "73", 0);
    const rows = readFollowLiveRows(db);
    expect(rows.map((r) => r.rootId)).toEqual([buy.rootId]);
    expect(rows[0]).toMatchObject({ resolution: null, settledBy: null });
  });

  it("全小单的根合单没有告警行：读 order_outcomes；后台补读的首发读回来以后照常算", () => {
    const db = openDb(":memory:");
    const t1 = trade({ n: 1, m: 4, ts: T, usd: 4_000, price: 0.3, wallet: 4 });
    const t2 = trade({
      n: 2,
      m: 4,
      ts: T + 20,
      usd: 7_000,
      price: 0.3,
      wallet: 4,
    });
    const ids = rootOrder(db, [t1, t2]);
    const ref = {
      rootId: ids.rootId,
      orderId: ids.rootId,
      eventId: ids.eventId,
      kind: "post" as const,
      lastFillTs: T + 20,
      vwap: 0.3,
    };
    queueQuote(db, ref, T + 25);
    expect(readFollowLiveRows(db)[0]).toMatchObject({
      status: "pending",
      bestAsk: null,
    });
    const id = (
      db.prepare("SELECT id FROM order_quotes WHERE kind = 'post'").get() as {
        id: number;
      }
    ).id;
    const reading = book("74", T + 40, 0.33);
    completeQuote(
      db,
      id,
      reading,
      quoteFigures({
        reading,
        side: "BUY",
        vwap: 0.3,
        fees: null,
        staleRetention: 0.5,
      }),
    );
    closeOrder(db, ids.rootId, () => "gap", T + 400);
    db.prepare(
      "UPDATE order_outcomes SET resolved = 1, resolution_price = 0, won = 0 WHERE order_id = ?",
    ).run(ids.rootId);
    expect(readFollowLiveRows(db)[0]).toMatchObject({
      status: "ok",
      at: T + 40,
      bestAsk: 0.33,
      resolution: 0,
      settledBy: "smallOnly",
    });
  });

  it("根合单的成交明细清掉以后：按钱包、代币和首末笔时间在告警里找；别的钱包、卖出的告警不算", () => {
    const db = openDb(":memory:");
    // 同一个市场、同一段时间里先有别的钱包的告警（结算价也有），再有这张根合单。
    const other = trade({
      n: 9,
      m: 5,
      ts: T + 5,
      usd: 20_000,
      price: 0.5,
      wallet: 9,
    });
    recordAlert(
      db,
      "large",
      dedupKey(other),
      JSON.stringify(other),
      other.timestamp,
    );
    const sellSame = trade({
      n: 8,
      m: 5,
      ts: T + 10,
      usd: 20_000,
      price: 0.5,
      wallet: 5,
      side: "SELL",
    });
    recordAlert(
      db,
      "large",
      dedupKey(sellSame),
      JSON.stringify(sellSame),
      sellSame.timestamp,
    );
    const t1 = trade({
      n: 1,
      m: 5,
      ts: T + 20,
      usd: 3_000,
      price: 0.5,
      wallet: 5,
    });
    const t2 = trade({
      n: 2,
      m: 5,
      ts: T + 60,
      usd: 25_000,
      price: 0.5,
      wallet: 5,
    });
    const ids = rootOrder(db, [t1, t2]);
    postRead(db, ids, {
      asset: "75",
      at: T + 70,
      lastFillTs: T + 60,
      vwap: 0.5,
      ask: 0.52,
    });
    // 别的钱包的告警结算成 0，这张根合单的锚点结算成 1（同一个代币不会这样，这里只为看清找到的是哪一行）。
    const put = db.prepare(
      "INSERT OR REPLACE INTO alert_outcomes (alert_id, resolved, resolution_price, won, checked_at) VALUES (?, 1, ?, NULL, 0)",
    );
    const idOf = (t: Trade) =>
      (
        db
          .prepare("SELECT id FROM alerts WHERE dedup_key = ?")
          .get(dedupKey(t)) as { id: number }
      ).id;
    put.run(idOf(other), 0);
    put.run(idOf(sellSame), 0);
    put.run(idOf(t2), 1);
    expect(readFollowLiveRows(db)[0]).toMatchObject({
      resolution: 1,
      settledBy: "alert",
    });
    // 91 天以后：成交明细清掉了，锚点还是找得到。
    expect(maybePruneOrderFills(db, T + 91 * 86_400)).toBe(2);
    expect(readFollowLiveRows(db)[0]).toMatchObject({
      resolution: 1,
      settledBy: "alertWindow",
    });
    // 锚点的告警还没结算：找不到别的，未结算。
    db.prepare("DELETE FROM alert_outcomes WHERE alert_id = ?").run(idOf(t2));
    expect(readFollowLiveRows(db)[0]).toMatchObject({
      resolution: null,
      settledBy: null,
    });
  });

  it("同一条链万一有两行首发：留先读的那行", () => {
    const db = openDb(":memory:");
    const ids = rootOrder(db, [
      trade({ n: 1, m: 6, ts: T, usd: 15_000, price: 0.4, wallet: 6 }),
    ]);
    postRead(db, ids, {
      asset: "76",
      at: T + 10,
      lastFillTs: T,
      vwap: 0.4,
      ask: 0.42,
    });
    postRead(
      db,
      { rootId: ids.rootId, eventId: ids.eventId + 1_000 },
      { asset: "76", at: T + 20, lastFillTs: T, vwap: 0.4, ask: 0.5 },
    );
    const rows = readFollowLiveRows(db);
    expect(rows).toHaveLength(1);
    expect(rows[0].bestAsk).toBe(0.42);
  });

  it("查询走索引：首发按 (kind, at)，锚点按 (type, dedup_key)，清掉以后按市场的表达式索引", () => {
    const db = openDb(":memory:");
    const plan = (sql: string, params: unknown[] = []) =>
      (
        db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...params) as {
          detail: string;
        }[]
      )
        .map((r) => r.detail)
        .join("\n");
    const main = plan(FOLLOW_LIVE_SQL);
    expect(main).toContain("idx_order_quotes_kind");
    expect(main).toContain("idx_alerts_type_dedup");
    expect(main).toContain("idx_order_fills_order");
    const win = plan(FOLLOW_LIVE_WINDOW_SQL, ["0xc", T, T + 600]);
    expect(win).toContain("idx_alerts_market");
  });

  it("loadFollowLiveReport：合单间隔、读盘口的时刻和「已跑远」的阈值读合单引擎的配置，量用时", () => {
    const db = openDb(":memory:");
    const r = loadFollowLiveReport(db, T);
    expect(r.ledger.sent).toBe(0);
    expect(r.rules).toEqual({
      gapSec: 120,
      maxSpanSec: 600,
      minSample: 30,
      quoteAfterSec: 60,
      staleRetention: 0.5,
    });
    expect(r.elapsedMs).not.toBeNull();
  });
});

import { describe, expect, it, vi } from "vitest";
import { DEFAULT_CONDITIONS, type AlertConditions } from "../alertConditions";
import { runAlertCycle } from "../alertEngine";
import { openDb, type DB } from "../db";
import type { Trade } from "../types";
import { roundBeats, runAlertRound, type AlertRoundInput } from "./alertRound";
import { DEFAULT_ORDER_ENGINE, type OrderEngineConfig } from "./config";
import { OrderEngine } from "./engine";
import { fakeTxHash, fakeWallet } from "./fixtures/dec03";

// 提醒循环的一轮（拆单聚合 S10）：只抓一次，逐笔规则和合单引擎各跑各的，谁出错都不连累另一边。
// 验收 6（逐笔规则抛错）和验收 7（关掉 enabled）在这里。

const T = 1_800_200_000;
const SAFE_FLOOR = 10_000;

const trade = (n: number, ts: number, usd: number): Trade => ({
  proxyWallet: fakeWallet(70 + (n % 3)),
  side: "BUY",
  asset: `73${n % 3}`,
  conditionId: `0xc73${n % 3}`,
  size: usd / 0.5,
  price: 0.5,
  timestamp: ts,
  title: "Demo market",
  slug: "demo",
  eventSlug: "demo-event",
  outcome: "Yes",
  outcomeIndex: 0,
  transactionHash: fakeTxHash(7300 + n),
});

const FEED = [
  trade(1, T - 30, 25_000),
  trade(2, T - 20, 4_000),
  trade(3, T - 10, 12_000),
];

const ORDER_TABLES = [
  "orders",
  "order_fills",
  "order_chains",
  "order_events",
  "order_params",
];
const rows = (db: DB, table: string) =>
  (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;

function setup(opts: {
  conditions?: AlertConditions;
  config?: OrderEngineConfig;
  feed?: Trade[];
  alertThrows?: boolean;
  fetchThrows?: boolean;
  /** 逐笔规则的推送函数（这一轮 perFillPush 为真时才交给它）。 */
  send?: (html: string) => Promise<void>;
}) {
  const db = openDb(":memory:");
  const engine = new OrderEngine({ db });
  const fetchTrades = vi.fn(async (floorUsd: number) => {
    if (opts.fetchThrows) throw new Error("upstream down");
    return (opts.feed ?? FEED).filter((t) => t.size * t.price >= floorUsd);
  });
  const startAt = vi.fn(() => ({ startTs: T - 60, lookbackSec: 600 }));
  // 和 worker/embeddedEngine.ts 一样接线：逐笔规则拿只抓一次的抓取函数和锚点回调。
  const input = (
    nowSec = T,
    over: {
      conditions?: AlertConditions;
      orderConfig?: OrderEngineConfig;
    } = {},
  ): AlertRoundInput => {
    const conditions = over.conditions ?? opts.conditions ?? DEFAULT_CONDITIONS;
    return {
      engine,
      conditions,
      orderConfig: over.orderConfig ?? opts.config ?? DEFAULT_ORDER_ENGINE,
      baseFloorUsd: Math.min(conditions.minUsd, SAFE_FLOOR),
      fetchTrades,
      runAlert: async ({ fetchTrades: fetchOnce, onMatched, perFillPush }) => {
        const fired = await runAlertCycle({
          db,
          fetchTrades: fetchOnce,
          conditions,
          getAges: async () => ({}),
          minTimestamp: T - 60,
          nowSec,
          onMatched,
          send: perFillPush ? opts.send : undefined,
          sendMinGapMs: 0,
        });
        if (opts.alertThrows) {
          throw new Error("alert cycle blew up after the fetch");
        }
        return fired;
      },
      nowSec,
      startAt,
    };
  };
  return { db, engine, fetchTrades, startAt, input };
}

describe("runAlertRound", () => {
  it("引擎开着：抓取下限取现有下限和 2,000 美元里较小的一个，只抓一次，两边拿同一份", async () => {
    const { db, fetchTrades, startAt, input, engine } = setup({});
    const r = await runAlertRound(input());
    expect(fetchTrades).toHaveBeenCalledTimes(1);
    expect(fetchTrades).toHaveBeenCalledWith(2_000);
    expect(startAt).toHaveBeenCalledTimes(1);
    expect(engine.startedAt).toBe(T - 60);
    expect(r).toMatchObject({
      alert: { ok: true, fired: 2 },
      floorUsd: 2_000,
      fetched: 3,
    });
    expect(r.orders).toMatchObject({
      status: "ok",
      result: { ingested: 3, created: 2 },
    });
    // 两笔过门槛的各自是一张合单的锚点；$4,000 那一笔在候选会话里。
    expect(rows(db, "alerts")).toBe(2);
    expect(
      db
        .prepare("SELECT COUNT(*) AS n FROM order_fills WHERE anchored = 1")
        .get(),
    ).toEqual({ n: 2 });
    expect(roundBeats(r)).toEqual({ alert: true, orders: true });
    // 下一轮不再启动。
    await runAlertRound(input(T + 4));
    expect(startAt).toHaveBeenCalledTimes(1);
    db.close();
  });

  it("验收 6：逐笔规则在抓取之后抛错，引擎照样用抓到的成交跑完这一轮；alert 心跳不打、orders 照打", async () => {
    const { db, input } = setup({ alertThrows: true });
    const r = await runAlertRound(input());
    expect(r.alert.ok).toBe(false);
    expect(r.orders).toMatchObject({
      status: "ok",
      result: { ingested: 3, created: 2 },
    });
    expect(rows(db, "orders")).toBe(2);
    expect(roundBeats(r)).toEqual({ alert: false, orders: true });
    db.close();
  });

  it("抓取本身失败：两边都没有成交，引擎这一轮不跑，两个心跳都不打", async () => {
    const { db, input } = setup({ fetchThrows: true });
    const r = await runAlertRound(input());
    expect(r).toMatchObject({
      alert: { ok: false },
      orders: { status: "no-fetch" },
      floorUsd: 2_000,
      fetched: null,
    });
    expect(roundBeats(r)).toEqual({ alert: false, orders: false });
    for (const t of ORDER_TABLES) expect(rows(db, t)).toBe(0);
    db.close();
  });

  it("提醒条件整个关掉：逐笔规则不抓取（和改动前一样），引擎用空的一轮收掉该收的单", async () => {
    const on = setup({});
    await runAlertRound(on.input());
    expect(rows(on.db, "orders")).toBe(2);
    const off = { ...DEFAULT_CONDITIONS, enabled: false };
    const r = await runAlertRound(on.input(T + 200, { conditions: off }));
    expect(on.fetchTrades).toHaveBeenCalledTimes(1);
    expect(r).toMatchObject({
      alert: { ok: true, fired: 0 },
      floorUsd: null,
      fetched: null,
    });
    expect(r.orders).toMatchObject({
      status: "ok",
      result: { ingested: 0, closed: 2 },
    });
    expect(roundBeats(r)).toEqual({ alert: true, orders: true });
    on.db.close();
  });

  it("验收 7：关掉 enabled，抓取下限和改动前相同，新表没有新行，逐笔规则照常写 alerts", async () => {
    const config = { ...DEFAULT_ORDER_ENGINE, enabled: false };
    const { db, fetchTrades, startAt, input, engine } = setup({ config });
    const r = await runAlertRound(input());
    expect(fetchTrades).toHaveBeenCalledWith(SAFE_FLOOR);
    expect(startAt).not.toHaveBeenCalled();
    expect(engine.running).toBe(false);
    expect(r).toMatchObject({
      alert: { ok: true, fired: 2 },
      orders: { status: "disabled" },
      floorUsd: SAFE_FLOOR,
      fetched: 2,
    });
    expect(rows(db, "alerts")).toBe(2);
    for (const t of ORDER_TABLES) expect(rows(db, t)).toBe(0);
    // 关着的轮次也打 orders 心跳：这一步跑完了，只是什么都不做。
    expect(roundBeats(r)).toEqual({ alert: true, orders: true });
    db.close();
  });

  it("运行中关掉：引擎停下、内存清空，库里的不动；再打开从打开那一刻起算", async () => {
    const { db, engine, input, fetchTrades } = setup({});
    await runAlertRound(input());
    expect(engine.running).toBe(true);
    const before = ORDER_TABLES.map((t) => rows(db, t));
    const off = { ...DEFAULT_ORDER_ENGINE, enabled: false };
    const r = await runAlertRound(input(T + 4, { orderConfig: off }));
    expect(r.orders.status).toBe("disabled");
    expect(engine.running).toBe(false);
    expect(fetchTrades).toHaveBeenLastCalledWith(SAFE_FLOOR);
    expect(ORDER_TABLES.map((t) => rows(db, t))).toEqual(before);
    const again = await runAlertRound({
      ...input(T + 8),
      startAt: () => ({ startTs: T + 8, lookbackSec: 0 }),
    });
    expect(again.orders.status).toBe("ok");
    expect(engine.startedAt).toBe(T + 8);
    db.close();
  });

  it("验收 8：合单推送关着（默认），逐笔规则照常推送，不投递", async () => {
    const send = vi.fn(async () => {});
    const { db, input } = setup({ send });
    const r = await runAlertRound(input());
    expect(r.perFillPush).toBe(true);
    expect(r.delivery).toEqual({ status: "skipped" });
    expect(send).toHaveBeenCalledTimes(2);
    expect(rows(db, "alerts")).toBe(2);
    db.close();
  });

  it("合单推送开着：逐笔规则只入库不推送；投递在引擎这一步之后跑", async () => {
    const send = vi.fn(async () => {});
    const config = { ...DEFAULT_ORDER_ENGINE, push: "on" as const };
    const { db, input, engine } = setup({ send, config });
    const order: string[] = [];
    const runRound = engine.runRound.bind(engine);
    engine.runRound = async (i) => {
      order.push("engine");
      return runRound(i);
    };
    const deliver = vi.fn(async () => {
      order.push("deliver");
      const opens = db
        .prepare(
          "SELECT COUNT(*) AS n FROM order_events WHERE kind = 'open' AND mode = 'live'",
        )
        .get() as { n: number };
      return {
        sent: opens.n,
        replies: 0,
        folded: 0,
        superseded: 0,
        failed: 0,
        expired: 0,
        finals: 0,
        edits: 0,
        calls: opens.n,
        quotes: 0,
        lookups: 0,
        refreshed: 0,
      };
    });
    const r = await runAlertRound({ ...input(), deliver });
    expect(r.perFillPush).toBe(false);
    expect(send).not.toHaveBeenCalled();
    expect(rows(db, "alerts")).toBe(2);
    expect(order).toEqual(["engine", "deliver"]);
    expect(r.delivery).toMatchObject({ status: "ok", result: { sent: 2 } });
    db.close();
  });

  it("逐笔规则开跑之前告诉调用方这一轮推不推；记不下来算逐笔规则这一轮失败", async () => {
    const on = { ...DEFAULT_ORDER_ENGINE, push: "on" as const };
    for (const [config, live] of [
      [DEFAULT_ORDER_ENGINE, false],
      [on, true],
      [{ ...on, enabled: false }, false],
    ] as const) {
      const { db, input } = setup({ config });
      const noted: { live: boolean; alerts: number }[] = [];
      await runAlertRound({
        ...input(),
        notePushMode: (l) => {
          noted.push({ live: l, alerts: rows(db, "alerts") });
        },
      });
      // 在逐笔规则写下这一轮的提醒行之前。
      expect(noted).toEqual([{ live, alerts: 0 }]);
      expect(rows(db, "alerts")).toBe(2);
      db.close();
    }
    const { db, input, fetchTrades } = setup({ config: on });
    const r = await runAlertRound({
      ...input(),
      notePushMode: () => {
        throw new Error("config write failed");
      },
    });
    expect(r.alert.ok).toBe(false);
    expect(r.orders).toEqual({ status: "no-fetch" });
    expect(fetchTrades).not.toHaveBeenCalled();
    expect(rows(db, "alerts")).toBe(0);
    db.close();
  });

  it("投递出错只回报，不影响逐笔规则、引擎和心跳", async () => {
    const config = { ...DEFAULT_ORDER_ENGINE, push: "on" as const };
    const { db, input } = setup({ config });
    const r = await runAlertRound({
      ...input(),
      deliver: async () => {
        throw new Error("delivery bug");
      },
    });
    expect(r.alert).toEqual({ ok: true, fired: 2 });
    expect(r.orders.status).toBe("ok");
    expect(r.delivery).toMatchObject({ status: "error" });
    expect(roundBeats(r)).toEqual({ alert: true, orders: true });
    db.close();
  });

  it("引擎关着时推送开关不起作用：逐笔规则照常推送", async () => {
    const send = vi.fn(async () => {});
    const config = {
      ...DEFAULT_ORDER_ENGINE,
      enabled: false,
      push: "on" as const,
    };
    const { input } = setup({ send, config });
    const r = await runAlertRound(input());
    expect(r.perFillPush).toBe(true);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("引擎出错只回报给调用方，不影响逐笔规则的结果", async () => {
    const { db, engine, input } = setup({});
    engine.runRound = async () => {
      throw new Error("engine bug");
    };
    const r = await runAlertRound(input());
    expect(r.alert).toEqual({ ok: true, fired: 2 });
    expect(r.orders).toMatchObject({ status: "error" });
    expect(roundBeats(r)).toEqual({ alert: true, orders: false });
    expect(rows(db, "alerts")).toBe(2);
    db.close();
  });
});

describe("P10 验收 6 · 合单推送开关两个方向翻动", () => {
  it("关到开：下一轮起逐笔不推、照常入库，影子链结束；开到关：逐笔推送恢复，冷却照常从账本算；每笔成交都进了账本", async () => {
    const send = vi.fn(async () => {});
    const feed: Trade[] = [trade(1, T - 30, 25_000)];
    const { db, input } = setup({ send, feed });
    const off = DEFAULT_ORDER_ENGINE;
    const on = { ...DEFAULT_ORDER_ENGINE, push: "on" as const };
    const chains = () =>
      (
        db
          .prepare(
            "SELECT wallet, mode, ended_reason FROM order_chains ORDER BY root_id",
          )
          .all() as { wallet: string; mode: string; ended_reason: string }[]
      ).map((c) => [c.wallet.slice(-2), c.mode, c.ended_reason]);

    // 影子：逐笔照推。
    let r = await runAlertRound(input(T, { orderConfig: off }));
    expect(r.perFillPush).toBe(true);
    expect(send).toHaveBeenCalledTimes(1);
    expect(chains()).toEqual([["71", "shadow", null]]);

    // 关到开：这一轮逐笔只入库；影子链结束（switch），新成交开正式链。
    feed.push(trade(2, T + 1, 30_000));
    r = await runAlertRound(input(T + 4, { orderConfig: on }));
    expect(r.perFillPush).toBe(false);
    expect(send).toHaveBeenCalledTimes(1);
    expect(rows(db, "alerts")).toBe(2);
    expect(r.orders).toMatchObject({ status: "ok", result: { switched: 1 } });
    expect(chains()).toEqual([
      ["71", "shadow", "switch"],
      ["72", "live", null],
    ]);

    // 开到关：逐笔推送恢复。钱包 72 在同一市场 30 分钟内已有账本行（正式模式那一轮记下、没逐笔推），
    // 冷却照常：只入库（累计 $42,000 没跨档，也没有冷却里的加码）；钱包 70 是新的：推送。
    feed.push(trade(5, T + 5, 12_000), trade(3, T + 6, 40_000));
    r = await runAlertRound(input(T + 8, { orderConfig: off }));
    expect(r.perFillPush).toBe(true);
    expect(send).toHaveBeenCalledTimes(2);
    expect((send.mock.calls[1] as unknown[])[0]).toContain("$40,000");
    expect(r.orders).toMatchObject({ status: "ok", result: { switched: 1 } });
    expect(chains()).toEqual([
      ["71", "shadow", "switch"],
      ["72", "live", "switch"],
      ["72", "shadow", null],
      ["70", "shadow", null],
    ]);

    // 两个方向上都没有既不推也不记的成交：四笔都在账本里。
    const ledger = (
      db
        .prepare(
          "SELECT json_extract(payload, '$.transactionHash') AS tx FROM alerts ORDER BY id",
        )
        .all() as { tx: string }[]
    ).map((a) => a.tx);
    expect(ledger.sort()).toEqual(feed.map((t) => t.transactionHash).sort());
    db.close();
  });
});

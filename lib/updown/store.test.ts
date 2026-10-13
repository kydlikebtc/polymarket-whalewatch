import { describe, expect, it } from "vitest";
import { openDb } from "../db";
import type { CycleResult } from "./cycle";
import type { DiscoveredMarket } from "./discovery";
import * as store from "./store";
import { VARIANTS } from "./variants";

const T0 = 1_800_000_000;
const market = (over: Partial<DiscoveredMarket> = {}): DiscoveredMarket => ({
  conditionId: "0xc1",
  slug: "btc-updown-5m-1800000000",
  coin: "btc",
  duration: "5m",
  windowStart: T0,
  windowEnd: T0 + 300,
  upToken: "up1",
  downToken: "down1",
  feesEnabled: true,
  feeSchedule: { exponent: 1, rate: 0.07, takerOnly: true, rebateRate: 0.2 },
  ...over,
});
const result = (over: Partial<CycleResult> = {}): CycleResult => ({
  fills: [],
  triggers: [],
  upSold: 0,
  downSold: 20,
  proceeds: 2,
  feeUsd: 0.126,
  slippageUsd: 0,
  redeemUsd: 20,
  pnlGross: 2,
  pnlNet: 1.874,
  scenario: "loser_stopped",
  flags: [],
  ...over,
});

describe("updown store", () => {
  it("upsertMarket 幂等;feeInfoOf 还原费率;marketsForWindow 取与 5 分钟窗口相交的未结束市场", () => {
    const db = openDb(":memory:");
    expect(store.upsertMarket(db, market(), 1)).toBe(true);
    expect(store.upsertMarket(db, market(), 2)).toBe(false);
    store.upsertMarket(db, market({ conditionId: "0xc2", slug: "btc-updown-15m-1799999100", duration: "15m", windowStart: T0 - 900, windowEnd: T0, upToken: "up2", downToken: "down2" }), 1);
    store.upsertMarket(db, market({ conditionId: "0xc3", slug: "btc-updown-5m-1800000300", windowStart: T0 + 300, windowEnd: T0 + 600, upToken: "up3", downToken: "down3" }), 1);
    const row = store.getMarket(db, "0xc1")!;
    expect(row.status).toBe("upcoming");
    expect(store.feeInfoOf(row)).toEqual({ feesEnabled: true, schedule: { exponent: 1, rate: 0.07, takerOnly: true, rebateRate: 0.2 } });
    expect(store.marketsForWindow(db, T0).map((m) => m.condition_id)).toEqual(["0xc1"]);
    expect(store.marketsForWindow(db, T0 - 300).map((m) => m.condition_id)).toEqual(["0xc2"]);
    expect(store.getMarketBySlug(db, "btc-updown-5m-1800000300")?.condition_id).toBe("0xc3");
    db.close();
  });

  it("openCycles 幂等;saveCycleProgress 只写 armed 行;endMarket(void) 把轮标 void 并记日汇总 n_void", () => {
    const db = openDb(":memory:");
    store.upsertMarket(db, market(), 1);
    const row = store.getMarket(db, "0xc1")!;
    store.openCycles(db, row, VARIANTS, 20, T0);
    store.openCycles(db, row, VARIANTS, 20, T0);
    expect(store.listCyclesOf(db, "0xc1")).toHaveLength(1);
    store.setMarketLive(db, "0xc1");
    store.saveCycleProgress(db, "0xc1", "stop10_keep", [], [{ side: "down", tsMs: 1 }]);
    expect(JSON.parse(store.listCyclesOf(db, "0xc1")[0].triggers_json)).toEqual([{ side: "down", tsMs: 1 }]);
    store.endMarket(db, "0xc1", { pathJson: null, msgCount: 0, downtimeSec: 30, nowSec: T0 + 300, voidReason: "downtime" });
    expect(store.getMarket(db, "0xc1")!.status).toBe("ended");
    expect(store.listCyclesOf(db, "0xc1")[0]).toMatchObject({ status: "void", void_reason: "downtime" });
    const daily = db.prepare("SELECT n, n_void FROM updown_daily WHERE variant='stop10_keep'").get() as { n: number; n_void: number };
    expect(daily).toEqual({ n: 0, n_void: 1 });
    db.close();
  });

  it("settleMarket:ended 轮写结果、日汇总累加、市场记 winner;再跑一次不重复累加", () => {
    const db = openDb(":memory:");
    store.upsertMarket(db, market(), 1);
    const row = store.getMarket(db, "0xc1")!;
    store.openCycles(db, row, VARIANTS, 20, T0);
    store.setMarketLive(db, "0xc1");
    store.endMarket(db, "0xc1", { pathJson: '{"v":1}', msgCount: 9, downtimeSec: 0, nowSec: T0 + 300, voidReason: null });
    expect(store.listSettleable(db, T0 + 330).map((m) => m.condition_id)).toEqual(["0xc1"]);
    expect(store.listSettleable(db, T0 + 299)).toEqual([]);
    const n = store.settleMarket(db, "0xc1", "up", [{ variant: "stop10_keep", result: result() }], T0 + 400);
    expect(n).toBe(1);
    const c = store.listCyclesOf(db, "0xc1")[0];
    expect(c).toMatchObject({ status: "settled", scenario: "loser_stopped", down_sold: 20, redeem_usd: 20, fee_known: 1 });
    expect(c.pnl_net).toBeCloseTo(1.874, 9);
    expect(store.getMarket(db, "0xc1")).toMatchObject({ status: "settled", winner: 0, resolved_at: T0 + 400 });
    const daily = () => db.prepare("SELECT n, n_loser_stopped, pnl_net_sum, win_sum, n_win FROM updown_daily WHERE variant='stop10_keep'").get() as Record<string, number>;
    expect(daily()).toMatchObject({ n: 1, n_loser_stopped: 1, n_win: 1 });
    expect(daily().pnl_net_sum).toBeCloseTo(1.874, 9);
    expect(store.settleMarket(db, "0xc1", "up", [{ variant: "stop10_keep", result: result() }], T0 + 500)).toBe(0);
    expect(daily().n).toBe(1);
    db.close();
  });

  it("费未知的结果:pnl_net 为 null、fee_known=0,日汇总按毛利累加并计 n_fee_unknown", () => {
    const db = openDb(":memory:");
    store.upsertMarket(db, market(), 1);
    store.openCycles(db, store.getMarket(db, "0xc1")!, VARIANTS, 20, T0);
    store.endMarket(db, "0xc1", { pathJson: null, msgCount: 0, downtimeSec: 0, nowSec: T0 + 300, voidReason: null });
    store.settleMarket(db, "0xc1", "up", [{ variant: "stop10_keep", result: result({ feeUsd: null, pnlNet: null }) }], T0 + 400);
    const c = store.listCyclesOf(db, "0xc1")[0];
    expect(c.pnl_net).toBeNull();
    expect(c.fee_known).toBe(0);
    const d = db.prepare("SELECT pnl_net_sum, n_fee_unknown FROM updown_daily").get() as { pnl_net_sum: number; n_fee_unknown: number };
    expect(d).toEqual({ pnl_net_sum: 2, n_fee_unknown: 1 });
    db.close();
  });

  it("markStuck 只动 ended;pruneRetention 删路径与到期轮,日汇总不动", () => {
    const db = openDb(":memory:");
    store.upsertMarket(db, market(), 1);
    store.openCycles(db, store.getMarket(db, "0xc1")!, VARIANTS, 20, T0);
    store.endMarket(db, "0xc1", { pathJson: "{}", msgCount: 1, downtimeSec: 0, nowSec: T0 + 300, voidReason: null });
    store.markStuck(db, "0xc1");
    expect(store.getMarket(db, "0xc1")!.status).toBe("stuck");
    const r = store.pruneRetention(db, T0 + 300 + 15 * 86_400, { path: 14, cycle: 90 });
    expect(r).toMatchObject({ paths: 1, cycles: 0, markets: 0 });
    expect(store.getMarket(db, "0xc1")!.path_json).toBeNull();
    const r2 = store.pruneRetention(db, T0 + 300 + 91 * 86_400, { path: 14, cycle: 90 });
    expect(r2).toMatchObject({ cycles: 0, markets: 1 });
    db.close();
  });

  it("会话行与录制器状态往返", () => {
    const db = openDb(":memory:");
    const id = store.openSessionRow(db, { windowStart: T0, openedAt: T0 - 30, assets: 32 });
    store.closeSessionRow(db, id, { closedAt: T0 + 305, msgs: 1234, reconnects: 1, downtimeMs: 800, error: null });
    expect(db.prepare("SELECT msgs, reconnects, downtime_ms FROM updown_sessions WHERE id=?").get(id)).toEqual({ msgs: 1234, reconnects: 1, downtime_ms: 800 });
    expect(store.getRecorderStatus(db)).toBeNull();
    const s: store.RecorderStatus = { enabled: true, updatedAt: T0, lastTickSec: T0, sessions: [], liveMarkets: 16, pendingSettlement: 0, msgsPerSec: 123 };
    store.setRecorderStatus(db, s);
    expect(store.getRecorderStatus(db)).toEqual(s);
    db.close();
  });
});

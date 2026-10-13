import { describe, expect, it } from "vitest";
import { openDb } from "../db";
import { buildUpdownView, getCycleDetail, parseUpdownQuery } from "./read";
import { DEFAULT_UPDOWN_SETTINGS } from "./settings";
import * as store from "./store";
import { VARIANTS } from "./variants";

const T0 = 1_800_000_000;

function seed(db: ReturnType<typeof openDb>) {
  store.upsertMarket(db, {
    conditionId: "0xc1", slug: "btc-updown-5m-1800000000", coin: "btc", duration: "5m",
    windowStart: T0, windowEnd: T0 + 300, upToken: "u", downToken: "d", feesEnabled: true,
    feeSchedule: { exponent: 1, rate: 0.07, takerOnly: true, rebateRate: 0.2 },
  }, T0 - 100);
  store.openCycles(db, store.getMarket(db, "0xc1")!, VARIANTS, 20, T0);
  store.endMarket(db, "0xc1", { pathJson: JSON.stringify({ v: 1, t0: T0, n: 300, up: { bb: [], ba: [], lt: [] }, down: { bb: [], ba: [], lt: [] }, ladders: [] }), msgCount: 3, downtimeSec: 0, nowSec: T0 + 300, voidReason: null });
  const fill = { side: "down" as const, trigger_ts_ms: (T0 + 200) * 1000, trigger_bid: 0.1, exec_ts_ms: (T0 + 200) * 1000, exec_bid: 0.1, spread: 0.01, depth_at_bid: 500, shares_sold: 20, avg_price: 0.1, proceeds: 2, fee: 0.126, slippage_usd: 0, levels: 1, partial: false };
  store.settleMarket(db, "0xc1", "up", [{ variant: "stop10_keep", result: { fills: [fill], triggers: [{ side: "down", tsMs: (T0 + 200) * 1000 }], upSold: 0, downSold: 20, proceeds: 2, feeUsd: 0.126, slippageUsd: 0, redeemUsd: 20, pnlGross: 2, pnlNet: 1.874, scenario: "loser_stopped", flags: [] } }], T0 + 400);
}

describe("parseUpdownQuery", () => {
  it("默认值与上限;对照组只有允许时才能打开", () => {
    const q = parseUpdownQuery(new URLSearchParams(""), { includeControlAllowed: false });
    expect(q).toMatchObject({ variant: "stop10_keep", coin: null, duration: null, scenario: null, flag: null, status: "settled", days: 30, page: 1, pageSize: 50, includeControl: false });
    const q2 = parseUpdownQuery(new URLSearchParams("variant=stop10_keep&coin=ETH&duration=15m&scenario=both_stopped&flag=partial&status=void&days=999&page=0&pageSize=9999&control=1"), { includeControlAllowed: true });
    expect(q2).toMatchObject({ coin: "eth", duration: "15m", scenario: "both_stopped", flag: "partial", status: "void", days: 365, page: 1, pageSize: 200, includeControl: true });
    expect(parseUpdownQuery(new URLSearchParams("control=1&duration=7m&scenario=nope"), { includeControlAllowed: false })).toMatchObject({ includeControl: false, duration: null, scenario: null });
  });
});

describe("buildUpdownView / getCycleDetail", () => {
  it("把日汇总、曲线、分页轮明细与录制器状态拼成一份视图", () => {
    const db = openDb(":memory:");
    seed(db);
    const view = buildUpdownView(db, parseUpdownQuery(new URLSearchParams(""), { includeControlAllowed: false }), DEFAULT_UPDOWN_SETTINGS, T0 + 500);
    expect(view.cells.find((c) => c.coin === "btc" && c.duration === "5m")).toMatchObject({ n: 1, nTrigger: 1, reversals: 0 });
    expect(view.totals[0]).toMatchObject({ variant: "stop10_keep", n: 1 });
    expect(view.curves["stop10_keep|btc|5m"]).toEqual([{ day: "2027-01-15", cum: 1.874 }]);
    expect(view.cycles.total).toBe(1);
    expect(view.cycles.rows[0]).toMatchObject({ slug: "btc-updown-5m-1800000000", scenario: "loser_stopped", winner: "up", fills: [{ side: "down" }] });
    expect(view.recorder).toMatchObject({ enabled: false, pendingSettlement: 0, stuck: 0 });
    expect(view.summary).toMatchObject({ markets: 1, settledCycles: 1, voidCycles: 0 });
    expect(view.notional).toEqual({ "5m": 20, "15m": 60 });
    const detail = getCycleDetail(db, view.cycles.rows[0].id)!;
    expect(detail.path?.v).toBe(1);
    expect(detail.market).toMatchObject({ slug: "btc-updown-5m-1800000000", winner: "up", msgCount: 3 });
    expect(getCycleDetail(db, 999)).toBeNull();
    db.close();
  });
});

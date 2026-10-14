import { describe, expect, it, vi } from "vitest";
import { openDb } from "../db";
import { settleFromFills } from "./cycle";
import type { PathJson } from "./path";
import {
  buildUpdownView,
  getCycleDetail,
  listCycles,
  listCyclesForExport,
  parseCyclesExportQuery,
  parseUpdownQuery,
} from "./read";
import { DEFAULT_UPDOWN_SETTINGS } from "./settings";
import * as store from "./store";
import type { Fill, Side, Variant } from "./types";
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
    // 止损时点:来自 trigger_offset_sec 列(触发在 T0+200 秒)
    expect(view.cycles.rows[0].triggerOffsetSec).toBe(200);
    expect(view.recorder).toMatchObject({ enabled: false, pendingSettlement: 0, stuck: 0 });
    // 没有状态行时发现层诊断字段回 0(而不是 undefined),页面与运营页可直接渲染。
    expect(view.recorder).toMatchObject({ discoveryStallSec: 0, discoveryFailStreak: 0 });
    expect(view.summary).toMatchObject({ markets: 1, settledCycles: 1, voidCycles: 0 });
    expect(view.notional).toEqual({ "5m": 20, "15m": 60 });
    // 执行延迟是运营可改的设置,页面免责声明读它而不是写死 250。
    expect(view.execDelayMs).toBe(250);
    const detail = getCycleDetail(db, view.cycles.rows[0].id)!;
    expect(detail.path?.v).toBe(1);
    expect(detail.market).toMatchObject({ slug: "btc-updown-5m-1800000000", winner: "up", msgCount: 3 });
    expect(getCycleDetail(db, 999)).toBeNull();
    db.close();
  });

  it("summary、矩阵与曲线只读日汇总:加一个 void 市场后删光原始轮与市场行,三者不变", () => {
    const db = openDb(":memory:");
    seed(db);
    store.upsertMarket(db, {
      conditionId: "0xc2", slug: "btc-updown-5m-1800000300", coin: "btc", duration: "5m",
      windowStart: T0 + 300, windowEnd: T0 + 600, upToken: "u2", downToken: "d2", feesEnabled: true, feeSchedule: null,
    }, T0 - 100);
    store.openCycles(db, store.getMarket(db, "0xc2")!, VARIANTS, 20, T0 + 300);
    store.endMarket(db, "0xc2", { pathJson: null, msgCount: 0, downtimeSec: 30, nowSec: T0 + 600, voidReason: "downtime" });
    const q = parseUpdownQuery(new URLSearchParams(""), { includeControlAllowed: false });
    const before = buildUpdownView(db, q, DEFAULT_UPDOWN_SETTINGS, T0 + 700);
    // 0xc2 已 ended 但轮全 void:与 store.listSettleable 同一谓词,不算待结算(旧谓词会得 1)。
    expect(before.recorder.pendingSettlement).toBe(0);
    expect(before.summary).toMatchObject({ markets: 2, settledCycles: 1, voidCycles: 1 });
    db.prepare("DELETE FROM updown_cycles").run();
    db.prepare("DELETE FROM updown_markets").run();
    const after = buildUpdownView(db, q, DEFAULT_UPDOWN_SETTINGS, T0 + 700);
    expect(after.cycles.total).toBe(0);
    expect(after.cells).toEqual(before.cells);
    expect(after.curves).toEqual(before.curves);
    expect(after.summary).toEqual(before.summary);
    db.close();
  });

  it("getCycleDetail 解压 path_gz 还原出与写入逐字段相同的 PathJson;解不开的 path_gz 记一行 warn、按无路径返回", () => {
    const db = openDb(":memory:");
    store.upsertMarket(db, {
      conditionId: "0xz1", slug: "sol-updown-15m-1800000000", coin: "sol", duration: "15m",
      windowStart: T0, windowEnd: T0 + 900, upToken: "zu", downToken: "zd", feesEnabled: true, feeSchedule: null,
    }, T0 - 100);
    store.openCycles(db, store.getMarket(db, "0xz1")!, VARIANTS, 60, T0);
    const path: PathJson = {
      v: 1, t0: T0, n: 900,
      up: { bb: Array.from({ length: 900 }, (_, i) => (i < 3 ? null : 500 + (i % 9))), ba: Array.from({ length: 900 }, () => 512), lt: Array.from({ length: 900 }, () => null) },
      down: { bb: Array.from({ length: 900 }, (_, i) => 480 - (i % 11)), ba: Array.from({ length: 900 }, () => 490), lt: Array.from({ length: 900 }, () => 485) },
      ladders: [{ t: T0 + 700, side: "down", bids: [[290, 1200.5], [280, 33], [270, 5.25]] }],
    };
    store.endMarket(db, "0xz1", { pathJson: JSON.stringify(path), msgCount: 2700, downtimeSec: 0, nowSec: T0 + 915, voidReason: null });
    const id = store.listCyclesOf(db, "0xz1")[0].id;
    expect(getCycleDetail(db, id)?.path).toEqual(path);

    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    db.prepare("UPDATE updown_markets SET path_gz = ? WHERE condition_id = '0xz1'").run(Buffer.from("not gzip"));
    expect(getCycleDetail(db, id)).toMatchObject({ path: null, market: { slug: "sol-updown-15m-1800000000" } });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toMatch(new RegExp(`^\\[updown\\] cycle ${id}: path_gz undecodable \\(8 bytes\\)`));
    warn.mockRestore();
    db.close();
  });

  it("disabledKeys(单独关闭的策略)来自设置原样带出:默认 [];与录制器状态行无关", () => {
    const db = openDb(":memory:");
    const q = parseUpdownQuery(new URLSearchParams(""), { includeControlAllowed: false });
    expect(buildUpdownView(db, q, DEFAULT_UPDOWN_SETTINGS, T0 + 500).disabledKeys).toEqual([]);
    const settings = { ...DEFAULT_UPDOWN_SETTINGS, disabledKeys: ["btc_5m", "eth_15m"] };
    const view = buildUpdownView(db, q, settings, T0 + 500);
    expect(view.disabledKeys).toEqual(["btc_5m", "eth_15m"]);
    // 视图里的是副本:改它不会改到设置对象
    view.disabledKeys.push("sol_5m");
    expect(settings.disabledKeys).toEqual(["btc_5m", "eth_15m"]);
    db.close();
  });

  it("录制器状态行缺 sessions(旧版本或损坏)时视图照常生成", () => {
    const db = openDb(":memory:");
    db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES ('updown_recorder_status', ?)").run(
      JSON.stringify({ enabled: true, updatedAt: T0, liveMarkets: 3 }),
    );
    const view = buildUpdownView(db, parseUpdownQuery(new URLSearchParams(""), { includeControlAllowed: false }), DEFAULT_UPDOWN_SETTINGS, T0 + 500);
    expect(view.recorder).toMatchObject({ enabled: true, updatedAt: T0, connected: 0, liveMarkets: 3, lastMsgAgeSec: null });
    db.close();
  });
});

const POOL: Variant[] = [
  { code: "stop10_keep", stopPrice: 0.1, policy: "keep", primary: true },
  { code: "stop10_cancel", stopPrice: 0.1, policy: "cancel", primary: false },
];

/** 一个市场,主组 + 对照组各一轮,都按「未触发」结清;返回 变体码 → 轮 id。 */
function seedPool(db: ReturnType<typeof openDb>): Record<string, number> {
  store.upsertMarket(db, {
    conditionId: "0xp1", slug: "eth-updown-5m-1800000000", coin: "eth", duration: "5m",
    windowStart: T0, windowEnd: T0 + 300, upToken: "pu", downToken: "pd", feesEnabled: true, feeSchedule: null,
  }, T0 - 100);
  store.openCycles(db, store.getMarket(db, "0xp1")!, POOL, 20, T0);
  store.endMarket(db, "0xp1", { pathJson: null, msgCount: 1, downtimeSec: 0, nowSec: T0 + 300, voidReason: null });
  const noTrigger = { fills: [], triggers: [], upSold: 0, downSold: 0, proceeds: 0, feeUsd: 0, slippageUsd: 0, redeemUsd: 20, pnlGross: 0, pnlNet: 0, scenario: "no_trigger" as const, flags: [] };
  store.settleMarket(db, "0xp1", "up", POOL.map((v) => ({ variant: v.code, result: noTrigger })), T0 + 400);
  return Object.fromEntries(store.listCyclesOf(db, "0xp1").map((c) => [c.variant, c.id]));
}

describe("对照组可见性(注入变体池)", () => {
  it("未授权:请求对照组回落主变体、allowedCodes 只含主组;授权且 control=1:两组可见并保留所请求变体", () => {
    const anon = parseUpdownQuery(new URLSearchParams("variant=stop10_cancel"), { includeControlAllowed: false, variants: POOL });
    expect(anon.variant).toBe("stop10_keep");
    expect(anon.allowedCodes).toEqual(["stop10_keep"]);
    const noFlag = parseUpdownQuery(new URLSearchParams("variant=stop10_cancel"), { includeControlAllowed: true, variants: POOL });
    expect(noFlag).toMatchObject({ variant: "stop10_keep", includeControl: false, allowedCodes: ["stop10_keep"] });
    const admin = parseUpdownQuery(new URLSearchParams("variant=stop10_cancel&control=1"), { includeControlAllowed: true, variants: POOL });
    expect(admin).toMatchObject({ variant: "stop10_cancel", includeControl: true, allowedCodes: ["stop10_keep", "stop10_cancel"] });
  });

  it("listCycles 与 getCycleDetail 只在 allowedCodes 内取:改写过 variant 的查询也拿不到对照组", () => {
    const db = openDb(":memory:");
    const ids = seedPool(db);
    const anon = parseUpdownQuery(new URLSearchParams(""), { includeControlAllowed: false, variants: POOL });
    expect(listCycles(db, anon, 0).total).toBe(1);
    expect(listCycles(db, { ...anon, variant: "stop10_cancel" }, 0).total).toBe(0);
    const admin = parseUpdownQuery(new URLSearchParams("variant=stop10_cancel&control=1"), { includeControlAllowed: true, variants: POOL });
    expect(listCycles(db, admin, 0).rows.map((r) => r.variant)).toEqual(["stop10_cancel"]);
    // 未触发的轮:trigger_offset_sec 为 NULL → triggerOffsetSec null
    expect(listCycles(db, admin, 0).rows[0].triggerOffsetSec).toBeNull();
    expect(getCycleDetail(db, ids.stop10_cancel, anon.allowedCodes)).toBeNull();
    expect(getCycleDetail(db, ids.stop10_cancel, admin.allowedCodes)?.cycle.variant).toBe("stop10_cancel");
    expect(getCycleDetail(db, ids.stop10_keep, ["stop05_keep"])).toBeNull();
    expect(getCycleDetail(db, ids.stop10_keep, ["stop10_keep"])?.cycle.id).toBe(ids.stop10_keep);
    db.close();
  });
});

describe("止损时点分布(UpdownView.triggerTiming)", () => {
  const fillAt = (side: Side, tsMs: number): Fill => ({
    side, trigger_ts_ms: tsMs, trigger_bid: 0.1, exec_ts_ms: tsMs + 250, exec_bid: 0.1, spread: 0.01, depth_at_bid: 500,
    shares_sold: 20, avg_price: 0.1, proceeds: 2, fee: 0.126, slippage_usd: 0, levels: 1, partial: false,
  });
  /** btc 5m 第 i 个窗口(T0 + 300i)的一轮主变体:按给定触发 / 成交走真实的 settleFromFills 结清(或整窗剔除)。 */
  function settleOne(db: ReturnType<typeof openDb>, i: number, winner: Side, trig: [Side, number][], filled: Side[], voided = false) {
    const ws = T0 + 300 * i;
    const cid = `0xt${i}`;
    store.upsertMarket(db, {
      conditionId: cid, slug: `btc-updown-5m-${ws}`, coin: "btc", duration: "5m", windowStart: ws, windowEnd: ws + 300,
      upToken: `tu${i}`, downToken: `td${i}`, feesEnabled: true, feeSchedule: { exponent: 1, rate: 0.07, takerOnly: true, rebateRate: 0.2 },
    }, ws - 100);
    store.openCycles(db, store.getMarket(db, cid)!, VARIANTS, 20, ws);
    const triggers = trig.map(([side, sec]) => ({ side, tsMs: (ws + sec) * 1000 }));
    const fills = filled.map((side) => fillAt(side, triggers.find((t) => t.side === side)!.tsMs));
    store.saveCycleProgress(db, cid, "stop10_keep", fills, triggers);
    store.endMarket(db, cid, { pathJson: null, msgCount: 1, downtimeSec: voided ? 30 : 0, nowSec: ws + 300, voidReason: voided ? "downtime" : null });
    if (voided) return;
    const result = settleFromFills({ shares: 20, notional: 20, fills, triggers, windowStartMs: ws * 1000 }, winner);
    store.settleMarket(db, cid, winner, [{ variant: "stop10_keep", result }], ws + 400);
  }
  function seedTiming(db: ReturnType<typeof openDb>) {
    settleOne(db, 0, "up", [["down", 10]], ["down"]); // 打在输方 → 第 1 桶,+1.874
    settleOne(db, 1, "up", [["up", 45]], ["up"]); // 打在赢方且卖出 = 反转 → 第 2 桶,−18.126
    settleOne(db, 2, "up", [["up", 50], ["down", 250]], ["up"]); // 两边触发、赢方卖出、输方未成交:仍是反转 → 第 2 桶
    settleOne(db, 3, "up", [["down", 100], ["up", 280]], ["down"]); // 两边触发、只有输方卖出:盈利 → 第 4 桶
    settleOne(db, 4, "down", [["down", 299.5]], []); // 打在赢方但未成交:不计反转 → 末桶,0
    settleOne(db, 5, "up", [["down", 10]], ["down"], true); // 剔除:不进分布
    settleOne(db, 6, "up", [], []); // 未触发:不进分布
  }
  const q = (qs: string) => parseUpdownQuery(new URLSearchParams(qs), { includeControlAllowed: false });

  it("查询同时带 coin 与 duration 才给 10 桶;只缺一个或都不带 → null", () => {
    const db = openDb(":memory:");
    seedTiming(db);
    const now = T0 + 3000;
    expect(buildUpdownView(db, q(""), DEFAULT_UPDOWN_SETTINGS, now).triggerTiming).toBeNull();
    expect(buildUpdownView(db, q("coin=btc"), DEFAULT_UPDOWN_SETTINGS, now).triggerTiming).toBeNull();
    expect(buildUpdownView(db, q("duration=5m"), DEFAULT_UPDOWN_SETTINGS, now).triggerTiming).toBeNull();
    const b = buildUpdownView(db, q("coin=btc&duration=5m"), DEFAULT_UPDOWN_SETTINGS, now).triggerTiming!;
    expect(b).toHaveLength(10);
    expect(b.map((x) => x.n)).toEqual([1, 2, 0, 1, 0, 0, 0, 0, 0, 1]);
    expect(b[0]).toMatchObject({ from: 0, to: 30, loserStopped: 1, reversals: 0 });
    expect(b[1]).toMatchObject({ from: 30, to: 60, winnerStopped: 1, bothStopped: 1, reversals: 2, reversalRate: 1 });
    expect(b[3]).toMatchObject({ bothStopped: 1, reversals: 0 });
    expect(b[9]).toMatchObject({ from: 270, to: 300, winnerStopped: 1, reversals: 0, pnlNet: 0 });
    expect(b[1].pnlNet).toBeCloseTo(-36.252, 9);
    // 别的币种 / 周期没有轮:10 个空桶
    expect(buildUpdownView(db, q("coin=eth&duration=5m"), DEFAULT_UPDOWN_SETTINGS, now).triggerTiming!.every((x) => x.n === 0)).toBe(true);
    db.close();
  });

  it("与同一份视图的战绩全景对得上:Σn = 触发轮数、Σ反转 = reversals、Σ净盈亏 = pnlNet;不受轮明细的结局 / 状态 / 标记筛选与分页影响", () => {
    const db = openDb(":memory:");
    seedTiming(db);
    const view = buildUpdownView(db, q("coin=btc&duration=5m&scenario=loser_stopped&status=void&flag=partial&page=3&pageSize=1"), DEFAULT_UPDOWN_SETTINGS, T0 + 3000);
    const cell = view.cells.find((c) => c.coin === "btc" && c.duration === "5m")!;
    const b = view.triggerTiming!;
    expect(cell).toMatchObject({ n: 6, nTrigger: 5, reversals: 2 });
    expect(b.reduce((a, x) => a + x.n, 0)).toBe(cell.nTrigger);
    expect(b.reduce((a, x) => a + x.reversals, 0)).toBe(cell.reversals);
    expect(b.reduce((a, x) => a + x.pnlNet, 0)).toBeCloseTo(cell.pnlNet, 9);
    db.close();
  });

  it("时间窗按 UTC 日对齐(同日汇总):days 起点落在窗口当天中午时,轮明细已不含这些轮,分布与战绩全景仍含", () => {
    const db = openDb(":memory:");
    seedTiming(db); // 全在 T0(UTC 08:00)起的半小时内
    // days=1、now = 次日 10:00 → since = 当天 10:00:按秒截的轮明细一轮不剩,按日对齐的日汇总整天都在
    const view = buildUpdownView(db, q("coin=btc&duration=5m&days=1"), DEFAULT_UPDOWN_SETTINGS, T0 + 86_400 + 7_200);
    expect(view.cycles.total).toBe(0);
    const cell = view.cells.find((c) => c.coin === "btc" && c.duration === "5m")!;
    expect(view.triggerTiming!.reduce((a, x) => a + x.n, 0)).toBe(cell.nTrigger);
    expect(cell.nTrigger).toBe(5);
    db.close();
  });

  it("只取所查变体、且只在 allowedCodes 内:改写过 variant 的匿名查询拿不到对照组的轮", () => {
    const db = openDb(":memory:");
    store.upsertMarket(db, {
      conditionId: "0xp1", slug: "btc-updown-5m-1800000000", coin: "btc", duration: "5m",
      windowStart: T0, windowEnd: T0 + 300, upToken: "pu", downToken: "pd", feesEnabled: true, feeSchedule: null,
    }, T0 - 100);
    store.openCycles(db, store.getMarket(db, "0xp1")!, POOL, 20, T0);
    const triggers = [{ side: "down" as const, tsMs: (T0 + 10) * 1000 }];
    for (const v of POOL) store.saveCycleProgress(db, "0xp1", v.code, [], triggers);
    store.endMarket(db, "0xp1", { pathJson: null, msgCount: 1, downtimeSec: 0, nowSec: T0 + 300, voidReason: null });
    const result = settleFromFills({ shares: 20, notional: 20, fills: [], triggers, windowStartMs: T0 * 1000 }, "up");
    store.settleMarket(db, "0xp1", "up", POOL.map((v) => ({ variant: v.code, result })), T0 + 400);
    const anon = parseUpdownQuery(new URLSearchParams("coin=btc&duration=5m"), { includeControlAllowed: false, variants: POOL });
    const total = (qq: typeof anon) => buildUpdownView(db, qq, DEFAULT_UPDOWN_SETTINGS, T0 + 500).triggerTiming!.reduce((a, x) => a + x.n, 0);
    expect(total(anon)).toBe(1);
    expect(total({ ...anon, variant: "stop10_cancel" })).toBe(0);
    const admin = parseUpdownQuery(new URLSearchParams("coin=btc&duration=5m&variant=stop10_cancel&control=1"), { includeControlAllowed: true, variants: POOL });
    expect(total(admin)).toBe(1);
    db.close();
  });
});

describe("轮明细导出(parseCyclesExportQuery / listCyclesForExport)", () => {
  const exportQuery = (qs: string, includeControlAllowed = false) =>
    parseCyclesExportQuery(new URLSearchParams(qs), { includeControlAllowed, variants: POOL });

  it("默认:全部可见变体、币种 / 周期不限、状态 all、30 天;带 variant 只导这一个(不可见回落主变体,空串当没带)", () => {
    expect(exportQuery("")).toEqual({ codes: ["stop10_keep"], coin: null, duration: null, status: "all", days: 30 });
    expect(exportQuery("control=1", true).codes).toEqual(["stop10_keep", "stop10_cancel"]);
    expect(exportQuery("variant=stop10_cancel&control=1", true).codes).toEqual(["stop10_cancel"]);
    expect(exportQuery("variant=stop10_cancel").codes).toEqual(["stop10_keep"]); // 未授权:回落主变体,同 /api/updown
    expect(exportQuery("variant=&control=1", true).codes).toEqual(["stop10_keep", "stop10_cancel"]);
    expect(exportQuery("coin=BTC&duration=15m&status=settled&days=999")).toMatchObject({ coin: "btc", duration: "15m", status: "settled", days: 365 });
    expect(exportQuery("status=void&days=0").status).toBe("void");
    expect(exportQuery("status=armed&duration=7m").status).toBe("all");
    expect(exportQuery("days=0").days).toBe(1);
  });

  it("按变体集合 / 币种 / 周期 / 状态 / since 过滤;状态 all = 已结算 + 剔除(进行中的轮不导);新的在前;超过上限截断并标 truncated", () => {
    const db = openDb(":memory:");
    const mk = (cid: string, coin: string, duration: "5m" | "15m", ws: number) => {
      store.upsertMarket(db, {
        conditionId: cid, slug: `${coin}-updown-${duration}-${ws}`, coin, duration, windowStart: ws,
        windowEnd: ws + (duration === "5m" ? 300 : 900), upToken: `${cid}u`, downToken: `${cid}d`, feesEnabled: true, feeSchedule: null,
      }, ws - 100);
      store.openCycles(db, store.getMarket(db, cid)!, POOL, 20, ws);
    };
    const noTrigger = { fills: [], triggers: [], upSold: 0, downSold: 0, proceeds: 0, feeUsd: 0, slippageUsd: 0, redeemUsd: 20, pnlGross: 0, pnlNet: 0, scenario: "no_trigger" as const, flags: [] };
    const settle = (cid: string, ws: number) => {
      store.endMarket(db, cid, { pathJson: null, msgCount: 1, downtimeSec: 0, nowSec: ws + 300, voidReason: null });
      store.settleMarket(db, cid, "up", POOL.map((v) => ({ variant: v.code, result: noTrigger })), ws + 400);
    };
    mk("0xa", "btc", "5m", T0); settle("0xa", T0);
    mk("0xb", "btc", "5m", T0 + 300); settle("0xb", T0 + 300);
    mk("0xc", "eth", "15m", T0 + 900);
    store.endMarket(db, "0xc", { pathJson: null, msgCount: 1, downtimeSec: 30, nowSec: T0 + 1800, voidReason: "downtime" });
    mk("0xd", "btc", "5m", T0 + 1200); // 还挂着(armed):不导
    const keys = (r: { rows: { conditionId: string; variant: string }[] }) => r.rows.map((c) => `${c.conditionId}:${c.variant}`);

    const all = listCyclesForExport(db, exportQuery(""), 0);
    expect(keys(all)).toEqual(["0xc:stop10_keep", "0xb:stop10_keep", "0xa:stop10_keep"]);
    expect(all.truncated).toBe(false);
    expect(keys(listCyclesForExport(db, exportQuery("control=1", true), 0))).toEqual([
      "0xc:stop10_cancel", "0xc:stop10_keep", "0xb:stop10_cancel", "0xb:stop10_keep", "0xa:stop10_cancel", "0xa:stop10_keep",
    ]);
    expect(keys(listCyclesForExport(db, exportQuery("coin=btc&duration=5m"), 0))).toEqual(["0xb:stop10_keep", "0xa:stop10_keep"]);
    expect(keys(listCyclesForExport(db, exportQuery("status=void"), 0))).toEqual(["0xc:stop10_keep"]);
    expect(keys(listCyclesForExport(db, exportQuery("status=settled"), 0))).toEqual(["0xb:stop10_keep", "0xa:stop10_keep"]);
    expect(keys(listCyclesForExport(db, exportQuery(""), T0 + 300))).toEqual(["0xc:stop10_keep", "0xb:stop10_keep"]);
    // 改写成不可见的码:查询层兜底只认 codes(由 allowedCodes 推出)
    expect(keys(listCyclesForExport(db, { ...exportQuery(""), codes: [] }, 0))).toEqual([]);
    const capped = listCyclesForExport(db, exportQuery(""), 0, 2);
    expect(keys(capped)).toEqual(["0xc:stop10_keep", "0xb:stop10_keep"]);
    expect(capped.truncated).toBe(true);
    // 行里带 CycleView 全部字段(含 slug / winner / triggerOffsetSec),供 buildCyclesCsv 直接用
    expect(all.rows[1]).toMatchObject({ slug: "btc-updown-5m-1800000300", winner: "up", status: "settled", triggerOffsetSec: null });
    db.close();
  });
});

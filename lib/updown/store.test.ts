import Database from "better-sqlite3";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { openDb } from "../db";
import type { CycleResult } from "./cycle";
import type { DiscoveredMarket } from "./discovery";
import { initializeUpdownSchema } from "./schema";
import * as store from "./store";
import type { Fill, Side } from "./types";
import { VARIANTS as ALL_VARIANTS } from "./variants";

// 这些测试管的是存取机制,一个市场一轮:只开主组(100 毫秒对照组的并排在 loop.test.ts 里测)。
const VARIANTS = ALL_VARIANTS.filter((v) => v.primary);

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
  it("upsertMarket 幂等;feeInfoOf 还原费率;getMarketBySlug 按 slug 取行", () => {
    const db = openDb(":memory:");
    expect(store.upsertMarket(db, market(), 1)).toBe(true);
    expect(store.upsertMarket(db, market(), 2)).toBe(false);
    store.upsertMarket(db, market({ conditionId: "0xc3", slug: "btc-updown-5m-1800000300", windowStart: T0 + 300, windowEnd: T0 + 600, upToken: "up3", downToken: "down3" }), 1);
    const row = store.getMarket(db, "0xc1")!;
    expect(row.status).toBe("upcoming");
    expect(store.feeInfoOf(row)).toEqual({ feesEnabled: true, schedule: { exponent: 1, rate: 0.07, takerOnly: true, rebateRate: 0.2 } });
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

  it("endMarket 把路径 JSON 以 gzip 落 path_gz:gzip 魔数、比原文小、解压后与原文逐字节相同;pathJson 为 null 不存", () => {
    const db = openDb(":memory:");
    store.upsertMarket(db, market(), 1);
    store.upsertMarket(db, market({ conditionId: "0xc2", slug: "eth-updown-5m-1800000000", coin: "eth", upToken: "up2", downToken: "down2" }), 1);
    for (const cid of ["0xc1", "0xc2"]) store.openCycles(db, store.getMarket(db, cid)!, VARIANTS, 20, T0);
    const side = (base: number) => ({
      bb: Array.from({ length: 300 }, (_, i) => base + (i % 7)),
      ba: Array.from({ length: 300 }, (_, i) => base + 10 + (i % 5)),
      lt: Array.from({ length: 300 }, (_, i) => (i < 20 ? null : base + 5)),
    });
    const path = {
      v: 1, t0: T0, n: 300, up: side(880), down: side(90),
      ladders: [{ t: T0 + 200, side: "down", bids: [[100, 798.4], [90, 644.9], [80, 12.5]] }],
    };
    const json = JSON.stringify(path);
    store.endMarket(db, "0xc1", { pathJson: json, msgCount: 9, downtimeSec: 0, nowSec: T0 + 315, voidReason: null });
    store.endMarket(db, "0xc2", { pathJson: null, msgCount: 0, downtimeSec: 0, nowSec: T0 + 315, voidReason: null });
    const gz = store.getMarket(db, "0xc1")!.path_gz!;
    expect(Buffer.isBuffer(gz)).toBe(true);
    expect([gz[0], gz[1]]).toEqual([0x1f, 0x8b]);
    expect(gz.length).toBeLessThan(Buffer.byteLength(json));
    expect(gunzipSync(gz).toString("utf8")).toBe(json);
    expect(store.getMarket(db, "0xc2")!.path_gz).toBeNull();
    db.close();
  });

  it("markStuck 只动 ended;pruneRetention 删路径与到期轮,日汇总不动", () => {
    const db = openDb(":memory:");
    store.upsertMarket(db, market(), 1);
    store.openCycles(db, store.getMarket(db, "0xc1")!, VARIANTS, 20, T0);
    store.endMarket(db, "0xc1", { pathJson: "{}", msgCount: 1, downtimeSec: 0, nowSec: T0 + 300, voidReason: null });
    store.markStuck(db, "0xc1");
    expect(store.getMarket(db, "0xc1")!.status).toBe("stuck");
    expect(store.getMarket(db, "0xc1")!.path_gz).not.toBeNull();
    expect(store.pruneRetention(db, T0 + 300 + 13 * 86_400, { path: 14, cycle: 90 })).toMatchObject({ paths: 0 });
    expect(store.getMarket(db, "0xc1")!.path_gz).not.toBeNull(); // 未到期的路径不动
    const r = store.pruneRetention(db, T0 + 300 + 15 * 86_400, { path: 14, cycle: 90 });
    expect(r).toMatchObject({ paths: 1, cycles: 0, markets: 0 });
    expect(store.getMarket(db, "0xc1")!.path_gz).toBeNull();
    const r2 = store.pruneRetention(db, T0 + 300 + 91 * 86_400, { path: 14, cycle: 90 });
    expect(r2).toMatchObject({ cycles: 1, markets: 1 });
    db.close();
  });

  it("会话行与录制器状态往返(含所属市场、最近一次断线、录制器的 errors / skipped 计数;新开的行计数为 0、last_close 为空)", () => {
    const db = openDb(":memory:");
    const id = store.openSessionRow(db, { conditionId: "0xc1", windowStart: T0, openedAt: T0 - 25, assets: 2 });
    expect(db.prepare("SELECT condition_id, window_start, assets, errors, skipped, last_close FROM updown_sessions WHERE id=?").get(id)).toEqual({
      condition_id: "0xc1", window_start: T0, assets: 2, errors: 0, skipped: 0, last_close: null,
    });
    store.closeSessionRow(db, id, { closedAt: T0 + 315, msgs: 1234, reconnects: 1, downtimeMs: 800, errors: 7, skipped: 15_000, error: null, lastClose: "1013 slow consumer" });
    expect(db.prepare("SELECT msgs, reconnects, downtime_ms, errors, skipped, last_close FROM updown_sessions WHERE id=?").get(id)).toEqual({
      msgs: 1234, reconnects: 1, downtime_ms: 800, errors: 7, skipped: 15_000, last_close: "1013 slow consumer",
    });
    // 整段没断过线的连接:last_close 落 NULL
    const clean = store.openSessionRow(db, { conditionId: "0xc2", windowStart: T0, openedAt: T0 - 25, assets: 2 });
    store.closeSessionRow(db, clean, { closedAt: T0 + 315, msgs: 99, reconnects: 0, downtimeMs: 0, errors: 0, skipped: 0, error: null, lastClose: null });
    expect(db.prepare("SELECT condition_id, last_close FROM updown_sessions WHERE id=?").get(clean)).toEqual({ condition_id: "0xc2", last_close: null });
    expect(store.getRecorderStatus(db)).toBeNull();
    const s: store.RecorderStatus = { enabled: true, updatedAt: T0, lastTickSec: T0, sessions: [], liveMarkets: 16, pendingSettlement: 0, msgsPerSec: 123 };
    store.setRecorderStatus(db, s);
    expect(store.getRecorderStatus(db)).toEqual(s);
    db.close();
  });

  it("lastCloseText:录制器的最近一次断线 → 「<code> <reason>」;判死(code 为 null)写 -,空 reason 写 -,从没断过为 null", () => {
    expect(store.lastCloseText({ code: 1013, reason: "slow consumer: send buffer full" })).toBe("1013 slow consumer: send buffer full");
    expect(store.lastCloseText({ code: null, reason: "silent" })).toBe("- silent");
    expect(store.lastCloseText({ code: 1006, reason: "" })).toBe("1006 -");
    expect(store.lastCloseText(null)).toBeNull();
  });

  it("closeStaleSessions 只收尾 closed_at 为空的行:写入关闭时刻与原因、计数与 last_close 不动;正常关闭过的行原样不动", () => {
    const db = openDb(":memory:");
    const done = store.openSessionRow(db, { conditionId: "0xc1", windowStart: T0, openedAt: T0 - 25, assets: 2 });
    const stale = store.openSessionRow(db, { conditionId: "0xc3", windowStart: T0 + 300, openedAt: T0 + 275, assets: 2 });
    store.closeSessionRow(db, done, { closedAt: T0 + 315, msgs: 1234, reconnects: 1, downtimeMs: 800, errors: 0, skipped: 0, error: null, lastClose: "- silent" });
    const row = (id: number) =>
      db.prepare("SELECT condition_id, window_start, opened_at, closed_at, assets, msgs, reconnects, downtime_ms, error, last_close FROM updown_sessions WHERE id = ?").get(id);
    const doneBefore = row(done);
    expect(doneBefore).toEqual({ condition_id: "0xc1", window_start: T0, opened_at: T0 - 25, closed_at: T0 + 315, assets: 2, msgs: 1234, reconnects: 1, downtime_ms: 800, error: null, last_close: "- silent" });
    expect(store.closeStaleSessions(db, T0 + 1000, "engine_restart")).toBe(1);
    expect(row(stale)).toEqual({ condition_id: "0xc3", window_start: T0 + 300, opened_at: T0 + 275, closed_at: T0 + 1000, assets: 2, msgs: 0, reconnects: 0, downtime_ms: 0, error: "engine_restart", last_close: null });
    expect(row(done)).toEqual(doneBefore);
    // 没有遗留行了:再扫一次什么都不动
    expect(store.closeStaleSessions(db, T0 + 2000, "engine_restart")).toBe(0);
    expect(row(stale)).toMatchObject({ closed_at: T0 + 1000 });
    db.close();
  });
});

const fill = (side: Side, over: Partial<Fill> = {}): Fill => ({
  side,
  trigger_ts_ms: (T0 + 100) * 1000,
  trigger_bid: 0.1,
  exec_ts_ms: (T0 + 100) * 1000,
  exec_bid: 0.1,
  spread: 0.01,
  depth_at_bid: 500,
  shares_sold: 20,
  avg_price: 0.1,
  proceeds: 2,
  fee: 0.126,
  slippage_usd: 0,
  levels: 1,
  partial: false,
  ...over,
});

/** 单市场、主变体单轮结算后,取该变体日汇总的计数与求和列。 */
function settleOneDaily(r: CycleResult, winner: Side = "up"): Record<string, number> {
  const db = openDb(":memory:");
  store.upsertMarket(db, market(), 1);
  store.openCycles(db, store.getMarket(db, "0xc1")!, VARIANTS, 20, T0);
  store.endMarket(db, "0xc1", { pathJson: null, msgCount: 0, downtimeSec: 0, nowSec: T0 + 300, voidReason: null });
  expect(store.settleMarket(db, "0xc1", winner, [{ variant: "stop10_keep", result: r }], T0 + 400)).toBe(1);
  const d = db
    .prepare(
      "SELECT n, n_loser_stopped, n_winner_stopped, n_both_stopped, n_unfilled_loss, n_win, win_sum, n_loss, loss_sum FROM updown_daily WHERE variant = 'stop10_keep'",
    )
    .get() as Record<string, number>;
  db.close();
  return d;
}

describe("updown store:结算经济口径按赢方是否卖出,结局计数仍按标签", () => {
  it("both_stopped:赢方卖出 20 股、输方未成交 → 记一次亏损,不计 n_unfilled_loss", () => {
    const d = settleOneDaily(
      result({
        fills: [fill("up")],
        triggers: [{ side: "up", tsMs: (T0 + 100) * 1000 }, { side: "down", tsMs: (T0 + 250) * 1000 }],
        upSold: 20,
        downSold: 0,
        redeemUsd: 0,
        pnlGross: -18,
        pnlNet: -18.126,
        scenario: "both_stopped",
        flags: ["unfilled"],
      }),
    );
    expect(d).toMatchObject({ n: 1, n_both_stopped: 1, n_loss: 1, n_unfilled_loss: 0, n_win: 0 });
    expect(d.loss_sum).toBeCloseTo(-18.126, 9);
  });

  it("winner_stopped:赢方始终未成交 → 不记盈也不记亏,计 n_unfilled_loss", () => {
    const d = settleOneDaily(
      result({
        fills: [],
        triggers: [{ side: "up", tsMs: (T0 + 100) * 1000 }],
        upSold: 0,
        downSold: 0,
        proceeds: 0,
        feeUsd: 0,
        redeemUsd: 20,
        pnlGross: 0,
        pnlNet: 0,
        scenario: "winner_stopped",
        flags: ["unfilled"],
      }),
    );
    expect(d).toMatchObject({ n: 1, n_winner_stopped: 1, n_loss: 0, n_win: 0, n_unfilled_loss: 1, loss_sum: 0 });
  });

  it("both_stopped:只有输方卖出 → 记一次盈利并计 n_unfilled_loss;n_loser_stopped 按标签不加", () => {
    const d = settleOneDaily(
      result({
        fills: [fill("down")],
        triggers: [{ side: "down", tsMs: (T0 + 100) * 1000 }, { side: "up", tsMs: (T0 + 250) * 1000 }],
        upSold: 0,
        downSold: 20,
        scenario: "both_stopped",
        flags: ["unfilled"],
      }),
    );
    expect(d).toMatchObject({ n: 1, n_both_stopped: 1, n_loser_stopped: 0, n_win: 1, n_loss: 0, n_unfilled_loss: 1 });
    expect(d.win_sum).toBeCloseTo(1.874, 9);
  });
});

describe("updown store:pruneRetention 连带 market_meta", () => {
  /** 一个已结算的旧市场(T0 窗口)+ 一个已结算的年轻市场(T0 + 1 天),各自在 market_meta 有一行 closed 缓存;再加一行非 updown 的缓存。 */
  function seedTwo() {
    const db = openDb(":memory:");
    const young = market({ conditionId: "0xc2", slug: "eth-updown-5m-1800086400", coin: "eth", windowStart: T0 + 86_400, windowEnd: T0 + 86_700, upToken: "up2", downToken: "down2" });
    for (const m of [market(), young]) {
      store.upsertMarket(db, m, 1);
      store.openCycles(db, store.getMarket(db, m.conditionId)!, VARIANTS, 20, m.windowStart);
      store.endMarket(db, m.conditionId, { pathJson: "{}", msgCount: 1, downtimeSec: 0, nowSec: m.windowEnd + 15, voidReason: null });
      store.settleMarket(db, m.conditionId, "up", [{ variant: "stop10_keep", result: result() }], m.windowEnd + 100);
    }
    const meta = db.prepare("INSERT INTO market_meta (condition_id, meta_json, fetched_at) VALUES (?, ?, ?)");
    meta.run("0xc1", '{"closed":true}', T0 + 400);
    meta.run("0xc2", '{"closed":true}', T0 + 86_800);
    meta.run("0xfollow", '{"closed":true}', T0); // 跟单引擎等别的读者的缓存行,与 updown 无关
    return db;
  }
  const metaIds = (db: ReturnType<typeof openDb>) =>
    (db.prepare("SELECT condition_id FROM market_meta ORDER BY condition_id").all() as { condition_id: string }[]).map((r) => r.condition_id);
  // 旧市场 window_end = T0+300 < now − 90 天 = T0+301 → 到期;年轻市场(T0+86_700)没到期
  const NOW = T0 + 300 + 90 * 86_400 + 1;

  it("到期市场带走它的 market_meta 行;年轻市场的留着;非 updown 的 condition_id 不碰;删除数进返回值", () => {
    const db = seedTwo();
    const r = store.pruneRetention(db, NOW, { path: 7, cycle: 90 });
    expect(r).toEqual({ paths: 2, cycles: 1, markets: 1, metas: 1, sessions: 0 });
    expect(metaIds(db)).toEqual(["0xc2", "0xfollow"]);
    expect(store.getMarket(db, "0xc1")).toBeNull();
    expect(store.getMarket(db, "0xc2")).not.toBeNull();
    // 再跑一次:没有可删的了
    expect(store.pruneRetention(db, NOW, { path: 7, cycle: 90 })).toEqual({ paths: 0, cycles: 0, markets: 0, metas: 0, sessions: 0 });
    db.close();
  });

  it("被告警 payload.conditionId 引用的 market_meta 行不删(channelScorecard / seo.ts 直接读表、不会重拉);没被引用的照删;坏 payload 不让裁剪抛错", () => {
    const db = seedTwo();
    // 再来一个同样到期、没有任何告警引用的旧市场
    const other = market({ conditionId: "0xc5", slug: "doge-updown-5m-1800000000", coin: "doge", upToken: "up5", downToken: "down5" });
    store.upsertMarket(db, other, 1);
    store.openCycles(db, store.getMarket(db, "0xc5")!, VARIANTS, 20, T0);
    store.endMarket(db, "0xc5", { pathJson: null, msgCount: 1, downtimeSec: 0, nowSec: T0 + 315, voidReason: null });
    store.settleMarket(db, "0xc5", "up", [{ variant: "stop10_keep", result: result() }], T0 + 400);
    db.prepare("INSERT INTO market_meta (condition_id, meta_json, fetched_at) VALUES ('0xc5', '{\"closed\":true}', ?)").run(T0 + 400);
    const alert = db.prepare("INSERT INTO alerts (type, dedup_key, payload, created_at) VALUES (?, ?, ?, ?)");
    alert.run("large", "k1", JSON.stringify({ conditionId: "0xc1", usd: 50_000 }), T0 + 100); // 引用旧市场 0xc1
    alert.run("smart", "k2", "not json", T0 + 100); // 坏 payload:json_extract 会抛 malformed JSON
    alert.run("consensus", "k3", JSON.stringify({ title: "no condition id" }), T0 + 100); // 没有 conditionId

    const r = store.pruneRetention(db, NOW, { path: 7, cycle: 90 });
    expect(r).toMatchObject({ markets: 2, metas: 1 }); // 0xc1 与 0xc5 都到期,但只删 0xc5 的 meta
    expect(metaIds(db)).toEqual(["0xc1", "0xc2", "0xfollow"]);
    expect(store.getMarket(db, "0xc1")).toBeNull(); // 市场行照删,只保留它的 meta 缓存
    db.close();
  });

  it("整次裁剪在一个事务里:最后一步失败则前面的删除全部回滚", () => {
    const db = seedTwo();
    db.exec("DROP TABLE updown_sessions"); // 让最后一条 DELETE 抛错
    expect(() => store.pruneRetention(db, NOW, { path: 7, cycle: 90 })).toThrow();
    expect(store.getMarket(db, "0xc1")).not.toBeNull();
    expect(store.getMarket(db, "0xc1")!.path_gz).not.toBeNull();
    expect(store.listCyclesOf(db, "0xc1")).toHaveLength(1);
    expect(metaIds(db)).toEqual(["0xc1", "0xc2", "0xfollow"]);
    db.close();
  });
});

describe("updown store:绑定规则", () => {
  it("pruneRetention 不碰 updown_daily:原始行删光后日汇总行原样还在", () => {
    const db = openDb(":memory:");
    store.upsertMarket(db, market(), 1);
    store.openCycles(db, store.getMarket(db, "0xc1")!, VARIANTS, 20, T0);
    store.endMarket(db, "0xc1", { pathJson: "{}", msgCount: 1, downtimeSec: 0, nowSec: T0 + 300, voidReason: null });
    store.settleMarket(db, "0xc1", "up", [{ variant: "stop10_keep", result: result() }], T0 + 400);
    const daily = () => db.prepare("SELECT * FROM updown_daily").all();
    const before = daily();
    expect(before).toHaveLength(1);
    const r = store.pruneRetention(db, T0 + 10_000 * 86_400, { path: 1, cycle: 1 });
    expect(r).toMatchObject({ paths: 1, cycles: 1, markets: 1 });
    expect(daily()).toEqual(before);
    db.close();
  });

  it("endMarket(void) 调两次只记一次 n_void、不改写已结束的市场行;void 之后 settleMarket 返回 0、n 仍为 0", () => {
    const db = openDb(":memory:");
    store.upsertMarket(db, market(), 1);
    store.openCycles(db, store.getMarket(db, "0xc1")!, VARIANTS, 20, T0);
    store.endMarket(db, "0xc1", { pathJson: null, msgCount: 7, downtimeSec: 30, nowSec: T0 + 300, voidReason: "downtime" });
    store.endMarket(db, "0xc1", { pathJson: "{}", msgCount: 99, downtimeSec: 300, nowSec: T0 + 301, voidReason: "engine_restart" });
    const daily = () => db.prepare("SELECT n, n_void FROM updown_daily WHERE variant = 'stop10_keep'").get();
    expect(daily()).toEqual({ n: 0, n_void: 1 });
    expect(store.getMarket(db, "0xc1")).toMatchObject({ status: "ended", path_gz: null, msg_count: 7, downtime_sec: 30 });
    expect(store.listCyclesOf(db, "0xc1")[0]).toMatchObject({ status: "void", void_reason: "downtime" });
    expect(store.settleMarket(db, "0xc1", "up", [{ variant: "stop10_keep", result: result() }], T0 + 400)).toBe(0);
    expect(daily()).toEqual({ n: 0, n_void: 1 });
    db.close();
  });

  it("settleMarket 只结清 ended / stuck 市场:live 不动、stuck 可结清、重复调用不改写 winner / resolved_at", () => {
    const db = openDb(":memory:");
    store.upsertMarket(db, market(), 1);
    store.openCycles(db, store.getMarket(db, "0xc1")!, VARIANTS, 20, T0);
    store.setMarketLive(db, "0xc1");
    expect(store.settleMarket(db, "0xc1", "up", [{ variant: "stop10_keep", result: result() }], T0 + 100)).toBe(0);
    expect(store.getMarket(db, "0xc1")).toMatchObject({ status: "live", winner: null, resolved_at: null });
    store.endMarket(db, "0xc1", { pathJson: null, msgCount: 0, downtimeSec: 0, nowSec: T0 + 300, voidReason: null });
    store.markStuck(db, "0xc1");
    expect(store.settleMarket(db, "0xc1", "up", [{ variant: "stop10_keep", result: result() }], T0 + 400)).toBe(1);
    expect(store.getMarket(db, "0xc1")).toMatchObject({ status: "settled", winner: 0, resolved_at: T0 + 400 });
    expect(store.settleMarket(db, "0xc1", "down", [{ variant: "stop10_keep", result: result() }], T0 + 500)).toBe(0);
    expect(store.getMarket(db, "0xc1")).toMatchObject({ status: "settled", winner: 0, resolved_at: T0 + 400 });
    db.close();
  });

  it("录制器状态存于 config 表 updown_recorder_status:写入后表里可读,表里直写的也能读回", () => {
    const db = openDb(":memory:");
    const s: store.RecorderStatus = {
      enabled: true,
      updatedAt: T0,
      lastTickSec: T0,
      sessions: [{ windowStart: T0, connected: true, msgs: 5, reconnects: 0, lastMsgMs: T0 * 1000 }],
      liveMarkets: 2,
      pendingSettlement: 1,
      msgsPerSec: 9,
    };
    store.setRecorderStatus(db, s);
    const raw = db.prepare("SELECT value FROM config WHERE key = 'updown_recorder_status'").get() as { value: string };
    expect(JSON.parse(raw.value)).toEqual(s);
    const direct: store.RecorderStatus = { ...s, enabled: false, sessions: [], liveMarkets: 0 };
    db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES ('updown_recorder_status', ?)").run(JSON.stringify(direct));
    expect(store.getRecorderStatus(db)).toEqual(direct);
    db.close();
  });

  it("listSettleable / listStuck 只取结算循环读的列(不读 path_gz);countSettleable 与 listSettleable 同一谓词、只数不取行", () => {
    const db = openDb(":memory:");
    store.upsertMarket(db, market(), 1); // 0xc1:结束、有 ended 轮 → 待结算
    store.upsertMarket(db, market({ conditionId: "0xc2", slug: "eth-updown-5m-1800000000", coin: "eth", upToken: "up2", downToken: "down2" }), 1); // 全 void
    store.upsertMarket(db, market({ conditionId: "0xc3", slug: "sol-updown-5m-1800000000", coin: "sol", upToken: "up3", downToken: "down3" }), 1); // 还没结束
    store.upsertMarket(db, market({ conditionId: "0xc4", slug: "xrp-updown-5m-1800000300", coin: "xrp", windowStart: T0 + 300, windowEnd: T0 + 600, upToken: "up4", downToken: "down4" }), 1); // 晚一个窗口
    for (const cid of ["0xc1", "0xc2", "0xc3", "0xc4"]) store.openCycles(db, store.getMarket(db, cid)!, VARIANTS, 20, T0);
    store.endMarket(db, "0xc1", { pathJson: '{"v":1}', msgCount: 1, downtimeSec: 0, nowSec: T0 + 315, voidReason: null });
    store.endMarket(db, "0xc2", { pathJson: '{"v":1}', msgCount: 1, downtimeSec: 30, nowSec: T0 + 315, voidReason: "downtime" });
    store.endMarket(db, "0xc4", { pathJson: '{"v":1}', msgCount: 1, downtimeSec: 0, nowSec: T0 + 615, voidReason: null });
    // 只有这些列:path_gz 等大字段不在里面(toEqual 对多出的列会失败)
    expect(store.listSettleable(db, T0 + 330)).toEqual([
      { condition_id: "0xc1", slug: "btc-updown-5m-1800000000", coin: "btc", duration: "5m", window_start: T0, window_end: T0 + 300, status: "ended" },
    ]);
    expect(store.listSettleable(db, T0 + 630).map((r) => r.condition_id)).toEqual(["0xc1", "0xc4"]);
    for (const [before, n] of [[T0 + 299, 0], [T0 + 330, 1], [T0 + 630, 2]] as const) {
      expect(store.countSettleable(db, before)).toBe(n);
      expect(store.countSettleable(db, before)).toBe(store.listSettleable(db, before).length);
    }
    store.markStuck(db, "0xc4");
    expect(store.countSettleable(db, T0 + 630)).toBe(1); // stuck 不再算待结算
    expect(store.listStuck(db)).toEqual([
      { condition_id: "0xc4", slug: "xrp-updown-5m-1800000300", coin: "xrp", duration: "5m", window_start: T0 + 300, window_end: T0 + 600, status: "stuck" },
    ]);
    db.close();
  });

  it("listSettleable 只列还有 ended 轮的已结束市场;全 void 的走 listVoidOnly → closeVoidMarket(winner 留空、只收 ended、重复调用返回 false)", () => {
    const db = openDb(":memory:");
    store.upsertMarket(db, market(), 1);
    store.upsertMarket(db, market({ conditionId: "0xc2", slug: "eth-updown-5m-1800000000", coin: "eth", upToken: "up2", downToken: "down2" }), 1);
    store.upsertMarket(db, market({ conditionId: "0xc3", slug: "sol-updown-5m-1800000000", coin: "sol", upToken: "up3", downToken: "down3" }), 1);
    for (const cid of ["0xc1", "0xc2", "0xc3"]) store.openCycles(db, store.getMarket(db, cid)!, VARIANTS, 20, T0);
    store.endMarket(db, "0xc1", { pathJson: null, msgCount: 0, downtimeSec: 0, nowSec: T0 + 315, voidReason: null });
    store.endMarket(db, "0xc2", { pathJson: null, msgCount: 0, downtimeSec: 300, nowSec: T0 + 315, voidReason: "downtime" });
    // 0xc3 仍是 upcoming(未结束)
    expect(store.listSettleable(db, T0 + 330).map((m) => m.condition_id)).toEqual(["0xc1"]);
    expect(store.listVoidOnly(db, T0 + 330).map((m) => m.condition_id)).toEqual(["0xc2"]);
    expect(store.listVoidOnly(db, T0 + 299)).toEqual([]);
    expect(store.closeVoidMarket(db, "0xc3", T0 + 400)).toBe(false);
    expect(store.getMarket(db, "0xc3")?.status).toBe("upcoming");
    expect(store.closeVoidMarket(db, "0xc2", T0 + 400)).toBe(true);
    expect(store.getMarket(db, "0xc2")).toMatchObject({ status: "settled", winner: null, resolved_at: T0 + 400 });
    expect(store.listCyclesOf(db, "0xc2")[0]).toMatchObject({ status: "void", void_reason: "downtime" });
    expect(store.closeVoidMarket(db, "0xc2", T0 + 500)).toBe(false);
    expect(store.getMarket(db, "0xc2")?.resolved_at).toBe(T0 + 400);
    expect(store.listVoidOnly(db, T0 + 330)).toEqual([]);
    expect(db.prepare("SELECT n, n_void FROM updown_daily WHERE coin = 'eth'").get()).toEqual({ n: 0, n_void: 1 });
    store.settleMarket(db, "0xc1", "up", [{ variant: "stop10_keep", result: result() }], T0 + 400);
    expect(store.listSettleable(db, T0 + 330)).toEqual([]);
    db.close();
  });
});

describe("updown store:止损时点 trigger_offset_sec", () => {
  const ms = (sec: number) => Math.round((T0 + sec) * 1000);
  const offsetOf = (db: ReturnType<typeof openDb>, cid = "0xc1"): number | null =>
    (db.prepare("SELECT trigger_offset_sec AS o FROM updown_cycles WHERE condition_id = ? AND variant = 'stop10_keep'").get(cid) as { o: number | null }).o;
  /** 同一窗口不同币种的市场(各自一轮主变体),conditionId = 0xc<i>。 */
  const marketN = (i: number) =>
    market({ conditionId: `0xc${i}`, slug: `c${i}-updown-5m-1800000000`, coin: `c${i}`, upToken: `up${i}`, downToken: `down${i}` });

  it("saveCycleProgress 按首个触发写偏移(秒,3 位小数);没有触发写 NULL;不再 armed 的行不动", () => {
    const db = openDb(":memory:");
    store.upsertMarket(db, market(), 1);
    store.openCycles(db, store.getMarket(db, "0xc1")!, VARIANTS, 20, T0);
    expect(offsetOf(db)).toBeNull(); // 刚挂起
    store.saveCycleProgress(db, "0xc1", "stop10_keep", [], []);
    expect(offsetOf(db)).toBeNull();
    store.saveCycleProgress(db, "0xc1", "stop10_keep", [], [{ side: "down", tsMs: ms(261.321) }]);
    expect(offsetOf(db)).toBe(261.321);
    // 两边都触发:triggersOf 按时间升序落库,首个即最早
    store.saveCycleProgress(db, "0xc1", "stop10_keep", [], [{ side: "up", tsMs: ms(12.5) }, { side: "down", tsMs: ms(261.321) }]);
    expect(offsetOf(db)).toBe(12.5);
    store.endMarket(db, "0xc1", { pathJson: null, msgCount: 0, downtimeSec: 0, nowSec: T0 + 300, voidReason: null });
    store.saveCycleProgress(db, "0xc1", "stop10_keep", [], [{ side: "down", tsMs: ms(99) }]); // ended:不写
    expect(offsetOf(db)).toBe(12.5);
    db.close();
  });

  it("settleMarket 同步写偏移(与 saveCycleProgress 同一式子);未触发的轮结清为 NULL", () => {
    const db = openDb(":memory:");
    for (const i of [1, 2]) {
      store.upsertMarket(db, marketN(i), 1);
      store.openCycles(db, store.getMarket(db, `0xc${i}`)!, VARIANTS, 20, T0);
      store.endMarket(db, `0xc${i}`, { pathJson: null, msgCount: 0, downtimeSec: 0, nowSec: T0 + 300, voidReason: null });
    }
    store.settleMarket(db, "0xc1", "up", [{ variant: "stop10_keep", result: result({ triggers: [{ side: "down", tsMs: ms(200) }] }) }], T0 + 400);
    store.settleMarket(db, "0xc2", "up", [{ variant: "stop10_keep", result: result({ triggers: [], scenario: "no_trigger", downSold: 0 }) }], T0 + 400);
    expect(offsetOf(db, "0xc1")).toBe(200);
    expect(offsetOf(db, "0xc2")).toBeNull();
    db.close();
  });

  it("backfillTriggerOffsets:只补「有触发、偏移为空」的旧行并返回行数,再跑返回 0;坏 JSON / 缺 tsMs 的行跳过且不抛;已有偏移的行不改", () => {
    const db = openDb(":memory:");
    for (const i of [1, 2, 3, 4, 5, 6]) {
      store.upsertMarket(db, marketN(i), 1);
      store.openCycles(db, store.getMarket(db, `0xc${i}`)!, VARIANTS, 20, T0);
    }
    store.saveCycleProgress(db, "0xc1", "stop10_keep", [], [{ side: "down", tsMs: ms(261.321) }]);
    store.saveCycleProgress(db, "0xc2", "stop10_keep", [], [{ side: "up", tsMs: ms(0.999) }, { side: "down", tsMs: ms(250) }]);
    store.saveCycleProgress(db, "0xc3", "stop10_keep", [], [{ side: "up", tsMs: ms(42) }]);
    // 模拟加列之前写入的旧行:0xc1 / 0xc2 偏移为空;0xc3 已有偏移(故意写个不同的值,回填不能覆盖)
    db.prepare("UPDATE updown_cycles SET trigger_offset_sec = NULL WHERE condition_id IN ('0xc1', '0xc2')").run();
    db.prepare("UPDATE updown_cycles SET trigger_offset_sec = 41 WHERE condition_id = '0xc3'").run();
    db.prepare("UPDATE updown_cycles SET triggers_json = 'not json' WHERE condition_id = '0xc5'").run();
    db.prepare(`UPDATE updown_cycles SET triggers_json = '[{"side":"up"}]' WHERE condition_id = '0xc6'`).run();
    expect(store.backfillTriggerOffsets(db)).toBe(2);
    expect([1, 2, 3, 4, 5, 6].map((i) => offsetOf(db, `0xc${i}`))).toEqual([261.321, 0.999, 41, null, null, null]);
    expect(store.backfillTriggerOffsets(db)).toBe(0);
    db.close();
  });

  it("回填的只读探测与 UPDATE 都走部分索引 idx_updown_cycles_offset_backfill:每次 openDb 都会跑,无事可做时不能扫整表", () => {
    const db = openDb(":memory:");
    for (const sql of [store.BACKFILL_PROBE_SQL, store.BACKFILL_TRIGGER_OFFSETS_SQL]) {
      const plan = db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all() as { detail: string }[];
      expect(plan.map((p) => p.detail).join(" | ")).toContain("USING INDEX idx_updown_cycles_offset_backfill");
    }
    db.close();
  });

  it("稳态(没有待回填的行)只读、不拿写锁:另一连接正持有写事务时,回填与整个 initializeUpdownSchema 照样完成,不等 busy timeout、不抛 SQLITE_BUSY", () => {
    // 每个请求的 openDb 都跑 initializeUpdownSchema;UPDATE 哪怕 0 行也要 WAL 写锁,会与引擎的写事务互斥。
    const dir = mkdtempSync(join(tmpdir(), "updown-backfill-lock-"));
    const path = join(dir, "t.sqlite");
    const engine = openDb(path);
    store.upsertMarket(engine, market(), 1);
    store.openCycles(engine, store.getMarket(engine, "0xc1")!, VARIANTS, 20, T0);
    store.saveCycleProgress(engine, "0xc1", "stop10_keep", [], [{ side: "down", tsMs: ms(10) }]); // 偏移已同步写,没有旧行
    const probe = new Database(path, { timeout: 0 }); // 拿不到锁立刻报错,而不是等 5 秒
    engine.exec("BEGIN IMMEDIATE"); // 模拟引擎正持有写事务(WAL 写锁)
    try {
      expect(store.backfillTriggerOffsets(probe)).toBe(0);
      expect(() => initializeUpdownSchema(probe)).not.toThrow();
    } finally {
      engine.exec("ROLLBACK");
      engine.close();
      probe.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

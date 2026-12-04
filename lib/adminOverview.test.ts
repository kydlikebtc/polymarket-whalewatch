import { describe, it, expect } from "vitest";
import { openDb, type DB } from "./db";
import { recordStrategySignal } from "./strategySignals";
import { DIGEST_DAY_KEY, DIGEST_PREV_KEY } from "./signalDigest";
import {
  buildAdminSignalOverview,
  buildBusLedger,
  buildEventLedger,
  buildSmartLedger,
  setStrategyPush,
} from "./adminOverview";

// /manage 运营页的数据层:全部 13 档的推送开关态 + 台账/投递摘要 + 运维状态。
// 与 /record(公开,只含已发布)不同,这里是运营者视角:未放开的档也要看到,
// 才能决定「放开哪几档」。

const NOW = 1_000_000;

const idOf = (db: ReturnType<typeof openDb>, name: string): number =>
  (
    db.prepare("SELECT id FROM follow_strategies WHERE name = ?").get(name) as {
      id: number;
    }
  ).id;

const seed = (
  db: ReturnType<typeof openDb>,
  o: {
    strategy: string;
    cid: string;
    emittedAt?: number;
    channels?: { channel: string; status: string }[];
    settled?: { ts: number; pnl: number };
  },
) => {
  const sid = idOf(db, o.strategy);
  const id = recordStrategySignal(db, {
    strategyId: sid,
    positionId: null,
    conditionId: o.cid,
    outcome: "Yes",
    outcomeIndex: 0,
    asset: "tok",
    title: `T-${o.cid}`,
    slug: "s",
    eventSlug: "e",
    formationTs: (o.emittedAt ?? NOW) - 60,
    referencePrice: 0.6,
    walletCount: 1,
    totalNetUsd: 52_000,
    entryPrice: 0.63,
    sizeUsd: 500,
    emittedAt: o.emittedAt ?? NOW,
  });
  if (id == null) throw new Error("seed 冲突");
  for (const c of o.channels ?? []) {
    db.prepare(
      "INSERT INTO signal_deliveries (signal_id, event, channel, delivered_at, status) VALUES (?, 'entry', ?, ?, ?)",
    ).run(id, c.channel, (o.emittedAt ?? NOW) + 5, c.status);
  }
  if (o.settled) {
    db.prepare(
      "UPDATE strategy_signals SET settled=1, settled_ts=?, exit_price=1, won=?, realized_pnl=? WHERE id=?",
    ).run(o.settled.ts, o.settled.pnl > 0 ? 1 : 0, o.settled.pnl, id);
  }
  return id;
};

describe("setStrategyPush", () => {
  it("开/关落库并返回 true;未知 id 返回 false", () => {
    const db = openDb(":memory:");
    const id = idOf(db, "巨鲸");
    expect(setStrategyPush(db, id, true)).toBe(true);
    expect(
      (
        db
          .prepare("SELECT push_enabled FROM follow_strategies WHERE id = ?")
          .get(id) as { push_enabled: number }
      ).push_enabled,
    ).toBe(1);
    expect(setStrategyPush(db, id, false)).toBe(true);
    expect(setStrategyPush(db, 9999, true)).toBe(false);
    db.close();
  });
});

describe("buildAdminSignalOverview", () => {
  it("列出全部档位(含未放开),带 pushEnabled/source/信号计数/投递计数", () => {
    const db = openDb(":memory:");
    const whaleId = idOf(db, "巨鲸");
    setStrategyPush(db, whaleId, true);
    seed(db, {
      strategy: "巨鲸",
      cid: "c1",
      channels: [
        { channel: "tg_paid", status: "sent" },
        { channel: "tg_public", status: "sent" },
      ],
    });
    seed(db, {
      strategy: "巨鲸",
      cid: "c2",
      emittedAt: NOW - 2 * 86_400, // 24h 窗口之外
      channels: [{ channel: "tg_paid", status: "sent" }],
    });
    seed(db, { strategy: "保守", cid: "c3" });
    const o = buildAdminSignalOverview(db, { nowSec: NOW });
    // 档位总数随种子版本演进(v3=13 档、v4=19 档含反向对照)—— 断言「与库内
    // 实际条数一致」而非钉死数字,否则每次扩档都要来改这行。
    const seeded = (
      db.prepare("SELECT COUNT(*) AS n FROM follow_strategies").get() as {
        n: number;
      }
    ).n;
    expect(o.strategies).toHaveLength(seeded);
    const whale = o.strategies.find((s) => s.name === "巨鲸")!;
    expect(whale.pushEnabled).toBe(true);
    expect(whale.source).toBe("heavy");
    expect(whale.signals.total).toBe(2);
    expect(whale.signals.last24h).toBe(1);
    expect(whale.signals.lastEmittedAt).toBe(NOW);
    expect(whale.deliveries.sentPaid).toBe(2);
    expect(whale.deliveries.sentPublic).toBe(1);
    const conservative = o.strategies.find((s) => s.name === "保守")!;
    expect(conservative.pushEnabled).toBe(false);
    expect(conservative.signals.total).toBe(1);
    expect(conservative.deliveries.sentPaid).toBe(0);
    db.close();
  });

  it("recent:最近信号新在前,带每通道投递状态与结算态", () => {
    const db = openDb(":memory:");
    seed(db, {
      strategy: "巨鲸",
      cid: "old",
      emittedAt: NOW - 5000,
      channels: [{ channel: "tg_paid", status: "skipped_stale" }],
    });
    seed(db, {
      strategy: "精英共识",
      cid: "new",
      emittedAt: NOW - 100,
      channels: [{ channel: "tg_paid", status: "sent" }],
      settled: { ts: NOW - 50, pnl: 100 },
    });
    const o = buildAdminSignalOverview(db, { nowSec: NOW });
    expect(o.recent.map((r) => r.conditionId)).toEqual(["new", "old"]);
    const first = o.recent[0];
    expect(first.strategyName).toBe("精英共识");
    expect(first.settled).toBe(true);
    expect(first.won).toBe(true);
    expect(first.channels).toEqual([{ channel: "tg_paid", status: "sent" }]);
    expect(o.recent[1].channels[0].status).toBe("skipped_stale");
    db.close();
  });

  it("ops:digest/备份日/TG 健康三态透出(空库为 null/默认)", () => {
    const db = openDb(":memory:");
    const empty = buildAdminSignalOverview(db, { nowSec: NOW });
    expect(empty.ops.digest).toEqual({ day: null, tail: null });
    expect(empty.ops.backupDay).toBeNull();
    db.prepare("INSERT INTO config (key, value) VALUES (?, ?)").run(
      DIGEST_DAY_KEY,
      "2026-08-15",
    );
    db.prepare("INSERT INTO config (key, value) VALUES (?, ?)").run(
      DIGEST_PREV_KEY,
      "cd".repeat(32),
    );
    db.prepare("INSERT INTO config (key, value) VALUES (?, ?)").run(
      "db_backup_last_day",
      "2026-08-15",
    );
    const o = buildAdminSignalOverview(db, { nowSec: NOW });
    expect(o.ops.digest.day).toBe("2026-08-15");
    expect(o.ops.backupDay).toBe("2026-08-15");
    // 空库无发送记录:consecutiveSendFailures=0 且不 failing。
    expect(o.ops.tg?.failing ?? false).toBe(false);
    db.close();
  });

  it("ops 摘要:engineStartedAt/signalsLast24h/activeKeys(顶部状态条数据源)", () => {
    const db = openDb(":memory:");
    db.prepare("INSERT INTO config (key, value) VALUES (?, ?)").run(
      "engine_started_at",
      String(NOW - 3600),
    );
    seed(db, { strategy: "巨鲸", cid: "c1", emittedAt: NOW - 100 });
    seed(db, { strategy: "巨鲸", cid: "c2", emittedAt: NOW - 2 * 86_400 });
    db.prepare(
      "INSERT INTO api_keys (key_hash, label, tier, created_at) VALUES ('h1','a','delayed',1)",
    ).run();
    db.prepare(
      "INSERT INTO api_keys (key_hash, label, tier, created_at, revoked_at) VALUES ('h2','b','delayed',1,2)",
    ).run();
    const o = buildAdminSignalOverview(db, { nowSec: NOW });
    expect(o.ops.engineStartedAt).toBe(NOW - 3600);
    expect(o.ops.signalsLast24h).toBe(1);
    expect(o.ops.activeKeys).toBe(1);
    db.close();
  });

  it("ops.orderLag:近 24 小时进了合单的成交从发生到被抓到的延迟;没有成交是 n = 0,不是 0 秒", () => {
    const db = openDb(":memory:");
    expect(buildAdminSignalOverview(db, { nowSec: NOW }).ops.orderLag).toMatchObject({
      n: 0,
      p90: null,
    });
    const ins = db.prepare(
      `INSERT INTO order_fills (dedup_key, order_id, root_id, ts, usd, size, price, tx, caught_at)
       VALUES (?, 1, 1, ?, 5000, 10000, 0.5, 'tx', ?)`,
    );
    ins.run("k1", NOW - 600, NOW - 594);
    ins.run("k2", NOW - 300, NOW - 280);
    ins.run("k3", NOW - 90_000, NOW - 89_990); // 24 小时以前,不算
    expect(buildAdminSignalOverview(db, { nowSec: NOW }).ops.orderLag).toEqual({
      n: 2,
      p50: 6,
      p90: 20,
      max: 20,
      over: 1,
      overShare: 0.5,
      warnSec: 15,
    });
    db.close();
  });

  it("ops.skillPool:从未计算为 null;算过后带出人数与是否过期", () => {
    const db = openDb(":memory:");
    expect(
      buildAdminSignalOverview(db, { nowSec: 1000 }).ops.skillPool,
    ).toBeNull();
    db.prepare(
      "INSERT OR REPLACE INTO config (key, value) VALUES ('skill_pool_meta', ?)",
    ).run(
      JSON.stringify({
        day: "2026-09-23",
        computedAt: 1000,
        candidates: 40,
        eligible: 12,
      }),
    );
    const sp = buildAdminSignalOverview(db, { nowSec: 1060 }).ops.skillPool;
    expect(sp).toEqual({
      day: "2026-09-23",
      computedAt: 1000,
      candidates: 40,
      eligible: 12,
      stale: false,
    });
  });

  it("通道积压:与投递循环同口径 —— 到点未投计入,未到点/已过期/已投递不计", () => {
    const db = openDb(":memory:");
    const sid = idOf(db, "巨鲸");
    setStrategyPush(db, sid, true);
    // ① 到点未投:积压。
    seed(db, { strategy: "巨鲸", cid: "due", emittedAt: NOW - 100 });
    // ② 已投:不计。
    seed(db, {
      strategy: "巨鲸",
      cid: "sent",
      emittedAt: NOW - 200,
      channels: [{ channel: "tg_paid", status: "sent" }],
    });
    // ③ 超过新鲜度上限(6h):不计(投递循环会标 skipped_stale,不是积压)。
    seed(db, { strategy: "巨鲸", cid: "stale", emittedAt: NOW - 7 * 3600 });
    const o = buildAdminSignalOverview(db, {
      nowSec: NOW,
      channels: [
        { key: "tg_paid", minEmitAgeSec: 0 },
        // 延迟通道:三条 emitted 都晚于 now-1800 之外只有 stale 一条,而它
        // 对延迟通道同样超过 minEmitAge+6h → 积压 0。
        { key: "tg_public", minEmitAgeSec: 1800 },
      ],
    });
    const paid = o.ops.channels.find((c) => c.key === "tg_paid")!;
    expect(paid.pendingEntries).toBe(1);
    const pub = o.ops.channels.find((c) => c.key === "tg_public")!;
    expect(pub.pendingEntries).toBe(0);
    // 未传通道 = 未配置部署:不臆造条目。
    const none = buildAdminSignalOverview(db, { nowSec: NOW });
    expect(none.ops.channels).toEqual([]);
    db.close();
  });
});

describe("buildBusLedger —— 总线台账的运营视图", () => {
  const NOW = 1_790_000_000;
  function seedBus(
    db: DB,
    over: Partial<{ sourceType: string; payload: unknown; emittedAt: number }> = {},
  ): number {
    const r = db
      .prepare(
        "INSERT INTO bus_signals (source_type, dedup_key, condition_id, title, payload, emitted_at) VALUES (?, ?, '0xabc', 'Market A', ?, ?)",
      )
      .run(
        over.sourceType ?? "large",
        `k${Math.random()}`,
        JSON.stringify(over.payload ?? { usd: 120000, side: "BUY", price: 0.4 }),
        over.emittedAt ?? NOW,
      );
    return Number(r.lastInsertRowid);
  }

  it("三类摘要各按类型取最有信息量的字段", () => {
    const db = openDb(":memory:");
    seedBus(db, { sourceType: "large", payload: { usd: 120000, side: "BUY", price: 0.4 }, emittedAt: NOW - 3 });
    seedBus(db, { sourceType: "consensus", payload: { walletCount: 3, totalNetUsd: 92000, outcome: "Yes" }, emittedAt: NOW - 2 });
    seedBus(db, { sourceType: "discovery", payload: { address: "0x1234567890abcdef1234567890abcdef12345678", score: 87 }, emittedAt: NOW - 1 });
    const rows = buildBusLedger(db);
    expect(rows.map((r) => r.summary)).toEqual([
      "0x1234…5678 · score 87",
      "3 钱包 · $92,000 · Yes",
      "$120,000 BUY @0.4",
    ]);
  });

  it("合单事件:事件、链累计、方向和全小单", () => {
    const db = openDb(":memory:");
    seedBus(db, {
      sourceType: "order",
      payload: {
        event: "add",
        side: "BUY",
        chain: { usd: 140000, vwap: 0.5 },
        order: { smallOnly: false },
      },
      emittedAt: NOW - 2,
    });
    seedBus(db, {
      sourceType: "order",
      payload: {
        event: "open",
        side: "BUY",
        chain: { usd: 12000 },
        order: { smallOnly: true },
      },
      emittedAt: NOW - 1,
    });
    // 坏载荷降级成能读的部分,不抛。
    seedBus(db, { sourceType: "order", payload: { event: 3 }, emittedAt: NOW });
    expect(buildBusLedger(db).map((r) => r.summary)).toEqual([
      "",
      "open · $12,000 BUY · 全小单",
      "add · $140,000 BUY",
    ]);
  });

  it("带上逐通道投递状态(bus_deliveries)", () => {
    const db = openDb(":memory:");
    const id = seedBus(db);
    db.prepare(
      "INSERT INTO bus_deliveries (bus_signal_id, channel, status, created_at) VALUES (?, 'webhook:1', 'sent', ?), (?, 'webhook:2', 'failed_permanent', ?)",
    ).run(id, NOW, id, NOW);
    const [row] = buildBusLedger(db);
    expect(row.channels).toEqual([
      { channel: "webhook:1", status: "sent" },
      { channel: "webhook:2", status: "failed_permanent" },
    ]);
  });

  it("坏载荷降级为空摘要,行不丢", () => {
    const db = openDb(":memory:");
    db.prepare(
      "INSERT INTO bus_signals (source_type, dedup_key, condition_id, title, payload, emitted_at) VALUES ('large', 'k', NULL, NULL, 'not json', ?)",
    ).run(NOW);
    const [row] = buildBusLedger(db);
    expect(row.summary).toBe("");
    expect(row.channels).toEqual([]);
  });

  it("新在前,限 20 条", () => {
    const db = openDb(":memory:");
    for (let i = 0; i < 25; i++) seedBus(db, { emittedAt: NOW - 100 + i });
    const rows = buildBusLedger(db);
    expect(rows).toHaveLength(20);
    expect(rows[0].emittedAt).toBe(NOW - 100 + 24);
  });
});

describe("buildSmartLedger —— ① 聪明钱动向台账", () => {
  const NOW = 1_790_000_000;
  function seedAlert(
    db: DB,
    type: string,
    payload: unknown,
    createdAt = NOW,
  ): number {
    const r = db
      .prepare(
        "INSERT INTO alerts (type, dedup_key, payload, created_at) VALUES (?, ?, ?, ?)",
      )
      .run(type, `k${Math.random()}`, JSON.stringify(payload), createdAt);
    return Number(r.lastInsertRowid);
  }

  it("consensus 与 smart 各按类型出摘要;large 类型不入本账", () => {
    const db = openDb(":memory:");
    seedAlert(db, "consensus", { title: "A", outcome: "Yes", walletCount: 3, totalNetUsd: 92000 }, NOW - 2);
    seedAlert(db, "smart", { title: "B", outcome: "No", size: 200000, price: 0.4, side: "BUY" }, NOW - 1);
    seedAlert(db, "large", { title: "C", size: 999999, price: 0.5 }, NOW);
    const rows = buildSmartLedger(db);
    expect(rows.map((r) => r.type)).toEqual(["smart", "consensus"]);
    expect(rows[0].summary).toBe("$80,000 BUY @0.4");
    expect(rows[1].summary).toBe("3 钱包 · $92,000");
  });

  it("去向:x_posts 命中给 status,总线投影给逐通道状态", () => {
    const db = openDb(":memory:");
    const id = seedAlert(db, "smart", { title: "B", size: 1, price: 1 });
    db.prepare(
      "INSERT INTO x_posts (kind, dedup_key, alert_id, text, has_link, est_cost_usd, status, created_at) VALUES ('whale','d',?, 't',0,0,'posted',?)",
    ).run(id, NOW);
    db.prepare(
      "INSERT INTO bus_signals (source_type, dedup_key, condition_id, title, payload, emitted_at) VALUES ('large', ?, NULL, NULL, '{}', ?)",
    ).run(`alert:${id}`, NOW);
    const busId = Number(
      (db.prepare("SELECT id FROM bus_signals WHERE dedup_key = ?").get(`alert:${id}`) as { id: number }).id,
    );
    db.prepare(
      "INSERT INTO bus_deliveries (bus_signal_id, channel, status, created_at) VALUES (?, 'webhook:3', 'sent', ?)",
    ).run(busId, NOW);
    const [row] = buildSmartLedger(db);
    expect(row.xStatus).toBe("posted");
    expect(row.bus.projected).toBe(true);
    expect(row.bus.channels).toEqual([{ channel: "webhook:3", status: "sent" }]);
  });

  it("未发未投影时:xStatus null、projected false —— 不伪造去向", () => {
    const db = openDb(":memory:");
    seedAlert(db, "consensus", { walletCount: 2 });
    const [row] = buildSmartLedger(db);
    expect(row.xStatus).toBeNull();
    expect(row.bus).toEqual({ projected: false, channels: [] });
  });
});

describe("buildEventLedger —— ① 原始事件线的统一台账", () => {
  const NOW = 1_790_000_000;

  it("合并三类事件按时间倒序;发现事件带总线投递、不接 𝕏", () => {
    const db = openDb(":memory:");
    db.prepare(
      "INSERT INTO alerts (type, dedup_key, payload, created_at) VALUES ('consensus','k1',?, ?)",
    ).run(JSON.stringify({ title: "A", walletCount: 2 }), NOW - 30);
    db.prepare(
      "INSERT INTO bus_signals (source_type, dedup_key, condition_id, title, payload, emitted_at) VALUES ('discovery','wallet:0xabc', NULL, NULL, ?, ?)",
    ).run(
      JSON.stringify({
        address: "0x1234567890abcdef1234567890abcdef12345678",
        score: 91,
      }),
      NOW - 10,
    );
    const rows = buildEventLedger(db);
    expect(rows.map((r) => r.type)).toEqual(["discovery", "consensus"]);
    expect(rows[0].summary).toBe("0x1234…5678 · score 91");
    expect(rows[0].xStatus).toBeNull();
    expect(rows[0].bus.projected).toBe(true);
  });

  it("发现事件的逐通道状态来自 bus_deliveries", () => {
    const db = openDb(":memory:");
    db.prepare(
      "INSERT INTO bus_signals (source_type, dedup_key, condition_id, title, payload, emitted_at) VALUES ('discovery','wallet:0xd', NULL, NULL, '{}', ?)",
    ).run(NOW);
    const bid = Number(
      (
        db
          .prepare("SELECT id FROM bus_signals WHERE dedup_key = 'wallet:0xd'")
          .get() as { id: number }
      ).id,
    );
    db.prepare(
      "INSERT INTO bus_deliveries (bus_signal_id, channel, status, created_at) VALUES (?, 'webhook:2', 'sent', ?)",
    ).run(bid, NOW);
    const [row] = buildEventLedger(db);
    expect(row.bus.channels).toEqual([
      { channel: "webhook:2", status: "sent" },
    ]);
  });

  it("总量仍限 20 条(合并后裁剪)", () => {
    const db = openDb(":memory:");
    for (let i = 0; i < 15; i++) {
      db.prepare(
        "INSERT INTO alerts (type, dedup_key, payload, created_at) VALUES ('smart',?, '{}', ?)",
      ).run(`s${i}`, NOW - 100 + i);
      db.prepare(
        "INSERT INTO bus_signals (source_type, dedup_key, condition_id, title, payload, emitted_at) VALUES ('discovery',?, NULL, NULL, '{}', ?)",
      ).run(`w${i}`, NOW - 200 + i);
    }
    const rows = buildEventLedger(db);
    expect(rows).toHaveLength(20);
    // 最新的 15 条 smart 全在,剩 5 个名额给最新的 discovery
    expect(rows.filter((r) => r.type === "smart")).toHaveLength(15);
    expect(rows.filter((r) => r.type === "discovery")).toHaveLength(5);
  });
});

describe("buildAdminSignalOverview — 结算对账读数(ops.settlementReconcile)", () => {
  // 对账补齐次数(sigReconciled)只活在 worker stdout 里,靠 grep 太被动。运营页
  // 要的是能直接查库得到的读数(第三项 stuckOpen 见下面的用例):
  //   (a) stray —— 仓位 settled 而台账 settled=0 的 JOIN 计数。对账每轮兜底,
  //       正常恒为 0;持续 >0 = 回填路径在坏(SQLITE_BUSY/磁盘)。
  //   (b) tsMismatch7d —— 近 7d 已结算台账行里 settled_ts 与仓位 exit_ts 偏差
  //       >300s 的行数。正常结算与对账两条路径都写仓位 exit_ts,应恒为 0。
  const NOW = 1_000_000;
  const position = (
    db: DB,
    o: { cid: string; status: "open" | "settled"; exitTs?: number },
  ): number =>
    Number(
      db
        .prepare(
          `INSERT INTO follow_positions
             (strategy_id,condition_id,outcome,asset,outcome_index,entry_price,
              size_usd,shares,status,exit_ts,exit_price,realized_pnl)
           VALUES (?,?,'Yes','tok',0,0.63,500,793.65,?,?,?,?)`,
        )
        .run(
          idOf(db, "巨鲸"),
          o.cid,
          o.status,
          o.status === "settled" ? (o.exitTs ?? NOW) : null,
          o.status === "settled" ? 1 : null,
          o.status === "settled" ? 293.65 : null,
        ).lastInsertRowid,
    );
  const signal = (
    db: DB,
    o: { cid: string; positionId: number; settledTs?: number },
  ) => {
    const id = recordStrategySignal(db, {
      strategyId: idOf(db, "巨鲸"),
      positionId: o.positionId,
      conditionId: o.cid,
      outcome: "Yes",
      outcomeIndex: 0,
      asset: "tok",
      title: `T-${o.cid}`,
      slug: "s",
      eventSlug: "e",
      formationTs: NOW - 60,
      referencePrice: 0.6,
      walletCount: 1,
      totalNetUsd: 52_000,
      entryPrice: 0.63,
      sizeUsd: 500,
      emittedAt: NOW,
    });
    if (id == null) throw new Error("seed 冲突");
    if (o.settledTs != null) {
      db.prepare(
        "UPDATE strategy_signals SET settled=1, settled_ts=?, exit_price=1, won=1, realized_pnl=293.65 WHERE id=?",
      ).run(o.settledTs, id);
    }
  };

  it("空库:三项都是 0", () => {
    const db = openDb(":memory:");
    const o = buildAdminSignalOverview(db, { nowSec: NOW });
    expect(o.ops.settlementReconcile).toEqual({
      stray: 0,
      tsMismatch7d: 0,
      stuckOpen: 0,
    });
    db.close();
  });

  it("stray:仓位 settled 而台账 settled=0 的行计入;open 仓与已回填行不计", () => {
    const db = openDb(":memory:");
    signal(db, {
      cid: "stray",
      positionId: position(db, { cid: "stray", status: "settled", exitTs: NOW - 100 }),
    });
    signal(db, {
      cid: "open",
      positionId: position(db, { cid: "open", status: "open" }),
    });
    signal(db, {
      cid: "done",
      positionId: position(db, { cid: "done", status: "settled", exitTs: NOW - 200 }),
      settledTs: NOW - 200,
    });
    const o = buildAdminSignalOverview(db, { nowSec: NOW });
    expect(o.ops.settlementReconcile).toEqual({
      stray: 1,
      tsMismatch7d: 0,
      stuckOpen: 0,
    });
    db.close();
  });

  it("tsMismatch7d:近 7d 已结算行里 settled_ts 与仓位 exit_ts 偏差 >300s 才计;300s 内不计;7d 窗口外不计", () => {
    const db = openDb(":memory:");
    // 一致(两条回填路径的正常形状)。
    signal(db, {
      cid: "same",
      positionId: position(db, { cid: "same", status: "settled", exitTs: NOW - 1000 }),
      settledTs: NOW - 1000,
    });
    // 300s 以内的小偏差不计。
    signal(db, {
      cid: "near",
      positionId: position(db, { cid: "near", status: "settled", exitTs: NOW - 2000 }),
      settledTs: NOW - 1800,
    });
    // 偏差 600s → 计入。
    signal(db, {
      cid: "far",
      positionId: position(db, { cid: "far", status: "settled", exitTs: NOW - 3000 }),
      settledTs: NOW - 2400,
    });
    // 同样偏差但 settled_ts 在 7d 窗口之外 → 不计(只盯最近的回填行为)。
    signal(db, {
      cid: "old",
      positionId: position(db, {
        cid: "old",
        status: "settled",
        exitTs: NOW - 8 * 86_400 - 1000,
      }),
      settledTs: NOW - 8 * 86_400,
    });
    const o = buildAdminSignalOverview(db, { nowSec: NOW });
    expect(o.ops.settlementReconcile).toEqual({
      stray: 0,
      tsMismatch7d: 1,
      stuckOpen: 0,
    });
    db.close();
  });

  it("stuckOpen:缓存 meta 已 closed 且未争议、fetched_at 已过 15 分钟宽限、仓位仍 open 的行计入;未 closed / 争议中 / 无 meta / 已结算 / 刚翻 closed 的不计", () => {
    // 2026-09-26 cs2-eye-k271:市场终局、缓存终局,仓位却永久 open —— 这个读数
    // 就是「该结算却没结算」的库内证据,应恒为 0;非零直接指向 settle-audit。
    // 宽限:写缓存的不止结算循环,刚翻 closed 的行到下一轮 follow 前本来就还 open。
    const db = openDb(":memory:");
    position(db, { cid: "closed-open", status: "open" });
    position(db, { cid: "closed-fresh", status: "open" });
    position(db, { cid: "closed-settled", status: "settled", exitTs: NOW - 100 });
    position(db, { cid: "live", status: "open" });
    position(db, { cid: "disputed", status: "open" });
    position(db, { cid: "dispute-unknown", status: "open" });
    position(db, { cid: "nometa", status: "open" });
    const put = db.prepare(
      "INSERT INTO market_meta (condition_id, meta_json, fetched_at) VALUES (?, ?, ?)",
    );
    const closed = JSON.stringify({ closed: true, umaDisputed: false, v: 4 });
    put.run("closed-open", closed, NOW - 1000);
    put.run("closed-fresh", closed, NOW - 60);
    put.run("closed-settled", closed, NOW - 1000);
    put.run("live", JSON.stringify({ closed: false, umaDisputed: false, v: 4 }), NOW - 1000);
    put.run("disputed", JSON.stringify({ closed: true, umaDisputed: true, v: 4 }), NOW - 1000);
    // umaDisputed 为 null / 缺键 → 按未争议计(与 isSettled 的 fail-open 同口径)。
    put.run("dispute-unknown", JSON.stringify({ closed: true, umaDisputed: null, v: 4 }), NOW - 1000);
    const o = buildAdminSignalOverview(db, { nowSec: NOW });
    expect(o.ops.settlementReconcile).toEqual({ stray: 0, tsMismatch7d: 0, stuckOpen: 2 });
    db.close();
  });

  it("stuckOpen:meta_json 为 NULL / 空串 / 坏 JSON 的缓存行不计入,也不让整张运营页抛错", () => {
    const db = openDb(":memory:");
    position(db, { cid: "null-json", status: "open" });
    position(db, { cid: "empty-json", status: "open" });
    position(db, { cid: "bad-json", status: "open" });
    const put = db.prepare(
      "INSERT INTO market_meta (condition_id, meta_json, fetched_at) VALUES (?, ?, ?)",
    );
    put.run("null-json", null, NOW - 1000);
    put.run("empty-json", "", NOW - 1000);
    put.run("bad-json", "{closed: true", NOW - 1000);
    const o = buildAdminSignalOverview(db, { nowSec: NOW });
    expect(o.ops.settlementReconcile.stuckOpen).toBe(0);
    db.close();
  });
});

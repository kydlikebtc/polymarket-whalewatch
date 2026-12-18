import { afterEach, describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import { initializeNotificationsSchema, saveWatchRule } from "./notifications";
import { ORDER_PUSH_ALERT_IDS_KEY } from "./orders/config";
import {
  alertRefOf,
  followPnl,
  median,
  readRuleRecord,
  recordCells,
  RULE_RECORD_DAYS,
} from "./ruleRecord";
import { grantPlan, upsertUserByTgChat } from "./users";

// 我的提醒战绩（Z9）：手算的样例和读层对得上。

const NOW = 1_797_600_000;
const DAY = 86_400;
const dbs: DB[] = [];
afterEach(() => dbs.splice(0).forEach((db) => db.close()));

function fixture() {
  const db = openDb(":memory:");
  dbs.push(db);
  initializeNotificationsSchema(db);
  const user = upsertUserByTgChat(db, { chatId: "101" }, NOW - 60 * DAY);
  grantPlan(db, { id: user.id, plan: "paid", days: 90 }, NOW - 60 * DAY);
  return { db, user };
}

interface Fill {
  id: number;
  dedup: string | null;
  side: "BUY" | "SELL";
  price: number;
  p1h: number | null;
  p24h: number | null;
  rp?: number;
  won?: 0 | 1 | null;
  outcome?: false;
}

function addFill(db: DB, f: Fill, at: number) {
  db.prepare(
    "INSERT INTO alerts(id,type,dedup_key,payload,created_at) VALUES(?,?,?,?,?)",
  ).run(
    f.id,
    "large",
    f.dedup,
    JSON.stringify({
      asset: `a${f.id}`,
      conditionId: `0xc${f.id}`,
      price: f.price,
      timestamp: at - 30,
      side: f.side,
      outcomeIndex: 0,
      usd: 20_000,
    }),
    at,
  );
  if (f.outcome === false) return;
  db.prepare(
    "INSERT INTO alert_outcomes(alert_id,price_1h,price_24h,resolved,resolution_price,won,checked_at) VALUES(?,?,?,?,?,?,?)",
  ).run(
    f.id,
    f.p1h,
    f.p24h,
    f.rp == null ? 0 : 1,
    f.rp ?? null,
    f.won ?? null,
    at,
  );
}

function addNotice(
  db: DB,
  userId: number,
  key: string,
  kind: string,
  at: number,
  extra: Record<string, unknown> = {},
  opts: { availableAt?: number; renderDue?: number } = {},
) {
  const event = {
    eventKey: key,
    kind,
    emittedAt: at,
    title: "M",
    content: "c",
    url: null,
    conditionId: "0xc",
    wallets: ["0x" + "1".repeat(40)],
    category: null,
    usd: 20_000,
    walletCount: 1,
    strategyId: null,
    ...extra,
  };
  db.prepare(
    "INSERT INTO user_notifications(owner_user_id,event_key,kind,event_json,emitted_at,available_at,render_due) VALUES(?,?,?,?,?,?,?)",
  ).run(
    userId,
    key,
    kind,
    JSON.stringify(event),
    at,
    opts.availableAt ?? at,
    opts.renderDue ?? null,
  );
}

// 12 笔大额：买入 = 之后的价 − 告警价，卖出反过来（美分）。
const FILLS: Fill[] = [
  {
    id: 1,
    dedup: "t1",
    side: "BUY",
    price: 0.4,
    p1h: 0.42,
    p24h: 0.45,
    rp: 1,
    won: 1,
  }, // +2 / +5 / 赢 / +150
  {
    id: 2,
    dedup: "t2",
    side: "BUY",
    price: 0.4,
    p1h: 0.39,
    p24h: 0.3,
    rp: 0,
    won: 0,
  }, // −1 / −10 / 输 / −100
  {
    id: 3,
    dedup: "t3",
    side: "BUY",
    price: 0.5,
    p1h: 0.53,
    p24h: 0.6,
    rp: 1,
    won: 1,
  }, // +3 / +10 / 赢 / +100
  {
    id: 4,
    dedup: "t4",
    side: "SELL",
    price: 0.6,
    p1h: 0.58,
    p24h: 0.5,
    rp: 0,
    won: 1,
  }, // +2 / +10 / 赢 / +150
  {
    id: 5,
    dedup: "t5",
    side: "SELL",
    price: 0.6,
    p1h: 0.61,
    p24h: 0.7,
    rp: 1,
    won: 0,
  }, // −1 / −10 / 输 / −100
  {
    id: 6,
    dedup: "t6",
    side: "BUY",
    price: 0.2,
    p1h: 0.21,
    p24h: 0.25,
    rp: 1,
    won: 1,
  }, // +1 / +5 / 赢 / +400
  {
    id: 7,
    dedup: "t7",
    side: "BUY",
    price: 0.2,
    p1h: 0.2,
    p24h: null,
    rp: 0,
    won: 0,
  }, // 0 / — / 输 / −100
  {
    id: 8,
    dedup: "t8",
    side: "BUY",
    price: 0.8,
    p1h: 0.81,
    p24h: 0.85,
    rp: 1,
    won: 1,
  }, // +1 / +5 / 赢 / +25
  {
    id: 9,
    dedup: "t9",
    side: "BUY",
    price: 0.8,
    p1h: 0.78,
    p24h: 0.7,
    rp: 0,
    won: 0,
  }, // −2 / −10 / 输 / −100
  {
    id: 10,
    dedup: "t10",
    side: "BUY",
    price: 0.3,
    p1h: 0.34,
    p24h: 0.4,
    rp: 0.5,
    won: null,
  }, // +4 / +10 / 平 / +66.67
  {
    id: 11,
    dedup: null,
    side: "BUY",
    price: 0.3,
    p1h: 0.31,
    p24h: 0.32,
    rp: 1,
    won: 1,
  }, // +1 / +2 / 赢 / +233.33（事件键是编号）
  {
    id: 12,
    dedup: "t12",
    side: "BUY",
    price: 0.1,
    p1h: null,
    p24h: null,
    outcome: false,
  }, // 还没有回填
];

describe("readRuleRecord", () => {
  it("re-matches the inbox against each rule and grades the hand-computed sample", () => {
    const { db, user } = fixture();
    const large = saveWatchRule(
      db,
      user.id,
      {
        name: "大额 ≥ $10k",
        kinds: ["large"],
        minUsd: 10_000,
        stakeUsd: 100,
        channels: ["inbox"],
      },
      NOW - 20 * DAY,
    );
    const cons = saveWatchRule(
      db,
      user.id,
      { name: "共识", kinds: ["consensus"], channels: ["inbox"] },
      NOW - 25 * DAY,
    );
    const moves = saveWatchRule(
      db,
      user.id,
      { name: "异动", kinds: ["price_move"], channels: ["inbox"] },
      NOW - 25 * DAY,
    );
    const orders = saveWatchRule(
      db,
      user.id,
      {
        name: "合单",
        kinds: ["large"],
        matchOn: "order",
        stakeUsd: 50,
        channels: ["inbox"],
      },
      NOW - 25 * DAY,
    );

    let at = NOW - 10 * DAY;
    for (const f of FILLS) {
      at += 3600;
      addFill(db, f, at);
      addNotice(db, user.id, `large:${f.dedup ?? f.id}`, "large", at);
    }
    // 金额不够规则的门槛；规则最后一次保存以前的；30 天以前的；还没露出来的；延迟档还没渲染的。
    addFill(
      db,
      {
        id: 13,
        dedup: "t13",
        side: "BUY",
        price: 0.5,
        p1h: 0.9,
        p24h: 0.9,
        rp: 1,
        won: 1,
      },
      NOW - 5 * DAY,
    );
    addNotice(db, user.id, "large:t13", "large", NOW - 5 * DAY, { usd: 5_000 });
    addFill(
      db,
      {
        id: 14,
        dedup: "t14",
        side: "BUY",
        price: 0.5,
        p1h: 0.9,
        p24h: 0.9,
        rp: 1,
        won: 1,
      },
      NOW - 21 * DAY,
    );
    addNotice(db, user.id, "large:t14", "large", NOW - 21 * DAY);
    addNotice(
      db,
      user.id,
      "large:old",
      "large",
      NOW - (RULE_RECORD_DAYS + 1) * DAY,
    );
    addNotice(
      db,
      user.id,
      "large:later",
      "large",
      NOW - 60,
      {},
      { availableAt: NOW + 1_000 },
    );
    addNotice(
      db,
      user.id,
      "order:900",
      "large",
      NOW - 60,
      {},
      { renderDue: NOW + 1_000 },
    );

    // 共识升档重推只算最早那条；每一格先挑有读数的再合并（0xd2 最早那条还没有 1 小时读数）。
    const consensus = (
      id: number,
      key: string,
      avg: number,
      created: number,
      p1h: number | null,
    ) => {
      db.prepare(
        "INSERT INTO alerts(id,type,dedup_key,payload,created_at) VALUES(?,?,?,?,?)",
      ).run(
        id,
        "consensus",
        key,
        JSON.stringify({
          asset: "ca",
          conditionId: "0xd",
          avgBuyPrice: avg,
          lastTs: created - 10,
          outcomeIndex: 0,
          walletCount: 3,
        }),
        created,
      );
      db.prepare(
        "INSERT INTO alert_outcomes(alert_id,price_1h,price_24h,resolved,checked_at) VALUES(?,?,NULL,0,?)",
      ).run(id, p1h, created);
      addNotice(db, user.id, `consensus:${key}`, "consensus", created, {
        walletCount: 3,
      });
    };
    consensus(31, "consensus:0xd1:Yes:3", 0.5, NOW - 3 * DAY, 0.55);
    consensus(32, "consensus:0xd1:Yes:4", 0.52, NOW - 3 * DAY + 600, 0.5);
    consensus(33, "consensus:0xd2:No:3", 0.3, NOW - 2 * DAY, null);
    consensus(34, "consensus:0xd2:No:5", 0.35, NOW - 2 * DAY + 600, 0.4);

    // 行情提醒只给算出它的那一条规则。
    for (const [i, ruleId] of [moves.id, moves.id, moves.id, 999].entries()) {
      addNotice(
        db,
        user.id,
        `price_move:${ruleId}:${i}`,
        "price_move",
        NOW - DAY + i,
        { ruleId },
      );
    }

    // 合单链 500：第一笔没有告警，第二笔（告警 21）是链上第一笔有告警的成交；链的两条通知只算一次。
    // 告警 22 的逐笔通知没标路（那一轮合单推送没开）：按合单的规则也收；告警 23 和上面 1–14 在合单推送开着那些轮里，只给按成交的规则。
    addFill(
      db,
      {
        id: 21,
        dedup: "o21",
        side: "BUY",
        price: 0.4,
        p1h: 0.46,
        p24h: 0.5,
        rp: 1,
        won: 1,
      },
      NOW - 4 * DAY,
    );
    addFill(
      db,
      {
        id: 22,
        dedup: "o22",
        side: "BUY",
        price: 0.42,
        p1h: 0.4,
        p24h: 0.38,
        rp: 1,
        won: 1,
      },
      NOW - 4 * DAY + 60,
    );
    addFill(
      db,
      { id: 23, dedup: "o23", side: "BUY", price: 0.42, p1h: 0.4, p24h: 0.38 },
      NOW - 4 * DAY + 120,
    );
    const fill = db.prepare(
      "INSERT INTO order_fills(dedup_key,order_id,root_id,ts,usd,size,price) VALUES(?,?,?,?,?,?,?)",
    );
    fill.run("sub1", 500, 500, NOW - 4 * DAY - 30, 900, 2_250, 0.4);
    fill.run("o21", 500, 500, NOW - 4 * DAY, 20_000, 50_000, 0.4);
    fill.run("o22", 501, 500, NOW - 4 * DAY + 60, 20_000, 47_600, 0.42);
    // 告警 1–14 和 23 记在合单推送开着的那些轮里（逐笔行只给按成交的规则）。
    db.prepare("INSERT INTO config(key,value) VALUES(?,?)").run(
      ORDER_PUSH_ALERT_IDS_KEY,
      JSON.stringify([
        [1, 15],
        [23, 24],
      ]),
    );
    addNotice(db, user.id, "order:500:fire:1", "large", NOW - 4 * DAY + 5, {
      usd: 20_900,
    });
    addNotice(db, user.id, "order:500:add:2", "large", NOW - 4 * DAY + 65, {
      usd: 40_900,
    });
    addNotice(db, user.id, "large:o22", "large", NOW - 4 * DAY + 60, {
      usd: 8_000,
    });
    addNotice(db, user.id, "large:o23", "large", NOW - 4 * DAY + 120, {
      usd: 5_000,
    });

    const r = readRuleRecord(db, user.id, NOW);
    expect(r).toMatchObject({ days: 30, minN: 10, asOf: NOW, capped: false });
    const row = (id: number) => r.rows.find((x) => x.id === id)!;

    // 大额规则：12 条（门槛以下、保存以前、30 天以前、没露出来、合单通知都不算）。
    // 1h：−2 −1 −1 0 1 1 1 2 2 3 4 → 中位数 1；24h：−10 −10 −10 2 5 5 5 10 10 10 → 5；
    // 结算 10 条（10 号平局不算）赢 6；单注 $100：150 − 100 + 100 + 150 − 100 + 400 − 100 + 25 − 100 + 66.67 + 233.33 = 725。
    expect(row(large.id)).toMatchObject({
      name: "大额 ≥ $10k",
      pushes: 12,
      graded: true,
      from: NOW - 20 * DAY,
      move1h: { n: 11, value: 1 },
      move24h: { n: 10, value: 5 },
      win: { n: 10, value: 0.6 },
      stakeUsd: 100,
      follow: { n: 11, value: 725 },
    });

    // 共识：4 条通知，两组各算一个样本；样本不够 10 条不给读数。
    expect(row(cons.id)).toMatchObject({
      pushes: 4,
      graded: true,
      move1h: { n: 2, value: null },
      win: { n: 0, value: null },
      follow: null,
      stakeUsd: null,
    });

    // 行情提醒：只计条数，没有价格读数。
    expect(row(moves.id)).toMatchObject({
      pushes: 3,
      graded: false,
      move1h: { n: 0, value: null },
    });

    // 按合单：链 500 两条 + 没标路的逐笔 o22 = 3 条；o23 只给按成交的规则；样本是告警 21（链）和 22。
    expect(row(orders.id)).toMatchObject({
      pushes: 3,
      move1h: { n: 2, value: null },
      follow: { n: 2, value: null },
      stakeUsd: 50,
    });
  });

  it("a user without rules gets an empty table; a paused rule still shows its record since its last save", () => {
    const { db, user } = fixture();
    expect(readRuleRecord(db, user.id, NOW)).toEqual({
      days: 30,
      minN: 10,
      asOf: NOW,
      capped: false,
      rows: [],
    });
    const rule = saveWatchRule(
      db,
      user.id,
      { name: "停了", kinds: ["large"], channels: ["inbox"], active: false },
      NOW - 40 * DAY,
    );
    addFill(db, FILLS[0], NOW - 2 * DAY);
    addNotice(db, user.id, "large:t1", "large", NOW - 2 * DAY);
    const [row] = readRuleRecord(db, user.id, NOW).rows;
    expect(row).toMatchObject({
      id: rule.id,
      active: false,
      pushes: 1,
      from: NOW - 30 * DAY,
      move1h: { n: 1, value: null },
    });
  });

  it("caps the notices it reads", () => {
    const { db, user } = fixture();
    saveWatchRule(
      db,
      user.id,
      { name: "全部", kinds: ["discovery"], channels: ["inbox"] },
      NOW - 29 * DAY,
    );
    const insert = db.prepare(
      "INSERT INTO user_notifications(owner_user_id,event_key,kind,event_json,emitted_at,available_at) VALUES(?,?,?,?,?,?)",
    );
    db.transaction(() => {
      for (let i = 0; i < 5_001; i++) {
        const event = {
          eventKey: `discovery:${i}`,
          kind: "discovery",
          emittedAt: NOW - 1_000 - i,
          title: "",
          content: "",
          url: null,
          conditionId: null,
          wallets: [],
          category: null,
          usd: null,
          walletCount: null,
          strategyId: null,
        };
        insert.run(
          user.id,
          event.eventKey,
          "discovery",
          JSON.stringify(event),
          event.emittedAt,
          event.emittedAt,
        );
      }
    })();
    const r = readRuleRecord(db, user.id, NOW);
    expect(r.capped).toBe(true);
    expect(r.rows[0].pushes).toBe(5_000);
  });
});

describe("rule record helpers", () => {
  it("event keys point at alerts or order chains", () => {
    expect(alertRefOf("large:0xabc-1", "large")).toEqual({
      kind: "alert",
      types: ["large", "smart"],
      key: "0xabc-1",
    });
    expect(alertRefOf("consensus:consensus:0xd:Yes:3", "consensus")).toEqual({
      kind: "alert",
      types: ["consensus"],
      key: "consensus:0xd:Yes:3",
    });
    expect(alertRefOf("cohort:cohort:0xd:Yes:3", "cohort")).toEqual({
      kind: "alert",
      types: ["cohort"],
      key: "cohort:0xd:Yes:3",
    });
    expect(alertRefOf("order:77:fire:1", "large")).toEqual({
      kind: "order",
      rootId: 77,
    });
    expect(alertRefOf("order:77", "large")).toEqual({
      kind: "order",
      rootId: 77,
    });
    expect(alertRefOf("discovery:0xabc", "discovery")).toBeNull();
    expect(alertRefOf("price_move:3:0xabc", "price_move")).toBeNull();
  });

  it("median, follow P&L and the per-cell fold", () => {
    expect(median([])).toBeNull();
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(followPnl("BUY", 0.25, 1, 100)).toBe(300);
    expect(followPnl("BUY", 0.25, 0, 100)).toBe(-100);
    expect(followPnl("SELL", 0.75, 0, 100)).toBe(300);
    expect(followPnl("SELL", 0.75, 1, 100)).toBe(-100);
    expect(followPnl("BUY", 0, 1, 100)).toBeNull();
    expect(followPnl("SELL", 1, 0, 100)).toBeNull();

    // 十组共识，每组一次升档：每组只算最早那条；最早那条没有 1 小时读数时用升档那条。
    const s = (id: number, fold: string, at: number, p1h: number | null) => ({
      alertId: id,
      createdAt: at,
      foldKey: fold,
      side: "BUY" as const,
      price: 0.5,
      price1h: p1h,
      price24h: null,
      resolved: false,
      resolutionPrice: null,
      won: null,
    });
    const samples = Array.from({ length: 10 }, (_, i) => [
      s(i * 2 + 1, `g${i}`, 100, i === 0 ? null : 0.5 + i / 100),
      s(i * 2 + 2, `g${i}`, 200, 0.9),
    ]).flat();
    const cells = recordCells(samples, null);
    // 0 组用升档那条（+40），其余九组 +1 … +9：中位数 (5 + 6) / 2。
    expect(cells.move1h).toEqual({ n: 10, value: 5.5 });
    expect(cells.follow).toBeNull();
  });
});

import { describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import {
  FRESH_AGE_DAYS,
  LONGSHOT_DAYS,
  freshLongshotReport,
} from "./freshLongshots";

// 假钱包、假市场。
const NEW = "0x" + "a1".repeat(20); // 第一笔活动在押注前 2 天
const SHORT = "0x" + "b2".repeat(20); // 年龄老,但只做过 3 个市场
const OLD = "0x" + "c3".repeat(20); // 老钱包
const NOBODY = "0x" + "d4".repeat(20); // 什么都没读到
const cid = (n: number) => "0x" + n.toString(16).padStart(64, "0");
const NOW = 1_800_000_000;
const D = 86_400;

let seq = 0;
function bet(
  db: DB,
  wallet: string,
  market: number,
  price: number,
  at: number,
  out: {
    p1h?: number | null;
    p24h?: number | null;
    won?: boolean | null;
  } = {},
  over: Record<string, unknown> = {},
  type = "large",
): number {
  seq++;
  const id = Number(
    db
      .prepare(
        "INSERT INTO alerts (type, dedup_key, payload, created_at) VALUES (?, ?, ?, ?)",
      )
      .run(
        type,
        `k${seq}`,
        JSON.stringify({
          proxyWallet: wallet,
          conditionId: cid(market),
          side: "BUY",
          outcome: "Yes",
          outcomeIndex: 0,
          price,
          size: 10_000 / price,
          title: `Market ${market}`,
          timestamp: at,
          ...over,
        }),
        at + 30,
      ).lastInsertRowid,
  );
  if (
    out.p1h !== undefined ||
    out.p24h !== undefined ||
    out.won !== undefined
  ) {
    db.prepare(
      "INSERT INTO alert_outcomes (alert_id, price_1h, price_24h, resolved, won, checked_at) VALUES (?, ?, ?, ?, ?, ?)",
    ).run(
      id,
      out.p1h ?? null,
      out.p24h ?? null,
      out.won == null ? 0 : 1,
      out.won == null ? null : out.won ? 1 : 0,
      NOW,
    );
  }
  return id;
}

function seedWallets(db: DB) {
  const age = db.prepare(
    "INSERT INTO wallet_age (wallet, first_ts, fetched_at) VALUES (?, ?, ?)",
  );
  age.run(NEW, NOW - 12 * D, NOW);
  age.run(SHORT, NOW - 400 * D, NOW);
  age.run(OLD, NOW - 400 * D, NOW);
  const st = db.prepare(
    "INSERT INTO wallet_stats (wallet, markets_traded, fetched_at) VALUES (?, ?, ?)",
  );
  st.run(SHORT, 3, NOW);
  st.run(OLD, 240, NOW);
}

describe("freshLongshotReport", () => {
  it("按钱包分三组;跳价、押中、超额;新钱包按成交那一刻的年龄算", () => {
    const db = openDb(":memory:");
    seedWallets(db);
    // NEW 在 10 天前押(那时 2 天大):跳价 + 押中。
    const a = bet(db, NEW, 1, 0.08, NOW - 10 * D, {
      p1h: 0.3,
      p24h: 0.5,
      won: true,
    });
    // NEW 在 2 天前押:那时已经 10 天大,不算新;但没有 markets_traded → 老钱包组。
    bet(db, NEW, 2, 0.1, NOW - 2 * D, { p1h: 0.1, p24h: 0.09, won: false });
    // SHORT 押:短历史,没跳、没结算。
    bet(db, SHORT, 3, 0.15, NOW - 5 * D, { p1h: 0.16, p24h: 0.2 });
    // OLD 押两笔:一笔押中没跳,一笔没中。
    bet(db, OLD, 4, 0.2, NOW - 20 * D, { p1h: 0.22, p24h: 0.25, won: true });
    bet(db, OLD, 5, 0.05, NOW - 20 * D, { p1h: 0.05, p24h: 0.02, won: false });
    // NOBODY:不知道组。
    bet(db, NOBODY, 6, 0.12, NOW - 3 * D, { p1h: 0.4 });
    // 不取的:价格高于 20¢、卖出、超过 90 天、共识组告警。
    bet(db, NEW, 7, 0.35, NOW - 10 * D, { won: true });
    bet(db, NEW, 8, 0.1, NOW - 10 * D, { won: true }, { side: "SELL" });
    bet(db, NEW, 9, 0.1, NOW - (LONGSHOT_DAYS + 1) * D, { won: true });
    bet(db, NEW, 10, 0.1, NOW - 10 * D, { won: true }, {}, "consensus");
    // 不到 24 小时的:算笔数,不算跳价。
    bet(db, SHORT, 11, 0.1, NOW - 3_600, { p1h: 0.5 });

    const r = freshLongshotReport(db, NOW);
    expect(r.rules.freshAgeDays).toBe(FRESH_AGE_DAYS);
    expect(r.cohorts.fresh).toMatchObject({
      bets: 3,
      markets: 3,
      wallets: 2,
      jumpRead: 2,
      jumped: 1,
      jumpRate: 0.5,
      resolved: 1,
      won: 1,
      winRate: 1,
      avgEntryResolved: 0.08,
      enough: false,
    });
    expect(r.cohorts.fresh.edge).toBeCloseTo(0.92);
    expect(r.cohorts.seasoned).toMatchObject({
      bets: 3,
      wallets: 2,
      jumpRead: 3,
      jumped: 0,
      resolved: 3,
      won: 1,
    });
    expect(r.cohorts.seasoned.avgEntryResolved).toBeCloseTo(
      (0.1 + 0.2 + 0.05) / 3,
    );
    expect(r.cohorts.unknown).toMatchObject({
      bets: 1,
      jumped: 1,
      resolved: 0,
      winRate: null,
    });
    expect(r.freshShare).toBeCloseTo(3 / 7);
    expect(r.examples).toHaveLength(1);
    expect(r.examples[0]).toMatchObject({
      alertId: a,
      wallet: NEW,
      price: 0.08,
      price24h: 0.5,
      won: true,
      ageDays: 2,
      markets: null,
    });
    // 每周几笔:12 个整周,只数新钱包组。
    expect(r.weekly).toHaveLength(12);
    expect(r.weekly.reduce((n, w) => n + w.bets, 0)).toBe(2);
    db.close();
  });

  it("空库:三组都是 0,比率是 null", () => {
    const db = openDb(":memory:");
    const r = freshLongshotReport(db, NOW);
    expect(r.cohorts.fresh).toMatchObject({
      bets: 0,
      jumpRate: null,
      winRate: null,
      edge: null,
    });
    expect(r.freshShare).toBeNull();
    expect(r.examples).toEqual([]);
    db.close();
  });

  it("坏的 payload 不让整张表读挂", () => {
    const db = openDb(":memory:");
    db.prepare(
      "INSERT INTO alerts (type, dedup_key, payload, created_at) VALUES ('large', 'bad', 'not json BUY', ?)",
    ).run(NOW - D);
    bet(db, NOBODY, 1, 0.1, NOW - 2 * D);
    expect(freshLongshotReport(db, NOW).cohorts.unknown.bets).toBe(1);
    db.close();
  });
});

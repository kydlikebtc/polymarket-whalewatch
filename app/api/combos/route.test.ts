import { afterAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

// 组合单雷达路由:真库(临时文件)+ 真汇总,零上游 —— 这里没有任何 mock。
const saved = { dashDb: process.env.DASH_DB };
const dir = mkdtempSync(join(tmpdir(), "combos-route-"));
process.env.DASH_DB = join(dir, "test.sqlite");
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  process.env.DASH_DB = saved.dashDb;
});

const { GET } = await import("./route");
const { openDb } = await import("../../../lib/db");
const { RECORD_GROUP_KEYS } = await import("../../../lib/comboRecord");

const NOW = Math.floor(Date.now() / 1000);
const W1 = "0xab00000000000000000000000000000000000001"; // 手工白名单
const W2 = "0xab00000000000000000000000000000000000002";
const W3 = "0xab00000000000000000000000000000000000003";
const COMBO_A = `0x03${"a".repeat(60)}`;
const COMBO_B = `0x03${"b".repeat(60)}`;
const CID_LAKERS = `0x${"1".repeat(64)}`;

const call = async (qs = "") => {
  const res = await GET(new Request(`http://localhost/api/combos${qs}`));
  return { res, body: (await res.json()) as Record<string, any> };
};

function withDb(fn: (db: ReturnType<typeof openDb>) => void) {
  const db = openDb(process.env.DASH_DB as string);
  try {
    fn(db);
  } finally {
    db.close();
  }
}

const fill = (
  db: ReturnType<typeof openDb>,
  key: string,
  wallet: string,
  combo: string,
  pos: string,
  side: "BUY" | "SELL",
  size: number,
  price: number,
  ts: number,
) =>
  db
    .prepare(
      `INSERT INTO combo_fills (key, tx_hash, wallet, combo_id, position_id, side, size, price, usd, ts, title, name)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Lakers AND Over 220.5', NULL)`,
    )
    .run(key, key, wallet, combo, pos, side, size, price, size * price, ts);

const saveRun = (db: ReturnType<typeof openDb>, lastOkAt: number | null) =>
  db
    .prepare(
      "INSERT OR REPLACE INTO config (key, value) VALUES ('combo_poll', ?)",
    )
    .run(
      JSON.stringify({
        startedAt: NOW - 70,
        finishedAt: NOW - 65,
        ok: lastOkAt != null,
        error: "comboFeed 429",
        pages: 1,
        inserted: 2,
        gap: false,
        newestTs: NOW - 100,
        lastOkAt,
        detailsOk: 1,
        detailsFailed: 1,
        refreshed: 0,
        purgedAt: NOW - 65,
      }),
    );

describe("GET /api/combos", () => {
  it("引擎还没跑过:空列表、run 为 null、不算旧", async () => {
    const { res, body } = await call();
    expect(res.status).toBe(200);
    expect(body).toEqual({
      run: null,
      stale: false,
      minUsd: 1000,
      status: "all",
      q: "",
      day: { fills: 0, wallets: 0, usd: 0, payout: 0, biggest: null },
      total: 0,
      fills: [],
      markets: [],
      pendingLegs: 0,
      daily: { days: [], fills: [], usd: [], wallets: [], partial: [] },
      record: {
        groups: RECORD_GROUP_KEYS.map((key) => ({
          key,
          combos: 0,
          hits: 0,
          days: 0,
          hitRate: null,
          lo: null,
          hi: null,
          avgPrice: null,
          verdict: "thin",
          product: null,
        })),
        counts: {
          counted: 0,
          partial: 0,
          pending: 0,
          overdue: 0,
          unobservable: 0,
          noYesBuy: 0,
          noLegs: 0,
        },
      },
    });
  });

  it("筛选参数不认识 → 400", async () => {
    for (const qs of ["?status=won", "?min=500", "?min=", "?min=abc"]) {
      const { res, body } = await call(qs);
      expect(res.status).toBe(400);
      expect(body.error).toBe("bad status or min");
    }
  });

  it("新的在前;钱包补上本站读数;上一轮统计不带上游原始报错;筛选与搜索", async () => {
    withDb((db) => {
      db.prepare(
        "INSERT INTO smart_wallets (address, score, is_whitelist) VALUES (?, 80, 1)",
      ).run(W1);
      // A:两条腿都查到了,还在进行;B:腿还没查到。
      db.prepare(
        `INSERT INTO combos (combo_id, legs_total, yes_position_id, no_position_id, legs_product, product_at, status, legs_resolved, first_fetched_at, fetched_at, attempts)
         VALUES (?, 2, 'PA_YES', 'PA_NO', 0.18, ?, 'open', 1, ?, ?, 0)`,
      ).run(COMBO_A, NOW - 590, NOW - 590, NOW - 590);
      const leg = db.prepare(
        `INSERT INTO combo_legs (combo_id, leg_index, position_id, condition_id, market_id, outcome_index, outcome, question, slug, event_slug, event_title, end_date, status, resolved_at, price)
         VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, 'nba-lal-bos', 'Lakers vs. Celtics', NULL, ?, NULL, ?)`,
      );
      leg.run(
        COMBO_A,
        0,
        "L0",
        CID_LAKERS,
        "m1",
        "Lakers",
        "Lakers vs. Celtics",
        "nba-lal-bos",
        "RESOLVED_WIN",
        1,
      );
      leg.run(
        COMBO_A,
        1,
        "L1",
        null,
        "m2",
        "Over",
        "Lakers vs. Celtics: O/U 220.5",
        "nba-lal-bos-total-220pt5",
        "OPEN",
        0.18,
      );
      fill(db, "k1", W1, COMBO_A, "PA_YES", "BUY", 25_000, 0.2, NOW - 600);
      fill(db, "k2", W2, COMBO_B, "PB", "BUY", 6_000, 0.25, NOW - 300);
      fill(db, "k3", W3, COMBO_A, "PA_YES", "SELL", 8_000, 0.25, NOW - 100);
      saveRun(db, NOW - 70);
    });
    const { res, body } = await call();
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=60");
    expect(body.stale).toBe(false);
    expect(body.run).not.toHaveProperty("error");
    expect(body.run).toMatchObject({ lastOkAt: NOW - 70, detailsFailed: 1 });
    expect(body.fills.map((f: any) => f.key)).toEqual(["k3", "k2", "k1"]);
    expect(body).toMatchObject({ total: 3, pendingLegs: 1 });
    // 近 24 小时只算买入:2 笔、2 个钱包、$5,000 + $1,500。
    expect(body.day).toMatchObject({
      fills: 2,
      wallets: 2,
      usd: 6_500,
      payout: 31_000,
      biggest: { usd: 5_000, wallet: W1 },
    });
    const byKey = Object.fromEntries(body.fills.map((f: any) => [f.key, f]));
    expect(byKey.k1).toMatchObject({
      pick: "yes",
      result: "open",
      legsResolved: 1,
      local: { status: "whitelist", score: 80, isMarketMaker: false },
    });
    expect(byKey.k1.legs.map((l: any) => l.outcome)).toEqual([
      "Lakers",
      "Over",
    ]);
    // 腿价乘积是成交后 10 分钟读的(≤ 30 分钟):给。
    expect(byKey.k1.legsProduct).toBeCloseTo(0.18, 6);
    expect(byKey.k2).toMatchObject({
      legs: null,
      result: null,
      local: { status: "none", score: null },
    });
    // 卖出没有结果。
    expect(byKey.k3.result).toBeNull();
    // 「最常被组合的市场」只列被 ≥2 个组合单押到的:现在每个市场都只有 A。
    expect(body.markets).toEqual([]);
    // 结算战绩:A 有腿没写结束时间(判断不了该不该定输赢),B 的腿还没查到。
    expect(body.record.counts).toMatchObject({
      counted: 0,
      unobservable: 1,
      noLegs: 1,
    });

    const big = await call("?min=5000");
    expect(big.body.fills.map((f: any) => f.key)).toEqual(["k1"]);
    expect(big.body.minUsd).toBe(5000);
    // 进行中:腿没查到的和卖出都不算(不知道结果)。
    const open = await call("?status=open");
    expect(open.body.fills.map((f: any) => f.key)).toEqual(["k1"]);
    expect((await call("?status=settled")).body.total).toBe(0);
    // 搜腿的市场名(同一个组合单的买、卖都算),大小写不敏感;也搜钱包地址。
    const q = await call("?q=o%2Fu%20220");
    expect(q.body.fills.map((f: any) => f.key)).toEqual(["k3", "k1"]);
    expect(q.body.q).toBe("o/u 220");
    expect((await call(`?q=${W2.toUpperCase()}`)).body.total).toBe(1);
  });

  it("库一变就换掉记下的那份;超过 15 分钟没读到成交流标旧", async () => {
    withDb((db) => {
      fill(db, "k4", W2, COMBO_B, "PB", "BUY", 10_000, 0.3, NOW - 50);
      // B 的腿查到了:也押湖人 → 湖人那个市场有两个组合单了。
      db.prepare(
        `INSERT INTO combos (combo_id, legs_total, yes_position_id, no_position_id, legs_product, product_at, status, legs_resolved, first_fetched_at, fetched_at, attempts)
         VALUES (?, 1, 'PB', NULL, 0.5, ?, 'open', 0, ?, ?, 0)`,
      ).run(COMBO_B, NOW - 40, NOW - 40, NOW - 40);
      db.prepare(
        `INSERT INTO combo_legs (combo_id, leg_index, position_id, condition_id, market_id, outcome_index, outcome, question, slug, event_slug, event_title, end_date, status, resolved_at, price)
         VALUES (?, 0, 'L9', ?, 'm1', 0, 'Lakers', 'Lakers vs. Celtics', 'nba-lal-bos', 'nba-lal-bos', 'Lakers vs. Celtics', NULL, 'OPEN', NULL, 0.62)`,
      ).run(COMBO_B, CID_LAKERS);
      saveRun(db, NOW - 20 * 60);
    });
    const { body } = await call();
    expect(body.fills[0].key).toBe("k4");
    expect(body.stale).toBe(true);
    expect(
      body.markets.map((m: any) => [m.key, m.combos, m.wallets, m.topOutcome]),
    ).toEqual([["m1", 2, 2, "Lakers"]]); // W3 那笔是卖出,不算
    expect(body.markets[0]).toMatchObject({
      conditionId: CID_LAKERS,
      topOutcomeCombos: 2,
      topPrice: 0.62,
    });
    // 从没读到过成交流(lastOkAt 为 null)也算旧。
    withDb((db) => saveRun(db, null));
    expect((await call()).body.stale).toBe(true);
  });

  it("结算战绩:最晚那条腿结束满两天的已结算组合单进统计,不受筛选影响", async () => {
    const COMBO_C = `0x03${"c".repeat(60)}`;
    const end = NOW - 5 * 86_400;
    withDb((db) => {
      db.prepare(
        `INSERT INTO combos (combo_id, legs_total, yes_position_id, no_position_id, legs_product, product_at, status, legs_resolved, first_fetched_at, fetched_at, attempts)
         VALUES (?, 2, 'PC_YES', NULL, 0.3, ?, 'won', 2, ?, ?, 0)`,
      ).run(COMBO_C, end - 86_400 + 60, end - 86_400 + 60, end + 3_600);
      const leg = db.prepare(
        `INSERT INTO combo_legs (combo_id, leg_index, position_id, condition_id, market_id, outcome_index, outcome, question, slug, event_slug, event_title, end_date, status, resolved_at, price)
         VALUES (?, ?, NULL, NULL, ?, 0, 'Yes', 'Q?', 'q', ?, '', ?, 'RESOLVED_WIN', ?, 1)`,
      );
      leg.run(
        COMBO_C,
        0,
        "mc0",
        "ev-1",
        new Date(end * 1000).toISOString(),
        end + 1_800,
      );
      leg.run(
        COMBO_C,
        1,
        "mc1",
        "ev-2",
        new Date(end * 1000).toISOString(),
        end + 1_800,
      );
      fill(db, "k5", W3, COMBO_C, "PC_YES", "BUY", 4_000, 0.25, end - 86_400);
    });
    const { body } = await call();
    const all = body.record.groups.find((g: any) => g.key === "all");
    expect(all).toMatchObject({
      combos: 1,
      hits: 1,
      days: 1,
      hitRate: 1,
      avgPrice: 0.25,
      verdict: "thin",
      product: { combos: 1, avgProduct: 0.3 },
    });
    expect(
      body.record.groups.find((g: any) => g.key === "crossGame").combos,
    ).toBe(1);
    expect(body.record.counts.counted).toBe(1);
    // 筛选只管列表:≥$10k 的列表里没有 C,战绩照旧。
    const big = await call("?min=10000&status=open&q=nothing");
    expect(big.body.total).toBe(0);
    expect(big.body.record).toEqual(body.record);
  });
});

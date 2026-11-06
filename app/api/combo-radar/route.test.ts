import { afterAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { contractErrors } from "../../../scripts/openapi/contractCheck";

// 对外组合单雷达:真库(临时文件)+ 真汇总,零上游,没有 mock。鉴权/tier/范围的
// 一致性在 lib/contractRoutes.test.ts;这里只看本地开发(全放行)下的形状与参数。
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
};
const dir = mkdtempSync(join(tmpdir(), "combo-radar-route-"));
process.env.DASH_DB = join(dir, "test.sqlite");
process.env.PUBLIC_READONLY = "false";
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  process.env.DASH_DB = saved.dashDb;
  process.env.PUBLIC_READONLY = saved.publicReadonly;
});

const { GET } = await import("./route");
const { openDb } = await import("../../../lib/db");

const NOW = Math.floor(Date.now() / 1000);
const W1 = "0xab00000000000000000000000000000000000001";
const W2 = "0xab00000000000000000000000000000000000002";
const COMBO_A = `0x03${"a".repeat(60)}`;
const COMBO_B = `0x03${"b".repeat(60)}`;
const CID_LAKERS = `0x${"1".repeat(64)}`;

const call = async (qs = "") => {
  const res = await GET(new Request(`http://localhost/api/combo-radar${qs}`));
  const body = await res.json();
  expect(contractErrors("/api/combo-radar", res.status, body)).toEqual([]);
  return { res, body: body as Record<string, any> };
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
  size: number,
  price: number,
  ts: number,
) =>
  db
    .prepare(
      `INSERT INTO combo_fills (key, tx_hash, wallet, combo_id, position_id, side, size, price, usd, ts, title, name)
       VALUES (?, ?, ?, ?, ?, 'BUY', ?, ?, ?, ?, 'Lakers AND Over 220.5', NULL)`,
    )
    .run(key, key, wallet, combo, pos, size, price, size * price, ts);

describe("GET /api/combo-radar", () => {
  it("引擎还没跑过:空列表,参数回显默认值,带口径与免责声明", async () => {
    const { res, body } = await call();
    expect(res.status).toBe(200);
    expect(body).toMatchObject({
      run: null,
      stale: false,
      status: "all",
      minUsd: 1000,
      wallet: null,
      conditionId: null,
      day: { fills: 0, wallets: 0, usd: 0, payout: 0, biggest: null },
      total: 0,
      fills: [],
      markets: [],
      pendingLegs: 0,
      rules: {
        collectMinUsd: 1000,
        viewDays: 7,
        marketMinCombos: 2,
        productMaxLagMin: 30,
        staleAfterMin: 15,
        keepDays: 90,
        recordGraceDays: 2,
        recordWindowDays: 14,
        recordMinDays: 30,
      },
      record: {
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
    expect(body.record.groups.map((g: any) => g.key)).toEqual([
      "all",
      "legs2",
      "legs3",
      "legs4",
      "legs5plus",
      "sameGame",
      "crossGame",
      "mixed",
    ]);
    expect(body.record.groups[0]).toEqual({
      key: "all",
      combos: 0,
      hits: 0,
      days: 0,
      hitRate: null,
      lo: null,
      hi: null,
      avgPrice: null,
      verdict: "thin",
      product: null,
    });
    expect(body.notice).toContain("不是信号");
  });

  it("枚举参数非法静默回落;wallet / conditionId 格式不对 → 400", async () => {
    const ok = await call("?status=won&minUsd=500");
    expect(ok.res.status).toBe(200);
    expect(ok.body).toMatchObject({ status: "all", minUsd: 1000 });
    for (const [qs, err] of [
      ["?wallet=0x123", "invalid wallet"],
      ["?conditionId=nope", "invalid conditionId"],
    ]) {
      const { res, body } = await call(qs);
      expect(res.status).toBe(400);
      expect(body.error).toBe(err);
    }
  });

  it("按钱包、按腿的市场精确筛;只筛列表,不动概况;读数换分档", async () => {
    withDb((db) => {
      db.prepare(
        "INSERT INTO smart_wallets (address, score, is_whitelist) VALUES (?, 82, 1)",
      ).run(W1);
      db.prepare(
        `INSERT INTO combos (combo_id, legs_total, yes_position_id, no_position_id, legs_product, product_at, status, legs_resolved, first_fetched_at, fetched_at, attempts)
         VALUES (?, 1, 'PA_YES', 'PA_NO', 0.62, ?, 'open', 0, ?, ?, 0)`,
      ).run(COMBO_A, NOW - 590, NOW - 590, NOW - 590);
      db.prepare(
        `INSERT INTO combo_legs (combo_id, leg_index, position_id, condition_id, market_id, outcome_index, outcome, question, slug, event_slug, event_title, end_date, status, resolved_at, price)
         VALUES (?, 0, 'L0', ?, 'm1', 0, 'Lakers', 'Lakers vs. Celtics', 'nba-lal-bos', 'nba-lal-bos', 'Lakers vs. Celtics', NULL, 'OPEN', NULL, 0.62)`,
      ).run(COMBO_A, CID_LAKERS);
      fill(db, "k1", W1, COMBO_A, "PA_YES", 25_000, 0.2, NOW - 600);
      fill(db, "k2", W2, COMBO_B, "PB", 6_000, 0.25, NOW - 300);
    });
    const all = await call();
    expect(all.body.fills.map((f: any) => f.key)).toEqual(["k2", "k1"]);
    const k1 = all.body.fills.find((f: any) => f.key === "k1");
    expect(k1).toMatchObject({
      shares: 25_000,
      reading: { poolStatus: "whitelist", scoreBand: "high" },
    });
    expect(k1.legs[0]).toMatchObject({
      conditionId: CID_LAKERS,
      outcome: "Lakers",
      status: "OPEN",
    });
    expect(JSON.stringify(all.body)).not.toMatch(
      /"score"|"local"|"size"|"positionId"/,
    );

    const mine = await call(`?wallet=${W2.toUpperCase().replace("0X", "0x")}`);
    expect(mine.body.wallet).toBe(W2);
    expect(mine.body.fills.map((f: any) => f.key)).toEqual(["k2"]);
    expect(mine.body.total).toBe(1);
    // 概况不受筛选影响。
    expect(mine.body.day.fills).toBe(2);

    const lakers = await call(`?conditionId=${CID_LAKERS}`);
    expect(lakers.body.fills.map((f: any) => f.key)).toEqual(["k1"]);
    // 两个筛是「且」。
    expect(
      (await call(`?wallet=${W2}&conditionId=${CID_LAKERS}`)).body.total,
    ).toBe(0);
    // 结算战绩不受任何参数影响:A 的腿没写结束时间,B 的腿还没查到。
    expect(mine.body.record).toEqual(all.body.record);
    expect(all.body.record.counts).toMatchObject({
      counted: 0,
      unobservable: 1,
      noLegs: 1,
    });
  });
});

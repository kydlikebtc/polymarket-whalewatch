import { afterAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { contractErrors } from "../../../scripts/openapi/contractCheck";

// 对外持仓榜:真库(临时文件)+ 真汇总,零上游,没有 mock。鉴权/tier/范围的
// 一致性在 lib/contractRoutes.test.ts;这里只看本地开发(全放行)下的形状与参数。
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
};
const dir = mkdtempSync(join(tmpdir(), "holdings-board-route-"));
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
const W3 = "0xab00000000000000000000000000000000000003";
const M_PAIR = `0x${"1".padStart(64, "0")}`;
const M_SOLO = `0x${"2".padStart(64, "0")}`;

const call = async (qs = "") => {
  const res = await GET(new Request(`http://localhost/api/holdings-board${qs}`));
  const body = await res.json();
  expect(contractErrors("/api/holdings-board", res.status, body)).toEqual([]);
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

const insert = (
  db: ReturnType<typeof openDb>,
  wallet: string,
  conditionId: string,
  valueUsd: number,
  title: string,
) =>
  db
    .prepare(
      `INSERT OR REPLACE INTO smart_positions (wallet, condition_id, outcome_index, outcome, title, slug, size, cost_usd, cur_price, value_usd, first_entry_at, fetched_at)
       VALUES (?, ?, 0, 'Yes', ?, 'slug', 10000, 4000, 0.6, ?, ?, ?)`,
    )
    .run(wallet, conditionId, title, valueUsd, NOW - 86_400, NOW - 600);

describe("GET /api/holdings-board", () => {
  it("还没拍过快照:空榜,参数回显默认值,带口径与免责声明", async () => {
    const { res, body } = await call();
    expect(res.status).toBe(200);
    expect(body).toMatchObject({
      snapshotAt: null,
      stale: false,
      run: null,
      hold: "all",
      minWallets: 2,
      conditionId: null,
      total: 0,
      walletsInPlay: 0,
      markets: [],
      rules: {
        walletFloorUsd: 1000,
        hedgeRatio: 2,
        rankCapUsd: 100_000,
        freshDays: 7,
        longDays: 30,
        walletsPerSide: 25,
        snapshotEveryMin: 60,
        staleAfterHours: 3,
      },
    });
    expect(body.notice).toContain("不是信号");
    expect(typeof body.updatedAt).toBe("number");
    expect(body.settlement).toEqual({
      filter: "all",
      checkedAt: null,
      stale: false,
      topMarkets: 50,
      everyMin: 10,
      quietEveryMin: 60,
      staleAfterMin: 30,
      counts: {
        pending: 0,
        proposed: 0,
        challenged: 0,
        disputed: 0,
        resolved: 0,
        unknown: 0,
        missing: 0,
        unchecked: 0,
      },
    });
  });

  it("参数非法静默回落默认值(与 /api/signals 的 windowHours 同一约定)", async () => {
    const { res, body } = await call(
      "?hold=week&minWallets=9&settlement=disputed",
    );
    expect(res.status).toBe(200);
    expect(body).toMatchObject({ hold: "all", minWallets: 2 });
    expect(body.settlement.filter).toBe("all");
  });

  it("conditionId 格式不对 → 400(筛错了市场不能静默给全榜)", async () => {
    const { res, body } = await call("?conditionId=0xnope");
    expect(res.status).toBe(400);
    expect(body.error).toBe("invalid conditionId");
  });

  it("钱包带本站读数(分档,不带原始分);conditionId 精确筛,大小写不敏感", async () => {
    withDb((db) => {
      db.prepare(
        "INSERT INTO smart_wallets (address, score, win_rate, is_whitelist) VALUES (?, 85, 0.6, 1), (?, 65, 0.5, 0), (?, 40, 0.4, 0)",
      ).run(W1, W2, W3);
      insert(db, W1, M_PAIR, 30_000, "Fed cuts in December?");
      insert(db, W2, M_PAIR, 12_000, "Fed cuts in December?");
      insert(db, W3, M_SOLO, 50_000, "Lakers win the title?");
    });
    const { body } = await call();
    expect(body).toMatchObject({ snapshotAt: NOW - 600, total: 1 });
    const [m] = body.markets;
    expect(m.conditionId).toBe(M_PAIR);
    expect(
      m.sides[0].wallets.map((w: any) => [w.wallet, w.reading.scoreBand]),
    ).toEqual([
      [W1, "high"],
      [W2, "mid"],
    ]);
    expect(m.sides[0].wallets[0].reading).toMatchObject({
      poolStatus: "whitelist",
      winRate: 0.6,
    });
    expect(m.sides[0].wallets[0].shares).toBe(10_000);
    expect(JSON.stringify(body)).not.toMatch(/"score"|"isWhitelist"|"size"/);

    const solo = await call(
      `?minWallets=1&conditionId=${M_SOLO.toUpperCase().replace("0X", "0x")}`,
    );
    expect(solo.body.conditionId).toBe(M_SOLO);
    expect(solo.body.markets.map((x: any) => x.conditionId)).toEqual([M_SOLO]);
    // 筛与门槛是「且」:单钱包的市场在默认门槛 2 下筛不出来。
    expect((await call(`?conditionId=${M_SOLO}`)).body.total).toBe(0);
  });

  it("前列市场带结算进度(逐字段投影,提议带那边的名字);settlement=active 只留挑战期或争议中的", async () => {
    withDb((db) => {
      insert(db, W3, M_PAIR, 9_000, "Fed cuts in December?");
      const ins = db.prepare(
        `INSERT OR REPLACE INTO settlement_watch (condition_id, phase, status, verdict, contested, extended_review, expected_at, updated_at, resolved_at, was_arbitrated, phase_since, checked_at, next_check_at)
         VALUES (?, ?, ?, ?, ?, 0, NULL, ?, NULL, NULL, ?, ?, ?)`,
      );
      ins.run(M_PAIR, "challenged", "challenged", "0", 1, NOW - 1200, NOW - 900, NOW - 300, NOW + 300);
      ins.run(M_SOLO, "missing", null, null, 0, null, NOW - 900, NOW - 300, NOW + 3300);
      db.prepare(
        "INSERT OR REPLACE INTO config (key, value) VALUES ('settlement_watch_run', ?)",
      ).run(
        JSON.stringify({
          startedAt: NOW - 310,
          finishedAt: NOW - 300,
          lastOkAt: NOW - 300,
          firstError: "should not leak",
        }),
      );
    });
    const { body } = await call("?minWallets=1");
    expect(body.settlement).toMatchObject({
      filter: "all",
      checkedAt: NOW - 300,
      counts: { challenged: 1, missing: 1, unchecked: 0 },
    });
    const pair = body.markets.find((x: any) => x.conditionId === M_PAIR);
    expect(pair.settlement).toEqual({
      phase: "challenged",
      status: "challenged",
      verdict: { kind: "outcome", index: 0, outcome: "Yes" },
      contested: true,
      extendedReview: false,
      expectedAt: null,
      updatedAt: NOW - 1200,
      resolvedAt: null,
      wasArbitrated: null,
      phaseSince: NOW - 900,
      checkedAt: NOW - 300,
    });
    const solo = body.markets.find((x: any) => x.conditionId === M_SOLO);
    expect(solo.settlement).toMatchObject({ phase: "missing", status: null });
    expect(JSON.stringify(body)).not.toMatch(/firstError|should not leak/);

    const active = await call("?minWallets=1&settlement=active");
    expect(active.body.settlement.filter).toBe("active");
    expect(active.body.markets.map((x: any) => x.conditionId)).toEqual([M_PAIR]);
  });
});

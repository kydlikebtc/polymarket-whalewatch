import { afterAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

// 聪明钱持仓榜路由:真库(临时文件)+ 真汇总,零上游 —— 这里没有任何 mock。
const saved = { dashDb: process.env.DASH_DB };
const dir = mkdtempSync(join(tmpdir(), "holdings-route-"));
process.env.DASH_DB = join(dir, "test.sqlite");
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  process.env.DASH_DB = saved.dashDb;
});

const { GET } = await import("./route");
const { openDb } = await import("../../../lib/db");

const NOW = Math.floor(Date.now() / 1000);
const W1 = "0xab00000000000000000000000000000000000001"; // 手工白名单
const W2 = "0xab00000000000000000000000000000000000002"; // 自动入池
const W3 = "0xab00000000000000000000000000000000000003";
const M_PAIR = `0x${"1".padStart(64, "0")}`;
const M_SOLO = `0x${"2".padStart(64, "0")}`;

const call = async (qs = "") => {
  const res = await GET(new Request(`http://localhost/api/holdings${qs}`));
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

const insert = (
  db: ReturnType<typeof openDb>,
  wallet: string,
  conditionId: string,
  valueUsd: number,
  fetchedAt: number,
  title = "Fed cuts in December?",
) =>
  db
    .prepare(
      `INSERT OR REPLACE INTO smart_positions (wallet, condition_id, outcome_index, outcome, title, slug, size, cost_usd, cur_price, value_usd, first_entry_at, fetched_at)
       VALUES (?, ?, 0, 'Yes', ?, 'fed-dec', 10000, 4000, 0.6, ?, ?, ?)`,
    )
    .run(wallet, conditionId, title, valueUsd, fetchedAt - 86_400, fetchedAt);

describe("GET /api/holdings", () => {
  it("还没拍过快照:空列表、snapshotAt 为 null、不算旧", async () => {
    const { res, body } = await call();
    expect(res.status).toBe(200);
    expect(body).toMatchObject({
      snapshotAt: null,
      stale: false,
      run: null,
      hold: "all",
      minWallets: 2,
      q: "",
      settle: "all",
      total: 0,
      walletsInPlay: 0,
      markets: [],
      map: { byCat: [], byWallet: [], sides: 0, wallets: 0 },
    });
    // 结算进度也还没查过:总览照给,计数全 0。
    expect(body.settlement).toMatchObject({
      checkedAt: null,
      stale: false,
      topMarkets: 50,
    });
  });

  it("筛选参数不认识 → 400", async () => {
    for (const qs of [
      "?hold=week",
      "?min=5",
      "?min=",
      "?min=two",
      "?settle=disputed",
    ]) {
      const { res, body } = await call(qs);
      expect(res.status).toBe(400);
      expect(body.error).toBe("bad hold, min or settle");
    }
  });

  it("默认 ≥2 个钱包;钱包补上本站读数(白名单、评分);上一轮统计不带原始报错", async () => {
    withDb((db) => {
      db.prepare(
        "INSERT INTO smart_wallets (address, score, is_whitelist) VALUES (?, 80, 1), (?, 60, 0), (?, 40, 0)",
      ).run(W1, W2, W3);
      insert(db, W1, M_PAIR, 30_000, NOW - 600);
      insert(db, W2, M_PAIR, 12_000, NOW - 600);
      insert(db, W3, M_SOLO, 50_000, NOW - 600, "Lakers win the title?");
      db.prepare(
        "INSERT OR REPLACE INTO config (key, value) VALUES ('smart_positions_run', ?)",
      ).run(
        JSON.stringify({
          startedAt: NOW - 660,
          finishedAt: NOW - 600,
          pool: 3,
          skippedMm: 1,
          ok: 3,
          failed: 0,
          truncated: 0,
          rows: 3,
          firstError: "smartPositions 429",
        }),
      );
    });
    const { res, body } = await call();
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=60");
    expect(body).toMatchObject({
      snapshotAt: NOW - 600,
      stale: false,
      total: 1,
      walletsInPlay: 3,
    });
    // 这条记录是 2026-11-04 以前的格式:没有变动流的计数,读成 0。
    expect(body.run).toEqual({
      startedAt: NOW - 660,
      finishedAt: NOW - 600,
      pool: 3,
      skippedMm: 1,
      ok: 3,
      failed: 0,
      truncated: 0,
      rows: 3,
      compared: 0,
      moves: 0,
      held: 0,
      exitsUnconfirmed: 0,
      retracted: 0,
      inconsistent: 0,
    });
    const [m] = body.markets;
    expect(m.conditionId).toBe(M_PAIR);
    expect(
      m.sides[0].wallets.map((w: any) => [w.wallet, w.isWhitelist, w.score]),
    ).toEqual([
      [W1, true, 80],
      [W2, false, 60],
    ]);

    const one = await call("?min=1&q=LAKERS");
    expect(one.body.markets.map((x: any) => x.conditionId)).toEqual([M_SOLO]);
    expect(one.body).toMatchObject({ minWallets: 1, q: "LAKERS", total: 1 });
    // 仓位地图是整张快照,不跟筛选走。
    expect(one.body.map).toEqual(body.map);
    expect(body.map.sides).toBeGreaterThanOrEqual(2);
    expect(
      body.map.byCat.flatMap((g: any) =>
        g.tiles.map((x: any) => x.conditionId),
      ),
    ).toEqual(expect.arrayContaining([M_PAIR, M_SOLO]));
    // 持有时长按快照时刻算:这些仓都是快照前 1 天进的 → 刚建仓
    const fresh = await call("?hold=fresh");
    expect(fresh.body.total).toBe(1);
    expect((await call("?hold=long")).body.total).toBe(0);
  });

  it("新快照进来,汇总跟着换;最新快照超过 3 小时标旧", async () => {
    const old = NOW - 4 * 3600;
    withDb((db) => {
      db.prepare("DELETE FROM smart_positions").run();
      insert(db, W1, M_SOLO, 9_000, old, "Lakers win the title?");
      insert(db, W2, M_SOLO, 9_000, old, "Lakers win the title?");
    });
    const { body } = await call();
    expect(body).toMatchObject({ snapshotAt: old, stale: true, total: 1 });
    expect(body.markets[0].conditionId).toBe(M_SOLO);
    expect(body.markets[0].sides[0].walletCount).toBe(2);
  });

  it("前列市场带上结算进度(读本地表,零上游);settle=active 只留挑战期或争议中的", async () => {
    withDb((db) => {
      db.prepare("DELETE FROM smart_positions").run();
      insert(db, W1, M_PAIR, 30_000, NOW - 600);
      insert(db, W2, M_PAIR, 12_000, NOW - 600);
      insert(db, W1, M_SOLO, 9_000, NOW - 600, "Lakers win the title?");
      insert(db, W3, M_SOLO, 9_000, NOW - 600, "Lakers win the title?");
      const ins = db.prepare(
        `INSERT OR REPLACE INTO settlement_watch (condition_id, phase, status, verdict, contested, extended_review, expected_at, updated_at, resolved_at, was_arbitrated, phase_since, checked_at, next_check_at)
         VALUES (?, ?, ?, ?, 0, 0, ?, NULL, NULL, NULL, ?, ?, ?)`,
      );
      ins.run(M_PAIR, "proposed", "proposed", "0", NOW + 3600, NOW - 900, NOW - 300, NOW + 300);
      ins.run(M_SOLO, "pending", "posed", null, null, NOW - 900, NOW - 300, NOW + 3300);
      db.prepare(
        "INSERT OR REPLACE INTO config (key, value) VALUES ('settlement_watch_run', ?)",
      ).run(
        JSON.stringify({
          startedAt: NOW - 310,
          finishedAt: NOW - 300,
          tracked: 2,
          due: 2,
          checked: 2,
          failed: 0,
          changes: 1,
          lastOkAt: NOW - 300,
          firstError: "fetchResolution 503",
        }),
      );
    });
    const { body } = await call();
    expect(body.total).toBe(2);
    expect(body.settlement).toEqual({
      checkedAt: NOW - 300,
      stale: false,
      topMarkets: 50,
      counts: {
        pending: 1,
        proposed: 1,
        challenged: 0,
        disputed: 0,
        resolved: 0,
        unknown: 0,
        missing: 0,
        unchecked: 0,
      },
    });
    const pair = body.markets.find((x: any) => x.conditionId === M_PAIR);
    expect(pair.settlement).toEqual({
      phase: "proposed",
      status: "proposed",
      verdict: { kind: "outcome", index: 0 },
      verdictOutcome: "Yes",
      contested: false,
      extendedReview: false,
      expectedAt: NOW + 3600,
      updatedAt: null,
      resolvedAt: null,
      wasArbitrated: null,
      phaseSince: NOW - 900,
      checkedAt: NOW - 300,
    });
    const solo = body.markets.find((x: any) => x.conditionId === M_SOLO);
    expect(solo.settlement.phase).toBe("pending");

    const active = await call("?settle=active");
    expect(active.body).toMatchObject({ settle: "active", total: 1 });
    expect(active.body.markets.map((x: any) => x.conditionId)).toEqual([M_PAIR]);
  });
});

import { afterAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

// 持仓变动流路由:真库(临时文件),零上游 —— 这里没有任何 mock。
const saved = { dashDb: process.env.DASH_DB };
const dir = mkdtempSync(join(tmpdir(), "holdings-moves-route-"));
process.env.DASH_DB = join(dir, "test.sqlite");
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  process.env.DASH_DB = saved.dashDb;
});

const { GET } = await import("./route");
const { openDb } = await import("../../../../lib/db");
const { insertMove } = await import("../../../../lib/positionMoves");

const NOW = Math.floor(Date.now() / 1000);
const SNAP = NOW - 600; // 最近一次快照:10 分钟前
const W1 = "0xab00000000000000000000000000000000000001"; // 手工白名单
const W2 = "0xab00000000000000000000000000000000000002";
const M1 = `0x${"1".padStart(64, "0")}`;
const M2 = `0x${"2".padStart(64, "0")}`;

const call = async (qs = "") => {
  const res = await GET(
    new Request(`http://localhost/api/holdings/moves${qs}`),
  );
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

const move = (
  db: ReturnType<typeof openDb>,
  over: Partial<Parameters<typeof insertMove>[1]>,
) =>
  insertMove(db, {
    ts: SNAP,
    prevTs: SNAP - 3600,
    wallet: W1,
    conditionId: M1,
    outcomeIndex: 0,
    kind: "open",
    sizeBefore: 0,
    sizeAfter: 10_000,
    costBefore: 0,
    costAfter: 4_000,
    price: 0.42,
    usd: 4_200,
    outcome: "Yes",
    title: "Fed cuts in December?",
    slug: "fed-dec",
    eventSlug: "fed",
    endDate: "2026-12-10",
    name: "Whale",
    ...over,
  });

describe("GET /api/holdings/moves", () => {
  it("还没有任何记录:空列表、快照时刻为 null、不算旧", async () => {
    const { res, body } = await call();
    expect(res.status).toBe(200);
    expect(body).toMatchObject({
      snapshotAt: null,
      stale: false,
      run: null,
      kind: "all",
      hours: 24,
      minUsd: 1000,
      q: "",
      total: 0,
      firstTs: null,
      moves: [],
    });
    expect(body.summary.open).toEqual({ moves: 0, wallets: 0, usd: 0 });
  });

  it("参数不认识 → 400", async () => {
    for (const qs of [
      "?kind=sell",
      "?hours=12",
      "?min=500",
      "?min=",
      "?hours=day",
    ]) {
      const { res, body } = await call(qs);
      expect(res.status).toBe(400);
      expect(body.error).toBe("bad kind, hours or min");
    }
  });

  it("时间窗从最近一次快照往回算;钱包补上本站读数;上一轮统计不带原始报错", async () => {
    withDb((db) => {
      db.prepare(
        "INSERT INTO smart_wallets (address, score, is_whitelist) VALUES (?, 81.6, 1), (?, 55, 0)",
      ).run(W1, W2);
      db.prepare(
        "INSERT INTO smart_positions_wallets (wallet, fetched_at, complete) VALUES (?, ?, 1), (?, ?, 1)",
      ).run(W1, SNAP, W2, SNAP);
      move(db, {});
      move(db, {
        wallet: W2,
        conditionId: M2,
        kind: "exit",
        sizeBefore: 5_000,
        sizeAfter: 0,
        costBefore: 2_000,
        costAfter: 0,
        usd: 12_000,
        title: "BTC above 100k?",
        name: null,
      });
      move(db, {
        ts: SNAP - 2 * 86_400,
        prevTs: SNAP - 2 * 86_400 - 3600,
        conditionId: M2,
        kind: "add",
        sizeBefore: 1_000,
        usd: 2_000,
      });
      db.prepare(
        "INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)",
      ).run(
        "smart_positions_run",
        JSON.stringify({
          startedAt: SNAP - 60,
          finishedAt: SNAP,
          pool: 2,
          skippedMm: 0,
          ok: 2,
          failed: 0,
          truncated: 0,
          rows: 7,
          firstError: "secret upstream url",
          compared: 2,
          moves: 2,
          held: 0,
          exitsUnconfirmed: 1,
          retracted: 0,
          inconsistent: 0,
        }),
      );
    });
    const { res, body } = await call();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, max-age=60");
    expect(body.snapshotAt).toBe(SNAP);
    expect(body.stale).toBe(false);
    expect(body.total).toBe(2); // 两天前那笔不在 24 小时窗里
    expect(
      body.moves.map((m: any) => [m.kind, m.score, m.isWhitelist]),
    ).toEqual([
      ["exit", 55, false],
      ["open", 81.6, true],
    ]);
    expect(body.moves[1]).toMatchObject({
      key: `${SNAP}:${W1}:${M1}:0`,
      tradePrice: 0.4,
      bothSides: false,
    });
    expect(body.run).toMatchObject({ exitsUnconfirmed: 1, compared: 2 });
    expect(body.run.firstError).toBeUndefined();
    expect(body.firstTs).toBe(SNAP - 2 * 86_400);

    const week = await call("?hours=168&kind=add");
    expect(week.body.total).toBe(1);
    expect(week.body.summary.open.moves).toBe(1);
    expect((await call("?min=10000")).body.total).toBe(1);
    expect((await call("?q=btc")).body.moves[0].title).toBe("BTC above 100k?");
  });

  it("最近一次快照超过 3 小时:标旧", async () => {
    withDb((db) =>
      db
        .prepare("UPDATE smart_positions_wallets SET fetched_at = ?")
        .run(NOW - 4 * 3600),
    );
    const { body } = await call();
    expect(body.stale).toBe(true);
  });
});

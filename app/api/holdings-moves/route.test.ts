import { afterAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { contractErrors } from "../../../scripts/openapi/contractCheck";

// 对外持仓变动流:真库(临时文件),零上游,没有 mock。鉴权/tier/范围的一致性在
// lib/contractRoutes.test.ts;这里只看本地开发(全放行)下的形状与参数。
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
};
const dir = mkdtempSync(join(tmpdir(), "holdings-moves-contract-"));
process.env.DASH_DB = join(dir, "test.sqlite");
process.env.PUBLIC_READONLY = "false";
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  process.env.DASH_DB = saved.dashDb;
  process.env.PUBLIC_READONLY = saved.publicReadonly;
});

const { GET } = await import("./route");
const { openDb } = await import("../../../lib/db");
const { insertMove } = await import("../../../lib/positionMoves");

const NOW = Math.floor(Date.now() / 1000);
const SNAP = NOW - 600;
const W1 = "0xab00000000000000000000000000000000000001";
const W2 = "0xab00000000000000000000000000000000000002";
const M1 = `0x${"1".padStart(64, "0")}`;
const M2 = `0x${"2".padStart(64, "0")}`;

const call = async (qs = "") => {
  const res = await GET(
    new Request(`http://localhost/api/holdings-moves${qs}`),
  );
  const body = await res.json();
  expect(contractErrors("/api/holdings-moves", res.status, body)).toEqual([]);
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

describe("GET /api/holdings-moves", () => {
  it("还没有任何记录:空列表,参数回显默认值,带口径与免责声明", async () => {
    const { res, body } = await call();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBeNull();
    expect(body).toMatchObject({
      snapshotAt: null,
      stale: false,
      run: null,
      kind: "all",
      windowHours: 24,
      minUsd: 1000,
      wallet: null,
      conditionId: null,
      firstTs: null,
      total: 0,
      moves: [],
      rules: {
        moveFloorUsd: 1000,
        keepDays: 30,
        snapshotEveryMin: 60,
        staleAfterHours: 3,
        maxMoves: 200,
      },
    });
    expect(body.since).toBe(body.updatedAt - 24 * 3600);
    expect(Object.keys(body.summary).sort()).toEqual([
      "add",
      "exit",
      "open",
      "reduce",
    ]);
    expect(body.notice).toContain("不是信号");
  });

  it("参数非法静默回落默认值(与 /api/signals 的 windowHours 同一约定)", async () => {
    const { res, body } = await call("?kind=sell&windowHours=12&minUsd=500");
    expect(res.status).toBe(200);
    expect(body).toMatchObject({ kind: "all", windowHours: 24, minUsd: 1000 });
  });

  it("wallet / conditionId 格式不对 → 400(筛错了对象不能静默给全量)", async () => {
    const bad = await call("?wallet=0x123");
    expect(bad.res.status).toBe(400);
    expect(bad.body.error).toBe("invalid wallet");
    const badCid = await call("?conditionId=0xnope");
    expect(badCid.res.status).toBe(400);
    expect(badCid.body.error).toBe("invalid conditionId");
  });

  it("钱包带本站读数(分档,不带原始分);时间窗从最近一次快照往回算;wallet / conditionId 精确筛", async () => {
    withDb((db) => {
      db.prepare(
        "INSERT INTO smart_wallets (address, score, win_rate, is_whitelist) VALUES (?, 85, 0.6, 1), (?, 65, 0.5, 0)",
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
    const { body } = await call();
    expect(body).toMatchObject({
      snapshotAt: SNAP,
      since: SNAP - 24 * 3600,
      stale: false,
      total: 2, // 两天前那笔不在 24 小时窗里
      firstTs: SNAP - 2 * 86_400,
    });
    expect(
      body.moves.map((m: any) => [m.kind, m.wallet, m.reading.scoreBand]),
    ).toEqual([
      ["exit", W2, "mid"],
      ["open", W1, "high"],
    ]);
    expect(body.moves[1]).toMatchObject({
      key: `${SNAP}:${W1}:${M1}:0`,
      sharesBefore: 0,
      sharesAfter: 10_000,
      tradePrice: 0.4,
      bothSides: false,
      reading: { poolStatus: "whitelist", winRate: 0.6 },
    });
    expect(body.run).toEqual({
      finishedAt: SNAP,
      pool: 2,
      skippedMm: 0,
      ok: 2,
      failed: 0,
      truncated: 0,
      compared: 2,
      moves: 2,
      held: 0,
      exitsUnconfirmed: 1,
      retracted: 0,
      inconsistent: 0,
    });
    expect(JSON.stringify(body)).not.toMatch(
      /"score"|"isWhitelist"|"sizeBefore"|"firstError"/,
    );

    // 精确筛,大小写不敏感;与时间窗、kind 是「且」,summary 也跟着筛(不看 kind)。
    const w1 = await call(
      `?windowHours=168&wallet=${W1.toUpperCase().replace("0X", "0x")}`,
    );
    expect(w1.body.wallet).toBe(W1);
    expect(w1.body.total).toBe(2);
    expect(w1.body.summary.exit.moves).toBe(0);
    const m2 = await call(`?windowHours=168&kind=add&conditionId=${M2}`);
    expect(m2.body.moves.map((m: any) => [m.kind, m.wallet])).toEqual([
      ["add", W1],
    ]);
    expect(m2.body.summary.exit.moves).toBe(1);
    expect((await call("?minUsd=10000")).body.total).toBe(1);
  });
});

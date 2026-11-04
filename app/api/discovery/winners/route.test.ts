import { afterAll, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import type { BigWin } from "../../../../lib/bigWinners";
import type { LeaderboardRow } from "../../../../lib/leaderboard";

// 发现页大赢家路由。真库(临时文件)+ 真组装;只 mock 两个打上游的函数。
const up = vi.hoisted(() => ({
  fetchBiggestWinners: vi.fn(),
  fetchLeaderboard: vi.fn(),
}));
vi.mock("../../../../lib/bigWinners", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../../../lib/bigWinners")>();
  return { ...actual, fetchBiggestWinners: up.fetchBiggestWinners };
});
vi.mock("../../../../lib/leaderboard", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../../../lib/leaderboard")>();
  return { ...actual, fetchLeaderboard: up.fetchLeaderboard };
});

const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
};
const dir = mkdtempSync(join(tmpdir(), "discovery-winners-route-"));
process.env.DASH_DB = join(dir, "test.sqlite");
process.env.PUBLIC_READONLY = "false";
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  process.env.DASH_DB = saved.dashDb;
  process.env.PUBLIC_READONLY = saved.publicReadonly;
});

const { GET } = await import("./route");
const { openDb } = await import("../../../../lib/db");

const NOW = Math.floor(Date.now() / 1000);
const W_WHITE = "0xab00000000000000000000000000000000000001";
const W_NEW = "0xab00000000000000000000000000000000000002";
const W_LATE = "0xab00000000000000000000000000000000000003";

{
  const db = openDb(process.env.DASH_DB as string);
  db.prepare(
    "INSERT INTO smart_wallets (address, score, win_rate, is_whitelist) VALUES (?, ?, ?, 1)",
  ).run(W_WHITE, 77, 0.6);
  db.close();
}

const win = (rank: number, wallet: string, over: Partial<BigWin> = {}) =>
  ({
    rank,
    kind: "market",
    wallet,
    name: null,
    pnlUsd: 100_000 / rank,
    costUsd: 50_000,
    payoutUsd: 50_000 + 100_000 / rank,
    resolvedAt: NOW - 3600,
    conditionId: `0x${String(rank).padStart(64, "0")}`,
    eventSlug: "e",
    title: `T${rank}`,
    ...over,
  }) satisfies BigWin;

const board = (wallets: string[]): LeaderboardRow[] =>
  wallets.map((w, i) => ({
    rank: i + 1,
    proxyWallet: w,
    userName: "",
    vol: 0,
    pnl: 1000 - i,
  }));

const call = async (qs: string) => {
  const res = await GET(
    new Request(`http://localhost/api/discovery/winners${qs}`),
  );
  return { res, body: (await res.json()) as Record<string, any> };
};

describe("GET /api/discovery/winners", () => {
  it("时段或分类不认识 → 400,不打上游", async () => {
    for (const qs of ["?period=month", "?category=politics", "?period="]) {
      const { res, body } = await call(qs);
      expect(res.status).toBe(400);
      expect(body.error).toBe("bad period or category");
    }
    expect(up.fetchBiggestWinners).not.toHaveBeenCalled();
    expect(up.fetchLeaderboard).not.toHaveBeenCalled();
  });

  it("大赢家整批抛错 → 500 封套(与成功同形),不缓存失败", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    up.fetchBiggestWinners.mockRejectedValueOnce(
      new Error("fetchBiggestWinners 503"),
    );
    up.fetchLeaderboard.mockResolvedValueOnce([]);
    const { res, body } = await call("?period=week&category=combos");
    expect(res.status).toBe(500);
    expect(body).toEqual({
      winners: [],
      board: null,
      error: "fetchBiggestWinners 503",
    });

    up.fetchBiggestWinners.mockResolvedValueOnce([win(1, W_NEW)]);
    up.fetchLeaderboard.mockResolvedValueOnce([]);
    const retry = await call("?period=week&category=combos");
    expect(retry.res.status).toBe(200);
    expect(retry.body.winners).toHaveLength(1);
  });

  it("默认今天 · 全部;两个上游各一次;本站读数现读本地;同一键 10 分钟内只打一次上游", async () => {
    up.fetchBiggestWinners.mockResolvedValue([
      win(2, W_NEW),
      win(1, W_WHITE),
      win(3, W_LATE, { resolvedAt: NOW - 5 * 86_400 }), // 窗口外
    ]);
    up.fetchLeaderboard.mockResolvedValue(board([W_WHITE, W_NEW]));
    const before = up.fetchBiggestWinners.mock.calls.length;
    const { res, body } = await call("");
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=60");
    expect(up.fetchBiggestWinners).toHaveBeenLastCalledWith("day", "overall");
    expect(up.fetchLeaderboard).toHaveBeenLastCalledWith({
      period: "DAY",
      maxEntries: 100,
      category: undefined,
      cacheBust: true,
    });
    expect(body).toMatchObject({
      period: "day",
      category: "overall",
      droppedStale: 1,
    });
    expect(body.winners.map((w: any) => [w.wallet, w.local.status])).toEqual([
      [W_NEW, "none"],
      [W_WHITE, "whitelist"],
    ]);
    expect(body.board).toMatchObject({ size: 2, inPool: 1 });
    expect(body.board.newFaces.map((r: any) => r.wallet)).toEqual([W_NEW]);

    // 缓存命中:上游不再打,但池子变了,本站读数跟着变。
    const db = openDb(process.env.DASH_DB as string);
    db.prepare(
      "INSERT INTO smart_wallets (address, score, is_whitelist) VALUES (?, ?, 0)",
    ).run(W_NEW, 41);
    db.close();
    const again = await call("?period=day&category=overall");
    expect(up.fetchBiggestWinners.mock.calls.length).toBe(before + 1);
    expect(again.body.winners[0].local).toMatchObject({
      status: "pool",
      score: 41,
    });
    expect(again.body.board.newFaces).toEqual([]);
  });

  it("每行带回溯(读本地告警与结算);池外的钱包记成线索,同一份快照只记一次", async () => {
    const W_LEAD = "0xab00000000000000000000000000000000000004";
    const M = `0x${"c1".repeat(32)}`;
    const resolvedAt = NOW - 2 * 3600;
    const db = openDb(process.env.DASH_DB as string);
    db.prepare(
      "INSERT INTO market_meta (condition_id, meta_json, fetched_at) VALUES (?, ?, ?)",
    ).run(
      M,
      JSON.stringify({ conditionId: M, closed: true, outcomePrices: [1, 0] }),
      NOW,
    );
    db.prepare(
      "INSERT INTO alerts (type, dedup_key, payload, created_at) VALUES ('large', 'k-lead', ?, ?)",
    ).run(
      JSON.stringify({
        proxyWallet: W_LEAD,
        side: "BUY",
        conditionId: M,
        outcomeIndex: 0,
        price: 0.35,
      }),
      resolvedAt - 2 * 86_400,
    );
    db.close();
    up.fetchBiggestWinners.mockResolvedValue([
      win(1, W_LEAD, { conditionId: M, resolvedAt }),
      win(2, W_WHITE, { kind: "combo", conditionId: null }),
    ]);
    up.fetchLeaderboard.mockResolvedValue([]);

    const { res, body } = await call("?period=week&category=overall");
    expect(res.status).toBe(200);
    expect(body.winners[0].backtrack).toEqual({
      status: "flagged",
      outcomeIndex: 0,
      first: { source: "alert", at: resolvedAt - 2 * 86_400, price: 0.35 },
      leadSec: 2 * 86_400,
      counts: { alert: 1, consensus: 0, holdings: 0 },
    });
    expect(body.winners[1].backtrack).toBeNull();
    expect(body.holdingsArchiveFrom).toBeNull();
    // 池外的那个记了一行,白名单钱包不是线索(前面几条用例记过的也在表里)。
    const check = openDb(process.env.DASH_DB as string);
    const leads = check
      .prepare("SELECT wallet, first_status FROM winner_leads")
      .all() as { wallet: string; first_status: string }[];
    expect(leads).toContainEqual({ wallet: W_LEAD, first_status: "none" });
    expect(leads.map((l) => l.wallet)).not.toContain(W_WHITE);
    expect(body.leads).toMatchObject({
      logged: leads.length,
      matured: 0,
      passed: 0,
      checkDays: 30,
    });

    // 同一份快照(缓存命中)再组装:不再写库。
    const seen = () =>
      (
        check
          .prepare("SELECT last_seen_at FROM winner_leads WHERE wallet = ?")
          .get(W_LEAD) as { last_seen_at: number }
      ).last_seen_at;
    const first = seen();
    check
      .prepare("UPDATE winner_leads SET last_seen_at = 1 WHERE wallet = ?")
      .run(W_LEAD);
    await call("?period=week&category=overall");
    expect(seen()).toBe(1);
    check
      .prepare("UPDATE winner_leads SET last_seen_at = ? WHERE wallet = ?")
      .run(first, W_LEAD);
    check.close();
  });

  it("榜单挂了只降级那张表:board 为 null,大赢家照出;分类原样传给两个上游", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    up.fetchBiggestWinners.mockResolvedValueOnce([win(1, W_NEW)]);
    up.fetchLeaderboard.mockRejectedValueOnce(
      new Error("fetchLeaderboard 502"),
    );
    const { res, body } = await call("?period=week&category=esports");
    expect(res.status).toBe(200);
    expect(up.fetchBiggestWinners).toHaveBeenLastCalledWith("week", "esports");
    expect(up.fetchLeaderboard).toHaveBeenLastCalledWith(
      expect.objectContaining({ period: "WEEK", category: "esports" }),
    );
    expect(body.board).toBeNull();
    expect(body.winners.map((w: any) => w.wallet)).toEqual([W_NEW]);
  });
});

import { afterAll, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import type { BigWin } from "../../../lib/bigWinners";
import type { LeaderboardRow } from "../../../lib/leaderboard";
import { contractErrors } from "../../../scripts/openapi/contractCheck";

// 对外大赢家。真库(临时文件)+ 真组装 + 真共享缓存;只 mock 两个打上游的函数。
// 鉴权/tier/范围/限流的一致性在 lib/contractRoutes.test.ts。
const up = vi.hoisted(() => ({
  fetchBiggestWinners: vi.fn(),
  fetchLeaderboard: vi.fn(),
}));
vi.mock("../../../lib/bigWinners", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../../lib/bigWinners")>();
  return { ...actual, fetchBiggestWinners: up.fetchBiggestWinners };
});
vi.mock("../../../lib/leaderboard", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../../lib/leaderboard")>();
  return { ...actual, fetchLeaderboard: up.fetchLeaderboard };
});

const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
};
const dir = mkdtempSync(join(tmpdir(), "big-winners-route-"));
process.env.DASH_DB = join(dir, "test.sqlite");
process.env.PUBLIC_READONLY = "false";
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  process.env.DASH_DB = saved.dashDb;
  process.env.PUBLIC_READONLY = saved.publicReadonly;
});

const { GET } = await import("./route");
const { GET: siteGET } = await import("../discovery/winners/route");
const { openDb } = await import("../../../lib/db");

const NOW = Math.floor(Date.now() / 1000);
const W_WHITE = "0xab00000000000000000000000000000000000001";
const W_NEW = "0xab00000000000000000000000000000000000002";
{
  const db = openDb(process.env.DASH_DB as string);
  db.prepare(
    "INSERT INTO smart_wallets (address, score, win_rate, is_whitelist) VALUES (?, 83, 0.6, 1)",
  ).run(W_WHITE);
  db.close();
}

const win = (rank: number, wallet: string): BigWin => ({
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
});
const board = (wallets: string[]): LeaderboardRow[] =>
  wallets.map((w, i) => ({
    rank: i + 1,
    proxyWallet: w,
    userName: "",
    vol: 0,
    pnl: 1000 - i,
  }));

const call = async (qs = "") => {
  const res = await GET(new Request(`http://localhost/api/big-winners${qs}`));
  const body = await res.json();
  expect(contractErrors("/api/big-winners", res.status, body)).toEqual([]);
  return { res, body: body as Record<string, any> };
};

describe("GET /api/big-winners", () => {
  it("上游没答上来 → 502(稍后重试),不缓存失败", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    up.fetchBiggestWinners.mockRejectedValueOnce(new Error("503"));
    up.fetchLeaderboard.mockResolvedValueOnce([]);
    const { res, body } = await call("?period=week&category=combos");
    expect(res.status).toBe(502);
    expect(body.error).toContain("retry shortly");

    up.fetchBiggestWinners.mockResolvedValueOnce([win(1, W_NEW)]);
    up.fetchLeaderboard.mockResolvedValueOnce([]);
    expect((await call("?period=week&category=combos")).res.status).toBe(200);
  });

  it("参数非法静默回落;本站读数换分档;与站内共用同一份上游缓存", async () => {
    up.fetchBiggestWinners.mockResolvedValue([win(2, W_NEW), win(1, W_WHITE)]);
    up.fetchLeaderboard.mockResolvedValue(board([W_WHITE, W_NEW]));
    const before = up.fetchBiggestWinners.mock.calls.length;
    const { res, body } = await call("?period=month&category=politics");
    expect(res.status).toBe(200);
    expect(body).toMatchObject({ period: "day", category: "overall" });
    expect(body.winners.map((w: any) => [w.wallet, w.reading])).toEqual([
      [
        W_NEW,
        {
          poolStatus: "none",
          scoreBand: null,
          winRate: null,
          isMarketMaker: false,
        },
      ],
      [
        W_WHITE,
        {
          poolStatus: "whitelist",
          scoreBand: "high",
          winRate: 0.6,
          isMarketMaker: false,
        },
      ],
    ]);
    expect(body.board).toMatchObject({ size: 2, inPool: 1 });
    expect(body.board.newFaces.map((r: any) => r.wallet)).toEqual([W_NEW]);
    // 回溯(本地没有任何记录:照实是 missed)与线索读数(池外的 W_NEW 记了一行)。
    expect(body.winners[0].backtrack).toMatchObject({
      status: "missed",
      first: null,
      counts: { alert: 0, consensus: 0, holdings: 0 },
    });
    expect(body.holdingsArchiveFrom).toBeNull();
    expect(body.leads).toMatchObject({ logged: 1, checkDays: 30 });
    expect(body.notice).toContain("不是信号");
    expect(JSON.stringify(body)).not.toMatch(/"score"|"local"/);

    // 站内同一个键命中同一份缓存:上游不再打第二次。
    const site = await siteGET(
      new Request("http://localhost/api/discovery/winners"),
    );
    expect(site.status).toBe(200);
    expect(up.fetchBiggestWinners.mock.calls.length).toBe(before + 1);
  });
});

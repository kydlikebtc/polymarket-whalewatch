import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BOARD_TOP,
  composeWinnersView,
  displayName,
  fetchBiggestWinners,
  keepInWindow,
  lookupWallets,
  parseBiggestWinners,
  WINNERS_LIMIT,
  type BigWin,
  type WalletLocal,
} from "./bigWinners";
import { openDb } from "./db";
import type { LeaderboardRow } from "./leaderboard";

const NOW = 1_793_700_000; // 2026-11-03 ~10:40Z

// /v2/biggest-winners 的线上原样行(2026-11-03 实测)。
const LIVE_ESPORTS_DAY_1 = {
  win_rank: 1,
  kind: "market",
  user_id: "0x549b491ac7f6a675b56ff0a261d147daa73ac0ae",
  pnl: 477951.460694,
  initial_value: 398048.0420508087,
  final_value: 875999.5027448088,
  resolved_at: 1793627662,
  condition_id:
    "0x2ed08573267f5cfc1cbc1eec4e8b5dc7fd6e7e918dfcfd8b2684686166de66f8",
  position_id:
    "1337123143861361613883572670093078284361532761465949583341340428966274606564",
  event_id: 1224474,
  event_slug: "cs2-navi-fal2-2026-11-02",
  event_title:
    "Counter-Strike: Natus Vincere vs Team Falcons (BO3) - IEM Beijing Group A",
  user_name: "Thunderous-Authoritarian-Snarl",
  profile_image: "",
};
// 自动名:「0x<地址>-<毫秒>」。
const LIVE_DAY_2 = {
  win_rank: 2,
  kind: "market",
  user_id: "0x2c335066fe58fe9237c3d3dc7b275c2a034a0563",
  pnl: 366191.8688,
  initial_value: 31842.771200000003,
  final_value: 398034.64,
  resolved_at: 1793686165,
  condition_id:
    "0xf9b2f8ab725878d66ca93cf506c418aaf9e146bb6e550442d7a88e95fc63891f",
  position_id:
    "78479722011507422687493549029738259828276929024810770555596770992298038113402",
  event_id: 1264479,
  event_slug: "nba-phx-gsw-2026-11-02",
  event_title: "Suns vs. Warriors",
  user_name: "0x2c335066FE58fe9237c3d3Dc7b275C2a034a0563-1759935795465",
  profile_image: "",
};
const LIVE_DAY_3 = {
  win_rank: 3,
  kind: "market",
  user_id: "0xf0318c32136c2db7fec88b84869aee6a1106c80c",
  pnl: 320861.242753,
  initial_value: 333192.77724654,
  final_value: 654054.01999954,
  resolved_at: 1793674225,
  condition_id:
    "0x9d82c253fe99ec963d2d641e99f6c608524d0fe61a5ded02b81ef75abc9a6ed0",
  position_id:
    "15701212688873377952092186496917728612028878645819632738234345329492180381952",
  event_id: 1262956,
  event_slug: "nba-okc-cle-2026-11-02",
  event_title: "Thunder vs. Cavaliers",
  user_name: "BreakTheBank",
  profile_image: "",
};
// 组合单:event_id 0、event_slug 空、condition_id 是合成的 0x03…,用户名是地址。
const LIVE_COMBO_1 = {
  win_rank: 1,
  kind: "combo",
  user_id: "0x2b9653d5e0a68b4867eacfa26cfa04c3802831b1",
  pnl: 61904.62690100001,
  initial_value: 148340.449898,
  final_value: 210245.076799,
  resolved_at: 1793656546,
  condition_id:
    "0x035557dbe733d532cd45fb9a49a819d8d00000000000000000000000000000",
  position_id:
    "1507726926764914873408532459290365721857062971627674650875091705595185594369",
  event_id: 0,
  event_slug: "",
  event_title:
    "Will Atalanta BC win on 2026-11-02? / Will ACF Fiorentina win on 2026-11-02?",
  user_name: "0x2b9653d5e0a68b4867eacfa26cfa04c3802831b1",
  profile_image: "",
};
// CDN 钉住的旧页:week + limit=3 返回的 9 月行(距今 47 天)。
const LIVE_STALE_WEEK_1 = {
  win_rank: 1,
  kind: "market",
  user_id: "0x58b3380f71bd6c706dd398a5e60bde55fa3a653c",
  pnl: 4673440.114347,
  initial_value: 1385975.4288558525,
  final_value: 6059415.543202852,
  resolved_at: 1789594827,
  condition_id:
    "0x876506d8b2bd7a0d3fa4fe18c024eee6e1dd81ee24c26795dadd6cfe4a7b5d0d",
  position_id:
    "2881957189963819690709899387312951271986076905757701114514025622922000576600",
  event_id: 481717,
  event_slug: "fed-decision-in-september-762",
  event_title: "Fed Decision in September?",
  user_name: "timetowander",
  profile_image: "",
};

const win = (over: Partial<BigWin> = {}): BigWin => ({
  rank: 1,
  kind: "market",
  wallet: "0x" + "a".repeat(40),
  name: null,
  pnlUsd: 1000,
  costUsd: 500,
  payoutUsd: 1500,
  resolvedAt: NOW - 600,
  conditionId: "0x" + "1".repeat(64),
  eventSlug: "e",
  title: "T",
  ...over,
});

const local = (over: Partial<WalletLocal> = {}): WalletLocal => ({
  status: "none",
  score: null,
  winRate: null,
  isMarketMaker: false,
  ...over,
});

const boardRow = (
  rank: number,
  wallet: string,
  over: Partial<LeaderboardRow> = {},
): LeaderboardRow => ({
  rank,
  proxyWallet: wallet,
  userName: "",
  vol: 0,
  pnl: 10_000 - rank,
  ...over,
});

// 带字母的地址,才测得出大小写。
const addr = (n: number) => `0xab${n.toString(16).padStart(38, "0")}`;
const upper = (a: string) => `0x${a.slice(2).toUpperCase()}`;

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("displayName", () => {
  it("真名照用,超长截断;自动名(地址复读、带毫秒后缀、截断地址)与空串给 null", () => {
    expect(displayName("Thunderous-Authoritarian-Snarl")).toBe(
      "Thunderous-Authoritarian-Snarl",
    );
    expect(displayName("  BreakTheBank ")).toBe("BreakTheBank");
    expect(displayName("x".repeat(45))).toBe(`${"x".repeat(40)}…`);
    for (const auto of [
      "0x2c335066FE58fe9237c3d3Dc7b275C2a034a0563-1759935795465",
      "0x2b9653d5e0a68b4867eacfa26cfa04c3802831b1",
      "0xC9BFc7986767173b4f1c3FC9B2c6b255F",
      "",
      "   ",
      null,
      undefined,
    ]) {
      expect(displayName(auto)).toBeNull();
    }
  });
});

describe("parseBiggestWinners", () => {
  it("线上原样行:地址与 condition id 转小写,按名次排;自动名给 null", () => {
    const rows = parseBiggestWinners({
      data: [LIVE_DAY_3, LIVE_ESPORTS_DAY_1, LIVE_DAY_2],
    });
    expect(rows.map((r) => r.rank)).toEqual([1, 2, 3]);
    expect(rows[0]).toEqual({
      rank: 1,
      kind: "market",
      wallet: "0x549b491ac7f6a675b56ff0a261d147daa73ac0ae",
      name: "Thunderous-Authoritarian-Snarl",
      pnlUsd: 477951.460694,
      costUsd: 398048.0420508087,
      payoutUsd: 875999.5027448088,
      resolvedAt: 1793627662,
      conditionId:
        "0x2ed08573267f5cfc1cbc1eec4e8b5dc7fd6e7e918dfcfd8b2684686166de66f8",
      eventSlug: "cs2-navi-fal2-2026-11-02",
      title:
        "Counter-Strike: Natus Vincere vs Team Falcons (BO3) - IEM Beijing Group A",
    });
    expect(rows[1].name).toBeNull();
    expect(rows[1].wallet).toBe("0x2c335066fe58fe9237c3d3dc7b275c2a034a0563");
  });

  it("组合单:合成 id 不当市场(conditionId null),空 slug 给 null,标题保留各条腿", () => {
    const [combo] = parseBiggestWinners({ data: [LIVE_COMBO_1] });
    expect(combo).toMatchObject({
      kind: "combo",
      conditionId: null,
      eventSlug: null,
      name: null,
      title:
        "Will Atalanta BC win on 2026-11-02? / Will ACF Fiorentina win on 2026-11-02?",
    });
  });

  it("坏行单独跳过;数字串照读;不是 v2 封套给空", () => {
    const rows = parseBiggestWinners({
      data: [
        { ...LIVE_DAY_3, user_id: "not-a-wallet" },
        { ...LIVE_DAY_3, win_rank: 4, pnl: "lots" },
        { ...LIVE_DAY_3, win_rank: 5, kind: "parlay" },
        { ...LIVE_DAY_3, win_rank: 6, condition_id: "0xshort" },
        { ...LIVE_DAY_3, win_rank: 7, pnl: "123.5", event_title: null },
        null,
        "row",
      ],
    });
    expect(rows.map((r) => [r.rank, r.conditionId, r.pnlUsd, r.title])).toEqual(
      [
        [6, null, LIVE_DAY_3.pnl, LIVE_DAY_3.event_title],
        [7, LIVE_DAY_3.condition_id, 123.5, ""],
      ],
    );
    expect(parseBiggestWinners(null)).toEqual([]);
    expect(parseBiggestWinners([LIVE_DAY_3])).toEqual([]);
    expect(parseBiggestWinners({ data: null })).toEqual([]);
  });
});

describe("keepInWindow", () => {
  it("今天:窗口 24h + 1h 余量,边界上的留下,早一秒的剔除并计数", () => {
    const floor = NOW - 86_400 - 3600;
    const { kept, dropped } = keepInWindow(
      [
        win({ rank: 1, resolvedAt: NOW - 60 }),
        win({ rank: 2, resolvedAt: floor }),
        win({ rank: 3, resolvedAt: floor - 1 }),
      ],
      "day",
      NOW,
    );
    expect(kept.map((r) => r.rank)).toEqual([1, 2]);
    expect(dropped).toBe(1);
  });

  it("本周:CDN 钉住的 9 月行被剔除,当周的留下", () => {
    const rows = parseBiggestWinners({
      data: [LIVE_STALE_WEEK_1, { ...LIVE_DAY_2, win_rank: 2 }],
    });
    const { kept, dropped } = keepInWindow(rows, "week", NOW);
    expect(kept.map((r) => r.wallet)).toEqual([
      "0x2c335066fe58fe9237c3d3dc7b275c2a034a0563",
    ]);
    expect(dropped).toBe(1);
  });
});

describe("fetchBiggestWinners", () => {
  const page = (rows: unknown[]) => ({
    ok: true,
    status: 200,
    json: async () => ({ data: rows }),
  });

  it("问 /v2/biggest-winners:时段、条数、分类(全站不带),每次换一个 _cb", async () => {
    const fetchMock = vi.fn().mockResolvedValue(page([LIVE_DAY_2]));
    vi.stubGlobal("fetch", fetchMock);
    const rows = await fetchBiggestWinners("day", "overall");
    await fetchBiggestWinners("week", "esports", 10);
    expect(rows.map((r) => r.rank)).toEqual([2]);
    const [a, b] = fetchMock.mock.calls.map((c) => new URL(String(c[0])));
    expect(a.origin + a.pathname).toBe(
      "https://data-api.polymarket.com/v2/biggest-winners",
    );
    expect(a.searchParams.get("time_period")).toBe("day");
    expect(a.searchParams.get("limit")).toBe(String(WINNERS_LIMIT));
    expect(a.searchParams.has("category")).toBe(false);
    expect(b.searchParams.get("time_period")).toBe("week");
    expect(b.searchParams.get("category")).toBe("esports");
    expect(b.searchParams.get("limit")).toBe("10");
    expect(a.searchParams.get("_cb")).toBeTruthy();
    expect(a.searchParams.get("_cb")).not.toBe(b.searchParams.get("_cb"));
  });

  it("非 2xx 抛错(调用方决定怎么降级)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: false, status: 410 }),
    );
    await expect(fetchBiggestWinners("day", "combos")).rejects.toThrow(
      "fetchBiggestWinners 410",
    );
  });
});

describe("lookupWallets", () => {
  it("白名单 / 池内 / 30 天内的候选 / 未收录;做市按交易过的市场数;地址大小写不敏感", () => {
    const db = openDb(":memory:");
    const pool = db.prepare(
      "INSERT INTO smart_wallets (address, score, win_rate, is_whitelist) VALUES (?, ?, ?, ?)",
    );
    pool.run(upper(addr(1)), 82.5, 0.64, 1); // 库里存的是混合大小写
    pool.run(addr(2), 55, null, 0);
    const cand = db.prepare(
      "INSERT INTO wallet_candidates (address, channel, condition_id, evidence_ts) VALUES (?, ?, ?, ?)",
    );
    cand.run(addr(3), "leaderboard", "c1", NOW - 86_400);
    cand.run(addr(3), "early", "c2", NOW - 40 * 86_400);
    cand.run(addr(4), "leaderboard", "c3", NOW - 40 * 86_400); // 证据过期
    cand.run(addr(2), "leaderboard", "c4", NOW - 60); // 已在池:池子优先
    const stats = db.prepare(
      "INSERT INTO wallet_stats (wallet, markets_traded, fetched_at) VALUES (?, ?, ?)",
    );
    stats.run(addr(2), 1500, NOW);
    stats.run(addr(3), 999, NOW);
    stats.run(addr(5), null, NOW);

    const out = lookupWallets(
      db,
      [upper(addr(1)), addr(2), addr(3), addr(4), addr(5), addr(2)],
      NOW,
    );
    expect([...out.keys()]).toEqual([1, 2, 3, 4, 5].map(addr));
    expect(out.get(addr(1))).toEqual({
      status: "whitelist",
      score: 82.5,
      winRate: 0.64,
      isMarketMaker: false,
    });
    expect(out.get(addr(2))).toEqual({
      status: "pool",
      score: 55,
      winRate: null,
      isMarketMaker: true,
    });
    expect(out.get(addr(3))).toMatchObject({
      status: "candidate",
      score: null,
      isMarketMaker: false,
    });
    expect(out.get(addr(4))?.status).toBe("none");
    expect(out.get(addr(5))).toEqual(local());
    db.close();
  });
});

describe("composeWinnersView", () => {
  it("剔除窗口外的行并计数;每行挂本站读数;榜单新面孔不含白名单与池内", () => {
    const wins = [
      win({ rank: 1, wallet: addr(1) }),
      win({ rank: 2, wallet: addr(9), resolvedAt: NOW - 3 * 86_400 }),
      win({ rank: 3, wallet: upper(addr(3)) }),
    ];
    const locals = new Map<string, WalletLocal>([
      [addr(1), local({ status: "whitelist", score: 80 })],
      [addr(2), local({ status: "pool", score: 40 })],
      [addr(3), local({ status: "candidate" })],
      [addr(4), local({ status: "none", isMarketMaker: true })],
    ]);
    const view = composeWinnersView({
      period: "day",
      category: "overall",
      fetchedAt: NOW - 30,
      wins,
      board: [
        boardRow(1, addr(1), { userName: "Whale" }),
        boardRow(2, addr(2)),
        boardRow(3, addr(3), {
          userName: "0xC9BFc7986767173b4f1c3FC9B2c6b255F",
        }),
        boardRow(4, addr(4), { userName: "maker" }),
        boardRow(5, addr(5)),
      ],
      locals,
      nowSec: NOW,
    });
    expect(view).toMatchObject({
      period: "day",
      category: "overall",
      fetchedAt: NOW - 30,
      droppedStale: 1,
    });
    expect(view.winners.map((w) => [w.rank, w.local.status])).toEqual([
      [1, "whitelist"],
      [3, "candidate"],
    ]);
    expect(view.winners[0].local.score).toBe(80);
    expect(view.board).toEqual({
      size: 5,
      inPool: 2,
      newFaces: [
        {
          rank: 3,
          wallet: addr(3),
          name: null,
          pnlUsd: 9997,
          local: local({ status: "candidate" }),
        },
        {
          rank: 4,
          wallet: addr(4),
          name: "maker",
          pnlUsd: 9996,
          local: local({ isMarketMaker: true }),
        },
        { rank: 5, wallet: addr(5), name: null, pnlUsd: 9995, local: local() },
      ],
    });
  });

  it("榜单拿不到给 null;榜单只看前 BOARD_TOP 名", () => {
    const base = {
      period: "week" as const,
      category: "esports" as const,
      fetchedAt: NOW,
      wins: [],
      locals: new Map<string, WalletLocal>(),
      nowSec: NOW,
    };
    expect(composeWinnersView({ ...base, board: null }).board).toBeNull();
    const long = Array.from({ length: BOARD_TOP + 20 }, (_, i) =>
      boardRow(i + 1, addr(100 + i)),
    );
    const view = composeWinnersView({ ...base, board: long });
    expect(view.board?.size).toBe(BOARD_TOP);
    expect(view.board?.newFaces).toHaveLength(BOARD_TOP);
    expect(view.winners).toEqual([]);
    expect(view.droppedStale).toBe(0);
  });
});

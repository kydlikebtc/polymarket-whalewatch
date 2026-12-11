import { describe, it, expect } from "vitest";
import { openDb, type DB } from "./db";
import {
  DEFAULT_FOLLOW_DISPLAY,
  setFollowDisplaySettings,
} from "./followDisplaySettings";
import { buildWeeklyReport, maybeWeeklyPost } from "./xWeekly";
import type { XClient } from "./xPublisher";
import { freezeWeeklyReports } from "./weeklyArchive";

// 2026-08-17 是周一;13:05 UTC 过了发帖闸。
const MONDAY_13 = Math.floor(Date.UTC(2026, 7, 17, 13, 5) / 1000);

function seedPosition(
  db: DB,
  strategyName: string,
  pnl: number,
  exitTs: number,
  sizeUsd = 500,
) {
  const s = db
    .prepare("SELECT id FROM follow_strategies WHERE name = ?")
    .get(strategyName) as { id: number } | undefined;
  if (!s) throw new Error(`no seed strategy ${strategyName}`);
  db.prepare(
    `INSERT INTO follow_positions (strategy_id, condition_id, outcome, entry_ts, entry_price, size_usd, shares, status, exit_ts, exit_price, realized_pnl)
     VALUES (?, ?, 'Yes', ?, 0.5, ?, ?, 'settled', ?, 1, ?)`,
  ).run(
    s.id,
    `0x${strategyName}-${exitTs}-${pnl}`,
    exitTs - 3600,
    sizeUsd,
    sizeUsd / 0.5,
    exitTs,
    pnl,
  );
}

function fakeClient(): XClient & {
  pngPosts: { text: string; bytes: number; extraBytes: number | null }[];
} {
  const pngPosts: { text: string; bytes: number; extraBytes: number | null }[] = [];
  return {
    pngPosts,
    async postText() {
      throw new Error("weekly must post with image");
    },
    async postWithPng(text, png, extra) {
      pngPosts.push({ text, bytes: png.length, extraBytes: extra ? extra.length : null });
      return `x${pngPosts.length}`;
    },
    async replyText() {
      throw new Error("replies not used in this cycle");
    },
  };
}

const okFetch = (async () =>
  new Response(new Uint8Array([1, 2, 3]), { status: 200 })) as typeof fetch;

function deps(db: DB, client: XClient, over: Record<string, unknown> = {}) {
  return {
    db,
    client,
    ogOrigin: "http://127.0.0.1:3000",
    publicUrl: "https://whalewatch.wired.fund",
    budgetUsd: 15,
    nowSec: MONDAY_13,
    fetchImpl: okFetch,
    ...over,
  };
}

describe("buildWeeklyReport", () => {
  it("aggregates settled positions of the last 7 days per strategy", () => {
    const db = openDb(":memory:");
    seedPosition(db, "巨鲸", 100, MONDAY_13 - 86400);
    seedPosition(db, "巨鲸", -40, MONDAY_13 - 2 * 86400);
    seedPosition(db, "超级巨鲸", 250, MONDAY_13 - 3 * 86400);
    // 窗口外(8 天前)不计。
    seedPosition(db, "巨鲸", 999, MONDAY_13 - 8 * 86400);
    const r = buildWeeklyReport(db, MONDAY_13);
    expect(r.settled).toBe(3);
    expect(r.pnlUsd).toBeCloseTo(310, 6);
    expect(r.winRatePct).toBeCloseTo((2 / 3) * 100, 6);
    expect(r.rows[0]).toMatchObject({
      name: "超级巨鲸",
      nameEn: "Mega Whale",
      settled: 1,
    });
    expect(r.rows[0].roiPct).toBeCloseTo(50, 6);
    expect(r.weekLabel).toContain("Aug");
    // push(pnl=0)不进胜率分母。
    seedPosition(db, "巨鲸", 0, MONDAY_13 - 86400 + 1);
    expect(buildWeeklyReport(db, MONDAY_13).winRatePct).toBeCloseTo(
      (2 / 3) * 100,
      6,
    );
  });
});

describe("buildWeeklyReport 只统计公开页露出的档(终审 I-2,真剥离)", () => {
  // 周报喂 OG 图卡、TG 周报、X 周报三处公开出口:未露出的档连同它的仓位
  // 在周报里必须不存在 —— 行里没有,合计(结算数/胜负/盈亏)里也没有。
  const seedMixed = (db: DB) => {
    seedPosition(db, "巨鲸", 100, MONDAY_13 - 86400); // whale_follow,露出
    seedPosition(db, "同批新钱包", 500, MONDAY_13 - 2 * 86400); // 未露出
    seedPosition(db, "相对冲击", -40, MONDAY_13 - 3 * 86400); // 未露出
  };
  const onlyWhaleVisible = (db: DB) =>
    setFollowDisplaySettings(db, {
      ...DEFAULT_FOLLOW_DISPLAY,
      visibleCodes: ["whale_follow"],
    });

  it("有已保存白名单:未露出档的仓位既不进 rows,也不进合计", () => {
    const db = openDb(":memory:");
    seedMixed(db);
    onlyWhaleVisible(db);
    const r = buildWeeklyReport(db, MONDAY_13);
    expect(r.rows.map((x) => x.name)).toEqual(["巨鲸"]);
    expect(r.settled).toBe(1);
    expect(r.wins).toBe(1);
    expect(r.losses).toBe(0);
    expect(r.pnlUsd).toBeCloseTo(100, 6);
    expect(r.winRatePct).toBeCloseTo(100, 6);
  });

  it("visibleCodes = null(从未保存,或显式存成全露出)→ 与今天一致,全档计入", () => {
    const db = openDb(":memory:");
    seedMixed(db);
    const before = buildWeeklyReport(db, MONDAY_13);
    expect(before.settled).toBe(3);
    expect(before.pnlUsd).toBeCloseTo(560, 6);
    expect(before.rows.map((x) => x.name)).toEqual([
      "同批新钱包",
      "巨鲸",
      "相对冲击",
    ]);
    setFollowDisplaySettings(db, {
      ...DEFAULT_FOLLOW_DISPLAY,
      visibleCodes: null,
    });
    expect(buildWeeklyReport(db, MONDAY_13)).toEqual(before);
  });

  it("X 周报的 Best 不会点名未露出的档;全部结算都在未露出档 → 当空周不发", async () => {
    const db = openDb(":memory:");
    seedMixed(db);
    onlyWhaleVisible(db);
    const client = fakeClient();
    expect(await maybeWeeklyPost(deps(db, client))).toBe(true);
    // 同批新钱包的周 ROI(+100%)最高,但它不在公开页 —— Best 只能是巨鲸。
    expect(client.pngPosts[0].text).toContain("Best: Whale Follow");
    expect(client.pngPosts[0].text).not.toContain("Fresh-Wallet Cohort");

    const db2 = openDb(":memory:");
    seedPosition(db2, "同批新钱包", 500, MONDAY_13 - 86400);
    onlyWhaleVisible(db2);
    const client2 = fakeClient();
    expect(await maybeWeeklyPost(deps(db2, client2))).toBe(false);
    expect(client2.pngPosts).toHaveLength(0);
  });
});

describe("maybeWeeklyPost", () => {
  it("posts once on Monday ≥13:00 UTC with the PNG card and $0.20 ledger entry", async () => {
    const db = openDb(":memory:");
    seedPosition(db, "巨鲸", 100, MONDAY_13 - 86400);
    const client = fakeClient();
    expect(await maybeWeeklyPost(deps(db, client))).toBe(true);
    expect(client.pngPosts).toHaveLength(1);
    expect(client.pngPosts[0].text).toContain("📊 WEEKLY REPORT");
    expect(client.pngPosts[0].text).toContain("#Polymarket");
    expect(client.pngPosts[0].text).toContain(
      "https://whalewatch.wired.fund/follow?utm_source=x",
    );
    expect(client.pngPosts[0].bytes).toBe(3);
    const row = db
      .prepare("SELECT kind, status, has_link, est_cost_usd FROM x_posts")
      .get() as {
      kind: string;
      status: string;
      has_link: number;
      est_cost_usd: number;
    };
    expect(row).toMatchObject({
      kind: "weekly",
      status: "posted",
      has_link: 1,
    });
    expect(row.est_cost_usd).toBeCloseTo(0.2, 10);
    // 同周第二次:dedup 拦下。
    expect(await maybeWeeklyPost(deps(db, client))).toBe(false);
    expect(client.pngPosts).toHaveLength(1);
  });

  it("stays silent outside the Monday-13:00 gate", async () => {
    const db = openDb(":memory:");
    seedPosition(db, "巨鲸", 100, MONDAY_13 - 86400);
    const client = fakeClient();
    const sunday = MONDAY_13 - 86400;
    const mondayNoon = Math.floor(Date.UTC(2026, 7, 17, 12, 59) / 1000);
    expect(await maybeWeeklyPost(deps(db, client, { nowSec: sunday }))).toBe(
      false,
    );
    expect(
      await maybeWeeklyPost(deps(db, client, { nowSec: mondayNoon })),
    ).toBe(false);
    expect(client.pngPosts).toHaveLength(0);
  });

  it("card fetch failure leaves ZERO side effects (retries the rest of Monday)", async () => {
    const db = openDb(":memory:");
    seedPosition(db, "巨鲸", 100, MONDAY_13 - 86400);
    const client = fakeClient();
    const badFetch = (async () =>
      new Response("nope", { status: 500 })) as typeof fetch;
    expect(
      await maybeWeeklyPost(deps(db, client, { fetchImpl: badFetch })),
    ).toBe(false);
    expect(client.pngPosts).toHaveLength(0);
    expect(
      (db.prepare("SELECT COUNT(*) AS n FROM x_posts").get() as { n: number })
        .n,
    ).toBe(0);
    // 修好后同一周仍能发出。
    expect(await maybeWeeklyPost(deps(db, client))).toBe(true);
  });

  it("skips an empty week (0 settled) — a hollow report hurts more than silence", async () => {
    const db = openDb(":memory:");
    const client = fakeClient();
    expect(await maybeWeeklyPost(deps(db, client))).toBe(false);
    expect(client.pngPosts).toHaveLength(0);
    expect(
      (db.prepare("SELECT COUNT(*) AS n FROM x_posts").get() as { n: number })
        .n,
    ).toBe(0);
  });

  it("postUtcHour 覆盖(/manage 可配):周一 09:05 默认 13 点闸拦下,配成 8 点即放行", async () => {
    const db = openDb(":memory:");
    const monday9 = Math.floor(Date.UTC(2026, 7, 17, 9, 5) / 1000);
    seedPosition(db, "巨鲸", 100, monday9 - 86400);
    const client = fakeClient();
    expect(await maybeWeeklyPost(deps(db, client, { nowSec: monday9 }))).toBe(
      false,
    );
    expect(
      await maybeWeeklyPost(
        deps(db, client, { nowSec: monday9, postUtcHour: 8 }),
      ),
    ).toBe(true);
    expect(client.pngPosts).toHaveLength(1);
  });
});

describe("maybeWeeklyPost 第二张图「聪明钱本周动向」(开关 weeklyMoves,2026-11-04)", () => {
  /** 按路径答:成绩单 3 字节;第二张图按 moves 给的状态,200 时 5 字节。 */
  function routedFetch(moves: number | "throw") {
    const urls: string[] = [];
    const impl = (async (input: string | URL | Request) => {
      const url = String(input);
      urls.push(url);
      if (url.endsWith("/api/og/weekly-moves")) {
        if (moves === "throw") throw new Error("connect ECONNREFUSED");
        return moves === 200
          ? new Response(new Uint8Array([9, 9, 9, 9, 9]), { status: 200 })
          : new Response(null, { status: moves });
      }
      return new Response(new Uint8Array([1, 2, 3]), { status: 200 });
    }) as typeof fetch;
    return { impl, urls };
  }
  const seeded = () => {
    const db = openDb(":memory:");
    seedPosition(db, "巨鲸", 100, MONDAY_13 - 86400);
    return db;
  };

  it("开着、两张都取到:同一帖挂两张图,只记一笔、同样的成本", async () => {
    const db = seeded();
    const client = fakeClient();
    const f = routedFetch(200);
    expect(await maybeWeeklyPost(deps(db, client, { fetchImpl: f.impl, movesCard: true }))).toBe(true);
    expect(client.pngPosts).toEqual([expect.objectContaining({ bytes: 3, extraBytes: 5 })]);
    expect(f.urls).toEqual([
      "http://127.0.0.1:3000/api/og/weekly",
      "http://127.0.0.1:3000/api/og/weekly-moves",
    ]);
    const rows = db.prepare("SELECT status, est_cost_usd FROM x_posts").all() as {
      status: string;
      est_cost_usd: number;
    }[];
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe("posted");
    expect(rows[0].est_cost_usd).toBeCloseTo(0.2, 10);
  });

  it.each([
    ["那 7 天四段全空(204)", 204 as const],
    ["路由答错(500)", 500 as const],
    ["连不上", "throw" as const],
  ])("%s:照常只发成绩单那一张,不推迟周报", async (_label, moves) => {
    const db = seeded();
    const client = fakeClient();
    const f = routedFetch(moves);
    expect(await maybeWeeklyPost(deps(db, client, { fetchImpl: f.impl, movesCard: true }))).toBe(true);
    expect(client.pngPosts).toEqual([expect.objectContaining({ bytes: 3, extraBytes: null })]);
  });

  it("关着(默认):不取第二张图", async () => {
    const db = seeded();
    const client = fakeClient();
    const f = routedFetch(200);
    expect(await maybeWeeklyPost(deps(db, client, { fetchImpl: f.impl }))).toBe(true);
    expect(f.urls).toEqual(["http://127.0.0.1:3000/api/og/weekly"]);
    expect(client.pngPosts[0].extraBytes).toBeNull();
  });

  it("成绩单取不到时第二张图也不取(零副作用,周一剩下的时段重试)", async () => {
    const db = seeded();
    const client = fakeClient();
    const urls: string[] = [];
    const impl = (async (input: string | URL | Request) => {
      urls.push(String(input));
      return new Response("nope", { status: 500 });
    }) as typeof fetch;
    expect(await maybeWeeklyPost(deps(db, client, { fetchImpl: impl, movesCard: true }))).toBe(false);
    expect(urls).toEqual(["http://127.0.0.1:3000/api/og/weekly"]);
    expect(client.pngPosts).toHaveLength(0);
  });
});

describe("maybeWeeklyPost 读周报存档(下一轮脑暴 W15)", () => {
  it("有上一周的存档:用冻好的成绩单,图带 ?week=,链接到那一周的公开页", async () => {
    const db = openDb(":memory:");
    const lastMonday = MONDAY_13 - 13 * 3600 - 5 * 60 - 7 * 86400; // 2026-08-10 00:00
    seedPosition(db, "巨鲸", 100, lastMonday + 86400);
    freezeWeeklyReports(db, MONDAY_13);
    // 冻结以后才到的一笔(上周日深夜结算,周一中午才入账)不进这一期。
    seedPosition(db, "巨鲸", 900, MONDAY_13 - 3600);
    const client = fakeClient();
    const urls: string[] = [];
    const impl = (async (input: string | URL | Request) => {
      urls.push(String(input));
      return new Response(new Uint8Array([1, 2, 3]), { status: 200 });
    }) as typeof fetch;
    expect(await maybeWeeklyPost(deps(db, client, { fetchImpl: impl }))).toBe(true);
    expect(urls).toEqual(["http://127.0.0.1:3000/api/og/weekly?week=2026-08-10"]);
    const text = client.pngPosts[0].text;
    expect(text).toContain("WEEKLY REPORT · Aug 10–Aug 16");
    expect(text).toContain("✅ 1 settled");
    expect(text).toContain("Full week: https://whalewatch.wired.fund/weekly/2026-08-10?utm_source=x");
    expect(text).not.toContain("/follow?utm_source=x");
  });
});

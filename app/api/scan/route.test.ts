import { afterAll, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

// 扫描器:只打网络边界(成交窗口);分类和市场资料都从临时库的缓存读,不打 gamma。
const KICKOFF = Date.UTC(2026, 10, 4, 19, 0) / 1000; // 2026-11-04 19:00 UTC

const upstream = vi.hoisted(() => ({
  trades: [] as unknown[],
  truncated: false,
  effectiveSinceSec: undefined as number | undefined,
}));

vi.mock("../../../lib/polymarket", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../../lib/polymarket")>();
  return {
    ...actual,
    getTradesWindowDeep: async () => ({
      trades: upstream.trades,
      truncated: upstream.truncated,
      effectiveSinceSec: upstream.effectiveSinceSec,
    }),
  };
});

const saved = { dashDb: process.env.DASH_DB };
const dir = mkdtempSync(join(tmpdir(), "scan-route-"));
process.env.DASH_DB = join(dir, "test.sqlite");
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  process.env.DASH_DB = saved.dashDb;
});

const { GET } = await import("./route");
const { openDb } = await import("../../../lib/db");

const trade = (
  conditionId: string,
  eventSlug: string,
  side: "BUY" | "SELL",
  usd: number,
  ts: number,
  n: number,
) => ({
  proxyWallet: "0xabc",
  side,
  asset: `${conditionId}-yes`,
  conditionId,
  size: usd / 0.5,
  price: 0.5,
  timestamp: ts,
  title: `t${n}`,
  slug: "m",
  eventSlug,
  outcome: "Yes",
  outcomeIndex: 0,
  transactionHash: `0x${n.toString(16).padStart(64, "0")}`,
});

describe("GET /api/scan 的体育相位", () => {
  it("每一行按成交时刻标赛前 / 赛中,非体育是 null,筛掉的行不判", async () => {
    const db = openDb(process.env.DASH_DB as string);
    try {
      const meta = db.prepare(
        "INSERT INTO market_meta (condition_id, meta_json, fetched_at) VALUES (?, ?, 1)",
      );
      for (const [cid, feeType] of [
        ["0xnba", "sports_fees_v2"],
        ["0xbtc", "crypto_fees_v2"],
      ]) {
        meta.run(
          cid,
          JSON.stringify({
            conditionId: cid,
            v: 4,
            gameStartTime: "2026-11-04 19:00:00+00",
            feeType,
          }),
        );
      }
      // subcategory 存空串 = 已按新口径抓过,getEventCategories 直接读缓存。
      const cat = db.prepare(
        "INSERT INTO event_category (event_slug, category, subcategory, fetched_at) VALUES (?, ?, '', 1)",
      );
      cat.run("nba-lal-bos", "Sports");
      cat.run("btc-window", "Crypto");
    } finally {
      db.close();
    }
    upstream.trades = [
      trade("0xnba", "nba-lal-bos", "BUY", 50_000, KICKOFF - 600, 1),
      trade("0xnba", "nba-lal-bos", "SELL", 20_000, KICKOFF + 3600, 2),
      trade("0xbtc", "btc-window", "BUY", 30_000, KICKOFF, 3),
      // 低于 minUsd,筛掉。
      trade("0xnba", "nba-lal-bos", "BUY", 5_000, KICKOFF, 4),
    ];

    const res = await GET(
      new Request("http://localhost/api/scan?minUsd=10000"),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      trades: {
        title: string;
        category: string | null;
        gamePhase: string | null;
        gameStartTs: number | null;
      }[];
      error?: string;
    };
    expect(body.error).toBeUndefined();
    expect(
      body.trades.map((t) => [t.title, t.category, t.gamePhase, t.gameStartTs]),
    ).toEqual([
      ["t1", "Sports", "pregame", KICKOFF],
      ["t2", "Sports", "inplay", KICKOFF],
      ["t3", "Crypto", null, null],
    ]);
  });
});

describe("GET /api/scan 的窗口", () => {
  it("带上这一批的窗口起点,和买卖两边都读全的起点(截断时比起点晚)", async () => {
    // 换一个时间窗:窗口按「下限:小时数」缓存 20 秒,上一个用例的 24 小时还在缓存里。
    const before = Math.floor(Date.now() / 1000);
    upstream.trades = [];
    upstream.truncated = true;
    upstream.effectiveSinceSec = before - 2 * 3600;
    const res = await GET(
      new Request("http://localhost/api/scan?minUsd=10000&hours=6"),
    );
    const after = Math.floor(Date.now() / 1000);
    const body = (await res.json()) as {
      truncated: boolean;
      sinceSec?: number;
      coveredFrom?: number;
    };
    expect(body.truncated).toBe(true);
    expect(body.sinceSec).toBeGreaterThanOrEqual(before - 6 * 3600);
    expect(body.sinceSec).toBeLessThanOrEqual(after - 6 * 3600);
    expect(body.coveredFrom).toBe(before - 2 * 3600);
  });
});

import { afterAll, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

// 共识路由:只打网络边界(成交窗口、gamma),检测、互斥、留存全真;库是临时文件。
const NOW = Math.floor(Date.now() / 1000);
const W1 = "0xef00000000000000000000000000000000000001";
const W2 = "0xef00000000000000000000000000000000000002";
const W3 = "0xef00000000000000000000000000000000000003";
const M_OPEN = `0x${"a1".padStart(64, "0")}`;
const M_CLOSED = `0x${"a2".padStart(64, "0")}`;

const upstream = vi.hoisted(() => ({ trades: [] as unknown[] }));

vi.mock("../../../lib/polymarket", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../../lib/polymarket")>();
  return {
    ...actual,
    getTradesWindowDeep: async ({ sinceSec }: { sinceSec: number }) => ({
      trades: upstream.trades,
      truncated: false,
      effectiveSinceSec: sinceSec,
    }),
  };
});

vi.mock("../../../lib/gamma", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../lib/gamma")>();
  const meta = (conditionId: string, closed: boolean) => ({
    conditionId,
    volume24hr: null,
    liquidity: null,
    endDate: null,
    closed,
    category: null,
    outcomes: ["Yes", "No"],
    outcomePrices: closed ? [1, 0] : [0.62, 0.38],
    clobTokenIds: [],
    feesEnabled: false,
    feeType: null,
    feeSchedule: null,
  });
  return {
    ...actual,
    getMarketMeta: async () => ({
      [M_OPEN]: meta(M_OPEN, false),
      [M_CLOSED]: meta(M_CLOSED, true),
    }),
    getEventCategories: async () => ({}),
  };
});

const saved = { dashDb: process.env.DASH_DB };
const dir = mkdtempSync(join(tmpdir(), "consensus-route-"));
process.env.DASH_DB = join(dir, "test.sqlite");
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  process.env.DASH_DB = saved.dashDb;
});

const { GET } = await import("./route");
const { openDb } = await import("../../../lib/db");

const buy = (wallet: string, conditionId: string, ts: number, n: number) => ({
  proxyWallet: wallet,
  side: "BUY",
  asset: `${conditionId}-yes`,
  conditionId,
  size: 10_000,
  price: 0.6,
  timestamp: ts,
  title: conditionId === M_OPEN ? "Fed cuts in December?" : "Settled market",
  slug: "m",
  eventSlug: "e",
  outcome: "Yes",
  outcomeIndex: 0,
  transactionHash: `0x${n.toString(16).padStart(64, "0")}`,
});

describe("GET /api/consensus 的留存", () => {
  it("每组带上留存;已结算的市场不判;快照里的状态原样读出", async () => {
    const db = openDb(process.env.DASH_DB as string);
    try {
      const sw = db.prepare(
        "INSERT INTO smart_wallets (address, score, is_whitelist) VALUES (?, 70, 1)",
      );
      for (const w of [W1, W2, W3]) sw.run(w);
      // 最新一张快照在 20 分钟前:W1 还拿着这一边,W2 整本读到、这一边没了;
      // W3 没有快照。
      const at = NOW - 20 * 60;
      const state = db.prepare(
        "INSERT INTO smart_positions_wallets (wallet, fetched_at, complete, held_at) VALUES (?, ?, 1, NULL)",
      );
      state.run(W1, at);
      state.run(W2, at);
      db.prepare(
        `INSERT INTO smart_positions (wallet, condition_id, outcome_index, outcome, title, size, cost_usd, value_usd, fetched_at)
         VALUES (?, ?, 0, 'Yes', 'Fed cuts in December?', 10000, 6000, 6200, ?)`,
      ).run(W1, M_OPEN, at);
    } finally {
      db.close();
    }
    const entered = NOW - 2 * 3600;
    upstream.trades = [
      buy(W1, M_OPEN, entered, 1),
      buy(W2, M_OPEN, entered + 60, 2),
      buy(W3, M_OPEN, entered + 120, 3),
      buy(W1, M_CLOSED, entered, 4),
      buy(W3, M_CLOSED, entered + 60, 5),
    ];

    const res = await GET(new Request("http://localhost/api/consensus"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      groups: {
        conditionId: string;
        closed: boolean;
        retention: Record<string, unknown> | null;
      }[];
    };
    const open = body.groups.find((g) => g.conditionId === M_OPEN);
    const closed = body.groups.find((g) => g.conditionId === M_CLOSED);
    expect(open?.retention).toMatchObject({
      holds: 1,
      gone: 1,
      pending: 0,
      unknown: 1,
      snapshotAt: NOW - 20 * 60,
    });
    expect(
      (open?.retention?.wallets as { wallet: string; state: string }[]).map(
        (w) => [w.wallet, w.state],
      ),
    ).toEqual([
      [W1, "holds"],
      [W2, "gone"],
      [W3, "unknown"],
    ]);
    expect(closed).toMatchObject({ closed: true, retention: null });
  });
});

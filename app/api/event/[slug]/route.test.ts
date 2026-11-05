import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

// 站内事件页的路由:真库(临时文件),只 mock 两个上游 —— gamma 事件行和扫描器的
// 大额窗口。事件行在进程里缓存 60 秒,所以每个用例用自己的 slug。

const CID_A = `0x${"a1".padStart(64, "0")}`;
const CID_B = `0x${"a2".padStart(64, "0")}`;
const NOW = Math.floor(Date.now() / 1000);

const upstream = vi.hoisted(() => ({
  gammaDown: false,
  windowDown: false,
  events: new Map<string, unknown>(),
  trades: [] as unknown[],
}));

vi.mock("../../../../lib/gammaClient", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../../../lib/gammaClient")>();
  return {
    ...actual,
    fetchGammaPage: async (
      kind: string,
      params: Record<string, unknown>,
    ): Promise<unknown> => {
      if (upstream.gammaDown) throw new Error("gamma 503");
      const row =
        kind === "events" ? upstream.events.get(String(params.slug)) : null;
      return { rows: row ? [row] : [], nextCursor: null, via: "keyset" };
    },
  };
});

vi.mock("../../../../lib/scanWindow", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../../../lib/scanWindow")>();
  return {
    ...actual,
    getScanWindow: async () => {
      if (upstream.windowDown) throw new Error("data-api 429");
      return {
        trades: upstream.trades,
        truncated: false,
        sinceSec: NOW - 86_400,
        effectiveSinceSec: NOW - 86_400,
      };
    },
  };
});

const saved = { dashDb: process.env.DASH_DB };
const dir = mkdtempSync(join(tmpdir(), "event-route-"));
process.env.DASH_DB = join(dir, "test.sqlite");
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  process.env.DASH_DB = saved.dashDb;
});

const { GET } = await import("./route");
const { resetRateLimiter } = await import("../../../../lib/apiGuard");
const { VIEW_NOTICE } = await import("../../../../lib/contractViews");
const { FLOW_UNAVAILABLE } = await import("../../../../lib/eventView");

beforeEach(() => {
  resetRateLimiter();
  upstream.gammaDown = false;
  upstream.windowDown = false;
  upstream.trades = [];
});

const market = (conditionId: string, label: string, yes: number) => ({
  conditionId,
  question: `Will ${label} win?`,
  groupItemTitle: label,
  outcomes: '["Yes","No"]',
  outcomePrices: JSON.stringify([String(yes), String(1 - yes)]),
  bestBid: yes - 0.01,
  bestAsk: yes + 0.01,
  volume24hr: 10_000,
  active: true,
  closed: false,
  negRisk: true,
});

const event = (slug: string) => ({
  id: 7,
  slug,
  title: "Who wins?",
  negRisk: true,
  closed: false,
  volume24hr: 20_000,
  openInterest: 90_000,
  tags: [{ label: "Politics" }],
  markets: [market(CID_A, "A", 0.4), market(CID_B, "B", 0.55)],
});

const call = async (slug: string) => {
  const res = await GET(new Request(`http://localhost/api/event/${slug}`), {
    params: Promise.resolve({ slug }),
  });
  return { res, body: (await res.json()) as Record<string, any> };
};

function allKeys(v: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(v)) for (const x of v) allKeys(x, out);
  else if (v && typeof v === "object") {
    for (const [k, x] of Object.entries(v)) {
      out.add(k);
      allKeys(x, out);
    }
  }
  return out;
}

describe("GET /api/event/[slug]", () => {
  it("短名不合格 → 400", async () => {
    for (const slug of ["has_underscore", "-dash", "a%2Fb"]) {
      const { res, body } = await call(slug);
      expect(res.status).toBe(400);
      expect(body).toEqual({ error: "invalid event slug" });
    }
  });

  it("没有这个事件 → 404", async () => {
    const { res, body } = await call("no-such-event");
    expect(res.status).toBe(404);
    expect(body).toEqual({ error: "event not found" });
  });

  it("gamma 没答上来 → 502", async () => {
    upstream.gammaDown = true;
    const { res } = await call("gamma-down-event");
    expect(res.status).toBe(502);
  });

  it("200:子市场并排、价格加总、大额流向,带口径和免责声明,不漏原始评分", async () => {
    upstream.events.set("who-wins", event("who-wins"));
    upstream.trades = [
      {
        proxyWallet: "0xab00000000000000000000000000000000000001",
        side: "BUY",
        asset: "tok-a",
        conditionId: CID_A,
        size: 50_000,
        price: 0.4,
        timestamp: NOW - 600,
        title: "Will A win?",
        slug: "a",
        eventSlug: "who-wins",
        outcome: "Yes",
        outcomeIndex: 0,
        transactionHash: `0x${"1".padStart(64, "0")}`,
      },
    ];
    // 大写的短名先规整成小写。
    const { res, body } = await call("Who-Wins");
    expect(res.status).toBe(200);
    expect(typeof body.updatedAt).toBe("number");
    expect(body.notice).toBe(VIEW_NOTICE);
    expect(body.slug).toBe("who-wins");
    expect(body.event).toMatchObject({
      title: "Who wins?",
      negRisk: true,
      category: "Politics",
      marketCount: 2,
      openMarketCount: 2,
      openInterestUsd: 90_000,
    });
    expect(body.markets.map((m: { label: string }) => m.label)).toEqual([
      "B",
      "A",
    ]);
    expect(body.priceSum.applicable).toBe(true);
    expect(body.priceSum.mid).toBeCloseTo(0.95, 10);
    expect(body.flow).toMatchObject({
      hours: 24,
      minUsd: 10_000,
      fills: 1,
      buyUsd: 20_000,
      walletCount: 1,
    });
    expect(body.flow.wallets[0].reading).toMatchObject({
      poolStatus: "none",
      isMarketMaker: false,
    });
    expect(body.markets[1].flow.outcomes[0]).toMatchObject({
      outcome: "Yes",
      netUsd: 20_000,
    });
    expect(body.flowError).toBeNull();
    expect(body.rules).toMatchObject({ flowHours: 24, flowMinUsd: 10_000 });
    expect(allKeys(body).has("score")).toBe(false);
  });

  it("大额窗口没取到:照样 200,flow 为 null,别的几块照给", async () => {
    upstream.events.set("window-down", event("window-down"));
    upstream.windowDown = true;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { res, body } = await call("window-down");
    warn.mockRestore();
    expect(res.status).toBe(200);
    expect(body.flow).toBeNull();
    expect(body.flowError).toBe(FLOW_UNAVAILABLE);
    expect(body.markets.every((m: { flow: unknown }) => m.flow === null)).toBe(
      true,
    );
    expect(body.holdings).toMatchObject({ snapshotAt: null, walletCount: 0 });
    expect(body.alerts).toMatchObject({ days: 30, total: 0 });
  });
});

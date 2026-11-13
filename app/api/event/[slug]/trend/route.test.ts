import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

// 事件页结果走势的路由:真库(临时文件),只 mock 两个上游 —— gamma 事件行和 /v2/prices-history
// 的小时曲线。整份按事件缓存 5 分钟,所以每个用例用自己的 slug。

const CID_A = `0x${"b1".padStart(64, "0")}`;
const CID_B = `0x${"b2".padStart(64, "0")}`;

const upstream = vi.hoisted(() => ({
  gammaDown: false,
  events: new Map<string, unknown>(),
  asked: [] as string[],
}));

vi.mock("../../../../../lib/gammaClient", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../../../../lib/gammaClient")>();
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

vi.mock("../../../../../lib/priceHistoryV2", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../../../../lib/priceHistoryV2")>();
  return {
    ...actual,
    fetchHourlySeries: async (token: string, startTs: number) => {
      upstream.asked.push(token);
      return [{ t: Math.floor(startTs / 3600) * 3600 + 7200, p: 0.3 }];
    },
  };
});

const saved = { dashDb: process.env.DASH_DB };
const dir = mkdtempSync(join(tmpdir(), "event-trend-route-"));
process.env.DASH_DB = join(dir, "test.sqlite");
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  process.env.DASH_DB = saved.dashDb;
});

const { GET } = await import("./route");
const { resetRateLimiter } = await import("../../../../../lib/apiGuard");
const { openDb } = await import("../../../../../lib/db");

beforeEach(() => {
  resetRateLimiter();
  upstream.gammaDown = false;
  upstream.asked = [];
});

const market = (
  conditionId: string,
  label: string,
  yes: number,
  n: number,
) => ({
  conditionId,
  question: `Will ${label} win?`,
  groupItemTitle: label,
  outcomes: '["Yes","No"]',
  outcomePrices: JSON.stringify([String(yes), String(1 - yes)]),
  clobTokenIds: JSON.stringify([`tok-${n}`, `tok-${n}-no`]),
  oneDayPriceChange: 0.02,
  active: true,
  closed: false,
  negRisk: true,
});

const call = async (slug: string) => {
  const res = await GET(
    new Request(`http://localhost/api/event/${slug}/trend`),
    { params: Promise.resolve({ slug }) },
  );
  return { res, body: (await res.json()) as Record<string, any> };
};

describe("GET /api/event/[slug]/trend", () => {
  it("短名不合格 → 400;没有这个事件 → 404;gamma 没答上来 → 502", async () => {
    expect((await call("has_underscore")).res.status).toBe(400);
    expect((await call("no-such-trend")).res.status).toBe(404);
    upstream.gammaDown = true;
    expect((await call("gamma-down-trend")).res.status).toBe(502);
  });

  it("200:本地有的读本地,没有的问一次上游;负风险事件带加总", async () => {
    const db = openDb(process.env.DASH_DB!);
    const now = Math.floor(Date.now() / 1000);
    const hour = Math.floor(now / 3600) * 3600;
    db.prepare(
      `INSERT INTO series_market (id, condition_id, outcome0, outcome1, first_seen, updated_at)
       VALUES (1, ?, 'Yes', 'No', ?, ?)`,
    ).run(CID_A, hour - 10 * 86_400, now);
    db.prepare(
      "INSERT INTO series_market_5m (ts, market_id, price, spread, liq, vol) VALUES (?, 1, 6500, 100, 0, 0)",
    ).run(hour - 3600 + 600);
    db.close();
    upstream.events.set("who-trends", {
      id: 9,
      slug: "who-trends",
      title: "Who trends?",
      negRisk: true,
      closed: false,
      markets: [market(CID_A, "A", 0.65, 1), market(CID_B, "B", 0.33, 2)],
    });
    const { res, body } = await call("who-trends");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, max-age=300");
    expect(upstream.asked).toEqual(["tok-2"]);
    expect(
      body.lines.map((l: any) => [l.label, l.source, l.points.length]),
    ).toEqual([
      ["A", "local", 1],
      ["B", "upstream", 1],
    ]);
    expect(body.sum).toMatchObject({ legs: 2, covered: 2, dropped: false });
    expect(body.lines[0]).toMatchObject({ price: 0.65, dayChange: 0.02 });
  });
});

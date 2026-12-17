import { describe, expect, it } from "vitest";
import { judgeGateP1, PERPS_GATE_P1, runPerpsRound } from "./collect";
import type { PerpsFetcher } from "./client";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });

function fakeUpstream(opts: { positions?: number; rateLimitOn?: number } = {}) {
  const urls: string[] = [];
  const fetcher: PerpsFetcher = async (u) => {
    urls.push(u);
    const url = new URL(u);
    const route = url.pathname.split("/").pop();
    if (route === "tickers") {
      return json([
        {
          instrument_id: 1,
          symbol: "A-USD",
          mark_price: "2",
          open_interest: "10",
        },
        {
          instrument_id: 2,
          symbol: "B-USD",
          mark_price: "3",
          open_interest: "5",
        },
        {
          instrument_id: 3,
          symbol: "C-USD",
          mark_price: "4",
          open_interest: "1",
        },
      ]);
    }
    if (route === "largest-positions") {
      const id = Number(url.searchParams.get("instrument_id"));
      if (opts.rateLimitOn === id) return json({ error: "rate" }, 429);
      const n = opts.positions ?? 3;
      return json({
        instrument_id: id,
        symbol: "X",
        timestamp: 1797523273897,
        total: n,
        entries: Array.from({ length: n }, (_, i) => ({
          rank: i + 1,
          account: `0x${id}${i}`,
          side: "short",
          size: 1,
        })),
      });
    }
    if (route === "exchange-stats")
      return json({ volume: 1, open_interest: 2, fees: 3 });
    return json({}, 404);
  };
  return { urls, fetcher };
}

describe("runPerpsRound", () => {
  it("tickers → 每个品种的仓位 → exchange-stats，计数齐全，关口 P1 通过", async () => {
    const { urls, fetcher } = fakeUpstream();
    let t = 1_765_980_000_000;
    const r = await runPerpsRound({
      fetcher,
      gapMs: 0,
      nowMs: () => (t += 10),
    });
    expect(r.tickers).toHaveLength(3);
    expect(r.positions.map((p) => p.rows.length)).toEqual([3, 3, 3]);
    expect(r.stats?.fees).toBe(3);
    expect(r.requests).toBe(5);
    expect(urls).toHaveLength(5);
    expect(urls[4]).toMatch(
      /exchange-stats\?start_timestamp=\d+&end_timestamp=\d+/,
    );
    const g = judgeGateP1(r);
    expect(g.pass).toBe(true);
    expect(g.text).toContain("关口 P1 通过");
  });
  it("429：这一轮停下，后面的品种不读，stats 不读，关口没过", async () => {
    const { urls, fetcher } = fakeUpstream({ rateLimitOn: 2 });
    const r = await runPerpsRound({ fetcher, gapMs: 0 });
    expect(r.rateLimited?.route).toBe("largest-positions");
    expect(r.positions).toHaveLength(2);
    expect(r.skipped).toBe(1);
    expect(urls.some((u) => u.includes("exchange-stats"))).toBe(false);
    const g = judgeGateP1(r);
    expect(g.pass).toBe(false);
    expect(g.checks.no429).toBe(false);
    expect(g.checks.allInstruments).toBe(false);
  });
  it("只读指定品种；预算用完不开新品种", async () => {
    const { fetcher } = fakeUpstream();
    const r = await runPerpsRound({ fetcher, gapMs: 0, instrumentIds: [3] });
    expect(r.positions.map((p) => p.symbol)).toEqual(["C-USD"]);
    let t = 0;
    const slow = await runPerpsRound({
      fetcher,
      budgetMs: 25,
      nowMs: () => (t += 10),
    });
    expect(slow.skipped).toBeGreaterThan(0);
  });
  it("tickers 都读不到：一轮结束，带原因", async () => {
    const r = await runPerpsRound({
      fetcher: async () => json({}, 503),
      gapMs: 0,
    });
    expect(r.error).toMatch(/^tickers: perps tickers 503/);
    expect(judgeGateP1(r).pass).toBe(false);
  });
  it("行数和时间上限", () => {
    expect(PERPS_GATE_P1).toEqual({ positionsMs: 120_000, maxRows: 100_000 });
  });
});

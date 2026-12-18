import { describe, expect, it } from "vitest";
import {
  PROBES,
  US_PASS_ENV,
  runCanary,
  type Probe,
} from "./upstreamCanaryProbes";
import { findRoute } from "./upstreamRoutes";

// 美国站探针 us-gateway（T43）：只在 PR 上跑；读字段、按 slug 对国际站。

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

function fake(opts: { intlHit: boolean }): typeof fetch {
  return (async (input: string | URL | Request) => {
    const url = new URL(
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url,
    );
    if (url.host === "gateway.polymarket.us") {
      if (url.pathname === "/v1/events")
        return json({
          events: [
            {
              id: "1",
              slug: "nfl-sf-lac-2026-12-18",
              title: "49ers vs. Chargers",
              category: "sports",
              eventDate: "2026-12-18",
              gameId: 9,
              markets: [{}],
            },
          ],
        });
      if (url.pathname === "/v1/markets")
        return json({
          markets: [
            {
              id: "7",
              slug: "nfl-sf-lac-2026-12-18-sf",
              marketSides: [],
              bestBidQuote: { value: "0.41", currency: "USD" },
            },
          ],
        });
      if (url.pathname.endsWith("/bbo"))
        return json({
          marketData: {
            bestBid: { value: "0.41", currency: "USD" },
            bestAsk: { value: "0.43", currency: "USD" },
            state: "MARKET_STATE_OPEN",
          },
        });
    }
    if (
      url.host === "gamma-api.polymarket.com" &&
      url.pathname.startsWith("/events")
    )
      return json(
        opts.intlHit
          ? {
              events: [
                {
                  id: "5",
                  slug: "nfl-sf-lac-2026-12-18",
                  title: "49ers vs. Chargers",
                  endDate: "2026-12-18T21:00:00Z",
                },
              ],
              next_cursor: null,
            }
          : { events: [], next_cursor: null },
      );
    return json({ error: "not found" }, 404);
  }) as typeof fetch;
}

describe("us-gateway", () => {
  const probes: Probe[] = PROBES.filter((p) => p.id === "us-gateway");

  it("只在 CANARY_US_PASS=1 时跑，路由登记过", () => {
    expect(
      PROBES.filter((p) => p.optIn === US_PASS_ENV).map((p) => p.id),
    ).toEqual(["us-gateway"]);
    expect(findRoute("gateway.polymarket.us/v1/events")).not.toBeNull();
    expect(
      findRoute("gateway.polymarket.us/v1/markets/abc/bbo"),
    ).not.toBeNull();
  });

  it("字段齐、slug 对得上：通过，报告里写配对数", async () => {
    const run = await runCanary({
      probes,
      gapMs: 0,
      env: { [US_PASS_ENV]: "1" },
      fetch: fake({ intlHit: true }),
    });
    const p = run.probes[0];
    expect(p.findings.filter((f) => f.severity !== "info")).toEqual([]);
    expect(p.findings.map((f) => f.message).join("\n")).toContain(
      "查到 1 个,其中标题和日期也对得上 1 个",
    );
  });

  it("slug 一个都对不上：报提醒", async () => {
    const run = await runCanary({
      probes,
      gapMs: 0,
      env: { [US_PASS_ENV]: "1" },
      fetch: fake({ intlHit: false }),
    });
    expect(run.probes[0].findings.map((f) => f.code)).toContain(
      "us_slug_no_match",
    );
  });
});

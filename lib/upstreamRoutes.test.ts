import { describe, expect, it } from "vitest";
import {
  attentionRoutes,
  daysToSunset,
  findRoute,
  needsAttention,
  routeLine,
  UPSTREAM_ROUTES,
  type UpstreamRoute,
} from "./upstreamRoutes";

const NOW = Date.parse("2026-12-11T12:00:00Z") / 1000;

describe("UPSTREAM_ROUTES", () => {
  it("每行写法唯一,日期是 YYYY-MM-DD,现行的不用迁", () => {
    const seen = new Set<string>();
    for (const r of UPSTREAM_ROUTES) {
      expect(seen.has(r.route), r.route).toBe(false);
      seen.add(r.route);
      for (const d of [r.announced, r.sunset]) {
        if (d) expect(d, r.route).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      }
      if (r.state === "current") expect(r.migration, r.route).toBe("n/a");
      expect(r.usedBy.length, r.route).toBeGreaterThan(0);
    }
  });

  it("要人看的现在只有 gamma 的两条旧路由(只做兜底,停用日已过)", () => {
    expect(attentionRoutes().map((r) => r.route)).toEqual([
      "gamma-api.polymarket.com/markets",
      "gamma-api.polymarket.com/events",
    ]);
  });
});

describe("needsAttention", () => {
  const r = (
    state: UpstreamRoute["state"],
    migration: UpstreamRoute["migration"],
  ) => ({ route: "x", usedBy: "y", state, migration }) as UpstreamRoute;
  it("公告了停用或下线、还没完全迁走的才要看", () => {
    expect(needsAttention(r("deprecated", "pending"))).toBe(true);
    expect(needsAttention(r("deprecated", "fallback"))).toBe(true);
    expect(needsAttention(r("retired", "pending"))).toBe(true);
    expect(needsAttention(r("retired", "done"))).toBe(false);
    expect(needsAttention(r("deprecated", "n/a"))).toBe(false);
    expect(needsAttention(r("current", "n/a"))).toBe(false);
  });
});

describe("findRoute", () => {
  it("先认写法完全一样的,再按 {名字} 匹配;字段级的行不参加匹配", () => {
    expect(findRoute("gamma-api.polymarket.com/markets")?.state).toBe(
      "deprecated",
    );
    expect(findRoute("gamma-api.polymarket.com/markets/keyset")?.state).toBe(
      "current",
    );
    expect(
      findRoute("external-api.kalshi.com/trade-api/v2/events")?.route,
    ).toBe("external-api.kalshi.com/trade-api/v2/{path}");
    expect(
      findRoute("docs.polymarket.com/changelog/predictions.md")?.route,
    ).toBe("docs.polymarket.com/changelog{file}");
    expect(
      findRoute("ws-subscriptions-clob.polymarket.com/ws/market")?.route,
    ).toBe("ws-subscriptions-clob.polymarket.com/ws/market");
  });
  it("data-api 上没登记的新路由认不出来(v1 那一行不是通配)", () => {
    expect(
      findRoute("data-api.polymarket.com/v2/positions/snapshot"),
    ).toBeNull();
    expect(findRoute("data-api.polymarket.com/trades")).toBeNull();
    expect(findRoute("example.com/x")).toBeNull();
  });
});

describe("daysToSunset / routeLine", () => {
  it("按 UTC 日算:当天是 0,过了是负数;没有或写错是 null", () => {
    expect(daysToSunset({ sunset: "2026-05-01" }, NOW)).toBe(-224);
    expect(daysToSunset({ sunset: "2026-12-11" }, NOW)).toBe(0);
    expect(daysToSunset({ sunset: "2026-12-29" }, NOW)).toBe(18);
    expect(daysToSunset({}, NOW)).toBeNull();
    expect(daysToSunset({ sunset: "soon" }, NOW)).toBeNull();
  });
  it("一行的说法", () => {
    expect(routeLine(findRoute("gamma-api.polymarket.com/markets")!, NOW)).toBe(
      "gamma-api.polymarket.com/markets · 已公告停用 · 只做兜底 · 继任者 gamma-api.polymarket.com/markets/keyset · 停用日 2026-05-01(已过 224 天)",
    );
    expect(
      routeLine(findRoute("clob.polymarket.com/prices-history")!, NOW),
    ).toBe(
      "clob.polymarket.com/prices-history · 已下线 · 已迁走 · 继任者 data-api.polymarket.com/v2/prices-history · 公告于 2026-09-04 · 停用日 2026-12-11(就是今天)",
    );
  });
});

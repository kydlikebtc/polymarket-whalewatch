import { describe, expect, it } from "vitest";
import { openDb } from "../db";
import { fetchPerpsLeaderboardTop, type PerpsFetcher } from "./client";
import {
  PERPS_LEADER_CACHE_SEC,
  PerpsLeaderCache,
  parseLeaderSort,
  parseLeaderWindow,
  readPerpsLeaderboard,
} from "./leaderboard";
import { writeLeaderboardDay } from "./store";

// 永续排行榜页的读层（T32）：翻页、四种排序对上游的 sort_by、10 分钟缓存、读失败给旧的、「7 天前」名次。

const NOW = Date.parse("2026-12-18T06:00:00Z") / 1000;
const acct = (i: number) => "0x" + i.toString(16).padStart(40, "0");

/** 假上游：total 行，每页 25，按 offset 切；记下每个 URL。 */
function fakeBoard(total: number, opts: { ignoreOffset?: boolean } = {}) {
  const urls: string[] = [];
  const fetcher: PerpsFetcher = async (url) => {
    urls.push(url);
    const u = new URL(url);
    const offset = opts.ignoreOffset
      ? 0
      : Number(u.searchParams.get("offset") ?? 0);
    const entries = Array.from(
      { length: Math.max(0, Math.min(25, total - offset)) },
      (_, k) => ({
        rank: offset + k + 1,
        account: acct(offset + k + 1)
          .toUpperCase()
          .replace("0X", "0x"),
        pnl: String(1000 - offset - k),
        roi: "0.5",
        notional: "1e6",
        account_value: "2e5",
      }),
    );
    return new Response(
      JSON.stringify({
        window: u.searchParams.get("window"),
        sort_by: u.searchParams.get("sort_by"),
        total,
        entries,
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  };
  return { urls, fetcher };
}

describe("fetchPerpsLeaderboardTop", () => {
  it("pages by offset until it has enough rows", async () => {
    const f = fakeBoard(1000);
    const r = await fetchPerpsLeaderboardTop("week", "pnl", 100, {
      fetcher: f.fetcher,
    });
    expect(r.rows).toHaveLength(100);
    expect(r.rows[99]).toMatchObject({ rank: 100, account: acct(100) });
    expect(r.short).toBe(false);
    expect(f.urls).toHaveLength(4);
    expect(f.urls[0]).not.toContain("offset");
    expect(f.urls[3]).toContain("offset=75");
  });

  it("stops at total and on a page with no new accounts", async () => {
    const small = fakeBoard(30);
    const a = await fetchPerpsLeaderboardTop("day", "roi", 100, {
      fetcher: small.fetcher,
    });
    expect(a.rows).toHaveLength(30);
    expect(a.short).toBe(false);
    expect(small.urls).toHaveLength(2);
    // 上游不认 offset：第二页和第一页一样，停下，标明没读够。
    const stuck = fakeBoard(1000, { ignoreOffset: true });
    const b = await fetchPerpsLeaderboardTop("week", "pnl", 100, {
      fetcher: stuck.fetcher,
    });
    expect(b.rows).toHaveLength(25);
    expect(b.short).toBe(true);
    expect(stuck.urls).toHaveLength(2);
  });
});

describe("readPerpsLeaderboard", () => {
  it("maps the four sorts onto sort_by", async () => {
    const db = openDb(":memory:");
    const f = fakeBoard(10);
    const cache = new PerpsLeaderCache();
    for (const s of ["pnl", "roi", "volume", "value"] as const)
      await readPerpsLeaderboard(db, "month", s, {
        fetcher: f.fetcher,
        cache,
        nowSec: NOW,
      });
    expect(f.urls.map((u) => new URL(u).searchParams.get("sort_by"))).toEqual([
      "pnl",
      "roi",
      "notional",
      "account_value",
    ]);
    expect(parseLeaderWindow("bogus")).toBe("week");
    expect(parseLeaderSort("value")).toBe("value");
    expect(parseLeaderSort(null)).toBe("pnl");
  });

  it("caches 10 minutes and serves the old copy when a re-read fails", async () => {
    const db = openDb(":memory:");
    const f = fakeBoard(40);
    const cache = new PerpsLeaderCache();
    const v1 = await readPerpsLeaderboard(db, "week", "roi", {
      fetcher: f.fetcher,
      cache,
      nowSec: NOW,
    });
    expect(v1.rows).toHaveLength(40);
    expect(v1.total).toBe(40);
    await readPerpsLeaderboard(db, "week", "roi", {
      fetcher: f.fetcher,
      cache,
      nowSec: NOW + PERPS_LEADER_CACHE_SEC - 1,
    });
    expect(f.urls).toHaveLength(2);
    const failing: PerpsFetcher = async () =>
      new Response("boom", { status: 500 });
    const v3 = await readPerpsLeaderboard(db, "week", "roi", {
      fetcher: failing,
      cache,
      nowSec: NOW + PERPS_LEADER_CACHE_SEC,
    });
    expect(v3.stale).toBe(true);
    expect(v3.readAt).toBe(NOW);
    expect(v3.rows).toHaveLength(40);
    expect(v3.error).toContain("500");
    // 一次都没读到：空表和原因。
    const v4 = await readPerpsLeaderboard(db, "all", "roi", {
      fetcher: failing,
      cache,
      nowSec: NOW,
    });
    expect(v4).toMatchObject({ rows: [], readAt: null, stale: false });
    expect(v4.error).toContain("500");
  });

  it("adds the rank from the stored board 7 days ago on week × pnl only", async () => {
    const db = openDb(":memory:");
    const r = (account: string, rank: number) => ({
      rank,
      account,
      pnl: null,
      roi: null,
      notional: null,
      accountValue: null,
    });
    writeLeaderboardDay(db, "2026-12-10", [r(acct(1), 7)], NOW);
    writeLeaderboardDay(db, "2026-12-11", [r(acct(2), 3)], NOW);
    db.prepare(
      "INSERT INTO wallet_stats (wallet, fetched_at) VALUES (?, ?)",
    ).run(acct(2), NOW);
    const f = fakeBoard(3);
    const cache = new PerpsLeaderCache();
    const v = await readPerpsLeaderboard(db, "week", "pnl", {
      fetcher: f.fetcher,
      cache,
      nowSec: NOW,
    });
    expect(v.weekAgoDay).toBe("2026-12-11");
    expect(v.rows.map((x) => [x.rankWeekAgo, x.inPrediction])).toEqual([
      [null, false],
      [3, true],
      [null, false],
    ]);
    const m = await readPerpsLeaderboard(db, "month", "pnl", {
      fetcher: f.fetcher,
      cache,
      nowSec: NOW,
    });
    expect(m.weekAgoDay).toBeNull();
    expect(m.rows[1].rankWeekAgo).toBeNull();
  });
});

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import type { RecapBody } from "./eventRecap";
import {
  composeRecapPost,
  weightedLength,
  X_POST_MAX_CHARS,
} from "./xComposer";
import type { XClient } from "./xPublisher";
import { maybeRecapPost, nextRecapToPost } from "./xRecap";

// 事件复盘帖(Y28 / T18,默认关)。

const NOW = Date.UTC(2026, 11, 17, 12) / 1000;
const DAY = 86_400;
let db: DB;
beforeEach(() => {
  db = openDb(":memory:");
});
afterEach(() => db.close());

function body(slug: string, over: Partial<RecapBody> = {}): RecapBody {
  return {
    v: 1,
    eventSlug: slug,
    title: `Who wins ${slug}?`,
    firstClosedAt: NOW - 3 * DAY,
    settledAt: NOW - 2 * DAY,
    volumeUsd: 48_200_000,
    negRisk: false,
    markets: [],
    marketCount: 3,
    winners: [
      {
        wallet: "0xw",
        name: null,
        pnlUsd: 1_400_000,
        costUsd: 1,
        payoutUsd: 2,
        markets: 1,
      },
    ],
    losers: [
      {
        wallet: "0xl",
        costUsd: 820_000,
        shares: 1,
        bothSides: false,
        markets: 1,
      },
    ],
    smart: {
      day: "2026-12-14",
      snapshotTs: 0,
      winCostUsd: 72,
      totalCostUsd: 100,
      share: 0.72,
      winWallets: 1,
      loseWallets: 1,
      markets: 1,
    },
    early: [],
    earlyTotal: 9,
    alerts: [],
    alertsTotal: 0,
    signals: [],
    price: null,
    ...over,
  };
}

function freeze(slug: string, frozenAt: number, b = body(slug)) {
  db.prepare(
    "INSERT INTO event_recaps (event_slug, frozen_at, settled_at, volume_usd, title, body) VALUES (?, ?, ?, ?, ?, ?)",
  ).run(slug, frozenAt, b.settledAt, b.volumeUsd, b.title, JSON.stringify(b));
}

function fakeClient(log: string[]): XClient {
  return {
    postText: async () => "x",
    replyText: async () => "x",
    postWithPng: async (text) => {
      log.push(text);
      return `post-${log.length}`;
    },
  };
}

const okFetch = (async () =>
  new Response(new Uint8Array([1, 2, 3]), {
    status: 200,
  })) as unknown as typeof fetch;

describe("composeRecapPost", () => {
  it("下限写成 ≥,不带链接,不超 280", () => {
    const t = composeRecapPost({
      title: "Who wins the 2026 Senate race in Pennsylvania?",
      settledAt: NOW - 2 * DAY,
      volumeUsd: 48_200_000,
      winnerUsd: 1_400_000,
      loserUsd: 820_000,
      smartPct: 72,
      earlyCount: 9,
      category: "Politics",
    });
    expect(t).toContain("🧾 SETTLED Dec 15 — the recap");
    expect(t).toContain("└ volume ≥ $48.2M");
    expect(t).toContain("└ biggest win ≥ +$1.4M");
    expect(t).toContain("└ biggest loss ≥ −$820K");
    expect(t).toContain("Smart money had 72% on the winning side.");
    expect(t).toContain(
      "9 whale buys on the winner came in 24h+ before it settled.",
    );
    expect(t).not.toMatch(/https?:\/\//);
    expect(weightedLength(t)).toBeLessThanOrEqual(X_POST_MAX_CHARS);
  });

  it("没有的段整行不要", () => {
    const t = composeRecapPost({
      title: "Event",
      settledAt: NOW,
      volumeUsd: 6_000_000,
      winnerUsd: null,
      loserUsd: null,
      smartPct: null,
      earlyCount: 0,
    });
    expect(t).not.toContain("biggest");
    expect(t).not.toContain("Smart money");
    expect(t).not.toContain("whale buy");
  });

  it("超长标题被截断,仍不超 280", () => {
    const t = composeRecapPost({
      title: "A".repeat(400),
      settledAt: NOW,
      volumeUsd: 6_000_000,
      winnerUsd: 1,
      loserUsd: 1,
      smartPct: 50,
      earlyCount: 3,
    });
    expect(weightedLength(t)).toBeLessThanOrEqual(X_POST_MAX_CHARS);
  });
});

describe("maybeRecapPost", () => {
  it("最近 3 天定稿、没发过的最早一页;一页只发一次", async () => {
    freeze("old", NOW - 4 * DAY);
    freeze("b", NOW - DAY);
    freeze("a", NOW - 2 * DAY);
    expect(nextRecapToPost(db, NOW)?.slug).toBe("a");
    const log: string[] = [];
    const d = {
      db,
      client: fakeClient(log),
      ogOrigin: "http://og",
      budgetUsd: 15,
      nowSec: NOW,
      fetchImpl: okFetch,
    };
    expect(await maybeRecapPost(d)).toBe(true);
    expect(await maybeRecapPost(d)).toBe(true);
    // 一天至多 2 条
    freeze("c", NOW - 600);
    expect(await maybeRecapPost(d)).toBe(false);
    expect(log).toHaveLength(2);
    expect(log[0]).toContain("Who wins a?");
    const rows = db
      .prepare("SELECT dedup_key, status, has_link FROM x_posts ORDER BY id")
      .all();
    expect(rows).toEqual([
      { dedup_key: "recap:a", status: "posted", has_link: 0 },
      { dedup_key: "recap:b", status: "posted", has_link: 0 },
    ]);
  });

  it("取不到分享图就不占台账,下一轮再试", async () => {
    freeze("a", NOW - DAY);
    const log: string[] = [];
    const bad = (async () =>
      new Response("no", { status: 404 })) as unknown as typeof fetch;
    const d = {
      db,
      client: fakeClient(log),
      ogOrigin: "http://og",
      budgetUsd: 15,
      nowSec: NOW,
      fetchImpl: bad,
    };
    expect(await maybeRecapPost(d)).toBe(false);
    expect(db.prepare("SELECT COUNT(*) AS n FROM x_posts").get()).toEqual({
      n: 0,
    });
    expect(await maybeRecapPost({ ...d, fetchImpl: okFetch })).toBe(true);
  });
});

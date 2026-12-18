import { describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "./db";
import { resetGammaFallbackLog } from "./gammaClient";
import { pickLadderEvents, readLadders, LADDER_KEEP_SEC } from "./ladderSweep";

// 阶梯盘读数的一轮（T34）：挑哪些事件、借用加总那一步的事件行、另外问的分批、读到的整个替换、两小时没读到的删掉。

const NOW = 1_797_600_000;
const cid = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;
const ok = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });

function seed(db: DB): void {
  const ins = db.prepare(
    `INSERT INTO market_latest (condition_id, rank, seen_at, event_slug, event_vol24, neg_risk, short_window)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );
  // btc-hit：不是负风险，两个市场在快照里 → 要问；fed：负风险（加总那一步读）；solo：只有一个市场；old：快照太旧；
  // short：短周期盘。
  ins.run(cid(1), 1, NOW - 60, "btc-hit", 9e6, 0, 0);
  ins.run(cid(2), 2, NOW - 60, "btc-hit", 9e6, 0, 0);
  ins.run(cid(3), 3, NOW - 60, "fed", 5e6, 1, 0);
  ins.run(cid(4), 4, NOW - 60, "fed", 5e6, 1, 0);
  ins.run(cid(5), 5, NOW - 60, "solo", 8e6, 0, 0);
  ins.run(cid(6), 6, NOW - 86_400, "old", 7e6, 0, 0);
  ins.run(cid(7), 7, NOW - 86_400, "old", 7e6, 0, 0);
  ins.run(cid(8), 8, NOW - 60, "short", 6e6, 0, 1);
  ins.run(cid(9), 9, NOW - 60, "short", 6e6, 0, 1);
}

const up = (n: number, x: number, p: number, bid?: number, ask?: number) => ({
  conditionId: cid(100 + n),
  groupItemTitle: `↑ ${x.toLocaleString("en-US")}`,
  outcomePrices: JSON.stringify([String(p), String(1 - p)]),
  ...(bid != null ? { bestBid: bid } : {}),
  ...(ask != null ? { bestAsk: ask } : {}),
  active: true,
  closed: false,
  acceptingOrders: true,
  negRisk: false,
  feesEnabled: false,
});
const btcHit = {
  slug: "btc-hit",
  title: "What price will Bitcoin hit?",
  negRisk: false,
  markets: [
    up(1, 90_000, 0.7, 0.69, 0.71),
    // 95k 的买一高于 90k 的卖一：倒挂。
    up(2, 95_000, 0.3, 0.72, 0.74),
    up(3, 100_000, 0.1, 0.09, 0.11),
  ],
};
const range = (n: number, label: string, p: number) => ({
  conditionId: cid(200 + n),
  groupItemTitle: label,
  outcomePrices: JSON.stringify([String(p), String(1 - p)]),
  active: true,
  closed: false,
  negRisk: true,
});
const fedRange = {
  slug: "fed",
  title: "Fed upper bound after the March meeting?",
  negRisk: true,
  markets: [
    range(1, "<3.5%", 0.2),
    range(2, "3.5-3.75%", 0.5),
    range(3, ">3.75%", 0.3),
  ],
};

describe("pickLadderEvents", () => {
  it("不是负风险、快照最近两轮里至少两个市场、不是短周期盘，按事件 24h 成交", () => {
    const db = openDb(":memory:");
    seed(db);
    expect(pickLadderEvents(db, NOW)).toEqual(["btc-hit"]);
    db.close();
  });
});

describe("readLadders", () => {
  it("借用加总那一步的事件行（不再问 gamma），另外问的分批读；两类阶梯都存下，倒挂记数", async () => {
    resetGammaFallbackLog();
    const db = openDb(":memory:");
    seed(db);
    const fetcher = vi.fn(async (url: string) => {
      const slugs = new URL(url).searchParams.getAll("slug");
      return ok({
        events: slugs.includes("btc-hit") ? [btcHit] : [],
        next_cursor: null,
      });
    });
    const r = await readLadders(
      db,
      pickLadderEvents(db, NOW),
      [{ slugs: ["fed"], rows: [fedRange] }],
      {
        fetcher,
        nowSec: () => NOW,
        pause: async () => {},
      },
    );
    expect(r).toMatchObject({
      events: 1,
      read: 1,
      shared: 1,
      ladders: 2,
      inversions: 1,
      failed: 0,
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
    const rows = db
      .prepare(
        "SELECT event_slug, kind, rungs_n, median, inversions_n, best_edge FROM ladder_latest ORDER BY event_slug",
      )
      .all();
    expect(rows).toEqual([
      {
        event_slug: "btc-hit",
        kind: "up",
        rungs_n: 3,
        median: 92_500,
        inversions_n: 1,
        best_edge: 0.01,
      },
      {
        event_slug: "fed",
        kind: "range",
        rungs_n: 3,
        median: 3.5 + (0.3 / 0.5) * 0.25,
        inversions_n: 0,
        best_edge: null,
      },
    ]);
    db.close();
  });

  it("这一轮读到了但成不了阶梯的事件，旧行删掉；读失败的那一批旧行留着；两小时没再读到的删掉", async () => {
    resetGammaFallbackLog();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const db = openDb(":memory:");
    seed(db);
    await readLadders(db, [], [{ slugs: ["fed"], rows: [fedRange] }], {
      nowSec: () => NOW - LADDER_KEEP_SEC - 60,
    });
    await readLadders(db, [], [{ slugs: ["btc-hit"], rows: [btcHit] }], {
      nowSec: () => NOW - 600,
    });
    // fed 这一轮读到了，但标题已经不成区间 → 旧行删掉。
    await readLadders(
      db,
      [],
      [
        {
          slugs: ["fed"],
          rows: [{ ...fedRange, markets: [range(9, "Hold", 0.9)] }],
        },
      ],
      {
        nowSec: () => NOW - 300,
      },
    );
    expect(db.prepare("SELECT event_slug FROM ladder_latest").all()).toEqual([
      { event_slug: "btc-hit" },
    ]);
    // gamma 失败：btc-hit 的旧行留着。
    const r = await readLadders(db, ["btc-hit"], [], {
      fetcher: async () => new Response("bad", { status: 500 }),
      nowSec: () => NOW,
      pause: async () => {},
    });
    expect(r.failed).toBe(1);
    expect(db.prepare("SELECT COUNT(*) AS n FROM ladder_latest").get()).toEqual(
      { n: 1 },
    );
    // 再过两个多小时都没读到：删掉。
    await readLadders(db, [], [], { nowSec: () => NOW + LADDER_KEEP_SEC });
    expect(db.prepare("SELECT COUNT(*) AS n FROM ladder_latest").get()).toEqual(
      { n: 0 },
    );
    db.close();
  });
});

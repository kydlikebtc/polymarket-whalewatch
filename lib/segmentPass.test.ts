import { describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import {
  liveSegmentRules,
  loadSegmentReport,
  readSegmentRun,
  readSegmentSamples,
  renderSegmentMessage,
  runSegmentPass,
  SEGMENT_EVERY_SEC,
} from "./segmentPass";

const NOW = 1_800_000_000;
const DAY = 86_400;

let n = 0;
function smartBuy(
  db: DB,
  o: {
    ts: number;
    price?: number;
    usd?: number;
    won?: number | null;
    type?: string;
    side?: string;
    category?: string | null;
    start?: number;
  },
): string {
  const cid = `0x${(++n).toString(16)}`;
  const slug = `ev-${n}`;
  const price = o.price ?? 0.75;
  const id = Number(
    db
      .prepare(
        "INSERT INTO alerts (type, dedup_key, payload, created_at) VALUES (?, ?, ?, ?)",
      )
      .run(
        o.type ?? "smart",
        `k${n}`,
        JSON.stringify({
          conditionId: cid,
          outcome: "Yes",
          eventSlug: slug,
          side: o.side ?? "BUY",
          price,
          size: (o.usd ?? 8_000) / price,
        }),
        o.ts,
      ).lastInsertRowid,
  );
  if (o.won !== null)
    db.prepare(
      "INSERT INTO alert_outcomes (alert_id, resolved, won) VALUES (?, 1, ?)",
    ).run(id, o.won ?? 1);
  if (o.category !== null)
    db.prepare(
      "INSERT INTO event_category (event_slug, category, subcategory, fetched_at) VALUES (?, ?, NULL, ?)",
    ).run(slug, o.category ?? "Sports", NOW);
  if (o.start)
    db.prepare(
      "INSERT INTO market_meta (condition_id, meta_json, fetched_at) VALUES (?, ?, ?)",
    ).run(
      cid,
      JSON.stringify({
        gameStartTime: new Date(o.start * 1000).toISOString(),
      }),
      NOW,
    );
  return cid;
}

/** 前 35 天 200 笔、后 15 天 80 笔，都在 75¢，赢的占比按下标铺开。 */
function edge(db: DB, trainRate: number, validRate: number, at = NOW) {
  const put = (count: number, rate: number, from: number, to: number) => {
    for (let i = 0; i < count; i++)
      smartBuy(db, {
        ts: Math.floor(from + ((to - from) * i) / count),
        won: Math.floor((i + 1) * rate) > Math.floor(i * rate) ? 1 : 0,
      });
  };
  put(200, trainRate, at - 50 * DAY, at - 15 * DAY);
  put(80, validRate, at - 15 * DAY, at);
}

describe("readSegmentSamples", () => {
  it("只要聪明钱的买入、结算了的、$5,000 以上；带上品类和赛前赛中", () => {
    const db = openDb(":memory:");
    smartBuy(db, { ts: NOW - 100, start: NOW - 50 });
    smartBuy(db, { ts: NOW - 90, start: NOW - 95 });
    smartBuy(db, { ts: NOW - 80, category: null });
    smartBuy(db, { ts: NOW - 70, won: null });
    smartBuy(db, { ts: NOW - 60, type: "large" });
    smartBuy(db, { ts: NOW - 50, side: "SELL" });
    smartBuy(db, { ts: NOW - 40, usd: 4_000 });
    const s = readSegmentSamples(db, NOW - 1000, NOW);
    expect(s.map((x) => [x.category, x.phase])).toEqual([
      ["Sports", "pregame"],
      ["Sports", "inplay"],
      [null, null],
    ]);
    expect(s[0].usd).toBeCloseTo(8_000);
    db.close();
  });
});

describe("runSegmentPass", () => {
  it("两段都成立：规则启用、结果落库，7 天内不重跑", () => {
    const db = openDb(":memory:");
    edge(db, 0.9, 0.9);
    const run = runSegmentPass(db, NOW)!;
    expect(run.passed).toBeGreaterThan(0);
    expect(run.added.length).toBeGreaterThan(0);
    expect(run.pinned).toMatchObject({ key: "*|70-80|*|5000" });
    expect(liveSegmentRules(db)).toHaveLength(run.added.length);
    expect(readSegmentRun(db)).toEqual(JSON.parse(JSON.stringify(run)));
    expect(renderSegmentMessage(run)).toContain("启用：");
    expect(runSegmentPass(db, NOW + SEGMENT_EVERY_SEC - 1)).toBeNull();
    // 再跑一次，同一条规则不会加第二遍。
    const again = runSegmentPass(db, NOW + SEGMENT_EVERY_SEC)!;
    expect(again.added).toEqual([]);
    expect(renderSegmentMessage(again)).toBeNull();
    db.close();
  });

  it("只有前 35 天好看：不启用，没有消息", () => {
    const db = openDb(":memory:");
    edge(db, 0.9, 0.7);
    const run = runSegmentPass(db, NOW)!;
    expect(run.trainPassed).toBeGreaterThan(0);
    expect(run.added).toEqual([]);
    expect(liveSegmentRules(db)).toEqual([]);
    expect(renderSegmentMessage(run)).toBeNull();
    db.close();
  });

  it("空库也跑得完", () => {
    const db = openDb(":memory:");
    const run = runSegmentPass(db, NOW)!;
    expect(run).toMatchObject({ samples: 0, tried: 0, passed: 0 });
    expect(run.pinned.train.n).toBe(0);
    db.close();
  });

  it("启用之后满 100 笔还没赢过买入价：停用，同一轮不会马上又加回来", () => {
    const db = openDb(":memory:");
    edge(db, 0.9, 0.9);
    runSegmentPass(db, NOW);
    const later = NOW + 20 * DAY;
    for (let i = 0; i < 100; i++)
      smartBuy(db, { ts: NOW + 60 + i * 60, won: i % 4 === 0 ? 1 : 0 });
    expect(loadSegmentReport(db, later).live[0].since).toMatchObject({
      n: 100,
      wins: 25,
    });
    const run = runSegmentPass(db, later)!;
    expect(run.removed.length).toBeGreaterThan(0);
    expect(liveSegmentRules(db)).toEqual([]);
    expect(renderSegmentMessage(run)).toContain("停用：");
    const row = db
      .prepare("SELECT removed_at, removed_reason FROM segment_rules LIMIT 1")
      .get() as { removed_at: number; removed_reason: string };
    expect(row.removed_at).toBe(later);
    expect(row.removed_reason).toBe("启用后 100 笔赢 25，按价该赢 75.0");
    db.close();
  });
});

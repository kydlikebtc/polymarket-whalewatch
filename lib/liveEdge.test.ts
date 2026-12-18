import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import {
  LIVE_EDGE_MIN_MARKETS,
  LIVE_EDGE_MIN_TRADES,
  LIVE_EDGE_WINDOW_SEC,
  afterScoreChange,
  liveEdgeReport,
  readMarketScores,
  scoreChangesOf,
  type ScoreChange,
} from "./liveEdge";
import { SPORTS_CAVEAT } from "./sportsScores";

// 比分 × 大单（T39）：「比分变化后」的时间窗、市场卡读数、「赛中快手」回看卡。

const NOW = 1_766_000_000;
const cidOf = (i: number) => "0x" + i.toString(16).padStart(64, "0");
const W_FAST = "0x" + "f".repeat(40);
const W_SLOW = "0x" + "5".repeat(40);

let db: DB;
let seq = 0;

function score(
  eventSlug: string,
  ts: number,
  change: "first" | "score" | "state",
  s: string,
  srcTs: number | null = null,
) {
  db.prepare(
    `INSERT INTO sports_scores (slug, event_slug, league, home, away, ts, src_ts, score, period, status, live, ended, change)
     VALUES (?, ?, 'nba', 'BOS', 'LAL', ?, ?, ?, 'Q1', 'InProgress', 1, 0, ?)`,
  ).run(eventSlug, eventSlug, ts, srcTs, s, change);
}

function alert(opts: {
  cid: string;
  eventSlug: string;
  wallet: string;
  at: number;
  side?: "BUY" | "SELL";
  price?: number;
  type?: "large" | "smart";
  tx?: string;
  won?: boolean | null;
}): number {
  const id = Number(
    db
      .prepare(
        "INSERT INTO alerts (type, dedup_key, payload, created_at) VALUES (?, ?, ?, ?)",
      )
      .run(
        opts.type ?? "large",
        `k${++seq}`,
        JSON.stringify({
          proxyWallet: opts.wallet,
          side: opts.side ?? "BUY",
          asset: "1",
          conditionId: opts.cid,
          size: 10_000,
          price: opts.price ?? 0.5,
          timestamp: opts.at,
          title: "Celtics vs Lakers",
          slug: "m",
          eventSlug: opts.eventSlug,
          outcome: "Celtics",
          outcomeIndex: 0,
          transactionHash: opts.tx ?? `0xtx${seq}`,
        }),
        opts.at + 5,
      ).lastInsertRowid,
  );
  if (opts.won !== undefined && opts.won !== null) {
    db.prepare(
      "INSERT INTO alert_outcomes (alert_id, resolved, won, checked_at) VALUES (?, 1, ?, ?)",
    ).run(id, opts.won ? 1 : 0, NOW);
  }
  return id;
}

beforeEach(() => {
  db = openDb(":memory:");
  seq = 0;
});
afterEach(() => db.close());

describe("afterScoreChange（时间窗）", () => {
  const changes: ScoreChange[] = [
    { at: 1000, score: "1-0", period: "Q1" },
    { at: 1100, score: "2-0", period: "Q1" },
  ];
  it("变化后 0 到 30 秒（含两端）算，之前、31 秒以后不算", () => {
    expect(afterScoreChange(999, changes)).toBeNull();
    expect(afterScoreChange(1000, changes)?.score).toBe("1-0");
    expect(afterScoreChange(1000 + LIVE_EDGE_WINDOW_SEC, changes)?.score).toBe(
      "1-0",
    );
    expect(
      afterScoreChange(1000 + LIVE_EDGE_WINDOW_SEC + 1, changes),
    ).toBeNull();
    expect(afterScoreChange(1099, changes)).toBeNull();
  });
  it("挨着两次变化时取最近的那次", () => {
    expect(afterScoreChange(1105, changes)?.score).toBe("2-0");
  });
  it("没有变化就不标", () => {
    expect(afterScoreChange(1000, [])).toBeNull();
  });
  it("时间窗可以改", () => {
    expect(afterScoreChange(1010, changes, 5)).toBeNull();
  });
});

describe("scoreChangesOf", () => {
  it("只要 change = score 的行，时刻先看上游 last_update", () => {
    score("nba-a", 100, "first", "0-0");
    score("nba-a", 200, "score", "2-0", 190);
    score("nba-a", 300, "state", "2-0");
    score("nba-a", 400, "score", "2-3");
    const tl = readMarketScoresTimeline("nba-a");
    expect(scoreChangesOf(tl)).toEqual([
      { at: 190, score: "2-0", period: "Q1" },
      { at: 400, score: "2-3", period: "Q1" },
    ]);
  });
});

function readMarketScoresTimeline(slug: string) {
  db.prepare(
    "INSERT OR REPLACE INTO market_latest (condition_id, rank, seen_at, event_slug) VALUES (?, 1, ?, ?)",
  ).run(cidOf(999), NOW, slug);
  return readMarketScores(db, cidOf(999))?.timeline ?? null;
}

describe("readMarketScores（市场卡）", () => {
  it("没有比分就是 null", () => {
    db.prepare(
      "INSERT INTO market_latest (condition_id, rank, seen_at, event_slug) VALUES (?, 1, ?, 'nba-x')",
    ).run(cidOf(1), NOW);
    expect(readMarketScores(db, cidOf(1))).toBeNull();
    expect(readMarketScores(db, cidOf(2))).toBeNull();
  });

  it("比分时间轴 + 这段时间的大单，比分后 30 秒内的标上，大额和聪明钱同一笔只算一次", () => {
    const cid = cidOf(1);
    db.prepare(
      "INSERT INTO market_latest (condition_id, rank, seen_at, event_slug) VALUES (?, 1, ?, 'nba-x')",
    ).run(cid, NOW);
    score("nba-x", NOW - 600, "first", "0-0");
    score("nba-x", NOW - 300, "score", "3-0");
    alert({
      cid,
      eventSlug: "nba-x",
      wallet: W_FAST,
      at: NOW - 290,
      tx: "0xa",
    });
    alert({
      cid,
      eventSlug: "nba-x",
      wallet: W_FAST,
      at: NOW - 290,
      tx: "0xa",
      type: "smart",
    });
    alert({ cid, eventSlug: "nba-x", wallet: W_SLOW, at: NOW - 200 });
    alert({ cid, eventSlug: "nba-x", wallet: W_SLOW, at: NOW - 100_000 }); // 比赛前很久，不带
    const r = readMarketScores(db, cid)!;
    expect(r.eventSlug).toBe("nba-x");
    expect(r.timeline.rows).toHaveLength(2);
    expect(r.caveat).toBe(SPORTS_CAVEAT);
    expect(r.trades.map((t) => [t.type, t.afterScore?.lagSec ?? null])).toEqual(
      [
        ["smart", 10],
        ["large", null],
      ],
    );
    expect(r.trades[0].afterScore?.score).toBe("3-0");
  });

  it("行情快照里没有这个市场时按告警里的事件找", () => {
    const cid = cidOf(3);
    score("nba-y", NOW - 300, "score", "1-0");
    alert({ cid, eventSlug: "nba-y", wallet: W_FAST, at: NOW - 280 });
    const r = readMarketScores(db, cid)!;
    expect(r.eventSlug).toBe("nba-y");
    expect(r.trades[0].afterScore?.lagSec).toBe(20);
  });
});

describe("liveEdgeReport（赛中快手回看卡）", () => {
  /** n 场比赛，每场一次比分变化；快手每场在变化后 5 秒买一笔，慢的在 10 分钟后买一笔。 */
  function seedGames(n: number, fastWins: (i: number) => boolean) {
    for (let i = 0; i < n; i++) {
      const slug = `nba-g${i}`;
      const cid = cidOf(100 + i);
      const t0 = NOW - 86_400 + i * 1000;
      score(slug, t0 - 60, "first", "0-0");
      score(slug, t0, "score", "2-0");
      alert({
        cid,
        eventSlug: slug,
        wallet: W_FAST,
        at: t0 + 5,
        price: 0.6,
        won: fastWins(i),
      });
      alert({
        cid,
        eventSlug: slug,
        wallet: W_SLOW,
        at: t0 + 600,
        price: 0.6,
        won: false,
      });
    }
  }

  it("不到 10 笔的钱包不列；没有比分时全是 0", () => {
    const empty = liveEdgeReport(db, NOW);
    expect(empty).toMatchObject({
      games: 0,
      bigTrades: 0,
      wallets: [],
      fastWallets: 0,
    });
    seedGames(LIVE_EDGE_MIN_TRADES - 1, () => true);
    const r = liveEdgeReport(db, NOW);
    expect(r.games).toBe(LIVE_EDGE_MIN_TRADES - 1);
    expect(r.tagged.trades).toBe(LIVE_EDGE_MIN_TRADES - 1);
    expect(r.wallets).toEqual([]);
  });

  it("够 10 笔的列出来：押中率、市场给的胜率、超额；不到 20 个市场样本不足", () => {
    seedGames(12, (i) => i % 4 !== 0); // 12 笔里押中 9 笔
    const r = liveEdgeReport(db, NOW);
    expect(r.bigTrades).toBe(24);
    expect(r.tagged.trades).toBe(12);
    expect(r.fastWallets).toBe(1);
    const w = r.wallets[0];
    expect(w.wallet).toBe(W_FAST);
    expect(w.trades).toBe(12);
    expect(w.allTrades).toBe(12);
    expect(w.markets).toBe(12);
    expect(w.winRate).toBeCloseTo(0.75);
    expect(w.implied).toBeCloseTo(0.6);
    expect(w.edge).toBeCloseTo(0.15);
    expect(w.winInterval).not.toBeNull();
    expect(w.enough).toBe(false);
    expect(r.fast.trades).toBe(12);
  });

  it("20 个市场以上才下结论；卖出按 1 − 成交价算市场给的胜率", () => {
    seedGames(LIVE_EDGE_MIN_MARKETS, () => true);
    const r = liveEdgeReport(db, NOW);
    expect(r.wallets[0].enough).toBe(true);
    // 一笔卖出：0.3 卖 = 市场给这边 0.7
    const cid = cidOf(900);
    score("nba-s", NOW - 5000, "score", "1-0");
    alert({
      cid,
      eventSlug: "nba-s",
      wallet: W_FAST,
      at: NOW - 4990,
      side: "SELL",
      price: 0.3,
      won: true,
    });
    const r2 = liveEdgeReport(db, NOW);
    const w = r2.wallets[0];
    expect(w.trades).toBe(LIVE_EDGE_MIN_MARKETS + 1);
    expect(w.implied).toBeCloseTo(
      (0.6 * LIVE_EDGE_MIN_MARKETS + 0.7) / (LIVE_EDGE_MIN_MARKETS + 1),
    );
  });

  it("30 天前的比分不算", () => {
    score("nba-old", NOW - 40 * 86_400, "score", "1-0");
    alert({
      cid: cidOf(5),
      eventSlug: "nba-old",
      wallet: W_FAST,
      at: NOW - 40 * 86_400 + 3,
    });
    expect(liveEdgeReport(db, NOW).games).toBe(0);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "./db";
import {
  SPORTS_KEEP_DAYS,
  SPORTS_WS_URL,
  SportsRecorder,
  SportsSession,
  changeOf,
  createSportsScoresRunner,
  parseSportsMessage,
  pruneSportsScores,
  readGameTimeline,
  readSportsScoresStatus,
  splitScore,
  stateKey,
} from "./sportsScores";
import type { WsLike } from "./updown/recorder";

// 比分流录制（T38）：解析、只记变化（回放消息）、重启接上、对不上的不录、断线重连、回 pong。

class FakeWs implements WsLike {
  static all: FakeWs[] = [];
  sent: string[] = [];
  closed = false;
  onopen: ((ev: unknown) => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onerror: ((ev: unknown) => void) | null = null;
  onclose: ((ev: unknown) => void) | null = null;
  constructor(public url: string) {
    FakeWs.all.push(this);
  }
  send(d: string) {
    this.sent.push(d);
  }
  close(ev: { code?: number; reason?: string } = {}) {
    if (this.closed) return;
    this.closed = true;
    this.onclose?.(ev);
  }
  open() {
    this.onopen?.({});
  }
  emit(data: unknown) {
    this.onmessage?.({
      data: typeof data === "string" ? data : JSON.stringify(data),
    });
  }
}

const NOW_MS = 1_800_000_000_000;
const SLUG = "nba-lal-bos-2026-12-18";
const msg = (o: Record<string, unknown> = {}) =>
  JSON.stringify({
    slug: SLUG,
    gameId: 5127839,
    leagueAbbreviation: "NBA",
    homeTeam: "Los Angeles Lakers",
    awayTeam: "Boston Celtics",
    status: "InProgress",
    live: true,
    ended: false,
    score: "98-94",
    period: "Q4",
    elapsed: "05:12",
    last_update: "2026-12-18T03:00:00.000Z",
    ...o,
  });

function seedEvent(
  db: DB,
  slug = SLUG,
  seenAt = Math.floor(NOW_MS / 1000) - 60,
) {
  db.prepare(
    "INSERT INTO market_latest (condition_id, rank, seen_at, title, event_slug) VALUES (?, 1, ?, 'Lakers vs Celtics', ?)",
  ).run("0x" + "a".repeat(64), seenAt, slug);
}

describe("解析", () => {
  it("文档例子：两种标识都认，比分拆成主客", () => {
    const u = parseSportsMessage(msg())!;
    expect(u).toMatchObject({
      slug: SLUG,
      gameId: 5127839,
      league: "NBA",
      home: "Los Angeles Lakers",
      away: "Boston Celtics",
      status: "InProgress",
      live: true,
      ended: false,
      score: "98-94",
      homeScore: 98,
      awayScore: 94,
      period: "Q4",
      elapsed: "05:12",
      srcTs: Date.parse("2026-12-18T03:00:00.000Z") / 1000,
      finishedTs: null,
    });
  });
  it("ping、坏 JSON、没有标识的都是 null；只有 gameId 也认", () => {
    expect(parseSportsMessage("ping")).toBeNull();
    expect(parseSportsMessage("{bad")).toBeNull();
    expect(parseSportsMessage(JSON.stringify({ score: "1-0" }))).toBeNull();
    expect(
      parseSportsMessage(JSON.stringify({ gameId: "77", score: "1-0" })),
    ).toMatchObject({
      slug: null,
      gameId: 77,
    });
  });
  it("网球、电竞的比分只留原文", () => {
    expect(splitScore("6-4, 3-2")).toBeNull();
    expect(splitScore(" 2 - 1 ")).toEqual([2, 1]);
    expect(splitScore(null)).toBeNull();
  });
  it("变化：第一次、比分、状态；elapsed 和球权不算", () => {
    const a = parseSportsMessage(msg())!;
    expect(changeOf(undefined, a)).toBe("first");
    const prev = { score: a.score, key: stateKey(a) };
    expect(
      changeOf(
        prev,
        parseSportsMessage(msg({ elapsed: "04:59", turn: "BOS" }))!,
      ),
    ).toBeNull();
    expect(changeOf(prev, parseSportsMessage(msg({ score: "100-94" }))!)).toBe(
      "score",
    );
    expect(changeOf(prev, parseSportsMessage(msg({ period: "End Q4" }))!)).toBe(
      "state",
    );
    expect(
      changeOf(
        prev,
        parseSportsMessage(msg({ score: null, status: "Final" }))!,
      ),
    ).toBe("state");
  });
});

describe("SportsRecorder（回放）", () => {
  let db: DB;
  let now = NOW_MS;
  beforeEach(() => {
    db = openDb(":memory:");
    now = NOW_MS;
  });
  afterEach(() => db.close());

  it("只记变化：一串回放消息里只有首条、比分变、状态变写进库", () => {
    seedEvent(db);
    const rec = new SportsRecorder(db, () => now);
    const replay = [
      "ping",
      msg({ score: "0-0", period: "Q1", elapsed: "12:00" }),
      msg({ score: "0-0", period: "Q1", elapsed: "11:41" }),
      msg({ score: "2-0", period: "Q1", elapsed: "11:20" }),
      msg({ score: "2-0", period: "Q1", elapsed: "11:02", turn: "LAL" }),
      msg({ score: "2-3", period: "Q1", elapsed: "10:40" }),
      msg({ score: "2-3", period: "End Q1", elapsed: "00:00" }),
      msg({ score: "2-3", period: "End Q1", elapsed: "00:00" }),
      msg({
        score: "110-104",
        period: "Q4",
        status: "Final",
        live: false,
        ended: true,
      }),
      "not json",
    ];
    for (const m of replay) {
      now += 5_000;
      rec.handleRaw(m);
    }
    expect(rec.st).toMatchObject({
      msgs: 10,
      pings: 1,
      parsed: 8,
      unparsed: 1,
      matched: 8,
      written: 5,
      games: 1,
    });
    const t = readGameTimeline(db, SLUG)!;
    expect(t).toMatchObject({
      league: "NBA",
      home: "Los Angeles Lakers",
      away: "Boston Celtics",
    });
    expect(t.rows.map((r) => [r.change, r.score, r.period])).toEqual([
      ["first", "0-0", "Q1"],
      ["score", "2-0", "Q1"],
      ["score", "2-3", "Q1"],
      ["state", "2-3", "End Q1"],
      ["score", "110-104", "Q4"],
    ]);
    expect(t.rows[4]).toMatchObject({
      ended: true,
      live: false,
      status: "Final",
      homeScore: 110,
      awayScore: 104,
    });
    expect(t.rows[1].ts - t.rows[0].ts).toBe(10);
  });

  it("对不上本站事件的比赛不录，只计数，留几个例子", () => {
    seedEvent(db);
    const rec = new SportsRecorder(db, () => now);
    rec.handleRaw(msg({ slug: "epl-mci-liv-2026-12-18" }));
    rec.handleRaw(JSON.stringify({ gameId: 9, score: "1-0" }));
    rec.handleRaw(msg({ slug: "epl-mci-liv-2026-12-18", score: "1-1" }));
    expect(rec.st).toMatchObject({ matched: 0, unmatched: 3, written: 0 });
    expect(rec.st.unmatchedSample).toEqual([
      "epl-mci-liv-2026-12-18",
      "game:9",
    ]);
    expect(db.prepare("SELECT COUNT(*) AS n FROM sports_scores").get()).toEqual(
      { n: 0 },
    );
  });

  it("行情快照两天前见过的事件不再认；新盘表里的认", () => {
    seedEvent(db, SLUG, Math.floor(NOW_MS / 1000) - 3 * 86_400);
    db.prepare(
      `INSERT INTO new_markets(condition_id, outcomes, assets, first_seen, event_slug) VALUES(?, '[]', '[]', ?, ?)`,
    ).run(
      "0x" + "b".repeat(64),
      Math.floor(NOW_MS / 1000) - 3600,
      "nfl-sf-lac-2026-12-18",
    );
    const rec = new SportsRecorder(db, () => now);
    expect(rec.handleRaw(msg())).toBe(false);
    expect(rec.handleRaw(msg({ slug: "NFL-SF-LAC-2026-12-18" }))).toBe(true);
  });

  it("重启接上：库里最新一行之后同样的状态不再写", () => {
    seedEvent(db);
    const a = new SportsRecorder(db, () => now);
    a.handleRaw(msg());
    now += 60_000;
    const b = new SportsRecorder(db, () => now);
    expect(b.st.games).toBe(1);
    expect(b.handleRaw(msg({ elapsed: "03:00" }))).toBe(false);
    expect(b.handleRaw(msg({ score: "101-94" }))).toBe(true);
    expect(readGameTimeline(db, SLUG)!.rows.map((r) => r.change)).toEqual([
      "first",
      "score",
    ]);
  });

  it("过了 30 天的删掉", () => {
    seedEvent(db);
    const rec = new SportsRecorder(db, () => now);
    rec.handleRaw(msg());
    const nowSec = Math.floor(NOW_MS / 1000);
    expect(pruneSportsScores(db, nowSec + SPORTS_KEEP_DAYS * 86_400 - 10)).toBe(
      0,
    );
    expect(pruneSportsScores(db, nowSec + SPORTS_KEEP_DAYS * 86_400 + 10)).toBe(
      1,
    );
  });
});

describe("SportsSession（连接）", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    FakeWs.all = [];
  });
  afterEach(() => vi.useRealTimers());

  const make = (onMessage = vi.fn()) => {
    let t = NOW_MS;
    const s = new SportsSession({
      onMessage,
      factory: (url) => new FakeWs(url),
      nowMs: () => t,
      deadAfterMs: 30_000,
      checkEveryMs: 10_000,
      backoffMs: [500, 1_000],
    });
    return {
      s,
      onMessage,
      advance: (ms: number) => ((t += ms), vi.advanceTimersByTime(ms)),
    };
  };

  it("连上不用订阅；服务端 ping 就回 pong；消息交给记录器", () => {
    const { s, onMessage } = make();
    s.start();
    const ws = FakeWs.all[0];
    expect(ws.url).toBe(SPORTS_WS_URL);
    ws.open();
    expect(ws.sent).toEqual([]);
    ws.emit("ping");
    expect(ws.sent).toEqual(["pong"]);
    ws.emit(msg());
    expect(onMessage).toHaveBeenCalledTimes(2);
    expect(s.status()).toMatchObject({ connected: true, pongs: 1 });
  });

  it("断线按退避重连；30 秒没收到东西当死连接重连", () => {
    const { s, advance } = make();
    s.start();
    FakeWs.all[0].open();
    FakeWs.all[0].close({ code: 1006, reason: "" });
    expect(s.status()).toMatchObject({
      connected: false,
      reconnects: 1,
      lastClose: { code: 1006 },
    });
    advance(499);
    expect(FakeWs.all).toHaveLength(1);
    advance(1);
    expect(FakeWs.all).toHaveLength(2);
    FakeWs.all[1].open();
    expect(s.status().connected).toBe(true);
    // 静默：30 秒以上没有任何帧（连 ping 都没有）
    advance(40_000);
    expect(s.status()).toMatchObject({
      reconnects: 2,
      lastClose: { reason: "silent" },
    });
    expect(FakeWs.all[1].closed).toBe(true);
    advance(1_000);
    expect(FakeWs.all).toHaveLength(3);
    s.stop();
    advance(60_000);
    expect(FakeWs.all).toHaveLength(3);
  });
});

describe("createSportsScoresRunner", () => {
  it("tick 写状态（含认得的事件数）", () => {
    vi.useFakeTimers();
    try {
      FakeWs.all = [];
      const db = openDb(":memory:");
      seedEvent(db);
      const r = createSportsScoresRunner(db, {
        factory: (u) => new FakeWs(u),
        nowMs: () => NOW_MS,
      });
      r.start();
      FakeWs.all[0].open();
      FakeWs.all[0].emit(msg());
      r.tick();
      expect(readSportsScoresStatus(db)).toMatchObject({
        connected: true,
        known: 1,
        written: 1,
        matched: 1,
      });
      r.stop();
      db.close();
    } finally {
      vi.useRealTimers();
    }
  });
});

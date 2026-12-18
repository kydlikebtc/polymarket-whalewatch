import type { DB } from "./db";
import {
  DEFAULT_BACKOFF_MS,
  RESET_BACKOFF_AFTER_MS,
  type WsFactory,
  type WsLike,
} from "./updown/recorder";

// 比分流录制（Y14，T38）：把体育比赛的比分变化存下来，给 T39（比分 × 大单）用。
//
// 上游（docs.polymarket.com/market-data/websocket/sports 与 /api-reference/wss/sports，2026-12-18 读）：
//   - wss://sports-api.polymarket.com/ws，不用订阅，连上就推所有进行中比赛的更新；一条消息就是一场比赛的更新对象，
//     没有外层信封。服务端每 5 秒发文本 `ping`，客户端 10 秒内回 `pong`，否则断开。
//   - 字段：slug（比赛标识，例 "mci-liv-2025-02-03"）、gameId（数字）、leagueAbbreviation、homeTeam、awayTeam、status
//     （各项目取值不同，区分大小写）、live、ended、score（"<主>-<客>" 一个字符串）、period（"Q4"、"1H"、"End 1"…）、
//     elapsed（"05:12"）、last_update、finished_timestamp（结束了才有）、turn（橄榄球的球权）。两页文档字段列表不完全
//     一样（一页只列 slug，一页的例子只有 gameId），所以两样都认，都没有的丢掉。
//   - 官方原话：比分数据「仅供参考」（informational purposes only），可能延迟、有错或漏掉最近的事件，不应作为交易依据。
//     所有用到它的地方都要带 SPORTS_CAVEAT 这句话。
//   - 文档没说比赛怎么对应到预测盘的事件。本站按 slug 对 gamma 事件 slug（体育事件的 slug 是同一种写法，例
//     "nfl-sf-lac-2026-12-18"）：只录对得上本站认得的事件（行情快照两天内见过的、或新盘表里的）的比赛，对不上的只计数，
//     状态里留几个例子。开发环境连不上 sports-api，运行器也停着：这一条是「按文档，未实测」，探针 ws-sports（只在 PR
//     上跑，CANARY_SPORTS_PASS）连一次确认字段和对应率。
//
// 存：sports_scores 只在比分或状态（status / live / ended / period）变了时写一行；elapsed 每条都变，不算。一场比赛第一次
// 收到也写一行（change = 'first'）。重启时按库里每场最新一行接上，不会重复写。保留 30 天。只是展示读数：不进信号、
// 战绩、评分和推送。

export const SPORTS_WS_URL = "wss://sports-api.polymarket.com/ws";
export const SPORTS_KEEP_DAYS = 30;
export const SPORTS_STATUS_KEY = "sports_scores_ws";
/** 用到比分的地方都带这句（官方说明的意思）。 */
export const SPORTS_CAVEAT =
  "比分来自 Polymarket 的比分推送，官方说明仅供参考、可能延迟或有误，不能作为交易依据。";
/** 认得的事件 slug：行情快照里这么久内见过的。 */
export const SPORTS_KNOWN_SEC = 2 * 86_400;
/** 重启时接上这么久以内的最新一行。 */
const RESUME_SEC = 2 * 86_400;
/** 服务端每 5 秒 ping 一次；这么久什么都没收到就当连接死了。 */
const DEAD_AFTER_MS = 30_000;
const CHECK_EVERY_MS = 10_000;

// ------------------------------------------------------------------ 解析

export interface SportsUpdate {
  /** 比赛 slug（小写）；没有就是 null（这时用 gameId）。 */
  slug: string | null;
  gameId: number | null;
  league: string | null;
  home: string | null;
  away: string | null;
  status: string | null;
  live: boolean | null;
  ended: boolean | null;
  score: string | null;
  homeScore: number | null;
  awayScore: number | null;
  period: string | null;
  elapsed: string | null;
  turn: string | null;
  /** 上游的 last_update（秒）；没有是 null。 */
  srcTs: number | null;
  finishedTs: number | null;
}

const str = (v: unknown, max = 80): string | null =>
  typeof v === "string" && v.trim() !== ""
    ? v
        .replace(/[\u0000-\u001f\u007f]/g, " ")
        .trim()
        .slice(0, max)
    : null;
const bool = (v: unknown): boolean | null =>
  typeof v === "boolean" ? v : null;
const isoSec = (v: unknown): number | null => {
  if (typeof v !== "string") return null;
  const ms = Date.parse(v);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
};

/** "98-94" → [98, 94]；别的写法（网球的盘分、电竞的 "1-0, 2-1"）只留原文。 */
export function splitScore(score: string | null): [number, number] | null {
  const m = score ? /^\s*(\d{1,4})\s*-\s*(\d{1,4})\s*$/.exec(score) : null;
  return m ? [Number(m[1]), Number(m[2])] : null;
}

/** 一条比分消息。ping、认不出的返回 null。 */
export function parseSportsMessage(raw: unknown): SportsUpdate | null {
  let o: unknown = raw;
  if (typeof raw === "string") {
    const s = raw.trim();
    if (!s.startsWith("{")) return null;
    try {
      o = JSON.parse(s);
    } catch {
      return null;
    }
  }
  if (!o || typeof o !== "object" || Array.isArray(o)) return null;
  const r = o as Record<string, unknown>;
  const slug = str(r.slug, 160)?.toLowerCase() ?? null;
  const gid =
    typeof r.gameId === "number"
      ? r.gameId
      : typeof r.gameId === "string" && /^\d+$/.test(r.gameId)
        ? Number(r.gameId)
        : null;
  const gameId =
    gid != null && Number.isSafeInteger(gid) && gid > 0 ? gid : null;
  if (!slug && gameId == null) return null;
  const score = str(r.score, 40);
  const split = splitScore(score);
  return {
    slug,
    gameId,
    league: str(r.leagueAbbreviation, 20),
    home: str(r.homeTeam),
    away: str(r.awayTeam),
    status: str(r.status, 40),
    live: bool(r.live),
    ended: bool(r.ended),
    score,
    homeScore: split?.[0] ?? null,
    awayScore: split?.[1] ?? null,
    period: str(r.period, 20),
    elapsed: str(r.elapsed, 12),
    turn: str(r.turn, 12),
    srcTs: isoSec(r.last_update) ?? isoSec(r.lastUpdate),
    finishedTs: isoSec(r.finished_timestamp) ?? isoSec(r.finishedAt),
  };
}

/** 比较用的状态：比分 + status / live / ended / period。elapsed、turn 不算。 */
export function stateKey(u: SportsUpdate): string {
  return JSON.stringify([u.score, u.status, u.live, u.ended, u.period]);
}

export type ChangeKind = "first" | "score" | "state";

/** 和上一次比：变了什么；没变是 null。比分变了优先算比分。 */
export function changeOf(
  prev: { score: string | null; key: string } | undefined,
  u: SportsUpdate,
): ChangeKind | null {
  if (!prev) return "first";
  if (prev.key === stateKey(u)) return null;
  // 比分这一次没带（null）而状态变了：算状态，不当成比分清零。
  if (u.score != null && prev.score !== u.score) return "score";
  return "state";
}

// ------------------------------------------------------------------ 存

export interface SportsRecorderStatus {
  msgs: number;
  pings: number;
  parsed: number;
  unparsed: number;
  /** 对上事件的更新 / 对不上的更新。 */
  matched: number;
  unmatched: number;
  /** 写进库的行（变化）。 */
  written: number;
  games: number;
  unmatchedSample: string[];
  lastWriteMs: number | null;
}

/**
 * 记录器：认得的事件 slug → 记下变化。和 WebSocket 分开，回放测试直接喂消息。
 * knownSlugs 由调用方定时刷新（refreshKnown）。
 */
export class SportsRecorder {
  private readonly last = new Map<
    string,
    { score: string | null; key: string }
  >();
  private known = new Set<string>();
  private readonly unmatchedSeen = new Set<string>();
  readonly st: SportsRecorderStatus = {
    msgs: 0,
    pings: 0,
    parsed: 0,
    unparsed: 0,
    matched: 0,
    unmatched: 0,
    written: 0,
    games: 0,
    unmatchedSample: [],
    lastWriteMs: null,
  };
  private readonly ins;

  constructor(
    private readonly db: DB,
    private readonly nowMs: () => number = () => Date.now(),
  ) {
    this.ins = db.prepare(
      `INSERT INTO sports_scores(slug, event_slug, game_id, league, home, away, ts, src_ts, score, home_score, away_score,
         period, elapsed, status, live, ended, change)
       VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    this.resume();
    this.refreshKnown();
  }

  /** 重启接上：每场比赛库里最新那一行。 */
  private resume(): void {
    const since = Math.floor(this.nowMs() / 1000) - RESUME_SEC;
    const rows = this.db
      .prepare(
        `SELECT s.slug, s.score, s.status, s.live, s.ended, s.period FROM sports_scores s
           JOIN (SELECT slug, MAX(id) AS id FROM sports_scores WHERE ts >= ? GROUP BY slug) m ON m.id = s.id`,
      )
      .all(since) as {
      slug: string;
      score: string | null;
      status: string | null;
      live: number | null;
      ended: number | null;
      period: string | null;
    }[];
    for (const r of rows) {
      const key = JSON.stringify([
        r.score,
        r.status,
        r.live == null ? null : r.live === 1,
        r.ended == null ? null : r.ended === 1,
        r.period,
      ]);
      this.last.set(r.slug, { score: r.score, key });
    }
    this.st.games = this.last.size;
  }

  /** 认得的事件：行情快照两天内见过的 + 新盘表里的。 */
  refreshKnown(): number {
    const since = Math.floor(this.nowMs() / 1000) - SPORTS_KNOWN_SEC;
    const set = new Set<string>();
    for (const r of this.db
      .prepare(
        "SELECT DISTINCT event_slug AS s FROM market_latest WHERE event_slug IS NOT NULL AND seen_at >= ?",
      )
      .all(since) as { s: string }[])
      set.add(r.s.toLowerCase());
    try {
      for (const r of this.db
        .prepare(
          "SELECT DISTINCT event_slug AS s FROM new_markets WHERE event_slug IS NOT NULL AND first_seen >= ?",
        )
        .all(since - 7 * 86_400) as { s: string }[])
        set.add(r.s.toLowerCase());
    } catch {
      // 新盘表不在（旧库）：只用行情快照
    }
    this.known = set;
    return set.size;
  }

  /** 一条原始消息（字符串）。返回写没写。 */
  handleRaw(data: unknown): boolean {
    this.st.msgs++;
    const s = typeof data === "string" ? data.trim() : String(data);
    if (s === "ping" || s === "pong") {
      this.st.pings++;
      return false;
    }
    const u = parseSportsMessage(s);
    if (!u) {
      this.st.unparsed++;
      return false;
    }
    this.st.parsed++;
    return this.handle(u);
  }

  handle(u: SportsUpdate): boolean {
    const eventSlug = u.slug && this.known.has(u.slug) ? u.slug : null;
    if (!eventSlug) {
      this.st.unmatched++;
      const tag = u.slug ?? `game:${u.gameId}`;
      if (!this.unmatchedSeen.has(tag)) {
        this.unmatchedSeen.add(tag);
        if (this.st.unmatchedSample.length >= 5)
          this.st.unmatchedSample.shift();
        this.st.unmatchedSample.push(tag);
      }
      return false;
    }
    this.st.matched++;
    const prev = this.last.get(eventSlug);
    const change = changeOf(prev, u);
    if (!change) return false;
    const now = this.nowMs();
    this.ins.run(
      eventSlug,
      eventSlug,
      u.gameId,
      u.league,
      u.home,
      u.away,
      Math.floor(now / 1000),
      u.srcTs,
      u.score,
      u.homeScore,
      u.awayScore,
      u.period,
      u.elapsed,
      u.status,
      u.live == null ? null : u.live ? 1 : 0,
      u.ended == null ? null : u.ended ? 1 : 0,
      change,
    );
    this.last.set(eventSlug, { score: u.score, key: stateKey(u) });
    this.st.games = this.last.size;
    this.st.written++;
    this.st.lastWriteMs = now;
    return true;
  }
}

export function pruneSportsScores(db: DB, nowSec: number): number {
  return db
    .prepare("DELETE FROM sports_scores WHERE ts < ?")
    .run(nowSec - SPORTS_KEEP_DAYS * 86_400).changes;
}

// ------------------------------------------------------------------ 连接

export interface SportsSessionStatus {
  connected: boolean;
  startedAtMs: number | null;
  reconnects: number;
  errors: number;
  pongs: number;
  lastMsgMs: number | null;
  lastClose: { code: number | null; reason: string } | null;
}

export interface SportsSessionOpts {
  onMessage: (data: unknown) => void;
  factory?: WsFactory;
  nowMs?: () => number;
  deadAfterMs?: number;
  checkEveryMs?: number;
  backoffMs?: readonly number[];
}

const defaultFactory: WsFactory = (url) =>
  new WebSocket(url) as unknown as WsLike;

/**
 * 一条比分连接：不用订阅；服务端发 `ping` 就回 `pong`；30 秒什么都没收到当死连接；断了按退避重连（连满 5 分钟后
 * 退避清零，和涨跌盘记录器一样）。
 */
export class SportsSession {
  private ws: WsLike | null = null;
  private stopped = false;
  private attempt = 0;
  private openedAtMs: number | null = null;
  private lastRxMs: number | null = null;
  private checkTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private lastWarnMs = 0;
  private readonly st: SportsSessionStatus = {
    connected: false,
    startedAtMs: null,
    reconnects: 0,
    errors: 0,
    pongs: 0,
    lastMsgMs: null,
    lastClose: null,
  };
  private readonly o: Required<SportsSessionOpts>;

  constructor(opts: SportsSessionOpts) {
    this.o = {
      onMessage: opts.onMessage,
      factory: opts.factory ?? defaultFactory,
      nowMs: opts.nowMs ?? (() => Date.now()),
      deadAfterMs: opts.deadAfterMs ?? DEAD_AFTER_MS,
      checkEveryMs: opts.checkEveryMs ?? CHECK_EVERY_MS,
      backoffMs:
        opts.backoffMs && opts.backoffMs.length > 0
          ? opts.backoffMs
          : DEFAULT_BACKOFF_MS,
    };
  }

  start(): void {
    if (this.st.startedAtMs != null) return;
    this.st.startedAtMs = this.o.nowMs();
    this.connect();
  }

  stop(): void {
    this.stopped = true;
    this.clearTimers();
    const ws = this.ws;
    this.ws = null;
    this.detach(ws);
    try {
      ws?.close();
    } catch {
      /* 忽略 */
    }
    this.st.connected = false;
  }

  status(): SportsSessionStatus {
    return {
      ...this.st,
      lastClose: this.st.lastClose ? { ...this.st.lastClose } : null,
    };
  }

  private warn(line: string): void {
    const now = this.o.nowMs();
    if (now - this.lastWarnMs < 60_000) return;
    this.lastWarnMs = now;
    console.warn(line);
  }

  private connect(): void {
    if (this.stopped) return;
    this.openedAtMs = null;
    let ws: WsLike;
    try {
      ws = this.o.factory(SPORTS_WS_URL);
    } catch (e) {
      this.st.errors++;
      this.warn(
        `[sports] ws connect failed: ${e instanceof Error ? e.message : String(e)}`,
      );
      this.scheduleReconnect();
      return;
    }
    this.ws = ws;
    ws.onopen = () => {
      if (this.ws !== ws) return;
      const now = this.o.nowMs();
      this.st.connected = true;
      this.openedAtMs = now;
      this.lastRxMs = now;
      console.log(`[sports] ws open reconnects=${this.st.reconnects}`);
      this.startCheck();
    };
    ws.onmessage = (ev) => {
      if (this.ws !== ws) return;
      const now = this.o.nowMs();
      this.lastRxMs = now;
      this.st.lastMsgMs = now;
      const s = typeof ev.data === "string" ? ev.data : String(ev.data);
      if (s.trim() === "ping") {
        try {
          ws.send("pong");
          this.st.pongs++;
        } catch {
          this.st.errors++;
        }
      }
      try {
        this.o.onMessage(s);
      } catch (e) {
        this.st.errors++;
        this.warn(
          `[sports] message handler failed: ${e instanceof Error ? e.message : String(e)}`,
        );
      }
    };
    ws.onerror = () => {
      if (this.ws !== ws) return;
      this.st.errors++;
    };
    ws.onclose = (ev) => {
      if (this.ws !== ws) return;
      const e = (ev ?? {}) as { code?: unknown; reason?: unknown };
      this.teardown(
        {
          code: typeof e.code === "number" ? e.code : null,
          reason: typeof e.reason === "string" ? e.reason : "",
        },
        this.o.nowMs(),
      );
    };
  }

  private teardown(
    close: { code: number | null; reason: string },
    at: number,
  ): void {
    this.detach(this.ws);
    this.ws = null;
    this.st.connected = false;
    this.st.lastClose = close;
    this.clearTimers();
    const lived =
      this.openedAtMs != null ? Math.max(0, at - this.openedAtMs) : null;
    this.openedAtMs = null;
    if (lived != null && lived >= RESET_BACKOFF_AFTER_MS) this.attempt = 0;
    if (this.stopped) return;
    this.st.reconnects++;
    const delay = this.scheduleReconnect();
    this.warn(
      `[sports] ws closed code=${close.code ?? "-"} reason=${close.reason || "-"} lived=${lived == null ? "-" : `${lived}ms`}, reconnect #${this.st.reconnects} in ${delay}ms`,
    );
  }

  private detach(ws: WsLike | null): void {
    if (!ws) return;
    ws.onopen = null;
    ws.onmessage = null;
    ws.onerror = null;
    ws.onclose = null;
  }

  private scheduleReconnect(): number {
    const b = this.o.backoffMs;
    const delay = b[Math.min(this.attempt, b.length - 1)];
    this.attempt++;
    this.reconnectTimer = setTimeout(() => this.connect(), delay);
    return delay;
  }

  private startCheck(): void {
    this.checkTimer = setInterval(() => {
      const ws = this.ws;
      if (!ws) return;
      if (
        this.lastRxMs != null &&
        this.o.nowMs() - this.lastRxMs > this.o.deadAfterMs
      ) {
        const since = this.lastRxMs;
        this.teardown({ code: null, reason: "silent" }, since);
        try {
          ws.close();
        } catch {
          /* 忽略 */
        }
      }
    }, this.o.checkEveryMs);
  }

  private clearTimers(): void {
    if (this.checkTimer) clearInterval(this.checkTimer);
    this.checkTimer = null;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
  }
}

// ------------------------------------------------------------------ 引擎里跑

export interface SportsScoresStatus
  extends SportsSessionStatus, Omit<SportsRecorderStatus, never> {
  /** 认得的事件 slug 数。 */
  known: number;
  at: number;
}

/** 引擎用：开连接、记变化；tick 每分钟一次（写状态、每 10 分钟刷新认得的事件、每小时清过期行）。 */
export function createSportsScoresRunner(
  db: DB,
  deps: { factory?: WsFactory; nowMs?: () => number } = {},
) {
  const nowMs = deps.nowMs ?? (() => Date.now());
  const rec = new SportsRecorder(db, nowMs);
  const session = new SportsSession({
    onMessage: (d) => rec.handleRaw(d),
    factory: deps.factory,
    nowMs,
  });
  let known = 0;
  let lastKnownMs = nowMs();
  let lastPruneMs = 0;
  const status = (): SportsScoresStatus => ({
    ...session.status(),
    ...rec.st,
    unmatchedSample: [...rec.st.unmatchedSample],
    known,
    at: Math.floor(nowMs() / 1000),
  });
  known = rec.refreshKnown();
  return {
    start: () => session.start(),
    stop: () => session.stop(),
    status,
    tick(): void {
      const now = nowMs();
      if (now - lastKnownMs >= 10 * 60_000) {
        known = rec.refreshKnown();
        lastKnownMs = now;
      }
      if (now - lastPruneMs >= 3_600_000) {
        pruneSportsScores(db, Math.floor(now / 1000));
        lastPruneMs = now;
      }
      db.prepare(
        "INSERT INTO config(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      ).run(SPORTS_STATUS_KEY, JSON.stringify(status()));
    },
  };
}

export function readSportsScoresStatus(db: DB): SportsScoresStatus | null {
  try {
    const row = db
      .prepare("SELECT value FROM config WHERE key = ?")
      .get(SPORTS_STATUS_KEY) as { value: string } | undefined;
    return row ? (JSON.parse(row.value) as SportsScoresStatus) : null;
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------ 读

export interface ScoreRow {
  ts: number;
  srcTs: number | null;
  score: string | null;
  homeScore: number | null;
  awayScore: number | null;
  period: string | null;
  elapsed: string | null;
  status: string | null;
  live: boolean | null;
  ended: boolean | null;
  change: ChangeKind;
}

export interface GameTimeline {
  eventSlug: string;
  league: string | null;
  home: string | null;
  away: string | null;
  rows: ScoreRow[];
}

/** 一个事件的比分时间轴（按本站收到的时刻），没有就是 null。 */
export function readGameTimeline(
  db: DB,
  eventSlug: string,
): GameTimeline | null {
  const rows = db
    .prepare(
      `SELECT league, home, away, ts, src_ts, score, home_score, away_score, period, elapsed, status, live, ended, change
         FROM sports_scores WHERE event_slug = ? ORDER BY ts, id`,
    )
    .all(eventSlug.toLowerCase()) as {
    league: string | null;
    home: string | null;
    away: string | null;
    ts: number;
    src_ts: number | null;
    score: string | null;
    home_score: number | null;
    away_score: number | null;
    period: string | null;
    elapsed: string | null;
    status: string | null;
    live: number | null;
    ended: number | null;
    change: ChangeKind;
  }[];
  if (rows.length === 0) return null;
  const lastWith = (k: "league" | "home" | "away") =>
    [...rows].reverse().find((r) => r[k] != null)?.[k] ?? null;
  return {
    eventSlug: eventSlug.toLowerCase(),
    league: lastWith("league"),
    home: lastWith("home"),
    away: lastWith("away"),
    rows: rows.map((r) => ({
      ts: r.ts,
      srcTs: r.src_ts,
      score: r.score,
      homeScore: r.home_score,
      awayScore: r.away_score,
      period: r.period,
      elapsed: r.elapsed,
      status: r.status,
      live: r.live == null ? null : r.live === 1,
      ended: r.ended == null ? null : r.ended === 1,
      change: r.change,
    })),
  };
}

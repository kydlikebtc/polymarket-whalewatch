import type { DB } from "./db";
import { WIPEOUT_MIN_VOLUME_USD } from "./settleWipeout";
import {
  DEFAULT_BACKOFF_MS,
  MARKET_WS_URL,
  RESET_BACKOFF_AFTER_MS,
  type WsFactory,
  type WsLike,
} from "./updown/recorder";
import { parseSlug } from "./updown/slugs";

// 新盘雷达（Y13，T36）：市场 WebSocket 的扩展事件。
//
// 上游（docs.polymarket.com/api-reference/wss/market，2026-12-18 读）：订阅消息带 custom_feature_enabled: true 时，
// 市场频道多推三种事件：best_bid_ask（买一卖一变了）、new_market（新市场上线）、market_resolved（市场结算）。
//   - new_market：id（市场 id）、question、market（condition id）、slug、assets_ids、outcomes、event_message
//     {id, ticker, slug, title, description}、timestamp（毫秒字符串）、tags，以及可选的 condition_id、clob_token_ids 等。
//   - market_resolved：id、market（condition id）、assets_ids、winning_asset_id、winning_outcome、timestamp、tags。
//   文档没说 new_market 是不是不管订了哪些资产都推（新市场的资产事先不可能订）；探针 ws-market-features 在运行器上
//   连一次确认。开发环境连不上 ws-subscriptions-clob，这一条是「按文档，未实测」。
//
// 做法：单独一条连接（不和涨跌盘录制器共用，那边一个市场一条、按窗口开关），订一两个行情快照里排名靠后的市场
// 的资产当「种子」（订阅不能为空），打开扩展事件，不要首份盘口（initial_dump: false）。
//   - new_market：记一行 new_markets，first_seen = 本站收到的时刻。短周期涨跌盘（5 分钟、15 分钟、整点、4 小时）一天
//     上千个，只计数不存。存下的新盘再订它的资产一小时，用 best_bid_ask 的中间价（价差 ≤ 10¢）或成交价记每分钟
//     一个点，就是页面上「第一小时的价格路径」。同时跟的新盘最多 100 个，满了就不记路径。
//   - market_resolved：new_markets 里有就记结算结果；结算进度表（settlement_watch，持仓榜前列的市场）里还在查的，
//     下一次查的时刻改成现在，并叫醒结算进度循环；行情快照里累计成交够结算清零门槛（$100,000）的，叫醒结算清零
//     循环（3 分钟后，留给 gamma 把它列进已结算列表）。口径都不变，只是早一点。
// 连接和录制器同一套：每 10 秒发 PING，15 秒没收到任何帧判死，断线按 0/0.5/1/2/4/8 秒退避重连并重新订阅（上游说连接
// 24 小时会被关一次）。这条连接的任何失败都只在自己的状态里计数，不碰成交采集。
//
// 只是展示和研究读数：不写 alerts，不进战绩、评分、信号总线。

export const NEW_MARKETS_KEEP_DAYS = 90;
/** 页面和提醒看「上线后多久」。 */
export const NEW_MARKET_WINDOW_SEC = 24 * 3600;
/** 第一小时的价格路径：0–60 分钟，每分钟一个点。 */
export const PATH_MINUTES = 60;
/** 同时跟价格路径的新盘最多几个。 */
export const PATH_MAX_TRACKED = 100;
/** 买一卖一差得超过这么多，中间价不算数。 */
export const PATH_MAX_SPREAD = 0.1;
export const PRICE_SCALE = 10_000;
/** 种子资产取几个市场。 */
export const SEED_MARKETS = 1;
/** 结算清零循环叫醒时等多久（gamma 把结算了的市场列出来要一点时间）。 */
export const WIPEOUT_WAKE_DELAY_MS = 3 * 60_000;
/** 结算进度循环叫醒时等多久（一条消息里可能连着好几个结算，攒一下）。 */
export const SETTLE_WAKE_DELAY_MS = 30_000;
export const STATUS_KEY = "new_markets_ws";
/** 这些事件才解析，其余（price_change、book、tick_size_change）只计数。 */
export const FEATURE_EVENT_RE =
  /"event_type"\s*:\s*"(?:new_market|market_resolved|best_bid_ask|last_trade_price)"/;

const CID_RE = /^0x[0-9a-f]{64}$/;

// ------------------------------------------------------------------ 解析

export interface NewMarketMsg {
  conditionId: string;
  marketId: string | null;
  question: string | null;
  slug: string | null;
  eventSlug: string | null;
  eventTitle: string | null;
  outcomes: string[];
  assets: string[];
  tags: string[];
  tsMs: number | null;
}

export interface ResolvedMsg {
  conditionId: string;
  winningAssetId: string | null;
  winningOutcome: string | null;
  tsMs: number | null;
}

export interface QuoteMsg {
  assetId: string;
  /** 0–1。 */
  price: number;
  tsMs: number | null;
}

const asObj = (v: unknown): Record<string, unknown> | null =>
  v != null && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;

const str = (v: unknown): string | null =>
  typeof v === "string" && v.trim() !== ""
    ? v.trim()
    : typeof v === "number" && Number.isFinite(v)
      ? String(v)
      : null;

const num = (v: unknown): number | null => {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : null;
};

/** 数组或 JSON 字符串数组 → 字符串数组（gamma 习惯把数组写成字符串，WebSocket 文档写的是数组，两种都认）。 */
function strList(v: unknown): string[] {
  let arr: unknown = v;
  if (typeof v === "string") {
    try {
      arr = JSON.parse(v);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(arr)) return [];
  const out: string[] = [];
  for (const x of arr) {
    const o = asObj(x);
    const s = o ? str(o.label ?? o.slug ?? o.name) : str(x);
    if (s) out.push(s);
  }
  return out;
}

const cidOf = (o: Record<string, unknown>): string | null => {
  for (const k of ["market", "condition_id"]) {
    const s = str(o[k])?.toLowerCase();
    if (s && CID_RE.test(s)) return s;
  }
  return null;
};

const tsOf = (v: unknown): number | null => {
  const n = num(v);
  if (n == null || n <= 0) return null;
  // 文档是毫秒；万一给的是秒也认。
  return n < 1e12 ? n * 1000 : n;
};

export function parseNewMarket(
  o: Record<string, unknown>,
): NewMarketMsg | null {
  if (o.event_type !== "new_market") return null;
  const conditionId = cidOf(o);
  if (!conditionId) return null;
  const ev = asObj(o.event_message);
  const assets = strList(o.assets_ids);
  return {
    conditionId,
    marketId: str(o.id),
    question: str(o.question),
    slug: str(o.slug),
    eventSlug: str(ev?.slug),
    eventTitle: str(ev?.title),
    outcomes: strList(o.outcomes),
    assets: assets.length ? assets : strList(o.clob_token_ids),
    tags: strList(o.tags).slice(0, 12),
    tsMs: tsOf(o.timestamp),
  };
}

export function parseResolved(o: Record<string, unknown>): ResolvedMsg | null {
  if (o.event_type !== "market_resolved") return null;
  const conditionId = cidOf(o);
  if (!conditionId) return null;
  return {
    conditionId,
    winningAssetId: str(o.winning_asset_id),
    winningOutcome: str(o.winning_outcome),
    tsMs: tsOf(o.timestamp),
  };
}

/** best_bid_ask → 中间价（两边都有、差得不超过 10¢）；last_trade_price → 成交价。其余 null。 */
export function parseQuote(o: Record<string, unknown>): QuoteMsg | null {
  const assetId = str(o.asset_id);
  if (!assetId) return null;
  const tsMs = tsOf(o.timestamp);
  if (o.event_type === "best_bid_ask") {
    const bid = num(o.best_bid);
    const ask = num(o.best_ask);
    if (bid == null || ask == null || bid <= 0 || ask >= 1 || ask < bid)
      return null;
    if (ask - bid > PATH_MAX_SPREAD + 1e-9) return null;
    return { assetId, price: (bid + ask) / 2, tsMs };
  }
  if (o.event_type === "last_trade_price") {
    const p = num(o.price);
    if (p == null || p <= 0 || p >= 1) return null;
    return { assetId, price: p, tsMs };
  }
  return null;
}

/** 短周期涨跌盘：btc-updown-5m-…、…-updown-4h-…、bitcoin-up-or-down-december-18-3pm-et 这类。 */
export function isShortWindowSlug(slug: string | null): boolean {
  if (!slug) return false;
  if (parseSlug(slug)) return true;
  if (/-updown-\d+[mh]-\d{9,11}$/.test(slug)) return true;
  return /-up-or-down-.*-\d{1,2}(?:am|pm)-et$/.test(slug);
}

export function isShortWindowMarket(m: NewMarketMsg): boolean {
  return isShortWindowSlug(m.slug) || isShortWindowSlug(m.eventSlug);
}

// ------------------------------------------------------------------ 存

export type NewMarketWrite = "new" | "dup" | "short";

export function recordNewMarket(
  db: DB,
  m: NewMarketMsg,
  nowSec: number,
): NewMarketWrite {
  if (isShortWindowMarket(m)) return "short";
  const r = db
    .prepare(
      `INSERT OR IGNORE INTO new_markets(condition_id, market_id, question, slug, event_slug, event_title, outcomes, assets, tags, first_seen, ws_ts)
       VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      m.conditionId,
      m.marketId,
      m.question,
      m.slug,
      m.eventSlug,
      m.eventTitle,
      JSON.stringify(m.outcomes),
      JSON.stringify(m.assets),
      JSON.stringify(m.tags),
      nowSec,
      m.tsMs == null ? null : Math.floor(m.tsMs / 1000),
    );
  return r.changes > 0 ? "new" : "dup";
}

export interface ResolvedWrite {
  /** new_markets 里有这个市场（第一次记下结算结果）。 */
  newMarket: boolean;
  /** 结算进度表里还在查的，下一次查改成了现在。 */
  settlement: boolean;
  /** 累计成交够结算清零门槛，值得叫醒结算清零循环。 */
  wipeout: boolean;
}

export function recordResolved(
  db: DB,
  r: ResolvedMsg,
  nowSec: number,
): ResolvedWrite {
  const nm = db
    .prepare(
      "UPDATE new_markets SET resolved_at = ?, winning_outcome = ? WHERE condition_id = ? AND resolved_at IS NULL",
    )
    .run(nowSec, r.winningOutcome, r.conditionId);
  const sw = db
    .prepare(
      "UPDATE settlement_watch SET next_check_at = ? WHERE condition_id = ? AND next_check_at IS NOT NULL AND next_check_at > ?",
    )
    .run(nowSec, r.conditionId, nowSec);
  const ml = db
    .prepare(
      "SELECT vol_total, short_window, slug, event_slug FROM market_latest WHERE condition_id = ?",
    )
    .get(r.conditionId) as
    | {
        vol_total: number | null;
        short_window: number | null;
        slug: string | null;
        event_slug: string | null;
      }
    | undefined;
  const wipeout =
    ml != null &&
    !ml.short_window &&
    !isShortWindowSlug(ml.slug) &&
    !isShortWindowSlug(ml.event_slug) &&
    ml.vol_total != null &&
    ml.vol_total >= WIPEOUT_MIN_VOLUME_USD;
  return {
    newMarket: nm.changes > 0,
    settlement: sw.changes > 0,
    wipeout,
  };
}

/** 价格路径：[分钟, 万分之一价格] 的数组。 */
export type PathPoints = [number, number][];

export function parsePath(raw: string | null): PathPoints {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw);
    if (!Array.isArray(v)) return [];
    const out: PathPoints = [];
    for (const p of v) {
      if (
        Array.isArray(p) &&
        Number.isInteger(p[0]) &&
        p[0] >= 0 &&
        p[0] <= PATH_MINUTES &&
        Number.isFinite(p[1])
      )
        out.push([p[0], p[1]]);
    }
    return out;
  } catch {
    return [];
  }
}

export function savePath(
  db: DB,
  cid: string,
  points: PathPoints,
  done: boolean,
): void {
  db.prepare(
    "UPDATE new_markets SET path = ?, path_done = ? WHERE condition_id = ?",
  ).run(points.length ? JSON.stringify(points) : null, done ? 1 : 0, cid);
}

export interface TrackRow {
  conditionId: string;
  asset: string;
  firstSeen: number;
  points: PathPoints;
}

/** 重启时接着跟的：一小时内上线、路径还没收完、有资产的。更早的直接收尾。 */
export function loadTracking(db: DB, nowSec: number): TrackRow[] {
  db.prepare(
    "UPDATE new_markets SET path_done = 1 WHERE path_done = 0 AND first_seen <= ?",
  ).run(nowSec - (PATH_MINUTES + 1) * 60);
  const rows = db
    .prepare(
      "SELECT condition_id, assets, first_seen, path FROM new_markets WHERE path_done = 0 ORDER BY first_seen",
    )
    .all() as {
    condition_id: string;
    assets: string;
    first_seen: number;
    path: string | null;
  }[];
  const out: TrackRow[] = [];
  for (const r of rows) {
    const asset = strList(r.assets)[0];
    if (!asset) {
      savePath(db, r.condition_id, parsePath(r.path), true);
      continue;
    }
    out.push({
      conditionId: r.condition_id,
      asset,
      firstSeen: r.first_seen,
      points: parsePath(r.path),
    });
  }
  return out;
}

export function pruneNewMarkets(db: DB, nowSec: number): number {
  return db
    .prepare("DELETE FROM new_markets WHERE first_seen < ?")
    .run(nowSec - NEW_MARKETS_KEEP_DAYS * 86_400).changes;
}

/** 订阅用的种子资产：行情快照里排名最靠后、有两个 token 的长周期市场（消息最少）。 */
export function seedAssets(db: DB, markets = SEED_MARKETS): string[] {
  try {
    const rows = db
      .prepare(
        `SELECT token0, token1 FROM market_latest
          WHERE token0 IS NOT NULL AND token1 IS NOT NULL AND COALESCE(short_window, 0) = 0
          ORDER BY rank DESC LIMIT ?`,
      )
      .all(markets) as { token0: string; token1: string }[];
    return rows.flatMap((r) => [r.token0, r.token1]);
  } catch {
    return [];
  }
}

// ------------------------------------------------------------------ 第一小时的价格路径

interface Track {
  conditionId: string;
  asset: string;
  firstSeen: number;
  pts: Map<number, number>;
  dirty: boolean;
}

/** 纯内存：哪些资产在跟、每分钟最后一个价。写库由调用方按 flush() 的结果做。 */
export class PathTracker {
  private readonly byAsset = new Map<string, Track>();
  skippedFull = 0;

  constructor(private readonly max = PATH_MAX_TRACKED) {}

  get size(): number {
    return this.byAsset.size;
  }

  assets(): string[] {
    return [...this.byAsset.keys()];
  }

  /** 开始跟；满了返回 false（这个新盘不记路径）。 */
  track(row: TrackRow): boolean {
    if (this.byAsset.has(row.asset)) return true;
    if (this.byAsset.size >= this.max) {
      this.skippedFull++;
      return false;
    }
    this.byAsset.set(row.asset, {
      conditionId: row.conditionId,
      asset: row.asset,
      firstSeen: row.firstSeen,
      pts: new Map(row.points),
      dirty: false,
    });
    return true;
  }

  /** 一个报价落到它那一分钟（同一分钟取最后一个）。不在跟的、超出一小时的不记。 */
  quote(q: QuoteMsg, nowSec: number): boolean {
    const t = this.byAsset.get(q.assetId);
    if (!t) return false;
    const at = q.tsMs != null ? Math.floor(q.tsMs / 1000) : nowSec;
    const minute = Math.floor((at - t.firstSeen) / 60);
    if (minute < 0 || minute > PATH_MINUTES) return false;
    t.pts.set(minute, Math.round(q.price * PRICE_SCALE));
    t.dirty = true;
    return true;
  }

  /** 该写库的：有新点的（done=false）和满一小时收尾的（done=true，从跟踪里拿掉）。 */
  flush(
    nowSec: number,
  ): {
    conditionId: string;
    asset: string;
    points: PathPoints;
    done: boolean;
  }[] {
    const out: {
      conditionId: string;
      asset: string;
      points: PathPoints;
      done: boolean;
    }[] = [];
    for (const [asset, t] of this.byAsset) {
      const done = nowSec >= t.firstSeen + (PATH_MINUTES + 1) * 60;
      if (!done && !t.dirty) continue;
      t.dirty = false;
      out.push({
        conditionId: t.conditionId,
        asset,
        points: [...t.pts.entries()].sort((a, b) => a[0] - b[0]),
        done,
      });
      if (done) this.byAsset.delete(asset);
    }
    return out;
  }
}

// ------------------------------------------------------------------ 连接

export interface NewMarketsSessionOpts {
  /** 每次连上时取种子资产；空的就过 emptySeedRetryMs 再试（订阅不能为空）。 */
  seedAssets: () => string[];
  /** 每次连上时额外要订的（正在跟价格路径的新盘）。 */
  extraAssets?: () => string[];
  onNewMarket: (m: NewMarketMsg) => void;
  onResolved: (r: ResolvedMsg) => void;
  onQuote?: (q: QuoteMsg) => void;
  factory?: WsFactory;
  nowMs?: () => number;
  pingIntervalMs?: number;
  deadAfterMs?: number;
  backoffMs?: readonly number[];
  emptySeedRetryMs?: number;
}

export interface NewMarketsStatus {
  connected: boolean;
  startedAtMs: number | null;
  msgs: number;
  parsed: number;
  skipped: number;
  newMarkets: number;
  resolved: number;
  quotes: number;
  reconnects: number;
  errors: number;
  subscribed: number;
  lastMsgMs: number | null;
  lastNewMarketMs: number | null;
  lastResolvedMs: number | null;
  lastClose: { code: number | null; reason: string } | null;
}

const defaultFactory: WsFactory = (url) =>
  new WebSocket(url) as unknown as WsLike;

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

export class NewMarketsSession {
  private ws: WsLike | null = null;
  private stopped = false;
  private connected = false;
  private attempt = 0;
  private openedAtMs: number | null = null;
  private lastRxMs: number | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly subscribed = new Set<string>();
  private readonly st: NewMarketsStatus = {
    connected: false,
    startedAtMs: null,
    msgs: 0,
    parsed: 0,
    skipped: 0,
    newMarkets: 0,
    resolved: 0,
    quotes: 0,
    reconnects: 0,
    errors: 0,
    subscribed: 0,
    lastMsgMs: null,
    lastNewMarketMs: null,
    lastResolvedMs: null,
    lastClose: null,
  };
  private lastWarnMs = new Map<string, number>();
  private readonly o: Required<Omit<NewMarketsSessionOpts, "onQuote">> &
    Pick<NewMarketsSessionOpts, "onQuote">;

  constructor(opts: NewMarketsSessionOpts) {
    this.o = {
      seedAssets: opts.seedAssets,
      extraAssets: opts.extraAssets ?? (() => []),
      onNewMarket: opts.onNewMarket,
      onResolved: opts.onResolved,
      onQuote: opts.onQuote,
      factory: opts.factory ?? defaultFactory,
      nowMs: opts.nowMs ?? (() => Date.now()),
      pingIntervalMs: opts.pingIntervalMs ?? 10_000,
      deadAfterMs: opts.deadAfterMs ?? 15_000,
      backoffMs:
        opts.backoffMs && opts.backoffMs.length > 0
          ? opts.backoffMs
          : DEFAULT_BACKOFF_MS,
      emptySeedRetryMs: opts.emptySeedRetryMs ?? 60_000,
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
    this.connected = false;
  }

  status(): NewMarketsStatus {
    return {
      ...this.st,
      connected: this.connected,
      subscribed: this.subscribed.size,
      lastClose: this.st.lastClose ? { ...this.st.lastClose } : null,
    };
  }

  /** 加订几个资产（连着就立刻发；没连着的等下次连上随 extraAssets 一起订）。 */
  subscribe(assets: string[]): void {
    const add = assets.filter((a) => a && !this.subscribed.has(a));
    if (add.length === 0) return;
    for (const a of add) this.subscribed.add(a);
    this.sendOp(add, "subscribe");
  }

  unsubscribe(assets: string[]): void {
    const rm = assets.filter((a) => this.subscribed.delete(a));
    if (rm.length === 0) return;
    this.sendOp(rm, "unsubscribe");
  }

  private sendOp(
    assets: string[],
    operation: "subscribe" | "unsubscribe",
  ): void {
    if (!this.ws || !this.connected) return;
    try {
      this.ws.send(
        JSON.stringify({
          assets_ids: assets,
          operation,
          custom_feature_enabled: true,
        }),
      );
    } catch {
      this.st.errors++;
    }
  }

  private warn(key: string, line: string): void {
    const now = this.o.nowMs();
    const last = this.lastWarnMs.get(key);
    if (last != null && now - last < 60_000) return;
    this.lastWarnMs.set(key, now);
    console.warn(line);
  }

  private connect(): void {
    if (this.stopped) return;
    this.openedAtMs = null;
    const seed = this.o.seedAssets();
    if (seed.length === 0) {
      this.reconnectTimer = setTimeout(
        () => this.connect(),
        this.o.emptySeedRetryMs,
      );
      return;
    }
    let ws: WsLike;
    try {
      ws = this.o.factory(MARKET_WS_URL);
    } catch (e) {
      this.st.errors++;
      this.warn("connect", `[new-markets] ws connect failed: ${errMsg(e)}`);
      this.scheduleReconnect();
      return;
    }
    this.ws = ws;
    ws.onopen = () => {
      if (this.ws !== ws) return;
      const now = this.o.nowMs();
      this.connected = true;
      this.openedAtMs = now;
      this.lastRxMs = now;
      this.subscribed.clear();
      const assets = [...new Set([...seed, ...this.o.extraAssets()])];
      for (const a of assets) this.subscribed.add(a);
      try {
        ws.send(
          JSON.stringify({
            assets_ids: assets,
            type: "market",
            custom_feature_enabled: true,
            initial_dump: false,
          }),
        );
      } catch {
        this.st.errors++;
      }
      console.log(
        `[new-markets] ws open assets=${assets.length} reconnects=${this.st.reconnects}`,
      );
      this.startPing();
    };
    ws.onmessage = (ev) => {
      if (this.ws !== ws) return;
      this.handle(ev.data);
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
    this.connected = false;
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
      "closed",
      `[new-markets] ws closed code=${close.code ?? "-"} reason=${close.reason || "-"} lived=${lived == null ? "-" : `${lived}ms`}, reconnect #${this.st.reconnects} in ${delay}ms`,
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

  private startPing(): void {
    this.pingTimer = setInterval(() => {
      const now = this.o.nowMs();
      const ws = this.ws;
      if (!ws) return;
      if (this.lastRxMs != null && now - this.lastRxMs > this.o.deadAfterMs) {
        const since = this.lastRxMs;
        this.teardown({ code: null, reason: "silent" }, since);
        try {
          ws.close();
        } catch {
          /* 忽略 */
        }
        return;
      }
      try {
        ws.send("PING");
      } catch {
        this.st.errors++;
      }
    }, this.o.pingIntervalMs);
  }

  private clearTimers(): void {
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = null;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
  }

  private handle(data: unknown): void {
    const now = this.o.nowMs();
    this.st.msgs++;
    this.st.lastMsgMs = now;
    this.lastRxMs = now;
    const s = typeof data === "string" ? data : String(data);
    if (s === "PONG") return;
    if (!FEATURE_EVENT_RE.test(s)) {
      this.st.skipped++;
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(s);
    } catch {
      this.st.errors++;
      return;
    }
    this.st.parsed++;
    for (const m of Array.isArray(parsed) ? parsed : [parsed]) {
      const o = asObj(m);
      if (!o) continue;
      try {
        this.apply(o, now);
      } catch (e) {
        // 落库失败不能杀死宿主进程：计数、节流告警、丢掉这一条。
        this.st.errors++;
        this.warn(
          "apply",
          `[new-markets] message handling failed: ${errMsg(e)}`,
        );
      }
    }
  }

  private apply(o: Record<string, unknown>, now: number): void {
    switch (o.event_type) {
      case "new_market": {
        const m = parseNewMarket(o);
        if (!m) return;
        this.st.newMarkets++;
        this.st.lastNewMarketMs = now;
        this.o.onNewMarket(m);
        return;
      }
      case "market_resolved": {
        const r = parseResolved(o);
        if (!r) return;
        this.st.resolved++;
        this.st.lastResolvedMs = now;
        this.o.onResolved(r);
        return;
      }
      case "best_bid_ask":
      case "last_trade_price": {
        if (!this.o.onQuote) return;
        const q = parseQuote(o);
        if (!q) return;
        this.st.quotes++;
        this.o.onQuote(q);
        return;
      }
    }
  }
}

// ------------------------------------------------------------------ 引擎里的一套

export interface NewMarketsRunStatus extends NewMarketsStatus {
  at: number;
  stored: number;
  shortSkipped: number;
  tracked: number;
  pathSkipped: number;
  settleNudges: number;
  wipeoutWakes: number;
}

export interface NewMarketsRunner {
  start(): void;
  stop(): void;
  /** 每分钟：写价格路径、收尾满一小时的、写状态；每小时清一次 90 天前的。 */
  tick(nowSec: number): void;
  status(): NewMarketsRunStatus;
}

export function createNewMarketsRunner(
  db: DB,
  deps: {
    factory?: WsFactory;
    nowMs?: () => number;
    /** 结算进度表里有这个市场、下一次查改成了现在：叫醒结算进度循环。 */
    wakeSettlement?: (delayMs: number) => void;
    /** 累计成交够门槛的市场结算了：叫醒结算清零循环。 */
    wakeWipeout?: (delayMs: number) => void;
    backoffMs?: readonly number[];
    pingIntervalMs?: number;
    deadAfterMs?: number;
  } = {},
): NewMarketsRunner {
  const nowMs = deps.nowMs ?? (() => Date.now());
  const nowSec = () => Math.floor(nowMs() / 1000);
  const paths = new PathTracker();
  const counts = {
    stored: 0,
    shortSkipped: 0,
    settleNudges: 0,
    wipeoutWakes: 0,
  };
  let lastPruneHour = -1;
  const session = new NewMarketsSession({
    seedAssets: () => seedAssets(db),
    extraAssets: () => paths.assets(),
    factory: deps.factory,
    nowMs,
    backoffMs: deps.backoffMs,
    pingIntervalMs: deps.pingIntervalMs,
    deadAfterMs: deps.deadAfterMs,
    onNewMarket: (m) => {
      const now = nowSec();
      const w = recordNewMarket(db, m, now);
      if (w === "short") {
        counts.shortSkipped++;
        return;
      }
      if (w !== "new") return;
      counts.stored++;
      const asset = m.assets[0];
      if (!asset) {
        savePath(db, m.conditionId, [], true);
        return;
      }
      if (
        paths.track({
          conditionId: m.conditionId,
          asset,
          firstSeen: now,
          points: [],
        })
      )
        session.subscribe([asset]);
      else savePath(db, m.conditionId, [], true);
    },
    onResolved: (r) => {
      const w = recordResolved(db, r, nowSec());
      if (w.settlement) {
        counts.settleNudges++;
        deps.wakeSettlement?.(SETTLE_WAKE_DELAY_MS);
      }
      if (w.wipeout) {
        counts.wipeoutWakes++;
        deps.wakeWipeout?.(WIPEOUT_WAKE_DELAY_MS);
      }
    },
    onQuote: (q) => {
      paths.quote(q, nowSec());
    },
  });

  const status = (): NewMarketsRunStatus => ({
    ...session.status(),
    at: nowSec(),
    ...counts,
    tracked: paths.size,
    pathSkipped: paths.skippedFull,
  });

  return {
    start() {
      for (const row of loadTracking(db, nowSec())) paths.track(row);
      session.start();
    },
    stop() {
      session.stop();
    },
    tick(now) {
      const done: string[] = [];
      for (const f of paths.flush(now)) {
        savePath(db, f.conditionId, f.points, f.done);
        if (f.done) done.push(f.asset);
      }
      if (done.length) session.unsubscribe(done);
      const hour = Math.floor(now / 3600);
      if (hour !== lastPruneHour) {
        lastPruneHour = hour;
        pruneNewMarkets(db, now);
      }
      db.prepare(
        "INSERT INTO config(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      ).run(STATUS_KEY, JSON.stringify(status()));
    },
    status,
  };
}

/** /manage 和 /new 读的连接状态（引擎每分钟写一次）。没有 = 引擎没开这条连接。 */
export function readNewMarketsStatus(db: DB): NewMarketsRunStatus | null {
  try {
    const row = db
      .prepare("SELECT value FROM config WHERE key = ?")
      .get(STATUS_KEY) as { value: string } | undefined;
    if (!row) return null;
    const v = JSON.parse(row.value) as NewMarketsRunStatus;
    return v && typeof v.at === "number" ? v : null;
  } catch {
    return null;
  }
}

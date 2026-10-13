import {
  EMPTY_BOOK,
  applyLastTrade,
  applyPriceChange,
  fromSnapshot,
  type AssetBook,
  type PriceChange,
} from "./bookState";

// Polymarket 市场 WebSocket(2026-10-13 实测):订阅 {assets_ids, type:"market"},
// 事件 book(全量)/ price_change(逐档 + best_bid/best_ask)/ last_trade_price /
// tick_size_change。单个 BTC 5m 市场 25 秒 1.5 万条,所以 price_change 先做字符串
// 预筛:买一 > 0.30 的变化与止损无关(第二阶段最高止损价 0.20),只计数不解析。

export interface WsLike {
  send(data: string): void;
  close(): void;
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  onclose: ((ev: unknown) => void) | null;
}

export type WsFactory = (url: string) => WsLike;

export const MARKET_WS_URL = "wss://ws-subscriptions-clob.polymarket.com/ws/market";

/** 允许多解析(0.31~0.39 不会命中,但 "0.3" 前缀的 0.3 / 0.30 / 0.300 命中),不允许少解析;"0"(买盘为空)必须命中。 */
export const PRICE_CHANGE_PARSE_RE = /"best_bid":"0(?:\.(?:[012]\d*|30*))?"/;

export interface SessionOpts {
  assets: string[];
  onBook: (assetId: string, book: AssetBook, tsMs: number) => void;
  factory?: WsFactory;
  nowMs?: () => number;
  pingIntervalMs?: number;
  deadAfterMs?: number;
  backoffMs?: number[];
}

export interface SessionStatus {
  connected: boolean;
  msgs: number;
  parsed: number;
  skipped: number;
  reconnects: number;
  errors: number;
  lastMsgMs: number | null;
  startedAtMs: number | null;
  /** 最近一次 close 事件的 code / reason(Task 0 见过服务端以 1013 "slow consumer" 主动断开)。 */
  lastClose: { code: number | null; reason: string } | null;
}

const defaultFactory: WsFactory = (url) => new WebSocket(url) as unknown as WsLike;

export class RecorderSession {
  readonly books = new Map<string, AssetBook>();
  private ws: WsLike | null = null;
  private stopped = false;
  private connected = false;
  private attempt = 0;
  private msgs = 0;
  private parsed = 0;
  private skipped = 0;
  private reconnects = 0;
  private errors = 0;
  private lastMsgMs: number | null = null;
  private startedAtMs: number | null = null;
  private lastClose: SessionStatus["lastClose"] = null;
  private downSince: number | null = null;
  private readonly downtime: { from: number; to: number }[] = [];
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly o: Required<SessionOpts>;

  constructor(opts: SessionOpts) {
    this.o = {
      factory: defaultFactory,
      nowMs: () => Date.now(),
      pingIntervalMs: 10_000,
      deadAfterMs: 10_000,
      backoffMs: [500, 1000, 2000, 4000, 8000],
      ...opts,
    };
  }

  start(): void {
    this.startedAtMs = this.o.nowMs();
    this.downSince = this.startedAtMs;
    this.connect();
  }

  stop(): void {
    this.stopped = true;
    this.clearTimers();
    this.ws?.close();
    this.markDown();
  }

  status(): SessionStatus {
    return {
      connected: this.connected,
      msgs: this.msgs,
      parsed: this.parsed,
      skipped: this.skipped,
      reconnects: this.reconnects,
      errors: this.errors,
      lastMsgMs: this.lastMsgMs,
      startedAtMs: this.startedAtMs,
      lastClose: this.lastClose ? { ...this.lastClose } : null,
    };
  }

  /** [fromMs, toMs) 内没有连接的毫秒数(含 start 之前)—— 轮 void 判定的依据。 */
  downtimeMsWithin(fromMs: number, toMs: number): number {
    const now = this.o.nowMs();
    const spans = [...this.downtime];
    if (this.startedAtMs == null) spans.push({ from: fromMs, to: toMs });
    else if (this.startedAtMs > fromMs) spans.push({ from: fromMs, to: this.startedAtMs });
    if (this.downSince != null) spans.push({ from: this.downSince, to: now });
    let sum = 0;
    for (const s of spans) sum += Math.max(0, Math.min(s.to, toMs) - Math.max(s.from, fromMs));
    return sum;
  }

  private connect(): void {
    if (this.stopped) return;
    let ws: WsLike;
    try {
      ws = this.o.factory(MARKET_WS_URL);
    } catch (e) {
      this.errors++;
      console.warn(`[updown] ws connect failed: ${e instanceof Error ? e.message : String(e)}`);
      this.scheduleReconnect();
      return;
    }
    this.ws = ws;
    ws.onopen = () => {
      this.connected = true;
      this.attempt = 0;
      this.markUp();
      ws.send(JSON.stringify({ assets_ids: this.o.assets, type: "market" }));
      this.startPing();
    };
    ws.onmessage = (ev) => this.handle(ev.data);
    ws.onerror = (ev) => {
      this.errors++;
      const message = (ev as { message?: unknown } | null | undefined)?.message;
      console.warn(`[updown] ws error${typeof message === "string" && message ? `: ${message}` : ""}`);
    };
    ws.onclose = (ev) => {
      const { code, reason } = (ev ?? {}) as { code?: number; reason?: string };
      this.lastClose = { code: code ?? null, reason: reason ?? "" };
      this.connected = false;
      this.markDown();
      this.clearTimers();
      if (!this.stopped) {
        this.reconnects++;
        console.warn(
          `[updown] ws closed, reconnect #${this.reconnects} code=${this.lastClose.code} reason=${this.lastClose.reason}`,
        );
        this.scheduleReconnect();
      }
    };
  }

  private scheduleReconnect(): void {
    const delay = this.o.backoffMs[Math.min(this.attempt, this.o.backoffMs.length - 1)];
    this.attempt++;
    this.reconnectTimer = setTimeout(() => this.connect(), delay);
  }

  private startPing(): void {
    this.pingTimer = setInterval(() => {
      const now = this.o.nowMs();
      if (this.lastMsgMs != null && now - this.lastMsgMs > this.o.deadAfterMs) {
        console.warn(`[updown] ws silent ${now - this.lastMsgMs}ms, forcing reconnect`);
        this.ws?.close();
        return;
      }
      try {
        this.ws?.send("PING");
      } catch {
        this.errors++;
      }
    }, this.o.pingIntervalMs);
  }

  private clearTimers(): void {
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = null;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
  }

  private markDown(): void {
    if (this.downSince == null) this.downSince = this.o.nowMs();
  }

  private markUp(): void {
    if (this.downSince != null) {
      this.downtime.push({ from: this.downSince, to: this.o.nowMs() });
      this.downSince = null;
    }
  }

  private handle(data: unknown): void {
    this.msgs++;
    const now = this.o.nowMs();
    this.lastMsgMs = now;
    const s = typeof data === "string" ? data : String(data);
    if (s === "PONG") return;
    if (s.includes('"event_type":"price_change"') && !PRICE_CHANGE_PARSE_RE.test(s)) {
      this.skipped++;
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(s);
    } catch {
      this.errors++;
      return;
    }
    this.parsed++;
    for (const m of Array.isArray(parsed) ? parsed : [parsed]) {
      if (m && typeof m === "object") this.apply(m as Record<string, unknown>, now);
    }
  }

  private apply(m: Record<string, unknown>, now: number): void {
    const ts = Number(m.timestamp);
    const tsMs = Number.isFinite(ts) && ts > 0 ? ts : now;
    switch (m.event_type) {
      case "book": {
        const id = String(m.asset_id ?? "");
        if (!id) return;
        const book = fromSnapshot(
          m as { bids?: unknown; asks?: unknown; timestamp?: unknown },
          this.books.get(id) ?? EMPTY_BOOK,
        );
        this.books.set(id, book);
        this.o.onBook(id, book, tsMs);
        return;
      }
      case "price_change": {
        const changes = Array.isArray(m.price_changes) ? m.price_changes : [];
        for (const ch of changes as Record<string, unknown>[]) {
          const id = String(ch.asset_id ?? "");
          if (!id) continue;
          const book = applyPriceChange(this.books.get(id) ?? EMPTY_BOOK, ch as unknown as PriceChange, tsMs);
          this.books.set(id, book);
          this.o.onBook(id, book, tsMs);
        }
        return;
      }
      case "last_trade_price": {
        const id = String(m.asset_id ?? "");
        if (!id) return;
        const book = applyLastTrade(this.books.get(id) ?? EMPTY_BOOK, m.price, tsMs);
        this.books.set(id, book);
        this.o.onBook(id, book, tsMs);
        return;
      }
      default:
        return;
    }
  }
}

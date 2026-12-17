import {
  EMPTY_BOOK,
  SeqTracker,
  applyLastTrade,
  applyPriceChange,
  fromSnapshot,
  scanChangeSeqs,
  type AssetBook,
  type PriceChange,
  type SeqStats,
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

/** 同一类告警(连接失败 / 非 JSON 帧 / 消息处理失败)每 60 秒至多一行。 */
export const WARN_THROTTLE_MS = 60_000;

/**
 * 默认重连退避(第 n 次连续重连取第 n 格,越界取末格)。首格 0 = 第一次立即重连:2026-10-14 线上事故里
 * 每次断线的重连缺口就是覆盖率的主要损失(窗口内累计 > 2 秒即整窗 void)。
 */
export const DEFAULT_BACKOFF_MS: readonly number[] = Object.freeze([0, 500, 1000, 2000, 4000, 8000]);

/**
 * 一条连接从 open 到断线起点存活满这么久,断线时才把退避归零。原先 open 即归零:连上 3 秒就被服务端以
 * 1013 踢掉的连接会以首格间隔无限重连;现在这种短命连接逐级退避,长寿连接偶发断开则立即重连。
 */
export const RESET_BACKOFF_AFTER_MS = 5000;

/** 漏更新后发了重订阅、这么久还没等到新的 book:再发一次(每个 ping 节拍检查)。 */
export const RESYNC_RETRY_MS = 5000;

export interface SessionOpts {
  assets: string[];
  onBook: (assetId: string, book: AssetBook, tsMs: number) => void;
  factory?: WsFactory;
  nowMs?: () => number;
  pingIntervalMs?: number;
  deadAfterMs?: number;
  backoffMs?: readonly number[];
  /** 只进日志的标识(每个市场一条连接时传市场 slug),让 ws open / closed / silent 等行能对上是哪条连接。 */
  label?: string;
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
  /** 最近一次连接关闭的 code / reason(判死为 {code:null, reason:"silent"});服务端 1013「slow consumer」要靠它诊断。 */
  lastClose: { code: number | null; reason: string } | null;
  /** 盘口编号(epoch + seq)的漏更新与过期计数,见 SeqTracker。 */
  seq: SeqStats;
  /** 漏更新后发出的重订阅次数(含超时重发)。 */
  resyncs: number;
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
  private resyncs = 0;
  private readonly seq = new SeqTracker();
  /** 本条连接最近一次收到任何帧的时刻(open 时初始化):判死只看它,首帧之前同样可判死。 */
  private lastRxMs: number | null = null;
  private startedAtMs: number | null = null;
  /** 当前这条连接的 open 时刻(没 open 过为 null):断线时据此判断存活是否满 RESET_BACKOFF_AFTER_MS。 */
  private openedAtMs: number | null = null;
  private downSince: number | null = null;
  private lastClose: { code: number | null; reason: string } | null = null;
  private readonly downtime: { from: number; to: number }[] = [];
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  /** 告警节流状态(按 key):上次放行时刻与之后被压下的条数。 */
  private readonly warnState = new Map<string, { lastMs: number; suppressed: number }>();
  private readonly o: Required<SessionOpts>;

  constructor(opts: SessionOpts) {
    // 逐字段 ??:显式传 undefined 不得把默认值冲成 undefined(1ms 心跳 / 重连风暴)。
    this.o = {
      assets: opts.assets,
      onBook: opts.onBook,
      factory: opts.factory ?? defaultFactory,
      nowMs: opts.nowMs ?? (() => Date.now()),
      pingIntervalMs: opts.pingIntervalMs ?? 10_000,
      // 判死阈值 = 1.5 × ping 间隔:PONG 往返几百毫秒,10 秒阈值没有余量,RTT 抖动会制造假断线。
      deadAfterMs: opts.deadAfterMs ?? 15_000,
      backoffMs: opts.backoffMs && opts.backoffMs.length > 0 ? opts.backoffMs : DEFAULT_BACKOFF_MS,
      label: opts.label ?? "",
    };
  }

  /** 日志里的连接标识(有 label 时前置一个空格,没有时为空串:旧日志格式不变)。 */
  private get tag(): string {
    return this.o.label ? ` ${this.o.label}` : "";
  }

  /** 幂等:第二次 start 不再开第二条连接。 */
  start(): void {
    if (this.startedAtMs != null) return;
    this.startedAtMs = this.o.nowMs();
    this.downSince = this.startedAtMs;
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
      /* 已关或未开,忽略 */
    }
    const at = this.silenceStart(this.o.nowMs());
    this.connected = false;
    this.markDown(at);
  }

  /** 断线起点:连接中且静默已超过判死阈值 → 回溯到最后一帧;否则就是现在。 */
  private silenceStart(now: number): number {
    return this.connected && this.lastRxMs != null && now - this.lastRxMs > this.o.deadAfterMs
      ? this.lastRxMs
      : now;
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
      seq: this.seq.stats(),
      resyncs: this.resyncs,
    };
  }

  /** [fromMs, toMs) 内没有连接的毫秒数(含 start 之前、判死回溯到最后一帧的静默期)—— 轮 void 判定的依据。 */
  downtimeMsWithin(fromMs: number, toMs: number): number {
    const now = this.o.nowMs();
    const spans = [...this.downtime];
    if (this.startedAtMs == null) spans.push({ from: fromMs, to: toMs });
    else if (this.startedAtMs > fromMs) spans.push({ from: fromMs, to: this.startedAtMs });
    if (this.downSince != null) spans.push({ from: this.downSince, to: now });
    // 连接中但静默已超过判死阈值(判死那一拍还没到):这段同样不可信,临时计入。
    else if (this.silenceStart(now) !== now) spans.push({ from: this.lastRxMs as number, to: now });
    let sum = 0;
    for (const s of spans) sum += Math.max(0, Math.min(s.to, toMs) - Math.max(s.from, fromMs));
    return sum;
  }

  private connect(): void {
    if (this.stopped) return;
    this.openedAtMs = null;
    let ws: WsLike;
    try {
      ws = this.o.factory(MARKET_WS_URL);
    } catch (e) {
      this.errors++;
      this.warnThrottled("connect", `[updown] ws connect failed${this.tag}: ${errMsg(e)}`);
      this.scheduleReconnect();
      return;
    }
    this.ws = ws;
    // 每个回调都带身份守卫:被判死抛弃的旧 socket 迟到的事件不得碰新连接的状态。
    ws.onopen = () => {
      if (this.ws !== ws) return;
      const now = this.o.nowMs();
      const down = this.downSince != null ? now - this.downSince : 0;
      this.connected = true;
      // 退避不在 open 时归零:要等这条连接存活满 RESET_BACKOFF_AFTER_MS(见 teardown)。
      this.openedAtMs = now;
      this.lastRxMs = now;
      this.markUp(now);
      // 新连接重新订阅全部资产:之前的编号与等全量都作废。
      this.seq.reset(now);
      console.log(`[updown] ws open${this.tag} assets=${this.o.assets.length} down=${down}ms reconnects=${this.reconnects}`);
      ws.send(JSON.stringify({ assets_ids: this.o.assets, type: "market" }));
      this.startPing();
    };
    ws.onmessage = (ev) => {
      if (this.ws !== ws) return;
      this.handle(ev.data);
    };
    ws.onerror = (ev) => {
      if (this.ws !== ws) return;
      this.errors++;
      const m = (ev as { message?: unknown } | null)?.message;
      console.warn(`[updown] ws error${this.tag}${typeof m === "string" && m ? ` ${m}` : ""}`);
    };
    ws.onclose = (ev) => {
      if (this.ws !== ws) return;
      const e = (ev ?? {}) as { code?: unknown; reason?: unknown };
      // 服务端关连接之前可能已静默多时:断线起点同样回溯。
      this.teardown(
        { code: typeof e.code === "number" ? e.code : null, reason: typeof e.reason === "string" ? e.reason : "" },
        this.silenceStart(this.o.nowMs()),
      );
    };
  }

  /** 连接失效的唯一收尾入口(onclose 与判死共用)。at = 断线起点(判死时回溯到最后一帧)。 */
  private teardown(close: { code: number | null; reason: string }, at: number): void {
    this.detach(this.ws);
    this.ws = null;
    this.connected = false;
    this.lastClose = close;
    this.clearTimers();
    this.markDown(at);
    // 存活 = open 到断线起点(判死时是最后一帧):静默期不算活着。没 open 过(握手前失败)为 null,不重置。
    const lived = this.openedAtMs != null ? Math.max(0, at - this.openedAtMs) : null;
    this.openedAtMs = null;
    if (lived != null && lived >= RESET_BACKOFF_AFTER_MS) this.attempt = 0;
    if (this.stopped) return;
    this.reconnects++;
    const delay = this.scheduleReconnect();
    console.warn(
      `[updown] ws closed${this.tag} code=${close.code ?? "-"} reason=${close.reason || "-"} lived=${lived == null ? "-" : `${lived}ms`}, reconnect #${this.reconnects} in ${delay}ms`,
    );
  }

  private detach(ws: WsLike | null): void {
    if (!ws) return;
    ws.onopen = null;
    ws.onmessage = null;
    ws.onerror = null;
    ws.onclose = null;
  }

  /** 按连续重连次数取退避格并排定重连;返回这次的延迟毫秒数(进 closed 日志)。 */
  private scheduleReconnect(): number {
    const delay = this.o.backoffMs[Math.min(this.attempt, this.o.backoffMs.length - 1)];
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
        // 对端静默:不等 onclose(Node/undici 对不回应的对端不挂计时器,可能几十秒都不触发),
        // 就地接管:摘回调、收尾、重连,并把断线起点回溯到最后一帧 —— 静默期的盘口已不可信。
        const silentSince = this.lastRxMs;
        console.warn(`[updown] ws silent${this.tag} ${now - silentSince}ms, forcing reconnect`);
        this.teardown({ code: null, reason: "silent" }, silentSince);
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
        this.errors++;
      }
      const stuck = this.seq.waitingSince(now, RESYNC_RETRY_MS);
      if (stuck.length > 0) this.resubscribe(stuck, now);
    }, this.o.pingIntervalMs);
  }

  private clearTimers(): void {
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = null;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
  }

  private markDown(at: number): void {
    if (this.downSince == null) this.downSince = at;
  }

  private markUp(now: number): void {
    if (this.downSince != null) {
      this.downtime.push({ from: this.downSince, to: now });
      this.downSince = null;
    }
  }

  /**
   * 同一 key 的告警每 WARN_THROTTLE_MS 至多放行一行(原先每 key 只记第一次:持续的落库失败在首行之后就看不见了)。
   * 被压下的条数在下一次放行的那行末尾带出;errors 计数由调用方照常累加,不受节流影响。
   */
  private warnThrottled(key: string, line: string): void {
    const now = this.o.nowMs();
    const st = this.warnState.get(key);
    if (st && now - st.lastMs < WARN_THROTTLE_MS) {
      st.suppressed++;
      return;
    }
    const tail =
      st && st.suppressed > 0
        ? ` (+${st.suppressed} suppressed in the last ${Math.round((now - st.lastMs) / 1000)}s)`
        : "";
    this.warnState.set(key, { lastMs: now, suppressed: 0 });
    console.warn(`${line}${tail}`);
  }

  /**
   * 重建几个资产的盘口:先退订再订阅,上游对 subscribe 总会回一份新的 book(文档 market-channel)。
   * 发送失败只计错误:等全量的状态不变,下一个 ping 节拍超时重发;断线重连也会整体重来。
   */
  private resubscribe(assets: string[], now: number): void {
    const ws = this.ws;
    if (!ws || assets.length === 0) return;
    for (const a of assets) this.seq.touch(a, now);
    this.resyncs++;
    try {
      ws.send(JSON.stringify({ assets_ids: assets, operation: "unsubscribe" }));
      ws.send(JSON.stringify({ assets_ids: assets, operation: "subscribe" }));
    } catch {
      this.errors++;
    }
  }

  /** 发现漏更新:丢掉本地盘口(不通知 onBook,模拟器停在最后一份可信盘口上),发重订阅,日志节流。 */
  private onGap(asset: string, now: number): void {
    this.books.delete(asset);
    this.resubscribe([asset], now);
    const st = this.seq.stats();
    this.warnThrottled(
      "seqgap",
      `[updown] ws seq gap${this.tag} asset=${asset.slice(0, 10)}… gaps=${st.gaps} (skip ${st.gapSkip} / epoch ${st.gapEpoch} / missing ${st.gapMissing}), resubscribing`,
    );
  }

  private handle(data: unknown): void {
    this.msgs++;
    const now = this.o.nowMs();
    // 超过判死阈值的静默在判死那一拍之前自愈:这段同样不可信,晚到的帧把缺口补记进断线区间。
    if (this.downSince == null && this.lastRxMs != null && now - this.lastRxMs > this.o.deadAfterMs) {
      this.downtime.push({ from: this.lastRxMs, to: now });
    }
    this.lastMsgMs = now;
    this.lastRxMs = now;
    const s = typeof data === "string" ? data : String(data);
    if (s === "PONG") return;
    if (s.includes('"event_type":"price_change"') && !PRICE_CHANGE_PARSE_RE.test(s)) {
      this.skipped++;
      // 不解析也要跟编号:跳过的变化同样算进连续性,漏了照样重建。
      for (const c of scanChangeSeqs(s)) {
        if (this.seq.change(c.asset, c.epoch, c.seq, now) === "gap") this.onGap(c.asset, now);
      }
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(s);
    } catch {
      this.errors++;
      this.warnThrottled("nonjson", `[updown] ws non-JSON frame${this.tag}: ${s.slice(0, 80)}`);
      return;
    }
    this.parsed++;
    try {
      for (const m of Array.isArray(parsed) ? parsed : [parsed]) {
        if (m && typeof m === "object") this.apply(m as Record<string, unknown>, now);
      }
    } catch (e) {
      // 盘口状态或 onBook(含落库)抛错不能杀死宿主进程(WS 监听器里的异常会变成未捕获异常):
      // 计数 + 节流告警(每 60 秒至多一行),丢掉这一帧。
      this.errors++;
      this.warnThrottled("apply", `[updown] ws message handling failed${this.tag}: ${errMsg(e)}`);
    }
  }

  private apply(m: Record<string, unknown>, now: number): void {
    const ts = Number(m.timestamp);
    const tsMs = Number.isFinite(ts) && ts > 0 ? ts : now;
    switch (m.event_type) {
      case "book": {
        const id = String(m.asset_id ?? "");
        if (!id) return;
        if (this.seq.snapshot(id, m.epoch, m.seq, now) === "stale") return;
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
        for (const ch of changes as unknown[]) {
          if (!ch || typeof ch !== "object") continue;
          const c = ch as Record<string, unknown>;
          const id = String(c.asset_id ?? "");
          if (!id) continue;
          const v = this.seq.change(id, c.epoch, c.seq, now);
          if (v === "gap") this.onGap(id, now);
          if (v !== "apply") continue;
          const book = applyPriceChange(this.books.get(id) ?? EMPTY_BOOK, c as unknown as PriceChange, tsMs);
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

const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e));

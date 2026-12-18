import { randomBytes } from "node:crypto";
import { getApiKeyAccessById } from "./apiKeys";
import { lookupWallets } from "./bigWinners";
import type {
  StreamOrderEvent,
  StreamBacklog,
  StreamBye,
  StreamHello,
  StreamItem,
  StreamStatus,
} from "./contractResponses";
import { toStreamItem } from "./contractViews";
import { openDb, type DB } from "./db";
import { evaluateHealth } from "./health";
import { getEngineStart, getHeartbeats } from "./heartbeat";
import { partnerLinks, type Partner } from "./partners";
import {
  ORDER_EVENT_COLUMNS,
  orderEventKey,
  orderObjects,
  type OrderEventRow,
  type OrderObject,
} from "./orders/object";
import {
  formatEventId,
  parseEventId,
  SSE_PING_FRAME,
  SSE_RETRY_FRAME,
  sseFrame,
  STREAM_BACKLOG_MAX,
  STREAM_BUFFER_MAX,
  STREAM_BUFFER_SEC,
  STREAM_FLOOR_USD,
  STREAM_FRESH_WINDOW_SEC,
  STREAM_IDLE_STOP_SEC,
  STREAM_LATE_EVERY_SEC,
  STREAM_LATE_SLACK_SEC,
  STREAM_LATE_WINDOW_SEC,
  STREAM_MAX_AGE_SEC,
  STREAM_MAX_CONNECTIONS,
  STREAM_MAX_PER_KEY,
  STREAM_NOTICE,
  STREAM_ORDER_BUFFER_MAX,
  STREAM_PING_SEC,
  STREAM_POLL_SEC,
  STREAM_RECHECK_SEC,
  STREAM_SCAN_LIMIT,
  STREAM_SLOW_BYTES,
  STREAM_STATUS_SEC,
  streamMatches,
  type StreamByeReason,
  type StreamKind,
  type StreamMatchable,
} from "./streamRules";
import { readWhaleFeed, type FeedItem } from "./whaleFeed";

// 实时流的推送层(Coinglass 方向第四期 G32,docs/api-access.md §24)。规则和常数在
// lib/streamRules.ts,路由在 app/api/stream/route.ts。
//
// 整个进程一个:有人连着的时候,每 5 秒读一次首页「鲸鱼动作」那一栏读的同一份
// (readWhaleFeed,往回 10 分钟,全部六类),每分钟再单读一次持仓变动(往回 3 小时:它的时刻
// 是快照的时刻,入库晚;清仓要等下一次快照确认)。按 key 比,没见过的就是新的,按时刻从早到晚
// 编上序号,推给过滤条件对得上的每一条连接。一条只读一次库、只编一次码,连接再多也一样。
//
// 合单事件(拆单聚合 S21,kind=order):每一轮再按 order_events.id 往后读新写下的事件,发
// `order` 事件,data 是合单对象(lib/orders/object.ts)。它们和 item 用同一套序号、同一个缓存
// 和同一套续传,只在缓存里另算条数(STREAM_ORDER_BUFFER_MAX),不挤掉 item。开的时候把最近
// 1 小时的合单事件补进缓存、记下读到的最大编号,之后只推编号比它大的。按编号读,不按时刻:
// 推送开着时一条还没推出去的加码会被原地换成更新的累计(编号不变、时刻往后挪),流里只推
// 第一次读到的那一份,不重复推。
//
// 读的全是本地表,零上游。这里不写任何表。
//
// 断线续传:服务端留最近 1 小时、最多 3,000 条(不分类型、按最低的 $2,000 那一档)。事件 id
// 是「轮次.序号.第一次看到的时刻」。同一轮里、序号还在留着的范围里,按序号接着补(不丢不重);
// 不然按时间补(可能重复,客户端按 key 去重)。一轮从开始轮询算起,最后一条连接走了两分钟就停,
// 再开是新的一轮:开的时候从库里读最近 1 小时补满缓存,但不当成新的推出去。
//
// 内存:缓存最多 3,000 条、几 MB;每条连接的积压超过 1 MiB 就断开(lib/streamRules.ts 的
// STREAM_SLOW_BYTES),断开了、客户端那头还没关的照样占名额(最多 60 分钟);全站最多 50 条
// 连接、每把 key 2 条。

const encoder = new TextEncoder();
const RETRY = encoder.encode(SSE_RETRY_FRAME);
const PING = encoder.encode(SSE_PING_FRAME);

/** 一条连接的出口。路由用 ReadableStream 的 controller 实现,测试里是一个数组。 */
export interface StreamSink {
  /** 写一帧;积压太多(读得太慢)返回 false。 */
  write(chunk: Uint8Array): boolean;
  /** 好好地关:已经写进去的照样送到。 */
  close(): void;
  /** 立刻断开,丢掉积压。 */
  abort(): void;
}

/** 开一条连接要的东西(路由核过 key、解析过参数之后给)。 */
export interface StreamOpen {
  /** 按它数「每把 key 几条连接」:apikey:<行号>,env 令牌和本地开发是 feed-token。 */
  subject: string;
  /** api_keys 的行号;env 令牌和本地开发是 null(不用重新核)。 */
  keyId: number | null;
  /** 连上时这把 key 的订阅范围;重新核的时候范围变了就断开。 */
  busTypes: string[] | null;
  kinds: StreamKind[];
  minUsd: number;
  cat: string | null;
  since: number | null;
  lastEventId: string | null;
  /** 这把 key 的连接上限(有套餐的 key 按套餐,T22);不传 = 全站的每 key 上限。 */
  maxPerKey?: number;
  /**
   * 这把 key 的合作方(T25):有就给 item 和 order 加 links(带它自己的下单参数),只发给这条连接;
   * 没有(包括全部老 key)发的帧和别人共用、逐字节不变。连上时读一次,改了参数重连生效。
   */
  partner?: Pick<Partner, "params"> | null;
}

export interface HubDeps {
  openDb: () => DB;
  /** unix 秒;测试里给假的。 */
  now?: () => number;
  /** false = 不自己定时轮询,测试里手动 tick()。 */
  autoPoll?: boolean;
  newRun?: () => string;
  maxConnections?: number;
  maxPerKey?: number;
  log?: (line: string) => void;
}

interface Entry {
  seq: number;
  seenAt: number;
  match: StreamMatchable;
  frame: Uint8Array;
  /** 合作方的连接要另编一帧(加 links):事件名、data、id、拼链接用的事件 slug。 */
  event: "item" | "order";
  data: StreamItem | StreamOrderEvent;
  id: string;
  eventSlug: string | null;
}

/** 一轮里新读到的东西:鲸鱼动作那六类的一条,或者一个合单事件。 */
type Source =
  | { ts: number; key: string; item: FeedItem; order?: undefined }
  | { ts: number; key: string; order: OrderObject; item?: undefined };

interface Sub {
  id: number;
  open: StreamOpen;
  sink: StreamSink;
  openedAt: number;
  lastSentAt: number;
  lastStatusAt: number;
  lastCheckAt: number;
  closed: boolean;
}

export type Admission = "ok" | "global" | "per_key";

const scopeKey = (busTypes: string[] | null): string =>
  busTypes?.length ? [...busTypes].sort().join(",") : "*";

/** 8 位小写字母和数字(lib/streamRules.ts 的 STREAM_RUN_RE)。 */
function randomRun(): string {
  return randomBytes(5)
    .readUIntBE(0, 5)
    .toString(36)
    .padStart(8, "0")
    .slice(-8);
}

/** 这些市场在行情快照里的品类:不在快照里的不在 Map 里;在、但没有品类的是 null。 */
function readCategories(db: DB, ids: string[]): Map<string, string | null> {
  const out = new Map<string, string | null>();
  const unique = [...new Set(ids)];
  for (let i = 0; i < unique.length; i += 400) {
    const chunk = unique.slice(i, i + 400);
    const rows = db
      .prepare(
        `SELECT condition_id, category FROM market_latest
          WHERE condition_id IN (${chunk.map(() => "?").join(",")})`,
      )
      .all(...chunk) as { condition_id: string; category: string | null }[];
    for (const r of rows) out.set(r.condition_id, r.category || null);
  }
  return out;
}

export class WhaleStreamHub {
  private readonly deps: HubDeps;
  private run: string | null = null;
  private seq = 0;
  private buffer: Entry[] = [];
  /** 缓存从这一刻起是全的(按时间补的时候,比它早的补不了)。 */
  private coveredFrom = 0;
  /** 见过的 key → 它的时刻(读的窗口滑过去了就忘掉)。 */
  private readonly seen = new Map<string, number>();
  /** 合单事件读到了哪一个编号(order_events.id):下一轮只读比它大的。 */
  private orderMark = 0;
  private readonly subs = new Set<Sub>();
  /**
   * 读得太慢被断开、但客户端那头的连接还没真关的。推送层不再往里写,可它的套接字还开着(路由
   * 里关不掉它:Next 在等它读走已经写出去的那些),所以照样占着名额,直到客户端真断开(路由
   * 调 detach),最多占到开起来以后 60 分钟。不然一个只连不读的客户端能一轮轮攒下一堆开着的
   * 连接。
   */
  private readonly lingering = new Set<Sub>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private lastLateAt = 0;
  private emptySince: number | null = null;
  private polledAt: number | null = null;
  private movesAt: number | null = null;
  private movesStale = false;
  private lastItemAt: number | null = null;
  private health: { healthy: boolean; staleLoops: string[] } = {
    healthy: false,
    staleLoops: [],
  };
  private nextSubId = 1;

  constructor(deps: HubDeps) {
    this.deps = deps;
  }

  get maxConnections(): number {
    return this.deps.maxConnections ?? STREAM_MAX_CONNECTIONS;
  }

  get maxPerKey(): number {
    return this.deps.maxPerKey ?? STREAM_MAX_PER_KEY;
  }

  private now(): number {
    return this.deps.now ? this.deps.now() : Math.floor(Date.now() / 1000);
  }

  private log(line: string): void {
    (this.deps.log ?? console.log)(line);
  }

  /** 能不能再开一条:ok,或者满了的是全站那一道还是这把 key 那一道。 */
  admission(subject: string, maxPerKey: number = this.maxPerKey): Admission {
    this.releaseLingering(this.now());
    if (this.subs.size + this.lingering.size >= this.maxConnections) {
      return "global";
    }
    let mine = 0;
    for (const set of [this.subs, this.lingering]) {
      for (const s of set) if (s.open.subject === subject) mine++;
    }
    return mine >= maxPerKey ? "per_key" : "ok";
  }

  /** 轮询没在跑就开起来(从库里补满缓存)。读库失败会抛出去,路由回 500。 */
  prepare(): void {
    if (this.run == null) this.start(this.now());
  }

  /**
   * 接上一条连接:先写 retry、hello、补发的那几条和一条 status,再开始推新的。返回关掉它的
   * 函数(客户端断开时路由调;调几次都行)和 hello。调之前先 admission() 和 prepare()。
   */
  attach(
    open: StreamOpen,
    sink: StreamSink,
  ): { detach: () => void; hello: StreamHello } {
    this.prepare();
    const now = this.now();
    const sub: Sub = {
      id: this.nextSubId++,
      open,
      sink,
      openedAt: now,
      lastSentAt: now,
      lastStatusAt: now,
      lastCheckAt: now,
      closed: false,
    };
    const { entries, backlog } = this.backlogFor(open, now);
    const hello = {
      run: this.run!,
      nowSec: now,
      kinds: [...open.kinds],
      minUsd: open.minUsd,
      cat: open.cat,
      backlog,
      limits: {
        pollSec: STREAM_POLL_SEC,
        maxAgeSec: STREAM_MAX_AGE_SEC,
        pingSec: STREAM_PING_SEC,
        statusSec: STREAM_STATUS_SEC,
        bufferSec: STREAM_BUFFER_SEC,
        backlogMax: STREAM_BACKLOG_MAX,
        maxConnectionsPerKey: open.maxPerKey ?? this.maxPerKey,
      },
      notice: STREAM_NOTICE,
    } satisfies StreamHello;
    this.subs.add(sub);
    this.emptySince = null;
    this.send(sub, RETRY, now);
    this.send(sub, encoder.encode(sseFrame("hello", hello)), now);
    for (const e of entries) this.send(sub, this.frameFor(sub, e), now);
    this.send(
      sub,
      encoder.encode(sseFrame("status", this.statusBody(now))),
      now,
    );
    this.log(
      `[stream] open ${open.subject} (${this.subs.size}/${this.maxConnections}) backlog=${backlog.items}`,
    );
    return { detach: () => this.detach(sub), hello };
  }

  /** 一轮:读新的、推出去、心跳和 status、到点的断开、重新核 key、清旧的。 */
  tick(): void {
    if (this.run == null) return;
    const now = this.now();
    let db: DB | null = null;
    try {
      db = this.deps.openDb();
      const fresh = readWhaleFeed(db, now, {
        kind: "all",
        minUsd: STREAM_FLOOR_USD,
        limit: STREAM_SCAN_LIMIT,
        windowSec: STREAM_FRESH_WINDOW_SEC,
      });
      let items = fresh.items;
      if (now - this.lastLateAt >= STREAM_LATE_EVERY_SEC) {
        items = items.concat(this.readLate(db, now));
        this.lastLateAt = now;
      }
      const orders = this.readNewOrders(db);
      this.polledAt = now;
      this.movesAt = fresh.movesAt;
      this.movesStale = fresh.movesStale;
      const entries = this.makeEntries(db, items, orders.objects, now, true);
      this.orderMark = orders.mark;
      this.buffer.push(...entries);
      for (const e of entries) {
        for (const sub of this.subs) {
          if (!sub.closed && streamMatches(e.match, sub.open)) {
            this.send(sub, this.frameFor(sub, e), now);
          }
        }
      }
    } catch (error) {
      this.log(
        `[stream] poll failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    try {
      this.housekeep(db, now);
    } finally {
      db?.close();
    }
    this.prune(now);
    if (this.subs.size > 0) {
      this.emptySince = null;
    } else {
      this.emptySince ??= now;
      if (now - this.emptySince >= STREAM_IDLE_STOP_SEC) this.stop();
    }
  }

  /** 关掉一切(测试、换掉进程里那一个的时候)。 */
  shutdown(): void {
    for (const sub of [...this.subs]) this.drop(sub, "close");
    this.lingering.clear();
    this.stop();
  }

  /** 给运营看的几个数。 */
  stats(): {
    running: boolean;
    run: string | null;
    connections: number;
    /** 读得太慢断开了、客户端那头还没关的(照样占名额)。 */
    lingering: number;
    buffered: number;
    polledAt: number | null;
  } {
    return {
      running: this.run != null,
      run: this.run,
      connections: this.subs.size,
      lingering: this.lingering.size,
      buffered: this.buffer.length,
      polledAt: this.polledAt,
    };
  }

  // -------------------------------------------------------------- 内部

  private start(now: number): void {
    const db = this.deps.openDb();
    try {
      const recent = readWhaleFeed(db, now, {
        kind: "all",
        minUsd: STREAM_FLOOR_USD,
        limit: STREAM_BUFFER_MAX,
        windowSec: STREAM_BUFFER_SEC,
      });
      const late = this.readLate(db, now);
      const recentOrders = this.readRecentOrders(db, now);
      this.run = (this.deps.newRun ?? randomRun)();
      this.seq = 0;
      this.seen.clear();
      this.lastItemAt = null;
      this.buffer = this.makeEntries(
        db,
        recent.items,
        recentOrders.objects,
        now,
        false,
      );
      this.orderMark = recentOrders.mark;
      // 最近 1 小时以外、还没确认的清仓那些:记成见过,别等它们出现在读的窗口里当成新的推出去。
      for (const it of late) {
        if (!this.seen.has(it.key)) this.seen.set(it.key, it.ts);
      }
      const oldest = recent.items.at(-1);
      this.coveredFrom =
        recent.more && oldest ? oldest.ts + 1 : now - STREAM_BUFFER_SEC;
      // 最近 1 小时的合单事件比缓存装得下的多:比留下的最早那一条还早的补不了。
      const oldestOrder = recentOrders.objects[0];
      if (recentOrders.more && oldestOrder) {
        this.coveredFrom = Math.max(this.coveredFrom, oldestOrder.at + 1);
      }
      this.lastLateAt = now;
      this.polledAt = now;
      this.movesAt = recent.movesAt;
      this.movesStale = recent.movesStale;
      this.health = this.readHealth(db, now);
      this.emptySince = null;
    } catch (error) {
      this.run = null;
      this.buffer = [];
      this.seen.clear();
      this.orderMark = 0;
      throw error;
    } finally {
      db.close();
    }
    if (this.deps.autoPoll !== false) {
      this.timer = setInterval(() => this.tick(), STREAM_POLL_SEC * 1000);
      this.timer.unref?.();
    }
    this.log(
      `[stream] run ${this.run} started, ${this.buffer.length} buffered`,
    );
  }

  private stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (this.run != null) this.log(`[stream] run ${this.run} stopped`);
    this.run = null;
    this.buffer = [];
    this.seen.clear();
    this.emptySince = null;
  }

  private readLate(db: DB, now: number): FeedItem[] {
    return readWhaleFeed(db, now, {
      kind: "move",
      minUsd: STREAM_FLOOR_USD,
      limit: STREAM_SCAN_LIMIT,
      windowSec: STREAM_LATE_WINDOW_SEC,
    }).items;
  }

  /**
   * 开的时候:最近 1 小时写下的合单事件(最多 STREAM_ORDER_BUFFER_MAX 条,留最新的),和此刻
   * 读到的最大编号(之后只推比它大的)。
   */
  private readRecentOrders(
    db: DB,
    now: number,
  ): { objects: OrderObject[]; mark: number; more: boolean } {
    const mark = (
      db
        .prepare("SELECT COALESCE(MAX(id), 0) AS m FROM order_events")
        .get() as {
        m: number;
      }
    ).m;
    const rows = (
      db
        .prepare(
          `SELECT ${ORDER_EVENT_COLUMNS} FROM order_events
            WHERE created_at >= ? AND id <= ?
            ORDER BY id DESC LIMIT ?`,
        )
        .all(
          now - STREAM_BUFFER_SEC,
          mark,
          STREAM_ORDER_BUFFER_MAX + 1,
        ) as OrderEventRow[]
    ).reverse();
    const more = rows.length > STREAM_ORDER_BUFFER_MAX;
    const kept = more ? rows.slice(1) : rows;
    return { objects: orderObjects(db, kept), mark, more };
  }

  /** 每一轮:编号比上次读到的大的合单事件,按编号从小到大。一轮最多 STREAM_SCAN_LIMIT 条。 */
  private readNewOrders(db: DB): { objects: OrderObject[]; mark: number } {
    const rows = db
      .prepare(
        `SELECT ${ORDER_EVENT_COLUMNS} FROM order_events
          WHERE id > ? ORDER BY id LIMIT ?`,
      )
      .all(this.orderMark, STREAM_SCAN_LIMIT) as OrderEventRow[];
    return {
      objects: orderObjects(db, rows),
      mark: rows.at(-1)?.id ?? this.orderMark,
    };
  }

  /**
   * 没见过的那些按时刻从早到晚编号、编码。live = 现在才看到的(seenAt 是此刻)。合单事件按
   * 编号读,读到的都是新的,时刻是入库的时刻(at)。
   */
  private makeEntries(
    db: DB,
    items: FeedItem[],
    orders: OrderObject[],
    now: number,
    live: boolean,
  ): Entry[] {
    const fresh: Source[] = [];
    for (const it of items) {
      if (this.seen.has(it.key)) continue;
      this.seen.set(it.key, it.ts);
      fresh.push({ ts: it.ts, key: it.key, item: it });
    }
    for (const o of orders) {
      fresh.push({ ts: o.at, key: orderEventKey(o), order: o });
    }
    if (fresh.length === 0) return [];
    fresh.sort(
      (a, b) => a.ts - b.ts || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0),
    );
    const cats = readCategories(
      db,
      fresh.flatMap((s) => {
        const c = s.item ? s.item.conditionId : s.order.market.conditionId;
        return c ? [c] : [];
      }),
    );
    const locals = lookupWallets(
      db,
      fresh.flatMap((s) => (s.item?.wallet ? [s.item.wallet] : [])),
      now,
    );
    let lastItem: number | null = null;
    const entries = fresh.map((s): Entry => {
      const seq = ++this.seq;
      const seenAt = live ? now : Math.min(s.ts, now);
      const id = formatEventId({ run: this.run!, seq, seenAt });
      const conditionId = s.item
        ? s.item.conditionId
        : s.order.market.conditionId;
      const inSnapshot = conditionId != null && cats.has(conditionId);
      const category = inSnapshot ? (cats.get(conditionId!) ?? null) : null;
      if (s.order) {
        // 合单事件:data 就是合单对象;金额门槛比事件那一刻的链累计。
        return {
          seq,
          seenAt,
          match: {
            kind: "order",
            usd: s.order.chain.usd ?? 0,
            category,
            inSnapshot,
          },
          frame: encoder.encode(
            sseFrame("order", s.order satisfies StreamOrderEvent, id),
          ),
          event: "order",
          data: s.order,
          id,
          eventSlug: s.order.market.eventSlug,
        };
      }
      const it = s.item;
      lastItem = seenAt;
      const item = toStreamItem(it, {
        seenAt,
        category,
        local: it.wallet ? locals.get(it.wallet) : null,
      }) satisfies StreamItem;
      return {
        seq,
        seenAt,
        match: { kind: it.kind, usd: it.usd, category, inSnapshot },
        frame: encoder.encode(sseFrame("item", item, id)),
        event: "item",
        data: item,
        id,
        eventSlug: item.eventSlug,
      };
    });
    // status 的 lastItemAt 只看 item(kind=all 的连接收到的 status 和以前一样)。
    if (lastItem != null) {
      this.lastItemAt = Math.max(this.lastItemAt ?? 0, lastItem);
    }
    return entries;
  }

  /**
   * 连上时补哪些:Last-Event-ID 能接上就按序号,不然按时间(上一条的时刻或 since)。按时间比的
   * 是 seenAt(第一次出现在流里的时刻),不是 ts:晚到的持仓变动 ts 早、seenAt 晚,断线那会儿
   * 才出现的照样补得上。
   */
  private backlogFor(
    open: StreamOpen,
    now: number,
  ): { entries: Entry[]; backlog: StreamBacklog } {
    const cursor = parseEventId(open.lastEventId);
    const firstSeq = this.buffer.length > 0 ? this.buffer[0].seq : this.seq + 1;
    let by: StreamBacklog["by"] = null;
    let from: number | null = null;
    let truncated = false;
    let entries: Entry[] = [];
    if (
      cursor &&
      cursor.run === this.run &&
      cursor.seq <= this.seq &&
      cursor.seq >= firstSeq - 1
    ) {
      by = "id";
      entries = this.buffer.filter(
        (e) => e.seq > cursor.seq && streamMatches(e.match, open),
      );
    } else {
      const fromTs = cursor
        ? cursor.seenAt - STREAM_LATE_SLACK_SEC
        : open.since;
      if (fromTs != null) {
        by = "time";
        const covered = Math.max(this.coveredFrom, now - STREAM_BUFFER_SEC);
        from = Math.max(fromTs, covered);
        truncated = fromTs < covered;
        const start = from;
        entries = this.buffer.filter(
          (e) => e.seenAt >= start && streamMatches(e.match, open),
        );
      }
    }
    if (entries.length > STREAM_BACKLOG_MAX) {
      entries = entries.slice(-STREAM_BACKLOG_MAX);
      truncated = true;
    }
    return { entries, backlog: { by, from, items: entries.length, truncated } };
  }

  private statusBody(now: number): StreamStatus {
    return {
      nowSec: now,
      polledAt: this.polledAt,
      healthy: this.health.healthy,
      staleLoops: [...this.health.staleLoops],
      movesAt: this.movesAt,
      movesStale: this.movesStale,
      lastItemAt: this.lastItemAt,
    } satisfies StreamStatus;
  }

  private readHealth(
    db: DB,
    now: number,
  ): { healthy: boolean; staleLoops: string[] } {
    const h = evaluateHealth(getHeartbeats(db), now, getEngineStart(db));
    return { healthy: h.ok, staleLoops: h.staleLoops };
  }

  /** 每条连接:到点断开、重新核 key、status、心跳。db 是 null(这一轮读库失败)时不核 key。 */
  private housekeep(db: DB | null, now: number): void {
    let status: Uint8Array | null = null;
    for (const sub of [...this.subs]) {
      if (sub.closed) continue;
      if (now - sub.openedAt >= STREAM_MAX_AGE_SEC) {
        this.bye(sub, "max_age", now);
        continue;
      }
      if (
        db &&
        sub.open.keyId != null &&
        now - sub.lastCheckAt >= STREAM_RECHECK_SEC
      ) {
        sub.lastCheckAt = now;
        if (!this.stillAllowed(db, sub.open, now)) {
          this.bye(sub, "access_changed", now);
          continue;
        }
      }
      if (now - sub.lastStatusAt >= STREAM_STATUS_SEC) {
        if (status == null) {
          if (db) {
            try {
              this.health = this.readHealth(db, now);
            } catch {
              // 读不到心跳:沿用上一次的,polledAt 会说出来。
            }
          }
          status = encoder.encode(sseFrame("status", this.statusBody(now)));
        }
        sub.lastStatusAt = now;
        this.send(sub, status, now);
      } else if (now - sub.lastSentAt >= STREAM_PING_SEC) {
        this.send(sub, PING, now);
      }
    }
  }

  /** key 还和连上时一样:没吊销、主人会员没到期、还是 realtime、范围没变。 */
  private stillAllowed(db: DB, open: StreamOpen, now: number): boolean {
    const access = getApiKeyAccessById(db, open.keyId!, now);
    return (
      access != null &&
      access.tier === "realtime" &&
      // 有套餐的 key:套餐里关了实时流(或降到不含实时流的套餐)也断开。
      (access.apiPlan == null || access.apiPlan.plan.stream) &&
      scopeKey(access.busTypes) === scopeKey(open.busTypes)
    );
  }

  /** 发给这条连接的那一帧:合作方另编一帧加 links,别人用共用的那一帧。 */
  private frameFor(sub: Sub, e: Entry): Uint8Array {
    const partner = sub.open.partner;
    if (!partner) return e.frame;
    return encoder.encode(
      sseFrame(
        e.event,
        { ...e.data, links: partnerLinks(e.eventSlug, partner) },
        e.id,
      ),
    );
  }

  private send(sub: Sub, chunk: Uint8Array, now: number): void {
    if (sub.closed) return;
    sub.lastSentAt = now;
    if (!sub.sink.write(chunk)) this.drop(sub, "abort");
  }

  private bye(sub: Sub, reason: StreamByeReason, now: number): void {
    if (sub.closed) return;
    sub.sink.write(
      encoder.encode(
        sseFrame("bye", { reason, nowSec: now } satisfies StreamBye),
      ),
    );
    this.log(`[stream] bye ${sub.open.subject} ${reason}`);
    this.drop(sub, "close");
  }

  /** 从连接里摘掉。how:close = 好好关,abort = 立刻断开丢掉积压,none = 客户端自己走了。 */
  private drop(sub: Sub, how: "close" | "abort" | "none"): void {
    if (sub.closed) return;
    sub.closed = true;
    this.subs.delete(sub);
    if (how === "close") sub.sink.close();
    else if (how === "abort") {
      this.log(`[stream] drop ${sub.open.subject}: too slow`);
      this.lingering.add(sub);
      sub.sink.abort();
    }
    if (this.subs.size === 0) this.emptySince ??= this.now();
  }

  private detach(sub: Sub): void {
    if (this.lingering.delete(sub)) {
      this.log(`[stream] closed after drop ${sub.open.subject}`);
      return;
    }
    if (sub.closed) return;
    this.drop(sub, "none");
    this.log(
      `[stream] close ${sub.open.subject} (${this.subs.size}/${this.maxConnections})`,
    );
  }

  /** 断开了的慢连接最多占名额到开起来以后 60 分钟(客户端一直不关也一样)。 */
  private releaseLingering(now: number): void {
    for (const sub of this.lingering) {
      if (now - sub.openedAt >= STREAM_MAX_AGE_SEC) this.lingering.delete(sub);
    }
  }

  /**
   * 缓存只留最近 1 小时、item 最多 3,000 条(合单事件另算,最多 STREAM_ORDER_BUFFER_MAX 条);
   * 见过的 key 滑出读的窗口就忘掉。只从最早的那头丢,缓存里的序号一直是连着的(续传靠它)。
   */
  private prune(now: number): void {
    const ageCut = now - STREAM_BUFFER_SEC;
    let orderCount = 0;
    for (const e of this.buffer) if (e.match.kind === "order") orderCount++;
    let itemCount = this.buffer.length - orderCount;
    let drop = 0;
    while (drop < this.buffer.length) {
      const e = this.buffer[drop];
      const isOrder = e.match.kind === "order";
      const over = isOrder
        ? orderCount > STREAM_ORDER_BUFFER_MAX
        : itemCount > STREAM_BUFFER_MAX;
      if (!over && e.seenAt >= ageCut) break;
      if (isOrder) orderCount--;
      else itemCount--;
      drop++;
    }
    if (drop > 0) {
      this.coveredFrom = Math.max(
        this.coveredFrom,
        this.buffer[drop - 1].seenAt + 1,
      );
      this.buffer = this.buffer.slice(drop);
    }
    const seenCut = now - STREAM_LATE_WINDOW_SEC - STREAM_FRESH_WINDOW_SEC;
    for (const [key, ts] of this.seen) {
      if (ts < seenCut) this.seen.delete(key);
    }
  }
}

/** 每条连接在服务端排队的高水位(controller.desiredSize 从它往下数)。 */
const HIGH_WATER_BYTES = 64 * 1024;

/**
 * 一条连接的响应体。open 在构造时同步调用(路由里 admission 和 attach 之间没有别的请求插进来),
 * 拿到包着 controller 的 StreamSink,返回摘掉这条连接的函数:客户端断开(cancel)时调它,
 * 路由在请求的 abort 信号上也调它(调几次都行)。积压(还没被读走的)比高水位多出
 * STREAM_SLOW_BYTES 就算读得太慢:write 返回 false,推送层随即 abort,积压丢掉。
 */
export function streamBody(open: (sink: StreamSink) => () => void): {
  body: ReadableStream<Uint8Array>;
  detach: () => void;
} {
  let detach: (() => void) | null = null;
  const body = new ReadableStream<Uint8Array>(
    {
      start(controller) {
        detach = open({
          write(chunk) {
            try {
              controller.enqueue(chunk);
            } catch {
              return false;
            }
            return (controller.desiredSize ?? 0) > -STREAM_SLOW_BYTES;
          },
          close() {
            try {
              controller.close();
            } catch {
              // 已经关了。
            }
          },
          abort() {
            // 叫 AbortError:Next 把它当成连接断了,不再另打一条「failed to pipe response」
            // 的报错(推送层自己记了一行 too slow)。
            const reason = new Error("live stream consumer too slow");
            reason.name = "AbortError";
            try {
              controller.error(reason);
            } catch {
              // 已经关了。
            }
          },
        });
      },
      cancel() {
        detach?.();
      },
    },
    new ByteLengthQueuingStrategy({ highWaterMark: HIGH_WATER_BYTES }),
  );
  return { body, detach: () => detach?.() };
}

const HUB = Symbol.for("whalewatch.whaleStreamHub");
type HubHolder = { [HUB]?: WhaleStreamHub };

/**
 * 进程里那一个。挂在 globalThis 上:开发模式热更新、或者打包把这个模块复制进好几份时,
 * 也还是同一个(连接数上限要数的是整个进程)。
 */
export function streamHub(): WhaleStreamHub {
  const g = globalThis as HubHolder;
  g[HUB] ??= new WhaleStreamHub({
    openDb: () => openDb(process.env.DASH_DB ?? "data.sqlite"),
  });
  return g[HUB];
}

/** 测试用:关掉进程里那一个,换成按 deps 新建的(没给 openDb 就读 DASH_DB)。 */
export function replaceStreamHub(deps: Partial<HubDeps> = {}): WhaleStreamHub {
  const g = globalThis as HubHolder;
  g[HUB]?.shutdown();
  g[HUB] = new WhaleStreamHub({
    openDb: () => openDb(process.env.DASH_DB ?? "data.sqlite"),
    ...deps,
  });
  return g[HUB];
}

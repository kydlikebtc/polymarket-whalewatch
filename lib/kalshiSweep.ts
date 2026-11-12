import type { DB } from "./db";
import {
  fetchKalshiEvents,
  fetchKalshiEventsByTicker,
  fetchKalshiMarkets,
  KALSHI_LABEL,
  type KalshiEvent,
  type KalshiFetcher,
  type KalshiMarket,
} from "./kalshi";
import {
  kalshiEventIndex,
  kalshiEventTokens,
  kalshiLegLabel,
  pairEventsAsync,
  pairLegs,
  pmEventsFromRows,
  type LegPair,
  type PairIndex,
  type Paired,
  type PmEvent,
  type PmRow,
} from "./kalshiPairing";
import { LATEST_FRESH_SEC } from "./marketSnapshot";

// 跨平台价差那条循环(/compare,Coinglass 方向第五期 G18,2026-11-12)的一轮。
//
// 门 C(上游金丝雀在 GitHub 的 runner 上真探了一次 Kalshi,lib/kalshi.ts 文件头)过了以后
// 才做的:不带 key 读得到,开着的事件两万多个,按标题配上的结果价差中位数 0.5 个百分点。
// 这里每 10 分钟三步,前一步没成后一步照样跑能跑的:
//   1. 目录:翻 Kalshi 全部开着的事件(/events?status=open,一页 200 个,两页之间等 400
//      毫秒),只放在引擎内存里,不进库。一轮最多翻 200 秒,没翻完下一轮从停下的游标接着
//      翻;翻完一遍以后每 6 小时重翻一遍。重翻没完的时候新旧合在一起用,翻完了才把这一遍
//      没见到的(关了的)去掉。进程刚起来、目录还一遍都没翻完时不配对:目录是远期的排在
//      前面(门 C 实测),只翻了一截就配,近期的事件(美联储下一次议息、这周的比赛)会配到
//      别的上面去。
//   2. 配对:行情快照(market_latest,24h 成交前 1,000 的市场)里成交最大的 500 个事件,
//      按标题和目录配事件(lib/kalshiPairing.ts)。
//   3. 报价:配上的事件按 Polymarket 一边的成交从大到小取前 200 个,20 个一批问 Kalshi
//      (/events?tickers=…&with_nested_markets=true,一批一次请求),配到结果,存进
//      cross_pair:一个事件读到了就整个换掉;快照前 500 个事件里这一轮没配上的删掉;一天没
//      再读到的删掉。
// 一轮最多花 4 分半,超了就停在读到的那里。这一轮做了什么记在 config 的
// kalshi_sweep_run(JSON),/manage 的行情快照卡和 /compare 页面读它。
//
// 只读 Kalshi 公开行情,不带 key。数据只在页面上展示(标明来源、链回 Kalshi):不进数据
// 接口、CSV 导出、嵌入图卡,不推送,不进评分和战绩。没找到 Kalshi 对展示、转载行情数据
// 的许可条款,先这样保守着。
//
// 不打心跳:只喂展示页,理由和行情快照一样(worker/embeddedEngine.ts)。

export const KALSHI_RUN_KEY = "kalshi_sweep_run";
/** 每 10 分钟一轮。 */
export const KALSHI_STEP_SEC = 600;
/** 一轮最多花多久。 */
export const KALSHI_BUDGET_MS = 270_000;
/** 一轮里翻目录最多花多久:剩下的留给配对和报价。 */
export const KALSHI_CATALOG_BUDGET_MS = 200_000;
/** 一轮最多翻多少页目录(一页 200 个)。 */
export const KALSHI_CATALOG_PAGES = 300;
/** 目录翻完一遍以后,隔这么久重翻一遍。 */
export const KALSHI_CATALOG_REFRESH_SEC = 6 * 3600;
/** 两次请求之间等多久。 */
export const KALSHI_SPACING_MS = 400;
/** Polymarket 一边:快照里 24h 成交最大的多少个事件拿去配。 */
export const KALSHI_PM_EVENTS = 500;
/** 配上的事件里,一轮最多给多少个读报价(按 Polymarket 一边的 24h 成交)。 */
export const KALSHI_QUOTE_EVENTS = 200;
/** 一次按票号读几个事件。 */
export const KALSHI_BATCH = 20;
/** 一批里没把市场嵌进来的事件,一轮最多单独读几个。 */
export const KALSHI_FALLBACK_MAX = 10;
/** 跑成过,但这么久没再跑成一轮(每 10 分钟一轮,等于连着三轮没成):页面和运营页说停了。 */
export const KALSHI_STALE_AFTER_SEC = 40 * 60;
/** 配对行这么久没再读到报价就删。 */
export const CROSS_PAIR_KEEP_SEC = 24 * 3600;
/** 目录翻到一半出错,下一轮从出错那一页接着翻;同一遍连着这么多轮出错就从头翻。 */
export const KALSHI_LISTING_MAX_ERRORS = 3;
/** 这个标签的上游调用数在 /manage 的行情快照卡上。 */
export const KALSHI_LABELS = [KALSHI_LABEL] as const;

// ---------------------------------------------------------------- 目录(内存)

interface CatalogEntry {
  event: KalshiEvent;
  tokens: string[];
}

/** 引擎内存里的 Kalshi 目录。进程重启就没了,头一两轮重新翻。 */
export interface KalshiCatalog {
  entries: Map<string, CatalogEntry>;
  /** 每变一次加一:配对用的索引按它缓存。 */
  version: number;
  /** 最近一次翻完一遍的时刻;null = 这个进程还没翻完过。 */
  completeAt: number | null;
  /** 正在翻的这一遍:从哪个游标接着翻、这一遍见到了哪些、连着出错几轮。 */
  listing: {
    cursor: string | null;
    seen: Set<string>;
    startedAt: number;
    pages: number;
    errors: number;
  } | null;
  index: { version: number; ix: PairIndex<KalshiEvent> } | null;
}

export function createKalshiCatalog(): KalshiCatalog {
  return {
    entries: new Map(),
    version: 0,
    completeAt: null,
    listing: null,
    index: null,
  };
}

function mergeEvents(cat: KalshiCatalog, events: readonly KalshiEvent[]): void {
  const listing = cat.listing;
  let changed = false;
  for (const e of events) {
    listing?.seen.add(e.eventTicker);
    const had = cat.entries.get(e.eventTicker);
    if (
      had &&
      had.event.title === e.title &&
      had.event.subTitle === e.subTitle
    ) {
      had.event = e;
      continue;
    }
    cat.entries.set(e.eventTicker, { event: e, tokens: kalshiEventTokens(e) });
    changed = true;
  }
  if (changed) cat.version++;
}

// ---------------------------------------------------------------- 一轮的记录

export interface KalshiRun {
  startedAt: number;
  ms: number;
  /** 目录:内存里有几个事件,这一轮翻了几页,还在不在翻(没翻完一遍),最近一次翻完是什么时候。 */
  catalogEvents: number;
  catalogPages: number;
  catalogListing: boolean;
  catalogAt: number | null;
  /** Polymarket 一边拿去配的事件、配上的事件、读了报价的事件、没读到的批数。 */
  pmEvents: number;
  eventPairs: number;
  quotedEvents: number;
  quoteFailed: number;
  /** 这一轮存下的结果对。 */
  legPairs: number;
  /** 这一轮问了 Kalshi 几次、回了多少字节。 */
  requests: number;
  bytes: number;
  /** 时间到了,有一步没做完。 */
  timedOut: boolean;
  /** 第一个报错(只给运营页看)。 */
  error: string | null;
  /** 最近一轮存下了报价的时刻;null = 还没有过。 */
  lastOkAt: number | null;
}

const num = (v: unknown): number =>
  typeof v === "number" && Number.isFinite(v) ? v : 0;
const numOrNull = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;

export function readKalshiRun(db: DB): KalshiRun | null {
  const row = db
    .prepare("SELECT value FROM config WHERE key = ?")
    .get(KALSHI_RUN_KEY) as { value: string | null } | undefined;
  if (!row?.value) return null;
  try {
    const r = JSON.parse(row.value) as Partial<KalshiRun>;
    if (!(num(r.startedAt) > 0)) return null;
    return {
      startedAt: num(r.startedAt),
      ms: num(r.ms),
      catalogEvents: num(r.catalogEvents),
      catalogPages: num(r.catalogPages),
      catalogListing: r.catalogListing === true,
      catalogAt: numOrNull(r.catalogAt),
      pmEvents: num(r.pmEvents),
      eventPairs: num(r.eventPairs),
      quotedEvents: num(r.quotedEvents),
      quoteFailed: num(r.quoteFailed),
      legPairs: num(r.legPairs),
      requests: num(r.requests),
      bytes: num(r.bytes),
      timedOut: r.timedOut === true,
      error: typeof r.error === "string" ? r.error : null,
      lastOkAt: numOrNull(r.lastOkAt),
    };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- Polymarket 一边

interface LatestRow {
  conditionId: string;
  title: string | null;
  eventSlug: string | null;
  eventTitle: string | null;
  outcome0: string | null;
  outcome1: string | null;
  price: number | null;
  lastTrade: number | null;
  bid: number | null;
  ask: number | null;
  vol24: number | null;
  shortWindow: number;
  accepting: number;
}

/** 行情快照最近两轮见到的市场(短周期盘、不再接单的不要),按事件归组,成交最大的 n 个。 */
export function readPmEvents(
  db: DB,
  nowSec: number,
  n = KALSHI_PM_EVENTS,
): PmEvent[] {
  const rows = db
    .prepare(
      `SELECT condition_id AS conditionId, title, event_slug AS eventSlug,
              event_title AS eventTitle, outcome0, outcome1, price,
              last_trade AS lastTrade, bid, ask, vol24,
              short_window AS shortWindow, accepting
         FROM market_latest
        WHERE seen_at >= ? AND short_window = 0 AND accepting = 1`,
    )
    .all(nowSec - LATEST_FRESH_SEC) as LatestRow[];
  const pm: PmRow[] = rows.map((r) => ({
    ...r,
    shortWindow: r.shortWindow === 1,
    accepting: r.accepting === 1,
  }));
  return pmEventsFromRows(pm).slice(0, n);
}

// ---------------------------------------------------------------- 存

interface QuotedEvent {
  pm: PmEvent;
  kalshi: KalshiEvent;
  score: number;
  legs: LegPair[];
}

/**
 * 写一轮:读到报价的事件整个换掉;快照前 n 个事件里这一轮没配上的删掉(配对说不是了)。
 * 配上了但这一轮没读到报价的(排在 200 名以外、那一批没读到)留着上一次的,页面只用 30
 * 分钟以内的;一天没再读到的由 pruneCrossPairs 删掉。
 */
export function storeCrossPairs(
  db: DB,
  considered: readonly PmEvent[],
  pairedKeys: ReadonlySet<string>,
  quoted: readonly QuotedEvent[],
  nowSec: number,
): number {
  const del = db.prepare("DELETE FROM cross_pair WHERE pm_event = ?");
  const ins = db.prepare(
    `INSERT OR REPLACE INTO cross_pair
       (condition_id, side, pm_event, pm_label, kind, ticker, event_ticker, series_ticker,
        kalshi_title, kalshi_sub, kalshi_label, single, event_score, leg_score,
        status, close_ts, yes_bid, yes_ask, last_price, volume_24h, open_interest, quoted_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  let stored = 0;
  db.transaction(() => {
    for (const e of considered) if (!pairedKeys.has(e.key)) del.run(e.key);
    for (const q of quoted) {
      del.run(q.pm.key);
      for (const l of q.legs) {
        const k: KalshiMarket = l.kalshi;
        ins.run(
          l.pm.conditionId,
          l.pm.side,
          q.pm.key,
          l.pm.label,
          l.pm.kind,
          k.ticker,
          q.kalshi.eventTicker,
          q.kalshi.seriesTicker,
          q.kalshi.title,
          q.kalshi.subTitle,
          kalshiLegLabel(k),
          l.single ? 1 : 0,
          round4(q.score),
          round4(l.score),
          k.status,
          k.closeTs,
          k.yesBid,
          k.yesAsk,
          k.lastPrice,
          k.volume24h,
          k.openInterest,
          nowSec,
        );
        stored++;
      }
    }
  })();
  return stored;
}

/** 一天没再读到报价的行删掉(每一轮都做:快照停了、配对没跑的轮次也删)。 */
export function pruneCrossPairs(db: DB, nowSec: number): number {
  return db
    .prepare("DELETE FROM cross_pair WHERE quoted_at < ?")
    .run(nowSec - CROSS_PAIR_KEEP_SEC).changes;
}

const round4 = (v: number): number => Math.round(v * 10_000) / 10_000;

// ---------------------------------------------------------------- 一轮

export interface KalshiSweepDeps {
  fetcher?: KalshiFetcher;
  nowSec?: () => number;
  nowMs?: () => number;
  /** 两次请求之间等一下;默认 400 毫秒。 */
  spacing?: () => Promise<void>;
  /** 算的时候让出事件循环;默认 setImmediate。 */
  yieldNow?: () => Promise<void>;
}

const yieldToLoop = (): Promise<void> =>
  new Promise((resolve) => setImmediate(resolve));
const errText = (e: unknown): string =>
  e instanceof Error ? e.message : String(e);

/** 一轮。从不抛:三步各自 try/catch,这一轮的记录照写。 */
export async function runKalshiPass(
  db: DB,
  cat: KalshiCatalog,
  deps: KalshiSweepDeps = {},
): Promise<KalshiRun> {
  const clock = deps.nowSec ?? (() => Math.floor(Date.now() / 1000));
  const nowMs = deps.nowMs ?? Date.now;
  const spacing =
    deps.spacing ??
    (() => new Promise<void>((r) => setTimeout(r, KALSHI_SPACING_MS)));
  const yieldNow = deps.yieldNow ?? yieldToLoop;
  const fetcher = deps.fetcher ? { fetcher: deps.fetcher } : {};
  const startedAt = clock();
  const startedMs = nowMs();
  const deadlineMs = startedMs + KALSHI_BUDGET_MS;
  const prior = readKalshiRun(db);
  const run: KalshiRun = {
    startedAt,
    ms: 0,
    catalogEvents: 0,
    catalogPages: 0,
    catalogListing: false,
    catalogAt: null,
    pmEvents: 0,
    eventPairs: 0,
    quotedEvents: 0,
    quoteFailed: 0,
    legPairs: 0,
    requests: 0,
    bytes: 0,
    timedOut: false,
    error: null,
    lastOkAt: prior?.lastOkAt ?? null,
  };
  const note = (e: unknown) => {
    run.error ??= errText(e).slice(0, 300);
  };

  // ---- 1. 目录
  try {
    const due =
      cat.listing == null &&
      (cat.completeAt == null ||
        startedAt - cat.completeAt >= KALSHI_CATALOG_REFRESH_SEC);
    if (due) {
      cat.listing = {
        cursor: null,
        seen: new Set(),
        startedAt,
        pages: 0,
        errors: 0,
      };
    }
    const listing = cat.listing;
    if (listing) {
      const read = await fetchKalshiEvents({
        ...fetcher,
        nowMs,
        maxPages: KALSHI_CATALOG_PAGES,
        budgetMs: Math.min(
          KALSHI_CATALOG_BUDGET_MS,
          Math.max(0, deadlineMs - nowMs()),
        ),
        cursor: listing.cursor,
        pause: spacing,
        onPage: (events) => mergeEvents(cat, events),
      });
      run.catalogPages = read.pages;
      run.requests += read.pages + (read.stop === "error" ? 1 : 0);
      run.bytes += read.bytes;
      listing.pages += read.pages;
      if (read.complete) {
        for (const k of [...cat.entries.keys()]) {
          if (!listing.seen.has(k)) cat.entries.delete(k);
        }
        cat.version++;
        cat.completeAt = clock();
        cat.listing = null;
      } else if (read.stop === "error") {
        listing.cursor = read.next ?? listing.cursor;
        listing.errors++;
        note(`catalog: ${read.error}`);
        if (listing.errors >= KALSHI_LISTING_MAX_ERRORS) {
          // 同一遍连着几轮出错:游标可能过期了,下一轮从头翻(已经读到的事件留着)
          cat.listing = null;
        }
      } else {
        listing.cursor = read.next;
        listing.errors = 0;
      }
    }
  } catch (e) {
    note(`catalog: ${errText(e)}`);
  }
  run.catalogEvents = cat.entries.size;
  run.catalogListing = cat.listing != null;
  run.catalogAt = cat.completeAt;

  // ---- 2. 配对 + 3. 报价
  if (cat.completeAt == null) {
    run.error ??= "目录还没翻完一遍,这一轮不配对";
  } else {
    try {
      await pairAndQuote(db, cat, run, {
        fetcher,
        clock,
        nowMs,
        deadlineMs,
        spacing,
        yieldNow,
        note,
      });
    } catch (e) {
      note(e);
    }
  }

  try {
    pruneCrossPairs(db, clock());
  } catch (e) {
    note(`prune failed: ${errText(e)}`);
  }

  run.ms = Math.max(0, nowMs() - startedMs);
  if (run.quotedEvents > 0) run.lastOkAt = startedAt;
  try {
    db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run(
      KALSHI_RUN_KEY,
      JSON.stringify(run),
    );
  } catch (e) {
    note(`write failed: ${errText(e)}`);
  }
  return run;
}

async function pairAndQuote(
  db: DB,
  cat: KalshiCatalog,
  run: KalshiRun,
  ctx: {
    fetcher: { fetcher?: KalshiFetcher };
    clock: () => number;
    nowMs: () => number;
    deadlineMs: number;
    spacing: () => Promise<void>;
    yieldNow: () => Promise<void>;
    note: (e: unknown) => void;
  },
): Promise<void> {
  const pm = readPmEvents(db, ctx.clock());
  run.pmEvents = pm.length;
  if (pm.length === 0) return;
  if (!cat.index || cat.index.version !== cat.version) {
    const docs = [...cat.entries.values()].map((e) => ({
      item: e.event,
      tokens: e.tokens,
    }));
    cat.index = {
      version: cat.version,
      ix: await kalshiEventIndex(docs, ctx.yieldNow),
    };
  }
  const pairs = await pairEventsAsync(pm, cat.index.ix, ctx.yieldNow);
  run.eventPairs = pairs.length;
  const pairedKeys = new Set(pairs.map((p) => p.a.key));
  const chosen = [...pairs]
    .sort((x, y) => y.a.vol24 - x.a.vol24)
    .slice(0, KALSHI_QUOTE_EVENTS);

  const quoted: QuotedEvent[] = [];
  let fallbacks = 0;
  for (let i = 0; i < chosen.length; i += KALSHI_BATCH) {
    if (ctx.nowMs() >= ctx.deadlineMs) {
      run.timedOut = true;
      break;
    }
    if (i > 0) await ctx.spacing();
    const batch = chosen.slice(i, i + KALSHI_BATCH);
    try {
      const r = await fetchKalshiEventsByTicker(
        batch.map((p) => p.b.eventTicker),
        ctx.fetcher,
      );
      run.requests++;
      run.bytes += r.bytes;
      // 问的一个都没回:不像是都关了,像是上游不认 tickers 了。当成这一批没读到,旧行留着。
      if (r.events.length === 0) {
        run.quoteFailed++;
        ctx.note(
          `quotes: none of ${batch.length} events came back (${r.foreign} others)`,
        );
        continue;
      }
      const byTicker = new Map(r.events.map((e) => [e.event.eventTicker, e]));
      for (const p of batch) {
        const got = byTicker.get(p.b.eventTicker);
        // 这一批没回它:多半刚关了,当成配不上(删掉旧行),等下一遍目录把它去掉
        if (!got) {
          quoted.push({ pm: p.a, kalshi: p.b, score: p.score, legs: [] });
          continue;
        }
        let markets = got.markets;
        if (markets == null && fallbacks < KALSHI_FALLBACK_MAX) {
          fallbacks++;
          await ctx.spacing();
          try {
            const m = await fetchKalshiMarkets(p.b.eventTicker, ctx.fetcher);
            run.requests++;
            run.bytes += m.bytes;
            markets = m.markets;
          } catch (e) {
            run.requests++;
            ctx.note(`markets: ${errText(e)}`);
          }
        }
        if (markets == null) continue;
        quoted.push(quotedEvent(p, got.event, markets));
      }
    } catch (e) {
      run.requests++;
      run.quoteFailed++;
      ctx.note(`quotes: ${errText(e)}`);
    }
    await ctx.yieldNow();
  }
  run.quotedEvents = quoted.length;
  run.legPairs = storeCrossPairs(db, pm, pairedKeys, quoted, ctx.clock());
}

function quotedEvent(
  p: Paired<PmEvent, KalshiEvent>,
  fresh: KalshiEvent,
  markets: readonly KalshiMarket[],
): QuotedEvent {
  return {
    pm: p.a,
    kalshi: fresh,
    score: p.score,
    legs: pairLegs(p.a, fresh, markets, p.score),
  };
}

/** 引擎日志里的一行。 */
export function kalshiLogLine(r: KalshiRun): string {
  return (
    `[kalshi] catalog ${r.catalogEvents} events` +
    (r.catalogPages ? ` (+${r.catalogPages} pages)` : "") +
    (r.catalogListing ? ", listing" : "") +
    ` · pairs ${r.eventPairs}/${r.pmEvents} events, quoted ${r.quotedEvents}` +
    (r.quoteFailed ? `, ${r.quoteFailed} batches failed` : "") +
    `, ${r.legPairs} outcomes` +
    ` · ${r.requests} requests, ${(r.bytes / 1e6).toFixed(1)} MB` +
    (r.timedOut ? " · out of time" : "") +
    ` · ${(r.ms / 1000).toFixed(1)}s` +
    (r.error ? ` · ${r.error}` : "")
  );
}

/**
 * 要不要记一行警告:有一批报价没读到、超时,或者有报错而这一轮什么都没读到(目录还没翻完
 * 一遍那句不算:进程刚起来的头一两轮都是它)。
 */
export function kalshiNeedsWarn(r: KalshiRun): boolean {
  return (
    r.quoteFailed > 0 ||
    r.timedOut ||
    (r.error != null &&
      !r.error.startsWith("目录还没翻完一遍") &&
      r.quotedEvents === 0 &&
      r.catalogPages === 0)
  );
}

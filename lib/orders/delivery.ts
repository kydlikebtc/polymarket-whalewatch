import { recordLatency } from "../alertLatency";
import { formatWalletRecordLine, type MarketFees } from "../alert";
import { MAX_PUSHES_PER_CYCLE, SEND_MIN_GAP_MS } from "../alertEngine";
import type { DB } from "../db";
import { isPermanentSendError } from "../telegram";
import type { OrderMessageRef, OrderReplyRef, OrderSender } from "../tgTargets";
import { DEFAULT_ORDER_ENGINE } from "./config";
import { lastNotifyBeforeOf } from "./follow";
import { findMergeLeader, mergeGroupOf, recordMerge } from "./eventMerge";
import {
  formatOrderAdd,
  formatOrderExit,
  formatOrderFold,
  formatOrderMerged,
  formatOrderRoot,
  isStaticRoot,
  renderedHash,
  type OrderChainView,
  type OrderMessageExtras,
} from "./format";
import {
  completeQuote,
  OrderQuoteReader,
  QUOTE_GIVE_UP_SEC,
  QUOTE_WAIT_MS,
  queueQuote,
  quoteFigures,
  recordQuote,
  takePendingQuotes,
  type BookReader,
  type BookReading,
  type PendingQuote,
  type QuoteFigures,
  type QuoteRef,
} from "./quotes";
import { tierOf } from "./tiers";
import {
  chainFills,
  loadOrderChainView,
  orderMessageExtras,
  type OrderRenderDeps,
} from "./view";
import {
  WalletLookupQueue,
  type WalletLookup,
  type WalletLookupQueueOptions,
} from "./walletLookups";

// 合单推送的 Telegram 投递（拆单聚合 S11，「推送管线」）。引擎只写 order_events，这里每轮读正式
// 模式（mode = live）的事件，发根消息、原地编辑：
//
// 1. 首发和回复。open、flip（反手链的首发）、add（加码）、exit（撤退、清仓）事件按先后发，共用每轮
//    15 条（同逐笔路径的 MAX_PUSHES_PER_CYCLE）。先抢占（push_state 从空改成 claimed）再发：瞬时
//    失败这一轮到此为止，永久失败记 failed，合单留档。发出去的消息编号登记进 order_messages。
//    - 首发：超出预算的记 folded，合成一条「📦 本轮另有 N 张合单」；瞬时失败把抢占改回去，下一轮
//      重发；链上末笔成交已经过去 30 分钟的不再发（同逐笔路径回补窗口的上限），记 failed。读者已知
//      的金额记成消息上的累计。反手链的首发回复在旧链的根消息下面。
//    - 回复（S12）：挂在这条链的根消息下面，没有根消息的目标（首发被折叠、失败，或者目标是后来才
//      加的）发成独立消息。内容是事件那一刻的快照。超出预算的留到下一轮，不折叠；判定已经过去 30
//      分钟的不再发。根消息是在判定之后才发出去的（首发晚发了），根消息上已经是那之后的累计，这条
//      回复记 folded 不发；同一条链后面又有了新的撤退（清仓盖过撤退）也一样。加码瞬时失败：读者
//      已知的金额改回这条之前的值，事件改回空，下一轮引擎重新判定，要发就把它原地换成那一刻的
//      累计（lib/orders/follow.ts），只发一条。撤退、清仓瞬时失败：改回空，下一轮重发。
// 2. 定稿编辑。final 事件把根消息改成「已收单」，每轮最多 5 条；没轮到的留到下一轮，收单 30 分钟
//    后还没改成就放弃（记 failed）。定型的根消息（单笔、买入链上没有卖出）和逐笔提醒一样，不编辑。
//    名单外钱包的战绩查到后补的静默编辑（S14，见下）和定稿共用这 5 条，定型的根消息也补这一次。
// 3. 进行中的编辑。链的版本号比消息上的新、又没有待办的定稿时，改一次，每轮最多 5 条，同一条
//    消息两次编辑（或者发出后第一次编辑）至少隔 editMinGapSec。没轮到的不补，下一次变化或收单时
//    自然会被覆盖。
//
// 目标：只发给、只改现在收合单推送的目标（订阅了大额、没暂停、没删的，每轮读一次）。别的目标
// 上的旧消息不挑出来，不占限速器的位置；目标恢复后，跟进期里落后的消息照常改到链此刻的样子。
// 一个这样的目标都没有时和 Telegram 整体没配置一样，这一轮什么都不做，事件留着：之后有了目标，
// 链上末笔还在 30 分钟内的首发照发，更早的不再发，定稿同样 30 分钟后放弃。
//
// 现价段（S13，./quotes.ts）：发送、定稿编辑、回复的那一刻离末笔成交超过 quoteAfterSec（60 秒）时，
// 消息里多一段现价（成交于 N 前、现价比均价贵多少、回报保留率、现在跟 $100）。首发和回复在发之前
// 读盘口（最多等 1.5 秒，超时照发、不带价格行），定稿在编辑之前读（这一轮的预算用完了就留到下一
// 轮，收单 5 分钟后不再等），进行中的编辑不读、30 秒内读过的才用上。每条发出去的首发都在
// order_quotes 留一行 post 读数：发之前读了的就记那一次，没读的排着，这一轮最后用剩下的预算在后台
// 补读，5 分钟没轮到的放弃。每轮最多读 8 次，同一个代币 30 秒内复用同一次读数。没给 getBook 时不读、
// 不记，消息和改动前一样。
//
// 名单外钱包的质量行（S14，./walletLookups.ts）：消息里的「钱包战绩 · …」和做市嫌疑行只读
// wallet_stats。首发发出去时钱包不在聪明钱名单里、库里又没有它 24 小时内的一行，就排进后台查询
// （一次一个，每 5 分钟最多 20 个，排 30 分钟没轮到的放弃）。查到以后，这段时间里首发没带这一行的链
// rev 加一：进行中的合单下一次编辑自然带上这一行；已经收单、或者根消息定型（单笔）的补一次静默编辑，
// 和定稿编辑共用每轮的预算，离末笔成交超过 quoteAfterSec 时也和定稿一样先读盘口。首发已经带了这一行
// （那一行过了 24 小时）的只刷新缓存，不改消息，排在等着补的后面。查不到的不写这一行。合单推送关掉时
// 不查也不补，排着的、等着补的都清掉。没给 lookupWalletStats 时不查。
//
// 限速：发送、编辑、汇总共用一个限速器，任意两次调用至少隔 3.2 秒（同 SEND_MIN_GAP_MS），
// 状态跨轮保留。一次调用是一个动作：发给全部目标、或者改全部目标里的同一条，和逐笔路径一样
// 逐个目标紧接着发。编辑不带「成交于」那一行（编辑不提醒读者，这一行会过时）；消息正文按
// 「不带这一行」的样子记哈希，内容没变就不调接口。

/** 每轮首发和跟进回复合起来最多几条。 */
export const ORDER_OPENS_PER_ROUND = MAX_PUSHES_PER_CYCLE;
/** 每轮定稿编辑最多几条。 */
export const ORDER_FINAL_EDITS_PER_ROUND = 5;
/** 每轮进行中的编辑最多几条。 */
export const ORDER_LIVE_EDITS_PER_ROUND = 5;
/** 收单后这么久还没改成「已收单」就放弃。 */
export const ORDER_FINAL_GIVE_UP_SEC = 30 * 60;
/** 链上末笔成交过去这么久，首发不再发（同逐笔路径回补窗口的上限）。 */
export const ORDER_OPEN_STALE_SEC = 30 * 60;

export interface OrderDeliveryDeps extends Omit<OrderRenderDeps, "db"> {
  db: DB;
  /** 每轮取一次发送器；undefined 是 Telegram 整体没配置（一个目标都没有）。 */
  sender: () => OrderSender | undefined;
  /** 一次发送（首发、汇总）外面包一层，记推送健康；默认直接跑。 */
  wrapPost?: <T>(run: () => Promise<T>) => Promise<T>;
  /** 任意两次调用至少隔多少毫秒，默认 SEND_MIN_GAP_MS。 */
  minGapMs?: number;
  sleep?: (ms: number) => Promise<void>;
  /** 毫秒时钟（限速和「成交于」用），默认 Date.now。 */
  clockMs?: () => number;
  budgets?: Partial<OrderDeliveryBudgets>;
  /**
   * 读一个代币的两边的簿（现价段，S13；worker 传 lib/orderBook.ts 的 fetchBook）。没给就不读：消息
   * 里没有价格行，也不记 order_quotes。
   */
  getBook?: BookReader;
  /** 读一次盘口最多等多久（毫秒；发送、定稿、回复之前和后台补读都是它），默认 QUOTE_WAIT_MS（1.5 秒）。 */
  quoteWaitMs?: number;
  /** 每轮最多读几次盘口，默认 QUOTE_READS_PER_ROUND（8）。 */
  quoteReads?: number;
  /**
   * 名单外钱包的战绩（S14）：查一个钱包、结果写回 wallet_stats，返回查到了没有（worker 传
   * getWalletStats）。没给就不查：库里有的照写，没有的不写。
   */
  lookupWalletStats?: WalletLookup;
  /** 后台查询的预算，默认一次一个、每 5 分钟 20 个、排 30 分钟放弃、2 分钟不回让位（测试改小）。 */
  lookupOptions?: WalletLookupQueueOptions;
}

export interface OrderDeliveryBudgets {
  opens: number;
  finals: number;
  edits: number;
}

export interface OrderDeliveryInput {
  /** 这一轮的时刻（引擎时钟）：判陈旧、放弃、编辑间隔。 */
  nowSec: number;
  /** 逐笔规则的门槛（全小单那句和汇总用）。 */
  minUsd: number;
  /** 同一条消息两次编辑至少隔多少秒（合单配置的 editMinGapSec）。 */
  editMinGapSec: number;
  /** 离末笔成交超过多少秒的发送、编辑带现价段（合单配置的 quoteAfterSec），默认 60。 */
  quoteAfterSec?: number;
  /** 回报保留率低于它标「已跑远」（合单配置的 staleRetention），默认 0.5。 */
  staleRetention?: number;
  /**
   * 这一轮合单推送开着没有（orderPushLive）。名单外钱包的后台查询和静默编辑（S14）只在开着时做：
   * false 时排着的查询、等着补的静默编辑都清掉，正在查的那个回来以后也不补。没给当作开着。
   */
  walletLookups?: boolean;
  /**
   * 同事件合并（S30，./eventMerge.ts）：开着时，同一钱包几秒内在同一事件里买入的首发并进先发的那条
   * 消息（编辑它，多一行盘口），不单独发。没给当作关：投递和改动之前一样。
   */
  eventMerge?: boolean;
}

export interface OrderDeliveryResult {
  /** 发出的首发（含反手链的首发；并进别的消息的也算）。 */
  sent: number;
  /** 发出的回复（加码、撤退、清仓）。 */
  replies: number;
  /** 超出每轮预算、并进汇总的首发。 */
  folded: number;
  /** 被根消息或更新的撤退盖过去、不再发的回复。 */
  superseded: number;
  /** 永久失败的首发和回复（合单留档）。 */
  failed: number;
  /** 太晚了不再发的首发和回复、放弃的定稿。 */
  expired: number;
  /** 做完的定稿（改成「已收单」，或者没有要改的）。 */
  finals: number;
  /** 进行中的编辑（调了接口的）。 */
  edits: number;
  /** 这一轮调了几次 Telegram（发送、编辑、汇总）。 */
  calls: number;
  /** 这一轮读了几次盘口（复用的不算）。 */
  quotes: number;
  /** 这一轮开始查的名单外钱包（S14）。 */
  lookups: number;
  /** 补的静默编辑（S14，调了接口的）。 */
  refreshed: number;
  /** 首发或回复瞬时失败、这一轮提前停下时的错误。 */
  error?: unknown;
}

const emptyResult = (): OrderDeliveryResult => ({
  sent: 0,
  replies: 0,
  folded: 0,
  superseded: 0,
  failed: 0,
  expired: 0,
  finals: 0,
  edits: 0,
  calls: 0,
  quotes: 0,
  lookups: 0,
  refreshed: 0,
});

interface EventRow {
  id: number;
  root_id: number;
  order_id: number;
  kind: string;
  usd: number;
  known_before: number | null;
  payload: string;
  created_at: number;
}

const OPENING_KINDS: ReadonlySet<string> = new Set(["open", "flip"]);

function parsePayload(text: string): Record<string, unknown> {
  try {
    const p = JSON.parse(text) as unknown;
    return p && typeof p === "object" && !Array.isArray(p)
      ? (p as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

const num = (v: unknown, fallback = 0): number =>
  typeof v === "number" && Number.isFinite(v) ? v : fallback;

/** 链的均价（现价段和它比）；份额是 0 时退回首笔的价格。 */
const chainVwap = (v: OrderChainView): number =>
  v.shares > 0 ? v.usd / v.shares : v.first.price;

interface MessageRow extends OrderMessageRef {
  renderedRev: number;
  renderedHash: string | null;
  /** 上一次发出或编辑的时刻。 */
  lastAt: number;
}

export class OrderDelivery {
  private readonly db: DB;
  private readonly minGapMs: number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly clock: () => number;
  private readonly budgets: OrderDeliveryBudgets;
  /** 上一次调用结束的时刻（毫秒）；跨轮保留。 */
  private lastCallAtMs: number | null = null;
  /** 盘口读取（预算、30 秒复用）；没给 getBook 是 null。缓存跨轮保留。 */
  private readonly quotes: OrderQuoteReader | null;
  private readonly quoteWaitMs: number;
  /** 名单外钱包的后台查询（S14）；没给 lookupWalletStats 是 null。 */
  private readonly lookups: WalletLookupQueue | null;
  /** 等着补一次静默编辑的链 → 查到的时刻（S14）。 */
  private readonly refresh = new Map<number, number>();
  /** 这一轮合单推送开着没有（S14）：开着时才看查询的队列。 */
  private lookupsLive = false;
  /** 这一轮现在收合单推送的目标（同事件合并找先发的那条消息用）。 */
  private active: ReadonlySet<string> = new Set();

  constructor(private readonly deps: OrderDeliveryDeps) {
    this.db = deps.db;
    this.minGapMs = deps.minGapMs ?? SEND_MIN_GAP_MS;
    this.sleep =
      deps.sleep ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms)));
    this.clock = deps.clockMs ?? (() => Date.now());
    this.budgets = {
      opens: deps.budgets?.opens ?? ORDER_OPENS_PER_ROUND,
      finals: deps.budgets?.finals ?? ORDER_FINAL_EDITS_PER_ROUND,
      edits: deps.budgets?.edits ?? ORDER_LIVE_EDITS_PER_ROUND,
    };
    this.quotes = deps.getBook
      ? new OrderQuoteReader(deps.getBook, { readsPerRound: deps.quoteReads })
      : null;
    this.quoteWaitMs = deps.quoteWaitMs ?? QUOTE_WAIT_MS;
    this.lookups = deps.lookupWalletStats
      ? new WalletLookupQueue(
          deps.db,
          deps.lookupWalletStats,
          deps.lookupOptions,
        )
      : null;
  }

  /** 一轮投递。没有正式模式的事件时只是几次带索引的查询。 */
  async runRound(input: OrderDeliveryInput): Promise<OrderDeliveryResult> {
    const out = emptyResult();
    this.lookupsLive = input.walletLookups !== false;
    // 合单推送关着（S14）：不查名单外钱包，也不补静默编辑；排着的、等着补的都清掉。
    if (!this.lookupsLive) this.dropLookups();
    const sender = this.deps.sender();
    if (!sender) return out;
    const started = this.clock();
    // 发送那一刻（「成交于」用）：这一轮的时刻加上这一轮实际过去的秒数（等限速、查上游）。
    const sendNowSec = () =>
      input.nowSec + Math.max(0, Math.floor((this.clock() - started) / 1000));
    const active: ReadonlySet<string> = new Set(sender.activeKeys());
    if (active.size === 0) return out;
    this.active = active;
    this.quotes?.beginRound(input.nowSec);
    this.applyLookups(input.nowSec);
    const stopped = await this.sends(sender, input, sendNowSec, out);
    if (!stopped) {
      // 定稿和静默编辑共用每轮的定稿预算。
      const finalsBudget = { used: 0 };
      const pendingFinals = await this.finals(
        sender,
        active,
        input,
        sendNowSec,
        finalsBudget,
        out,
      );
      const waiting = await this.refreshes(
        sender,
        active,
        input,
        sendNowSec,
        finalsBudget,
        pendingFinals,
        out,
      );
      await this.liveEdits(sender, active, input, sendNowSec, waiting, out);
      await this.backgroundQuotes(input, sendNowSec);
    }
    out.quotes = this.quotes?.reads ?? 0;
    this.tickLookups(out);
    return out;
  }

  // 名单外钱包的查询（S14）不等这一轮发完：每次调用 Telegram 之前（查询和等限速的几秒重叠）和这一轮的
  // 最后各看一次队列，前一个查完就开始下一个（一轮发得多时要几十秒，只在最后看一次的话一轮最多开始一个）。
  // 额度的窗口按这一刻的真实时刻算，不取整（按这一轮的走表、或者按整秒算，会早几秒放进第 21 个）。
  private tickLookups(out: OrderDeliveryResult): void {
    if (!this.lookups || !this.lookupsLive) return;
    out.lookups += this.lookups.tick(this.clock() / 1000).started;
  }

  // 合单推送关掉（S14）：排着的查询、等着补的静默编辑都不做了（回退时说停就停）。
  private dropLookups(): void {
    this.lookups?.clear();
    this.refresh.clear();
  }

  // 查到了的名单外钱包（S14）：首发没带这一行的链 rev 加一，进行中的合单下一次编辑自然带上那一行；
  // 已经收单、或者根消息定型（单笔，之后不会再编辑）的记下来，补一次静默编辑（重新排版和消息上的一样
  // 时不调接口，比如查到的那一行写不出战绩行）。
  private applyLookups(nowSec: number): void {
    if (!this.lookups) return;
    const bump = this.db.prepare(
      "UPDATE order_chains SET rev = rev + 1 WHERE root_id = ?",
    );
    for (const found of this.lookups.takeFound()) {
      for (const rootId of found.roots) {
        const v = loadOrderChainView(this.db, rootId);
        if (!v) continue;
        bump.run(rootId);
        if ((!v.open || isStaticRoot(v)) && !this.refresh.has(rootId)) {
          this.refresh.set(rootId, nowSec);
        }
      }
    }
  }

  // 离末笔成交超过 quoteAfterSec：这次发送或编辑要带现价段。
  private wantsQuote(
    input: OrderDeliveryInput,
    atSec: number,
    lastFillTs: number,
  ): boolean {
    return (
      this.quotes != null &&
      atSec - lastFillTs >
        (input.quoteAfterSec ?? DEFAULT_ORDER_ENGINE.quoteAfterSec)
    );
  }

  private figures(
    read: BookReading,
    side: "BUY" | "SELL",
    vwap: number,
    fees: MarketFees | null | undefined,
    input: OrderDeliveryInput,
  ): QuoteFigures {
    return quoteFigures({
      reading: read,
      side,
      vwap,
      fees,
      staleRetention:
        input.staleRetention ?? DEFAULT_ORDER_ENGINE.staleRetention,
    });
  }

  // 限速器：离上一次调用结束不到 minGapMs 就先等；调用结束（成功或失败）记下时刻。等之前先看一次查询的
  // 队列。
  private async call<T>(out: OrderDeliveryResult, run: () => Promise<T>) {
    this.tickLookups(out);
    if (this.lastCallAtMs != null) {
      const wait = this.lastCallAtMs + this.minGapMs - this.clock();
      if (wait > 0) await this.sleep(wait);
    }
    out.calls++;
    try {
      return await run();
    } finally {
      this.lastCallAtMs = this.clock();
    }
  }

  private post(
    sender: OrderSender,
    html: string,
    replyTo?: ReadonlyMap<string, OrderReplyRef>,
  ) {
    const run = () => sender.post(html, replyTo);
    return this.deps.wrapPost ? this.deps.wrapPost(run) : run();
  }

  private extras(
    v: OrderChainView,
    input: OrderDeliveryInput,
  ): Promise<OrderMessageExtras> {
    const { db, getSmart, getMarketMeta, getAges, publicUrl, ageWaitMs } =
      this.deps;
    return orderMessageExtras(
      { db, getSmart, getMarketMeta, getAges, publicUrl, ageWaitMs },
      v,
      { nowSec: input.nowSec, minUsd: input.minUsd },
    );
  }

  // 抢占：push_state 从 from 改成 to，改成了返回 true（两个进程各跑一遍也只有一个抢到）。
  private cas(id: number, from: string, to: string, nowSec?: number): boolean {
    return (
      this.db
        .prepare(
          `UPDATE order_events SET push_state = ?, claimed_at = COALESCE(?, claimed_at)
            WHERE id = ? AND push_state = ?`,
        )
        .run(to, nowSec ?? null, id, from).changes === 1
    );
  }

  // 一条链在现在收合单推送的目标里的根消息。
  private messages(rootId: number, active: ReadonlySet<string>): MessageRow[] {
    return (
      this.db
        .prepare(
          `SELECT id, target_key, chat_id, message_id, rendered_rev, rendered_hash,
                  COALESCE(edited_at, created_at) AS last_at
             FROM order_messages
            WHERE root_id = ? AND outlet = 'tg' AND role = 'root' AND state = 'live'
            ORDER BY id`,
        )
        .all(rootId) as {
        id: number;
        target_key: string;
        chat_id: string;
        message_id: string;
        rendered_rev: number;
        rendered_hash: string | null;
        last_at: number;
      }[]
    )
      .filter((r) => active.has(r.target_key))
      .map((r) => ({
        id: r.id,
        targetKey: r.target_key,
        chatId: r.chat_id,
        messageId: r.message_id,
        renderedRev: r.rendered_rev,
        renderedHash: r.rendered_hash,
        lastAt: r.last_at,
      }));
  }

  private markRendered(
    ids: readonly number[],
    rev: number,
    hash: string | null,
    editedAt: number | null,
  ): void {
    const up = this.db.prepare(
      `UPDATE order_messages
          SET rendered_rev = MAX(rendered_rev, ?), rendered_hash = COALESCE(?, rendered_hash),
              edited_at = COALESCE(?, edited_at)
        WHERE id = ?`,
    );
    for (const id of ids) up.run(rev, hash, editedAt, id);
  }

  // 把一条链的根消息改成此刻的样子。返回调了接口没有，以及有没有瞬时失败的消息。
  private async renderEdit(
    sender: OrderSender,
    v: OrderChainView,
    msgs: readonly MessageRow[],
    input: OrderDeliveryInput,
    out: OrderDeliveryResult,
    read: BookReading | null = null,
    /** 静默编辑（S14）：不管消息上的版本号、定型的根消息也改；内容没变照样不调接口。 */
    force = false,
  ): Promise<{ called: boolean; transient: boolean }> {
    const behind = force
      ? [...msgs]
      : msgs.filter((m) => m.renderedRev < v.rev);
    if (behind.length === 0) return { called: false, transient: false };
    // 同事件合并（S30）：这条链的消息是合并的那一条，按整组改，不按单张。
    const group = mergeGroupOf(this.db, v.rootId);
    if (group) {
      const r = await this.editMerged(sender, group, behind, input, out);
      return { called: r.called, transient: r.transient };
    }
    // 定型的根消息（单笔、买入链上没有卖出）和逐笔提醒逐字相同，之后不编辑（静默编辑除外）。
    if (!force && isStaticRoot(v)) {
      this.markRendered(
        behind.map((m) => m.id),
        v.rev,
        null,
        null,
      );
      return { called: false, transient: false };
    }
    const x = await this.extras(v, input);
    const quote = read
      ? this.figures(read, v.side, chainVwap(v), x.fees, input)
      : null;
    const html = formatOrderRoot(v, { ...x, quote });
    const hash = renderedHash(html);
    const same = behind.filter((m) => m.renderedHash === hash);
    this.markRendered(
      same.map((m) => m.id),
      v.rev,
      null,
      null,
    );
    const todo = behind.filter((m) => m.renderedHash !== hash);
    if (todo.length === 0) return { called: false, transient: false };
    const results = await this.call(out, () => sender.edit(todo, html));
    const nowSec = input.nowSec;
    let transient = false;
    for (const m of todo) {
      const r = results.get(m.id);
      if (r === "ok" || r === "unchanged") {
        this.markRendered([m.id], v.rev, hash, nowSec);
      } else if (r === "failed") {
        transient = true;
      }
      // gone：发送器已经把登记行标成 dead。skipped：目标暂停了或者不再订阅大额，这次不碰。
    }
    return { called: true, transient };
  }

  // 一条链在全部目标里还在的根消息，按目标键（回复挂在它下面）。
  private replyRefs(rootId: number): Map<string, OrderReplyRef> {
    const rows = this.db
      .prepare(
        `SELECT target_key, chat_id, message_id FROM order_messages
          WHERE root_id = ? AND outlet = 'tg' AND role = 'root' AND state = 'live'
          ORDER BY id`,
      )
      .all(rootId) as {
      target_key: string;
      chat_id: string;
      message_id: string;
    }[];
    const out = new Map<string, OrderReplyRef>();
    for (const r of rows) {
      const id = Number(r.message_id);
      if (Number.isSafeInteger(id) && !out.has(r.target_key)) {
        out.set(r.target_key, { chatId: r.chat_id, messageId: id });
      }
    }
    return out;
  }

  // 发出去的消息登记进 order_messages。
  private register(
    e: EventRow,
    posted: Awaited<ReturnType<OrderSender["post"]>>,
    role: "root" | "reply",
    rev: number,
    hash: string,
    nowSec: number,
  ): void {
    const ins = this.db.prepare(
      `INSERT OR IGNORE INTO order_messages
         (root_id, event_id, outlet, target_key, chat_id, message_id, role, rendered_rev,
          rendered_hash, state, created_at)
       VALUES (?, ?, 'tg', ?, ?, ?, ?, ?, ?, 'live', ?)`,
    );
    for (const p of posted) {
      if (p.messageId == null) continue;
      ins.run(
        e.root_id,
        e.id,
        p.targetKey,
        p.chatId,
        String(p.messageId),
        role,
        rev,
        hash,
        nowSec,
      );
    }
  }

  // 1. 首发和回复。返回 true 表示瞬时失败、这一轮到此为止。
  private async sends(
    sender: OrderSender,
    input: OrderDeliveryInput,
    sendNowSec: () => number,
    out: OrderDeliveryResult,
  ): Promise<boolean> {
    const rows = this.db
      .prepare(
        `SELECT id, root_id, order_id, kind, usd, known_before, payload, created_at FROM order_events
          WHERE mode = 'live' AND push_state = '' AND kind IN ('open', 'flip', 'add', 'exit')
          ORDER BY id`,
      )
      .all() as EventRow[];
    const folded: { usd: number; title: string }[] = [];
    const budget = { used: 0 };
    for (const e of rows) {
      const stop = OPENING_KINDS.has(e.kind)
        ? await this.sendOpening(
            sender,
            e,
            input,
            sendNowSec,
            out,
            folded,
            budget,
          )
        : await this.sendReply(sender, e, input, sendNowSec, out, budget);
      if (stop) return true;
    }
    if (folded.length > 0) {
      // 尽力而为：汇总发不出去只记日志，被折叠的合单都已入库。
      try {
        await this.call(out, () =>
          this.post(sender, formatOrderFold(folded, input.minUsd)),
        );
      } catch (err) {
        console.error(
          `[orders] fold summary send failed (${folded.length} folded, all recorded):`,
          err,
        );
      }
    }
    return false;
  }

  // 首发（open，或者反手链的 flip）。返回 true 表示瞬时失败、这一轮到此为止。
  private async sendOpening(
    sender: OrderSender,
    e: EventRow,
    input: OrderDeliveryInput,
    sendNowSec: () => number,
    out: OrderDeliveryResult,
    folded: { usd: number; title: string }[],
    budget: { used: number },
  ): Promise<boolean> {
    const v = loadOrderChainView(this.db, e.root_id);
    if (!v) {
      if (this.cas(e.id, "", "failed", input.nowSec)) out.failed++;
      return false;
    }
    if (input.nowSec - v.lastTs > ORDER_OPEN_STALE_SEC) {
      if (this.cas(e.id, "", "failed", input.nowSec)) {
        out.expired++;
        console.warn(
          `[orders] ${e.kind} for chain #${e.root_id} not sent: last fill ${input.nowSec - v.lastTs}s ago (> ${ORDER_OPEN_STALE_SEC}s)`,
        );
      }
      return false;
    }
    if (budget.used >= this.budgets.opens) {
      if (this.cas(e.id, "", "folded", input.nowSec)) {
        folded.push({ usd: v.usd, title: v.title });
        out.folded++;
      }
      return false;
    }
    if (!this.cas(e.id, "", "claimed", input.nowSec)) return false;
    budget.used++;
    // 同事件合并（S30）：能并进先发的那条消息就改那一条，不单独发。
    if (input.eventMerge === true && e.kind === "open") {
      const merged = await this.mergeOpening(sender, e, v, input, out);
      if (merged !== null) return merged;
    }
    // 反手链的首发回复在旧链的根消息下面。
    const flipOf =
      e.kind === "flip"
        ? (v.flip?.flipOf ?? num(parsePayload(e.payload).flipOf, NaN))
        : NaN;
    const replyTo = Number.isSafeInteger(flipOf)
      ? this.replyRefs(flipOf)
      : undefined;
    try {
      // 资质和语境先查（钱包年龄最多等 1.5 秒，和限速的等待叠在一起），发送那一刻才定「成交于」和
      // 要不要现价段：离末笔成交超过 quoteAfterSec 就先读盘口（最多等 1.5 秒，30 秒内读过的复用）。
      const x = await this.extras(v, input);
      const vwap = chainVwap(v);
      const got: { read: BookReading | null } = { read: null };
      const quoteOf = () =>
        got.read ? this.figures(got.read, v.side, vwap, x.fees, input) : null;
      const posted = await this.call(out, async () => {
        if (this.quotes && this.wantsQuote(input, sendNowSec(), v.lastTs)) {
          got.read = await this.quotes.read(
            v.asset,
            sendNowSec(),
            this.quoteWaitMs,
          );
        }
        return this.post(
          sender,
          formatOrderRoot(v, {
            ...x,
            quote: quoteOf(),
            lagSec: sendNowSec() - v.lastTs,
          }),
          replyTo,
        );
      });
      const sentAtSec = sendNowSec();
      const quote = quoteOf();
      const hash = renderedHash(formatOrderRoot(v, { ...x, quote }));
      this.db.transaction(() => {
        this.register(e, posted, "root", v.rev, hash, input.nowSec);
        // 提醒延迟（Y25）：合单首发，成交时间取发出时的末笔（和消息里「成交于」同一个口径）。
        if (posted.length > 0) {
          recordLatency(this.db, {
            alertKey: `order:${e.root_id}`,
            kind: "order",
            outlet: "telegram",
            tradeTs: v.lastTs,
            seenAt: input.nowSec,
            sentAt: sentAtSec,
          });
        }
        this.db
          .prepare(
            "UPDATE order_events SET push_state = 'sent' WHERE id = ? AND push_state = 'claimed'",
          )
          .run(e.id);
        // 读者已知的金额只在首发和回复时更新：记成这条消息上的累计。
        this.db
          .prepare(
            "UPDATE order_chains SET known_usd = ?, known_tier = ?, last_notify_at = ? WHERE root_id = ?",
          )
          .run(v.usd, tierOf(v.usd), input.nowSec, e.root_id);
        // 每条发出去的首发留一行 post 读数：发之前读了的记那一次；没读的（离成交不到 quoteAfterSec，
        // 或者这一轮的预算用完了）排着，等后台补读。
        if (this.quotes) {
          const ref: QuoteRef = {
            rootId: e.root_id,
            orderId: e.order_id,
            eventId: e.id,
            kind: "post",
            lastFillTs: v.lastTs,
            vwap,
          };
          if (got.read && quote) recordQuote(this.db, ref, got.read, quote);
          else queueQuote(this.db, ref, input.nowSec);
        }
      })();
      out.sent++;
      // 名单外钱包、库里没有它 24 小时内的战绩（S14）：排进后台查询。这条首发没带战绩行的（没有那一行，
      // 或者那一行写不出），查到后补到消息上；带了的（那一行过了 24 小时）只刷新缓存。
      if (this.lookups && !x.smart) {
        this.lookups.enqueue(
          v.wallet,
          formatWalletRecordLine(x.walletRecord) ? null : e.root_id,
          input.nowSec,
        );
      }
      return false;
    } catch (err) {
      if (isPermanentSendError(err)) {
        // 毒消息：重发也不会成，合单留档，不挡后面的。
        this.cas(e.id, "claimed", "failed");
        out.failed++;
        console.error(
          `[orders] permanent send failure for chain #${e.root_id} — kept, not retried:`,
          err,
        );
        return false;
      }
      // 瞬时失败：抢占改回去，下一轮重发。Telegram 多半整体不通，这一轮后面的都不再试。
      this.db
        .prepare(
          "UPDATE order_events SET push_state = '', claimed_at = NULL WHERE id = ? AND push_state = 'claimed'",
        )
        .run(e.id);
      out.error = err;
      console.error(
        `[orders] send failed for chain #${e.root_id} — will retry next round:`,
        err,
      );
      return true;
    }
  }

  // 同事件合并（S30）的整组正文。
  private async mergedHtml(
    group: readonly number[],
    input: OrderDeliveryInput,
  ): Promise<string | null> {
    const views = group
      .map((id) => loadOrderChainView(this.db, id))
      .filter((v): v is OrderChainView => v != null);
    if (views.length === 0) return null;
    const x = await this.extras(views[0], input);
    const ev = this.db
      .prepare(
        "SELECT event_title FROM market_latest WHERE condition_id = ? AND event_title IS NOT NULL",
      )
      .get(views[0].conditionId.toLowerCase()) as
      | { event_title: string }
      | undefined;
    return formatOrderMerged(views, x, ev?.event_title ?? null);
  }

  // 同事件合并（S30）：同一条 Telegram 消息在组里每条链下面各登记了一行，改完以后这条消息的每一行都记成
  // 这一次的正文、各自链此刻的版本号（不然另一条链下一次会拿旧的哈希再改一遍）。
  private markMerged(
    group: readonly number[],
    m: MessageRow,
    hash: string,
    editedAt: number | null,
  ): void {
    this.db
      .prepare(
        `UPDATE order_messages
            SET rendered_rev = MAX(rendered_rev,
                  COALESCE((SELECT rev FROM order_chains c WHERE c.root_id = order_messages.root_id), 0)),
                rendered_hash = ?, edited_at = COALESCE(?, edited_at)
          WHERE outlet = 'tg' AND role = 'root' AND chat_id = ? AND message_id = ?
            AND root_id IN (SELECT value FROM json_each(?))`,
      )
      .run(hash, editedAt, m.chatId, m.messageId, JSON.stringify(group));
  }

  // 把合并的那条消息改成整组此刻的样子。ok 是改成了（或者内容没变）的那几条。
  private async editMerged(
    sender: OrderSender,
    group: readonly number[],
    msgs: readonly MessageRow[],
    input: OrderDeliveryInput,
    out: OrderDeliveryResult,
  ): Promise<{ called: boolean; transient: boolean; ok: MessageRow[] }> {
    const html = await this.mergedHtml(group, input);
    if (html == null) return { called: false, transient: false, ok: [] };
    const hash = renderedHash(html);
    const ok: MessageRow[] = [];
    for (const m of msgs) {
      if (m.renderedHash === hash) {
        this.markMerged(group, m, hash, null);
        ok.push(m);
      }
    }
    const todo = msgs.filter((m) => m.renderedHash !== hash);
    if (todo.length === 0) return { called: false, transient: false, ok };
    const results = await this.call(out, () => sender.edit(todo, html));
    let transient = false;
    for (const m of todo) {
      const r = results.get(m.id);
      if (r === "ok" || r === "unchanged") {
        this.markMerged(group, m, hash, input.nowSec);
        ok.push(m);
      } else if (r === "failed") {
        transient = true;
      }
    }
    return { called: true, transient, ok };
  }

  // 首发并进同一事件先发的那条消息（S30）。并不进去（没有能并的、那条消息在现在的目标里都不在了、
  // 改不成）返回 null，照常单独发；瞬时失败返回 true（这一轮到此为止，下一轮重来）；并进去了返回 false。
  private async mergeOpening(
    sender: OrderSender,
    e: EventRow,
    v: OrderChainView,
    input: OrderDeliveryInput,
    out: OrderDeliveryResult,
  ): Promise<boolean | null> {
    const leader = findMergeLeader(this.db, {
      rootId: e.root_id,
      wallet: v.wallet,
      side: v.side,
      conditionId: v.conditionId,
      eventSlug: v.eventSlug,
      firstTs: v.firstTs,
    });
    if (leader == null) return null;
    const msgs = this.messages(leader, this.active);
    if (msgs.length === 0) return null;
    recordMerge(this.db, e.root_id, leader, input.nowSec);
    const undo = () =>
      this.db
        .prepare("DELETE FROM order_event_merges WHERE root_id = ?")
        .run(e.root_id);
    let r: Awaited<ReturnType<OrderDelivery["editMerged"]>>;
    try {
      r = await this.editMerged(
        sender,
        mergeGroupOf(this.db, leader) ?? [leader, e.root_id],
        msgs,
        input,
        out,
      );
    } catch (err) {
      undo();
      throw err;
    }
    if (r.ok.length === 0) {
      undo();
      if (!r.transient) return null;
      this.db
        .prepare(
          "UPDATE order_events SET push_state = '', claimed_at = NULL WHERE id = ? AND push_state = 'claimed'",
        )
        .run(e.id);
      console.error(
        `[orders] merge edit failed for chain #${e.root_id} into #${leader} — will retry next round`,
      );
      return true;
    }
    this.db.transaction(() => {
      // 这条链在合并的那条消息上各目标登记一行：回复挂在它下面，之后的编辑也从这里找到它。
      const ins = this.db.prepare(
        `INSERT OR IGNORE INTO order_messages
           (root_id, event_id, outlet, target_key, chat_id, message_id, role, rendered_rev,
            rendered_hash, state, created_at, edited_at)
         SELECT ?, ?, 'tg', target_key, chat_id, message_id, 'root', ?, rendered_hash, 'live', ?, edited_at
           FROM order_messages WHERE id = ?`,
      );
      for (const m of r.ok) ins.run(e.root_id, e.id, v.rev, input.nowSec, m.id);
      this.db
        .prepare(
          "UPDATE order_events SET push_state = 'sent' WHERE id = ? AND push_state = 'claimed'",
        )
        .run(e.id);
      this.db
        .prepare(
          "UPDATE order_chains SET known_usd = ?, known_tier = ?, last_notify_at = ? WHERE root_id = ?",
        )
        .run(v.usd, tierOf(v.usd), input.nowSec, e.root_id);
      if (this.quotes) {
        queueQuote(
          this.db,
          {
            rootId: e.root_id,
            orderId: e.order_id,
            eventId: e.id,
            kind: "post",
            lastFillTs: v.lastTs,
            vwap: chainVwap(v),
          },
          input.nowSec,
        );
      }
    })();
    out.sent++;
    return false;
  }

  // 回复（加码、撤退、清仓）。返回 true 表示瞬时失败、这一轮到此为止。
  private async sendReply(
    sender: OrderSender,
    row: EventRow,
    input: OrderDeliveryInput,
    sendNowSec: () => number,
    out: OrderDeliveryResult,
    budget: { used: number },
  ): Promise<boolean> {
    const opening = (
      this.db
        .prepare(
          "SELECT push_state FROM order_events WHERE root_id = ? AND kind IN ('open', 'flip') AND seq = 0",
        )
        .get(row.root_id) as { push_state: string } | undefined
    )?.push_state;
    // 首发还没发出去（等着重发、正在发、全小单压着）：回复等它。
    if (opening === "" || opening === "claimed" || opening === "held") {
      return false;
    }
    // 首发没到读者那里（被折叠、失败、太晚没发）：读者没见过这条链，回复不单独发。
    if (opening !== "sent") {
      if (this.cas(row.id, "", "folded", input.nowSec)) out.superseded++;
      return false;
    }
    // 根消息在判定之后才发出去：上面已经是那之后的累计。同一条链后面又有了新的撤退：发新的那条。
    const firstRoot = this.db
      .prepare(
        "SELECT MIN(created_at) AS at FROM order_messages WHERE root_id = ? AND outlet = 'tg' AND role = 'root'",
      )
      .get(row.root_id) as { at: number | null };
    const laterExit =
      row.kind === "exit" &&
      this.db
        .prepare(
          "SELECT 1 FROM order_events WHERE root_id = ? AND kind = 'exit' AND id > ? AND push_state != 'failed' LIMIT 1",
        )
        .get(row.root_id, row.id) != null;
    if ((firstRoot.at != null && firstRoot.at >= row.created_at) || laterExit) {
      if (this.cas(row.id, "", "folded", input.nowSec)) out.superseded++;
      return false;
    }
    const v = loadOrderChainView(this.db, row.root_id);
    if (!v) {
      if (this.cas(row.id, "", "failed", input.nowSec)) out.failed++;
      return false;
    }
    // 陈旧：判定、或者引起它的那笔成交（加码看链上的末笔买入，撤退看末笔卖出）已经过去 30 分钟。
    const lastFillTs =
      row.kind === "exit"
        ? ((
            this.db
              .prepare(
                "SELECT MAX(last_ts) AS ts FROM orders WHERE root_id = ? AND role = 'exit'",
              )
              .get(row.root_id) as { ts: number | null }
          ).ts ?? row.created_at)
        : v.lastTs;
    const age = input.nowSec - Math.min(row.created_at, lastFillTs);
    if (age > ORDER_OPEN_STALE_SEC) {
      if (this.cas(row.id, "", "failed", input.nowSec)) {
        out.expired++;
        // 读者没收到这条加码：已知的金额改回去（不再判定，等链上进来新的成交）。
        if (row.kind === "add") this.revertKnown(row, false);
        console.warn(
          `[orders] ${row.kind} reply for chain #${row.root_id} not sent: ${age}s old (> ${ORDER_OPEN_STALE_SEC}s)`,
        );
      }
      return false;
    }
    if (budget.used >= this.budgets.opens) return false;
    if (!this.cas(row.id, "", "claimed", input.nowSec)) return false;
    budget.used++;
    // 抢到之后再读一次：引擎可能刚把这条加码原地换成了新的累计。
    const e = this.db
      .prepare(
        "SELECT id, root_id, order_id, kind, usd, known_before, payload, created_at FROM order_events WHERE id = ?",
      )
      .get(row.id) as EventRow;
    try {
      // 现价段：发送那一刻离引起它的那笔成交超过 quoteAfterSec 才读盘口，读到了才写。
      const got: {
        read: BookReading | null;
        reply: {
          html: string;
          quote: QuoteFigures | null;
          vwap: number;
        } | null;
      } = { read: null, reply: null };
      const posted = await this.call(out, async () => {
        if (this.quotes && this.wantsQuote(input, sendNowSec(), lastFillTs)) {
          got.read = await this.quotes.read(
            v.asset,
            sendNowSec(),
            this.quoteWaitMs,
          );
        }
        got.reply = await this.renderReply(
          v,
          e,
          input,
          got.read,
          sendNowSec() - lastFillTs,
        );
        return this.post(sender, got.reply.html, this.replyRefs(e.root_id));
      });
      const reply = got.reply!;
      this.db.transaction(() => {
        this.register(
          e,
          posted,
          "reply",
          v.rev,
          renderedHash(reply.html),
          input.nowSec,
        );
        if (got.read && reply.quote) {
          recordQuote(
            this.db,
            {
              rootId: e.root_id,
              orderId: e.order_id,
              eventId: e.id,
              kind: "follow",
              lastFillTs,
              vwap: reply.vwap,
            },
            got.read,
            reply.quote,
          );
        }
        this.db
          .prepare(
            "UPDATE order_events SET push_state = 'sent' WHERE id = ? AND push_state = 'claimed'",
          )
          .run(e.id);
        if (e.kind === "add") {
          // 引擎判定时已经把读者已知记成了这条的累计；退回过又照原样发出去的，在这里补上。
          this.db
            .prepare(
              `UPDATE order_chains
                  SET known_usd = MAX(COALESCE(known_usd, 0), ?), known_tier = MAX(COALESCE(known_tier, 0), ?),
                      last_notify_at = MAX(COALESCE(last_notify_at, 0), ?)
                WHERE root_id = ?`,
            )
            .run(e.usd, tierOf(e.usd), e.created_at, e.root_id);
        }
      })();
      out.replies++;
      return false;
    } catch (err) {
      if (isPermanentSendError(err)) {
        this.cas(e.id, "claimed", "failed");
        out.failed++;
        console.error(
          `[orders] permanent ${e.kind} reply failure for chain #${e.root_id} — kept, not retried:`,
          err,
        );
        return false;
      }
      this.db.transaction(() => {
        this.db
          .prepare(
            "UPDATE order_events SET push_state = '', claimed_at = NULL WHERE id = ? AND push_state = 'claimed'",
          )
          .run(e.id);
        // 读者没收到：已知的金额改回这条之前的值，下一轮引擎重新判定（./follow.ts）。
        if (e.kind === "add") this.revertKnown(e, true);
      })();
      out.error = err;
      console.error(
        `[orders] ${e.kind} reply failed for chain #${e.root_id} — will retry next round:`,
        err,
      );
      return true;
    }
  }

  // 一条没发出去的加码：链上读者已知的金额改回它之前的值（链的已知还是它的累计时才改）。recheck 时
  // 下一轮引擎重新判定这条链（pending_add），要发就把这条原地换成那一刻的累计。
  private revertKnown(e: EventRow, recheck: boolean): void {
    if (e.known_before == null) return;
    this.db
      .prepare(
        `UPDATE order_chains
            SET known_usd = ?, known_tier = ?, last_notify_at = COALESCE(?, last_notify_at),
                pending_add = CASE WHEN ? THEN 1 ELSE pending_add END
          WHERE root_id = ? AND known_usd = ?`,
      )
      .run(
        e.known_before,
        tierOf(e.known_before),
        lastNotifyBeforeOf(e.payload),
        recheck ? 1 : 0,
        e.root_id,
        e.usd,
      );
  }

  // 回复的正文：事件那一刻的快照。加码的回报行按引擎在那一刻看到的成交算（不调上游以外的东西）。
  // read 是发之前读到的盘口（没读是 null）：加码按这一刻的均价比（卖出链比买一价），撤退、清仓按
  // 卖出均价比买一价。
  private async renderReply(
    v: OrderChainView,
    e: EventRow,
    input: OrderDeliveryInput,
    read: BookReading | null,
    lagSec: number,
  ): Promise<{ html: string; quote: QuoteFigures | null; vwap: number }> {
    const p = parsePayload(e.payload);
    const { publicUrl } = this.deps;
    if (e.kind === "exit") {
      const snap = {
        level: num(p.level),
        exitUsd: num(p.exitUsd),
        exitShares: num(p.exitShares),
        shares: num(p.shares),
        usd: num(p.usd, e.usd),
        sinceFirstSec: num(p.sinceFirstSec),
      };
      const vwap = snap.exitShares > 0 ? snap.exitUsd / snap.exitShares : 0;
      const quote =
        read && vwap > 0 ? this.figures(read, "SELL", vwap, null, input) : null;
      return {
        html: formatOrderExit(v, snap, { publicUrl, quote, lagSec }),
        quote,
        vwap,
      };
    }
    const asOf: OrderChainView = {
      ...v,
      fillList: chainFills(this.db, e.root_id, e.created_at).map((f) => ({
        size: f.size,
        price: f.price,
      })),
    };
    const { db, getSmart, getMarketMeta } = this.deps;
    // 回复里没有资质段和 🆕：不等钱包年龄。
    const x = await orderMessageExtras(
      { db, getSmart, getMarketMeta, publicUrl },
      asOf,
      { nowSec: input.nowSec, minUsd: input.minUsd },
    );
    const shares = num(p.shares);
    const vwap = shares > 0 ? e.usd / shares : chainVwap(v);
    const quote = read ? this.figures(read, v.side, vwap, x.fees, input) : null;
    return {
      html: formatOrderAdd(
        v,
        {
          usd: e.usd,
          knownBefore: e.known_before ?? num(p.knownBefore),
          shares,
          orders: num(p.orders, 1),
          fills: num(p.fills, 1),
          sinceFirstSec: num(p.sinceFirstSec),
        },
        { ...x, quote, lagSec },
      ),
      quote,
      vwap,
    };
  }

  // 2. 定稿编辑。返回还留着没做的定稿属于哪些链（进行中的编辑不碰它们）。
  private async finals(
    sender: OrderSender,
    active: ReadonlySet<string>,
    input: OrderDeliveryInput,
    nowSec: () => number,
    budget: { used: number },
    out: OrderDeliveryResult,
  ): Promise<Set<number>> {
    const rows = this.db
      .prepare(
        `SELECT id, root_id, order_id, created_at FROM order_events
          WHERE mode = 'live' AND push_state = '' AND kind = 'final'
          ORDER BY id`,
      )
      .all() as EventRow[];
    // 同一条链的几条定稿一起做：改一次就是链此刻的样子。
    const byRoot = new Map<number, EventRow[]>();
    for (const e of rows) {
      const list = byRoot.get(e.root_id);
      if (list) list.push(e);
      else byRoot.set(e.root_id, [e]);
    }
    const pending = new Set<number>();
    const openState = this.db.prepare(
      "SELECT push_state FROM order_events WHERE root_id = ? AND kind IN ('open', 'flip') AND seq = 0",
    );
    for (const [rootId, events] of byRoot) {
      const done = (state: "sent" | "failed") => {
        let n = 0;
        for (const e of events) if (this.cas(e.id, "", state)) n++;
        return n;
      };
      const latest = Math.max(...events.map((e) => e.created_at));
      if (input.nowSec - latest > ORDER_FINAL_GIVE_UP_SEC) {
        out.expired += done("failed");
        continue;
      }
      const open = (openState.get(rootId) as { push_state: string } | undefined)
        ?.push_state;
      // 首发还没发出去（等着重发、正在发）：发的时候就是此刻的样子，定稿等它。
      if (open === "" || open === "claimed") {
        pending.add(rootId);
        continue;
      }
      const msgs = this.messages(rootId, active);
      const v = msgs.length > 0 ? loadOrderChainView(this.db, rootId) : null;
      // 没有可改的消息（首发被折叠、失败、全小单压着、没拿到编号，或者收到它的目标现在不收合单
      // 推送）：定稿没有要做的。
      if (!v) {
        out.finals += done("sent");
        continue;
      }
      const behind = msgs.some((m) => m.renderedRev < v.rev);
      if (behind && !isStaticRoot(v) && budget.used >= this.budgets.finals) {
        pending.add(rootId);
        continue;
      }
      // 现价段：编辑那一刻离末笔成交超过 quoteAfterSec，定稿编辑之前读一次盘口（时刻按这一轮的走表，
      // 前面发了多少条都算进去）。这一轮的预算用完了就留到下一轮，收单 5 分钟后不再等，照常改（不带
      // 价格行）。
      let read: BookReading | null = null;
      const at = nowSec();
      if (
        this.quotes &&
        behind &&
        !isStaticRoot(v) &&
        this.wantsQuote(input, at, v.lastTs)
      ) {
        read = await this.quotes.read(v.asset, at, this.quoteWaitMs);
        if (!read && input.nowSec - latest < QUOTE_GIVE_UP_SEC) {
          pending.add(rootId);
          continue;
        }
      }
      try {
        const r = await this.renderEdit(sender, v, msgs, input, out, read);
        if (read) {
          const last = events.reduce((a, b) => (b.id > a.id ? b : a));
          const vwap = chainVwap(v);
          recordQuote(
            this.db,
            {
              rootId,
              orderId: last.order_id,
              eventId: last.id,
              kind: "final",
              lastFillTs: v.lastTs,
              vwap,
            },
            read,
            this.figures(read, v.side, vwap, null, input),
          );
        }
        if (r.called) budget.used++;
        if (r.transient) {
          pending.add(rootId);
          continue;
        }
        out.finals += done("sent");
      } catch (err) {
        pending.add(rootId);
        console.error(`[orders] final edit failed for chain #${rootId}:`, err);
      }
    }
    return pending;
  }

  // 2b. 静默编辑（S14）。名单外钱包的战绩查到时，链上的合单已经收单、或者根消息定型（单笔）：之后
  // 不会再有编辑把那一行带上，就补改一次。和定稿编辑共用每轮的预算；离末笔成交超过 quoteAfterSec
  // 时和定稿一样先读盘口（这一轮的读数预算用完了就留到下一轮，查到 5 分钟后不再等，照常改、不带价格
  // 行），不记 order_quotes。定稿还没做的交给定稿（定稿就是链此刻的样子）；链又进行起来（单笔之后
  // 又进来一笔）的交给进行中的编辑；查到 30 分钟还没改成的放弃。返回进行中的编辑不碰的链：还没做的
  // 定稿和留到下一轮的静默编辑。
  private async refreshes(
    sender: OrderSender,
    active: ReadonlySet<string>,
    input: OrderDeliveryInput,
    nowSec: () => number,
    budget: { used: number },
    pendingFinals: ReadonlySet<number>,
    out: OrderDeliveryResult,
  ): Promise<Set<number>> {
    const waiting = new Set<number>(pendingFinals);
    for (const [rootId, since] of [...this.refresh]) {
      if (input.nowSec - since > ORDER_FINAL_GIVE_UP_SEC) {
        this.refresh.delete(rootId);
        continue;
      }
      if (pendingFinals.has(rootId)) {
        this.refresh.delete(rootId);
        continue;
      }
      const v = loadOrderChainView(this.db, rootId);
      const msgs = v ? this.messages(rootId, active) : [];
      if (!v || msgs.length === 0 || (v.open && !isStaticRoot(v))) {
        this.refresh.delete(rootId);
        continue;
      }
      if (budget.used >= this.budgets.finals) {
        waiting.add(rootId);
        continue;
      }
      let read: BookReading | null = null;
      const at = nowSec();
      if (this.quotes && this.wantsQuote(input, at, v.lastTs)) {
        read = await this.quotes.read(v.asset, at, this.quoteWaitMs);
        if (!read && input.nowSec - since < QUOTE_GIVE_UP_SEC) {
          waiting.add(rootId);
          continue;
        }
      }
      try {
        const r = await this.renderEdit(
          sender,
          v,
          msgs,
          input,
          out,
          read,
          true,
        );
        if (r.called) {
          budget.used++;
          out.refreshed++;
        }
        if (r.transient) {
          waiting.add(rootId);
          continue;
        }
        this.refresh.delete(rootId);
      } catch (err) {
        waiting.add(rootId);
        console.error(`[orders] silent edit failed for chain #${rootId}:`, err);
      }
    }
    return waiting;
  }

  // 3. 进行中的编辑。
  private async liveEdits(
    sender: OrderSender,
    active: ReadonlySet<string>,
    input: OrderDeliveryInput,
    nowSec: () => number,
    skip: ReadonlySet<number>,
    out: OrderDeliveryResult,
  ): Promise<void> {
    const gapSec = Math.max(0, input.editMinGapSec);
    const roots = this.db
      .prepare(
        `SELECT m.root_id AS root_id, MIN(COALESCE(m.edited_at, m.created_at)) AS last_at
           FROM order_chains c
           JOIN order_messages m ON m.root_id = c.root_id AND m.outlet = 'tg' AND m.state = 'live'
          WHERE c.tracking_until > ? AND c.ended_reason IS NULL AND c.mode = 'live'
            AND m.role = 'root' AND m.rendered_rev < c.rev
            AND COALESCE(m.edited_at, m.created_at) <= ?
            AND m.target_key IN (SELECT value FROM json_each(?))
          GROUP BY m.root_id
          ORDER BY last_at, m.root_id`,
      )
      .all(
        input.nowSec,
        input.nowSec - gapSec,
        JSON.stringify([...active]),
      ) as {
      root_id: number;
      last_at: number;
    }[];
    let used = 0;
    for (const { root_id: rootId } of roots) {
      if (used >= this.budgets.edits) break;
      if (skip.has(rootId)) continue;
      const v = loadOrderChainView(this.db, rootId);
      if (!v) continue;
      // 同一条消息两次编辑至少隔 editMinGapSec（发出后的第一次编辑从发出时算）。
      const msgs = this.messages(rootId, active).filter(
        (m) => m.renderedRev < v.rev && m.lastAt <= input.nowSec - gapSec,
      );
      if (msgs.length === 0) continue;
      // 进行中的编辑不读盘口：离末笔成交超过 quoteAfterSec 时，30 秒内读过的才用上（按这一轮的走表算）。
      const at = nowSec();
      const read =
        this.quotes && this.wantsQuote(input, at, v.lastTs)
          ? this.quotes.cached(v.asset, at)
          : null;
      try {
        const r = await this.renderEdit(sender, v, msgs, input, out, read);
        if (r.called) {
          used++;
          out.edits++;
        }
      } catch (err) {
        console.error(`[orders] edit failed for chain #${rootId}:`, err);
      }
    }
  }

  // 4. 后台读数（S13）：发出去的首发排着的 post 读数，用这一轮剩下的预算补上（同一个代币一次），
  // 轮不到的留到下一轮；排了 5 分钟还没读的放弃（expired）。几个代币一起读，和发送之前一样最多等
  // 1.5 秒（这一步在提醒循环的同一轮里，等的时候下一次抓成交也在等）。
  private async backgroundQuotes(
    input: OrderDeliveryInput,
    nowSec: () => number,
  ): Promise<void> {
    const quotes = this.quotes;
    if (!quotes) return;
    const { pending, expired } = takePendingQuotes(this.db, input.nowSec);
    if (expired > 0) {
      console.warn(
        `[orders] ${expired} post quote(s) given up: no read within ${QUOTE_GIVE_UP_SEC}s`,
      );
    }
    if (pending.length === 0) return;
    const byAsset = new Map<string, PendingQuote[]>();
    for (const q of pending) {
      const list = byAsset.get(q.asset);
      if (list) list.push(q);
      else byAsset.set(q.asset, [q]);
    }
    await Promise.all(
      [...byAsset].map(async ([asset, rows]) => {
        const read = await quotes.read(asset, nowSec(), this.quoteWaitMs);
        if (!read) return;
        for (const q of rows) {
          completeQuote(
            this.db,
            q.id,
            read,
            this.figures(read, q.side, q.vwap ?? 0, null, input),
          );
        }
      }),
    );
  }
}

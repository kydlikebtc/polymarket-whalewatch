import type { AlertConditions } from "../alertConditions";
import type { DB } from "../db";
import type { MarketMeta } from "../gamma";
import { tradeMarketContext } from "../gamma";
import { dedupKey, notionalUsd } from "../trades";
import type { Trade } from "../types";
import {
  markOrderEngineSince,
  ORDER_RULE_VERSION,
  orderPushLive,
  type OrderEngineConfig,
} from "./config";
import { followChain, pendingFollowRoots } from "./follow";
import {
  OrderRereads,
  type OrderRereadsOptions,
  type RereadSettled,
  type RereadTrades,
} from "./reread";
import { ORDER_CLOSE_GRACE_SEC } from "./replay";
import { orderKey } from "./sessionize";
import {
  appendFills,
  closeOrder,
  endOtherModeChains,
  exitOrderKey,
  fitsWindow,
  knownFillKeys,
  loadLiveState,
  markAnchored,
  persistExit,
  persistOrder,
  saveParams,
  type CloseReason,
  type EngineFill,
  type LiveChain,
  type LiveOrder,
  type OrderMode,
} from "./store";

// 合单引擎（拆单聚合 S10）。骑在提醒循环上，每轮拿到两样东西：这一轮抓到的成交，和逐笔规则这一轮
// 认可了哪几笔（runAlertCycle 的 onMatched）。同一钱包、同一结果代币、同一方向的成交按间隔归并成
// 合单；合单触发了才落库，之后同键的成交一到就并进去或挂到同一条跟进链上；静默超时就收单。
//
// 一轮的步骤：
// 1. 吃进成交：去掉吃过的，按提醒条件判能不能进合单（方向、价格区间、不低于抓取下限），再路由：
//    并进还开着的合单、挂到活跃的链上（立刻落库，role = add），或者进内存里的候选会话；
// 2. 补锚点：逐笔规则晚一轮才认可的成交，在候选会话里就标上，已经落库的就改库；
// 3. 触发：含锚点的候选会话，或者没有一笔单独过门槛、合计过门槛的候选会话（钱包和市场条件用
//    同样的函数再判一次，查不到就等下一轮），落库成合单；没有同键活跃链的成为根，开链、写 open；
// 4. 收单：静默超过间隔再加 15 秒宽限、或者从首笔起满最长时长再加宽限的合单收单，写 final；
//    静默超时的候选会话丢弃；
// 5. 到期的链从内存里拿掉，去重集合里过了时限的键清掉。
//
// 引擎自己不调用任何发送函数，只写 order_events。合单推送（config.push，S11）关着时 mode 记 shadow、
// 事件的 push_state 留空；开着时 mode 记 live，由投递（lib/orders/delivery.ts）读事件发送和编辑，
// 全小单推送关着时全小单根合单的首发记 held。推送开关翻动后的第一轮，另一种模式的活跃链全部结束、
// 还开着的合单收单，原因记 switch。
//
// 跟进（S12）：买入链上同一代币的卖出（不看提醒条件的方向和价格区间，抓取下限以上都算）挂到链上，
// 记成卖出合单；卖出到的时候买入还在候选会话里的（同一轮里先买后卖，或者买入在等锚点），等第 3 步
// 触发之后再挂。同一市场对立结果上的买入照常走候选会话，触发时成为新链的根，用 flip_of 指回旧链。
// 第 3 步之后判跟进（./follow.ts）：这一轮有新成交、新锚点的链，和压着加码的链，按规则写加码、
// 撤退、清仓；第 4 步收单之后，刚收了单的链再判一次（压着的加码在收单时补发）。清仓的链结束，
// 之后同一钱包再买按新的根处理。
//
// 起算时刻：进程启动时引擎已开着的，是逐笔规则的回补起点；运行中才打开的，是打开的那一刻。
// 早于起算时刻的成交只计入合计，不触发。
//
// 点名补读（S15，./reread.ts，开关 rereadOnFire）：新落库的合单（买入链上的卖出合单除外）在这一轮
// 的最后开始读触发时的那一次；该收单的合单先不收，等收单那一次读完（或者失败、超时）再收。读在
// 后台，结果在之后某一轮的开头落库：抓取下限以下的吃单成交计入合计，挂单成交落库不计入；有新成交
// 写进去的链再判一次跟进。每轮最多开始 6 次，超出的顺延。开关关着、或者没给 rereadTrades 时，和
// 改动前完全一样。

/** 去重集合里的键留到成交时间之后多久；更早的成交不再吃进。 */
export const ORDER_DEDUP_HOLD_SEC = 30 * 60;

export interface OrderEngineDeps {
  db: DB;
  /** 聪明钱名单（同步读库）。不给就当谁都不在名单里，只推聪明钱时全小单合单不触发。 */
  getSmart?: (wallets: string[]) => Record<string, unknown>;
  /** 钱包年龄（天），语义同逐笔规则：null 是查实了没有记录，缺席是没查到。 */
  getAges?: (wallets: string[]) => Promise<Record<string, number | null>>;
  /** 市场信息，距结算的条件用。 */
  getMarketMeta?: (
    conditionIds: string[],
  ) => Promise<Record<string, MarketMeta>>;
  /**
   * 点名补读（S15）按钱包和时间窗读一次（worker 传 rereadVia(getWalletTrades)）。不给就不补读，
   * rereadOnFire 开着也一样。
   */
  rereadTrades?: RereadTrades;
  /** 补读的预算和时限（测试改小），默认每轮 6 次、45 秒放弃。 */
  rereadOptions?: OrderRereadsOptions;
}

export interface OrderRoundInput {
  trades: readonly Trade[];
  conditions: AlertConditions;
  config: OrderEngineConfig;
  nowSec: number;
}

export interface OrderRoundResult {
  /** 这一轮新吃进的、能进合单的成交。 */
  ingested: number;
  /** 新落库的合单（触发的、挂到链上的、晚到锚点补出来的）。 */
  created: number;
  /** 其中新开的链。 */
  opened: number;
  /** 写进已有合单的成交。 */
  appended: number;
  /** 补上的锚点。 */
  anchored: number;
  closed: number;
  /** 静默超时丢弃的候选会话。 */
  dropped: number;
  /** 推送开关翻动后结束的链（另一种模式的）。 */
  switched: number;
  /** 写下的加码、撤退和清仓事件，新开的反手链。 */
  adds: number;
  exits: number;
  flips: number;
  /** 清仓之后结束的链。 */
  closedOut: number;
  /** 点名补读（S15）：这一轮开始读的次数，读完的次数（含失败、超时）和其中失败、超时的。 */
  rereads: number;
  rereadsDone: number;
  rereadsFailed: number;
  /** 补读写进去、计入合计的小单：笔数、金额。 */
  rereadFills: number;
  rereadUsd: number;
  /** 补读写进去、不计入的挂单成交：笔数、金额。 */
  makerFills: number;
  makerUsd: number;
  /** 该收单、还在等收单那一次补读的合单。 */
  closeWaiting: number;
}

interface Candidate {
  key: string;
  fills: EngineFill[];
  firstTs: number;
  lastTs: number;
  /** 全小单路径上钱包和市场条件的结论：pass、fail，或者还没判 / 上一轮没查到（undefined）。 */
  verdict?: "pass" | "fail";
}

const emptyResult = (): OrderRoundResult => ({
  ingested: 0,
  created: 0,
  opened: 0,
  appended: 0,
  anchored: 0,
  closed: 0,
  dropped: 0,
  switched: 0,
  adds: 0,
  exits: 0,
  flips: 0,
  closedOut: 0,
  rereads: 0,
  rereadsDone: 0,
  rereadsFailed: 0,
  rereadFills: 0,
  rereadUsd: 0,
  makerFills: 0,
  makerUsd: 0,
  closeWaiting: 0,
});

// 补读落库的结果加进这一轮的计数。
function addSettled(out: OrderRoundResult, r: RereadSettled): void {
  out.rereadsDone += r.done;
  out.rereadsFailed += r.failed;
  out.rereadFills += r.added;
  out.rereadUsd += r.addedUsd;
  out.makerFills += r.maker;
  out.makerUsd += r.makerUsd;
}

function toFill(
  t: Trade,
  caughtAt: number | null,
  anchored: boolean,
): EngineFill {
  return {
    key: dedupKey(t),
    wallet: t.proxyWallet.toLowerCase(),
    asset: t.asset,
    side: t.side,
    conditionId: t.conditionId,
    outcome: t.outcome,
    outcomeIndex: t.outcomeIndex,
    title: t.title,
    slug: t.slug,
    eventSlug: t.eventSlug,
    ts: t.timestamp,
    size: t.size,
    price: t.price,
    usd: notionalUsd(t),
    tx: t.transactionHash,
    caughtAt,
    anchored,
  };
}

const push = <V>(m: Map<string, V[]>, k: string, v: V) => {
  const list = m.get(k);
  if (list) list.push(v);
  else m.set(k, [v]);
};

export class OrderEngine {
  private readonly db: DB;
  private readonly deps: OrderEngineDeps;
  private startTs: number | null = null;
  private ingestFloorTs = 0;
  /** 这一次开始抓的时刻：在它之前发生的成交不记抓到时刻（见 EngineFill.caughtAt）。 */
  private liveFrom = 0;
  private readonly seen = new Map<string, number>();
  private readonly candidates = new Map<string, Candidate[]>();
  private readonly open = new Map<string, LiveOrder[]>();
  private readonly chains = new Map<string, LiveChain>();
  private readonly anchors = new Map<string, Trade>();
  /** 启动时载入、第一轮里收单的合单记 restart。 */
  private restartIds = new Set<number>();
  /** 上一次按哪种模式（shadow / live）清过另一种模式的活跃链；启动后还没清过是 null。 */
  private sweptMode: OrderMode | null = null;
  /** 关着的这一段里正式链收过没有（disable）；每次 start 清掉。 */
  private offSwept = false;
  /** 点名补读（S15）；没给 rereadTrades 是 null。 */
  private readonly rereads: OrderRereads | null;

  constructor(deps: OrderEngineDeps) {
    this.db = deps.db;
    this.deps = deps;
    this.rereads = deps.rereadTrades
      ? new OrderRereads(deps.db, deps.rereadTrades, deps.rereadOptions)
      : null;
  }

  get running(): boolean {
    return this.startTs != null;
  }

  /** 起算时刻；没在跑是 null。 */
  get startedAt(): number | null {
    return this.startTs;
  }

  /**
   * 开始跑：载入还开着的合单和活跃的链。startTs 是起算时刻，lookbackSec 是起算时刻之前还吃进
   * 多久的成交（只计入合计；重启时候选会话丢了，靠它补回来）。
   */
  start(startTs: number, lookbackSec: number, nowSec: number): void {
    this.stop();
    this.offSwept = false;
    this.startTs = startTs;
    this.ingestFloorTs = startTs - Math.max(0, lookbackSec);
    this.liveFrom = nowSec;
    // 影子期起点：这一次连续开着的第一次启动才写（重启不动它）。
    markOrderEngineSince(this.db, nowSec);
    this.loadState(nowSec);
    this.restartIds = new Set([...this.open.values()].flat().map((o) => o.id));
  }

  // 从库里载入还开着的合单和活跃的链（内存里原有的丢掉）。
  private loadState(nowSec: number): void {
    this.open.clear();
    this.chains.clear();
    const state = loadLiveState(this.db, nowSec);
    for (const o of state.orders) push(this.open, o.key, o);
    for (const c of state.chains) this.chains.set(c.key, c);
  }

  /**
   * 配置里关掉了引擎（每个关着的轮次都调，提醒循环 lib/orders/alertRound.ts）：在跑就停下；
   * 这一段关着的时间里第一次调用时，正式模式的活跃链全部结束、链上还开着的合单收单，原因记
   * switch，和合单推送从开到关的那一轮一样（关掉引擎，合单推送也就停了）。不收的话，已发出的
   * 根消息一直停在「进行中」，有延迟的 Discord 路由也永远等不到收单、发不出定稿卡片（阶段 1
   * 验收 F1）。影子的链不动：下次启动时按重启收单，和以前一样。进程启动时就关着、库里留着
   * 正式链的（上一个进程停在推送开着的时候），第一轮同样收掉。收单出错往外抛，下一轮再收。
   * 返回收掉的合单数和结束的链数，之后的轮次都是 0。
   */
  disable(nowSec: number): { closed: number; ended: number } {
    if (this.startTs != null) this.stop();
    if (this.offSwept) return { closed: 0, ended: 0 };
    const r = endOtherModeChains(this.db, "shadow", nowSec);
    this.offSwept = true;
    return r;
  }

  /** 停下：内存里的东西全部丢掉，库里的不动（还开着的合单下次启动时按重启收单）。 */
  stop(): void {
    this.startTs = null;
    this.seen.clear();
    this.candidates.clear();
    this.open.clear();
    this.chains.clear();
    this.anchors.clear();
    this.restartIds = new Set();
    this.sweptMode = null;
    this.rereads?.clear();
  }

  private caughtAt(t: Trade, nowSec: number): number | null {
    return t.timestamp >= this.liveFrom ? nowSec : null;
  }

  /** 交给 runAlertCycle 的 onMatched：逐笔规则写进 alerts 的成交。 */
  readonly noteMatched = (t: Trade): void => {
    if (this.startTs == null) return;
    this.anchors.set(dedupKey(t), t);
  };

  async runRound(input: OrderRoundInput): Promise<OrderRoundResult> {
    const out = emptyResult();
    if (this.startTs == null) return out;
    const { conditions, config, nowSec } = input;
    const liveStart = this.startTs;
    const live = orderPushLive(config);
    const mode: OrderMode = live ? "live" : "shadow";
    // 推送开关翻过（或者刚启动）：另一种模式的活跃链全部结束、还开着的合单收单，原因记 switch，
    // 之后的成交按这一种模式开新链。两个进程各清一遍也只收一次；清完从库里重新载入。
    if (this.sweptMode !== mode) {
      const r = endOtherModeChains(this.db, mode, nowSec);
      out.closed += r.closed;
      out.switched += r.ended;
      if (r.closed > 0 || r.ended > 0) this.loadState(nowSec);
      this.sweptMode = mode;
    }
    const gap = config.gapSec;
    const span = config.maxSpanSec;
    const quietSec = gap + ORDER_CLOSE_GRACE_SEC;
    const spanSec = span + ORDER_CLOSE_GRACE_SEC;
    const horizon = Math.max(this.ingestFloorTs, nowSec - ORDER_DEDUP_HOLD_SEC);
    const floorUsd = Math.min(config.floorUsd, conditions.minUsd);
    const minPrice = conditions.minPrice ?? 0;
    const maxPrice = conditions.maxPrice ?? 1;
    const eligible = (t: Trade) =>
      (conditions.side === "ALL" || t.side === conditions.side) &&
      t.price >= minPrice &&
      t.price <= maxPrice &&
      notionalUsd(t) >= floorUsd;

    let paramsHash: string | null = null;
    const params = () =>
      (paramsHash ??= saveParams(
        this.db,
        {
          ruleVersion: ORDER_RULE_VERSION,
          conditions,
          engine: {
            gapSec: gap,
            maxSpanSec: span,
            floorUsd: config.floorUsd,
            trackHours: config.trackHours,
            tiers: config.tiers,
          },
        },
        nowSec,
      ));
    const smartOf = (wallet: string) =>
      !!this.deps.getSmart?.([wallet])?.[wallet];
    /** 这一轮有新成交、新锚点的链（第 3 步之后判跟进）。 */
    const touched = new Set<number>();

    // 0. 点名补读（S15）：开关关着就把排着的、在读的都丢掉；开着时先把读回来的落库，写进了新成交的
    // 链和这一轮有新成交的链一样再判跟进。
    const rereads = config.rereadOnFire ? this.rereads : null;
    if (!rereads) this.rereads?.clear(nowSec);
    const settle = (): Set<number> => {
      if (!rereads) return new Set();
      const r = rereads.settle(nowSec);
      addSettled(out, r);
      for (const rootId of r.roots) touched.add(rootId);
      return r.roots;
    };
    settle();

    // 落库一组成交（触发、挂链、晚到的锚点），登记成内存里还开着的合单。chainOnly：只往活跃的链上挂。
    const persist = (
      fills: EngineFill[],
      smallOnly: boolean,
      chainOnly = false,
    ): boolean => {
      const res = persistOrder(this.db, {
        fills,
        nowSec,
        gapSec: gap,
        maxSpanSec: span,
        trackHours: config.trackHours,
        smallOnly,
        smart: smartOf(fills[0].wallet),
        mode,
        // 全小单推送关着：全小单根合单先不对读者开口（正式模式下首发压着），链上进来锚点成交时再开口。
        holdOpen: smallOnly && !config.smallOnlyPush,
        chainOnly,
        paramsHash: params(),
        ruleVersion: ORDER_RULE_VERSION,
      });
      if (!res) return false;
      if (res.created) {
        out.created++;
        rereads?.queueFire(res.order.id);
      } else out.appended += res.inserted;
      if (res.opened) out.opened++;
      if (res.flipOf != null) out.flips++;
      if (res.chain) this.chains.set(res.chain.key, res.chain);
      if (res.open) this.trackOpen(res.order);
      touched.add(res.order.rootId);
      return true;
    };

    // 买入链上同一代币的卖出：并进链上还开着的卖出合单，或者在链上开一张新的。挂不上（不是卖出、
    // 没有活跃的买入链、早于起算时刻、低于抓取下限，或者库里那条链已经结束了）返回 false。
    const exitTo = (f: EngineFill): boolean => {
      if (f.side !== "SELL" || f.ts < liveStart || f.usd < floorUsd) {
        return false;
      }
      const buyKey = orderKey({ ...f, side: "BUY" });
      const chain = this.chains.get(buyKey);
      if (!chain || chain.trackingUntil <= nowSec) return false;
      const k = exitOrderKey(chain.rootId);
      const target = [...(this.open.get(k) ?? [])]
        .reverse()
        .find((o) => fitsWindow(o, f.ts, gap, span));
      if (target) {
        const r = appendFills(this.db, target.id, [f], nowSec);
        if (r.open && r.order) {
          target.firstTs = r.order.firstTs;
          target.lastTs = r.order.lastTs;
          out.appended += r.inserted;
          touched.add(chain.rootId);
          return true;
        }
        this.dropOpen(target);
      }
      const res = persistExit(this.db, {
        rootId: chain.rootId,
        fills: [f],
        nowSec,
        gapSec: gap,
        maxSpanSec: span,
        mode,
        smart: smartOf(f.wallet),
        paramsHash: params(),
        ruleVersion: ORDER_RULE_VERSION,
      });
      if (!res) {
        this.forgetEndedChain(buyKey, chain.rootId, nowSec);
        return false;
      }
      if (res.created) out.created++;
      else out.appended += res.inserted;
      if (res.open) this.trackOpen(res.order);
      touched.add(chain.rootId);
      return true;
    };

    /** 这一轮收了单的链（收单之后再判一次跟进：压着的加码在收单时补发）。 */
    const closedRoots = new Set<number>();
    const closeWith = (
      o: LiveOrder,
      reason: (o: LiveOrder) => CloseReason | null,
    ) => {
      const r = closeOrder(this.db, o.id, reason, nowSec);
      if (r.status === "fresh") {
        o.firstTs = r.order.firstTs;
        o.lastTs = r.order.lastTs;
        return false;
      }
      this.dropOpen(o);
      if (r.status === "closed") {
        out.closed++;
        closedRoots.add(o.rootId);
      }
      return true;
    };

    // 判一条链的跟进（./follow.ts）；清仓结束的链从内存里拿掉，链上收了单的合单跟着拿掉。
    const followOpts = {
      nowSec,
      tiers: config.tiers,
      followMinGapSec: config.followMinGapSec,
    };
    const follow = (rootId: number) => {
      const r = followChain(this.db, rootId, followOpts);
      if (r.addEventId != null) out.adds++;
      if (r.exit) out.exits++;
      if (!r.ended) return;
      out.closedOut++;
      out.closed += r.closedOrderIds.length;
      const closedIds = new Set(r.closedOrderIds);
      for (const list of [...this.open.values()]) {
        for (const o of [...list]) if (closedIds.has(o.id)) this.dropOpen(o);
      }
      for (const [k, c] of this.chains) {
        if (c.rootId === rootId) this.chains.delete(k);
      }
    };
    const timedOut = (o: LiveOrder): CloseReason | null => {
      const quiet = nowSec - o.lastTs >= quietSec;
      const spanned = nowSec - o.firstTs >= spanSec;
      if (!quiet && !spanned) return null;
      if (this.restartIds.has(o.id)) return "restart";
      return quiet ? "gap" : "span";
    };

    // 一笔成交该去哪：买入链上的卖出合单、还开着的合单、活跃的链、候选会话。normal 是它按提醒条件
    // 能进合单（或者逐笔规则认可了它）；只因为能挂到买入链上才吃进来的卖出，挂不上就丢掉。
    const route = (f: EngineFill, normal = true) => {
      if (exitTo(f)) return;
      if (!normal) return;
      const k = orderKey(f);
      const opens = this.open.get(k) ?? [];
      // 接不上任何一张还开着的合单时，那几张照样按计时收单（第 4 步：静默超过间隔、或者满最长
      // 时长，再加宽限）：宽限是留给晚到的成交的，不因为同键来了一笔接不上的新成交就提前收。
      // 内存里的首末笔时间可能落后于库（别的进程刚并进了成交），落库时 persistOrder 按库里的
      // 时间再判一次接管。
      const target = [...opens]
        .reverse()
        .find((o) => fitsWindow(o, f.ts, gap, span));
      if (target) {
        const r = appendFills(this.db, target.id, [f], nowSec);
        if (r.open && r.order) {
          target.firstTs = r.order.firstTs;
          target.lastTs = r.order.lastTs;
          out.appended += r.inserted;
          touched.add(target.rootId);
          return;
        }
        this.dropOpen(target);
      }
      const chain = this.chains.get(k);
      if (chain && chain.trackingUntil > nowSec && f.ts >= liveStart) {
        // 活跃的链：起算时刻之后同键的成交一到就落库，不用再过门槛。起算时刻之前的（启动时回看到的）
        // 只进候选会话、计入合计：上一个进程看过它们，没进合单就是没触发，挂上链等于让旧成交触发。
        // 库里那条链已经结束了（别的进程让它清仓了）就不挂，按候选会话走。
        if (persist([f], false, true)) return;
        this.forgetEndedChain(k, chain.rootId, nowSec);
      }
      const list = this.candidates.get(k) ?? [];
      const s = [...list].reverse().find((c) => fitsWindow(c, f.ts, gap, span));
      if (s) {
        s.fills.push(f);
        s.fills.sort((a, b) => a.ts - b.ts);
        s.firstTs = Math.min(s.firstTs, f.ts);
        s.lastTs = Math.max(s.lastTs, f.ts);
        return;
      }
      push(this.candidates, k, {
        key: k,
        fills: [f],
        firstTs: f.ts,
        lastTs: f.ts,
      });
    };

    // 1. 吃进成交。
    const anchorKeys = new Set(this.anchors.keys());
    const buyKey = (wallet: string, asset: string) =>
      orderKey({ wallet, asset, side: "BUY" });
    // 这一批里能进合单的买入（这一轮可能触发成链）。
    const batchBuys = new Set<string>();
    for (const t of input.trades) {
      if (
        t.side === "BUY" &&
        t.timestamp >= horizon &&
        (anchorKeys.has(dedupKey(t)) || eligible(t))
      ) {
        batchBuys.add(buyKey(t.proxyWallet, t.asset));
      }
    }
    // 买入链上的卖出不看提醒条件的方向和价格区间：同一钱包同一代币有活跃的买入链（或者买入还在
    // 候选会话里、这一批里有，这一轮可能触发）、抓取下限以上就吃。
    const exitCandidate = (t: Trade) => {
      if (t.side !== "SELL" || notionalUsd(t) < floorUsd) return false;
      const k = buyKey(t.proxyWallet, t.asset);
      return this.chains.has(k) || this.candidates.has(k) || batchBuys.has(k);
    };
    // 卖出到的时候同一钱包同一代币还没有活跃的买入链、买入在候选会话里：先放一边，第 3 步触发之后
    // 再挂。路由按成交时间先后，卖出早于这一批里的买入时还没有候选会话，不算这条链的卖出。
    const waiting: EngineFill[] = [];
    const waitsForBuy = (f: EngineFill) => {
      if (f.side !== "SELL" || f.ts < liveStart || f.usd < floorUsd) {
        return false;
      }
      const k = buyKey(f.wallet, f.asset);
      const chain = this.chains.get(k);
      return !(chain && chain.trackingUntil > nowSec) && this.candidates.has(k);
    };
    let fresh: EngineFill[] = [];
    /** 只因为能挂到买入链上才吃进来的卖出（挂不上就丢掉）。 */
    const exitOnly = new Set<string>();
    for (const t of input.trades) {
      if (t.timestamp < horizon) continue;
      const k = dedupKey(t);
      if (this.seen.has(k)) continue;
      this.seen.set(k, t.timestamp);
      const anchored = anchorKeys.has(k);
      if (!anchored && !eligible(t)) {
        if (!exitCandidate(t)) continue;
        exitOnly.add(k);
      }
      fresh.push(toFill(t, this.caughtAt(t, nowSec), anchored));
    }
    if (fresh.length > 0) {
      // 已经在库里的（重启后回看到的、别的进程刚落库的）不再吃。
      const known = knownFillKeys(
        this.db,
        fresh.map((f) => f.key),
      );
      fresh = fresh.filter((f) => !known.has(f.key));
      fresh.sort((a, b) => a.ts - b.ts);
      for (const f of fresh) {
        if (f.anchored) this.anchors.delete(f.key);
        if (waitsForBuy(f)) waiting.push(f);
        else route(f, !exitOnly.has(f.key));
      }
      out.ingested = fresh.length;
    }

    // 2. 补锚点：这一轮之前就吃进了的成交。
    const lateKeys: string[] = [];
    const late: Trade[] = [];
    for (const [k, t] of this.anchors) {
      const inCandidate = this.findCandidateFill(k);
      if (inCandidate) {
        inCandidate.anchored = true;
        out.anchored++;
        continue;
      }
      lateKeys.push(k);
      late.push(t);
    }
    this.anchors.clear();
    if (lateKeys.length > 0) {
      out.anchored += markAnchored(this.db, lateKeys, nowSec, touched);
      // 哪里都找不到的（候选会话已经丢了，或者太晚才抓到）：按一笔新成交重新路由，带着锚点。
      const known = knownFillKeys(this.db, lateKeys);
      for (const t of late) {
        const k = dedupKey(t);
        if (known.has(k)) continue;
        this.seen.set(k, t.timestamp);
        route(toFill(t, this.caughtAt(t, nowSec), true));
        out.ingested++;
      }
    }

    // 3. 触发。提醒条件整个关掉时不触发（逐笔规则这时也不认可任何成交）。
    const startTs = this.startTs;
    const trigger = async (k: string) => {
      const list = this.candidates.get(k);
      if (!list) return;
      for (const s of [...list]) {
        if (s.lastTs < startTs) continue;
        let smallOnly = false;
        const anchored = s.fills.some((f) => f.anchored && f.ts >= startTs);
        if (!anchored) {
          if (!(await this.smallOnlyReady(s, conditions, nowSec))) continue;
          smallOnly = true;
        }
        if (persist(s.fills, smallOnly)) {
          list.splice(list.indexOf(s), 1);
        }
      }
      if (list.length === 0) this.candidates.delete(k);
    };
    if (conditions.enabled) {
      for (const k of [...this.candidates.keys()]) await trigger(k);
    }
    // 等买入触发的卖出：挂得上就挂。挂不上的照常路由，能进合单的进候选会话、当轮再判一次触发（和
    // 没等过一样，不晚一轮）；只为挂链才吃进来的丢掉。
    const again = new Set<string>();
    for (const f of waiting) {
      if (exitTo(f) || exitOnly.has(f.key)) continue;
      route(f);
      again.add(orderKey(f));
    }
    if (conditions.enabled) {
      for (const k of again) await trigger(k);
    }

    // 跟进：这一轮有新成交、新锚点的链，和压着加码的链（到没到点每轮都要再判）。
    for (const rootId of new Set([
      ...touched,
      ...pendingFollowRoots(this.db, nowSec),
    ])) {
      follow(rootId);
    }

    // 4. 收单；静默超时的候选会话丢弃。收了单的链再判一次跟进（压着的加码在收单时补发）。补读开着
    // 时，收单那一次还没读完的先不收（重启后第一轮该按 restart 收的，下一轮照样记 restart）；收单
    // 之前再落一次读回来的。
    const lateRoots = settle();
    const holding = new Set<number>();
    for (const list of [...this.open.values()]) {
      for (const o of [...list]) {
        if (timedOut(o) == null) continue;
        if (
          rereads &&
          o.key !== exitOrderKey(o.rootId) &&
          !rereads.mayClose(o.id, nowSec)
        ) {
          holding.add(o.id);
          continue;
        }
        closeWith(o, timedOut);
      }
    }
    for (const rootId of new Set([...closedRoots, ...lateRoots])) {
      follow(rootId);
    }
    for (const [k, list] of this.candidates) {
      const keep = list.filter((s) => nowSec - s.lastTs < quietSec);
      out.dropped += list.length - keep.length;
      if (keep.length === 0) this.candidates.delete(k);
      else this.candidates.set(k, keep);
    }
    this.restartIds = new Set(
      [...this.restartIds].filter((id) => holding.has(id)),
    );
    out.closeWaiting = holding.size;

    // 5. 到期的链、过了时限的去重键。
    for (const [k, c] of this.chains) {
      if (c.trackingUntil <= nowSec) this.chains.delete(k);
    }
    const holdFrom = Math.max(
      this.ingestFloorTs,
      nowSec - ORDER_DEDUP_HOLD_SEC,
    );
    for (const [k, ts] of this.seen) {
      if (ts < holdFrom) this.seen.delete(k);
    }

    // 6. 点名补读：按预算开始读，收单的先，触发时的后（./reread.ts）。
    if (rereads) {
      out.rereads = rereads.startDue(nowSec, {
        floorUsd,
        minPrice,
        maxPrice,
        gapSec: gap,
      });
    }
    return out;
  }

  /** 内存里还开着的合单、候选会话和活跃的链各有多少（日志和测试用）。 */
  sizes(): { open: number; candidates: number; chains: number; seen: number } {
    let open = 0;
    for (const l of this.open.values()) open += l.length;
    let candidates = 0;
    for (const l of this.candidates.values()) candidates += l.length;
    return {
      open,
      candidates,
      chains: this.chains.size,
      seen: this.seen.size,
    };
  }

  // 内存里的活跃链在库里已经结束了（别的进程让它清仓了、开关翻过）：从内存里拿掉。
  private forgetEndedChain(key: string, rootId: number, nowSec: number): void {
    const row = this.db
      .prepare(
        "SELECT ended_reason, tracking_until FROM order_chains WHERE root_id = ?",
      )
      .get(rootId) as
      | { ended_reason: string | null; tracking_until: number }
      | undefined;
    if (!row || row.ended_reason != null || row.tracking_until <= nowSec) {
      if (this.chains.get(key)?.rootId === rootId) this.chains.delete(key);
    }
  }

  private trackOpen(o: LiveOrder): void {
    const list = this.open.get(o.key) ?? [];
    const i = list.findIndex((x) => x.id === o.id);
    if (i >= 0) list[i] = o;
    else list.push(o);
    list.sort((a, b) => a.lastTs - b.lastTs);
    this.open.set(o.key, list);
  }

  private dropOpen(o: LiveOrder): void {
    const list = this.open.get(o.key);
    if (!list) return;
    const keep = list.filter((x) => x.id !== o.id);
    if (keep.length === 0) this.open.delete(o.key);
    else this.open.set(o.key, keep);
  }

  private findCandidateFill(key: string): EngineFill | null {
    for (const list of this.candidates.values()) {
      for (const s of list) {
        const f = s.fills.find((x) => x.key === key);
        if (f) return f;
      }
    }
    return null;
  }

  /**
   * 全小单路径：没有一笔单独过门槛、合计过门槛，钱包和市场条件和逐笔规则一样判（只推聪明钱、
   * 钱包年龄、距结算）。查不到的条件这一轮不判，留到下一轮；判了不过的记住，不再查。
   */
  private async smallOnlyReady(
    s: Candidate,
    c: AlertConditions,
    nowSec: number,
  ): Promise<boolean> {
    let total = 0;
    for (const f of s.fills) {
      if (f.usd >= c.minUsd) return false;
      total += f.usd;
    }
    if (total < c.minUsd) return false;
    if (s.verdict === "fail") return false;
    if (s.verdict === "pass") return true;
    const wallet = s.fills[0].wallet;
    const cid = s.fills[0].conditionId;
    if (c.smartOnly && !this.deps.getSmart?.([wallet])?.[wallet]) {
      s.verdict = "fail";
      return false;
    }
    if (c.maxAgeDays != null) {
      if (!this.deps.getAges) return false;
      let ages: Record<string, number | null>;
      try {
        ages = await this.deps.getAges([wallet]);
      } catch {
        return false;
      }
      const age = ages[wallet];
      if (age === undefined) return false;
      if (
        typeof age !== "number" ||
        !Number.isFinite(age) ||
        age > c.maxAgeDays
      ) {
        s.verdict = "fail";
        return false;
      }
    }
    if (c.maxHoursToEnd != null) {
      if (!this.deps.getMarketMeta) return false;
      let meta: MarketMeta | undefined;
      try {
        meta = (await this.deps.getMarketMeta([cid]))[cid];
      } catch {
        return false;
      }
      if (!meta) return false;
      const ctx = tradeMarketContext(total, meta, nowSec);
      if (ctx?.hoursToEnd == null || ctx.hoursToEnd > c.maxHoursToEnd) {
        s.verdict = "fail";
        return false;
      }
    }
    s.verdict = "pass";
    return true;
  }
}

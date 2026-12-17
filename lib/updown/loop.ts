import type { DB } from "../db";
import { getMarketMeta, type MarketMeta } from "../gamma";
import { PRICE_UNUSABLE_REMEDY, resolveSettlementExit } from "../settlementExit";
import type { AssetBook } from "./bookState";
import {
  applyUpdate,
  closeCycle,
  fillsOf,
  openCycle,
  settleFromFills,
  triggersOf,
  type CycleState,
} from "./cycle";
import { discoverMarkets, type DiscoveredMarket, type DiscoveryTarget } from "./discovery";
import { createPathBuilder, type PathBuilder } from "./path";
import { RecorderSession, type SessionOpts, type SessionStatus } from "./recorder";
import { allStrategiesOff, getUpdownSettings, isStrategyEnabled, type UpdownSettings } from "./settings";
import { DURATIONS, DURATION_SEC, marketTypeKey, slugFor, windowStart } from "./slugs";
import * as store from "./store";
import type { FeeInfo, Fill, Side, Trigger, Variant } from "./types";
import { VARIANTS, variantExecDelayMs } from "./variants";

export const DOWNTIME_VOID_SEC = 2;
export const SETTLE_GRACE_SEC = 30;
export const STUCK_AFTER_SEC = 86_400;
/**
 * 提前 25 秒挂起:applyUpdate 与路径都忽略 T0 之前的更新,提前挂没有副作用;而挂起晚于 T0 的头部缺口按未覆盖计,
 * 10 秒节拍 + 发现/结算可能的几秒延迟需要 ≥ 15 秒余量。挂起时同时为该市场开它自己的连接(每个市场一条):
 * 录制器把 start 到首次 open 之间计为断线,连接没在 T0 前建好会自然入账覆盖率。
 */
export const ARM_LEAD_SEC = 25;
/**
 * 窗口结束后至少再等 15 秒才收尾评估覆盖率。依据不是判死那一拍(最坏在最后一帧后 15–25 秒),而是
 * 录制器「连接中静默超过 deadAfterMs(15 秒)即从最后一帧起临时计入断线」:评估时静默 = 15 秒 + 窗口内尾部
 * 缺口 X,X > 0 即超阈值被计入。不变量:END_GRACE_SEC ≥ deadAfterMs / 1000。closeCycle 仍按 window_end 结算,
 * 只是落库晚一点。
 */
export const END_GRACE_SEC = 15;
/** 发现层最多等 3 秒:gamma 卡住时不拖住整拍,结果在后台落库;市场提前 24 小时建好,看前 2 个窗口足够。 */
export const DISCOVER_WAIT_MS = 3000;
export const DISCOVER_AHEAD_WINDOWS = 2;
/**
 * 每拍最多问 40 个市场(待结算与到点的 stuck 复查各至多 40 个),单拍的 meta 请求有上界。哪 40 个按上次检查时间轮转:
 * 从没查过的最先,其余按上次检查时刻升序,同档按 window_end 升序 —— 积压超过一批时,前面一批一直拿不到终局也饿不死后面的。
 * gamma 故障期的积压恢复后按每拍 40 个消化(10 秒一拍 ≈ 每分钟 240 个)。
 */
export const SETTLE_BATCH_MAX = 40;
/**
 * 结算 meta 最多等 3 秒(与发现层同款单次在飞):fetchWithRetry 每块 4 × 10 秒、两遍扫描,gamma 故障时一次拉取能卡几分钟 ——
 * 卡住整拍就不开会话、窗口全 void、积压更大。超时本拍不结算,拉取继续在飞,返回时 getMarketMeta 已把结果写进
 * market_meta(closed 行永久缓存),下一拍直接命中缓存。
 */
export const SETTLE_WAIT_MS = 3000;
/** 结算 meta 在飞的等待日志每分钟至多一行。 */
const SETTLE_WAIT_LOG_EVERY_SEC = 60;
/**
 * stuck 每小时复查一次(每次至多 SETTLE_BATCH_MAX 个):stuck 原先是终态(listSettleable 只列 ended),
 * 市场永远不再被问,轮永远停在 ended、不进日汇总也不上 /updown;settleMarket 本就接受 stuck 行。
 */
export const STUCK_RETRY_SEC = 3600;
/**
 * 录制启用时发现层「找不到任何市场」的停滞持续多少秒就扣心跳 → 再 300 秒后健康页判红。
 * 用墙钟而不是拍数:失败批次每个 slug 带重试要 2 秒以上、批次在飞时 tick 跳过发现,按批次计数在真实故障下要
 * 90 分钟以上才判红(黑洞型故障 24 小时内不触发);停滞时刻取首个失败批次的开始时间。
 */
export const DISCOVERY_STALL_RED_SEC = 600;
const PRUNE_EVERY_SEC = 3600;
/**
 * 单条连接(一个市场、两个 token)每秒消息数超过它就告警:2026-10-14 压测单连接 1,700 条/秒稳定,而 16 个市场
 * 32 个 token 挤一条连接(≈2,500 条/秒)时服务端以 1013 slow consumer 反复断开。每市场每 60 秒至多一行。
 */
export const WS_RATE_WARN_PER_SEC = 1500;
const WS_RATE_WARN_EVERY_SEC = 60;

export interface SessionLike {
  readonly books: ReadonlyMap<string, AssetBook>;
  start(): void;
  stop(): void;
  status(): SessionStatus;
  downtimeMsWithin(fromMs: number, toMs: number): number;
}

export interface RunnerDeps {
  discover?: (targets: DiscoveryTarget[]) => Promise<{ found: DiscoveredMarket[]; missing: string[] }>;
  getMeta?: (ids: string[]) => Promise<Record<string, MarketMeta>>;
  createSession?: (opts: SessionOpts) => SessionLike;
  nowMs?: () => number;
  /** 跑哪些变体;缺省是全部(VARIANTS)。测试只跑主组时传它。 */
  variants?: readonly Variant[];
}

export interface TickSummary {
  enabled: boolean;
  /**
   * false = 录制启用但发现层已停滞 ≥ DISCOVERY_STALL_RED_SEC(持续找不到任何市场:gamma 持续故障),
   * 引擎据此不打心跳,让 /api/health 在 300 秒后判红 —— 否则不开会话、不挂起的静默失效面永远是绿的。
   * 未启用录制时恒 true:没有上游工作就没有可判红的故障。
   */
  healthy: boolean;
  /** 连续找不到市场的发现批次数(诊断用)。 */
  discoveryFailStreak: number;
  /** 发现层停滞了多少秒(0 = 正常)。 */
  discoveryStallSec: number;
  discovered: number;
  missing: number;
  sessions: number;
  armed: number;
  ended: number;
  voided: number;
  settled: number;
  stuck: number;
  /** 单独关闭的策略条数(settings.disabledKeys 的长度,诊断用;不含总开关 —— 总开关关着时照报)。 */
  strategiesOff: number;
  line: string | null;
}

interface LiveMarket {
  row: store.UpdownMarketRow;
  fee: FeeInfo;
  states: Map<string, CycleState>;
  path: PathBuilder;
  /** 挂起时刻(秒):窗口开始到挂起之间没有状态机在跑,这段按未覆盖计。 */
  armedAtSec: number;
  /**
   * 收尾时算出的覆盖率(未覆盖秒数),在关连接之前缓存:收尾落库(endMarket)失败时下一拍重试沿用它 ——
   * 连接那时已关,重算会把整窗当成未覆盖。
   */
  downtimeSec?: number;
}

/**
 * 每个市场一条连接(2026-10-14 线上事故修复:16 个市场挤一条连接被服务端以 1013 slow consumer 反复断开):
 * 挂起时开,收尾评估完覆盖率即关。
 */
interface SessionEntry {
  s: SessionLike;
  rowId: number;
  openedAt: number;
  slug: string;
  /** 所属市场的窗口 [windowStart, windowEnd):会话行的断线毫秒按它算。 */
  windowStart: number;
  windowEnd: number;
  /** 上一拍状态行读到的累计消息数:速率按每条连接的增量求和(新会话从 0 起)。 */
  prevMsgs: number;
  /** 上次速率告警的时刻(秒):每市场每 WS_RATE_WARN_EVERY_SEC 至多一行。 */
  lastRateWarnSec: number;
}

export interface UpdownRunner {
  tick(nowSec: number): Promise<TickSummary>;
  shutdown(nowSec?: number): void;
}

export function createUpdownRunner(db: DB, deps: RunnerDeps = {}): UpdownRunner {
  const discover = deps.discover ?? ((t) => discoverMarkets(t));
  const getMeta = deps.getMeta ?? ((ids) => getMarketMeta(db, ids, { ttlSec: 30 }));
  const createSession = deps.createSession ?? ((o) => new RecorderSession(o));
  const nowMs = deps.nowMs ?? (() => Date.now());
  const variants = deps.variants ?? VARIANTS;

  /** 在线连接,按市场 condition_id。 */
  const sessions = new Map<string, SessionEntry>();
  const live = new Map<string, LiveMarket>();
  const assetIndex = new Map<string, { cid: string; side: Side }>();
  const missingLogged = new Set<string>();
  let lastPruneSec = 0;
  let prevTickSec = 0;
  /** 本拍关闭的连接在关闭前最后一段的消息增量:由本拍的 writeStatus 计入速率后清零(关闭那一拍速率不再读 0)。 */
  let closedDelta = 0;
  let discoverInFlight: Promise<void> | null = null;
  let discoveryFailStreak = 0;
  /** 首个「一个市场都没找到」的批次的开始时刻;任一批次找到市场即清空。 */
  let discoveryStallSinceSec: number | null = null;
  /** 上个进程遗留的未关闭会话行只扫一次:本 runner 的第一拍,不论录制开没开(见 tick 开头)。 */
  let staleSessionsSwept = false;
  /** 结算 meta 的单次在飞拉取(null = 没有在飞的);与开始时刻一起供等待日志报「已等多久」。 */
  let settleInFlight: Promise<Record<string, MarketMeta> | null> | null = null;
  let settleInFlightSinceMs = 0;
  let lastSettleWaitLogSec = Number.NEGATIVE_INFINITY;
  /**
   * 上一次 stuck 复查派出(复查批次交给一次新的 meta 拉取)的时刻;0 = 本 runner 还没派过,第一拍即复查。
   * 按派出而不是按拿到 meta 计次:拉取超时也要等下一小时(见 settle)。
   */
  let lastStuckSweepSec = 0;
  /**
   * 每个待结算 / stuck 市场上次真拿到 meta 的时刻(选批轮转用,见 SETTLE_BATCH_MAX)。只存内存,重启清空 = 全部当作没查过、
   * 从 window_end 最早的查起。结清即删;每小时复查时再清掉已离开两个集合(被裁剪)的市场,Map 不会无限长。
   */
  const lastCheckedSec = new Map<string, number>();
  /**
   * 上一拍读到的单独关闭的策略键:每拍与它比,变化的键各打一行(同一变化只打一次)。初值为空集 ——
   * 新 runner 的第一拍把当前已关闭的键各报一行,重启后日志里也看得到哪些策略关着。
   */
  let prevDisabledKeys: ReadonlySet<string> = new Set();

  /** 按上次检查时间轮转选批:从没查过的(记 0)最先,其余按上次检查时刻升序,同档按 window_end 升序;取前 SETTLE_BATCH_MAX 个。 */
  function pickBatch(rows: readonly store.SettleCandidate[]): store.SettleCandidate[] {
    const checkedAt = (r: store.SettleCandidate) => lastCheckedSec.get(r.condition_id) ?? 0;
    return [...rows]
      .sort((a, b) => checkedAt(a) - checkedAt(b) || a.window_end - b.window_end)
      .slice(0, SETTLE_BATCH_MAX);
  }

  /** 等待日志限流:在飞期间每分钟至多一行(含首次超时那一拍)。 */
  function logSettleWait(n: number, nowSec: number): void {
    if (nowSec - lastSettleWaitLogSec < SETTLE_WAIT_LOG_EVERY_SEC) return;
    lastSettleWaitLogSec = nowSec;
    const waited = Math.max(0, nowMs() - settleInFlightSinceMs);
    console.warn(`[updown] settlement meta fetch in flight (${n} pending, waited ${waited}ms)`);
  }

  /**
   * 结算 meta:单次在飞、最多等 SETTLE_WAIT_MS(与 runDiscovery 同款)。返回 null = 本拍拿不到(上一次还在飞 / 超时 /
   * 失败),本拍不结算。超时的那次不取消、也不再起第二次:它返回时结果已进 market_meta 缓存,下一拍重新请求即命中。
   */
  async function fetchSettleMetas(ids: string[], nowSec: number): Promise<Record<string, MarketMeta> | null> {
    if (settleInFlight) {
      logSettleWait(ids.length, nowSec);
      return null;
    }
    let started: Promise<Record<string, MarketMeta>>;
    try {
      started = getMeta(ids);
    } catch (e) {
      started = Promise.reject(e);
    }
    const p = started
      .catch((e: unknown) => {
        console.warn(`[updown] settlement meta fetch failed: ${e instanceof Error ? e.message : String(e)}`);
        return null;
      })
      .finally(() => {
        settleInFlight = null;
      });
    settleInFlight = p;
    settleInFlightSinceMs = nowMs();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const timedOut = new Promise<"timeout">((resolve) => {
      timer = setTimeout(() => resolve("timeout"), SETTLE_WAIT_MS);
    });
    const r = await Promise.race([p, timedOut]);
    if (timer) clearTimeout(timer);
    if (r === "timeout") {
      logSettleWait(ids.length, nowSec);
      return null;
    }
    return r;
  }

  /** 发现:单次在飞、最多等 DISCOVER_WAIT_MS,超时后结果在后台继续落库。 */
  async function runDiscovery(targets: DiscoveryTarget[], nowSec: number, sum: TickSummary): Promise<void> {
    if (discoverInFlight) return;
    const p = discover(targets)
      .then((r) => {
        // discoverMarkets 从不抛(逐 slug 捕获):「一个都没找到」就是它的故障形态(市场提前 24 小时建好,
        // 当前窗口正常情况下必有)。连续计数供健康判红;找到任何一个即清零。
        if (r.found.length === 0) {
          discoveryFailStreak++;
          if (discoveryStallSinceSec == null) discoveryStallSinceSec = nowSec;
          if (discoveryFailStreak === 1 || discoveryFailStreak % 30 === 0) {
            console.warn(`[updown] discovery found nothing for ${targets.length} target(s), streak=${discoveryFailStreak} stallSince=${discoveryStallSinceSec}`);
          }
        } else {
          discoveryFailStreak = 0;
          discoveryStallSinceSec = null;
        }
        for (const m of r.found) if (store.upsertMarket(db, m, nowSec)) sum.discovered++;
        sum.missing = r.missing.length;
        for (const slug of r.missing) {
          if (missingLogged.has(slug)) continue;
          missingLogged.add(slug);
          console.warn(`[updown] no market for ${slug} (skipped this window)`);
        }
        if (missingLogged.size > 500) missingLogged.clear();
      })
      .catch((e) => {
        discoveryFailStreak++;
        if (discoveryStallSinceSec == null) discoveryStallSinceSec = nowSec;
        console.warn(`[updown] discovery failed: ${e instanceof Error ? e.message : String(e)} streak=${discoveryFailStreak}`);
      })
      .finally(() => {
        discoverInFlight = null;
      });
    discoverInFlight = p;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const wait = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, DISCOVER_WAIT_MS);
    });
    await Promise.race([p, wait]);
    if (timer) clearTimeout(timer);
  }

  function onBook(assetId: string, book: AssetBook, tsMs: number): void {
    const ref = assetIndex.get(assetId);
    if (!ref) return;
    const lm = live.get(ref.cid);
    if (!lm) return;
    lm.path.push(ref.side, book, tsMs);
    for (const [code, st] of lm.states) {
      const before = triggersOf(st).length;
      const r = applyUpdate(st, ref.side, book, tsMs);
      lm.states.set(code, r.state);
      if (r.fill || triggersOf(r.state).length !== before) {
        store.saveCycleProgress(db, ref.cid, code, fillsOf(r.state), triggersOf(r.state));
        const f = r.fill;
        console.log(
          f
            ? `[updown] fill ${lm.row.slug} ${code} ${f.side} ${f.shares_sold}@${f.avg_price.toFixed(4)} trig=${f.trigger_bid} exec=${f.exec_bid} slip=$${f.slippage_usd.toFixed(3)} fee=${f.fee?.toFixed(3) ?? "?"}`
            : `[updown] trigger ${lm.row.slug} ${code} ${ref.side} bid=${book.bestBid}`,
        );
      }
    }
  }

  /** 为一个市场开它自己的连接(恰订阅它的两个 token);幂等。会话行记所属市场与窗口起点。 */
  function openSession(row: store.UpdownMarketRow, nowSec: number): void {
    if (sessions.has(row.condition_id)) return;
    const assets = [row.up_token, row.down_token];
    const s = createSession({ assets, onBook, label: row.slug });
    const rowId = store.openSessionRow(db, {
      conditionId: row.condition_id,
      windowStart: row.window_start,
      openedAt: nowSec,
      assets: assets.length,
    });
    s.start();
    sessions.set(row.condition_id, {
      s,
      rowId,
      openedAt: nowSec,
      slug: row.slug,
      windowStart: row.window_start,
      windowEnd: row.window_end,
      prevMsgs: 0,
      lastRateWarnSec: Number.NEGATIVE_INFINITY,
    });
    console.log(`[updown] session open ${row.slug} assets=${assets.length}`);
  }

  /**
   * 关一个市场的连接并落库会话行(断线毫秒按该市场窗口算,last_close = 最近一次断线)。
   * 会话行落库成功、移出会话表之后,才把关闭前最后一段消息增量记进 closedDelta(由本拍的 writeStatus 计入速率):
   * 落库抛错时会话留在表里、下一拍重试,增量不会被记两次。
   */
  function closeSession(cid: string, nowSec: number): void {
    const e = sessions.get(cid);
    if (!e) return;
    e.s.stop();
    const st = e.s.status();
    const downtimeMs = e.s.downtimeMsWithin(e.windowStart * 1000, e.windowEnd * 1000);
    const lastClose = store.lastCloseText(st.lastClose);
    store.closeSessionRow(db, e.rowId, {
      closedAt: nowSec,
      msgs: st.msgs,
      reconnects: st.reconnects,
      downtimeMs,
      errors: st.errors,
      skipped: st.skipped,
      error: null,
      lastClose,
      seqGaps: st.seq?.gaps ?? 0,
      seqStale: st.seq?.stale ?? 0,
      resyncMs: st.seq?.resyncMs ?? 0,
    });
    sessions.delete(cid);
    closedDelta += Math.max(0, st.msgs - e.prevMsgs);
    console.log(
      `[updown] session close ${e.slug} msgs=${st.msgs} reconnects=${st.reconnects} downtime=${Math.round(downtimeMs)}ms errors=${st.errors} skipped=${st.skipped} seqGaps=${st.seq?.gaps ?? 0} seqStale=${st.seq?.stale ?? 0} lastClose=${lastClose ?? "-"}`,
    );
  }

  /**
   * 市场窗口内没有被录到的秒数 = 挂起前的头部缺口 + 该市场自己那条连接从挂起(或窗口开始)到窗口结束的断线时间。
   * 只看本市场的连接:别的市场断线不影响它。录制器把 start 到首次 open 之间计为断线,所以「连接没在 T0 前建好」
   * 会自然入账;没有会话记录(开连接失败)= 整段未覆盖。
   * 零数据的窗口(中途加币种 / 市场晚上架 / 慢拍迟挂起)必须 void,不能混成 no_trigger 样本。
   */
  function coverageDowntimeSec(lm: LiveMarket): number {
    const startSec = lm.row.window_start;
    const endSec = lm.row.window_end;
    const headMs = Math.max(0, Math.min(lm.armedAtSec, endSec) - startSec) * 1000;
    const from = Math.max(startSec, lm.armedAtSec);
    if (from >= endSec) return headMs / 1000;
    const e = sessions.get(lm.row.condition_id);
    const bodyMs = e ? e.s.downtimeMsWithin(from * 1000, endSec * 1000) : (endSec - from) * 1000;
    return (headMs + bodyMs) / 1000;
  }

  function arm(row: store.UpdownMarketRow, settings: UpdownSettings, nowSec: number): void {
    const fee = store.feeInfoOf(row);
    const notional = settings.notional[row.duration];
    store.openCycles(db, row, variants, notional, nowSec);
    store.setMarketLive(db, row.condition_id);
    const states = new Map<string, CycleState>(
      variants.map((v) => [
        v.code,
        openCycle({
          variant: v,
          notional,
          execDelayMs: variantExecDelayMs(v, settings.execDelayMs),
          windowStartMs: row.window_start * 1000,
          windowEndMs: row.window_end * 1000,
          fee,
        }),
      ]),
    );
    live.set(row.condition_id, {
      row,
      fee,
      states,
      path: createPathBuilder(row.window_start, row.window_end - row.window_start),
      armedAtSec: nowSec,
    });
    assetIndex.set(row.up_token, { cid: row.condition_id, side: "up" });
    assetIndex.set(row.down_token, { cid: row.condition_id, side: "down" });
    console.log(`[updown] armed ${row.slug} variants=${variants.length} notional=$${notional}`);
    // 挂起即开这个市场自己的连接(重启恢复的第 1 步同样经这里)。放在最后:开连接抛错时市场已在 live 里、
    // 没有会话记录,收尾按整窗未覆盖 void;这一拍随之失败,引擎不打心跳。
    openSession(row, nowSec);
  }

  function endLive(cid: string, lm: LiveMarket, nowSec: number): "ended" | "void" {
    const endMs = lm.row.window_end * 1000;
    for (const [code, st] of lm.states) {
      const c = closeCycle(st, endMs);
      lm.states.set(code, c.state);
      store.saveCycleProgress(db, cid, code, fillsOf(c.state), triggersOf(c.state));
      for (const f of c.fills) {
        console.log(`[updown] close-fill ${lm.row.slug} ${code} ${f.side} ${f.shares_sold}@${f.avg_price.toFixed(4)}`);
      }
      // 触发了却到收盘都没成交:唯一能判定「始终无买盘」的时刻,留一行可诊断。
      const filled = new Set(fillsOf(c.state).map((f) => f.side));
      for (const t of triggersOf(c.state)) {
        if (filled.has(t.side)) continue;
        const bids = c.state[t.side].lastBook?.bids.length ?? 0;
        console.warn(`[updown] unfilled at close ${lm.row.slug} ${code} ${t.side} shares=${c.state.shares} bids=${bids}`);
      }
    }
    // 先算覆盖率并缓存在 lm 上,再关这个市场的连接(不再等 linger):评估只需要它到此刻的断线记录;
    // 下面落库抛错时下一拍重试沿用缓存值,不会因为连接已关而把整窗当成未覆盖。
    const downtimeSec = (lm.downtimeSec ??= coverageDowntimeSec(lm));
    closeSession(cid, nowSec);
    const voidReason = downtimeSec > DOWNTIME_VOID_SEC ? "downtime" : null;
    store.endMarket(db, cid, {
      pathJson: JSON.stringify(lm.path.build()),
      msgCount: lm.path.msgCount(),
      downtimeSec,
      nowSec,
      voidReason,
    });
    live.delete(cid);
    assetIndex.delete(lm.row.up_token);
    assetIndex.delete(lm.row.down_token);
    console.log(
      `[updown] ended ${lm.row.slug} msgs=${lm.path.msgCount()} downtime=${downtimeSec.toFixed(1)}s${voidReason ? " VOID" : ""}`,
    );
    return voidReason ? "void" : "ended";
  }

  async function settle(nowSec: number): Promise<{ settled: number; stuck: number }> {
    // 全 void 的市场没有可结算的轮:直接收档,不查 gamma,也不会被判 stuck。
    for (const row of store.listVoidOnly(db, nowSec - SETTLE_GRACE_SEC)) {
      if (store.closeVoidMarket(db, row.condition_id, nowSec)) console.log(`[updown] closed void-only ${row.slug}`);
    }
    // 候选只取结算要读的列(不带 path_gz);每拍按上次检查时间轮转取至多 SETTLE_BATCH_MAX 个。
    const pendingAll = store.listSettleable(db, nowSec - SETTLE_GRACE_SEC);
    const pending = pickBatch(pendingAll);
    // stuck 不是终态:每 STUCK_RETRY_SEC 复查一次,同样轮转取至多 SETTLE_BATCH_MAX 个,与待结算合并成同一次拉取
    // (首拍即到点:上个进程留下的 stuck 不必再等一小时)。
    const sweepDue = nowSec - lastStuckSweepSec >= STUCK_RETRY_SEC;
    const stuckAll = sweepDue ? store.listStuck(db) : [];
    const retry = pickBatch(stuckAll);
    if (sweepDue) {
      // 两个集合此刻都在手:清掉已离开它们的市场(结清漏删的、被裁剪的)的检查记录。
      const keep = new Set([...pendingAll, ...stuckAll].map((r) => r.condition_id));
      for (const cid of lastCheckedSec.keys()) if (!keep.has(cid)) lastCheckedSec.delete(cid);
      if (retry.length === 0) lastStuckSweepSec = nowSec; // 到点但没有 stuck 市场:这次复查就算做过了
    }
    if (pending.length === 0 && retry.length === 0) return { settled: 0, stuck: 0 };
    const batch = [...pending, ...retry];
    // 复查按「派出」计次:复查批次真交给一次新拉取(此刻没有在飞的,fetchSettleMetas 才会派出)就算这小时复查过了,
    // 拉取超时也等下一小时 —— 否则 gamma 慢时每拍都把至多 40 个 stuck id 塞进唯一那次拉取,拖着整批(含已能命中
    // 缓存的待结算)一起超时。上一次还在飞、没派出的不算,下一拍再派。
    if (retry.length > 0 && settleInFlight == null) lastStuckSweepSec = nowSec;
    const metas = await fetchSettleMetas(batch.map((p) => p.condition_id), nowSec);
    // 拿不到 meta(在飞 / 超时 / 失败):本拍不结算、不记检查时刻。
    if (!metas) return { settled: 0, stuck: 0 };
    // 这一批真查过了:记下时刻,下一拍排到没查过的与更久没查的后面(结清的随即删掉)。
    for (const row of batch) lastCheckedSec.set(row.condition_id, nowSec);
    let settled = 0;
    let stuck = 0;
    for (const row of pending) {
      const verdict = verdictOf(row, metas);
      if (verdict.kind === "settle") {
        if (settleRow(row, verdict.exit, nowSec)) settled++;
      } else if (verdict.kind === "stuck" || nowSec - row.window_end > STUCK_AFTER_SEC) {
        store.markStuck(db, row.condition_id);
        stuck++;
        // closed 行在 market_meta 里永久缓存:price_unusable 不会自愈,复查只会重读同一份坏缓存 —— 处置写进日志。
        const remedy =
          verdict.kind === "stuck" && verdict.reason === "price_unusable"
            ? ` · cid=${row.condition_id} · ${PRICE_UNUSABLE_REMEDY}(stuck 每小时复查一次)`
            : "";
        console.warn(
          `[updown] stuck ${row.slug}: ${verdict.kind === "stuck" ? verdict.detail : `unresolved after 24h (${verdict.reason})`}${remedy}`,
        );
      }
    }
    if (retry.length > 0) {
      let recovered = 0;
      for (const row of retry) {
        // 仍无可用终局的留在 stuck:不重标、不逐个再点名(首次判 stuck 时已点过名),只记下面一行汇总。
        const verdict = verdictOf(row, metas);
        if (verdict.kind === "settle" && settleRow(row, verdict.exit, nowSec)) recovered++;
      }
      settled += recovered;
      console.log(`[updown] stuck sweep: ${retry.length} retried, ${recovered} settled`);
    }
    return { settled, stuck };
  }

  function verdictOf(row: store.SettleCandidate, metas: Record<string, MarketMeta>) {
    return resolveSettlementExit(
      { id: 0, condition_id: row.condition_id, outcome: "Up", outcome_index: 0 },
      metas[row.condition_id],
    );
  }

  /**
   * 按赢方一次结清该市场全部 ended 轮(ended 与 stuck 市场同一路径)。返回是否真的结了轮。
   * 结清后市场离开待结算 / stuck 集合,检查记录随即删掉。
   */
  function settleRow(row: store.SettleCandidate, exit: number, nowSec: number): boolean {
    lastCheckedSec.delete(row.condition_id);
    const winner: Side = exit >= 0.5 ? "up" : "down";
    const results = store.listCyclesOf(db, row.condition_id, "ended").map((c) => ({
      variant: c.variant,
      result: settleFromFills(
        {
          shares: c.shares,
          notional: c.notional,
          fills: JSON.parse(c.fills_json) as Fill[],
          triggers: JSON.parse(c.triggers_json) as Trigger[],
          windowStartMs: row.window_start * 1000,
        },
        winner,
      ),
    }));
    const n = store.settleMarket(db, row.condition_id, winner, results, nowSec);
    console.log(
      `[updown] settled ${row.slug} winner=${winner} ` +
        results.map((r) => `${r.variant}:${r.result.scenario}:${r.result.pnlNet?.toFixed(3) ?? "?"}`).join(" "),
    );
    return n > 0;
  }

  /**
   * 整窗剔除一个在跑市场:先关它的连接(会话行照常落库),再把在挂的轮全部按 reason void(进 n_void)、
   * 移出内存与 token 路由(之后迟到的帧不再路由)。返回是否真有这个在跑市场。落库抛错时市场仍留在 live,
   * 连接已关 —— 下一拍重试只差落库这一步(closeSession 对已关的连接是空操作)。
   */
  function voidLive(cid: string, reason: string, nowSec: number): boolean {
    closeSession(cid, nowSec);
    const lm = live.get(cid);
    if (!lm) return false;
    store.endMarket(db, cid, { pathJson: null, msgCount: lm.path.msgCount(), downtimeSec: lm.row.window_end - lm.row.window_start, nowSec, voidReason: reason });
    live.delete(cid);
    assetIndex.delete(lm.row.up_token);
    assetIndex.delete(lm.row.down_token);
    return true;
  }

  function voidAllLive(reason: string, nowSec: number): number {
    let n = 0;
    if (live.size > 0) console.warn(`[updown] voiding ${live.size} live market(s): ${reason}`);
    for (const cid of [...live.keys()]) if (voidLive(cid, reason, nowSec)) n++;
    return n;
  }

  /**
   * 单独关闭的策略:到了挂起时刻(含停机期间已错过窗口)的 upcoming 市场不挂起、不开轮、不开连接,直接收档
   * (void 原因 disabled,与总开关关闭同款)。没开过轮,所以不进 n_void;收档后由结算步按全 void 市场收成 settled。
   */
  function skipDisabled(row: store.UpdownMarketRow, nowSec: number): void {
    store.endMarket(db, row.condition_id, { pathJson: null, msgCount: 0, downtimeSec: row.window_end - row.window_start, nowSec, voidReason: "disabled" });
    console.log(`[updown] skip ${row.slug}: strategy ${marketTypeKey(row.coin, row.duration)} disabled`);
  }

  /**
   * 单独开关的变化:与上一拍的快照比,新关的键打 disabled、重新打开的打 enabled;键因币种被删掉而消失的
   * 不是「打开」,打 dropped。每个变化只打一行。
   */
  function logSwitchChanges(settings: UpdownSettings): void {
    const next = new Set(settings.disabledKeys);
    for (const k of next) if (!prevDisabledKeys.has(k)) console.log(`[updown] strategy ${k} disabled`);
    const configured = new Set(settings.coins.flatMap((c) => DURATIONS.map((d) => marketTypeKey(c, d))));
    for (const k of prevDisabledKeys) {
      if (next.has(k)) continue;
      console.log(`[updown] strategy ${k} ${configured.has(k) ? "enabled" : "dropped: coin removed"}`);
    }
    prevDisabledKeys = next;
  }

  /** 单条连接本拍速率超过 WS_RATE_WARN_PER_SEC 时告警(每市场每 WS_RATE_WARN_EVERY_SEC 至多一行)。 */
  function warnRate(e: SessionEntry, perSec: number, nowSec: number): void {
    if (perSec <= WS_RATE_WARN_PER_SEC || nowSec - e.lastRateWarnSec < WS_RATE_WARN_EVERY_SEC) return;
    e.lastRateWarnSec = nowSec;
    console.warn(
      `[updown] ws rate ${e.slug} ${Math.round(perSec)}/s exceeds ${WS_RATE_WARN_PER_SEC}/s (slow-consumer risk)`,
    );
  }

  /**
   * 状态行:每条在线连接一项(带所属市场);消息速率 = 各连接自上一拍以来的增量之和 + 本拍关闭的连接的最后一段
   * (closedDelta),再除以两拍间隔 —— 连接在本拍关闭也不会让速率读 0。
   */
  function writeStatus(enabled: boolean, nowSec: number, pendingSettlement: number, disabledKeys: string[]): void {
    const dt = prevTickSec > 0 ? nowSec - prevTickSec : 0;
    let delta = closedDelta;
    closedDelta = 0;
    const sess: store.RecorderStatus["sessions"] = [];
    for (const [cid, e] of sessions) {
      const st = e.s.status();
      const d = Math.max(0, st.msgs - e.prevMsgs);
      e.prevMsgs = st.msgs;
      delta += d;
      if (dt > 0) warnRate(e, d / dt, nowSec);
      sess.push({
        conditionId: cid,
        slug: e.slug,
        windowStart: e.windowStart,
        connected: st.connected,
        msgs: st.msgs,
        reconnects: st.reconnects,
        lastMsgMs: st.lastMsgMs,
      });
    }
    const msgsPerSec = dt > 0 ? delta / dt : 0;
    prevTickSec = nowSec;
    store.setRecorderStatus(db, {
      enabled,
      updatedAt: nowSec,
      lastTickSec: nowSec,
      sessions: sess,
      liveMarkets: live.size,
      pendingSettlement,
      msgsPerSec: Math.round(msgsPerSec),
      discoveryFailStreak,
      discoveryStallSec: discoveryStallSinceSec == null ? 0 : Math.max(0, nowSec - discoveryStallSinceSec),
      disabledKeys: [...disabledKeys],
    });
  }

  async function tick(nowSec: number): Promise<TickSummary> {
    const sum: TickSummary = { enabled: true, healthy: true, discoveryFailStreak: 0, discoveryStallSec: 0, discovered: 0, missing: 0, sessions: 0, armed: 0, ended: 0, voided: 0, settled: 0, stuck: 0, strategiesOff: 0, line: null };
    const settings = getUpdownSettings(db);
    // 单独开关(两个分支都看):变化各打一行;诊断计数 = 单独关闭的条数。
    logSwitchChanges(settings);
    sum.strategiesOff = settings.disabledKeys.length;
    // 0. 上个进程没关掉的会话行:本 runner 的第一拍就收尾,不论录制开没开。此刻本进程还没开过任何连接
    // (连接只在启用分支挂起市场时开 —— 第 1 步重启恢复与第 4 步;停用分支每拍清空 sessions),而 closeStaleSessions
    // 不分行是谁开的 —— 之后每拍都扫会把本进程在线的连接行也关掉。
    if (!staleSessionsSwept && sessions.size === 0) {
      const n = store.closeStaleSessions(db, nowSec, "engine_restart");
      staleSessionsSwept = true;
      if (n > 0) console.warn(`[updown] closed ${n} stale sessions (engine_restart)`);
    }
    if (!settings.enabled) {
      for (const cid of [...sessions.keys()]) closeSession(cid, nowSec);
      sum.voided += voidAllLive("disabled", nowSec);
      sum.enabled = false;
      discoveryFailStreak = 0;
      discoveryStallSinceSec = null;
      writeStatus(false, nowSec, 0, settings.disabledKeys);
      return sum;
    }

    // 0b. 单独关闭的策略:窗口还没结束的在跑市场(含提前挂起、尚未开始的)关连接、整窗按 disabled 剔除,其它策略不受影响。
    // 窗口已结束、还在收尾宽限(END_GRACE_SEC)里等尾部断线入账的不剔除:照常走第 3 步收尾,按真实覆盖率记结果
    // (与总开关关闭不同 —— 那边在录市场一律剔除)。
    for (const [cid, lm] of [...live]) {
      if (isStrategyEnabled(settings, lm.row.coin, lm.row.duration) || nowSec >= lm.row.window_end) continue;
      if (voidLive(cid, "disabled", nowSec)) {
        sum.voided++;
        console.warn(`[updown] strategy ${marketTypeKey(lm.row.coin, lm.row.duration)} disabled: void ${lm.row.slug}`);
      }
    }

    // 1. 重启恢复:库里 live 但内存没有的市场(重新挂起,经 arm() 开它自己的连接;策略已单独关闭的不挂起、整窗 disabled 剔除)
    for (const row of store.listMarketsByStatus(db, ["live"])) {
      if (live.has(row.condition_id)) continue;
      if (row.window_end <= nowSec) {
        store.endMarket(db, row.condition_id, { pathJson: null, msgCount: 0, downtimeSec: row.window_end - row.window_start, nowSec, voidReason: "engine_restart" });
        sum.voided++;
        console.warn(`[updown] void ${row.slug}: engine_restart`);
      } else if (!isStrategyEnabled(settings, row.coin, row.duration)) {
        store.endMarket(db, row.condition_id, { pathJson: null, msgCount: 0, downtimeSec: row.window_end - row.window_start, nowSec, voidReason: "disabled" });
        sum.voided++;
        console.warn(`[updown] strategy ${marketTypeKey(row.coin, row.duration)} disabled: void ${row.slug}`);
      } else {
        arm(row, settings, nowSec);
        sum.armed++;
      }
    }
    // 1b. 停机期间整窗错过、从未挂起的市场:开轮再整窗 void(not_recorded),让缺口进 n_void 而不是永远躺在 upcoming。
    // 策略已单独关闭的按关闭收档(不开轮、不进 n_void),同第 4 步。
    for (const row of store.listMarketsByStatus(db, ["upcoming"])) {
      if (row.window_end + END_GRACE_SEC > nowSec) continue;
      if (!isStrategyEnabled(settings, row.coin, row.duration)) {
        skipDisabled(row, nowSec);
        continue;
      }
      store.openCycles(db, row, variants, settings.notional[row.duration], nowSec);
      store.setMarketLive(db, row.condition_id);
      store.endMarket(db, row.condition_id, { pathJson: null, msgCount: 0, downtimeSec: row.window_end - row.window_start, nowSec, voidReason: "not_recorded" });
      sum.voided++;
      console.warn(`[updown] void ${row.slug}: not_recorded (window passed before arming)`);
    }

    // 2. 发现:每个周期的当前窗口与后 DISCOVER_AHEAD_WINDOWS 个窗口(最多等 3 秒,其余后台落库)。
    // 单独关闭的策略不发现;重新打开后下一拍自然补上。
    const targets: DiscoveryTarget[] = [];
    for (const d of DURATIONS) {
      const ws = windowStart(nowSec, d);
      for (let k = 0; k <= DISCOVER_AHEAD_WINDOWS; k++) {
        const w = ws + k * DURATION_SEC[d];
        for (const coin of settings.coins) {
          if (!isStrategyEnabled(settings, coin, d)) continue;
          if (!store.getMarketBySlug(db, slugFor(coin, d, w))) targets.push({ coin, duration: d, windowStart: w });
        }
      }
    }
    if (targets.length > 0) await runDiscovery(targets, nowSec, sum);
    else if (allStrategiesOff(settings)) {
      // 每条策略都单独关着 = 没有上游工作(同总开关关闭):停滞清零,不让一次旧的停滞在这期间判红。
      discoveryFailStreak = 0;
      discoveryStallSinceSec = null;
    }

    // 3. 结束(等 END_GRACE_SEC 让尾部断线有机会被判死入账):问该市场自己的连接要覆盖率,评估完即关这条连接
    for (const [cid, lm] of [...live]) {
      if (lm.row.window_end + END_GRACE_SEC <= nowSec) {
        if (endLive(cid, lm, nowSec) === "void") sum.voided++;
        else sum.ended++;
      }
    }

    // 4. 挂起:窗口将在 ARM_LEAD_SEC(25 秒)内开始、尚未结束的 upcoming 市场;每个市场挂起时开它自己的连接。
    // 策略已单独关闭的(关闭前已发现的,或在飞的发现批次晚到落库的)不挂起、直接收档(skipDisabled)。
    for (const row of store.listMarketsByStatus(db, ["upcoming"])) {
      if (row.window_start <= nowSec + ARM_LEAD_SEC && nowSec < row.window_end) {
        if (!isStrategyEnabled(settings, row.coin, row.duration)) {
          skipDisabled(row, nowSec);
          continue;
        }
        arm(row, settings, nowSec);
        sum.armed++;
      }
    }
    sum.sessions = sessions.size;

    // 5. 结算
    const s = await settle(nowSec);
    sum.settled = s.settled;
    sum.stuck = s.stuck;

    // 6. 裁剪(每小时)
    if (nowSec - lastPruneSec >= PRUNE_EVERY_SEC) {
      lastPruneSec = nowSec;
      const p = store.pruneRetention(db, nowSec, { path: settings.pathRetentionDays, cycle: settings.cycleRetentionDays });
      if (p.paths + p.cycles + p.markets + p.metas > 0) {
        console.log(`[updown] prune paths=${p.paths} cycles=${p.cycles} markets=${p.markets} metas=${p.metas}`);
      }
    }

    // 7. 状态
    const pendingSettlement = store.countSettleable(db, nowSec); // 只数不取行
    writeStatus(true, nowSec, pendingSettlement, settings.disabledKeys);

    const parts: string[] = [];
    if (sum.discovered) parts.push(`discovered=${sum.discovered}`);
    if (sum.missing) parts.push(`missing=${sum.missing}`);
    if (sum.armed) parts.push(`armed=${sum.armed}`);
    if (sum.ended) parts.push(`ended=${sum.ended}`);
    if (sum.voided) parts.push(`void=${sum.voided}`);
    if (sum.settled) parts.push(`settled=${sum.settled}`);
    if (sum.stuck) parts.push(`stuck=${sum.stuck}`);
    sum.discoveryFailStreak = discoveryFailStreak;
    sum.discoveryStallSec = discoveryStallSinceSec == null ? 0 : Math.max(0, nowSec - discoveryStallSinceSec);
    sum.healthy = sum.discoveryStallSec < DISCOVERY_STALL_RED_SEC;
    if (!sum.healthy) parts.push(`UNHEALTHY discoveryStall=${sum.discoveryStallSec}s streak=${discoveryFailStreak}`);
    sum.line = parts.length
      ? `${parts.join(" ")} live=${live.size} sessions=${sessions.size}${sum.strategiesOff ? ` off=${sum.strategiesOff}` : ""}`
      : null;
    return sum;
  }

  function shutdown(nowSec: number = Math.floor(nowMs() / 1000)): void {
    for (const cid of [...sessions.keys()]) closeSession(cid, nowSec);
  }

  return { tick, shutdown };
}

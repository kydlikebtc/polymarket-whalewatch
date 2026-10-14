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
import { getUpdownSettings, type UpdownSettings } from "./settings";
import { DURATIONS, DURATION_SEC, slugFor, windowStart } from "./slugs";
import * as store from "./store";
import type { FeeInfo, Fill, Side, Trigger } from "./types";
import { VARIANTS } from "./variants";

export const DOWNTIME_VOID_SEC = 2;
export const SESSION_LEAD_SEC = 30;
/** 会话在窗口结束后再保留 30 秒:收尾评估推迟到 END_GRACE_SEC 之后,评估时连接必须还在。 */
export const SESSION_LINGER_SEC = 30;
export const SETTLE_GRACE_SEC = 30;
export const STUCK_AFTER_SEC = 86_400;
/**
 * 提前 25 秒挂起:applyUpdate 与路径都忽略 T0 之前的更新,提前挂没有副作用;而挂起晚于 T0 的头部缺口按未覆盖计,
 * 10 秒节拍 + 发现/结算可能的几秒延迟需要 ≥ 15 秒余量。不变量:ARM_LEAD_SEC < SESSION_LEAD_SEC(30),
 * 挂起时该窗口的连接已在同一拍更早一步打开。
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
const CLOSED_SESSION_KEEP_SEC = 3600;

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
  line: string | null;
}

interface LiveMarket {
  row: store.UpdownMarketRow;
  fee: FeeInfo;
  states: Map<string, CycleState>;
  path: PathBuilder;
  /** 挂起时刻(秒):窗口开始到挂起之间没有状态机在跑,这段按未覆盖计。 */
  armedAtSec: number;
}

interface SessionEntry {
  s: SessionLike;
  rowId: number;
  openedAt: number;
  /** 这条连接订阅的 token:没订阅某市场的会话对该市场等于没有会话。 */
  assets: Set<string>;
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

  const sessions = new Map<number, SessionEntry>();
  const closedSessions = new Map<number, { s: SessionLike; closedAt: number; assets: Set<string> }>();
  const live = new Map<string, LiveMarket>();
  const assetIndex = new Map<string, { cid: string; side: Side }>();
  const missingLogged = new Set<string>();
  let lastPruneSec = 0;
  let prevMsgs = 0;
  let prevTickSec = 0;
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

  function ensureSession(w: number, nowSec: number): void {
    if (sessions.has(w)) return;
    const assets = store.marketsForWindow(db, w).flatMap((m) => [m.up_token, m.down_token]);
    if (assets.length === 0) return;
    const s = createSession({ assets, onBook });
    const rowId = store.openSessionRow(db, { windowStart: w, openedAt: nowSec, assets: assets.length });
    s.start();
    sessions.set(w, { s, rowId, openedAt: nowSec, assets: new Set(assets) });
    console.log(`[updown] session open window=${w} assets=${assets.length}`);
  }

  function closeSession(w: number, nowSec: number): void {
    const e = sessions.get(w);
    if (!e) return;
    e.s.stop();
    const st = e.s.status();
    store.closeSessionRow(db, e.rowId, {
      closedAt: nowSec,
      msgs: st.msgs,
      reconnects: st.reconnects,
      downtimeMs: e.s.downtimeMsWithin(w * 1000, (w + 300) * 1000),
      errors: st.errors,
      skipped: st.skipped,
      error: null,
      lastClose: store.lastCloseText(st.lastClose),
    });
    sessions.delete(w);
    closedSessions.set(w, { s: e.s, closedAt: nowSec, assets: e.assets });
    for (const [k, v] of closedSessions) if (nowSec - v.closedAt > CLOSED_SESSION_KEEP_SEC) closedSessions.delete(k);
    console.log(
      `[updown] session close window=${w} msgs=${st.msgs} reconnects=${st.reconnects} errors=${st.errors} skipped=${st.skipped}`,
    );
  }

  /**
   * 市场窗口内没有被录到的秒数 = 挂起前的头部缺口 + 逐个 5 分钟窗口问当时的连接的断线时间;
   * 没有连接记录、或该连接没订阅这个市场的 token,都等于整段未覆盖。
   * 零数据的窗口(中途加币种 / 市场晚上架 / 慢拍迟挂起)必须 void,不能混成 no_trigger 样本。
   */
  function coverageDowntimeSec(lm: LiveMarket): number {
    const startSec = lm.row.window_start;
    const endSec = lm.row.window_end;
    let ms = Math.max(0, Math.min(lm.armedAtSec, endSec) - startSec) * 1000;
    const from = Math.max(startSec, lm.armedAtSec);
    for (let w = windowStart(from, "5m"); w < endSec; w += 300) {
      const a = Math.max(w, from) * 1000;
      const b = Math.min(w + 300, endSec) * 1000;
      if (b <= a) continue;
      const rec = sessions.get(w) ?? closedSessions.get(w);
      const subscribed = rec != null && rec.assets.has(lm.row.up_token) && rec.assets.has(lm.row.down_token);
      ms += subscribed ? rec.s.downtimeMsWithin(a, b) : b - a;
    }
    return ms / 1000;
  }

  function arm(row: store.UpdownMarketRow, settings: UpdownSettings, nowSec: number): void {
    const fee = store.feeInfoOf(row);
    const notional = settings.notional[row.duration];
    store.openCycles(db, row, VARIANTS, notional, nowSec);
    store.setMarketLive(db, row.condition_id);
    const states = new Map<string, CycleState>(
      VARIANTS.map((v) => [
        v.code,
        openCycle({
          variant: v,
          notional,
          execDelayMs: settings.execDelayMs,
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
    console.log(`[updown] armed ${row.slug} variants=${VARIANTS.length} notional=$${notional}`);
    // 这个窗口的连接早已打开、却没订阅这个市场(市场在连接打开之后才被发现,如中途加币种):这一段对它等于没有连接,
    // coverageDowntimeSec 按未覆盖计,窗口注定整窗 void —— 留一行,让这种 void 能从日志里解释。
    // 连接还没开的(重启恢复时第 1 步先于第 4 步)不算:本拍稍后开的连接会把它订上。
    const w = windowStart(Math.max(nowSec, row.window_start), "5m");
    const sess = sessions.get(w);
    if (sess && !(sess.assets.has(row.up_token) && sess.assets.has(row.down_token))) {
      console.warn(`[updown] armed but unsubscribed ${row.slug} (window session already open)`);
    }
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
    const downtimeSec = coverageDowntimeSec(lm);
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

  function voidAllLive(reason: string, nowSec: number): number {
    let n = 0;
    if (live.size > 0) console.warn(`[updown] voiding ${live.size} live market(s): ${reason}`);
    for (const [cid, lm] of [...live]) {
      store.endMarket(db, cid, { pathJson: null, msgCount: lm.path.msgCount(), downtimeSec: lm.row.window_end - lm.row.window_start, nowSec, voidReason: reason });
      live.delete(cid);
      assetIndex.delete(lm.row.up_token);
      assetIndex.delete(lm.row.down_token);
      n++;
    }
    return n;
  }

  function writeStatus(enabled: boolean, nowSec: number, pendingSettlement: number): void {
    const sess = [...sessions].map(([w, e]) => {
      const st = e.s.status();
      return { windowStart: w, connected: st.connected, msgs: st.msgs, reconnects: st.reconnects, lastMsgMs: st.lastMsgMs };
    });
    const total = sess.reduce((a, s) => a + s.msgs, 0);
    const dt = prevTickSec > 0 ? nowSec - prevTickSec : 0;
    const msgsPerSec = dt > 0 && total >= prevMsgs ? (total - prevMsgs) / dt : 0;
    prevMsgs = total;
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
    });
  }

  async function tick(nowSec: number): Promise<TickSummary> {
    const sum: TickSummary = { enabled: true, healthy: true, discoveryFailStreak: 0, discoveryStallSec: 0, discovered: 0, missing: 0, sessions: 0, armed: 0, ended: 0, voided: 0, settled: 0, stuck: 0, line: null };
    const settings = getUpdownSettings(db);
    // 0. 上个进程没关掉的会话行:本 runner 的第一拍就收尾,不论录制开没开。此刻本进程还没开过任何连接
    // (连接只在启用分支的第 4 步开;停用分支每拍清空 sessions),而 closeStaleSessions 不分行是谁开的 ——
    // 之后每拍都扫会把本进程在线的连接行也关掉。
    if (!staleSessionsSwept && sessions.size === 0) {
      const n = store.closeStaleSessions(db, nowSec, "engine_restart");
      staleSessionsSwept = true;
      if (n > 0) console.warn(`[updown] closed ${n} stale sessions (engine_restart)`);
    }
    if (!settings.enabled) {
      for (const w of [...sessions.keys()]) closeSession(w, nowSec);
      sum.voided += voidAllLive("disabled", nowSec);
      sum.enabled = false;
      discoveryFailStreak = 0;
      discoveryStallSinceSec = null;
      writeStatus(false, nowSec, 0);
      return sum;
    }

    // 1. 重启恢复:库里 live 但内存没有的市场
    for (const row of store.listMarketsByStatus(db, ["live"])) {
      if (live.has(row.condition_id)) continue;
      if (row.window_end <= nowSec) {
        store.endMarket(db, row.condition_id, { pathJson: null, msgCount: 0, downtimeSec: row.window_end - row.window_start, nowSec, voidReason: "engine_restart" });
        sum.voided++;
        console.warn(`[updown] void ${row.slug}: engine_restart`);
      } else {
        arm(row, settings, nowSec);
        sum.armed++;
      }
    }
    // 1b. 停机期间整窗错过、从未挂起的市场:开轮再整窗 void(not_recorded),让缺口进 n_void 而不是永远躺在 upcoming。
    for (const row of store.listMarketsByStatus(db, ["upcoming"])) {
      if (row.window_end + END_GRACE_SEC > nowSec) continue;
      store.openCycles(db, row, VARIANTS, settings.notional[row.duration], nowSec);
      store.setMarketLive(db, row.condition_id);
      store.endMarket(db, row.condition_id, { pathJson: null, msgCount: 0, downtimeSec: row.window_end - row.window_start, nowSec, voidReason: "not_recorded" });
      sum.voided++;
      console.warn(`[updown] void ${row.slug}: not_recorded (window passed before arming)`);
    }

    // 2. 发现:每个周期的当前窗口与后 DISCOVER_AHEAD_WINDOWS 个窗口(最多等 3 秒,其余后台落库)
    const targets: DiscoveryTarget[] = [];
    for (const d of DURATIONS) {
      const ws = windowStart(nowSec, d);
      for (let k = 0; k <= DISCOVER_AHEAD_WINDOWS; k++) {
        const w = ws + k * DURATION_SEC[d];
        for (const coin of settings.coins) {
          if (!store.getMarketBySlug(db, slugFor(coin, d, w))) targets.push({ coin, duration: d, windowStart: w });
        }
      }
    }
    if (targets.length > 0) await runDiscovery(targets, nowSec, sum);

    // 3. 结束(先于关连接,结束时要问连接要覆盖率;等 END_GRACE_SEC 让尾部断线有机会被判死入账)
    for (const [cid, lm] of [...live]) {
      if (lm.row.window_end + END_GRACE_SEC <= nowSec) {
        if (endLive(cid, lm, nowSec) === "void") sum.voided++;
        else sum.ended++;
      }
    }

    // 4. 连接:当前 5 分钟窗口一条,下一窗口提前 30 秒开,上一窗口过 SESSION_LINGER_SEC(30 秒)关
    const b = windowStart(nowSec, "5m");
    ensureSession(b, nowSec);
    if (nowSec >= b + 300 - SESSION_LEAD_SEC) ensureSession(b + 300, nowSec);
    for (const w of [...sessions.keys()]) if (w + 300 + SESSION_LINGER_SEC <= nowSec) closeSession(w, nowSec);
    sum.sessions = sessions.size;

    // 5. 挂起:窗口将在 ARM_LEAD_SEC(25 秒)内开始、尚未结束的 upcoming 市场
    for (const row of store.listMarketsByStatus(db, ["upcoming"])) {
      if (row.window_start <= nowSec + ARM_LEAD_SEC && nowSec < row.window_end) {
        arm(row, settings, nowSec);
        sum.armed++;
      }
    }

    // 6. 结算
    const s = await settle(nowSec);
    sum.settled = s.settled;
    sum.stuck = s.stuck;

    // 7. 裁剪(每小时)
    if (nowSec - lastPruneSec >= PRUNE_EVERY_SEC) {
      lastPruneSec = nowSec;
      const p = store.pruneRetention(db, nowSec, { path: settings.pathRetentionDays, cycle: settings.cycleRetentionDays });
      if (p.paths + p.cycles + p.markets + p.metas > 0) {
        console.log(`[updown] prune paths=${p.paths} cycles=${p.cycles} markets=${p.markets} metas=${p.metas}`);
      }
    }

    // 8. 状态
    const pendingSettlement = store.countSettleable(db, nowSec); // 只数不取行
    writeStatus(true, nowSec, pendingSettlement);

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
    sum.line = parts.length ? `${parts.join(" ")} live=${live.size} sessions=${sessions.size}` : null;
    return sum;
  }

  function shutdown(nowSec: number = Math.floor(nowMs() / 1000)): void {
    for (const w of [...sessions.keys()]) closeSession(w, nowSec);
  }

  return { tick, shutdown };
}

import type { DB } from "./db";
import { readOrderLag, type LagReading } from "./orders/shadow";
import { ENTRY_MAX_AGE_SEC } from "./signalDelivery";
import { DIGEST_DAY_KEY, DIGEST_PREV_KEY } from "./signalDigest";
import type { SignalRecord } from "./signalRecord";
import { isShadowParams, pushableSql } from "./shadowStrategy";
import { readSkillPoolMeta, SKILL_MAX_AGE_SEC } from "./skillPool";
import { strategyCode } from "./strategyCodes";
import { sourceOf } from "./strategyFeed";
import { countStraySettlements, strategyRecord30d } from "./strategySignals";
import { logSwitch } from "./switchLog";
import { getTelegramHealth, type TelegramHealth } from "./telegramHealth";
import { readActiveAlarms, type ActiveAlarm } from "./upstreamAlarm";
import { readPositionMeta, type PositionMetaSummary } from "./positionMeta";
import { readChainFillSummary, type ChainFillSummary } from "./chainFills";
import { readLatency, type LatencyReport } from "./alertLatency";
import { readUpstreamStats, type UpstreamStats } from "./upstreamMeter";

// /manage 运营页的数据层(admin 视角,与 /record 的公开口径刻意分开):
// 全部 13 档都在列 —— 「放开哪几档」这个决策恰恰要看未放开档的台账表现。
// 零上游调用,全部持久化状态。

export interface StrategyPushRow {
  id: number;
  /** 对外档位码 —— 订阅方按它认档,运营答疑时要看得见(null = 未登记)。 */
  code: string | null;
  name: string;
  source: string;
  /** 策略本身是否参与开仓(follow_strategies.enabled)。 */
  enabled: boolean;
  /** 是否进对外投递总线(push_enabled)—— 本页要管理的开关。 */
  pushEnabled: boolean;
  /** 30d 价格调整战绩(全量纸面口径,gradeRows 唯一实现)。 */
  record: SignalRecord;
  signals: {
    total: number;
    last24h: number;
    lastEmittedAt: number | null;
  };
  /** 已发送的 entry 投递计数(按通道)。 */
  deliveries: { sentPaid: number; sentPublic: number };
  /**
   * 影子档(拆单聚合 P23):只做纸面记录,不推送。只有影子档这一行有这个键,页面写
   * 「影子档 · 只做纸面记录」、不放推送开关;其余行的字节和改动前一样。
   */
  shadow?: true;
  /** 自动退役的时刻(R7,lib/strategyRetire.ts);只有退役的档有这个键。 */
  retiredAt?: number;
}

export interface RecentSignalRow {
  id: number;
  strategyName: string;
  conditionId: string;
  title: string;
  outcome: string;
  entryPrice: number | null;
  emittedAt: number;
  settled: boolean;
  won: boolean | null;
  channels: { channel: string; status: string }[];
}

/** 一个已配置投递通道的积压视图(运营问题:「该发的发出去没有」)。 */
export interface ChannelBacklog {
  key: string;
  minEmitAgeSec: number;
  /** 已到点、未过新鲜度上限、却还没有投递记录的 entry 数 —— 应为 0 或很快归零。 */
  pendingEntries: number;
}

/**
 * ① 聪明钱动向的台账单行:一条 consensus/smart 告警 + 它的去向。
 *
 * 「去向」三列的可得性刻意不同,如实呈现而不是假装同质:
 *   - 𝕏:有逐行记录(x_posts.alert_id + status);
 *   - 总线→webhook:有逐行记录(bus_signals dedup=alert:<id> × bus_deliveries);
 *   - TG:**没有**逐行记录 —— alertEngine 是先发后记(transient 失败连
 *     alerts 行都不落,permanent 失败保留行照记),行的存在只证明「已入库」。
 *     UI 对 TG 只标配置态,不伪造逐行状态。
 */
export interface SmartLedgerRow {
  id: number;
  /** 'consensus' | 'smart'(= feed 里的 heavy 原料)。 */
  type: string;
  title: string | null;
  outcome: string | null;
  emittedAt: number;
  summary: string;
  /** x_posts 命中(kind whale/consensus):status,未发为 null。 */
  xStatus: string | null;
  /** 总线投影:是否已投影 + 逐通道投递状态。 */
  bus: { projected: boolean; channels: { channel: string; status: string }[] };
}

function smartSummary(type: string, payload: Record<string, unknown>): string {
  const num = (v: unknown): number | null =>
    typeof v === "number" && Number.isFinite(v) ? v : null;
  if (type === "consensus") {
    const n = num(payload.walletCount);
    const usd = num(payload.totalNetUsd);
    return [
      n != null ? `${n} 钱包` : null,
      usd != null ? `$${Math.round(usd).toLocaleString()}` : null,
    ]
      .filter(Boolean)
      .join(" · ");
  }
  const size = num(payload.size);
  const price = num(payload.price);
  const usd = size != null && price != null ? size * price : null;
  const side = typeof payload.side === "string" ? payload.side : null;
  return [
    usd != null ? `$${Math.round(usd).toLocaleString()}` : null,
    side,
    price != null ? `@${price}` : null,
  ]
    .filter(Boolean)
    .join(" ");
}

/** ① 台账最近 N 条(consensus/smart 告警)+ 去向。 */
export function buildSmartLedger(db: DB, limit = 20): SmartLedgerRow[] {
  const rows = db
    .prepare(
      `SELECT id, type, payload, created_at FROM alerts
       WHERE type IN ('consensus','smart')
       ORDER BY created_at DESC, id DESC LIMIT ?`,
    )
    .all(limit) as {
    id: number;
    type: string;
    payload: string;
    created_at: number;
  }[];
  const xStmt = db.prepare(
    "SELECT status FROM x_posts WHERE alert_id = ? ORDER BY id DESC LIMIT 1",
  );
  const busStmt = db.prepare("SELECT id FROM bus_signals WHERE dedup_key = ?");
  const chStmt = db.prepare(
    "SELECT channel, status FROM bus_deliveries WHERE bus_signal_id = ? ORDER BY channel",
  );
  return rows.map((r) => {
    let payload: Record<string, unknown> = {};
    try {
      payload = JSON.parse(r.payload) as Record<string, unknown>;
    } catch {
      // 坏载荷:摘要留空,行仍完整。
    }
    const busRow = busStmt.get(`alert:${r.id}`) as { id: number } | undefined;
    return {
      id: r.id,
      type: r.type,
      title: typeof payload.title === "string" ? payload.title : null,
      outcome: typeof payload.outcome === "string" ? payload.outcome : null,
      emittedAt: r.created_at,
      summary: smartSummary(r.type, payload),
      xStatus:
        (xStmt.get(r.id) as { status: string } | undefined)?.status ?? null,
      bus: {
        projected: busRow != null,
        channels: busRow
          ? (chStmt.all(busRow.id) as { channel: string; status: string }[])
          : [],
      },
    };
  });
}

/**
 * ① 原始事件线的统一台账行:大额/共识来自 alerts(源表),发现来自
 * bus_signals(它的唯一落库形态)。三类合并按时间倒序 —— 运营者要的是
 * 「这条线最近发生了什么、去了哪」一张表,不是按存储表各看一张。
 */
export interface EventLedgerRow extends SmartLedgerRow {}

export function buildEventLedger(db: DB, limit = 20): EventLedgerRow[] {
  const base = buildSmartLedger(db, limit);
  const discovery = (
    db
      .prepare(
        `SELECT b.id, b.payload, b.emitted_at FROM bus_signals b
         WHERE b.source_type = 'discovery'
         ORDER BY b.emitted_at DESC, b.id DESC LIMIT ?`,
      )
      .all(limit) as { id: number; payload: string; emitted_at: number }[]
  ).map((r): EventLedgerRow => {
    let payload: Record<string, unknown> = {};
    try {
      payload = JSON.parse(r.payload) as Record<string, unknown>;
    } catch {
      // 坏载荷:摘要留空。
    }
    const addr = typeof payload.address === "string" ? payload.address : null;
    const score =
      typeof payload.score === "number" && Number.isFinite(payload.score)
        ? payload.score
        : null;
    return {
      // 发现事件与 alerts 的 id 是两个命名空间,取负避免 React key 撞车
      // (仅展示用,不是稳定引用)。
      id: -r.id,
      type: "discovery",
      title: null,
      outcome: null,
      emittedAt: r.emitted_at,
      summary: [
        addr ? `${addr.slice(0, 6)}…${addr.slice(-4)}` : null,
        score != null ? `score ${score}` : null,
      ]
        .filter(Boolean)
        .join(" · "),
      xStatus: null, // 发现事件不接 𝕏
      bus: {
        projected: true,
        channels: db
          .prepare(
            "SELECT channel, status FROM bus_deliveries WHERE bus_signal_id = ? ORDER BY channel",
          )
          .all(r.id) as { channel: string; status: string }[],
      },
    };
  });
  return [...base, ...discovery]
    .sort((a, b) => b.emittedAt - a.emittedAt)
    .slice(0, limit);
}

/**
 * 总线台账单行(运营视角):一条 bus 事件 + 它的逐通道投递状态。
 * 与 RecentSignalRow 的分工:那边是**策略**信号台账(strategy_signals ×
 * signal_deliveries),这边是**总线**台账(bus_signals × bus_deliveries)——
 * 两本账,两张表,同一套「发了没有」的问题。
 */
export interface BusLedgerRow {
  id: number;
  sourceType: string;
  title: string | null;
  conditionId: string | null;
  emittedAt: number;
  /** payload 一行摘要,按类型取最有信息量的两三个字段,运营者扫一眼用。 */
  summary: string;
  channels: { channel: string; status: string }[];
}

/** payload → 一行人话。坏载荷/缺字段一律降级成空串,不抛。 */
function busSummary(
  sourceType: string,
  payload: Record<string, unknown>,
): string {
  const num = (v: unknown): number | null =>
    typeof v === "number" && Number.isFinite(v) ? v : null;
  const str = (v: unknown): string | null =>
    typeof v === "string" && v ? v : null;
  if (sourceType === "large") {
    const usd = num(payload.usd);
    const side = str(payload.side);
    const price = num(payload.price);
    return [
      usd != null ? `$${Math.round(usd).toLocaleString()}` : null,
      side,
      price != null ? `@${price}` : null,
    ]
      .filter(Boolean)
      .join(" ");
  }
  if (sourceType === "consensus") {
    const n = num(payload.walletCount);
    const usd = num(payload.totalNetUsd);
    return [
      n != null ? `${n} 钱包` : null,
      usd != null ? `$${Math.round(usd).toLocaleString()}` : null,
      str(payload.outcome),
    ]
      .filter(Boolean)
      .join(" · ");
  }
  if (sourceType === "discovery") {
    const addr = str(payload.address);
    const score = num(payload.score);
    return [
      addr ? `${addr.slice(0, 6)}…${addr.slice(-4)}` : null,
      score != null ? `score ${score}` : null,
    ]
      .filter(Boolean)
      .join(" · ");
  }
  if (sourceType === "order") {
    // 载荷是合单对象(lib/orders/object.ts):事件、事件那一刻的链累计、方向。
    const rec = (v: unknown): Record<string, unknown> =>
      typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {};
    const usd = num(rec(payload.chain).usd);
    const money = [
      usd != null ? `$${Math.round(usd).toLocaleString()}` : null,
      str(payload.side),
    ]
      .filter(Boolean)
      .join(" ");
    return [
      str(payload.event),
      money || null,
      rec(payload.order).smallOnly === true ? "全小单" : null,
    ]
      .filter(Boolean)
      .join(" · ");
  }
  return "";
}

/** 总线台账最近 N 条 + 逐通道投递状态(bus_deliveries)。 */
export function buildBusLedger(db: DB, limit = 20): BusLedgerRow[] {
  const rows = db
    .prepare(
      `SELECT id, source_type, title, condition_id, payload, emitted_at
       FROM bus_signals ORDER BY emitted_at DESC, id DESC LIMIT ?`,
    )
    .all(limit) as {
    id: number;
    source_type: string;
    title: string | null;
    condition_id: string | null;
    payload: string;
    emitted_at: number;
  }[];
  const chStmt = db.prepare(
    "SELECT channel, status FROM bus_deliveries WHERE bus_signal_id = ? ORDER BY channel",
  );
  return rows.map((r) => {
    let payload: Record<string, unknown> = {};
    try {
      payload = JSON.parse(r.payload) as Record<string, unknown>;
    } catch {
      // 坏载荷:摘要留空,行仍完整。
    }
    return {
      id: r.id,
      sourceType: r.source_type,
      title: r.title,
      conditionId: r.condition_id,
      emittedAt: r.emitted_at,
      summary: busSummary(r.source_type, payload),
      channels: chStmt.all(r.id) as { channel: string; status: string }[],
    };
  });
}

/**
 * 结算对账读数(strategy_signals × follow_positions)。对账补齐次数只活在 worker
 * stdout(`[engine] follow cycle … sigReconciled`),这里给的是能直接查库得到的
 * 三项,页面据此高亮:
 *   - stray:仓位已 settled 而台账仍 settled=0 的行数。对账每轮兜底,正常恒为 0;
 *     持续 >0 = 回填路径在坏(SQLITE_BUSY/磁盘)或有对账拒碰的自相矛盾行,
 *     看 [follow] 日志的「对账补齐 / 对账写入失败」。
 *   - tsMismatch7d:近 7d 已结算台账行里 settled_ts 与仓位 exit_ts 偏差 >300s
 *     (或仓位 exit_ts 为 NULL)的行数。正常结算与对账两条路径都写仓位 exit_ts
 *     —— 下游 7d 陈旧闸 / 48h 窗口据此判新鲜,应恒为 0。
 */
export interface SettlementReconcile {
  stray: number;
  tsMismatch7d: number;
  /**
   * 结算滞留:所在市场的缓存 meta 已 closed 且未争议、仓位却仍 open 的行数。
   * 结算循环每轮都会处理这些行,正常恒为 0(最多滞后一轮);持续 >0 = 那一行
   * 结算不了(outcome_index 不可用 / outcomePrices 坏值),看 [follow] 日志的
   * 「结算滞留」行或在容器里跑 `npx tsx scripts/settle-audit.ts` 逐仓核查。
   * (2026-09-28 cs2-eye-k271:巨鲸档仓位在市场终局两天后仍 open,此前无任何
   * 库内读数能暴露它。)只查缓存,零上游;gamma 查不到 meta 的仓不在此数。
   * 宽限 15 分钟:写 market_meta 缓存的不止结算循环(告警 tick / 结果回填 /
   * consensus 路由都会先把行翻成 closed),到下一轮 follow(5 分钟一轮)之前
   * 仓位本来就还 open,不算滞留;closed 行永不刷新,fetched_at 即首次看到 closed
   * 的时刻。
   */
  stuckOpen: number;
}

export interface AdminSignalOverview {
  updatedAt: number;
  strategies: StrategyPushRow[];
  recent: RecentSignalRow[];
  ops: {
    tg: TelegramHealth | null;
    digest: { day: string | null; tail: string | null };
    backupDay: string | null;
    /** config engine_started_at —— 顶部摘要条算运行时长用。 */
    engineStartedAt: number | null;
    /** 全部档位近 24h 的台账信号总数。 */
    signalsLast24h: number;
    /** 未吊销 api key 数。 */
    activeKeys: number;
    /** 由 route 按部署配置传入的通道清单 + 各自积压(未配置通道不出现)。 */
    channels: ChannelBacklog[];
    /** 结算对账读数,见 SettlementReconcile。 */
    settlementReconcile: SettlementReconcile;
    /**
     * 上游调用计量(近 60 分钟窗口 + 近 24h 合计,见 lib/upstreamMeter)。
     *
     * 全站最稀缺的资源是上游请求预算 —— 限流层保护的单位就是它。此前它是
     * 唯一没有仪表的关键资源:「一次钱包画像 ≈42 次调用」是估算,「这条要不要
     * 带闸上线」的每次裁决都引用那个估算。
     */
    upstream: UpstreamStats;
    /**
     * 上游故障告警(下一轮脑暴 W9,lib/upstreamAlarm.ts):现在判为出事的调用点(近 60 分钟
     * 请求大半答 4xx)。空 = 没有出事的,或者告警循环还没跑过。
     */
    upstreamAlarms: ActiveAlarm[];
    /** 持仓行 metadata 和组合单推断的比对,近 7 天(Y3,lib/positionMeta.ts)。 */
    positionMeta: PositionMetaSummary;
    /** 链上大额成交对账,近 7 天(Y4,lib/chainFills.ts)。 */
    chainFills: ChainFillSummary;
    /** 提醒延迟,近 7 天,按出口拆开(Y25,lib/alertLatency.ts)。 */
    alertLatency: LatencyReport;
    /**
     * 技能池快照(第五批,lib/skillPool.ts):技能共识靠它计票。null = 从未计算;
     * stale = 超过 48h,此时技能共识 fail-closed 不开仓 —— 运营者要能一眼看见。
     */
    skillPool: {
      day: string;
      computedAt: number;
      candidates: number;
      eligible: number;
      stale: boolean;
    } | null;
    /**
     * 合单引擎（拆单聚合 S10）近 24 小时的抓取延迟：成交时间到引擎第一次抓到它的那一轮，按合单
     * 的成交明细算。收单在间隔之外只等 15 秒，延迟常常超过它就该加大宽限。n = 0 是近 24 小时
     * 没有成交进合单（引擎关着、或者市场很静），不是延迟为 0。
     */
    orderLag: LagReading;
  };
}

const RECENT_LIMIT = 20;
// 结算对账 tsMismatch 的窗口与容差:只盯最近 7 天的回填行为;两条回填路径都写
// 仓位 exit_ts,300s 是给「同轮时钟差」留的余量,超过即口径漂移。
const RECONCILE_WINDOW_SEC = 7 * 86_400;
/** 结算滞留宽限:缓存翻成 closed 后留一轮 follow(5 分钟)的余量再计数。 */
const STUCK_OPEN_GRACE_SEC = 15 * 60;
const SETTLED_TS_TOLERANCE_SEC = 300;

/** 推送开关(本页唯一的写操作)。未知 id 返回 false。 */
export function setStrategyPush(
  db: DB,
  strategyId: number,
  enabled: boolean,
  nowSec: number = Math.floor(Date.now() / 1000),
  actor?: string,
): boolean {
  const was = db
    .prepare("SELECT push_enabled AS push FROM follow_strategies WHERE id = ?")
    .get(strategyId) as { push: number } | undefined;
  // 重新打开一档退役的(R7):退役标记清掉,从现在起重新攒样本,不然第二天又会被撤。
  const res = db
    .prepare(
      `UPDATE follow_strategies
          SET push_enabled = @on,
              push_resumed_at = CASE WHEN @on = 1 AND retired_at IS NOT NULL THEN @now ELSE push_resumed_at END,
              retired_reading = CASE WHEN @on = 1 THEN NULL ELSE retired_reading END,
              retired_at = CASE WHEN @on = 1 THEN NULL ELSE retired_at END
        WHERE id = @id`,
    )
    .run({ on: enabled ? 1 : 0, id: strategyId, now: nowSec });
  const word = (on: boolean) => (on ? "推送中" : "已关");
  if (was)
    logSwitch(
      db,
      `strategy_push:${strategyId}`,
      word(was.push === 1),
      word(enabled),
      actor,
      nowSec,
    );
  return res.changes === 1;
}

export function buildAdminSignalOverview(
  db: DB,
  opts: {
    nowSec?: number;
    /** 部署实际配置的投递通道(route 从 env + webhook 表拼出),用于积压计算。 */
    channels?: { key: string; minEmitAgeSec: number }[];
  } = {},
): AdminSignalOverview {
  const nowSec = opts.nowSec ?? Math.floor(Date.now() / 1000);
  const strategies = (
    db
      .prepare(
        "SELECT id, name, enabled, push_enabled, params_json, retired_at FROM follow_strategies ORDER BY id",
      )
      .all() as {
      id: number;
      name: string;
      enabled: number;
      push_enabled: number;
      params_json: string | null;
      retired_at: number | null;
    }[]
  ).map((st): StrategyPushRow => {
    const counts = db
      .prepare(
        `SELECT COUNT(*) AS total,
                SUM(CASE WHEN emitted_at >= ? THEN 1 ELSE 0 END) AS last24h,
                MAX(emitted_at) AS lastEmittedAt
         FROM strategy_signals WHERE strategy_id = ?`,
      )
      .get(nowSec - 86_400, st.id) as {
      total: number;
      last24h: number | null;
      lastEmittedAt: number | null;
    };
    const sentBy = (channel: string): number =>
      (
        db
          .prepare(
            `SELECT COUNT(*) AS n FROM signal_deliveries d
             JOIN strategy_signals s ON s.id = d.signal_id
             WHERE s.strategy_id = ? AND d.event = 'entry'
               AND d.channel = ? AND d.status = 'sent'`,
          )
          .get(st.id, channel) as { n: number }
      ).n;
    return {
      id: st.id,
      code: strategyCode(st.name),
      name: st.name,
      source: sourceOf(st.params_json),
      enabled: st.enabled === 1,
      pushEnabled: st.push_enabled === 1,
      record: strategyRecord30d(db, st.id, nowSec),
      signals: {
        total: counts.total,
        last24h: counts.last24h ?? 0,
        lastEmittedAt: counts.lastEmittedAt,
      },
      deliveries: {
        sentPaid: sentBy("tg_paid"),
        sentPublic: sentBy("tg_public"),
      },
      ...(isShadowParams(st.params_json) ? { shadow: true as const } : {}),
      ...(st.push_enabled !== 1 && st.retired_at != null
        ? { retiredAt: st.retired_at }
        : {}),
    };
  });

  const recentRows = db
    .prepare(
      `SELECT s.id, st.name AS strategyName, s.condition_id, s.title, s.outcome,
              s.entry_price, s.emitted_at, s.settled, s.won
       FROM strategy_signals s
       JOIN follow_strategies st ON st.id = s.strategy_id
       ORDER BY s.emitted_at DESC, s.id DESC LIMIT ${RECENT_LIMIT}`,
    )
    .all() as {
    id: number;
    strategyName: string;
    condition_id: string;
    title: string | null;
    outcome: string;
    entry_price: number | null;
    emitted_at: number;
    settled: number;
    won: number | null;
  }[];
  const chStmt = db.prepare(
    "SELECT channel, status FROM signal_deliveries WHERE signal_id = ? AND event = 'entry' ORDER BY channel",
  );
  const recent: RecentSignalRow[] = recentRows.map((r) => ({
    id: r.id,
    strategyName: r.strategyName,
    conditionId: r.condition_id,
    title: r.title ?? "",
    outcome: r.outcome,
    entryPrice: r.entry_price,
    emittedAt: r.emitted_at,
    settled: r.settled === 1,
    won: r.won === 1 ? true : r.won === 0 ? false : null,
    channels: chStmt.all(r.id) as { channel: string; status: string }[],
  }));

  const cfg = (key: string): string | null =>
    (
      db.prepare("SELECT value FROM config WHERE key = ?").get(key) as
        { value: string | null } | undefined
    )?.value ?? null;

  // 通道积压:与 runDeliveryCycle 的 due/stale 判据同口径(到点 = emitted_at
  // ≤ now − minEmitAge;过期 = 再往前 ENTRY_MAX_AGE)。积压 >0 且持续,
  // 说明投递循环停了或被健康冻结 —— 这是「该发没发」的直接读数。
  const pendingStmt = db.prepare(
    `SELECT COUNT(*) AS n FROM strategy_signals s
     JOIN follow_strategies st ON st.id = s.strategy_id
     WHERE ${pushableSql("st")}
       AND s.emitted_at <= ? AND s.emitted_at > ?
       AND NOT EXISTS (SELECT 1 FROM signal_deliveries d
                       WHERE d.signal_id = s.id AND d.event = 'entry' AND d.channel = ?)`,
  );
  const channels: ChannelBacklog[] = (opts.channels ?? []).map((c) => {
    const dueBefore = nowSec - c.minEmitAgeSec;
    return {
      key: c.key,
      minEmitAgeSec: c.minEmitAgeSec,
      pendingEntries: (
        pendingStmt.get(dueBefore, dueBefore - ENTRY_MAX_AGE_SEC, c.key) as {
          n: number;
        }
      ).n,
    };
  });

  const signalsLast24h = (
    db
      .prepare(
        "SELECT COUNT(*) AS n FROM strategy_signals WHERE emitted_at >= ?",
      )
      .get(nowSec - 86_400) as { n: number }
  ).n;
  const activeKeys = (
    db
      .prepare("SELECT COUNT(*) AS n FROM api_keys WHERE revoked_at IS NULL")
      .get() as { n: number }
  ).n;
  // 结算对账:stray 与 reconcileSignalSettlements 同一谓词(lib/strategySignals);
  // tsMismatch7d 只查已结算行,exit_ts 为 NULL 的 JOIN 行同样算偏差(仓位没
  // 结算时刻却有已结算的台账,是同一种口径漂移)。
  const settlementReconcile: SettlementReconcile = {
    stray: countStraySettlements(db),
    // CASE 保证先 json_valid 再 json_extract(AND 的求值顺序 SQLite 不保证),
    // 一行坏 JSON 不该把整张运营页打成 500。json 的 true 取出来是 1。
    stuckOpen: (
      db
        .prepare(
          `SELECT COUNT(*) AS n FROM follow_positions p
           JOIN market_meta m ON m.condition_id = p.condition_id
           WHERE p.status = 'open'
             AND m.fetched_at <= ?
             AND CASE WHEN json_valid(m.meta_json)
                      THEN json_extract(m.meta_json, '$.closed') END = 1
             AND COALESCE(CASE WHEN json_valid(m.meta_json)
                               THEN json_extract(m.meta_json, '$.umaDisputed') END, 0) <> 1`,
        )
        .get(nowSec - STUCK_OPEN_GRACE_SEC) as { n: number }
    ).n,
    tsMismatch7d: (
      db
        .prepare(
          `SELECT COUNT(*) AS n FROM strategy_signals s
           JOIN follow_positions p ON p.id = s.position_id
           WHERE s.settled = 1 AND s.settled_ts >= ?
             AND (p.exit_ts IS NULL OR ABS(s.settled_ts - p.exit_ts) > ?)`,
        )
        .get(nowSec - RECONCILE_WINDOW_SEC, SETTLED_TS_TOLERANCE_SEC) as {
        n: number;
      }
    ).n,
  };
  const engineStartedAtRaw = cfg("engine_started_at");
  const engineStartedAt =
    engineStartedAtRaw != null && Number.isFinite(Number(engineStartedAtRaw))
      ? Number(engineStartedAtRaw)
      : null;

  return {
    updatedAt: nowSec,
    strategies,
    recent,
    ops: {
      tg: getTelegramHealth(db),
      digest: { day: cfg(DIGEST_DAY_KEY), tail: cfg(DIGEST_PREV_KEY) },
      backupDay: cfg("db_backup_last_day"),
      engineStartedAt,
      signalsLast24h,
      activeKeys,
      channels,
      settlementReconcile,
      upstream: readUpstreamStats(db, { nowSec }),
      upstreamAlarms: readActiveAlarms(db, nowSec),
      positionMeta: readPositionMeta(db, 7, nowSec * 1000),
      chainFills: readChainFillSummary(db, nowSec, 7),
      alertLatency: readLatency(db, nowSec, 7),
      skillPool: (() => {
        const m = readSkillPoolMeta(db);
        return m
          ? { ...m, stale: nowSec - m.computedAt > SKILL_MAX_AGE_SEC }
          : null;
      })(),
      orderLag: readOrderLag(db, nowSec),
    },
  };
}

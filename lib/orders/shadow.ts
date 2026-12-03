import type { DB } from "../db";
import {
  getOrderEngineConfig,
  orderPushLive,
  pushSince,
  readOrderEngineSince,
  readPushPeriods,
  type OrderEngineConfig,
} from "./config";
import type { GateVerdict } from "./gapStats";
import { ORDER_CLOSE_GRACE_SEC } from "./replay";
import { shouldNotifyAdd } from "./tiers";

// 合单引擎的影子期读数（拆单聚合 S10）。管理页「管线」的状态卡、「合单校准」里闸门 A 第 2 条、
// 健康页的抓取延迟都读这里。全是本地查询，零上游，只读不写。
//
// 通知覆盖率：按合单规则，每条跟进链的首条在根合单触发的那一轮发出，写到当时的累计；之后链上
// 每一轮新进来的成交累计一次，满足 shouldNotifyAdd 就再通知一次（第一次立刻发，之后两次至少隔
// followMinGapSec，被压住的那次在间隔到点或所在合单收单时补发）。通知写到的累计里，逐笔规则
// 认可过的那些成交（order_fills.anchored）就是读者被告知了的账本金额；分母是同期 alerts 大额行
// （含聪明钱）的金额。分子分母是同一批成交，所以覆盖率不会超过 100%；小单只影响通知的时机，
// 不进分子。全小单合单（全小单推送关着时不推）开头那张不算通知，链上第一次进来认可过的成交时
// 才算对读者开口。时间一律用引擎抓到成交的那一轮（order_fills.caught_at），和实时推送的节奏一样。
//
// 影子期从 config 的 order_engine_since 算起（引擎这一次连续开着的起点）；起点之前的成交和账本行
// 不进覆盖率。整天都在影子期里的 UTC 日才算「记全了」，今天不算。

/** 闸门 A 第 2 条要的整天数（和第 1、3 条一样是 7 天）。 */
export const SHADOW_GATE_DAYS = 7;
/** 闸门 A 第 2 条：影子期的通知覆盖率不低于这个数算过。 */
export const GATE_A_COVERAGE_MIN = 0.9;
/** 抓取延迟超过这么多秒就算慢：收单宽限是 15 秒，延迟常常超过它就该加大宽限。 */
export const LAG_WARN_SEC = ORDER_CLOSE_GRACE_SEC;

const DAY_SEC = 86_400;
const utcDay = (sec: number): string =>
  new Date(sec * 1000).toISOString().slice(0, 10);
const dayStart = (day: string): number =>
  Math.floor(Date.parse(`${day}T00:00:00Z`) / 1000);
const shiftDay = (day: string, days: number): string =>
  utcDay(dayStart(day) + days * DAY_SEC);
const ratio = (part: number, whole: number): number | null =>
  whole > 0 ? part / whole : null;

// ------------------------------------------------------------ 覆盖率重放

/** 链上的一笔成交（order_fills 的一行）。 */
export interface CoverageFill {
  key: string;
  orderId: number;
  /** 成交时间。 */
  ts: number;
  usd: number;
  anchored: boolean;
  /** 引擎抓到它的那一轮。 */
  caughtAt: number;
}

export interface CoverageChain {
  rootId: number;
  /** 根合单触发的那一轮（首条通知的时刻）。 */
  firedAt: number;
  /** 根合单触发时是全小单、而全小单推送关着：首条不推。 */
  held: boolean;
  trackingUntil: number;
  /** 链上各张合单的收单时刻；还开着的是 null。 */
  closedAt: ReadonlyMap<number, number | null>;
  fills: readonly CoverageFill[];
}

export interface CoverageRules {
  tiers: readonly number[];
  followMinGapSec: number;
}

interface Step {
  t: number;
  usd: number;
  anchored: boolean;
  /** 这一步所在合单的收单时刻；还开着是 Infinity。 */
  closeAt: number;
  keys: string[];
}

/**
 * 一条链按合单规则会发出的通知覆盖到了哪几笔成交（去重键）。nowSec 之后才到点的补发不算。
 */
export function coveredFillKeys(
  chain: CoverageChain,
  rules: CoverageRules,
  nowSec: number,
): Set<string> {
  const sorted = [...chain.fills].sort(
    (a, b) => a.caughtAt - b.caughtAt || a.ts - b.ts,
  );
  // 同一轮抓到的成交是一步。
  const steps: Step[] = [];
  for (const f of sorted) {
    const closeAt = chain.closedAt.get(f.orderId) ?? Infinity;
    const last = steps[steps.length - 1];
    if (last && last.t === f.caughtAt) {
      last.usd += f.usd;
      last.anchored ||= f.anchored;
      last.closeAt = closeAt;
      last.keys.push(f.key);
    } else {
      steps.push({
        t: f.caughtAt,
        usd: f.usd,
        anchored: f.anchored,
        closeAt,
        keys: [f.key],
      });
    }
  }

  const end = Math.min(nowSec, chain.trackingUntil);
  let announced = false;
  /** 最近一次通知覆盖到第几步（含）。 */
  let notified = -1;
  let known = 0;
  let cum = 0;
  let adds = 0;
  let lastNotify = 0;
  let due: number | null = null;
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i];
    if (!announced && !chain.held && s.t > chain.firedAt) {
      // 首条在触发那一轮发出，写到当时的累计（这一步之前的）。
      announced = true;
      notified = i - 1;
      known = cum;
      lastNotify = chain.firedAt;
    }
    if (announced && due != null && due < s.t) {
      // 被压住的那次到点补发，写的是这一步之前的累计；到点时链已经结束的不补。
      if (due <= end) {
        notified = i - 1;
        known = cum;
        lastNotify = due;
        adds++;
      }
      due = null;
    }
    cum += s.usd;
    if (!announced) {
      if (chain.held && s.anchored) {
        announced = true;
        notified = i;
        known = cum;
        lastNotify = s.t;
      }
      continue;
    }
    if (due != null) {
      // 刚好这一轮到点：先吃进这一步，再补发。
      if (due <= s.t) {
        notified = i;
        known = cum;
        lastNotify = s.t;
        adds++;
        due = null;
      }
      continue;
    }
    if (!shouldNotifyAdd(known, cum, rules.tiers)) continue;
    if (adds === 0 || s.t - lastNotify >= rules.followMinGapSec) {
      notified = i;
      known = cum;
      lastNotify = s.t;
      adds++;
    } else {
      due = Math.min(lastNotify + rules.followMinGapSec, s.closeAt);
    }
  }
  if (!announced && !chain.held && chain.firedAt <= nowSec) {
    announced = true;
    notified = steps.length - 1;
  }
  if (announced && due != null && due <= end) notified = steps.length - 1;

  const out = new Set<string>();
  for (let i = 0; i <= notified; i++) {
    for (const k of steps[i].keys) out.add(k);
  }
  return out;
}

// ------------------------------------------------------------ 读数

export interface LagReading {
  /** 几笔成交。 */
  n: number;
  /** 秒；没有成交是 null。 */
  p50: number | null;
  p90: number | null;
  max: number | null;
  /** 超过 warnSec 秒的笔数和占比。 */
  over: number;
  overShare: number | null;
  /** 多少秒算慢（LAG_WARN_SEC，收单宽限）。 */
  warnSec: number;
}

export interface ShadowDay {
  /** UTC 日。 */
  day: string;
  /** 整天都在影子期里（起点不晚于当天 0 点），今天不算。 */
  full: boolean;
  /** 这一天和影子期有交集（覆盖率只在这样的日子里有读数）。 */
  inPeriod: boolean;
  /** 这一天触发的合单（按触发的那一轮算）。 */
  orders: number;
  /** 其中新开的链（合单规则下的首条通知）。 */
  opens: number;
  /** 全小单合单（按现在的状态：后来并进过门槛成交的不算）。 */
  smallOnly: number;
  /** 影子期里这一天的 alerts 大额行（含聪明钱）：行数和金额。 */
  ledgerRows: number;
  ledgerUsd: number;
  /** 其中被通知写到了的金额。 */
  coveredUsd: number;
  /** 不在影子期里、或者账本为空是 null。 */
  coverage: number | null;
  /** 这一天的成交从发生到被引擎抓到的延迟。 */
  lag: LagReading;
}

export interface ShadowGate {
  /**
   * full：今天之前 7 个整天都在影子期里，读这 7 天；partial：还不满 7 天，读影子期里已有的
   * 那几天（含今天）；empty：引擎关着或者还没跑过。
   */
  window: "full" | "partial" | "empty";
  days: string[];
  /** 今天之前的 7 天里有几个整天在影子期里。 */
  fullDays: number;
  ledgerUsd: number;
  coveredUsd: number;
  coverage: number | null;
  verdict: GateVerdict;
}

export interface OrderEngineStatus {
  nowSec: number;
  config: OrderEngineConfig;
  /** 影子期起点；引擎关着、或者还没跑过是 null。 */
  since: number | null;
  /** 合单推送现在这一段是从什么时候开着的；推送没开着是 null。 */
  pushSince: number | null;
  /** orders 心跳最近一次；从没跑过是 null。 */
  lastBeat: number | null;
  live: {
    /** 还没收单的合单。 */
    openOrders: number;
    /** 还在跟进期里的链。 */
    activeChains: number;
  };
  /** 今天之前的 7 天加今天，早的在前。 */
  days: ShadowDay[];
  /** 近 24 小时的抓取延迟（按成交时间）。 */
  lag24h: LagReading;
  gate: ShadowGate;
  rules: {
    gateDays: number;
    coverageMin: number;
    lagWarnSec: number;
    followMinGapSec: number;
    smallOnlyPush: boolean;
  };
  declarations: string[];
}

/** 一组延迟（秒）的分位数，按最近秩取。 */
export function lagReading(lags: readonly number[]): LagReading {
  const v = lags.filter((x) => Number.isFinite(x)).map((x) => Math.max(0, x));
  if (v.length === 0) {
    return {
      n: 0,
      p50: null,
      p90: null,
      max: null,
      over: 0,
      overShare: null,
      warnSec: LAG_WARN_SEC,
    };
  }
  v.sort((a, b) => a - b);
  const at = (q: number) => v[Math.max(0, Math.ceil(q * v.length) - 1)];
  const over = v.filter((x) => x > LAG_WARN_SEC).length;
  return {
    n: v.length,
    p50: at(0.5),
    p90: at(0.9),
    max: v[v.length - 1],
    over,
    overShare: over / v.length,
    warnSec: LAG_WARN_SEC,
  };
}

/** 卡片底部的口径说明，事先定好，不按结果改。 */
export function shadowDeclarations(
  rules: OrderEngineStatus["rules"],
): string[] {
  const pct = (x: number) => `${Math.round(x * 100)}%`;
  return [
    "合单引擎在逐笔提醒旁边影子运行：照常归并、落库、产出事件，不发任何消息，逐笔提醒照旧。",
    "影子期从引擎这一次打开的时刻算起，在管理页关掉再打开就重新算；起点之前的成交和账本行不进覆盖率。整天都在影子期里的 UTC 日才算「整天」，今天不算。",
    `通知覆盖率：按合单规则，每条跟进链的首条在根合单触发的那一轮发出，之后链上的累计满足「加码」条件就再通知一次（第一次立刻发，之后两次至少隔 ${rules.followMinGapSec} 秒，被压住的在到点或收单时补发）。分子是这些通知写到的累计里、逐笔规则认可过的那些成交的金额，分母是同期 alerts 大额行（含聪明钱）的金额；分子分母是同一批成交，小单不进分子，所以不会超过 100%。`,
    rules.smallOnlyPush
      ? "全小单合单照常推送，开头那张算首条通知。"
      : "全小单推送关着：全小单合单开头那张不算通知，链上第一次进来逐笔规则认可过的成交时才算对读者开口。",
    `闸门 A 第 2 条：今天之前 ${rules.gateDays} 个整天都在影子期里，这 ${rules.gateDays} 天的通知覆盖率不低于 ${pct(rules.coverageMin)} 算过；不满 ${rules.gateDays} 天、或者账本为空，写「数据不足」。`,
    `抓取延迟：成交时间到引擎第一次抓到它的那一轮，按合单的成交明细算（没进合单的成交不在里面），超过 ${rules.lagWarnSec} 秒（收单宽限）的单列占比。引擎开始抓之前就发生的成交（启动时回看、重启后补回来的）不算：那时引擎没在跑，量到的是停机多久。`,
    "这些读数只在管理页，不进推送，不改任何已发布的数字。",
  ];
}

interface FillRow {
  key: string;
  orderId: number;
  rootId: number;
  ts: number;
  usd: number;
  anchored: number;
  /** 引擎开始抓之前发生的成交是 null（见 EngineFill.caughtAt）。 */
  caughtAt: number | null;
}

interface ChainInfoRow {
  rootId: number;
  trackingUntil: number;
  firedAt: number;
  smallOnly: number | null;
}

// 窗口里有成交的链：它们的全部成交都要读，重放才对得上（链可能从窗口之前开始）。
const CHAINS_IN = "SELECT DISTINCT root_id FROM order_fills WHERE ts >= ?";

/** 近 24 小时（按成交时间）合单成交的抓取延迟。健康页用。 */
export function readOrderLag(db: DB, nowSec: number): LagReading {
  const rows = db
    .prepare(
      "SELECT caught_at - ts AS lag FROM order_fills WHERE ts >= ? AND caught_at IS NOT NULL",
    )
    .all(nowSec - DAY_SEC) as { lag: number }[];
  return lagReading(rows.map((r) => r.lag));
}

/** 管理接口用：状态卡的全部读数。 */
export function loadOrderEngineStatus(
  db: DB,
  nowSec: number,
  config: OrderEngineConfig = getOrderEngineConfig(db),
): OrderEngineStatus {
  const today = utcDay(nowSec);
  const dayList: string[] = [];
  for (let i = SHADOW_GATE_DAYS; i >= 0; i--) dayList.push(shiftDay(today, -i));
  const from = dayStart(dayList[0]);
  const since = readOrderEngineSince(db);
  // 覆盖率只算影子期里的：起点之后、并且在读的这 8 天里。
  const periodFrom = since == null ? null : Math.max(from, since);

  const blank = (day: string): ShadowDay => {
    const start = dayStart(day);
    return {
      day,
      full: since != null && since <= start && day !== today,
      inPeriod: since != null && since < start + DAY_SEC,
      orders: 0,
      opens: 0,
      smallOnly: 0,
      ledgerRows: 0,
      ledgerUsd: 0,
      coveredUsd: 0,
      coverage: null,
      lag: lagReading([]),
    };
  };
  const byDay = new Map(dayList.map((d) => [d, blank(d)]));
  const dayOf = (sec: number) => byDay.get(utcDay(sec));

  for (const o of db
    .prepare(
      "SELECT fired_at AS firedAt, role, small_only AS smallOnly FROM orders WHERE fired_at >= ?",
    )
    .all(from) as { firedAt: number; role: string; smallOnly: number }[]) {
    const d = dayOf(o.firedAt);
    if (!d) continue;
    d.orders++;
    if (o.role === "root") d.opens++;
    if (o.smallOnly === 1) d.smallOnly++;
  }

  // 账本：alerts 大额行（含聪明钱）。created_at 就是成交时间；+a.type 让查询走时间索引。
  if (periodFrom != null) {
    for (const r of db
      .prepare(
        `SELECT a.created_at AS ts,
                CASE WHEN json_valid(a.payload)
                     THEN json_extract(a.payload, '$.size') * json_extract(a.payload, '$.price')
                END AS usd
           FROM alerts a
          WHERE a.created_at >= ? AND a.created_at <= ?
            AND +a.type IN ('large', 'smart')`,
      )
      .all(periodFrom, nowSec) as { ts: number; usd: number | null }[]) {
      const d = dayOf(r.ts);
      if (!d || typeof r.usd !== "number" || !Number.isFinite(r.usd)) continue;
      d.ledgerRows++;
      d.ledgerUsd += r.usd;
    }
  }

  const fills = db
    .prepare(
      `SELECT dedup_key AS key, order_id AS orderId, root_id AS rootId, ts, usd, anchored,
              caught_at AS caughtAt
         FROM order_fills WHERE root_id IN (${CHAINS_IN})`,
    )
    .all(from) as FillRow[];

  // 延迟按成交时间分到各天。
  const lagsByDay = new Map<string, number[]>();
  for (const f of fills) {
    if (f.ts < from || f.caughtAt == null) continue;
    const day = utcDay(f.ts);
    const list = lagsByDay.get(day) ?? [];
    list.push(f.caughtAt - f.ts);
    lagsByDay.set(day, list);
  }
  for (const [day, lags] of lagsByDay) {
    const d = byDay.get(day);
    if (d) d.lag = lagReading(lags);
  }

  if (periodFrom != null && fills.length > 0) {
    const chains = db
      .prepare(
        `SELECT c.root_id AS rootId, c.tracking_until AS trackingUntil, o.fired_at AS firedAt,
                CASE WHEN json_valid(e.payload) THEN json_extract(e.payload, '$.smallOnly') END
                  AS smallOnly
           FROM order_chains c
           JOIN orders o ON o.id = c.root_id
           LEFT JOIN order_events e ON e.root_id = c.root_id AND e.kind = 'open' AND e.seq = 0
          WHERE c.root_id IN (${CHAINS_IN})`,
      )
      .all(from) as ChainInfoRow[];
    const closedAt = new Map<number, number | null>();
    for (const o of db
      .prepare(
        `SELECT id, closed_at AS closedAt FROM orders WHERE root_id IN (${CHAINS_IN})`,
      )
      .all(from) as { id: number; closedAt: number | null }[]) {
      closedAt.set(o.id, o.closedAt);
    }
    const fillsByRoot = new Map<number, CoverageFill[]>();
    for (const f of fills) {
      const list = fillsByRoot.get(f.rootId) ?? [];
      list.push({
        key: f.key,
        orderId: f.orderId,
        ts: f.ts,
        usd: f.usd,
        anchored: f.anchored === 1,
        // 引擎开始抓之前发生的成交没有抓到的时刻：按成交时间算（早于引擎开始，也就早于它所在合单
        // 落库的那一轮，算进那一轮的通知）。
        caughtAt: f.caughtAt ?? f.ts,
      });
      fillsByRoot.set(f.rootId, list);
    }
    const rules: CoverageRules = {
      tiers: config.tiers,
      followMinGapSec: config.followMinGapSec,
    };
    for (const c of chains) {
      const chainFills = fillsByRoot.get(c.rootId) ?? [];
      const covered = coveredFillKeys(
        {
          rootId: c.rootId,
          firedAt: c.firedAt,
          held: c.smallOnly === 1 && !config.smallOnlyPush,
          trackingUntil: c.trackingUntil,
          closedAt,
          fills: chainFills,
        },
        rules,
        nowSec,
      );
      for (const f of chainFills) {
        if (!f.anchored || f.ts < periodFrom || !covered.has(f.key)) continue;
        const d = dayOf(f.ts);
        if (d) d.coveredUsd += f.usd;
      }
    }
  }

  const days = dayList.map((day) => byDay.get(day)!);
  for (const d of days) {
    d.coverage = d.inPeriod ? ratio(d.coveredUsd, d.ledgerUsd) : null;
  }

  // 闸门 A 第 2 条。
  const prior = days.slice(0, SHADOW_GATE_DAYS);
  const fullDays = prior.filter((d) => d.full).length;
  const window: ShadowGate["window"] =
    since == null
      ? "empty"
      : fullDays === SHADOW_GATE_DAYS
        ? "full"
        : "partial";
  const gateDays =
    window === "full"
      ? prior
      : window === "partial"
        ? days.filter((d) => d.inPeriod)
        : [];
  const ledgerUsd = gateDays.reduce((s, d) => s + d.ledgerUsd, 0);
  const coveredUsd = gateDays.reduce((s, d) => s + d.coveredUsd, 0);
  const coverage = window === "empty" ? null : ratio(coveredUsd, ledgerUsd);
  const verdict: GateVerdict =
    window !== "full" || coverage == null
      ? "insufficient"
      : coverage >= GATE_A_COVERAGE_MIN
        ? "pass"
        : "fail";

  const count = (sql: string, ...args: unknown[]) =>
    (db.prepare(sql).get(...args) as { n: number }).n;
  const beat = db
    .prepare("SELECT last_ts FROM heartbeats WHERE loop = 'orders'")
    .get() as { last_ts: number } | undefined;
  const lag24h = readOrderLag(db, nowSec);
  const rules: OrderEngineStatus["rules"] = {
    gateDays: SHADOW_GATE_DAYS,
    coverageMin: GATE_A_COVERAGE_MIN,
    lagWarnSec: LAG_WARN_SEC,
    followMinGapSec: config.followMinGapSec,
    smallOnlyPush: config.smallOnlyPush,
  };
  return {
    nowSec,
    config,
    since,
    pushSince: orderPushLive(config) ? pushSince(readPushPeriods(db)) : null,
    lastBeat: beat?.last_ts ?? null,
    live: {
      openOrders: count(
        "SELECT COUNT(*) AS n FROM orders WHERE state = 'open'",
      ),
      activeChains: count(
        "SELECT COUNT(*) AS n FROM order_chains WHERE ended_reason IS NULL AND tracking_until > ?",
        nowSec,
      ),
    },
    days,
    lag24h,
    gate: {
      window,
      days: gateDays.map((d) => d.day),
      fullDays,
      ledgerUsd,
      coveredUsd,
      coverage,
      verdict,
    },
    rules,
    declarations: shadowDeclarations(rules),
  };
}

/** 「合单校准」里闸门 A 第 2 条的读数。 */
export function loadShadowGate(db: DB, nowSec: number): ShadowGate {
  return loadOrderEngineStatus(db, nowSec).gate;
}

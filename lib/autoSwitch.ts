import { ABILITY_RULES, getAbilityLive, setAbilityLive } from "./abilityList";
import { setStrategyPush } from "./adminOverview";
import {
  AUTO_RULES,
  AUTO_SWITCH_IDS,
  autoModeOf,
  cooldownLeft,
  isOnWord,
  readyStreak,
  type AutoModeSetting,
  type AutoSwitchId,
  type AutoSwitchStatus,
} from "./autoSwitchRules";
import type { DB } from "./db";
import {
  GATES,
  readGateDaily,
  readGateHistory,
  segmentStrategy,
  type GateRow,
} from "./gateDaily";
import { evaluateHealth } from "./health";
import { getEngineStart, getHeartbeats } from "./heartbeat";
import {
  getLadderAlerts,
  LADDER_ALERT_KIND,
  readLadderAlertStatus,
  setLadderAlerts,
} from "./ladderAlerts";
import {
  EXIT_STEP_SEC,
  getMyPositionExit,
  POSITION_EXIT_KIND,
  readPositionExitStatus,
  setMyPositionExit,
} from "./myPositions";
import {
  getNewMarketAlerts,
  NEW_MARKET_ALERT_KIND,
  readNewMarketAlertStatus,
  setNewMarketAlerts,
} from "./newMarketAlerts";
import {
  getOrderEngineConfig,
  orderPushLive,
  setOrderEngineConfig,
  type OrderEngineConfig,
} from "./orders/config";
import { P2_MAX_RATE, P2_MIN_SAMPLES } from "./perps/falseCheck";
import {
  FUNDING_STEP_SEC,
  getPerpsFundingAlerts,
  PERPS_FUNDING_KIND,
  readPerpsFundingStatus,
  setPerpsFundingAlerts,
} from "./perps/funding";
import {
  getPerpsLiqAlerts,
  readLiqRun,
  setPerpsLiqAlerts,
} from "./perps/liqAlerts";
import {
  getPerpsWhaleAlerts,
  readPerpsWhaleStatus,
  setPerpsWhaleAlerts,
} from "./perps/whaleAlerts";
import { AUTO_ACTOR, readLastChanges, type SwitchChange } from "./switchLog";
import { resolveTargets } from "./tgTargets";

// 开关自己开、自己关（R10，2026-12-24）。规矩在 lib/autoSwitchRules.ts，这里读库、翻开关、写消息。
//
// 引擎的提醒循环每 5 分钟调一次 maybeAutoSwitch：
// 1. 开着的开关看有没有异常。实时的一类（循环停了、发不出去、一个人一天收几百条）每次都看；跟着每日读数走
//    的一类（覆盖率掉下去、新名单更差）要连着两天都不对才算。自动开的关回去，手动开的只提醒，一天一次。
// 2. 没有异常、今天还没开过，就按顺序挑一个打开：归自动管、连续 3 天达标、不在冷却期、它自己的前提也满足。
//    引擎有循环停着、刚重启不到 1 小时、没有收运维消息的目标时都不开。
//
// 消息先和翻动写进同一个事务，再发；发不出去的留着下次补，不会翻了却没说。

/** 运营者的设置：整体暂停、每个开关归不归自动管。 */
export const AUTO_SWITCH_KEY = "auto_switch";
/** 引擎自己的记录：上次看的时刻、哪天开过、异常从什么时候起、没发出去的消息。 */
export const AUTO_SWITCH_RUN_KEY = "auto_switch_run";

const DAY = 86_400;
const OUTBOX_MAX = 20;
const utcDay = (sec: number): string =>
  new Date(sec * 1000).toISOString().slice(0, 10);

interface Settings {
  paused: boolean;
  modes: Record<string, AutoModeSetting>;
}

interface RunState {
  at: number;
  openedDay: string | null;
  /** 有宽限的异常第一次看到的时刻。 */
  faults: Record<string, number>;
  /** 手动开着的开关出异常，哪天提醒过。 */
  warned: Record<string, string>;
  outbox: string[];
}

function readJson<T extends object>(db: DB, key: string, empty: T): T {
  const row = db.prepare("SELECT value FROM config WHERE key = ?").get(key) as
    { value: string | null } | undefined;
  try {
    const v = JSON.parse(row?.value ?? "null");
    return v && typeof v === "object" ? { ...empty, ...v } : empty;
  } catch {
    return empty;
  }
}

function writeJson(db: DB, key: string, value: object): void {
  db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run(
    key,
    JSON.stringify(value),
  );
}

const readSettings = (db: DB): Settings =>
  readJson(db, AUTO_SWITCH_KEY, { paused: false, modes: {} });
const readRun = (db: DB): RunState =>
  readJson(db, AUTO_SWITCH_RUN_KEY, {
    at: 0,
    openedDay: null,
    faults: {},
    warned: {},
    outbox: [],
  });

/** 整体暂停或恢复：暂停时既不开也不关。 */
export function setAutoSwitchPaused(db: DB, paused: boolean): void {
  writeJson(db, AUTO_SWITCH_KEY, { ...readSettings(db), paused });
}

/** 一个开关归不归自动管。交回自动时，之前的手动关闭不再算数。 */
export function setAutoSwitchMode(
  db: DB,
  id: AutoSwitchId,
  mode: "auto" | "manual",
  nowSec: number = Math.floor(Date.now() / 1000),
): void {
  const s = readSettings(db);
  writeJson(db, AUTO_SWITCH_KEY, {
    ...s,
    modes: { ...s.modes, [id]: { mode, at: nowSec } },
  });
}

// ---------------------------------------------------------------------------
// 每个开关：怎么翻、打开前多看什么、什么算异常

interface Fault {
  text: string;
  /** 要连续看到这么久才动手；0 是马上。 */
  graceSec: number;
}

interface AutoSpec {
  isOn(db: DB): boolean;
  set(db: DB, on: boolean, nowSec: number): void;
  /** 达标以外的前提：还不能开就说为什么。 */
  hold?(db: DB, nowSec: number, row: GateRow): string | null;
  /** 实时异常。 */
  fault?(db: DB, nowSec: number): Fault | null;
  /** 每日读数里的异常；连着两天都有才算。 */
  dailyFault?(row: GateRow): string | null;
  /** 关回去以后会怎样，写进消息。 */
  after: string;
}

const minutes = (sec: number): number => Math.max(1, Math.round(sec / 60));
const num = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;
const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" ? (v as Record<string, unknown>) : {};

/** 合单引擎配置里的一项。 */
const orderSwitch = (
  isOn: (c: OrderEngineConfig) => boolean,
  patch: (on: boolean) => Partial<OrderEngineConfig>,
): Pick<AutoSpec, "isOn" | "set"> => ({
  isOn: (db) => isOn(getOrderEngineConfig(db)),
  set: (db, on, nowSec) => {
    setOrderEngineConfig(
      db,
      { ...getOrderEngineConfig(db), ...patch(on) },
      nowSec,
      AUTO_ACTOR,
    );
  },
});

/** 一个人近 24 小时收到同一种提醒最多几条。 */
function floodOf(db: DB, kind: string, nowSec: number): Fault | null {
  const r = db
    .prepare(
      `SELECT MAX(n) AS n FROM (SELECT COUNT(*) AS n FROM user_notifications
         WHERE kind = ? AND emitted_at >= ? GROUP BY owner_user_id)`,
    )
    .get(kind, nowSec - DAY) as { n: number | null };
  return (r.n ?? 0) > AUTO_RULES.floodPerUser
    ? {
        text: `有人一天收到 ${r.n} 条，超过 ${AUTO_RULES.floodPerUser} 条`,
        graceSec: 0,
      }
    : null;
}

/** 按自己的节拍跑的提醒：没跑过、三轮没跑成都不行。开着和关着时循环都会记下跑过。 */
function loopStopped(
  lastAt: number | null | undefined,
  stepSec: number,
  nowSec: number,
): string | null {
  if (lastAt == null) return "这条提醒的循环还没跑过";
  const age = nowSec - lastAt;
  return age > 3 * stepSec + 600
    ? `这条提醒的循环 ${minutes(age)} 分钟没跑成`
    : null;
}

const personal = (p: {
  isOn(db: DB): boolean;
  set(db: DB, on: boolean, nowSec: number): void;
  lastAt(db: DB, nowSec: number): number | null | undefined;
  stepSec: number;
  /**
   * 数一个人一天收几条的提醒种类。永续大户和爆仓不数：门槛是用户自己设的，一个人设得很低就会很多条，不能
   * 因此替所有人关掉；那两种一轮最多几条写在代码里。
   */
  floodKind?: string;
  hold?: AutoSpec["hold"];
  fault?: AutoSpec["fault"];
  dailyFault?: AutoSpec["dailyFault"];
}): AutoSpec => ({
  isOn: p.isOn,
  set: p.set,
  hold: (db, nowSec, row) =>
    loopStopped(p.lastAt(db, nowSec), p.stepSec, nowSec) ??
    p.hold?.(db, nowSec, row) ??
    null,
  fault: (db, nowSec) => {
    const stopped = loopStopped(p.lastAt(db, nowSec), p.stepSec, nowSec);
    if (stopped) return { text: stopped, graceSec: 0 };
    return (
      (p.floodKind ? floodOf(db, p.floodKind, nowSec) : null) ??
      p.fault?.(db, nowSec) ??
      null
    );
  },
  dailyFault: p.dailyFault,
  after: "已经设好的规则都留着，重新打开就接着用。",
});

const ORDER_FAIL = {
  windowSec: 3_600,
  min: 10,
  share: 0.3,
  maxPerHour: 120,
  beatSec: 600,
} as const;

function orderPushFault(db: DB, nowSec: number): Fault | null {
  const beat = getHeartbeats(db).find((b) => b.loop === "orders");
  if (!beat || nowSec - beat.lastTs > ORDER_FAIL.beatSec) {
    return {
      text: beat
        ? `合单引擎 ${minutes(nowSec - beat.lastTs)} 分钟没跑成`
        : "合单引擎没有心跳",
      graceSec: 0,
    };
  }
  const from = nowSec - ORDER_FAIL.windowSec;
  const rows = db
    .prepare(
      `SELECT push_state AS state, COUNT(*) AS n FROM order_events
        WHERE mode = 'live' AND created_at >= ? AND kind IN ('open', 'flip', 'add', 'exit')
        GROUP BY push_state`,
    )
    .all(from) as { state: string; n: number }[];
  const of = (s: string) => rows.find((r) => r.state === s)?.n ?? 0;
  const sent = of("sent");
  const failed = of("failed");
  if (sent > ORDER_FAIL.maxPerHour) {
    return {
      text: `近 1 小时发了 ${sent} 条，超过 ${ORDER_FAIL.maxPerHour} 条`,
      graceSec: 0,
    };
  }
  const total = sent + failed;
  if (total < ORDER_FAIL.min || failed / total < ORDER_FAIL.share) return null;
  // Telegram 整个不通时关掉合单推送也没用，逐笔的一样发不出去：近 1 小时至少有一个收大单的目标发成过，才算
  // 合单推送自己的问题。
  const reachable = resolveTargets(db)
    .filter((t) => t.kinds.large)
    .some((t) => {
      const r = db
        .prepare("SELECT last_ok_at AS at FROM tg_targets WHERE id = ?")
        .get(t.id) as { at: number | null } | undefined;
      return (r?.at ?? 0) >= from;
    });
  return reachable
    ? {
        text: `近 1 小时 ${total} 条里有 ${failed} 条没发出去`,
        graceSec: 900,
      }
    : null;
}

export const AUTO_SPECS: Readonly<Record<AutoSwitchId, AutoSpec>> = {
  order_push: {
    ...orderSwitch(orderPushLive, (on) => ({ push: on ? "on" : "off" })),
    hold: (db, _now, row) => {
      const cfg = getOrderEngineConfig(db);
      if (!cfg.enabled) return "合单引擎关着";
      const gap = num(obj(row.reading.c1).gapSec);
      return gap != null && gap > cfg.gapSec
        ? `读数说间隔要取 ${gap} 秒，现在配的是 ${cfg.gapSec} 秒，先改间隔`
        : null;
    },
    fault: orderPushFault,
    dailyFault: (row) => {
      const c2 = obj(row.reading.c2);
      const c = num(c2.coverage);
      return c2.verdict === "fail" && c != null
        ? `通知覆盖率掉到 ${(c * 100).toFixed(1)}%`
        : null;
    },
    after: "大单推送马上回到一笔一条，不会漏。",
  },
  small_only_push: {
    ...orderSwitch(
      (c) => c.smallOnlyPush,
      (on) => ({ smallOnlyPush: on }),
    ),
    hold: (db) =>
      orderPushLive(getOrderEngineConfig(db)) ? null : "等合单推送先开",
    dailyFault: (row) => {
      const c3 = obj(row.reading.c3);
      const r = num(c3.ratio);
      return c3.verdict === "fail" && r != null
        ? `全小单占比涨到 ${(r * 100).toFixed(1)}%`
        : null;
    },
    after: "全是小单拼成的合单不再推，照样记录。",
  },
  event_merge: {
    ...orderSwitch(
      (c) => c.eventMerge,
      (on) => ({ eventMerge: on }),
    ),
    hold: (db) =>
      orderPushLive(getOrderEngineConfig(db)) ? null : "等合单推送先开",
    after: "同一事件的几条合单分开发。",
  },
  build_accum: {
    ...orderSwitch(
      (c) => c.buildAccum,
      (on) => ({ buildAccum: on }),
    ),
    hold: (db) => (getOrderEngineConfig(db).enabled ? null : "合单引擎关着"),
    dailyFault: (row) =>
      row.reading.verdict === "beyond" && (num(row.reading.excess) ?? 0) < 0
        ? "拆单累计变成反向超额"
        : null,
    after: "跨天慢慢建的仓不再按拆单累计推。",
  },
  ability_list_live: {
    isOn: getAbilityLive,
    set: (db, on) => setAbilityLive(db, on, AUTO_ACTOR),
    hold: (db) => {
      const { n } = db
        .prepare("SELECT COUNT(*) AS n FROM ability_wallets WHERE listed = 1")
        .get() as { n: number };
      return n < ABILITY_RULES.liveMinWallets
        ? `名单上只有 ${n} 个钱包，至少要 ${ABILITY_RULES.liveMinWallets} 个`
        : null;
    },
    dailyFault: (row) => {
      const hi = num(row.reading.hi);
      return hi != null && hi < 0 ? "新名单比现在的池子差" : null;
    },
    after: "「聪明钱」提醒回到按盈亏选的池子。",
  },
  segment_push: {
    isOn: (db) => segmentStrategy(db)?.push ?? false,
    set: (db, on, nowSec) => {
      const st = segmentStrategy(db);
      if (st) setStrategyPush(db, st.id, on, nowSec, AUTO_ACTOR);
    },
    // 没有优势时由策略退役（lib/strategyRetire.ts）撤下，和别的档一样。
    after: "这一档只在后台继续记。",
  },
  my_position_exit: personal({
    isOn: getMyPositionExit,
    set: (db, on) => setMyPositionExit(db, on, AUTO_ACTOR),
    lastAt: (db, now) => readPositionExitStatus(db, now).lastRun?.at,
    stepSec: EXIT_STEP_SEC,
    floodKind: POSITION_EXIT_KIND,
    fault: (db, now) => {
      const r = readPositionExitStatus(db, now).lastRun;
      return r && r.wallets >= 10 && r.failed / r.wallets >= 0.5
        ? {
            text: `上一轮 ${r.wallets} 个钱包有 ${r.failed} 个没读到`,
            graceSec: 2 * EXIT_STEP_SEC,
          }
        : null;
    },
  }),
  new_market_alerts: personal({
    isOn: getNewMarketAlerts,
    set: (db, on) => setNewMarketAlerts(db, on, AUTO_ACTOR),
    lastAt: (db, now) => readNewMarketAlertStatus(db, now).lastRun?.at,
    stepSec: 300,
    floodKind: NEW_MARKET_ALERT_KIND,
  }),
  ladder_alerts: personal({
    isOn: getLadderAlerts,
    set: (db, on) => setLadderAlerts(db, on, AUTO_ACTOR),
    lastAt: (db, now) => readLadderAlertStatus(db, now).lastRun?.at,
    stepSec: 600,
    floodKind: LADDER_ALERT_KIND,
  }),
  perps_funding_alerts: personal({
    isOn: getPerpsFundingAlerts,
    set: (db, on) => setPerpsFundingAlerts(db, on, AUTO_ACTOR),
    lastAt: (db, now) => readPerpsFundingStatus(db, now).lastRun?.at,
    stepSec: FUNDING_STEP_SEC,
    floodKind: PERPS_FUNDING_KIND,
  }),
  perps_whale_alerts: personal({
    isOn: getPerpsWhaleAlerts,
    set: (db, on, now) => setPerpsWhaleAlerts(db, on, now, AUTO_ACTOR),
    lastAt: (db, now) => readPerpsWhaleStatus(db, now).lastRun?.at,
    stepSec: 300,
    dailyFault: (row) => {
      const n = num(row.reading.samples) ?? 0;
      const rate = num(row.reading.rate);
      return n >= P2_MIN_SAMPLES && rate != null && rate >= P2_MAX_RATE
        ? `误报率涨到 ${(rate * 100).toFixed(1)}%`
        : null;
    },
  }),
  perps_liq_alerts: personal({
    isOn: getPerpsLiqAlerts,
    set: (db, on, now) => setPerpsLiqAlerts(db, on, now, AUTO_ACTOR),
    lastAt: (db) => readLiqRun(db)?.at,
    stepSec: 600,
    hold: (_db, _now, row) => {
      const n = num(row.reading.alerts) ?? 0;
      if (n === 0) return "按现在的门槛近 7 天一条都不会发，看不出合不合适";
      return n > AUTO_RULES.liqAlertsPer7d
        ? `按现在的门槛近 7 天会发 ${n} 条，太多`
        : null;
    },
    dailyFault: (row) => {
      const n = num(row.reading.alerts) ?? 0;
      return n > AUTO_RULES.liqAlertsPer7d
        ? `按现在的门槛近 7 天会发 ${n} 条，超过 ${AUTO_RULES.liqAlertsPer7d} 条`
        : null;
    },
  }),
};

/** 这个开关在 switch_log 里的编号；「分段优选」记在策略自己的编号下。 */
export function switchLogKey(db: DB, id: string): string {
  if (id !== "segment_push") return id;
  const st = segmentStrategy(db);
  return st ? `strategy_push:${st.id}` : id;
}

/** 每个开关最近一次改动，按开关总表的编号取。 */
export function readBoardChanges(db: DB): Record<string, SwitchChange> {
  const all = readLastChanges(db);
  const seg = all[switchLogKey(db, "segment_push")];
  return seg ? { ...all, segment_push: seg } : all;
}

// ---------------------------------------------------------------------------
// 消息

const esc = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const specOf = (id: string) => GATES.find((g) => g.id === id);
const BOARD = "管理页「阈值重推 → 开关总表」";

export function renderOpened(id: AutoSwitchId, row: GateRow): string {
  const g = specOf(id);
  return [
    `🔓 <b>自动打开</b>：${esc(g?.label ?? id)}`,
    `打开后：${esc(g?.changes ?? "")}`,
    `依据：连续 ${AUTO_RULES.streakDays} 天达标，${esc(row.text)}`,
    `出现异常会自动关回去。不想要的话去${BOARD}点「只手动」，再关掉它。`,
  ].join("\n");
}

export function renderClosed(id: AutoSwitchId, why: string): string {
  return [
    `🔒 <b>自动关回</b>：${esc(specOf(id)?.label ?? id)}`,
    `原因：${esc(why)}`,
    esc(AUTO_SPECS[id].after),
    `${AUTO_RULES.cooldownDays} 天内不会再自动打开。`,
  ].join("\n");
}

export function renderWarned(id: AutoSwitchId, why: string): string {
  const g = specOf(id);
  return [
    `⚠️ <b>${esc(g?.label ?? id)}</b> 有异常：${esc(why)}`,
    `这个开关是你手动开的，所以没有替你关。要关去管理页「${esc(g?.where.label ?? "")}」。`,
  ].join("\n");
}

// ---------------------------------------------------------------------------
// 每 5 分钟一次

export interface AutoSwitchResult {
  opened: AutoSwitchId | null;
  closed: { id: AutoSwitchId; why: string }[];
  warned: { id: AutoSwitchId; why: string }[];
}

/** 能不能开新的：引擎稳了、有人收得到消息。能是 null，不能就说为什么。 */
function siteHold(db: DB, nowSec: number, outlet: boolean): string | null {
  if (!outlet) return "没有收运维消息的 Telegram 目标，开了没人知道，所以不开";
  const started = getEngineStart(db);
  if (started == null || nowSec - started < AUTO_RULES.minUpSec)
    return "引擎刚启动，跑满 1 小时再说";
  return evaluateHealth(getHeartbeats(db), nowSec, started).ok
    ? null
    : "引擎有循环停着，先不开新的";
}

export const hasOpsOutlet = (db: DB): boolean =>
  resolveTargets(db).some((t) => t.kinds.ops);

/** 算一遍、翻开关、把消息放进待发；不发消息。 */
export function runAutoSwitch(
  db: DB,
  nowSec: number,
  outlet: boolean = hasOpsOutlet(db),
): AutoSwitchResult {
  const out: AutoSwitchResult = { opened: null, closed: [], warned: [] };
  const settings = readSettings(db);
  const run = readRun(db);
  run.at = nowSec;
  const today = utcDay(nowSec);
  const started = getEngineStart(db);
  const settled = started != null && nowSec - started >= AUTO_RULES.minUpSec;
  if (settings.paused || !settled) {
    writeJson(db, AUTO_SWITCH_RUN_KEY, run);
    return out;
  }
  const rowsOf = (day: string) =>
    new Map((readGateDaily(db, day)?.rows ?? []).map((r) => [r.id, r]));
  const now = rowsOf(today);
  const yesterday = rowsOf(utcDay(nowSec - DAY));
  const last = readBoardChanges(db);
  const push = (msg: string) => {
    run.outbox = [...run.outbox, msg].slice(-OUTBOX_MAX);
  };
  const flip = (id: AutoSwitchId, on: boolean, msg: string) => {
    const before = run.outbox;
    try {
      db.transaction(() => {
        AUTO_SPECS[id].set(db, on, nowSec);
        push(msg);
        writeJson(db, AUTO_SWITCH_RUN_KEY, run);
      })();
    } catch (e) {
      // 没翻成就没有这条消息。
      run.outbox = before;
      throw e;
    }
  };

  for (const id of AUTO_SWITCH_IDS) {
    const spec = AUTO_SPECS[id];
    try {
      if (!spec.isOn(db)) {
        delete run.faults[id];
        continue;
      }
      const a = now.get(id);
      const b = yesterday.get(id);
      const daily =
        a && b && spec.dailyFault?.(a) && spec.dailyFault(b)
          ? { text: `${spec.dailyFault(a)}，连着两天`, graceSec: 0 }
          : null;
      const f = daily ?? spec.fault?.(db, nowSec) ?? null;
      if (!f) {
        delete run.faults[id];
        continue;
      }
      const since = (run.faults[id] ??= nowSec);
      if (nowSec - since < f.graceSec) continue;
      const change = last[id];
      const mine =
        change?.actor === AUTO_ACTOR &&
        isOnWord(change.to) &&
        settings.modes[id]?.mode !== "manual";
      if (mine) {
        delete run.faults[id];
        flip(id, false, renderClosed(id, f.text));
        out.closed.push({ id, why: f.text });
      } else if (run.warned[id] !== today) {
        run.warned[id] = today;
        push(renderWarned(id, f.text));
        out.warned.push({ id, why: f.text });
      }
    } catch (e) {
      console.error(`[auto-switch] ${id} fault check failed`, e);
    }
  }

  // 刚关掉过一个的这一轮不开新的。
  if (
    out.closed.length === 0 &&
    run.openedDay !== today &&
    now.size > 0 &&
    siteHold(db, nowSec, outlet) == null
  ) {
    const history = readGateHistory(db, AUTO_RULES.streakDays);
    for (const id of AUTO_SWITCH_IDS) {
      const spec = AUTO_SPECS[id];
      const row = now.get(id);
      try {
        if (
          !row ||
          spec.isOn(db) ||
          autoModeOf(settings.modes[id], last[id]) !== "auto" ||
          cooldownLeft(last[id], nowSec) > 0 ||
          readyStreak(history, id, today) < AUTO_RULES.streakDays ||
          spec.hold?.(db, nowSec, row) != null
        )
          continue;
        flip(id, true, renderOpened(id, row));
        run.openedDay = today;
        out.opened = id;
        break;
      } catch (e) {
        console.error(`[auto-switch] ${id} open failed`, e);
      }
    }
  }
  writeJson(db, AUTO_SWITCH_RUN_KEY, run);
  return out;
}

/** 引擎每轮调用：5 分钟看一次；待发的消息逐条发，发不出去的留到下次。 */
export async function maybeAutoSwitch(
  db: DB,
  send: ((html: string) => Promise<void>) | undefined,
  nowSec: number = Math.floor(Date.now() / 1000),
): Promise<AutoSwitchResult | null> {
  if (nowSec - readRun(db).at < AUTO_RULES.checkEverySec) return null;
  const r = runAutoSwitch(db, nowSec);
  if (send) {
    for (;;) {
      const msg = readRun(db).outbox[0];
      if (msg === undefined) break;
      await send(msg);
      const run = readRun(db);
      if (run.outbox[0] === msg) run.outbox.shift();
      writeJson(db, AUTO_SWITCH_RUN_KEY, run);
    }
  }
  return r;
}

/** 管理页「开关总表」：每个归自动管的开关下一步会怎样。 */
export function readAutoSwitchStatus(
  db: DB,
  nowSec: number = Math.floor(Date.now() / 1000),
): AutoSwitchStatus {
  const settings = readSettings(db);
  const outlet = hasOpsOutlet(db);
  const last = readBoardChanges(db);
  const stored = readGateDaily(db);
  const history = readGateHistory(db, AUTO_RULES.streakDays);
  const site = siteHold(db, nowSec, outlet);
  return {
    paused: settings.paused,
    outlet,
    rows: AUTO_SWITCH_IDS.map((id) => {
      const spec = AUTO_SPECS[id];
      const on = spec.isOn(db);
      const mode = autoModeOf(settings.modes[id], last[id]);
      const byAuto = on && last[id]?.actor === AUTO_ACTOR && mode !== "manual";
      const note = (): string => {
        if (settings.paused) return "自动已暂停";
        if (on) return byAuto ? "异常会自动关" : "手动开的，异常只提醒";
        if (mode === "manual") return "不会自动开";
        if (mode === "held") return "你手动关过，不再自动开";
        const cool = cooldownLeft(last[id], nowSec);
        if (cool > 0) return `自动关过，${cool} 天后再看`;
        const row = stored?.rows.find((r) => r.id === id);
        const n = stored ? readyStreak(history, id, stored.day) : 0;
        if (!row || n < AUTO_RULES.streakDays)
          return `达标 ${n}/${AUTO_RULES.streakDays} 天`;
        return (
          spec.hold?.(db, nowSec, row) ??
          site ??
          "达标了，排队等开（一天开一个）"
        );
      };
      return { id, on, mode, byAuto, note: note() };
    }),
  };
}

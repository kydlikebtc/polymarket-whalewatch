import type { DB } from "../db";
import { logSwitch, onOff } from "../switchLog";
import { DEFAULT_TIERS_USD } from "./tiers";

// 合单引擎的配置（拆单聚合 S10）。存在 config 表的 order_engine 键里，改动记进 config_history，
// 管理页可改，引擎每轮热读、下一轮生效。缺字段、坏 JSON、越界的值一律按默认值读，引擎不会
// 因为这一行坏了而停。
//
// 引擎用到 enabled、push、gapSec、maxSpanSec、floorUsd、trackHours、tiers 和 smallOnlyPush；状态卡的
// 通知覆盖率按 tiers、followMinGapSec、smallOnlyPush 重放；合单推送（S11）用 editMinGapSec，它的
// 现价段（S13）用 quoteAfterSec 和 staleRetention；点名补读（S15）看 rereadOnFire。
//
// 存下的是整份配置，存的那一刻没改的项也按当时的默认值写了进去。rereadOnFire 的默认值在 PR 上的
// 探针确认以后改成了开，P13 之前存下的一行带着当时的默认值（关），不能把它钉在旧的默认值上：只有
// 管理接口明确设过（rereadSet 是 true）才按存下的值读，否则按代码里的默认值。

export const ORDER_ENGINE_KEY = "order_engine";

/**
 * 引擎这一次连续开着是从什么时候起的（unix 秒，存在 config 里）。影子期的读数（通知覆盖率、
 * 闸门 A 第 2 条）只算这之后的成交。引擎启动时没有才写；管理页关掉引擎时删掉，再打开时写成
 * 打开的那一刻，影子期重新算。
 */
export const ORDER_ENGINE_SINCE_KEY = "order_engine_since";

/**
 * 合单推送开着的时段（unix 秒），存在 config 里：[[打开的时刻, 关上的时刻或 null], ...]。「开着」
 * 指引擎开着并且 push 是 on（orderPushLive）。配置存下的那一刻写（setOrderEngineConfig），状态卡的
 * pushSince 读它。只留最近 8 天内还相关的时段。
 */
export const ORDER_PUSH_PERIODS_KEY = "order_push_periods";

/**
 * 合单推送开着的那些轮里，逐笔规则记下的提醒行（alerts.id）的范围，存在 config 里：[[起, 止或
 * null], ...]，起含止不含，止是 null 表示还开着。逐笔规则每轮开跑之前按这一轮推不推送记一下
 * （markPushAlertIds）。Discord 按它分：落在范围里的大额和聪明钱行，Telegram 那一轮没有逐笔推，
 * Discord 也不出逐笔事件，改出合单事件。按「那一轮推没推」分，不按成交时刻分：成交流晚 3 到 9 秒
 * （停机后的回补更久），开关翻动那几秒的成交按成交时刻分，会在 Discord 上丢一条或者发两次。
 */
export const ORDER_PUSH_ALERT_IDS_KEY = "order_push_alert_ids";

/** 合单规则的版本号：规则的含义变了就加一，写进每张合单。 */
export const ORDER_RULE_VERSION = 1;

export interface OrderEngineConfig {
  /** 引擎跑不跑。关掉后抓取下限回到原样，引擎不读不写。 */
  enabled: boolean;
  /**
   * 合单推送开关；off 是影子运行。只能通过配置接口翻动（管理页还没有按钮）。开着时逐笔规则只入库
   * 不推送，Telegram 改由合单推送发；引擎关着时这个值不起作用。
   */
  push: "off" | "on";
  /** 相邻两笔最多相差多少秒还算同一张。 */
  gapSec: number;
  /** 一张合单从首笔起最长多少秒。 */
  maxSpanSec: number;
  /** 抓取下限（美元）：引擎开着时，抓取取现有下限和它里面较小的一个。 */
  floorUsd: number;
  /** 「加码」的档位（美元），从小到大。 */
  tiers: number[];
  /** 跟进链从首次通知起跟多久（小时）。 */
  trackHours: number;
  followMinGapSec: number;
  editMinGapSec: number;
  /**
   * 全小单推送（S17）：没有一笔单独过门槛、合计过门槛的合单推不推。关着时它们照常落库，正式模式下
   * 首发压着（push_state 是 held），链上进来锚点成交时才开口；开着时按普通合单推，标题行用 🧩。
   * 默认关，等闸门 A 第 3 条过了再开；管理页的按钮翻动前二次确认。
   */
  smallOnlyPush: boolean;
  /**
   * 同事件合并（S30，P28）：同一钱包几秒内在同一事件的相邻盘口买入，合单推送合成一条（./eventMerge.ts）。
   * 只管 Telegram 的合单推送；默认关，管理页的按钮翻动前二次确认。关着时推送逐字节不变。
   */
  eventMerge: boolean;
  /**
   * 主口径（闸门 B 之后）：已发布的战绩用哪种口径。"fill" 是逐笔（一条提醒一个样本，现在的数），
   * "order" 是合单（一张合单一个样本，lib/orders/recordLayers.ts）。管的是推送里「该钱包 30d 信号」
   * 那一行，和钱包页、/record 三层并排表里哪一行标「主口径」；三层照常并排，随时能切回。
   * 默认逐笔，关着时推送和页面逐字节不变；管理页的按钮翻动前二次确认，确认框写明闸门 B 的读数。
   */
  mainBasis: MainBasis;
  /**
   * 建仓层并进拆单累计（S27 留下的那一半，2026-12-07，./buildAccum.ts）：拆单累计每一轮再看一遍刚有
   * 动静的跨小时、跨天建仓，过档就按拆单累计记一条、推一条（标「跨天建仓」）。默认关，等拆单累计评估
   * 的结论；关着时拆单累计的记录和推送逐字节不变。管理页的按钮翻动前二次确认，确认框写明评估的结论。
   * 要引擎开着才生效（建仓层读的是引擎记的合单）。
   */
  buildAccum: boolean;
  quoteAfterSec: number;
  staleRetention: number;
  /** 点名补读（S15）开不开；没明确设过（rereadSet 不是 true）时是代码里的默认值。 */
  rereadOnFire: boolean;
  /** rereadOnFire 是不是管理接口明确设过的（见文件头）。 */
  rereadSet: boolean;
}

/** 主口径的两个取值：逐笔、合单。 */
export type MainBasis = "fill" | "order";

export const DEFAULT_ORDER_ENGINE: OrderEngineConfig = {
  enabled: true,
  push: "off",
  gapSec: 120,
  maxSpanSec: 600,
  floorUsd: 2000,
  tiers: [...DEFAULT_TIERS_USD],
  trackHours: 24,
  followMinGapSec: 60,
  editMinGapSec: 10,
  smallOnlyPush: false,
  eventMerge: false,
  mainBasis: "fill",
  buildAccum: false,
  quoteAfterSec: 60,
  staleRetention: 0.5,
  rereadOnFire: true,
  rereadSet: false,
};

/** 管理页能改的几项各自的取值范围（含两端）。 */
export const ORDER_ENGINE_LIMITS = {
  gapSec: [10, 600],
  maxSpanSec: [60, 3600],
  floorUsd: [500, 100_000],
  trackHours: [1, 72],
  followMinGapSec: [0, 3600],
  editMinGapSec: [0, 600],
  quoteAfterSec: [0, 3600],
} as const satisfies Record<string, readonly [number, number]>;

const intIn = (
  v: unknown,
  [lo, hi]: readonly [number, number],
  fallback: number,
): number =>
  typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi
    ? Math.round(v)
    : fallback;

const boolOr = (v: unknown, fallback: boolean): boolean =>
  typeof v === "boolean" ? v : fallback;

/** 档位：1 到 12 个从小到大的正数，否则用默认档位。 */
function tiersOr(v: unknown): number[] {
  if (!Array.isArray(v) || v.length === 0 || v.length > 12) {
    return [...DEFAULT_TIERS_USD];
  }
  const out: number[] = [];
  for (const x of v) {
    if (typeof x !== "number" || !Number.isFinite(x) || x <= 0) {
      return [...DEFAULT_TIERS_USD];
    }
    if (out.length > 0 && x <= out[out.length - 1]) {
      return [...DEFAULT_TIERS_USD];
    }
    out.push(x);
  }
  return out;
}

/**
 * 任意输入整理成一份完整的配置：每个字段单独判，认不出来或越界的取默认值。
 * 最长时长不能短于间隔，短了就按间隔算。
 */
export function normalizeOrderEngineConfig(raw: unknown): OrderEngineConfig {
  const b =
    raw != null && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  const d = DEFAULT_ORDER_ENGINE;
  const L = ORDER_ENGINE_LIMITS;
  const gapSec = intIn(b.gapSec, L.gapSec, d.gapSec);
  const maxSpanSec = Math.max(
    gapSec,
    intIn(b.maxSpanSec, L.maxSpanSec, d.maxSpanSec),
  );
  const retention =
    typeof b.staleRetention === "number" &&
    Number.isFinite(b.staleRetention) &&
    b.staleRetention >= 0 &&
    b.staleRetention <= 1
      ? b.staleRetention
      : d.staleRetention;
  const rereadSet = b.rereadSet === true;
  return {
    enabled: boolOr(b.enabled, d.enabled),
    push: b.push === "on" ? "on" : "off",
    gapSec,
    maxSpanSec,
    floorUsd: intIn(b.floorUsd, L.floorUsd, d.floorUsd),
    tiers: tiersOr(b.tiers),
    trackHours: intIn(b.trackHours, L.trackHours, d.trackHours),
    followMinGapSec: intIn(
      b.followMinGapSec,
      L.followMinGapSec,
      d.followMinGapSec,
    ),
    editMinGapSec: intIn(b.editMinGapSec, L.editMinGapSec, d.editMinGapSec),
    smallOnlyPush: boolOr(b.smallOnlyPush, d.smallOnlyPush),
    eventMerge: boolOr(b.eventMerge, d.eventMerge),
    mainBasis: b.mainBasis === "order" ? "order" : "fill",
    buildAccum: boolOr(b.buildAccum, d.buildAccum),
    quoteAfterSec: intIn(b.quoteAfterSec, L.quoteAfterSec, d.quoteAfterSec),
    staleRetention: retention,
    rereadOnFire: rereadSet
      ? boolOr(b.rereadOnFire, d.rereadOnFire)
      : d.rereadOnFire,
    rereadSet,
  };
}

/** 读配置；没有这一行或 JSON 坏了按默认值。 */
export function getOrderEngineConfig(db: DB): OrderEngineConfig {
  const row = db
    .prepare("SELECT value FROM config WHERE key = ?")
    .get(ORDER_ENGINE_KEY) as { value: string | null } | undefined;
  if (!row?.value) return normalizeOrderEngineConfig(null);
  try {
    return normalizeOrderEngineConfig(JSON.parse(row.value));
  } catch {
    console.warn(
      `[orders] corrupt JSON for '${ORDER_ENGINE_KEY}', using defaults`,
    );
    return normalizeOrderEngineConfig(null);
  }
}

/**
 * 存配置。真有改动才记一行 config_history，同样的内容再存一次什么都不记。开关从开到关时删掉
 * 影子期起点，从关到开时把起点写成这一刻。合单推送（引擎开着并且 push 是 on）从关到开时记下
 * 一个新时段的起点，从开到关时把它收尾。
 */
export function setOrderEngineConfig(
  db: DB,
  cfg: OrderEngineConfig,
  nowSec: number = Math.floor(Date.now() / 1000),
  actor?: string,
): OrderEngineConfig {
  const next = normalizeOrderEngineConfig(cfg);
  const value = JSON.stringify(next);
  db.transaction(() => {
    const before = getOrderEngineConfig(db);
    const was = before.enabled;
    const prev = db
      .prepare("SELECT value FROM config WHERE key = ?")
      .get(ORDER_ENGINE_KEY) as { value: string | null } | undefined;
    if (prev?.value !== value) {
      db.prepare(
        "INSERT INTO config_history (key, value, changed_at) VALUES (?, ?, ?)",
      ).run(ORDER_ENGINE_KEY, value, nowSec);
    }
    db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run(
      ORDER_ENGINE_KEY,
      value,
    );
    if (was && !next.enabled) {
      db.prepare("DELETE FROM config WHERE key = ?").run(
        ORDER_ENGINE_SINCE_KEY,
      );
    } else if (!was && next.enabled) {
      db.prepare(
        "INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)",
      ).run(ORDER_ENGINE_SINCE_KEY, String(nowSec));
    }
    const wasLive = orderPushLive(before);
    const isLive = orderPushLive(next);
    // 开关总表的改动记录（Y2）：只记总表上那几个开关，前后一样的不记。
    const basisWord = (b: MainBasis) => (b === "order" ? "合单" : "逐笔");
    const switches: [string, string, string][] = [
      ["order_push", onOff(wasLive), onOff(isLive)],
      [
        "small_only_push",
        onOff(before.smallOnlyPush),
        onOff(next.smallOnlyPush),
      ],
      ["event_merge", onOff(before.eventMerge), onOff(next.eventMerge)],
      ["main_basis", basisWord(before.mainBasis), basisWord(next.mainBasis)],
      ["build_accum", onOff(before.buildAccum), onOff(next.buildAccum)],
    ];
    for (const [key, from, to] of switches) {
      logSwitch(db, key, from, to, actor, nowSec);
    }
    if (wasLive !== isLive) {
      const periods = readPushPeriods(db).filter(
        ([, to]) => to == null || to >= nowSec - PUSH_PERIOD_KEEP_SEC,
      );
      const last = periods[periods.length - 1];
      if (isLive) {
        if (!last || last[1] != null) periods.push([nowSec, null]);
      } else if (last && last[1] == null) {
        periods[periods.length - 1] = [last[0], nowSec];
      }
      db.prepare(
        "INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)",
      ).run(ORDER_PUSH_PERIODS_KEY, JSON.stringify(periods));
    }
  })();
  return next;
}

// ---------------------------------------------------------------- 合单推送的时段

/** 一段 [起, 止)，止是 null 表示现在还开着：合单推送开着的时段（秒），或者那些轮里的提醒编号。 */
export type PushPeriod = readonly [from: number, to: number | null];

/** 收尾超过这么久的时段不再留（Discord 只回看 7 天）。 */
const PUSH_PERIOD_KEEP_SEC = 8 * 86_400;

/** 合单推送此刻开着没有：引擎开着、push 是 on。 */
export const orderPushLive = (
  cfg: Pick<OrderEngineConfig, "enabled" | "push">,
): boolean => cfg.enabled && cfg.push === "on";

/** 读合单推送开过的时段，按时间排好；认不出来的行当没有。 */
export function readPushPeriods(db: DB): [number, number | null][] {
  return readRanges(db, ORDER_PUSH_PERIODS_KEY);
}

/** 读合单推送开着的那些轮里逐笔规则记下的提醒编号范围，按编号排好；认不出来的行当没有。 */
export function readPushAlertIds(db: DB): [number, number | null][] {
  return readRanges(db, ORDER_PUSH_ALERT_IDS_KEY);
}

function readRanges(db: DB, key: string): [number, number | null][] {
  const row = db.prepare("SELECT value FROM config WHERE key = ?").get(key) as
    { value: string | null } | undefined;
  if (!row?.value) return [];
  let raw: unknown;
  try {
    raw = JSON.parse(row.value);
  } catch {
    return [];
  }
  if (!Array.isArray(raw)) return [];
  const out: [number, number | null][] = [];
  for (const p of raw) {
    if (!Array.isArray(p) || p.length !== 2) continue;
    const [from, to] = p as unknown[];
    if (typeof from !== "number" || !Number.isFinite(from)) continue;
    if (to != null && (typeof to !== "number" || !Number.isFinite(to))) {
      continue;
    }
    out.push([from, to == null ? null : (to as number)]);
  }
  return out.sort((a, b) => a[0] - b[0]);
}

/** 现在这一段合单推送是从什么时候开的（pushSince）；没开着是 null。 */
export function pushSince(periods: readonly PushPeriod[]): number | null {
  const last = periods[periods.length - 1];
  return last && last[1] == null ? last[0] : null;
}

/** x 落在某一段 [起, 止) 里没有。 */
export function inRanges(ranges: readonly PushPeriod[], x: number): boolean {
  return ranges.some(([from, to]) => x >= from && (to == null || x < to));
}

/**
 * 逐笔规则每轮开跑之前调用，live 是这一轮合单推送开着（逐笔规则只入库、不推送）。只在和上一次
 * 不一样时写：开着而没有开着的范围，开一段，起点是下一个要分配的提醒编号；关着而最后一段还开着，
 * 收尾在下一个要分配的编号上。立即事务里读了再写，两个进程各调一遍也只写一次。翻动时顺手清掉
 * Discord 再也读不到的范围（它只回看 7 天）。
 */
export function markPushAlertIds(db: DB, live: boolean, nowSec: number): void {
  const isOpen = (r: readonly PushPeriod[]) =>
    r.length > 0 && r[r.length - 1][1] == null;
  // 绝大多数轮没有翻动：先读一下，不拿写锁。
  if (live === isOpen(readPushAlertIds(db))) return;
  db.transaction(() => {
    const ranges = readPushAlertIds(db);
    if (live === isOpen(ranges)) return;
    const last = ranges[ranges.length - 1];
    // alerts.id 是 AUTOINCREMENT：sqlite_sequence 里是分配过的最大编号，行删了也不回退。
    const seq = db
      .prepare("SELECT seq FROM sqlite_sequence WHERE name = 'alerts'")
      .get() as { seq: number } | undefined;
    const next = (seq?.seq ?? 0) + 1;
    if (live) ranges.push([next, null]);
    else ranges[ranges.length - 1] = [last[0], next];
    // 收尾的范围里的编号都比 8 天内最早的提醒小：那些行比 8 天还早，Discord 不会再读到。
    const oldest = db
      .prepare("SELECT MIN(id) AS id FROM alerts WHERE created_at >= ?")
      .get(nowSec - PUSH_PERIOD_KEEP_SEC) as { id: number | null };
    const kept = ranges.filter(
      ([, to]) => to == null || (oldest.id != null && to > oldest.id),
    );
    db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run(
      ORDER_PUSH_ALERT_IDS_KEY,
      JSON.stringify(kept),
    );
  }).immediate();
}

/** 引擎开始跑的时候调用：影子期起点还没有就写成这一刻，已经有了不动。 */
export function markOrderEngineSince(db: DB, nowSec: number): void {
  db.prepare("INSERT OR IGNORE INTO config (key, value) VALUES (?, ?)").run(
    ORDER_ENGINE_SINCE_KEY,
    String(nowSec),
  );
}

/** 影子期起点；引擎关着、或者还没跑过是 null。 */
export function readOrderEngineSince(db: DB): number | null {
  const row = db
    .prepare("SELECT value FROM config WHERE key = ?")
    .get(ORDER_ENGINE_SINCE_KEY) as { value: string | null } | undefined;
  const n = row?.value == null ? NaN : Number(row.value);
  return Number.isFinite(n) ? n : null;
}

/**
 * 提醒循环这一轮的抓取下限：引擎开着时取现有下限和 floorUsd 里较小的一个，关着时就是现有
 * 下限，和改动前一样。
 */
export function orderFetchFloor(
  existingFloor: number,
  cfg: Pick<OrderEngineConfig, "enabled" | "floorUsd">,
): number {
  return cfg.enabled ? Math.min(existingFloor, cfg.floorUsd) : existingFloor;
}

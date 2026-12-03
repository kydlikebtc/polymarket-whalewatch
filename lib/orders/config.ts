import type { DB } from "../db";
import { DEFAULT_TIERS_USD } from "./tiers";

// 合单引擎的配置（拆单聚合 S10）。存在 config 表的 order_engine 键里，改动记进 config_history，
// 管理页可改，引擎每轮热读、下一轮生效。缺字段、坏 JSON、越界的值一律按默认值读，引擎不会
// 因为这一行坏了而停。
//
// 引擎用到 enabled、push、gapSec、maxSpanSec、floorUsd、trackHours、tiers 和 smallOnlyPush；状态卡的
// 通知覆盖率按 tiers、followMinGapSec、smallOnlyPush 重放；合单推送（S11）用 editMinGapSec。
// quoteAfterSec、staleRetention、rereadOnFire 先按规格的默认值存着，由之后的改动接上。

export const ORDER_ENGINE_KEY = "order_engine";

/**
 * 引擎这一次连续开着是从什么时候起的（unix 秒，存在 config 里）。影子期的读数（通知覆盖率、
 * 闸门 A 第 2 条）只算这之后的成交。引擎启动时没有才写；管理页关掉引擎时删掉，再打开时写成
 * 打开的那一刻，影子期重新算。
 */
export const ORDER_ENGINE_SINCE_KEY = "order_engine_since";

/**
 * 合单推送开着的时段（unix 秒），存在 config 里：[[打开的时刻, 关上的时刻或 null], ...]。「开着」
 * 指引擎开着并且 push 是 on（orderPushLive）。拉取式的出口用它划界：Discord 不再为落在时段里的
 * 逐笔大额行出事件，改读合单事件。只留最近 8 天内还相关的时段。
 */
export const ORDER_PUSH_PERIODS_KEY = "order_push_periods";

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
  smallOnlyPush: boolean;
  quoteAfterSec: number;
  staleRetention: number;
  rereadOnFire: boolean;
}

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
  quoteAfterSec: 60,
  staleRetention: 0.5,
  rereadOnFire: false,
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
    quoteAfterSec: intIn(b.quoteAfterSec, L.quoteAfterSec, d.quoteAfterSec),
    staleRetention: retention,
    rereadOnFire: boolOr(b.rereadOnFire, d.rereadOnFire),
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

/** 一个合单推送开着的时段：[起, 止)，止是 null 表示现在还开着。 */
export type PushPeriod = readonly [from: number, to: number | null];

/** 收尾超过这么久的时段不再留（Discord 只回看 7 天）。 */
const PUSH_PERIOD_KEEP_SEC = 8 * 86_400;

/** 合单推送此刻开着没有：引擎开着、push 是 on。 */
export const orderPushLive = (
  cfg: Pick<OrderEngineConfig, "enabled" | "push">,
): boolean => cfg.enabled && cfg.push === "on";

/** 读合单推送开过的时段，按时间排好；认不出来的行当没有。 */
export function readPushPeriods(db: DB): [number, number | null][] {
  const row = db
    .prepare("SELECT value FROM config WHERE key = ?")
    .get(ORDER_PUSH_PERIODS_KEY) as { value: string | null } | undefined;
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

/** 这个时刻落在合单推送开着的某一段里没有。 */
export function inPushPeriod(
  periods: readonly PushPeriod[],
  ts: number,
): boolean {
  return periods.some(([from, to]) => ts >= from && (to == null || ts < to));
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

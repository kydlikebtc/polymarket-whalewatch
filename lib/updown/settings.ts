import type { DB } from "../db";
import { DURATIONS, marketTypeKey } from "./slugs";
import type { Duration } from "./types";

export interface UpdownSettings {
  enabled: boolean;
  coins: string[];
  notional: Record<Duration, number>;
  execDelayMs: number;
  publicVisible: boolean;
  showControlGroup: boolean;
  pathRetentionDays: number;
  cycleRetentionDays: number;
  /**
   * 单独关闭的策略(币种 × 周期),键 = slugs.marketTypeKey,如 `btc_5m`;[] = 全开。
   * 总开关 enabled 是主闸:关着时全部停止,这里的值不起作用(见 isStrategyEnabled)。
   * 2026-10-14 加字段:之前写下的配置行没有它,读成 [](向后兼容)。
   */
  disabledKeys: string[];
}

export const DEFAULT_UPDOWN_SETTINGS: UpdownSettings = {
  enabled: false,
  coins: ["btc", "eth", "sol", "xrp", "doge", "bnb", "hype", "zec"],
  notional: { "5m": 20, "15m": 60 },
  execDelayMs: 250,
  publicVisible: false,
  showControlGroup: false,
  // 路径(含 ≤ 0.30 的阶梯快照)gzip 后实测约 17–32 MB/天,7 天稳态约 120–220 MB(设计 §7);轮明细不受影响。
  pathRetentionDays: 7,
  cycleRetentionDays: 90,
  disabledKeys: [],
};

export const UPDOWN_CONFIG_KEY = "updown_sim";

const COIN_RE = /^[a-z0-9]{2,10}$/;
/** 策略键 `${coin}_${duration}`(= slugs.marketTypeKey 的输出);管理 API 的 zod 与读写归一化共用。 */
export const STRATEGY_KEY_RE = /^[a-z0-9]{2,10}_(5m|15m)$/;

/** 默认值的新副本(数组 / 对象不与 DEFAULT_UPDOWN_SETTINGS 共享引用)。 */
function freshDefaults(): UpdownSettings {
  const d = DEFAULT_UPDOWN_SETTINGS;
  return { ...d, coins: [...d.coins], notional: { ...d.notional }, disabledKeys: [...d.disabledKeys] };
}

function normalizeCoins(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [...DEFAULT_UPDOWN_SETTINGS.coins];
  const out: string[] = [];
  for (const v of raw) {
    if (typeof v !== "string") continue;
    const c = v.trim().toLowerCase();
    if (!COIN_RE.test(c) || out.includes(c)) continue;
    out.push(c);
  }
  return out.length > 0 ? out : [...DEFAULT_UPDOWN_SETTINGS.coins];
}

/**
 * 单独关闭的策略键:去空白、小写、去重,只留格式合法且币种仍在 coins 里的;非数组 → [](全开)。
 * 按 coins × [5m, 15m] 的固定顺序输出:同一集合换个顺序保存写出同一串,config_history 不记假变更。
 * 币种从 coins 删掉时它的键随之消失,再加回来默认开着。
 */
function normalizeDisabledKeys(raw: unknown, coins: readonly string[]): string[] {
  if (!Array.isArray(raw)) return [];
  const wanted = new Set<string>();
  for (const v of raw) {
    if (typeof v !== "string") continue;
    const k = v.trim().toLowerCase();
    if (STRATEGY_KEY_RE.test(k)) wanted.add(k);
  }
  return coins.flatMap((c) => DURATIONS.map((d) => marketTypeKey(c, d))).filter((k) => wanted.has(k));
}

/**
 * 一条策略(币种 × 周期)是否在跑:总开关是主闸,关着时恒 false;币种已从 coins 删掉的视为关闭(它留下的
 * upcoming / 在跑市场按关闭处理);其余看 disabledKeys。
 */
export function isStrategyEnabled(
  s: Pick<UpdownSettings, "enabled" | "coins" | "disabledKeys">,
  coin: string,
  duration: Duration,
): boolean {
  return s.enabled && s.coins.includes(coin) && !s.disabledKeys.includes(marketTypeKey(coin, duration));
}

/**
 * 每条策略都单独关着:disabledKeys 覆盖全部 coins × [5m, 15m](币种为空不算)。总开关开着时这是合法状态、不是故障 ——
 * 引擎据此清零发现停滞,运营页与 /updown 的录制状态显示中性的「全部策略已关闭」而不是红色。
 */
export function allStrategiesOff(s: Pick<UpdownSettings, "coins" | "disabledKeys">): boolean {
  return s.coins.length > 0 && s.coins.every((c) => DURATIONS.every((d) => s.disabledKeys.includes(marketTypeKey(c, d))));
}

/** 只接受有限数字(JSON 里数值就是 number);null / "" / 布尔等一律回默认,不做 Number() 强转。 */
function num(raw: unknown, lo: number, hi: number, dflt: number, integer = false): number {
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw < lo || raw > hi) return dflt;
  return integer ? Math.round(raw) : raw;
}

function normalize(parsed: Record<string, unknown>): UpdownSettings {
  const d = DEFAULT_UPDOWN_SETTINGS;
  const notional = (parsed.notional ?? {}) as Record<string, unknown>;
  const coins = normalizeCoins(parsed.coins);
  return {
    enabled: parsed.enabled === true,
    coins,
    notional: {
      "5m": num(notional["5m"], 1, 10_000, d.notional["5m"]),
      "15m": num(notional["15m"], 1, 10_000, d.notional["15m"]),
    },
    execDelayMs: num(parsed.execDelayMs, 0, 5000, d.execDelayMs, true),
    publicVisible: parsed.publicVisible === true,
    showControlGroup: parsed.showControlGroup === true,
    pathRetentionDays: num(parsed.pathRetentionDays, 1, 365, d.pathRetentionDays, true),
    cycleRetentionDays: num(parsed.cycleRetentionDays, 1, 3650, d.cycleRetentionDays, true),
    disabledKeys: normalizeDisabledKeys(parsed.disabledKeys, coins),
  };
}

export function getUpdownSettings(db: DB): UpdownSettings {
  const row = db.prepare("SELECT value FROM config WHERE key = ?").get(UPDOWN_CONFIG_KEY) as
    | { value: string | null }
    | undefined;
  if (!row?.value) return freshDefaults();
  try {
    const parsed = JSON.parse(row.value) as unknown;
    if (!parsed || typeof parsed !== "object") throw new Error("not an object");
    return normalize(parsed as Record<string, unknown>);
  } catch {
    console.warn(`[updown] corrupt JSON for config '${UPDOWN_CONFIG_KEY}', using defaults`);
    return freshDefaults();
  }
}

/** 与 followDisplaySettings 同款:归一化后落库,值没变不写审计。 */
export function setUpdownSettings(db: DB, s: UpdownSettings): void {
  const next = JSON.stringify(normalize(s as unknown as Record<string, unknown>));
  const prev = db.prepare("SELECT value FROM config WHERE key = ?").get(UPDOWN_CONFIG_KEY) as
    | { value: string | null }
    | undefined;
  if (prev?.value !== next) {
    db.prepare("INSERT INTO config_history (key, value, changed_at) VALUES (?, ?, ?)").run(
      UPDOWN_CONFIG_KEY,
      next,
      Math.floor(Date.now() / 1000),
    );
  }
  db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run(UPDOWN_CONFIG_KEY, next);
}

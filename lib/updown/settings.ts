import type { DB } from "../db";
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
};

export const UPDOWN_CONFIG_KEY = "updown_sim";

const COIN_RE = /^[a-z0-9]{2,10}$/;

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

/** 只接受有限数字(JSON 里数值就是 number);null / "" / 布尔等一律回默认,不做 Number() 强转。 */
function num(raw: unknown, lo: number, hi: number, dflt: number, integer = false): number {
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw < lo || raw > hi) return dflt;
  return integer ? Math.round(raw) : raw;
}

function normalize(parsed: Record<string, unknown>): UpdownSettings {
  const d = DEFAULT_UPDOWN_SETTINGS;
  const notional = (parsed.notional ?? {}) as Record<string, unknown>;
  return {
    enabled: parsed.enabled === true,
    coins: normalizeCoins(parsed.coins),
    notional: {
      "5m": num(notional["5m"], 1, 10_000, d.notional["5m"]),
      "15m": num(notional["15m"], 1, 10_000, d.notional["15m"]),
    },
    execDelayMs: num(parsed.execDelayMs, 0, 5000, d.execDelayMs, true),
    publicVisible: parsed.publicVisible === true,
    showControlGroup: parsed.showControlGroup === true,
    pathRetentionDays: num(parsed.pathRetentionDays, 1, 365, d.pathRetentionDays, true),
    cycleRetentionDays: num(parsed.cycleRetentionDays, 1, 3650, d.cycleRetentionDays, true),
  };
}

export function getUpdownSettings(db: DB): UpdownSettings {
  const row = db.prepare("SELECT value FROM config WHERE key = ?").get(UPDOWN_CONFIG_KEY) as
    | { value: string | null }
    | undefined;
  if (!row?.value) return { ...DEFAULT_UPDOWN_SETTINGS, coins: [...DEFAULT_UPDOWN_SETTINGS.coins], notional: { ...DEFAULT_UPDOWN_SETTINGS.notional } };
  try {
    const parsed = JSON.parse(row.value) as unknown;
    if (!parsed || typeof parsed !== "object") throw new Error("not an object");
    return normalize(parsed as Record<string, unknown>);
  } catch {
    console.warn(`[updown] corrupt JSON for config '${UPDOWN_CONFIG_KEY}', using defaults`);
    return { ...DEFAULT_UPDOWN_SETTINGS, coins: [...DEFAULT_UPDOWN_SETTINGS.coins], notional: { ...DEFAULT_UPDOWN_SETTINGS.notional } };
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

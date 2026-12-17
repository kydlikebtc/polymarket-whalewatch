import type { DB } from "./db";
import {
  cleanPairs,
  getReferralParams,
  NO_REFERRAL,
  setReferralParams,
  type ReferralPairs,
  type ReferralParams,
} from "./polymarketLinks";

// 推荐参数的存取（Y26，T5，2026-12-17）。链接本身在 lib/polymarketLinks.ts 生成，这里只管 config 的
// referral_params：读、写（写时留一条 config_history）、按 60 秒节流刷新进程里的那份全局值。
//
// 存的形状：{"prediction":[["名","值"],…],"perps":[…],"source":{"prediction":"贴进来的链接",…},
// "updatedAt":秒}。读出来再清洗一遍，坏值当没填。没有这个键 = 不带参数，链接和以前逐字节相同。

export const REFERRAL_CONFIG_KEY = "referral_params";
/** 进程里那份全局值多久从 config 重读一次。 */
export const REFERRAL_REFRESH_MS = 60_000;

export type ReferralKind = "prediction" | "perps";

export interface ReferralStored extends ReferralParams {
  /** 运营者贴进来的原链接（只给管理页看，不进任何对外链接）。 */
  source: Partial<Record<ReferralKind, string>>;
  updatedAt: number | null;
}

const EMPTY_STORED: ReferralStored = {
  prediction: [],
  perps: [],
  source: {},
  updatedAt: null,
};

export function readReferralStored(db: DB): ReferralStored {
  const row = db
    .prepare("SELECT value FROM config WHERE key = ?")
    .get(REFERRAL_CONFIG_KEY) as { value: string | null } | undefined;
  if (!row?.value) return { ...EMPTY_STORED };
  try {
    const j = JSON.parse(row.value) as Record<string, unknown>;
    const src = (j.source ?? {}) as Record<string, unknown>;
    return {
      prediction: cleanPairs(j.prediction),
      perps: cleanPairs(j.perps),
      source: {
        ...(typeof src.prediction === "string"
          ? { prediction: src.prediction.slice(0, 2048) }
          : {}),
        ...(typeof src.perps === "string"
          ? { perps: src.perps.slice(0, 2048) }
          : {}),
      },
      updatedAt: typeof j.updatedAt === "number" ? j.updatedAt : null,
    };
  } catch {
    console.warn(
      `[referral] corrupt JSON for '${REFERRAL_CONFIG_KEY}', ignored`,
    );
    return { ...EMPTY_STORED };
  }
}

/**
 * 换掉一组参数（pairs 为空 = 清掉这一组），另一组不动。真有变化才写 config_history。写完立刻
 * 刷新本进程的全局值；别的进程（引擎）最多 60 秒后读到。
 */
export function writeReferral(
  db: DB,
  kind: ReferralKind,
  pairs: ReferralPairs,
  source: string | null,
  nowSec: number = Math.floor(Date.now() / 1000),
): ReferralStored {
  const prev = readReferralStored(db);
  const next: ReferralStored = {
    ...prev,
    [kind]: cleanPairs(pairs),
    source: { ...prev.source },
    updatedAt: nowSec,
  };
  if (next[kind].length === 0 || source == null) delete next.source[kind];
  else next.source[kind] = source.slice(0, 2048);
  const empty = next.prediction.length === 0 && next.perps.length === 0;
  const value = empty ? null : JSON.stringify(next);
  const before = db
    .prepare("SELECT value FROM config WHERE key = ?")
    .get(REFERRAL_CONFIG_KEY) as { value: string | null } | undefined;
  if ((before?.value ?? null) !== value) {
    db.prepare(
      "INSERT INTO config_history (key, value, changed_at) VALUES (?, ?, ?)",
    ).run(REFERRAL_CONFIG_KEY, value, nowSec);
  }
  if (value == null) {
    db.prepare("DELETE FROM config WHERE key = ?").run(REFERRAL_CONFIG_KEY);
  } else {
    db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run(
      REFERRAL_CONFIG_KEY,
      value,
    );
  }
  setReferralParams(next);
  lastRefreshMs = Date.now();
  return empty ? { ...EMPTY_STORED } : next;
}

let lastRefreshMs = -Infinity;

/**
 * 从 config 重读推荐参数进本进程的全局值，距上次不到 60 秒什么都不做（force 跳过节流）。
 * 读失败保留原值，从不抛错：链接少带参数总比消息发不出去好。返回现在生效的参数。
 */
export function refreshReferralParams(
  db: DB,
  opts: { force?: boolean; nowMs?: number } = {},
): ReferralParams {
  const nowMs = opts.nowMs ?? Date.now();
  if (!opts.force && nowMs - lastRefreshMs < REFERRAL_REFRESH_MS) {
    return getReferralParams();
  }
  lastRefreshMs = nowMs;
  try {
    setReferralParams(readReferralStored(db));
  } catch (e) {
    console.error("[referral] refresh failed:", e);
  }
  return getReferralParams();
}

/** 只给测试用：清掉节流记录和全局值。 */
export function resetReferralForTests(): void {
  lastRefreshMs = -Infinity;
  setReferralParams(NO_REFERRAL);
}

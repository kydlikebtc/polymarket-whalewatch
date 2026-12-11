import { MINUTE_ALERT_TYPES } from "./alertOutcomes";
import type { DB } from "./db";
import { activeRuleSets, type NotificationEvent } from "./notifications";
import { parseFeeSchedule, takerFeeUsd } from "./fees";
import { readFollowLiveRows } from "./orders/followLive";
import {
  closedBy,
  marketCloseTs,
  readCloseMeta,
  retention,
  returnPerDollar,
  type FollowRow,
} from "./orders/followReport";

// 钱包「跟得上」评分(2026-12-11,下一轮脑暴 W7):看到这个钱包的大额买入再跟,扣掉晚到的那几分钟
// 和吃单手续费,还剩多少。
//
// 读的是两份本地已经有的读数,不调上游:
//   - 可跟性(拆单聚合 P6,lib/orders/followReport.ts):每条买入大额提醒(大额、聪明钱两类)成交后
//     1、5、15 分钟的价(alert_outcomes.price_1m/5m/15m)和结算价。按这三档的价买入,每 1 美元回报
//     = 结算价 ÷ 买入价 − 1,再减吃单手续费(lib/fees.ts:每 1 美元 rate × (1 − 价),市场不收费是 0,
//     收费但费率不知道的行不算,单独计数)。到那一刻市场已经停止交易的行,那一档不算(closedBy)。
//   - 看到消息时跟单(P24,lib/orders/followLive.ts):合单推送发出那一刻读到的卖一价。合单推送打开
//     之前没有这份读数;有了以后,样本够的钱包按它下结论(它就是用户真看到消息那一刻能买到的价)。
//
// 结论只有四种,样本不够就不下:
//   - followable 跟得上:跟单那一档扣费后每 1 美元平均回报 > 0;
//   - runsAway 跟不上:鲸鱼自己按成交价是赚的(> 0),晚几分钟再扣费就不赚了;
//   - unprofitable 本身不赚:鲸鱼按自己的成交价也不赚(≤ 0);
//   - thin 样本不够:那一档已结算的行不到 WALLET_FOLLOW_MIN_ROWS 条,或者不到 WALLET_FOLLOW_MIN_MARKETS
//     个市场。
// 平均回报对冷门结果很敏感(1¢ 买中一次就是 +99),样本少的时候读数抖得厉害;页面把条数、市场数写在
// 旁边,只当参考。
//
// 引擎每 6 小时整张表重算一遍(wallet_follow_scores,可以重建)。只是展示,外加一个个人规则的可选
// 过滤(「只推跟得上的钱包」,默认关):不进评分、信号、频道推送和战绩。

/** 读近多少天的提醒。 */
export const WALLET_FOLLOW_WINDOW_DAYS = 90;
/** 一档已结算的行少于这么多条、或市场少于这么多个,不下结论。 */
export const WALLET_FOLLOW_MIN_ROWS = 10;
export const WALLET_FOLLOW_MIN_MARKETS = 5;
/** 引擎多久重算一次。 */
export const WALLET_FOLLOW_EVERY_SEC = 6 * 3600;
/** 页面:上一次重算比这更旧就标琥珀。 */
export const WALLET_FOLLOW_STALE_AFTER_SEC = 13 * 3600;
const RUN_KEY = "wallet_follow_run";

export const FOLLOW_VERDICTS = [
  "followable",
  "runsAway",
  "unprofitable",
  "thin",
] as const;
export type FollowVerdict = (typeof FOLLOW_VERDICTS)[number];

/** 一档(晚 1、5、15 分钟,或推送那一刻)的读数。 */
export interface FollowLeg {
  /** 进了这一档、已结算、手续费知道的行数和市场数。 */
  n: number;
  markets: number;
  /** 同一批行按鲸鱼成交价买入,每 1 美元平均回报(不扣费,鲸鱼自己的口径)。 */
  whaleRet: number | null;
  /** 按这一档的价买入、扣吃单手续费后,每 1 美元平均回报。 */
  followRet: number | null;
  /** 回报保留率的中位数(P6 的定义,不扣费);没有是 null。 */
  medianRetention: number | null;
}

export type FollowLegKey = "1m" | "5m" | "15m" | "push";

/** 一个钱包的读数(存一行)。 */
export interface WalletFollowScore {
  wallet: string;
  legs: Record<FollowLegKey, FollowLeg>;
  /** 结论按哪一档下:推送那一刻(样本够时)或晚 5 分钟。 */
  basis: "push" | "5m";
  verdict: FollowVerdict;
  /** 收费但费率不知道、没算进去的行。 */
  feeUnknown: number;
  /** 到 5 分钟那一刻市场已经停止交易、跟不了的行。 */
  afterClose: number;
  computedAt: number;
}

/** 一行提醒加上钱包和市场的吃单费率(null = 收费但不知道费率)。 */
export interface WalletFollowRow extends FollowRow {
  wallet: string;
  /** 每 1 美元吃单费 = feeRate × (1 − 价);0 = 不收费。 */
  feeRate: number | null;
}

/** 推送那一刻的一行(P24)。 */
export interface WalletPushRow {
  wallet: string;
  conditionId: string;
  /** 首发时链的均价(鲸鱼的价)。 */
  whale: number;
  /** 推送那一刻读到的卖一价。 */
  ask: number;
  resolution: number;
  feeRate: number | null;
}

const LEG_DELAY: Record<"1m" | "5m" | "15m", number> = {
  "1m": 60,
  "5m": 300,
  "15m": 900,
};

const inUnit = (p: number | null | undefined): p is number =>
  p != null && Number.isFinite(p) && p > 0 && p <= 1;

const median = (xs: number[]): number | null => {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};

/** 按 entry 买入、扣吃单费后每 1 美元回报。 */
export function netReturn(
  entry: number,
  resolution: number,
  feeRate: number,
): number {
  return returnPerDollar(entry, resolution) - feeRate * (1 - entry);
}

interface LegItem {
  conditionId: string;
  whale: number;
  entry: number;
  resolution: number;
  feeRate: number;
}

function legOf(items: readonly LegItem[]): FollowLeg {
  if (items.length === 0) {
    return {
      n: 0,
      markets: 0,
      whaleRet: null,
      followRet: null,
      medianRetention: null,
    };
  }
  let whale = 0;
  let follow = 0;
  const markets = new Set<string>();
  const ratios: number[] = [];
  for (const it of items) {
    markets.add(it.conditionId.toLowerCase());
    whale += returnPerDollar(it.whale, it.resolution);
    follow += netReturn(it.entry, it.resolution, it.feeRate);
    const r = retention(it.whale, it.entry);
    if (r != null) ratios.push(r);
  }
  return {
    n: items.length,
    markets: markets.size,
    whaleRet: whale / items.length,
    followRet: follow / items.length,
    medianRetention: median(ratios),
  };
}

const enough = (leg: FollowLeg): boolean =>
  leg.n >= WALLET_FOLLOW_MIN_ROWS && leg.markets >= WALLET_FOLLOW_MIN_MARKETS;

/** 一档的结论(样本够的前提下)。 */
export function verdictOf(leg: FollowLeg): FollowVerdict {
  if (!enough(leg) || leg.followRet == null || leg.whaleRet == null) {
    return "thin";
  }
  if (leg.followRet > 0) return "followable";
  return leg.whaleRet > 0 ? "runsAway" : "unprofitable";
}

/** 纯函数:窗口里的行 → 每个钱包一份读数(只给至少有一行进了某一档的钱包)。 */
export function scoreWallets(
  rows: readonly WalletFollowRow[],
  pushRows: readonly WalletPushRow[],
  computedAt: number,
): WalletFollowScore[] {
  type Acc = {
    legs: Record<FollowLegKey, LegItem[]>;
    feeUnknown: number;
    afterClose: number;
  };
  const by = new Map<string, Acc>();
  const acc = (wallet: string): Acc => {
    const w = wallet.toLowerCase();
    let a = by.get(w);
    if (!a) {
      a = {
        legs: { "1m": [], "5m": [], "15m": [], push: [] },
        feeUnknown: 0,
        afterClose: 0,
      };
      by.set(w, a);
    }
    return a;
  };
  for (const r of rows) {
    if (!(r.price > 0 && r.price < 1)) continue;
    if (!r.resolved || r.resolutionPrice == null) continue;
    const a = acc(r.wallet);
    if (r.feeRate == null) {
      a.feeUnknown++;
      continue;
    }
    if (closedBy(r, LEG_DELAY["5m"])) a.afterClose++;
    for (const key of ["1m", "5m", "15m"] as const) {
      const entry = r.marks[key];
      if (!inUnit(entry) || closedBy(r, LEG_DELAY[key])) continue;
      a.legs[key].push({
        conditionId: r.conditionId,
        whale: r.price,
        entry,
        resolution: r.resolutionPrice,
        feeRate: r.feeRate,
      });
    }
  }
  for (const p of pushRows) {
    if (!(p.whale > 0 && p.whale < 1) || !inUnit(p.ask)) continue;
    const a = acc(p.wallet);
    if (p.feeRate == null) {
      a.feeUnknown++;
      continue;
    }
    a.legs.push.push({
      conditionId: p.conditionId,
      whale: p.whale,
      entry: p.ask,
      resolution: p.resolution,
      feeRate: p.feeRate,
    });
  }
  const out: WalletFollowScore[] = [];
  for (const [wallet, a] of by) {
    const legs = {
      "1m": legOf(a.legs["1m"]),
      "5m": legOf(a.legs["5m"]),
      "15m": legOf(a.legs["15m"]),
      push: legOf(a.legs.push),
    };
    const basis = enough(legs.push) ? "push" : "5m";
    out.push({
      wallet,
      legs,
      basis,
      verdict: verdictOf(legs[basis]),
      feeUnknown: a.feeUnknown,
      afterClose: a.afterClose,
      computedAt,
    });
  }
  return out.sort((x, y) => (x.wallet < y.wallet ? -1 : 1));
}

// ---------------------------------------------------------------- 读本地

const num = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;
const str = (v: unknown): string | null =>
  typeof v === "string" && v !== "" ? v : null;

/**
 * 窗口里买入的大额提醒,只要已结算、至少有一档一分钟标记的。`+a.type` 让 SQLite 走 created_at 的
 * 索引(和 P6 的报告同一个写法)。
 */
const ROWS_SQL = `SELECT CASE WHEN json_valid(a.payload)
                   THEN json_extract(a.payload, '$.conditionId', '$.side', '$.price',
                                     '$.slug', '$.eventSlug', '$.proxyWallet')
              END AS j,
              a.created_at,
              o.price_1m, o.price_5m, o.price_15m, o.resolution_price
         FROM alerts a
         JOIN alert_outcomes o ON o.alert_id = a.id
        WHERE a.created_at >= ? AND a.created_at <= ?
          AND +a.type IN (${MINUTE_ALERT_TYPES.map((t) => `'${t}'`).join(", ")})
          AND o.resolved = 1
          AND (o.price_1m IS NOT NULL OR o.price_5m IS NOT NULL OR o.price_15m IS NOT NULL)`;

/**
 * 本地缓存的市场信息(market_meta)里的吃单费率:不收费是 0,收费但费率不知道(没缓存、缓存里没有
 * 费率、形状没见过)是 null。
 */
export function readFeeRates(
  db: DB,
  conditionIds: readonly string[],
): Map<string, number | null> {
  const out = new Map<string, number | null>();
  const ids = [...new Set(conditionIds)];
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500);
    const rows = db
      .prepare(
        `SELECT condition_id,
                CASE WHEN json_valid(meta_json)
                     THEN json_extract(meta_json, '$.feesEnabled', '$.feeSchedule')
                END AS j
           FROM market_meta
          WHERE condition_id IN (${chunk.map(() => "?").join(", ")})`,
      )
      .all(...chunk) as { condition_id: string; j: string | null }[];
    for (const r of rows) {
      let v: unknown[] | null = null;
      try {
        v = r.j == null ? null : (JSON.parse(r.j) as unknown[]);
      } catch {
        v = null;
      }
      if (!Array.isArray(v)) continue;
      // 多路径 json_extract 把布尔写成 true/false;没有这个字段是 null,当不知道。
      if (v[0] !== true && v[0] !== false) continue;
      const feesEnabled = v[0];
      // 每 1 美元在 0.5 买的费 × 2 = rate(takerFeeUsd 的折叠式:1 × rate × (1 − 0.5))。
      const fee = takerFeeUsd({
        sizeUsd: 1,
        price: 0.5,
        feesEnabled,
        schedule: parseFeeSchedule(v[1]),
      });
      out.set(r.condition_id, fee == null ? null : fee * 2);
    }
  }
  return out;
}

/** 窗口里的行(提醒那一份)。 */
export function readWalletFollowRows(
  db: DB,
  nowSec: number,
  windowDays: number = WALLET_FOLLOW_WINDOW_DAYS,
): WalletFollowRow[] {
  const raw = db
    .prepare(ROWS_SQL)
    .all(nowSec - windowDays * 86_400, nowSec) as {
    j: string | null;
    created_at: number;
    price_1m: number | null;
    price_5m: number | null;
    price_15m: number | null;
    resolution_price: number | null;
  }[];
  const rows: WalletFollowRow[] = [];
  for (const r of raw) {
    let v: unknown[] | null = null;
    try {
      v = r.j == null ? null : (JSON.parse(r.j) as unknown[]);
    } catch {
      v = null;
    }
    if (!Array.isArray(v)) continue;
    const [conditionId, side, price, slug, eventSlug, wallet] = v;
    if (
      typeof conditionId !== "string" ||
      side !== "BUY" ||
      num(price) == null ||
      typeof wallet !== "string" ||
      !/^0x[0-9a-fA-F]{40}$/.test(wallet)
    ) {
      continue;
    }
    rows.push({
      wallet: wallet.toLowerCase(),
      // market_meta 按原样的 conditionId 存(和 P6 一样不改大小写);数市场时才小写。
      conditionId,
      price: price as number,
      createdAt: r.created_at,
      marks: {
        "1m": num(r.price_1m),
        "5m": num(r.price_5m),
        "10m": null,
        "15m": num(r.price_15m),
        "1h": null,
        "24h": null,
      },
      resolved: true,
      resolutionPrice: num(r.resolution_price),
      closeTs: marketCloseTs({ slug: str(slug), eventSlug: str(eventSlug) }),
      feeRate: null,
    });
  }
  const metas = readCloseMeta(
    db,
    rows.filter((r) => r.closeTs == null).map((r) => r.conditionId),
  );
  for (const r of rows) {
    if (r.closeTs == null) {
      r.closeTs = marketCloseTs({ meta: metas.get(r.conditionId) ?? null });
    }
  }
  const fees = readFeeRates(
    db,
    rows.map((r) => r.conditionId),
  );
  for (const r of rows) r.feeRate = fees.get(r.conditionId) ?? null;
  return rows;
}

/** 推送那一刻的行(P24):窗口里读到了卖一价、链的均价比得了、已经结算的。 */
export function readWalletPushRows(
  db: DB,
  nowSec: number,
  windowDays: number = WALLET_FOLLOW_WINDOW_DAYS,
): WalletPushRow[] {
  const since = nowSec - windowDays * 86_400;
  const out: WalletPushRow[] = [];
  for (const r of readFollowLiveRows(db)) {
    if (
      r.at < since ||
      r.status !== "ok" ||
      !inUnit(r.bestAsk) ||
      r.vwap == null ||
      !(r.vwap > 0 && r.vwap < 1) ||
      r.resolution == null
    ) {
      continue;
    }
    out.push({
      wallet: r.wallet.toLowerCase(),
      conditionId: r.conditionId,
      whale: r.vwap,
      ask: r.bestAsk,
      resolution: r.resolution,
      feeRate: null,
    });
  }
  const fees = readFeeRates(
    db,
    out.map((r) => r.conditionId),
  );
  for (const r of out) r.feeRate = fees.get(r.conditionId) ?? null;
  return out;
}

// ---------------------------------------------------------------- 存取

export interface WalletFollowRun {
  at: number;
  ms: number;
  /** 进了窗口的行、推送那一刻的行。 */
  rows: number;
  pushRows: number;
  wallets: number;
  /** 各结论的钱包数。 */
  verdicts: Record<FollowVerdict, number>;
}

export function readWalletFollowRun(db: DB): WalletFollowRun | null {
  const row = db
    .prepare("SELECT value FROM config WHERE key = ?")
    .get(RUN_KEY) as { value: string } | undefined;
  if (!row) return null;
  try {
    return JSON.parse(row.value) as WalletFollowRun;
  } catch {
    return null;
  }
}

/** 重算一遍,整张表替换。 */
export function runWalletFollowPass(db: DB, nowSec: number): WalletFollowRun {
  const t0 = performance.now();
  const rows = readWalletFollowRows(db, nowSec);
  const pushRows = readWalletPushRows(db, nowSec);
  const scores = scoreWallets(rows, pushRows, nowSec);
  const verdicts = Object.fromEntries(
    FOLLOW_VERDICTS.map((v) => [v, 0]),
  ) as Record<FollowVerdict, number>;
  for (const s of scores) verdicts[s.verdict]++;
  const run: WalletFollowRun = {
    at: nowSec,
    ms: 0,
    rows: rows.length,
    pushRows: pushRows.length,
    wallets: scores.length,
    verdicts,
  };
  const ins = db.prepare(
    `INSERT INTO wallet_follow_scores (wallet, verdict, basis, legs_json, fee_unknown, after_close, computed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );
  db.transaction(() => {
    db.prepare("DELETE FROM wallet_follow_scores").run();
    for (const s of scores) {
      ins.run(
        s.wallet,
        s.verdict,
        s.basis,
        JSON.stringify(s.legs),
        s.feeUnknown,
        s.afterClose,
        s.computedAt,
      );
    }
    run.ms = Math.round(performance.now() - t0);
    db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run(
      RUN_KEY,
      JSON.stringify(run),
    );
  })();
  return run;
}

/** 引擎循环问一次:离上一次满 6 小时差 5 分钟才真算。null = 还没到点。 */
export function maybeRunWalletFollowPass(
  db: DB,
  nowSec: number,
): WalletFollowRun | null {
  const last = readWalletFollowRun(db);
  if (last && nowSec - last.at < WALLET_FOLLOW_EVERY_SEC - 5 * 60) return null;
  return runWalletFollowPass(db, nowSec);
}

type ScoreDbRow = {
  wallet: string;
  verdict: string;
  basis: string;
  legs_json: string;
  fee_unknown: number;
  after_close: number;
  computed_at: number;
};

function fromRow(r: ScoreDbRow): WalletFollowScore | null {
  let legs: Record<FollowLegKey, FollowLeg>;
  try {
    legs = JSON.parse(r.legs_json) as Record<FollowLegKey, FollowLeg>;
  } catch {
    return null;
  }
  const verdict = (FOLLOW_VERDICTS as readonly string[]).includes(r.verdict)
    ? (r.verdict as FollowVerdict)
    : "thin";
  return {
    wallet: r.wallet,
    legs,
    basis: r.basis === "push" ? "push" : "5m",
    verdict,
    feeUnknown: r.fee_unknown,
    afterClose: r.after_close,
    computedAt: r.computed_at,
  };
}

/** 一个钱包的读数;没有(窗口里没有进任何一档的行)是 null。 */
export function readWalletFollow(
  db: DB,
  wallet: string,
): WalletFollowScore | null {
  const r = db
    .prepare("SELECT * FROM wallet_follow_scores WHERE wallet = ?")
    .get(wallet.toLowerCase()) as ScoreDbRow | undefined;
  return r ? fromRow(r) : null;
}

/** /whales 那一列:每个钱包的结论和结论那一档的读数。 */
export interface WalletFollowCell {
  verdict: FollowVerdict;
  basis: "push" | "5m";
  /** 结论那一档扣费后每 1 美元平均回报。 */
  followRet: number | null;
  n: number;
  markets: number;
}

export function readWalletFollowCells(db: DB): Map<string, WalletFollowCell> {
  const out = new Map<string, WalletFollowCell>();
  const rows = db
    .prepare("SELECT * FROM wallet_follow_scores")
    .all() as ScoreDbRow[];
  for (const r of rows) {
    const s = fromRow(r);
    if (!s) continue;
    const leg = s.legs[s.basis];
    out.set(s.wallet, {
      verdict: s.verdict,
      basis: s.basis,
      followRet: leg?.followRet ?? null,
      n: leg?.n ?? 0,
      markets: leg?.markets ?? 0,
    });
  }
  return out;
}

/** 个人规则「只推跟得上的钱包」:结论是跟得上的钱包(小写)。 */
export function readFollowableWallets(db: DB): Set<string> {
  const rows = db
    .prepare(
      "SELECT wallet FROM wallet_follow_scores WHERE verdict = 'followable'",
    )
    .all() as { wallet: string }[];
  return new Set(rows.map((r) => r.wallet));
}

/**
 * 个人规则「只推跟得上的钱包」(默认关):有生效的规则开了这一项、又订了大额成交时,给这一批大额事件标上
 * followable(事件里的钱包有一个结论是跟得上)。标记跟着事件存进通知,投递前重新核对规则时还在。没有规则
 * 要它就什么都不读、不标。返回标了跟得上的事件数。
 */
export function annotateFollowable(
  db: DB,
  events: NotificationEvent[],
  nowSec: number,
): number {
  if (!events.some((e) => e.kind === "large")) return 0;
  const wanted = activeRuleSets(db, nowSec).some((s) =>
    s.rules.some((r) => r.followableOnly && r.kinds.includes("large")),
  );
  if (!wanted) return 0;
  const set = readFollowableWallets(db);
  let n = 0;
  for (const e of events) {
    if (e.kind !== "large") continue;
    e.followable = e.wallets.some((w) => set.has(w.toLowerCase()));
    if (e.followable) n++;
  }
  return n;
}

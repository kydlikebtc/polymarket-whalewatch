import type { DB } from "./db";
import { clusteredInterval } from "./outcomeStats";

// 事件前异常押注回看(下一轮脑暴 W21,2026-12-11)。
//
// 问的是:新钱包、短历史钱包大额押低概率结果,之后价格大跳、或者真押中的,有多常见、多准?
// 「有人提前知道消息」的故事经常被讲,这里只回看本站自己记下的大额、聪明钱买入,给一个
// 有区间的数,**不做实时点名**:不发提醒、不进推送和任何公开页面,只在 /manage 上看。
//
// 取哪些押注:最近 90 天本站记下的大额、聪明钱**买入**,成交价 ≤ 20¢(低概率结果)。
// 按钱包分三组(钱包看的是这一笔成交那一刻):
//   - 新钱包或短历史:钱包第一笔活动离这一笔不到 7 天(wallet_age),或者到现在一共只做过
//     不超过 5 个市场(wallet_stats.markets_traded;现在都不超过 5 个,当时只会更少);
//   - 老钱包:年龄和市场数都读到了,不是上面那种;
//   - 不知道:本站没读到年龄、也没读过档案。
// 每一笔看两件事(都是告警验证本来就回填的 alert_outcomes):
//   - 跳价:1 小时或 24 小时后的价格比成交价高 15¢ 以上(只看成交满 24 小时的);
//   - 押中:市场结算了,这一边赢。押中率和成交均价(就是市场当时给的胜率)比,差值是「超额」。
// 区间按市场聚簇:同一个市场里几十笔押注是同一次结算的复制品。

export const LONGSHOT_DAYS = 90;
/** 低概率结果:成交价不超过这个。 */
export const LONGSHOT_MAX_PRICE = 0.2;
/** 新钱包:第一笔活动离这一笔不到这么多天。 */
export const FRESH_AGE_DAYS = 7;
/** 短历史:到现在一共做过的市场数不超过这个。 */
export const SHORT_HISTORY_MAX_MARKETS = 5;
/** 跳价:1 小时或 24 小时后比成交价高这么多以上。 */
export const JUMP_MIN = 0.15;
/** 押中率和跳价率至少要这么多个市场才下结论。 */
export const LONGSHOT_MIN_MARKETS = 20;
export const LONGSHOT_EXAMPLES = 10;

export type LongshotCohort = "fresh" | "seasoned" | "unknown";

export interface CohortStats {
  bets: number;
  markets: number;
  wallets: number;
  usd: number;
  /** 成交满 24 小时、1 小时或 24 小时价格至少读到一个的。 */
  jumpRead: number;
  jumped: number;
  jumpRate: number | null;
  jumpInterval: { lo: number; hi: number } | null;
  jumpMarkets: number;
  resolved: number;
  won: number;
  winRate: number | null;
  winInterval: { lo: number; hi: number } | null;
  winMarkets: number;
  /** 结算了的那些的平均成交价(市场当时给的胜率)。 */
  avgEntryResolved: number | null;
  /** 押中率 − 平均成交价;正数 = 比市场给的胜率准。 */
  edge: number | null;
  enough: boolean;
}

export interface LongshotExample {
  alertId: number;
  at: number;
  wallet: string;
  title: string;
  outcome: string;
  price: number;
  usd: number;
  price1h: number | null;
  price24h: number | null;
  won: boolean | null;
  /** 成交时钱包有几天;读不到是 null。 */
  ageDays: number | null;
  markets: number | null;
}

export interface FreshLongshotReport {
  since: number;
  days: number;
  rules: {
    maxPrice: number;
    freshAgeDays: number;
    shortMaxMarkets: number;
    jumpMin: number;
    minMarkets: number;
  };
  cohorts: Record<LongshotCohort, CohortStats>;
  /** 新钱包或短历史的押注占全部低概率押注的多少(按笔数)。 */
  freshShare: number | null;
  /** 新钱包或短历史:最近 12 个整周每周几笔(UTC 周一起算,从旧到新)。 */
  weekly: { weekStart: number; bets: number }[];
  /** 新钱包或短历史里跳了价或押中的,按金额从大到小。 */
  examples: LongshotExample[];
}

interface Row {
  id: number;
  created_at: number;
  payload: string;
  price_1h: number | null;
  price_24h: number | null;
  resolved: number | null;
  won: number | null;
}

export interface LongshotBet {
  id: number;
  at: number;
  wallet: string;
  cid: string;
  title: string;
  outcome: string;
  price: number;
  usd: number;
  price1h: number | null;
  price24h: number | null;
  resolved: boolean;
  won: boolean | null;
}

const num = (v: unknown): number | null => {
  const n = typeof v === "string" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : null;
};

function parseBet(r: Row): LongshotBet | null {
  let p: Record<string, unknown>;
  try {
    p = JSON.parse(r.payload) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (p.side !== "BUY") return null;
  const price = num(p.price);
  const size = num(p.size);
  if (typeof p.proxyWallet !== "string" || typeof p.conditionId !== "string")
    return null;
  if (price == null || price <= 0 || price > LONGSHOT_MAX_PRICE || size == null)
    return null;
  return {
    id: r.id,
    at: num(p.timestamp) ?? r.created_at,
    wallet: p.proxyWallet.toLowerCase(),
    cid: p.conditionId.toLowerCase(),
    title: String(p.title ?? ""),
    outcome: String(p.outcome ?? ""),
    price,
    usd: size * price,
    price1h: r.price_1h,
    price24h: r.price_24h,
    resolved: r.resolved === 1,
    won: r.won == null ? null : r.won === 1,
  };
}

function emptyStats(): CohortStats {
  return {
    bets: 0,
    markets: 0,
    wallets: 0,
    usd: 0,
    jumpRead: 0,
    jumped: 0,
    jumpRate: null,
    jumpInterval: null,
    jumpMarkets: 0,
    resolved: 0,
    won: 0,
    winRate: null,
    winInterval: null,
    winMarkets: 0,
    avgEntryResolved: null,
    edge: null,
    enough: false,
  };
}

const jumpedOf = (b: LongshotBet): boolean | null => {
  const best = Math.max(b.price1h ?? -1, b.price24h ?? -1);
  return best < 0 ? null : best - b.price >= JUMP_MIN;
};

function lookupMap<T>(
  db: DB,
  sql: (marks: string) => string,
  wallets: string[],
): Map<string, T> {
  const out = new Map<string, T>();
  for (let i = 0; i < wallets.length; i += 400) {
    const part = wallets.slice(i, i + 400);
    const rows = db
      .prepare(sql(part.map(() => "?").join(", ")))
      .all(...part) as ({ wallet: string } & T)[];
    for (const r of rows) out.set(r.wallet.toLowerCase(), r);
  }
  return out;
}

/** 一笔低概率买入和它当时属于哪一组钱包。 */
export interface ClassifiedLongshot extends LongshotBet {
  cohort: LongshotCohort;
  ageDays: number | null;
  markets: number | null;
}

/**
 * 告警记录时刻在 [sinceSec, untilSec) 里的大额、聪明钱低概率买入（成交价 ≤ 20¢），每笔标上钱包分组。
 * /manage 的回看卡和指数「新钱包押冷门数」（lib/indices.ts）共用这一份口径。只读本地表。
 */
export function readLongshotBets(
  db: DB,
  sinceSec: number,
  untilSec: number = Number.MAX_SAFE_INTEGER,
): ClassifiedLongshot[] {
  const rows = db
    .prepare(
      `SELECT a.id, a.created_at, a.payload, o.price_1h, o.price_24h, o.resolved, o.won
         FROM alerts a LEFT JOIN alert_outcomes o ON o.alert_id = a.id
        WHERE a.created_at >= ? AND a.created_at < ? AND a.type IN ('large', 'smart') AND a.payload LIKE '%BUY%'
          AND CAST(CASE WHEN json_valid(a.payload) THEN json_extract(a.payload, '$.price') END AS REAL) <= ?`,
    )
    .all(sinceSec, untilSec, LONGSHOT_MAX_PRICE) as Row[];
  const bets = rows.map(parseBet).filter((b): b is LongshotBet => b != null);
  const wallets = [...new Set(bets.map((b) => b.wallet))];
  const ages = lookupMap<{ first_ts: number | null }>(
    db,
    (m) => `SELECT wallet, first_ts FROM wallet_age WHERE wallet IN (${m})`,
    wallets,
  );
  const stats = lookupMap<{ markets_traded: number | null }>(
    db,
    (m) =>
      `SELECT wallet, markets_traded FROM wallet_stats WHERE wallet IN (${m})`,
    wallets,
  );
  return bets.map((b) => {
    const first = ages.get(b.wallet)?.first_ts ?? null;
    const ageDays = first != null ? Math.max(0, (b.at - first) / 86_400) : null;
    const markets = stats.get(b.wallet)?.markets_traded ?? null;
    const cohort: LongshotCohort =
      (ageDays != null && ageDays < FRESH_AGE_DAYS) ||
      (markets != null && markets <= SHORT_HISTORY_MAX_MARKETS)
        ? "fresh"
        : ageDays != null || markets != null
          ? "seasoned"
          : "unknown";
    return { ...b, cohort, ageDays, markets };
  });
}

/** /manage 那张卡:最近 90 天低概率大额买入,按钱包分组的跳价率、押中率、超额。只读本地表。 */
export function freshLongshotReport(
  db: DB,
  nowSec: number,
  days = LONGSHOT_DAYS,
): FreshLongshotReport {
  const since = nowSec - days * 86_400;
  const bets = readLongshotBets(db, since);

  const acc: Record<
    LongshotCohort,
    {
      s: CohortStats;
      markets: Set<string>;
      wallets: Set<string>;
      jumpMk: Set<string>;
      winMk: Set<string>;
      entrySum: number;
    }
  > = {
    fresh: {
      s: emptyStats(),
      markets: new Set(),
      wallets: new Set(),
      jumpMk: new Set(),
      winMk: new Set(),
      entrySum: 0,
    },
    seasoned: {
      s: emptyStats(),
      markets: new Set(),
      wallets: new Set(),
      jumpMk: new Set(),
      winMk: new Set(),
      entrySum: 0,
    },
    unknown: {
      s: emptyStats(),
      markets: new Set(),
      wallets: new Set(),
      jumpMk: new Set(),
      winMk: new Set(),
      entrySum: 0,
    },
  };
  const examples: LongshotExample[] = [];
  const week = (sec: number) => {
    const d = Math.floor(sec / 86_400);
    // 1970-01-01 是周四:往回退到周一。
    return (d - ((d + 3) % 7)) * 86_400;
  };
  const thisWeek = week(nowSec);
  const weeks = new Map<number, number>();
  for (let i = 12; i >= 1; i--) weeks.set(thisWeek - i * 7 * 86_400, 0);

  for (const b of bets) {
    const { cohort, ageDays, markets } = b;
    const a = acc[cohort];
    a.s.bets++;
    a.s.usd += b.usd;
    a.markets.add(b.cid);
    a.wallets.add(b.wallet);
    const matured = b.at <= nowSec - 86_400;
    const jumped = matured ? jumpedOf(b) : null;
    if (jumped != null) {
      a.s.jumpRead++;
      a.jumpMk.add(b.cid);
      if (jumped) a.s.jumped++;
    }
    if (b.resolved && b.won != null) {
      a.s.resolved++;
      a.winMk.add(b.cid);
      a.entrySum += b.price;
      if (b.won) a.s.won++;
    }
    if (cohort === "fresh") {
      const w = week(b.at);
      if (weeks.has(w)) weeks.set(w, (weeks.get(w) ?? 0) + 1);
      if (matured && (jumped === true || b.won === true)) {
        examples.push({
          alertId: b.id,
          at: b.at,
          wallet: b.wallet,
          title: b.title,
          outcome: b.outcome,
          price: b.price,
          usd: b.usd,
          price1h: b.price1h,
          price24h: b.price24h,
          won: b.resolved ? b.won : null,
          ageDays: ageDays == null ? null : Math.floor(ageDays),
          markets,
        });
      }
    }
  }

  const cohorts = {} as Record<LongshotCohort, CohortStats>;
  for (const k of ["fresh", "seasoned", "unknown"] as const) {
    const a = acc[k];
    const s = a.s;
    s.markets = a.markets.size;
    s.wallets = a.wallets.size;
    s.jumpMarkets = a.jumpMk.size;
    s.winMarkets = a.winMk.size;
    if (s.jumpRead > 0) {
      s.jumpRate = s.jumped / s.jumpRead;
      s.jumpInterval = clusteredInterval(s.jumped, s.jumpRead, s.jumpMarkets);
    }
    if (s.resolved > 0) {
      s.winRate = s.won / s.resolved;
      s.winInterval = clusteredInterval(s.won, s.resolved, s.winMarkets);
      s.avgEntryResolved = a.entrySum / s.resolved;
      s.edge = s.winRate - s.avgEntryResolved;
    }
    s.enough =
      s.winMarkets >= LONGSHOT_MIN_MARKETS ||
      s.jumpMarkets >= LONGSHOT_MIN_MARKETS;
    cohorts[k] = s;
  }
  const total =
    cohorts.fresh.bets + cohorts.seasoned.bets + cohorts.unknown.bets;
  examples.sort((x, y) => y.usd - x.usd || y.at - x.at);
  return {
    since,
    days,
    rules: {
      maxPrice: LONGSHOT_MAX_PRICE,
      freshAgeDays: FRESH_AGE_DAYS,
      shortMaxMarkets: SHORT_HISTORY_MAX_MARKETS,
      jumpMin: JUMP_MIN,
      minMarkets: LONGSHOT_MIN_MARKETS,
    },
    cohorts,
    freshShare: total > 0 ? cohorts.fresh.bets / total : null,
    weekly: [...weeks].map(([weekStart, n]) => ({ weekStart, bets: n })),
    examples: examples.slice(0, LONGSHOT_EXAMPLES),
  };
}

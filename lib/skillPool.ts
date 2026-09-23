import type { DB } from "./db";
import { loadScorecardRows, type ScorecardRow } from "./channelScorecard";
import type { SmartTag } from "./smartWallets";

// 技能池(第五批,设计 docs/plans/2026-09-23-strategy-tiers-batch5-design.md §5)。
//
// 「聪明钱」目前按赚了多少选(评分 40% 权重在净盈亏),会把运气好的大赢家和
// 靠返佣赚钱的做市机器人一起选进来。技能池换一把尺子:对每个钱包已结算的
// smart / consensus 告警逐行算「在买入价基础上多赢了多少」——
//   contrib = won − q − feePerShare
// 与渠道记分卡、名人堂同一口径(lib/channelScorecard.ts loadScorecardRows 取行、
// 按各自入场价重判胜负、手续费不可定价的行整行剔除)。小样本往 0 收缩:
//   shrunk = edge × nc / (nc + K)
// nc = 去重市场数。达标 = nc ≥ 10 且 shrunk ≥ 0.02。
//
// 只能是**当前池的子集**:实时检测只认 ctx.smart 里的钱包(已离池钱包在实时
// 窗口里本来就不可见),所以这里只产出「达标名单」,由 skillSmartFrom 与当前池
// 取交集。纯 SQL + 纯函数,零上游调用;每个 UTC 日 00:30 后算一次(给隔夜结算
// 的告警留回填时间),快照写 skill_pool_daily(只增不删,与 alerts 同一「证据
// 永久保留」纪律),元信息写 config.skill_pool_meta(没有候选也要写,否则每轮重算)。

export const SKILL_MIN_MARKETS = 10;
export const SKILL_SHRINK_K = 10;
export const SKILL_MIN_SHRUNK = 0.02;
/** 快照超过这个年龄 → 技能档 fail-closed(设计 §4.3)。 */
export const SKILL_MAX_AGE_SEC = 48 * 3600;
/** 每个 UTC 日过了 00:30 才算当天快照。 */
export const SKILL_COMPUTE_AFTER_SEC = 30 * 60;
export const SKILL_META_KEY = "skill_pool_meta";

export interface SkillWalletStat {
  wallet: string;
  /** 去重市场数(有效样本量)。 */
  nc: number;
  nRows: number;
  /** 行均值(概率点,扣费后)。 */
  edge: number;
  shrunk: number;
  eligible: boolean;
}

export interface SkillOpts {
  minMarkets: number;
  k: number;
  minShrunk: number;
}
const DEFAULT_OPTS: SkillOpts = {
  minMarkets: SKILL_MIN_MARKETS,
  k: SKILL_SHRINK_K,
  minShrunk: SKILL_MIN_SHRUNK,
};

const contribOf = (r: ScorecardRow): number =>
  (r.won ? 1 : 0) - r.q - r.feePerShare;

/** 纯函数:逐钱包聚合 → 收缩 → 达标判定。做市商行整行剔除。 */
export function computeSkillStats(
  rows: ScorecardRow[],
  opts: SkillOpts = DEFAULT_OPTS,
): SkillWalletStat[] {
  const by = new Map<
    string,
    { sum: number; n: number; markets: Set<string> }
  >();
  for (const r of rows) {
    if (r.isMarketMaker) continue;
    const w = r.wallet.toLowerCase();
    const acc = by.get(w) ?? { sum: 0, n: 0, markets: new Set<string>() };
    acc.sum += contribOf(r);
    acc.n += 1;
    acc.markets.add(r.conditionId);
    by.set(w, acc);
  }
  const out: SkillWalletStat[] = [];
  for (const [wallet, a] of by) {
    const nc = a.markets.size;
    const edge = a.sum / a.n;
    const shrunk = (edge * nc) / (nc + opts.k);
    out.push({
      wallet,
      nc,
      nRows: a.n,
      edge,
      shrunk,
      eligible: nc >= opts.minMarkets && shrunk >= opts.minShrunk,
    });
  }
  return out.sort(
    (x, y) => y.shrunk - x.shrunk || x.wallet.localeCompare(y.wallet),
  );
}

export interface SkillPoolMeta {
  day: string;
  computedAt: number;
  candidates: number;
  eligible: number;
}

const utcDay = (sec: number): string =>
  new Date(sec * 1000).toISOString().slice(0, 10);

export function readSkillPoolMeta(db: DB): SkillPoolMeta | null {
  const row = db
    .prepare("SELECT value FROM config WHERE key = ?")
    .get(SKILL_META_KEY) as { value: string | null } | undefined;
  if (!row?.value) return null;
  try {
    const m = JSON.parse(row.value) as SkillPoolMeta;
    return typeof m?.day === "string" && typeof m.computedAt === "number"
      ? m
      : null;
  } catch {
    return null;
  }
}

/**
 * 每个 UTC 日算一次(00:30 之后)。返回本次写入的元信息;不该算时返回 null。
 * loadRows 可注入(测试用);默认读 loadScorecardRows(db)——「截至现在」已结算
 * 的全部告警,向前运行时天然不前视。
 */
export function maybeComputeSkillPool(
  db: DB,
  opts: { nowSec?: number; loadRows?: () => ScorecardRow[] } = {},
): SkillPoolMeta | null {
  const nowSec = opts.nowSec ?? Math.floor(Date.now() / 1000);
  const day = utcDay(nowSec);
  const dayStart = Math.floor(Date.parse(`${day}T00:00:00Z`) / 1000);
  if (nowSec - dayStart < SKILL_COMPUTE_AFTER_SEC) return null;
  if (readSkillPoolMeta(db)?.day === day) return null;

  const all = opts.loadRows ? opts.loadRows() : loadScorecardRows(db).rows;
  // 已离池钱包(记分卡把 smart_wallets 里 join 不到的归入 "departed")不进
  // 快照:设计 §5.1 的口径是「当前聪明钱池里的每个非做市钱包」。实时投票本来
  // 就经 skillSmartFrom 与当前池取交集、不受影响,但不在这里剔掉,候选数/达标
  // 数、skill_pool_daily 行和 /manage 技能池卡「达标不足 10 个」的告警都会被
  // 永远投不了票的离池钱包撑大(终审 I-3)。剔除只放在这里、computeSkillStats
  // 本身不动:上线前回放脚本(scripts/skill-consensus-replay.ts)直接调它重建
  // 历史上的池子,「今天已离池」不等于「当时不在池」,那里不能按今天的标签剔。
  const rows = all.filter((r) => r.channel !== "departed");
  const stats = computeSkillStats(rows);
  const meta: SkillPoolMeta = {
    day,
    computedAt: nowSec,
    candidates: stats.length,
    eligible: stats.filter((s) => s.eligible).length,
  };
  const ins = db.prepare(
    `INSERT OR REPLACE INTO skill_pool_daily
       (day, wallet, nc, n_rows, edge, shrunk, eligible, computed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  db.transaction(() => {
    for (const s of stats) {
      ins.run(
        day,
        s.wallet,
        s.nc,
        s.nRows,
        s.edge,
        s.shrunk,
        s.eligible ? 1 : 0,
        nowSec,
      );
    }
    db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run(
      SKILL_META_KEY,
      JSON.stringify(meta),
    );
  })();
  console.log(
    `[skillPool] ${day} 快照:候选 ${meta.candidates} 个钱包,达标 ${meta.eligible} 个` +
      `(已剔除离池钱包的告警行 ${all.length - rows.length} 行)`,
  );
  return meta;
}

export interface SkillPoolSnapshot {
  meta: SkillPoolMeta | null;
  /** 最新快照里达标的钱包(小写)。 */
  eligible: Set<string>;
  /** 从未算过,或最新快照超过 48 小时。 */
  stale: boolean;
}

export function readSkillPool(db: DB, nowSec: number): SkillPoolSnapshot {
  const meta = readSkillPoolMeta(db);
  if (!meta) return { meta: null, eligible: new Set(), stale: true };
  const rows = db
    .prepare(
      "SELECT wallet FROM skill_pool_daily WHERE day = ? AND eligible = 1",
    )
    .all(meta.day) as { wallet: string }[];
  return {
    meta,
    eligible: new Set(rows.map((r) => r.wallet.toLowerCase())),
    stale: nowSec - meta.computedAt > SKILL_MAX_AGE_SEC,
  };
}

/** 技能档用的标签表 = 当前池 ∩ 技能池达标,做市商除外;快照过期 → 空表。 */
export function skillSmartFrom(
  smart: Map<string, SmartTag>,
  snap: SkillPoolSnapshot,
): Map<string, SmartTag> {
  const out = new Map<string, SmartTag>();
  if (snap.stale) return out;
  for (const [wallet, tag] of smart) {
    if (tag.isMarketMaker) continue;
    if (snap.eligible.has(wallet.toLowerCase())) out.set(wallet, tag);
  }
  return out;
}

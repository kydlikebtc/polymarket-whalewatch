/**
 * 技能共识上线前一次性回放(设计 docs/plans/2026-09-23-strategy-tiers-batch5-
 * design.md §5.6)。只作描述、不作结论:样本约一个月,且与设计同一段历史。
 *
 * 做法:技能共识 = 「激进」的检测规则只数技能池钱包,是激进的收紧。取 2026-08-28
 * (wallets_json 开始向前落库)以来激进档已结算的仓位,按入场当天 UTC 零点的
 * 「截至日」重算技能池,保留触发钱包里 ≥2 个在当日技能池的仓位,比较子集与全量
 * 的扣费后 edge(按市场聚类)。主要目的:确认技能池不会小到开不出仓。
 *
 * 注意:asOfSec 只截 created_at / checked_at;频道标签与做市商剔除仍按今天的
 * smart_wallets / wallet_stats,池成员有轻微前视 —— 所以只作描述。
 *
 * 用法:npx tsx scripts/skill-consensus-replay.ts [db 路径,默认 ./data.sqlite]
 * 只读打开数据库,不跑迁移、不写任何东西。
 */
import Database from "better-sqlite3";
import { loadScorecardRows } from "../lib/channelScorecard";
import type { DB } from "../lib/db";
import { computeSkillStats } from "../lib/skillPool";
import { clusterStat } from "../lib/walkforward";

const dbPath = process.argv[2] ?? "./data.sqlite";
const db = new Database(dbPath, {
  readonly: true,
  fileMustExist: true,
}) as unknown as DB;
const SINCE = Date.UTC(2026, 7, 28) / 1000;

const strat = db
  .prepare("SELECT id FROM follow_strategies WHERE name = '激进'")
  .get() as { id: number } | undefined;
if (!strat) {
  console.error("找不到「激进」档");
  process.exit(1);
}

const rows = db
  .prepare(
    `SELECT p.condition_id, p.entry_ts, p.entry_price, p.shares, p.realized_pnl, p.fee_usd,
            ss.wallets_json
       FROM follow_positions p
       JOIN strategy_signals ss ON ss.position_id = p.id
      WHERE p.strategy_id = ? AND p.status = 'settled' AND p.entry_ts >= ?
        AND ss.wallets_json IS NOT NULL AND p.fee_usd IS NOT NULL AND p.shares > 0`,
  )
  .all(strat.id, SINCE) as {
  condition_id: string;
  entry_ts: number;
  entry_price: number;
  shares: number;
  realized_pnl: number;
  fee_usd: number;
  wallets_json: string;
}[];

const dayStart = (sec: number) => Math.floor(sec / 86400) * 86400;
const poolByDay = new Map<number, Set<string>>();
const poolAt = (sec: number): Set<string> => {
  const d = dayStart(sec);
  let pool = poolByDay.get(d);
  if (!pool) {
    const stats = computeSkillStats(loadScorecardRows(db, { asOfSec: d }).rows);
    pool = new Set(stats.filter((s) => s.eligible).map((s) => s.wallet));
    poolByDay.set(d, pool);
  }
  return pool;
};

// 每仓贡献(概率点)= (realized − fee) / shares = won − entry − fee/股
const all: { contrib: number; cluster: string }[] = [];
const kept: { contrib: number; cluster: string }[] = [];
for (const r of rows) {
  const contrib = (r.realized_pnl - r.fee_usd) / r.shares;
  all.push({ contrib, cluster: r.condition_id });
  const wallets = (JSON.parse(r.wallets_json) as { wallet: string }[]).map(
    (w) => w.wallet.toLowerCase(),
  );
  const pool = poolAt(r.entry_ts);
  if (wallets.filter((w) => pool.has(w)).length >= 2) {
    kept.push({ contrib, cluster: r.condition_id });
  }
}

const fmt = (s: ReturnType<typeof clusterStat>) =>
  s
    ? `n=${s.n} 市场=${s.nc} edge=${(s.point * 100).toFixed(2)}pp ± ${(s.seC * 100).toFixed(2)}`
    : "无样本";
console.log(
  `激进(08-28 起、带 wallets_json、费用可定价)全量: ${fmt(clusterStat(all))}`,
);
console.log(
  `其中技能池子集(触发钱包 ≥2 个当日达标):   ${fmt(clusterStat(kept))}`,
);
const sizes = [...poolByDay.entries()].sort((a, b) => a[0] - b[0]);
for (const [d, pool] of sizes) {
  console.log(
    `  ${new Date(d * 1000).toISOString().slice(0, 10)} 技能池达标 ${pool.size} 个`,
  );
}
console.log("只作描述、不作结论(设计 §5.6)。");

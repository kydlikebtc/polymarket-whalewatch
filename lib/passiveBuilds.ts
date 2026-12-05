import type { DB } from "./db";

// 被动建仓（拆单聚合 S32，P30）：聪明钱池里的钱包持仓涨了，但成交流里看不到对应的吃单，多半是靠挂单
// 成交建的仓。持仓快照循环（./smartPositions.ts）整钱包替换之前，把每个（钱包、市场、结果）的成本和
// 上一次快照比，涨了 $10,000 以上的写一行进 position_builds（含这段时间里看得到的吃单、挂单金额），留
// 90 天。判被动在读的时候：看得到的吃单不到成本增量的一半。快照大约三小时一次，读数最多晚三小时。
//
// 看得到的吃单：同一钱包、同一结果、两次快照之间（上一次 < 成交时刻 ≤ 这一次）的买入，来自合单引擎的
// order_fills（taker = 1）和本站的大单、聪明钱告警（去重键没进 order_fills 的），同一笔不重复算。点名
// 补读读到的挂单成交（order_fills taker = 0）单独一栏，不算进吃单。
//
// 只写新表，快照循环原有的写表和读数不变；写这张表出错只记一行日志，不影响快照。

export const POSITION_BUILD_RULES = {
  /** 成本涨了多少才记一行。 */
  minCostUsd: 10_000,
  /** 看得到的吃单不到成本增量的这个比例，算被动。 */
  passiveShare: 0.5,
  /** 表留几天。 */
  keepDays: 90,
  /** 钱包页看近几天。 */
  walletDays: 90,
  /** 管理页卡片看近几天。 */
  cardDays: 7,
  /** 卡片最多列几行。 */
  cardRows: 50,
  /** 快照大约多久一次（读数上写「最多晚三小时」）。 */
  lagHours: 3,
} as const;

/** 上一次快照里的一行（只要比较用的几列）。 */
export interface PrevPosition {
  conditionId: string;
  outcomeIndex: number;
  size: number;
  costUsd: number;
}

/** 这一次快照里的一行。 */
export interface NextPosition extends PrevPosition {
  outcome: string | null;
  title: string | null;
  eventSlug: string | null;
}

export interface BuildDelta {
  conditionId: string;
  outcomeIndex: number;
  outcome: string | null;
  title: string | null;
  eventSlug: string | null;
  dSize: number;
  dCost: number;
}

const keyOf = (cid: string, oi: number) => `${cid.toLowerCase()}|${oi}`;

/** 成本涨了 $10,000 以上的（含上一次没有、这一次新出现的）。 */
export function buildDeltas(
  prev: readonly PrevPosition[],
  next: readonly NextPosition[],
): BuildDelta[] {
  const before = new Map(
    prev.map((p) => [keyOf(p.conditionId, p.outcomeIndex), p]),
  );
  const out: BuildDelta[] = [];
  for (const n of next) {
    const p = before.get(keyOf(n.conditionId, n.outcomeIndex));
    const dCost = n.costUsd - (p?.costUsd ?? 0);
    if (dCost < POSITION_BUILD_RULES.minCostUsd) continue;
    out.push({
      conditionId: n.conditionId.toLowerCase(),
      outcomeIndex: n.outcomeIndex,
      outcome: n.outcome,
      title: n.title,
      eventSlug: n.eventSlug,
      dSize: n.size - (p?.size ?? 0),
      dCost,
    });
  }
  return out;
}

/** 两次快照之间看得到的吃单和挂单金额。 */
export function visibleFills(
  db: DB,
  wallet: string,
  conditionId: string,
  outcomeIndex: number,
  fromTs: number,
  toTs: number,
): { takerUsd: number; makerUsd: number } {
  const w = wallet.toLowerCase();
  const cid = conditionId.toLowerCase();
  const engine = db
    .prepare(
      `SELECT f.dedup_key AS k, f.usd, f.taker FROM order_fills f
         JOIN orders o ON o.id = f.order_id
        WHERE o.wallet = ? AND lower(o.condition_id) = ? AND o.outcome_index = ?
          AND o.side = 'BUY' AND f.ts > ? AND f.ts <= ?`,
    )
    .all(w, cid, outcomeIndex, fromTs, toTs) as {
    k: string;
    usd: number;
    taker: number;
  }[];
  const seen = new Set<string>();
  let takerUsd = 0;
  let makerUsd = 0;
  for (const r of engine) {
    seen.add(r.k);
    if (r.taker === 1) takerUsd += r.usd;
    else makerUsd += r.usd;
  }
  // 告警行：created_at 是看到的时刻，比成交晚几秒到几分钟；按 created_at 放宽 10 分钟走索引，再按
  // 载荷里的成交时刻卡区间。
  const alerts = db
    .prepare(
      `SELECT a.dedup_key AS k,
              json_extract(a.payload, '$.size') * json_extract(a.payload, '$.price') AS usd
         FROM alerts a
        WHERE a.created_at > ? AND a.created_at <= ? AND +a.type IN ('large', 'smart')
          AND a.payload LIKE ? AND json_valid(a.payload)
          AND lower(json_extract(a.payload, '$.proxyWallet')) = ?
          AND lower(json_extract(a.payload, '$.conditionId')) = ?
          AND json_extract(a.payload, '$.outcomeIndex') = ?
          AND COALESCE(json_extract(a.payload, '$.side'), 'BUY') = 'BUY'
          AND json_extract(a.payload, '$.timestamp') > ?
          AND json_extract(a.payload, '$.timestamp') <= ?`,
    )
    .all(
      fromTs - 600,
      toTs + 600,
      `%${w}%`,
      w,
      cid,
      outcomeIndex,
      fromTs,
      toTs,
    ) as { k: string | null; usd: number | null }[];
  for (const a of alerts) {
    const k = a.k ?? "";
    if (k && seen.has(k)) continue;
    if (k) seen.add(k);
    takerUsd += a.usd ?? 0;
  }
  return { takerUsd, makerUsd };
}

/**
 * 快照循环在替换一个钱包之前调：上一次快照的行（prev，带上一次的时刻 prevAt）和这一次的（next）比，
 * 成本涨了 $10,000 以上的各写一行。上一次没有快照（prevAt 是 null）的钱包不比：第一次看到的仓位不知道
 * 是什么时候建的。返回写了几行。
 */
export function recordPositionBuilds(
  db: DB,
  wallet: string,
  prev: readonly PrevPosition[],
  prevAt: number | null,
  next: readonly NextPosition[],
  at: number,
): number {
  if (prevAt == null || !(at > prevAt)) return 0;
  const ins = db.prepare(
    `INSERT OR REPLACE INTO position_builds (wallet, condition_id, outcome_index, outcome, title,
       event_slug, prev_at, at, d_size, d_cost, taker_usd, maker_usd)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  let n = 0;
  for (const d of buildDeltas(prev, next)) {
    const v = visibleFills(
      db,
      wallet,
      d.conditionId,
      d.outcomeIndex,
      prevAt,
      at,
    );
    ins.run(
      wallet.toLowerCase(),
      d.conditionId,
      d.outcomeIndex,
      d.outcome,
      d.title,
      d.eventSlug,
      prevAt,
      at,
      d.dSize,
      d.dCost,
      v.takerUsd,
      v.makerUsd,
    );
    n++;
  }
  return n;
}

export function prunePositionBuilds(db: DB, nowSec: number): number {
  return db
    .prepare("DELETE FROM position_builds WHERE at < ?")
    .run(nowSec - POSITION_BUILD_RULES.keepDays * 86_400).changes;
}

export interface PositionBuild {
  wallet: string;
  conditionId: string;
  outcomeIndex: number;
  outcome: string | null;
  title: string | null;
  eventSlug: string | null;
  prevAt: number;
  at: number;
  dSize: number;
  dCost: number;
  takerUsd: number;
  makerUsd: number;
  /** 看得到的吃单不到成本增量的一半。 */
  passive: boolean;
}

interface BuildDbRow {
  wallet: string;
  condition_id: string;
  outcome_index: number;
  outcome: string | null;
  title: string | null;
  event_slug: string | null;
  prev_at: number;
  at: number;
  d_size: number;
  d_cost: number;
  taker_usd: number;
  maker_usd: number;
}

export const isPassive = (dCost: number, takerUsd: number): boolean =>
  takerUsd < dCost * POSITION_BUILD_RULES.passiveShare;

function fromDb(r: BuildDbRow): PositionBuild {
  return {
    wallet: r.wallet,
    conditionId: r.condition_id,
    outcomeIndex: r.outcome_index,
    outcome: r.outcome,
    title: r.title,
    eventSlug: r.event_slug,
    prevAt: r.prev_at,
    at: r.at,
    dSize: r.d_size,
    dCost: r.d_cost,
    takerUsd: r.taker_usd,
    makerUsd: r.maker_usd,
    passive: isPassive(r.d_cost, r.taker_usd),
  };
}

const COLS = `wallet, condition_id, outcome_index, outcome, title, event_slug, prev_at, at, d_size,
  d_cost, taker_usd, maker_usd`;

/** 钱包页那一行：近 90 天这个钱包的被动建仓，新的在前；没有就是空数组（页面不显示）。 */
export function walletPassiveBuilds(
  db: DB,
  wallet: string,
  nowSec: number,
): PositionBuild[] {
  const rows = db
    .prepare(
      `SELECT ${COLS} FROM position_builds WHERE wallet = ? AND at >= ?
        ORDER BY at DESC, d_cost DESC`,
    )
    .all(
      wallet.toLowerCase(),
      nowSec - POSITION_BUILD_RULES.walletDays * 86_400,
    ) as BuildDbRow[];
  return rows.map(fromDb).filter((b) => b.passive);
}

/** 钱包页那一行的接口（/api/wallet/{address}/passive-builds）。 */
export interface WalletPassiveBuilds {
  rows: PositionBuild[];
  rules: typeof POSITION_BUILD_RULES;
}

export interface PassiveBuildCard {
  since: number;
  /** 窗口里成本涨过门槛的次数（被动和不被动都算）。 */
  builds: number;
  passive: number;
  /** 被动的那几次，成本增量大的在前，最多 cardRows 行。 */
  rows: PositionBuild[];
  /** 被动的超过 cardRows 行，没列全。 */
  capped: boolean;
  rules: typeof POSITION_BUILD_RULES;
}

/** 管理页「合单校准」的被动建仓卡片：近 7 天。 */
export function loadPassiveBuildCard(db: DB, nowSec: number): PassiveBuildCard {
  const since = nowSec - POSITION_BUILD_RULES.cardDays * 86_400;
  const all = (
    db
      .prepare(
        `SELECT ${COLS} FROM position_builds WHERE at >= ? ORDER BY d_cost DESC, at DESC`,
      )
      .all(since) as BuildDbRow[]
  ).map(fromDb);
  const passive = all.filter((b) => b.passive);
  return {
    since,
    builds: all.length,
    passive: passive.length,
    rows: passive.slice(0, POSITION_BUILD_RULES.cardRows),
    capped: passive.length > POSITION_BUILD_RULES.cardRows,
    rules: POSITION_BUILD_RULES,
  };
}

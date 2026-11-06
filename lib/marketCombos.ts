import { comboPick, type ComboResult, type LegStatus } from "./comboFills";
import { COMBO_KEEP_DAYS, COMBO_MIN_USD } from "./comboRules";
import type { DB } from "./db";

// 市场卡「这个市场出现在哪些组合单里」(第二轮 U10,2026-11-06)。**零上游**:读组合单
// 雷达自己收的三张表(combo_fills 留 90 天、combos、combo_legs,lib/comboFills.ts),
// 按腿反查:有一条腿押在这个市场上的组合单,每个组合单一行,配上这条腿押的结果、
// 其余几条腿、收录到的买入(全中那边 / 反过来那边分开记)。
//
// 认腿:腿有真市场 id(活动接口给的)就按 condition id 认;只有持仓接口给的腿没有
// 真市场 id,退回按市场 slug 认。只算买入(与「最常被组合的市场」同一口径);只卖过
// 的组合单不列。只是展示,不进告警、信号和战绩。

/** 市场短名:gamma 的 slug 只有小写字母、数字和连字符(与 lib/eventView 的事件短名同一道闸)。 */
export const MARKET_SLUG_RE = /^[a-z0-9][a-z0-9-]{0,199}$/;

/** 站内路由的限流(与 04 未平仓量走势同一档:纯本地读,打开市场卡就读)。 */
export const MARKET_COMBOS_LIMITS = { perIp: 60, global: 600, cost: 1 };

/** 列表最多几行(按最近一笔买入排)。 */
export const MARKET_COMBOS_LIMIT = 20;
/** 每行预览几条其余的腿。 */
export const OTHER_LEGS_PREVIEW = 3;

export interface MarketComboSide {
  fills: number;
  usd: number;
  wallets: number;
  /** 这边赢了能拿的(股数之和,每股赔 $1)。 */
  payout: number;
}

export interface MarketComboLeg {
  question: string;
  outcome: string;
  status: LegStatus;
}

export interface MarketComboRow {
  comboId: string;
  /** 这个市场那条腿押的结果。 */
  outcome: string;
  legStatus: LegStatus;
  /** 最近一次查腿那一刻这条腿的价格。 */
  legPrice: number | null;
  legsTotal: number;
  /** 其余的腿,按腿的顺序,最多 OTHER_LEGS_PREVIEW 条。 */
  otherLegs: MarketComboLeg[];
  /** 没预览的其余腿条数。 */
  moreLegs: number;
  /** 组合单的结果(全中那边的角度);还没查过 = null。 */
  result: ComboResult | null;
  legsResolved: number | null;
  /** 买全中那边的。 */
  yes: MarketComboSide;
  /** 买反过来那边的(不全中就赔)。 */
  no: MarketComboSide;
  /** 不知道买的是哪边的买入(持仓接口没给出这个仓)。 */
  unknown: { fills: number; usd: number };
  firstTs: number;
  lastTs: number;
}

export interface MarketCombosOutcome {
  outcome: string;
  /** 押这个结果、有人买了全中那边的组合单个数。 */
  combos: number;
  usd: number;
  wallets: number;
}

export interface MarketCombos {
  conditionId: string;
  /** 有一条腿押在这个市场上、收录到买入的组合单个数(rows 只给前 MARKET_COMBOS_LIMIT 个)。 */
  combos: number;
  /** 这些组合单收录到的买入:笔数、钱包数、金额。 */
  fills: number;
  wallets: number;
  usd: number;
  firstTs: number | null;
  lastTs: number | null;
  /** 买全中那边的,按这个市场那条腿押的结果分。 */
  byOutcome: MarketCombosOutcome[];
  /** 买反过来那边的(押的是「不全中」,不是这个市场的哪个结果)。 */
  noSide: { combos: number; usd: number; wallets: number };
  rows: MarketComboRow[];
  /** 收录的买入里还没查到腿的笔数(查到后可能也有这个市场)。 */
  pendingLegs: number;
  rules: {
    keepDays: number;
    collectMinUsd: number;
    limit: number;
  };
}

interface LegRow {
  combo_id: string;
  leg_index: number;
  condition_id: string | null;
  outcome: string | null;
  question: string | null;
  slug: string | null;
  status: string | null;
  price: number | null;
}

interface ComboRow {
  combo_id: string;
  legs_total: number | null;
  yes_position_id: string | null;
  no_position_id: string | null;
  status: string | null;
  legs_resolved: number | null;
}

interface FillRow {
  combo_id: string;
  wallet: string;
  position_id: string;
  size: number;
  usd: number;
  ts: number;
}

const CHUNK = 400;

function inChunks<T>(
  db: DB,
  ids: string[],
  sql: (placeholders: string) => string,
): T[] {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += CHUNK) {
    const chunk = ids.slice(i, i + CHUNK);
    out.push(
      ...(db.prepare(sql(chunk.map(() => "?").join(","))).all(...chunk) as T[]),
    );
  }
  return out;
}

const emptySide = (): MarketComboSide & { set: Set<string> } => ({
  fills: 0,
  usd: 0,
  wallets: 0,
  payout: 0,
  set: new Set(),
});

/** 有一条腿押在这个市场上的组合单。只读本地库。 */
export function loadMarketCombos(
  db: DB,
  conditionId: string,
  opts: { slug?: string | null; limit?: number } = {},
): MarketCombos {
  const cid = conditionId.toLowerCase();
  const slug = opts.slug?.trim() || null;
  const limit = opts.limit ?? MARKET_COMBOS_LIMIT;

  const matchRows = db
    .prepare(
      `SELECT combo_id, leg_index, condition_id, slug FROM combo_legs
       WHERE condition_id = ?
       UNION ALL
       SELECT combo_id, leg_index, condition_id, slug FROM combo_legs
       WHERE condition_id IS NULL AND ? IS NOT NULL AND slug = ?
       ORDER BY combo_id, leg_index`,
    )
    .all(cid, slug, slug) as {
    combo_id: string;
    leg_index: number;
  }[];
  // 一个组合单只认第一条押在这个市场上的腿。
  const legOf = new Map<string, number>();
  for (const r of matchRows) {
    if (!legOf.has(r.combo_id)) legOf.set(r.combo_id, r.leg_index);
  }
  const ids = [...legOf.keys()];

  const pendingLegs = (
    db
      .prepare(
        `SELECT COUNT(*) AS n FROM combo_fills f
         LEFT JOIN combos c ON c.combo_id = f.combo_id
         WHERE f.side = 'BUY' AND c.fetched_at IS NULL`,
      )
      .get() as { n: number }
  ).n;

  const legs = inChunks<LegRow>(
    db,
    ids,
    (q) =>
      `SELECT combo_id, leg_index, condition_id, outcome, question, slug, status, price
       FROM combo_legs WHERE combo_id IN (${q}) ORDER BY combo_id, leg_index`,
  );
  const combos = new Map(
    inChunks<ComboRow>(
      db,
      ids,
      (q) =>
        `SELECT combo_id, legs_total, yes_position_id, no_position_id, status, legs_resolved
         FROM combos WHERE combo_id IN (${q})`,
    ).map((c) => [c.combo_id, c]),
  );
  const fills = inChunks<FillRow>(
    db,
    ids,
    (q) =>
      `SELECT combo_id, wallet, position_id, size, usd, ts
       FROM combo_fills WHERE side = 'BUY' AND combo_id IN (${q})`,
  );

  const legsBy = new Map<string, LegRow[]>();
  for (const l of legs) {
    const list = legsBy.get(l.combo_id) ?? [];
    list.push(l);
    legsBy.set(l.combo_id, list);
  }

  interface Acc {
    yes: ReturnType<typeof emptySide>;
    no: ReturnType<typeof emptySide>;
    unknown: { fills: number; usd: number };
    firstTs: number;
    lastTs: number;
  }
  const acc = new Map<string, Acc>();
  for (const f of fills) {
    const c = combos.get(f.combo_id);
    let a = acc.get(f.combo_id);
    if (!a) {
      a = {
        yes: emptySide(),
        no: emptySide(),
        unknown: { fills: 0, usd: 0 },
        firstTs: f.ts,
        lastTs: f.ts,
      };
      acc.set(f.combo_id, a);
    }
    a.firstTs = Math.min(a.firstTs, f.ts);
    a.lastTs = Math.max(a.lastTs, f.ts);
    const pick = comboPick(
      f.position_id,
      c?.yes_position_id ?? null,
      c?.no_position_id ?? null,
    );
    if (pick == null) {
      a.unknown.fills++;
      a.unknown.usd += f.usd;
      continue;
    }
    const s = pick === "yes" ? a.yes : a.no;
    s.fills++;
    s.usd += f.usd;
    s.payout += f.size;
    s.set.add(f.wallet);
  }

  const rows: MarketComboRow[] = [];
  const allWallets = new Set<string>();
  const outcomes = new Map<
    string,
    { combos: number; usd: number; wallets: Set<string> }
  >();
  const noSide = { combos: 0, usd: 0, wallets: new Set<string>() };
  let fillCount = 0;
  let usd = 0;
  for (const [comboId, a] of acc) {
    const list = legsBy.get(comboId) ?? [];
    const mine = list.find((l) => l.leg_index === legOf.get(comboId));
    if (!mine) continue;
    const c = combos.get(comboId);
    const outcome = (mine.outcome ?? "").trim();
    const others = list.filter((l) => l !== mine);
    const side = (s: ReturnType<typeof emptySide>): MarketComboSide => ({
      fills: s.fills,
      usd: s.usd,
      wallets: s.set.size,
      payout: s.payout,
    });
    rows.push({
      comboId,
      outcome,
      legStatus: (mine.status ?? "OPEN") as LegStatus,
      legPrice: mine.price,
      legsTotal: c?.legs_total ?? list.length,
      otherLegs: others.slice(0, OTHER_LEGS_PREVIEW).map((l) => ({
        question: l.question ?? "",
        outcome: l.outcome ?? "",
        status: (l.status ?? "OPEN") as LegStatus,
      })),
      moreLegs: Math.max(0, others.length - OTHER_LEGS_PREVIEW),
      result: (c?.status ?? null) as ComboResult | null,
      legsResolved: c?.legs_resolved ?? null,
      yes: side(a.yes),
      no: side(a.no),
      unknown: a.unknown,
      firstTs: a.firstTs,
      lastTs: a.lastTs,
    });
    fillCount += a.yes.fills + a.no.fills + a.unknown.fills;
    usd += a.yes.usd + a.no.usd + a.unknown.usd;
    if (a.yes.fills > 0) {
      const o = outcomes.get(outcome) ?? {
        combos: 0,
        usd: 0,
        wallets: new Set<string>(),
      };
      o.combos++;
      o.usd += a.yes.usd;
      for (const w of a.yes.set) o.wallets.add(w);
      outcomes.set(outcome, o);
    }
    if (a.no.fills > 0) {
      noSide.combos++;
      noSide.usd += a.no.usd;
      for (const w of a.no.set) noSide.wallets.add(w);
    }
  }
  // 不知道买的哪边的买入也是真钱包:钱包数要算上它们。
  const listed = new Set(rows.map((r) => r.comboId));
  for (const f of fills) {
    if (listed.has(f.combo_id)) allWallets.add(f.wallet);
  }
  rows.sort((a, b) => b.lastTs - a.lastTs || (a.comboId < b.comboId ? -1 : 1));

  return {
    conditionId: cid,
    combos: rows.length,
    fills: fillCount,
    wallets: allWallets.size,
    usd,
    firstTs: rows.length > 0 ? Math.min(...rows.map((r) => r.firstTs)) : null,
    lastTs: rows.length > 0 ? rows[0].lastTs : null,
    byOutcome: [...outcomes.entries()]
      .map(([outcome, o]) => ({
        outcome,
        combos: o.combos,
        usd: o.usd,
        wallets: o.wallets.size,
      }))
      .sort(
        (a, b) =>
          b.combos - a.combos ||
          b.usd - a.usd ||
          a.outcome.localeCompare(b.outcome),
      ),
    noSide: {
      combos: noSide.combos,
      usd: noSide.usd,
      wallets: noSide.wallets.size,
    },
    rows: rows.slice(0, limit),
    pendingLegs,
    rules: {
      keepDays: COMBO_KEEP_DAYS,
      collectMinUsd: COMBO_MIN_USD,
      limit,
    },
  };
}

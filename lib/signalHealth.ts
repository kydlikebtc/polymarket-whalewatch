import { getAlertConditions, type AlertConditions } from "./alertConditions";
import type { DB } from "./db";
import {
  ENTRY_PRICE_SQL,
  foldEscalations,
  gradeRows,
  SIDE_SQL,
  type GradedRow,
} from "./signalRecord";

// 信号健康度和阈值建议(2026-12-11,下一轮脑暴 W8)。
//
// 每一类告警(大额、聪明钱、共识、同批新钱包)按滚动 30 天看两样,和它自己前 90 天的基线比:
//   - 命中:按成交价调整的战绩(lib/signalRecord.ts gradeRows,和推送页脚同一个算法):命中数、
//     市场同价位预期、超额,共识的升级提醒并成一条;
//   - 1 小时 markout:告警之后 1 小时的价减告警时的价,按方向(买入是涨了多少,卖出是跌了多少),
//     单位是概率点(¢)。
// 判定(HEALTH_RULES,事先定好):
//   - 比市场差:近 30 天已结算的至少 minSettled 条,超额 ≤ −2 倍运气尺度(推送页脚「已超运气
//     范围」的反面);
//   - 比基线差:两段都至少 minSettled 条,每条的超额比基线低出 2 倍标准误以上;
//   - markout 比基线差:两段都至少 minMarkout 条,平均 markout 比基线低出 2 倍标准误以上。
//   任何一条成立就是「掉到基线以下」:/manage「阈值重推 → 信号健康度」标红,给运维出口推一条
//   通知(同一类只推一条,还没恢复的每 7 天提醒一次,恢复了推一条)。样本不够不判,也不改状态。
//
// 「阈值建议」卡只建议,不改任何配置:大额告警近 90 天已结算的按单笔金额分档、按价格分段,各档的
// 超额和 markout;最小金额以下几档、价格两头的段显著为负(超额 ≤ −2 倍运气尺度,至少 minSettled
// 条)才写一句「可以考虑把门槛提到 …」,不然写「不用动」。改不改是人看了再定。
//
// 只读本地的 alerts、alert_outcomes 和告警条件,零上游。状态存 config 的 signal_health_state。

export const HEALTH_TYPES = ["large", "smart", "consensus", "cohort"] as const;
export type HealthType = (typeof HEALTH_TYPES)[number];

export const HEALTH_RULES = {
  windowDays: 30,
  baselineDays: 90,
  minSettled: 30,
  minMarkout: 30,
  sigma: 2,
  renotifySec: 7 * 86_400,
  everySec: 6 * 3600,
  /** 阈值建议看近多少天。 */
  suggestDays: 90,
} as const;

export const HEALTH_STATE_KEY = "signal_health_state";
const RUN_KEY = "signal_health_run";

/** 一段时间里一类告警的读数。 */
export interface HealthWindow {
  /** 已结算、有胜负的(共识的升级提醒并成一条)。 */
  settled: number;
  wins: number;
  /** 市场同价位预期命中数。 */
  implied: number;
  excess: number;
  /** 命中数在「市场定价是对的」假设下的标准差。 */
  sd: number;
  /** 有 1 小时价的(同样并掉升级提醒)。 */
  markoutN: number;
  /** 平均 1 小时 markout,概率点(0.03 = 3¢);没有是 null。 */
  markout: number | null;
  /** markout 的样本标准差;不到两条是 null。 */
  markoutSd: number | null;
}

export type HealthReason = "vsMarket" | "excess" | "markout";
export type HealthVerdict = "ok" | "below" | "thin" | "noBaseline";

export interface TypeHealth {
  type: HealthType;
  current: HealthWindow;
  baseline: HealthWindow;
  verdict: HealthVerdict;
  reasons: HealthReason[];
}

/** 读进来的一行。 */
export interface HealthRow {
  type: string;
  createdAt: number;
  price: number | null;
  side: string | null;
  foldKey: string | null;
  /** 1 赢 0 输;没结算或五五开是 null。 */
  won: number | null;
  price1h: number | null;
  /** 单笔金额(大额、聪明钱才有)。 */
  usd: number | null;
}

const finite = (x: unknown): x is number =>
  typeof x === "number" && Number.isFinite(x);

/** 按方向的 1 小时 markout(概率点);价格不全是 null。 */
export function markoutOf(r: HealthRow): number | null {
  if (!finite(r.price) || !finite(r.price1h)) return null;
  if (!(r.price > 0 && r.price < 1) || !(r.price1h >= 0 && r.price1h <= 1)) {
    return null;
  }
  return r.side === "SELL" ? r.price - r.price1h : r.price1h - r.price;
}

/** 一段时间的读数。纯函数。 */
export function windowOf(rows: readonly HealthRow[]): HealthWindow {
  const graded = gradeRows(
    rows
      .filter((r) => r.won === 0 || r.won === 1)
      .map((r) => ({
        won: r.won as number,
        price: r.price,
        side: r.side,
        foldKey: r.foldKey,
        createdAt: r.createdAt,
      })),
  );
  // markout 也并掉升级提醒:共识升一级就多一行,同一个信号不该算几遍。
  const marked = foldEscalations(
    rows
      .map((r) => ({ r, m: markoutOf(r) }))
      .filter((x): x is { r: HealthRow; m: number } => x.m != null)
      .map((x): GradedRow & { m: number } => ({
        won: 0,
        price: x.r.price,
        foldKey: x.r.foldKey,
        createdAt: x.r.createdAt,
        m: x.m,
      })),
  ).map((x) => x.m);
  const n = marked.length;
  const mean = n > 0 ? marked.reduce((a, b) => a + b, 0) / n : null;
  const sd =
    n > 1 && mean != null
      ? Math.sqrt(marked.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1))
      : null;
  return {
    settled: graded.settled,
    wins: graded.wins,
    implied: graded.implied,
    excess: graded.excess,
    sd: graded.sd,
    markoutN: n,
    markout: mean,
    markoutSd: sd,
  };
}

/** 一类告警的判定。纯函数。 */
export function judgeHealth(
  current: HealthWindow,
  baseline: HealthWindow,
): { verdict: HealthVerdict; reasons: HealthReason[] } {
  const R = HEALTH_RULES;
  const reasons: HealthReason[] = [];
  const curGraded = current.settled >= R.minSettled;
  const baseGraded = baseline.settled >= R.minSettled;
  const curMarked = current.markoutN >= R.minMarkout && current.markout != null;
  const baseMarked =
    baseline.markoutN >= R.minMarkout && baseline.markout != null;
  if (curGraded && current.sd > 0 && current.excess <= -R.sigma * current.sd) {
    reasons.push("vsMarket");
  }
  if (curGraded && baseGraded) {
    const diff =
      current.excess / current.settled - baseline.excess / baseline.settled;
    const se = Math.sqrt(
      (current.sd / current.settled) ** 2 +
        (baseline.sd / baseline.settled) ** 2,
    );
    if (se > 0 && diff < -R.sigma * se) reasons.push("excess");
  }
  if (curMarked && baseMarked) {
    const diff = (current.markout as number) - (baseline.markout as number);
    const se = Math.sqrt(
      (current.markoutSd ?? 0) ** 2 / current.markoutN +
        (baseline.markoutSd ?? 0) ** 2 / baseline.markoutN,
    );
    if (se > 0 && diff < -R.sigma * se) reasons.push("markout");
  }
  if (reasons.length > 0) return { verdict: "below", reasons };
  if (!curGraded && !curMarked) return { verdict: "thin", reasons };
  if (!baseGraded && !baseMarked) return { verdict: "noBaseline", reasons };
  return { verdict: "ok", reasons };
}

/** 各类告警的健康度。纯函数:rows 是近 windowDays + baselineDays 天的行。 */
export function computeHealth(
  rows: readonly HealthRow[],
  nowSec: number,
): TypeHealth[] {
  const R = HEALTH_RULES;
  const cut = nowSec - R.windowDays * 86_400;
  const start = cut - R.baselineDays * 86_400;
  return HEALTH_TYPES.map((type) => {
    const mine = rows.filter((r) => r.type === type);
    const current = windowOf(
      mine.filter((r) => r.createdAt >= cut && r.createdAt <= nowSec),
    );
    const baseline = windowOf(
      mine.filter((r) => r.createdAt >= start && r.createdAt < cut),
    );
    return { type, current, baseline, ...judgeHealth(current, baseline) };
  });
}

// ---------------------------------------------------------------- 阈值建议

/** 单笔金额分档(美元,下限含)和价格分段(下限含,最后一段含 1)。 */
export const SIZE_EDGES = [
  0, 10_000, 25_000, 50_000, 100_000, 250_000,
] as const;
export const PRICE_EDGES = [0, 0.2, 0.5, 0.8, 0.95] as const;

export interface Bucket {
  /** 下限、上限(上限 null = 不封顶)。 */
  lo: number;
  hi: number | null;
  n: number;
  excess: number;
  sd: number;
  /** 超额 ÷ 运气尺度;不到两条或 sd 是 0 时是 null。 */
  z: number | null;
  markout: number | null;
  /** 显著为负(至少 minSettled 条、超额 ≤ −2 倍运气尺度)。 */
  weak: boolean;
}

export interface ThresholdSuggestion {
  days: number;
  conditions: Pick<AlertConditions, "minUsd" | "minPrice" | "maxPrice">;
  /** 近 days 天已结算的大额告警条数。 */
  settled: number;
  size: Bucket[];
  price: Bucket[];
  /** 建议的最小金额;不用动是 null。 */
  minUsd: number | null;
  /** 建议的价格下限、上限;不用动是 null。 */
  minPrice: number | null;
  maxPrice: number | null;
  /** 价格中间某一段偏弱(门槛管不到,只是提一句)。 */
  weakMiddle: { lo: number; hi: number | null }[];
}

function bucketOf(
  rows: readonly HealthRow[],
  lo: number,
  hi: number | null,
): Bucket {
  const w = windowOf(rows);
  const z = w.settled > 1 && w.sd > 0 ? w.excess / w.sd : null;
  return {
    lo,
    hi,
    n: w.settled,
    excess: w.excess,
    sd: w.sd,
    z,
    markout: w.markout,
    weak:
      w.settled >= HEALTH_RULES.minSettled &&
      z != null &&
      z <= -HEALTH_RULES.sigma,
  };
}

/** 按 edges 分档:下限含、上限不含,最后一档不封顶。没有行的档不列。 */
function split(
  rows: readonly HealthRow[],
  edges: readonly number[],
  key: (r: HealthRow) => number | null,
): Bucket[] {
  const out: Bucket[] = [];
  for (let i = 0; i < edges.length; i++) {
    const lo = edges[i];
    const hi = i + 1 < edges.length ? edges[i + 1] : null;
    const inside = rows.filter((r) => {
      const v = key(r);
      return v != null && v >= lo && (hi == null || v < hi);
    });
    if (inside.length === 0) continue;
    out.push(bucketOf(inside, lo, hi));
  }
  return out;
}

/** 大额告警的阈值建议。纯函数:rows 是近 suggestDays 天的大额告警行。 */
export function suggestThresholds(
  rows: readonly HealthRow[],
  conditions: AlertConditions,
): ThresholdSuggestion {
  const large = rows.filter((r) => r.type === "large");
  const size = split(large, SIZE_EDGES, (r) => r.usd);
  const price = split(large, PRICE_EDGES, (r) =>
    finite(r.price) ? r.price : null,
  );
  // 最小金额:从最低一档往上,连着显著为负的几档都可以不要;碰到一档不是,就停。
  let minUsd: number | null = null;
  for (const b of size) {
    if (!b.weak || b.hi == null) break;
    minUsd = b.hi;
  }
  if (minUsd != null && minUsd <= conditions.minUsd) minUsd = null;
  // 价格两头:最低一段、最高一段显著为负才建议;中间的只提一句。
  let minPrice: number | null = null;
  let maxPrice: number | null = null;
  const weakMiddle: { lo: number; hi: number | null }[] = [];
  price.forEach((b, i) => {
    if (!b.weak) return;
    if (i === 0 && b.hi != null) minPrice = b.hi;
    else if (i === price.length - 1 && b.hi == null) maxPrice = b.lo;
    else weakMiddle.push({ lo: b.lo, hi: b.hi });
  });
  if (
    minPrice != null &&
    conditions.minPrice != null &&
    conditions.minPrice >= minPrice
  ) {
    minPrice = null;
  }
  if (
    maxPrice != null &&
    conditions.maxPrice != null &&
    conditions.maxPrice <= maxPrice
  ) {
    maxPrice = null;
  }
  return {
    days: HEALTH_RULES.suggestDays,
    conditions: {
      minUsd: conditions.minUsd,
      minPrice: conditions.minPrice,
      maxPrice: conditions.maxPrice,
    },
    settled: size.reduce((s, b) => s + b.n, 0),
    size,
    price,
    minUsd,
    minPrice,
    maxPrice,
    weakMiddle,
  };
}

// ---------------------------------------------------------------- 读本地

const FOLD_KEY_SQL = `CASE WHEN a.type = 'consensus'
    THEN json_extract(a.payload, '$.conditionId') || '|' || json_extract(a.payload, '$.outcome')
    ELSE NULL END`;

/** `+a.type` 让 SQLite 走 created_at 的索引(和可跟性报告同一个写法)。 */
export const HEALTH_ROWS_SQL = `SELECT a.type, a.created_at AS createdAt,
          ${ENTRY_PRICE_SQL} AS price, ${SIDE_SQL} AS side, ${FOLD_KEY_SQL} AS foldKey,
          CASE WHEN a.type IN ('large', 'smart')
               THEN json_extract(a.payload, '$.size') * json_extract(a.payload, '$.price')
          END AS usd,
          o.won, o.price_1h AS price1h
     FROM alerts a
     JOIN alert_outcomes o ON o.alert_id = a.id
    WHERE a.created_at >= ? AND a.created_at <= ?
      AND +a.type IN (${HEALTH_TYPES.map((t) => `'${t}'`).join(", ")})
    ORDER BY a.created_at ASC, a.id ASC`;

export function readHealthRows(db: DB, sinceSec: number, nowSec: number) {
  const raw = db.prepare(HEALTH_ROWS_SQL).all(sinceSec, nowSec) as {
    type: string;
    createdAt: number;
    price: unknown;
    side: unknown;
    foldKey: unknown;
    usd: unknown;
    won: unknown;
    price1h: unknown;
  }[];
  return raw.map(
    (r): HealthRow => ({
      type: r.type,
      createdAt: r.createdAt,
      price: finite(r.price) ? r.price : null,
      side: typeof r.side === "string" ? r.side : null,
      foldKey: typeof r.foldKey === "string" ? r.foldKey : null,
      won: r.won === 0 || r.won === 1 ? r.won : null,
      price1h: finite(r.price1h) ? r.price1h : null,
      usd: finite(r.usd) ? r.usd : null,
    }),
  );
}

// ---------------------------------------------------------------- 状态和通知

export interface HealthEntry {
  /** 第一次判成掉到基线以下的时刻。 */
  since: number;
  /** 上一次推通知的时刻;没有运维出口时是 null。 */
  notifiedAt: number | null;
  reasons: HealthReason[];
}
export type HealthState = Partial<Record<HealthType, HealthEntry>>;

export function readHealthState(db: DB): HealthState {
  const row = db
    .prepare("SELECT value FROM config WHERE key = ?")
    .get(HEALTH_STATE_KEY) as { value: string } | undefined;
  if (!row) return {};
  try {
    const v = JSON.parse(row.value) as unknown;
    return v && typeof v === "object" ? (v as HealthState) : {};
  } catch {
    return {};
  }
}

export interface HealthPlan {
  next: HealthState;
  /** 这一轮要推的:新掉下去的或到了再提醒的,和恢复了的。 */
  failing: HealthType[];
  recovered: HealthType[];
}

/** 和上一轮的状态比,这一轮推什么。纯函数。 */
export function planHealthAlerts(
  health: readonly TypeHealth[],
  prev: HealthState,
  nowSec: number,
  canSend: boolean,
): HealthPlan {
  const next: HealthState = { ...prev };
  const failing: HealthType[] = [];
  const recovered: HealthType[] = [];
  for (const h of health) {
    const was = prev[h.type];
    if (h.verdict === "below") {
      const due =
        !was ||
        (was.notifiedAt == null && canSend) ||
        (was.notifiedAt != null &&
          nowSec - was.notifiedAt >= HEALTH_RULES.renotifySec);
      next[h.type] = {
        since: was?.since ?? nowSec,
        notifiedAt: due && canSend ? nowSec : (was?.notifiedAt ?? null),
        reasons: h.reasons,
      };
      if (due && canSend) failing.push(h.type);
    } else if (h.verdict === "ok" && was) {
      delete next[h.type];
      if (canSend && was.notifiedAt != null) recovered.push(h.type);
    }
    // 样本不够、没有基线:不改状态,不推。
  }
  return { next, failing, recovered };
}

const TYPE_LABEL: Record<HealthType, string> = {
  large: "大额",
  smart: "聪明钱",
  consensus: "共识",
  cohort: "同批新钱包",
};
export const healthTypeLabel = (t: HealthType): string => TYPE_LABEL[t];

const REASON_TEXT: Record<HealthReason, string> = {
  vsMarket: "比市场同价位预期差出 2 倍运气尺度以上",
  excess: "每条的超额比前 90 天低出 2 倍标准误以上",
  markout: "1 小时 markout 比前 90 天低出 2 倍标准误以上",
};
export const healthReasonText = (r: HealthReason): string => REASON_TEXT[r];

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
const cents = (x: number | null) =>
  x == null ? "—" : `${x >= 0 ? "+" : "−"}${Math.abs(x * 100).toFixed(1)}¢`;

/** 一类告警的一行读数(通知和 /manage 共用)。 */
export function healthLine(h: TypeHealth): string {
  const c = h.current;
  const b = h.baseline;
  const hit =
    c.settled > 0
      ? `近 30 天 ${c.wins}/${c.settled} 中(市场预期 ${c.implied.toFixed(1)},每条超额 ${pct(c.excess / c.settled)})`
      : "近 30 天没有已结算的";
  const base =
    b.settled > 0
      ? `前 90 天每条超额 ${pct(b.excess / b.settled)}`
      : "前 90 天没有已结算的";
  return `${hit};${base};1 小时 markout ${cents(c.markout)} vs ${cents(b.markout)}`;
}

export function failingText(health: readonly TypeHealth[]): string {
  const lines = health.map(
    (h) =>
      `· ${healthTypeLabel(h.type)}:${h.reasons.map(healthReasonText).join(";")}。${healthLine(h)}`,
  );
  return [
    "📉 信号健康度:有告警类型掉到基线以下",
    ...lines,
    "只是提醒,没有改任何门槛。详情在 /manage「阈值重推 → 信号健康度」,那里也有阈值建议。",
  ].join("\n");
}

export function recoveredText(types: readonly HealthType[]): string {
  return `✅ 信号健康度:${types.map(healthTypeLabel).join("、")}回到基线附近了。`;
}

export interface HealthRun {
  at: number;
  ms: number;
  below: HealthType[];
  sent: number;
}

export function readHealthRun(db: DB): HealthRun | null {
  const row = db
    .prepare("SELECT value FROM config WHERE key = ?")
    .get(RUN_KEY) as { value: string } | undefined;
  if (!row) return null;
  try {
    return JSON.parse(row.value) as HealthRun;
  } catch {
    return null;
  }
}

/** 页面和接口读的一整份:各类的健康度、阈值建议、状态、上一次引擎判定的时刻。 */
export interface SignalHealthReport {
  nowSec: number;
  rules: typeof HEALTH_RULES;
  health: TypeHealth[];
  suggestion: ThresholdSuggestion;
  state: HealthState;
  run: HealthRun | null;
}

export function loadSignalHealth(db: DB, nowSec: number): SignalHealthReport {
  const R = HEALTH_RULES;
  const since =
    nowSec - Math.max(R.windowDays + R.baselineDays, R.suggestDays) * 86_400;
  const rows = readHealthRows(db, since, nowSec);
  const suggestFrom = nowSec - R.suggestDays * 86_400;
  return {
    nowSec,
    rules: R,
    health: computeHealth(rows, nowSec),
    suggestion: suggestThresholds(
      rows.filter((r) => r.createdAt >= suggestFrom),
      getAlertConditions(db),
    ),
    state: readHealthState(db),
    run: readHealthRun(db),
  };
}

/**
 * 引擎每 30 分钟问一次:离上一次满 6 小时才真判;判完和上一轮的状态比,推该推的。send 不给(没有
 * 运维出口)时照样记状态,「通知过」留空,以后配上了出口会补推。null = 还没到点。
 */
export async function maybeRunSignalHealth(
  db: DB,
  send: ((text: string) => unknown) | null | undefined,
  nowSec: number,
): Promise<HealthRun | null> {
  const last = readHealthRun(db);
  if (last && nowSec - last.at < HEALTH_RULES.everySec - 5 * 60) return null;
  const t0 = performance.now();
  const R = HEALTH_RULES;
  const rows = readHealthRows(
    db,
    nowSec - (R.windowDays + R.baselineDays) * 86_400,
    nowSec,
  );
  const health = computeHealth(rows, nowSec);
  const prev = readHealthState(db);
  const plan = planHealthAlerts(health, prev, nowSec, !!send);
  let sent = 0;
  if (send) {
    if (plan.failing.length > 0) {
      try {
        await send(
          failingText(health.filter((h) => plan.failing.includes(h.type))),
        );
        sent++;
      } catch (e) {
        // 没推出去:「通知过」退回上一轮的样子,下一轮再推。
        console.warn("[signalHealth] send failed", e);
        for (const t of plan.failing) {
          const entry = plan.next[t];
          if (entry) entry.notifiedAt = prev[t]?.notifiedAt ?? null;
        }
      }
    }
    if (plan.recovered.length > 0) {
      try {
        await send(recoveredText(plan.recovered));
        sent++;
      } catch (e) {
        console.warn("[signalHealth] send failed", e);
      }
    }
  }
  const run: HealthRun = {
    at: nowSec,
    ms: Math.round(performance.now() - t0),
    below: health.filter((h) => h.verdict === "below").map((h) => h.type),
    sent,
  };
  const put = db.prepare(
    "INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)",
  );
  db.transaction(() => {
    put.run(HEALTH_STATE_KEY, JSON.stringify(plan.next));
    put.run(RUN_KEY, JSON.stringify(run));
  })();
  return run;
}

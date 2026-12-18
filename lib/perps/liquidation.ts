import type { DB } from "../db";

// 永续估算清算价和清算地图（Y9，T31，2026-12-18）。全部本地，零上游；只估算，不是上游给的清算价。
//
// 公式（计划原文 + 阶段 4 细化）：
// - 最高杠杆：品种的 risk_tiers 里，lower_bound 不超过这个仓位名义价值的最高一档的 max_leverage；没有分档用品种的
//   max_leverage；都读不到按 20 倍。
// - 维持保证金率 = 0.5 ÷ 最高杠杆。
// - 多头估算清算价 = 开仓价 × (1 − 1/杠杆 + 维持保证金率)；空头 = 开仓价 × (1 + 1/杠杆 − 维持保证金率)。
//   杠杆是仓位自己的杠杆（上游仓位榜给的）；读不到的仓位不进地图，页面写「有 N 个仓位读不到杠杆，未计入」。
// - 地图以标记价为中心，每 0.5% 一档，上下各 30 档；每档是估算清算价落在这一档的名义价值，多空分开。旁边列出离
//   清算价 5% 以内、名义价值最大的 20 个仓位。只包含每个品种的前 1,000 仓（上游只给这么多）。

export const LIQ_DEFAULT_MAX_LEV = 20;
export const LIQ_MMR_NUMERATOR = 0.5;
export const LIQ_BIN = 0.005;
export const LIQ_BINS_EACH_SIDE = 30;
export const LIQ_NEAR = 0.05;
export const LIQ_NEAR_N = 20;

export interface RiskTier {
  lowerBound: number;
  maxLeverage: number;
}

/** perps_instruments.risk_tiers（JSON）→ 按 lowerBound 从小到大；坏的当没有。 */
export function parseRiskTiers(raw: string | null | undefined): RiskTier[] {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw) as unknown;
    if (!Array.isArray(v)) return [];
    return v
      .filter(
        (t): t is RiskTier =>
          !!t &&
          typeof t === "object" &&
          Number.isFinite((t as RiskTier).lowerBound) &&
          Number.isFinite((t as RiskTier).maxLeverage) &&
          (t as RiskTier).maxLeverage > 0,
      )
      .sort((a, b) => a.lowerBound - b.lowerBound);
  } catch {
    return [];
  }
}

export type MaxLevSource = "tier" | "instrument" | "default";

/** 这个名义价值适用的最高杠杆和它从哪来。 */
export function maxLeverageFor(
  notional: number | null,
  tiers: readonly RiskTier[],
  instrumentMax: number | null,
): { maxLeverage: number; source: MaxLevSource } {
  if (tiers.length && notional != null && Number.isFinite(notional)) {
    let pick: RiskTier | null = null;
    for (const t of tiers) if (t.lowerBound <= notional) pick = t;
    if (pick) return { maxLeverage: pick.maxLeverage, source: "tier" };
  }
  if (instrumentMax != null && instrumentMax > 0)
    return { maxLeverage: instrumentMax, source: "instrument" };
  return { maxLeverage: LIQ_DEFAULT_MAX_LEV, source: "default" };
}

/** 估算清算价；杠杆、开仓价读不到或者算出来不是正数是 null。 */
export function liquidationPrice(
  side: "long" | "short",
  entry: number | null,
  leverage: number | null,
  maxLeverage: number,
): number | null {
  if (entry == null || !(entry > 0)) return null;
  if (leverage == null || !(leverage > 0)) return null;
  const mmr = LIQ_MMR_NUMERATOR / maxLeverage;
  const p =
    side === "long"
      ? entry * (1 - 1 / leverage + mmr)
      : entry * (1 + 1 / leverage - mmr);
  return Number.isFinite(p) && p > 0 ? p : null;
}

export interface LiqInstrument {
  maxLeverage: number | null;
  riskTiers: readonly RiskTier[];
}

export interface LiqPosition {
  account: string;
  side: "long" | "short";
  size: number | null;
  entryPrice: number | null;
  notional: number | null;
  leverage: number | null;
}

/** 一个仓位的估算清算价（用它自己的名义价值找分档）。 */
export function estimateLiquidation(
  p: Pick<LiqPosition, "side" | "entryPrice" | "notional" | "leverage">,
  inst: LiqInstrument,
): number | null {
  const { maxLeverage } = maxLeverageFor(
    p.notional,
    inst.riskTiers,
    inst.maxLeverage,
  );
  return liquidationPrice(p.side, p.entryPrice, p.leverage, maxLeverage);
}

export interface LiqBin {
  /** 相对标记价的下沿和上沿（−0.15 … +0.15）。 */
  lo: number;
  hi: number;
  longUsd: number;
  shortUsd: number;
}

export interface LiqNearRow extends LiqPosition {
  liqPrice: number;
  /** (清算价 − 标记价) ÷ 标记价；多头是负的，空头是正的。 */
  distance: number;
}

export interface LiqMap {
  mark: number;
  bins: LiqBin[];
  /** 进了地图的仓位数和名义价值。 */
  counted: number;
  countedUsd: number;
  /** 读不到杠杆的仓位数（不进地图）。 */
  noLeverage: number;
  /** 读不到开仓价的仓位数（不进地图）。 */
  noEntry: number;
  /** 算出来了，但在 ±15% 以外的。 */
  outside: number;
  outsideUsd: number;
  /** 离清算价 5% 以内、名义价值最大的 20 个。 */
  near: LiqNearRow[];
  /** 品种的最高杠杆从哪来（用来写说明）：没有分档、也没有品种最高杠杆时是 default。 */
  maxLevSource: "tier" | "instrument" | "default";
}

/** 一个品种的清算地图。标记价读不到是 null。 */
export function buildLiqMap(
  positions: readonly LiqPosition[],
  inst: LiqInstrument,
  mark: number | null,
): LiqMap | null {
  if (mark == null || !(mark > 0)) return null;
  const n = LIQ_BINS_EACH_SIDE * 2;
  const bins: LiqBin[] = Array.from({ length: n }, (_, i) => ({
    lo: (i - LIQ_BINS_EACH_SIDE) * LIQ_BIN,
    hi: (i - LIQ_BINS_EACH_SIDE + 1) * LIQ_BIN,
    longUsd: 0,
    shortUsd: 0,
  }));
  const out: LiqMap = {
    mark,
    bins,
    counted: 0,
    countedUsd: 0,
    noLeverage: 0,
    noEntry: 0,
    outside: 0,
    outsideUsd: 0,
    near: [],
    maxLevSource: inst.riskTiers.length
      ? "tier"
      : inst.maxLeverage != null && inst.maxLeverage > 0
        ? "instrument"
        : "default",
  };
  const near: LiqNearRow[] = [];
  for (const p of positions) {
    if (p.leverage == null || !(p.leverage > 0)) {
      out.noLeverage++;
      continue;
    }
    if (p.entryPrice == null || !(p.entryPrice > 0)) {
      out.noEntry++;
      continue;
    }
    const liq = estimateLiquidation(p, inst);
    if (liq == null) {
      out.outside++;
      out.outsideUsd += p.notional ?? 0;
      continue;
    }
    const d = (liq - mark) / mark;
    const usd = p.notional ?? 0;
    const i = Math.floor(d / LIQ_BIN + 1e-9) + LIQ_BINS_EACH_SIDE;
    if (i < 0 || i >= n) {
      out.outside++;
      out.outsideUsd += usd;
    } else {
      if (p.side === "long") bins[i].longUsd += usd;
      else bins[i].shortUsd += usd;
      out.counted++;
      out.countedUsd += usd;
    }
    if (Math.abs(d) <= LIQ_NEAR + 1e-12)
      near.push({ ...p, liqPrice: liq, distance: d });
  }
  out.near = near
    .sort(
      (a, b) =>
        (b.notional ?? 0) - (a.notional ?? 0) ||
        a.account.localeCompare(b.account),
    )
    .slice(0, LIQ_NEAR_N);
  return out;
}

/** 读最近一轮某个品种的全部仓位（最多 1,000），出地图。 */
export function readLiqMap(
  db: DB,
  instrumentId: number,
  round: number | null,
  inst: LiqInstrument,
  mark: number | null,
): LiqMap | null {
  if (round == null) return null;
  const rows = db
    .prepare(
      `SELECT account, side, size, entry_price, notional, leverage FROM perps_positions
       WHERE round = ? AND instrument_id = ? AND side IN ('long', 'short')`,
    )
    .all(round, instrumentId) as {
    account: string;
    side: "long" | "short";
    size: number | null;
    entry_price: number | null;
    notional: number | null;
    leverage: number | null;
  }[];
  if (!rows.length) return null;
  return buildLiqMap(
    rows.map((r) => ({
      account: r.account,
      side: r.side,
      size: r.size,
      entryPrice: r.entry_price,
      notional: r.notional,
      leverage: r.leverage,
    })),
    inst,
    mark,
  );
}

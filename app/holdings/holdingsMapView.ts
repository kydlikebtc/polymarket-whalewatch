import type { Tone } from "../format";
import { heatTone } from "../home/overviewView";

// 聪明钱仓位地图(图表化 V24,./HoldingsMap.tsx)的上色和格式。纯函数,有测试。
//
// 颜色是浮盈亏 %:现值 ÷ 成本 − 1(和下面表里「浮盈亏」同一个成本口径,不含手续费)。
// 上色沿用热力图:绿赚红亏,按平方根变深,到 ±50% 封顶;±1% 以内算持平;成本是 0 的
// 没有读数,灰的。

export type MapGrouping = "cat" | "wallet";

/** 颜色封顶的浮盈亏(±50%)。 */
export const MAP_PCT_CAP = 0.5;
/** 持平的死区(±1%)。 */
export const MAP_PCT_FLAT = 0.01;

/** 浮盈亏 %;成本不是正数时没有读数。 */
export function pnlPct(x: {
  costUsd: number;
  unrealizedUsd: number;
}): number | null {
  return x.costUsd > 0 ? x.unrealizedUsd / x.costUsd : null;
}

export function mapTone(pct: number | null): { tone: Tone; pct: number } {
  return heatTone(pct, MAP_PCT_CAP, MAP_PCT_FLAT);
}

/** 块里那个数:+12%、−8%、0%;没有读数是「—」。 */
export function pctText(pct: number | null): string {
  if (pct == null || !Number.isFinite(pct)) return "—";
  const v = Math.round(pct * 100);
  if (v === 0) return "0%";
  return v > 0 ? `+${v}%` : `−${-v}%`;
}

/** 块里的名字:市场名太长就截短,后面接押的那一边。 */
export function tileLabel(title: string, outcome: string, max = 28): string {
  const name = title.length > max ? `${title.slice(0, max - 1)}…` : title;
  return outcome ? `${name} · ${outcome}` : name;
}

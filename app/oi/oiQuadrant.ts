import type { OiReading } from "../../lib/oiRules";
import type { OiMove } from "./oiView";

// 未平仓量页的四象限(图表化 V12,2026-11-13)的模型:纯函数,有测试。下面那张表里的市场,
// 横轴是这一段第一个结果的价格变化(¢),纵轴是未平仓量变化(%),面积是这一段的成交;两根轴
// 都是对称对数(零附近线性),范围对零对称,四个象限的读法才落在四个角上。

/** 最多画几个市场(这一段成交最大的);窄屏少一半。 */
export const QUAD_CAP = 60;
export const QUAD_CAP_NARROW = 30;
/** 卡片比这窄按窄屏画。 */
export const QUAD_NARROW_PX = 480;
/** 直接写名字的泡泡:成交最大的几个。 */
export const QUAD_LABELS = 3;
/** 名字最多写几个字。 */
export const QUAD_LABEL_CHARS = 22;
/** 两根轴零附近线性那一段的宽度:价格 ±1¢,未平仓量 ±10%。 */
export const QUAD_X_C = 1;
export const QUAD_Y_C = 10;

export interface QuadPick {
  move: OiMove;
  /** 价格变化(¢,一位小数)。 */
  x: number;
  /** 未平仓量变化(%,一位小数)。 */
  y: number;
  /** 这一段的成交(美元)。 */
  size: number;
}

export interface QuadModel {
  drawn: QuadPick[];
  /** 能画(价格变化、未平仓量变化、成交三样都有)的市场数。 */
  eligible: number;
  /** 缺一样、没画的市场数。 */
  missing: number;
}

const r1 = (v: number): number => Math.round(v * 10) / 10;

/** 三样都有的市场按这一段的成交从大到小取前 cap 个。 */
export function pickQuadrant(
  moves: readonly OiMove[],
  cap: number = QUAD_CAP,
): QuadModel {
  const ok: QuadPick[] = [];
  for (const m of moves) {
    if (m.dPrice == null || m.pct == null || m.vol == null || !(m.vol > 0))
      continue;
    ok.push({
      move: m,
      x: r1(m.dPrice * 100),
      y: r1(m.pct * 100),
      size: m.vol,
    });
  }
  ok.sort(
    (a, b) =>
      b.size - a.size ||
      a.move.row.conditionId.localeCompare(b.move.row.conditionId),
  );
  return {
    drawn: ok.slice(0, Math.max(0, cap)),
    eligible: ok.length,
    missing: moves.length - ok.length,
  };
}

/**
 * 对零对称的轴范围:最远的那个点在对称对数下再往外留 8%,至少 2c(全是零点几的变动时,
 * 线性那一段也要撑开)。
 */
export function quadBound(values: readonly number[], c: number): number {
  let m = 0;
  for (const v of values) if (Number.isFinite(v)) m = Math.max(m, Math.abs(v));
  const t = Math.log10(1 + m / c) * 1.08;
  const b = c * (10 ** t - 1);
  return Math.max(2 * c, Number(b.toPrecision(3)));
}

/** 泡泡的颜色跟着表里的读法:新钱进场、资金撤出用两个系列色,其余灰。 */
export function readingColor(r: OiReading | null): string {
  if (r === "new_money") return "var(--ww-series-1)";
  if (r === "outflow") return "var(--ww-series-2)";
  return "var(--ww-series-other)";
}

/** 直接写在泡泡旁边的名字:太长截断。 */
export function shortTitle(s: string, max: number = QUAD_LABEL_CHARS): string {
  const chars = [...s];
  return chars.length <= max ? s : `${chars.slice(0, max - 1).join("")}…`;
}

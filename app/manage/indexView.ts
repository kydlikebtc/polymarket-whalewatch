// 「指数」卡的格子文字（Y27，T16）。纯函数，测试在 indexView.test.ts。
import type { IndexUnit } from "../../lib/indexLabels";

export interface IndexValueStyle {
  unit: IndexUnit;
  /** 金额带正负号（净流入）。 */
  signed?: boolean;
  /** 金额写成 $1.2M、$430K（最近 14 天那一串用）。 */
  compact?: boolean;
}

function usd(abs: number, compact: boolean): string {
  if (!compact) return `$${Math.round(abs).toLocaleString("en-US")}`;
  if (abs >= 1e6) return `$${(abs / 1e6).toFixed(1)}M`;
  if (abs >= 1e3) return `$${Math.round(abs / 1e3)}K`;
  return `$${Math.round(abs)}`;
}

/** 一个指数值按单位写：占比写百分数（一位小数），金额整美元（净流入带正负号），计数写整数。null 写「—」。 */
export function indexValueText(
  style: IndexValueStyle,
  value: number | null,
): string {
  if (value == null) return "—";
  if (style.unit === "share") return `${(value * 100).toFixed(1)}%`;
  if (style.unit === "usd") {
    const text = usd(Math.abs(value), style.compact ?? false);
    if (!style.signed) return value < 0 ? `−${text}` : text;
    return value < 0 ? `−${text}` : value > 0 ? `+${text}` : text;
  }
  return String(Math.round(value));
}

/** 「定稿到哪天」那一格：游标在最晚能定稿的那天就写「最新」，落后几天写几天，没开始写「还没开始」。 */
export function indexCursorText(
  cursor: string | null,
  lastFreezable: string,
): string {
  if (cursor == null) return "还没开始（等数据）";
  if (cursor >= lastFreezable) return `${cursor}（最新）`;
  const behind = Math.round(
    (Date.parse(`${lastFreezable}T00:00:00Z`) -
      Date.parse(`${cursor}T00:00:00Z`)) /
      86_400_000,
  );
  return `${cursor}（还差 ${behind} 天）`;
}

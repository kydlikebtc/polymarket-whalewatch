import type { HeatCover } from "../../lib/heatmapRules";

// 一整行格子画成一条渐变(下一轮优化 R12,2026-12-24)。永续资金费率看板一行 168 格、九十几行,一格
// 一个元素是一万六千个,手机打开要卡一下。这里把一行合成一个元素的背景:相邻同色的格子并成一段,
// 段与段之间是硬边,看起来还是一格一格。没有读数的留空,底下的斜纹露出来(globals.css .hgrid__strip)。
//
// 颜色分八档(--hs-u1 … --hs-u8 是涨色,--hs-d… 是跌色,--hs-z 是 0),不写死在每一段里:一行一百多段,
// 每段写一遍 color-mix 太长,换主题也不用重算。

export interface StripCell {
  /** 0–100:掺几成颜色。 */
  ink: number;
  cover: HeatCover;
  tone?: "up" | "down";
}

export const STRIP_LEVELS = 8;

const colorOf = (c: StripCell): string => {
  if (c.cover === "none") return "transparent";
  if (!c.tone) return "var(--hs-z)";
  const level = Math.min(STRIP_LEVELS, Math.floor(Math.max(0, c.ink) / 8) + 1);
  return `var(--hs-${c.tone === "up" ? "u" : "d"}${level})`;
};

/** 这一行的 background-image;一格都没有时是 none。 */
export function stripBackground(cells: readonly StripCell[]): string {
  const n = cells.length;
  if (n === 0) return "none";
  const at = (i: number): string => `${+((i / n) * 100).toFixed(3)}%`;
  const stops: string[] = [];
  let from = 0;
  for (let i = 1; i <= n; i++) {
    const color = colorOf(cells[from]);
    if (i < n && colorOf(cells[i]) === color) continue;
    stops.push(`${color} ${at(from)} ${at(i)}`);
    from = i;
  }
  return `linear-gradient(90deg, ${stops.join(", ")})`;
}

/** 指针停在这一行的哪一格:x 是离左边多少,width 是整行多宽。 */
export function stripIndex(x: number, width: number, n: number): number | null {
  if (n === 0 || width <= 0 || x < 0 || x >= width) return null;
  return Math.min(n - 1, Math.floor((x / width) * n));
}

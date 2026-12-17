// /updown 的小格式化工具。负号一律 U+2212(与全站一致,不用 ASCII 连字符)。
import { marketUrl } from "../../lib/polymarketLinks";

export const MINUS = "−";

export const fmtUsd = (n: number, digits = 2): string =>
  `${n < 0 ? MINUS : ""}$${Math.abs(n).toFixed(digits)}`;

export const fmtSignedUsd = (n: number, digits = 2): string =>
  `${n < 0 ? MINUS : "+"}$${Math.abs(n).toFixed(digits)}`;

export const fmtPct = (p: number | null | undefined, digits = 1): string =>
  p == null ? "—" : `${(p * 100).toFixed(digits)}%`;

export const fmtPrice = (p: number | null | undefined): string =>
  p == null ? "—" : p.toFixed(3);

export const fmtWindow = (sec: number): string =>
  new Date(sec * 1000).toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });

/**
 * 窗口内偏移秒 → 「m:ss」(止损时点分布的横轴刻度)。向下取整到秒,与分桶一致:
 * 29.999 秒写 0:29、落第一桶(0:00–0:30),不会四舍五入成 0:30。
 */
export const fmtClock = (sec: number): string => {
  const s = Math.floor(Math.abs(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/** 止损触发的窗口内偏移 → 「+m:ss」(轮明细与回放的触发列);负数理论上不出现,出现也用 U+2212。 */
export const fmtOffset = (sec: number): string =>
  `${sec < 0 ? MINUS : "+"}${fmtClock(sec)}`;

/** 涨绿跌红只留给真正有方向的数;±0.5¢ 内记平推。 */
export const toneOf = (
  n: number | null | undefined,
): "up" | "down" | "faint" =>
  n == null || Math.abs(n) < 0.005 ? "faint" : n > 0 ? "up" : "down";

export const polymarketHref = (slug: string): string => marketUrl(slug);

import type { RecapMoment, RecapPricePoint } from "../../lib/eventRecap";
import { shortAddr } from "../counterpartyView";

// 事件复盘页（Y28，T18）的纯函数：金额、价格、时间的写法，日线补成连续的天，关键时点的名字。

export { shortAddr };

const DAY = 86_400;

/** $1.23M / $820k / $45.6k / $789；负数用真正的减号。 */
export function recapUsd(n: number | null): string {
  if (n == null) return "—";
  const a = Math.abs(n);
  const s =
    a >= 1e6
      ? `$${(Math.round(a / 1e4) / 100).toFixed(2)}M`
      : a >= 1e5
        ? `$${Math.round(a / 1e3)}k`
        : a >= 1e3
          ? `$${(Math.round(a / 100) / 10).toFixed(1)}k`
          : `$${Math.round(a)}`;
  return n < 0 ? `−${s}` : s;
}

export function recapCents(p: number | null): string {
  if (p == null) return "—";
  return `${(Math.round(p * 1000) / 10).toFixed(1).replace(/\.0$/, "")}¢`;
}

export function recapPct(share: number | null): string {
  return share == null ? "—" : `${Math.round(share * 100)}%`;
}

export const recapDay = (sec: number) =>
  new Date(sec * 1000).toISOString().slice(0, 10);

export const recapTime = (sec: number) =>
  new Date(sec * 1000).toISOString().slice(0, 16).replace("T", " ");

/** 提前多久：72 小时以上写天，否则写小时。 */
export function recapLead(hours: number, lang: string): string {
  if (hours >= 72) {
    const d = Math.floor(hours / 24);
    return lang === "en" ? `${d}d before` : `提前 ${d} 天`;
  }
  const h = Math.round(hours);
  return lang === "en" ? `${h}h before` : `提前 ${h} 小时`;
}

/** 日线补成连续的天（没有读数的天为 null），给 LevelChart 用。 */
export function densePricePoints(
  points: readonly RecapPricePoint[],
): { day: string; value: number | null }[] {
  if (points.length === 0) return [];
  const byDay = new Map(points.map((p) => [recapDay(p.ts), p.price]));
  const start = Math.floor(points[0].ts / DAY) * DAY;
  const end = Math.floor(points[points.length - 1].ts / DAY) * DAY;
  const out: { day: string; value: number | null }[] = [];
  for (let t = start; t <= end && out.length < 3650; t += DAY) {
    const d = recapDay(t);
    out.push({ day: d, value: byDay.get(d) ?? null });
  }
  return out;
}

/** 关键时点的中文名（走字典）。 */
export const MOMENT_LABEL: Record<RecapMoment["kind"], string> = {
  first_alert: "本站第一条提醒",
  low: "最低点",
  cross_50: "第一次涨过 50¢",
  last: "结算前最后一天",
};

/** 提醒类型的中文名（走字典）。 */
export const ALERT_TYPE_LABEL: Record<string, string> = {
  large: "大额成交",
  smart: "聪明钱",
  consensus: "聪明钱共识",
  cohort: "同批钱包",
};

/** 赢 / 输 / 没判。 */
export function wonText(won: number | null): "赢" | "输" | "—" {
  return won === 1 ? "赢" : won === 0 ? "输" : "—";
}

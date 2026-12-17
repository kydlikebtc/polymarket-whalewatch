import type { PositionCheck } from "../../lib/myPositions";
import { DASH, priceCents, usdShort } from "../format";

// 个人页「我的持仓」(Y16 / T15)每一格的文字。只陈述读数,不写「该卖了」这类话。有测试。

export type Lang = "zh" | "en";
const pick = (lang: Lang, zh: string, en: string) => (lang === "zh" ? zh : en);
const pct = (v: number) =>
  `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(Math.round(v * 100))}%`;
const signedUsd = (v: number) => (v > 0 ? `+${usdShort(v)}` : usdShort(v));

/** 聪明钱押哪边:两边市值,多的一边在前。没有快照是 —。 */
export function smartCell(p: PositionCheck, lang: Lang): string {
  const sm = p.smart;
  if (!sm) return DASH;
  const sides = sm.sides.filter((s) => s.valueUsd > 0);
  if (!sides.length) return pick(lang, "池内没人押", "None in the pool");
  const sorted = [...sides].sort((a, b) => b.valueUsd - a.valueUsd);
  const text = sorted
    .map(
      (s) =>
        `${s.outcome ?? (s.outcomeIndex === 0 ? "#1" : "#2")} ${usdShort(s.valueUsd)}`,
    )
    .join(" · ");
  return sm.stale
    ? `${text}${pick(lang, "（快照旧过 3 小时）", " (snapshot over 3h old)")}`
    : text;
}

/** 你这一边的聪明钱 24 小时变了多少(份额)。 */
export function mySideCell(p: PositionCheck, lang: Lang): string {
  const ch = p.smart?.mySide;
  if (!ch) return DASH;
  if (ch.changePct == null) {
    return ch.nowSize > 0
      ? pick(lang, "24 小时内新进", "New in 24h")
      : pick(lang, "池内没人押这边", "None on your side");
  }
  return `${pct(ch.changePct)}${pick(lang, "（24 小时）", " (24h)")}`;
}

/** 最近 7 天单笔 ≥ $10k 的主动成交:押你这一边的减去押另一边的。 */
export function flowCell(p: PositionCheck, lang: Lang): string {
  const f = p.whaleFlow;
  if (!f || f.myNetUsd == null) return DASH;
  if (f.fills === 0) return pick(lang, "没有大单", "No large fills");
  return `${signedUsd(f.myNetUsd)}${pick(lang, ` · ${f.fills} 笔`, ` · ${f.fills} fills`)}`;
}

/** 你的均价在同一边其他持有人里的位置。 */
export function costCell(p: PositionCheck, lang: Lang): string {
  if (p.holderCost === undefined)
    return pick(lang, "没读（只读前 5 个）", "Not read (top 5 only)");
  if (p.holderCost === null) return DASH;
  const share = Math.round(p.holderCost.dearerShare * 100);
  const capped = p.holderCost.capped
    ? pick(lang, "前 100 名里 ", "among the top 100, ")
    : "";
  return pick(
    lang,
    `${capped}${share}% 的份额均价比你高`,
    `${capped}${share}% of shares cost more than yours`,
  );
}

export function riskCell(p: PositionCheck, lang: Lang): string {
  if (!p.settleRisk) return DASH;
  const t = p.settleRisk.tier;
  const label =
    t === "high"
      ? pick(lang, "高", "High")
      : t === "mid"
        ? pick(lang, "中", "Medium")
        : pick(lang, "低", "Low");
  return `${label} · ${p.settleRisk.score}`;
}

export function endsCell(p: PositionCheck, lang: Lang): string {
  const s = p.endsInSec;
  if (s == null) return DASH;
  if (s <= 0)
    return pick(
      lang,
      "已过结束时间，等结算",
      "Past end time, awaiting resolution",
    );
  const d = Math.floor(s / 86_400);
  const h = Math.floor((s % 86_400) / 3600);
  if (d >= 1) return pick(lang, `${d} 天 ${h} 小时`, `${d}d ${h}h`);
  const m = Math.floor((s % 3600) / 60);
  return pick(lang, `${h} 小时 ${m} 分`, `${h}h ${m}m`);
}

export function holdCell(p: PositionCheck, lang: Lang): string {
  return pick(
    lang,
    `${p.outcome} ${Math.round(p.size).toLocaleString("en-US")} 份 · 均价 ${priceCents(p.avgPrice)} · 现价 ${priceCents(p.curPrice)}`,
    `${p.outcome} ${Math.round(p.size).toLocaleString("en-US")} sh · avg ${priceCents(p.avgPrice)} · now ${priceCents(p.curPrice)}`,
  );
}

export function walletError(code: string | null, lang: Lang): string | null {
  if (code === "rate_limited")
    return pick(
      lang,
      "读得太频繁，过一分钟再刷新。",
      "Too many reads; refresh in a minute.",
    );
  if (code === "upstream_failed")
    return pick(
      lang,
      "这次没从 Polymarket 读到持仓，稍后再试。",
      "Could not read positions from Polymarket this time; try again later.",
    );
  return null;
}

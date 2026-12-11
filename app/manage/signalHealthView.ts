import {
  healthReasonText,
  healthTypeLabel,
  type Bucket,
  type HealthVerdict,
  type HealthWindow,
  type SignalHealthReport,
  type ThresholdSuggestion,
  type TypeHealth,
} from "../../lib/signalHealth";

// /manage「阈值重推 → 信号健康度」(下一轮脑暴 W8)每一格写什么。纯函数,好测。读法在
// lib/signalHealth.ts。

export const DASH = "—";

export const VERDICT_TEXT: Record<HealthVerdict, string> = {
  below: "掉到基线以下",
  ok: "正常",
  thin: "样本不够",
  noBaseline: "还没有基线",
};

/** 判定那一格的颜色:掉到基线以下是红,样本不够、没有基线是灰。 */
export function verdictTone(v: HealthVerdict): "bad" | "ok" | "idle" {
  return v === "below" ? "bad" : v === "ok" ? "ok" : "idle";
}

export const typeLabel = healthTypeLabel;

/** 每条超额(+3.2%);没有已结算的是「—」。 */
export function excessRateText(w: HealthWindow): string {
  if (w.settled === 0) return DASH;
  const x = (w.excess / w.settled) * 100;
  return `${x >= 0 ? "+" : "−"}${Math.abs(x).toFixed(1)}%`;
}

/** 命中那一格:「41/80 中 · 预期 37.2」。 */
export function hitText(w: HealthWindow): string {
  if (w.settled === 0) return DASH;
  return `${w.wins}/${w.settled} 中 · 预期 ${w.implied.toFixed(1)}`;
}

/** 超额是几倍运气尺度(+1.4σ);没有是「—」。 */
export function zText(w: HealthWindow): string {
  if (w.settled < 2 || !(w.sd > 0)) return DASH;
  const z = w.excess / w.sd;
  return `${z >= 0 ? "+" : "−"}${Math.abs(z).toFixed(1)}σ`;
}

/** markout(概率点)写成 ¢:+1.2¢。 */
export function centsText(x: number | null): string {
  if (x == null) return DASH;
  const c = x * 100;
  return `${c >= 0 ? "+" : "−"}${Math.abs(c).toFixed(1)}¢`;
}

/** 判定下面的小字:为什么红。 */
/** 掉到基线以下的每一类一行:哪类、为什么(几条原因用分号连起来)。 */
export function belowLines(r: Pick<SignalHealthReport, "health">): string[] {
  return r.health
    .filter((h) => h.verdict === "below" && h.reasons.length > 0)
    .map(
      (h) =>
        `${typeLabel(h.type)}:${h.reasons.map(healthReasonText).join(";")}。`,
    );
}

/** 卡顶一句话。 */
export function headline(r: SignalHealthReport): string {
  const below = r.health.filter((h) => h.verdict === "below");
  if (below.length > 0) {
    return `${below.map((h) => healthTypeLabel(h.type)).join("、")}掉到基线以下:看下面的原因和阈值建议。`;
  }
  const judged = r.health.filter((h) => h.verdict === "ok");
  if (judged.length === 0) {
    return "样本还不够下判断:每类近 30 天要至少 30 条已结算(或 30 条有 1 小时价)的告警,和前 90 天比。";
  }
  return `${judged.map((h) => healthTypeLabel(h.type)).join("、")}都在基线附近。`;
}

const usd = (x: number): string =>
  x >= 1000 ? `$${Math.round(x / 1000)}k` : `$${Math.round(x)}`;
const cent = (x: number): string => `${Math.round(x * 100)}¢`;

export function sizeLabel(b: Pick<Bucket, "lo" | "hi">): string {
  return b.hi == null ? `≥ ${usd(b.lo)}` : `${usd(b.lo)}–${usd(b.hi)}`;
}

export function priceLabel(b: Pick<Bucket, "lo" | "hi">): string {
  return b.hi == null ? `≥ ${cent(b.lo)}` : `${cent(b.lo)}–${cent(b.hi)}`;
}

/** 这一档整个在现在的最小金额以下(门槛提高以前留下的告警):不算建议。 */
export function sizeOutside(
  s: Pick<ThresholdSuggestion, "conditions">,
  b: Pick<Bucket, "lo" | "hi">,
): boolean {
  return b.hi != null && b.hi <= s.conditions.minUsd;
}

/** 这一段整个在现在的价格上下限外面。 */
export function priceOutside(
  s: Pick<ThresholdSuggestion, "conditions">,
  b: Pick<Bucket, "lo" | "hi">,
): boolean {
  const { minPrice, maxPrice } = s.conditions;
  return (
    (minPrice != null && b.hi != null && b.hi <= minPrice) ||
    (maxPrice != null && b.lo >= maxPrice)
  );
}

/** 一档的超额(每条)和几倍运气尺度。 */
export function bucketExcessText(b: Bucket): string {
  if (b.n === 0) return DASH;
  const x = (b.excess / b.n) * 100;
  const z =
    b.z == null ? "" : ` · ${b.z >= 0 ? "+" : "−"}${Math.abs(b.z).toFixed(1)}σ`;
  return `${x >= 0 ? "+" : "−"}${Math.abs(x).toFixed(1)}%${z}`;
}

/** 阈值建议的几句话:每一句是一条建议或「不用动」。 */
export function suggestionLines(s: ThresholdSuggestion): string[] {
  if (s.settled < 30) {
    return [
      `近 ${s.days} 天已结算的大额告警只有 ${s.settled} 条,样本不够,先不建议。`,
    ];
  }
  const out: string[] = [];
  if (s.minUsd != null) {
    out.push(
      `最小金额:${usd(s.conditions.minUsd)} → 可以考虑提到 ${usd(s.minUsd)}。比它小的几档每条超额都显著为负(≤ −2σ)。`,
    );
  } else if (s.size.some((b) => b.weak && sizeOutside(s, b))) {
    out.push(
      `最小金额 ${usd(s.conditions.minUsd)}:不用动。显著为负的低档已经在门槛以下(门槛提高以前的告警),门槛以上没有。`,
    );
  } else {
    out.push(
      `最小金额 ${usd(s.conditions.minUsd)}:不用动,没有哪一低档显著为负。`,
    );
  }
  if (s.minPrice != null) {
    out.push(
      `价格下限:${s.conditions.minPrice == null ? "没设" : cent(s.conditions.minPrice)} → 可以考虑设成 ${cent(s.minPrice)}。最低一段显著为负。`,
    );
  }
  if (s.maxPrice != null) {
    out.push(
      `价格上限:${s.conditions.maxPrice == null ? "没设" : cent(s.conditions.maxPrice)} → 可以考虑设成 ${cent(s.maxPrice)}。最高一段显著为负。`,
    );
  }
  if (s.minPrice == null && s.maxPrice == null) {
    out.push(
      s.price.some((b) => b.weak && priceOutside(s, b))
        ? "价格上下限:不用动。显著为负的那一头已经在现在的上下限外面。"
        : "价格上下限:不用动,两头的价格段都没有显著为负。",
    );
  }
  for (const m of s.weakMiddle) {
    out.push(
      `价格 ${priceLabel(m)} 这一段显著为负,但在中间,门槛管不到;只是提一句。`,
    );
  }
  return out;
}

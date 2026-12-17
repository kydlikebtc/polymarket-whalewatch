// 「跟单参考」标签的文字（Y21，T9）。纯函数，有测试。判定在 lib/followVerdict.ts。

import type { TFn } from "./markets/marketColumns";
import type { AlertVerdict } from "../lib/followVerdict";
import {
  REASON_LABEL,
  VERDICT_LABEL,
  type Verdict,
} from "../lib/followVerdictLabels";

/** 标签的样式：贵了、别追是琥珀色（要留神的读数），可跟和不评是灰色。 */
export function verdictTone(v: Verdict): "warn" | "plain" {
  return v === "pricey" || v === "avoid" ? "warn" : "plain";
}

/** 标签上的字。 */
export function verdictText(v: AlertVerdict, t: TFn): string {
  return t("跟单参考：{v}", { v: t(VERDICT_LABEL[v.verdict]) });
}

const centsText = (p: number): string => `${(p * 100).toFixed(1)}¢`;

/** 悬停的说明：当时的卖一价、追价和理由。 */
export function verdictTitle(v: AlertVerdict, t: TFn): string {
  const parts: string[] = [];
  if (v.ask != null) {
    parts.push(
      t("提醒入库后读到的卖一价 {ask}，鲸鱼均价 {vwap}", {
        ask: centsText(v.ask),
        vwap: centsText(v.vwap),
      }),
    );
  }
  if (v.chaseCents != null) {
    const c = v.chaseCents;
    parts.push(
      c > 0
        ? t("贵 {c}¢", { c: c.toFixed(1) })
        : c < 0
          ? t("便宜 {c}¢", { c: (-c).toFixed(1) })
          : t("持平"),
    );
  }
  const why = v.reasons.map((r) => t(REASON_LABEL[r])).join(t("、"));
  if (why) parts.push(t("理由：{why}", { why }));
  parts.push(t("只是读数，不是买入建议；结算后按这个卖一价记对错。"));
  return parts.join(" · ");
}

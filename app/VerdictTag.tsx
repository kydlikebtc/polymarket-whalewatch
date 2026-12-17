"use client";

// 「跟单参考」标签（Y21，T9）：引擎在提醒入库后读一次卖一价下的结论，可跟 / 贵了 / 别追 / 不评。
// 悬停看卖一价、追价和理由。只是读数，不改评分、不进战绩和推送。判定在 lib/followVerdict.ts。
import type { AlertVerdict } from "../lib/followVerdict";
import { useLang } from "./i18n";
import { verdictText, verdictTitle, verdictTone } from "./verdictView";

export function VerdictTag({ v }: { v: AlertVerdict | null | undefined }) {
  const { t } = useLang();
  if (!v) return null;
  const tone = verdictTone(v.verdict);
  return (
    <span
      className={`ds-tag ds-tag--sm${tone === "warn" ? " ds-tag--warn" : ""}`}
      title={verdictTitle(v, t)}
    >
      {verdictText(v, t)}
    </span>
  );
}

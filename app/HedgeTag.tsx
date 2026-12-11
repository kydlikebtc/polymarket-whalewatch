"use client";

// 「可能是对冲腿」标签(下一轮脑暴 W20):这个钱包之前已经押了这笔的反向腿。琥珀色描边 —— 读这笔
// 钱要留神,它不一定是方向判断。悬停看是哪条腿。判定在 lib/hedgeLegs.ts。
import type { HedgeLeg } from "../lib/hedgeLegs";
import { hedgeTitle } from "./hedgeView";
import { useLang } from "./i18n";

export function HedgeTag({
  leg,
  ts,
}: {
  leg: HedgeLeg | null | undefined;
  ts: number;
}) {
  const { t } = useLang();
  if (!leg) return null;
  return (
    <span
      className="ds-tag ds-tag--sm ds-tag--warn"
      title={hedgeTitle(leg, ts, t)}
    >
      {t("可能是对冲腿")}
    </span>
  );
}

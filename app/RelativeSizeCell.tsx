"use client";

import type { RelativeSize } from "../lib/orders/relativeSize";
import { useLang } from "./i18n";
import { relativeCell } from "./relativeSizeView";

// 合单的相对大小（拆单聚合 S29，P27）那一格：上一行相对钱包（到 10 倍加粗），下一行相对市场（小字）。
// 两个「—」的原因在悬停提示里。只显示，不上色。
export function RelativeSizeCell({
  r,
  start = false,
}: {
  r: RelativeSize;
  /** 左对齐的地方（首页那一行的副行）用。 */
  start?: boolean;
}) {
  const { t } = useLang();
  const c = relativeCell(r, t);
  return (
    <span
      className={start ? "cell-stack cell-stack--start" : "cell-stack"}
      title={c.title}
    >
      <span className="num">
        {c.bold ? <strong>{c.wallet}</strong> : c.wallet}
      </span>
      {c.walletNote ? <span className="cell-sub">{c.walletNote}</span> : null}
      <span className="cell-sub num">{c.market}</span>
    </span>
  );
}

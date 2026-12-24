"use client";

import type { ReactNode } from "react";
import { count } from "../format";
import { useLang } from "../i18n";
import type { RowPager } from "./rowPager";

/** 表下面那一条「再看 30 行」/「显示其余 N 行」;没有藏着的行就不出现。 */
export function MoreRows({
  pager,
  note,
}: {
  pager: RowPager;
  /** 按钮旁边那句话。 */
  note?: ReactNode;
}) {
  const { t } = useLang();
  if (pager.hidden <= 0) return null;
  return (
    <div className="note-strip dt__more">
      <button type="button" className="ds-btn ds-btn--sm" onClick={pager.more}>
        {pager.step < pager.hidden
          ? t("再看 {n} 行（还有 {m} 行）", {
              n: count(pager.step),
              m: count(pager.hidden),
            })
          : t("显示其余 {n} 行", { n: count(pager.hidden) })}
      </button>
      {note ? <span>{note}</span> : null}
    </div>
  );
}

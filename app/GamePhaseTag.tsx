"use client";

// 体育相位标签(第二轮 U13):告警页的命中流和扫描器的每一行,成交(或告警)落在开赛
// 之前写「赛前 2.5 小时」,之后写「赛中 40 分钟」。灰底名称标签,不是状态色 ——
// 赛前、赛中都只是事实,没有好坏。口径见 lib/gamePhase.ts。
import { useLang } from "./i18n";
import { phaseSpan } from "../lib/gamePhase";

function fmtKickoff(sec: number): string {
  const d = new Date(sec * 1000);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/**
 * phase 是开放集:不是 pregame / inplay、或者没有开赛时刻,就什么都不画(非体育
 * 市场、没缓存的市场都走这里,所以不占位)。
 */
export function GamePhaseTag({
  phase,
  startTs,
  ts,
}: {
  phase: string | null | undefined;
  startTs: number | null | undefined;
  /** 成交或告警的时刻(unix 秒)。 */
  ts: number;
}) {
  const { t } = useLang();
  if ((phase !== "pregame" && phase !== "inplay") || startTs == null) {
    return null;
  }
  const { unit, n } = phaseSpan(ts - startTs);
  const d =
    unit === "min"
      ? t("{n} 分钟", { n })
      : unit === "h"
        ? t("{n} 小时", { n })
        : t("{n} 天", { n });
  return (
    <span
      className="ds-tag ds-tag--sm"
      title={t("开赛 {time}（本地时间）", { time: fmtKickoff(startTs) })}
    >
      {phase === "pregame" ? t("赛前 {d}", { d }) : t("赛中 {d}", { d })}
    </span>
  );
}

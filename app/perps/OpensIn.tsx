"use client";

import { useEffect, useState } from "react";
import { useLang } from "../i18n";
import { countdownParts } from "./perpsView";

// 开盘倒计时（Z2）：总表的「即将开盘」和品种页的提示条共用。每秒走一次，只重画它自己（总表有两百行，不能整页每秒重画）。
// 到点以后不自己挪行：写一句「到点了」，等页面下一次刷新（每 60 秒）把这个品种放回总表。

export function OpensIn({ at }: { at: number }) {
  const { t } = useLang();
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const id = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(id);
  }, []);
  const left = at - now;
  if (left <= 0)
    return (
      <span className="perps-upcoming__count">
        {t("到点了，下一次刷新进总表")}
      </span>
    );
  const { days, hms } = countdownParts(left);
  return (
    <span className="perps-upcoming__count" role="timer">
      {days > 0
        ? t("还有 {d} 天 {hms}", { d: days, hms })
        : t("还有 {hms}", { hms })}
    </span>
  );
}

/** 开盘时刻按看的人本地时间写：月/日 时:分。 */
export function opensAtText(at: number, lang: string): string {
  return new Date(at * 1000).toLocaleString(lang === "en" ? "en-US" : "zh-CN", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

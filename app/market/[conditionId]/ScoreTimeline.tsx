"use client";

import { SiteA } from "../../Link";
import { useEffect, useState } from "react";
import { useLang } from "../../i18n";
import { SideTag, Tag } from "../../ui";
import { usdShort } from "../../format";
import type { MarketScoresResponse } from "../../api/market/[conditionId]/scores/route";
import { timelineEntries } from "./scoreTimelineView";

// 复盘区的「比分时间轴」（Y14 / T39，2026-12-18）。体育盘才有：引擎录下的比分变化（lib/sportsScores.ts）和这段时间
// 本站记下的大额、聪明钱成交按时间排在一起，比分变化后 30 秒内的成交标「比分变化后」（lib/liveEdge.ts）。比分官方
// 说明仅供参考、可能延迟：只展示，不进任何信号。没有比分就什么都不画。

/** 最多列这么多条（最新的）。 */
const MAX_ROWS = 40;
/** 「进行中」这种状态不写出来（节数已经写了）。 */
const LIVE_RE = /^(in ?progress|live|inplay)$/i;

export function ScoreTimeline({ conditionId }: { conditionId: string }) {
  const { t, lang } = useLang();
  const [data, setData] = useState<MarketScoresResponse | null>(null);

  useEffect(() => {
    let alive = true;
    setData(null);
    fetch(`/api/market/${conditionId}/scores`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j: MarketScoresResponse | null) => {
        if (alive && j && typeof j === "object" && "scores" in j) setData(j);
      })
      .catch(() => {
        // 读不到就不显示：这一块只是附注，不挡复盘
      });
    return () => {
      alive = false;
    };
  }, [conditionId]);

  const s = data?.scores;
  if (!s) return null;
  const all = timelineEntries(s);
  const rows = all.slice(-MAX_ROWS);
  const locale = lang === "en" ? "en-US" : "zh-CN";
  const time = (sec: number) =>
    new Date(sec * 1000).toLocaleString(locale, {
      hour12: false,
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  const teams =
    s.timeline.home && s.timeline.away
      ? `${s.timeline.home} – ${s.timeline.away}`
      : null;
  const tagged = s.trades.filter((x) => x.afterScore).length;

  return (
    <div className="score-tl" data-testid="score-timeline">
      <div className="score-tl__head">
        <span className="ds-label">{t("比分时间轴")}</span>
        {teams && (
          <span>
            {teams}
            {s.timeline.league ? ` · ${s.timeline.league.toUpperCase()}` : ""}
          </span>
        )}
        <span className="ds-hint">
          {t("比分写成主队-客队；大单 {n} 笔，比分变化后 {w} 秒内的 {k} 笔", {
            n: s.trades.length,
            w: s.windowSec,
            k: tagged,
          })}
        </span>
      </div>
      <ol className="score-tl__list">
        {rows.map((e) =>
          e.kind === "score" ? (
            <li key={e.key} className="score-tl__row score-tl__row--score">
              <span className="num score-tl__time">{time(e.at)}</span>
              <span>
                <strong className="num">{e.score ?? "—"}</strong>
                {e.period ? ` · ${e.period}` : ""}
                {e.change === "first"
                  ? ` · ${t("开始录")}`
                  : e.change === "state" && e.ended
                    ? ` · ${t("比赛结束")}`
                    : e.change === "state" &&
                        e.status &&
                        !LIVE_RE.test(e.status)
                      ? ` · ${e.status}`
                      : ""}
              </span>
            </li>
          ) : (
            <li key={e.key} className="score-tl__row">
              <span className="num score-tl__time">{time(e.at)}</span>
              <span className="score-tl__trade">
                <SideTag side={e.side} />
                <span>
                  {e.outcome} @ {(e.price * 100).toFixed(1)}¢ ·{" "}
                  <span className="num">{usdShort(e.usd)}</span>
                </span>
                <SiteA className="num" href={`/wallet/${e.wallet}`}>
                  {e.wallet.slice(0, 6)}…{e.wallet.slice(-4)}
                </SiteA>
                {e.type === "smart" && <Tag>{t("聪明钱")}</Tag>}
                {e.afterScore && (
                  <Tag variant="warn">
                    {t("比分变化后 {s} 秒", { s: e.afterScore.lagSec })}
                  </Tag>
                )}
              </span>
            </li>
          ),
        )}
      </ol>
      {all.length > rows.length && (
        <div className="ds-hint">{t("只列最近 {n} 条", { n: MAX_ROWS })}</div>
      )}
      <div className="ds-hint score-tl__note">
        {t(
          "比分来自 Polymarket 的比分推送，官方说明仅供参考、可能延迟或有误，不能作为交易依据。",
        )}{" "}
        {t(
          "「比分变化后」只按时间先后标，不说明下单的人提前知道，也不进任何信号。",
        )}
      </div>
    </div>
  );
}

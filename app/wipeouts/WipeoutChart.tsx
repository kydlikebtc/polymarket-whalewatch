"use client";

import { useMemo, useState } from "react";
import type { WipeoutBoard } from "../../lib/wipeoutBoard";
import { FlowBars } from "../charts/FlowBars";
import { count, usdShort } from "../format";
import { Panel, PanelEmpty } from "../home/Panel";
import { useLang } from "../i18n";
import { browserDays } from "../oi/oiView";
import { Segmented } from "../ui";
import {
  dayStartTicks,
  defaultWipeoutRange,
  isPartial,
  periodCostLower,
  wipeoutChartModel,
  wipeoutChartRanges,
  wipeoutChartSummary,
  type WipeoutChartRange,
  type WipeoutPeriod,
} from "./wipeoutView";

// 结算清零页的走势(G26,Coinglass「爆仓」柱的对应物):每一段结算了的市场里,输的一侧被
// 清零的建仓成本,一根是一小时或一天,红的(那是亏掉的钱)。区间切换是这一块自己的状态,
// 不进地址栏:近 24 小时、近 7 天一小时一根,近 30 天一天一根(按这台设备的时区分日子),
// 记录满 30 天以后多一档「全部」(按 UTC 日)。都到最近一轮记录为止。本站开始记录以前的、
// 列表没翻到的段不画;只记了一部分的段(跨着开始记录那一刻、碰到缺口、在游标以后还在记、
// 还没过完)画浅一点:柱子是下限。

type T = (zh: string, params?: Record<string, string | number>) => string;

function rangeLabel(r: WipeoutChartRange, t: T): string {
  if (r === "1d") return t("近 24 小时");
  if (r === "7d") return t("近 7 天");
  if (r === "30d") return t("近 30 天");
  return t("全部");
}

export function WipeoutChart({
  board,
  locale,
}: {
  board: WipeoutBoard;
  locale: string;
}) {
  const { t } = useLang();
  const ranges = wipeoutChartRanges(board);
  // 没点过就跟着默认走(记录满 3 天以后从近 24 小时换成近 7 天);点过就是点的那一档。
  const [picked, setPicked] = useState<WipeoutChartRange | null>(null);
  const fallback = defaultWipeoutRange(board);
  const range = picked != null && ranges.includes(picked) ? picked : fallback;
  const model = useMemo(
    () => wipeoutChartModel(board, range, browserDays),
    [board, range],
  );
  const tz = useMemo(() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
    } catch {
      return null;
    }
  }, []);

  const thisYear = new Date(board.nowSec * 1000).getFullYear();
  const dateText = (sec: number, utc = false): string => {
    const d = new Date(sec * 1000);
    const year = utc ? d.getUTCFullYear() : d.getFullYear();
    return d.toLocaleDateString(locale, {
      ...(year !== thisYear ? { year: "numeric" } : {}),
      month: "numeric",
      day: "numeric",
      weekday: "short",
      ...(utc ? { timeZone: "UTC" } : {}),
    });
  };
  const shortDate = (sec: number, utc = false): string =>
    new Date(sec * 1000).toLocaleDateString(locale, {
      month: "numeric",
      day: "numeric",
      ...(utc ? { timeZone: "UTC" } : {}),
    });
  const hourText = (sec: number): string =>
    new Date(sec * 1000).toLocaleTimeString(locale, {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });

  const title =
    range === "30d" || range === "all"
      ? t("每天清零的建仓成本")
      : t("每小时清零的建仓成本");

  const caveat = (
    <>
      <p>
        {t(
          "每一根是结算时刻落在这一段里的市场（累计成交 ≥ {vol}），输的一侧在上游前 {cap} 名持有人里查得到的建仓成本加起来。名单满 {cap} 人的市场只算了前 {cap} 名，查不到成本的人（转账、拆分、负风险转换得来的份额）不算成本，所以每一根都可能是下限，提示框里写着是哪一种。",
          { vol: usdShort(board.minVolume), cap: board.listCap },
        )}
      </p>
      <p>
        {t(
          "「近 24 小时」「近 7 天」一小时一根，「近 30 天」一天一根，按这台设备的时区分日子；「全部」按 UTC 日。都到最近一轮记录为止。本站开始记录以前的、引擎停了没列到的段不画；只记了一部分的段画浅一点：跨着开始记录的那一刻、碰到没列到的一段、还在等名单（结算后要过 10 分钟到几个小时才记进来），或者还没过完。",
        )}
      </p>
    </>
  );

  const tools = (
    <div className="fl-chart__tools">
      <Segmented<WipeoutChartRange>
        ariaLabel={t("看多久")}
        options={ranges.map((r) => ({ label: rangeLabel(r, t), value: r }))}
        value={range}
        onChange={setPicked}
      />
    </div>
  );

  if (!model) {
    return (
      <section className="fl-chart" aria-label={t("结算清零走势")}>
        <div className="fl-chart__bar">
          <h2 className="fl-chart__title">{t("结算清零走势")}</h2>
          {tools}
        </div>
        <Panel title={title} caveat={caveat}>
          <PanelEmpty>
            {t(
              "还没有结算清零的记录。引擎每 10 分钟读一次刚结算的市场，第一轮往回补 24 小时，跑过以后这里就有柱了。",
            )}
          </PanelEmpty>
        </Panel>
      </section>
    );
  }

  const s = wipeoutChartSummary(model);
  const unit = model.unit;
  const hasBars = model.periods.some((p) => p.markets != null);
  const since = board.since;
  const sinceNote =
    since != null && since > model.from
      ? t("本站从 {date} 起记录，更早结算的市场不在里面。", {
          date: `${shortDate(since)} ${hourText(since)}`,
        })
      : null;
  const tzNote =
    unit === "day" && tz ? t("按这台设备的时区（{tz}）分日子。", { tz }) : null;
  const legend =
    s.partial > 0
      ? t(
          "红柱是清零的建仓成本；浅色的柱子只记了一部分：那一段有一截没列到，或者还在记、还没过完。",
        )
      : t("红柱是清零的建仓成本。");

  const head = (p: WipeoutPeriod): string => {
    const h =
      unit === "hour"
        ? `${shortDate(p.t0)} ${hourText(p.t0)}–${hourText(p.t1)}`
        : dateText(p.t0, unit === "utcDay") + (unit === "utcDay" ? " UTC" : "");
    return p.open
      ? t("{head}（到 {time}）", { head: h, time: hourText(board.end) })
      : h;
  };
  const ge = (p: WipeoutPeriod): string => (periodCostLower(p) ? "≥ " : "");

  const peakText = (p: WipeoutPeriod): string =>
    unit === "hour"
      ? `${shortDate(p.t0)} ${hourText(p.t0)}`
      : shortDate(p.t0, unit === "utcDay");

  const ticks = range === "7d" ? dayStartTicks(model, browserDays) : undefined;

  return (
    <section className="fl-chart" aria-label={t("结算清零走势")}>
      <div className="fl-chart__bar">
        <h2 className="fl-chart__title">{t("结算清零走势")}</h2>
        {tools}
      </div>
      <Panel
        actions
        title={title}
        caveat={caveat}
        note={
          hasBars ? (
            <>
              <div>{legend}</div>
              {sinceNote ? <div>{sinceNote}</div> : null}
              {tzNote ? <div>{tzNote}</div> : null}
            </>
          ) : undefined
        }
      >
        {!hasBars ? (
          <PanelEmpty>{t("这一段本站还没有记录。")}</PanelEmpty>
        ) : (
          <>
            <div className="lag-summary">
              <span>
                {t("这一段")}{" "}
                <b>
                  {t("清零 {v}", {
                    v: (s.lower ? "≥ " : "") + usdShort(s.cost),
                  })}
                </b>{" "}
                {t("（{n} 个市场，{h} 人）", {
                  n: count(s.markets),
                  h: (s.lower ? "≥ " : "") + count(s.holders),
                })}
              </span>
              {s.peak ? (
                <span>
                  {t("最多的一段是 {when}：{v}", {
                    when: peakText(s.peak),
                    v: ge(s.peak) + usdShort(s.peak.cost),
                  })}
                </span>
              ) : null}
            </div>
            <FlowBars
              from={model.from}
              to={model.to}
              periods={model.periods.map((p) => ({
                t0: p.t0,
                t1: p.t1,
                buy: p.cost,
                sell: null,
                partial: isPartial(p),
              }))}
              oneSided
              fill="var(--ww-down)"
              ariaLabel={t(
                "{title}，{range}：清零 {v}，{n} 个市场。用左右方向键逐段查看。",
                {
                  title,
                  range: rangeLabel(model.range, t),
                  v: usdShort(s.cost),
                  n: count(s.markets),
                },
              )}
              axis={usdShort}
              tickSteps={
                unit === "hour" ? [1, 2, 3, 6, 12] : [1, 2, 3, 5, 7, 14, 30]
              }
              ticks={ticks}
              tickLabel={(i) => {
                const p = model.periods[i];
                if (unit !== "hour") return shortDate(p.t0, unit === "utcDay");
                // 近 7 天:写的是 0 点所在那一小时,标它是哪一天。
                return range === "7d"
                  ? shortDate(browserDays.start(p.t1 - 1))
                  : hourText(p.t0);
              }}
              tip={(i) => {
                const p = model.periods[i];
                return (
                  <>
                    <div className="lag-tip__value">{head(p)}</div>
                    {p.markets == null ? (
                      <div className="ds-hint">
                        {p.before
                          ? t("本站这时候还没开始记录")
                          : t("这一段没列到（引擎停过），不知道")}
                      </div>
                    ) : (
                      <>
                        <div className="lag-tip__value">
                          {t("清零 {v}", { v: ge(p) + usdShort(p.cost) })}
                        </div>
                        <div className="ds-hint">
                          {t("{n} 个市场 · {h} 人", {
                            n: count(p.markets),
                            h:
                              (p.capped > 0 || p.unread > 0 ? "≥ " : "") +
                              count(p.holders),
                          })}
                        </div>
                        {p.capped > 0 ? (
                          <div className="ds-hint">
                            {t("{n} 个市场名单满 {cap} 人，只算了前 {cap} 名", {
                              n: p.capped,
                              cap: board.listCap,
                            })}
                          </div>
                        ) : null}
                        {p.unread > 0 ? (
                          <div className="ds-hint">
                            {t("{n} 个市场没读到名单", { n: p.unread })}
                          </div>
                        ) : null}
                        {p.costPartial > 0 ? (
                          <div className="ds-hint">
                            {t("{n} 个市场有人查不到建仓成本", {
                              n: p.costPartial,
                            })}
                          </div>
                        ) : null}
                        {isPartial(p) ? (
                          <div className="ds-hint">
                            {p.before
                              ? t("有一截在本站开始记录以前")
                              : p.gap
                                ? t("有一截没列到（引擎停过）")
                                : t("还在记：结算后要过一阵才记进来")}
                          </div>
                        ) : null}
                      </>
                    )}
                  </>
                );
              }}
            />
          </>
        )}
      </Panel>
    </section>
  );
}

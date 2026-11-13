"use client";

import { useMemo, useState, type ReactNode } from "react";
import type { OiCol, OiGlobal } from "../../lib/oiBoard";
import type { OiChartRange } from "../../lib/oiRules";
import { LevelChart } from "../charts/LevelChart";
import { pctChange, signedUsdShort, usdShort } from "../format";
import type { PanelEmbed } from "../charts/panelExport";
import { Panel, PanelEmpty } from "../home/Panel";
import { useLang } from "../i18n";
import { Segmented } from "../ui";
import {
  browserDays,
  chartModel,
  chartRanges,
  chartSummary,
  defaultChartRange,
  type ChartModel,
} from "./oiView";

// 未平仓量页上的两张走势图(G11,ETF 资金流的对应物):全站未平仓量、PUSD 总量。上格是
// 读数的线,下格是每一段的净变化柱;两张图共用一个区间切换(近 24 小时 / 近 7 天 / 近 30 天,
// 读数满 30 天以后多一档「全部」)。区间是这一块自己的状态,不进地址栏。按天的柱按这台设备的
// 时区分日子(「全部」按 UTC 日),图下写着是哪个时区。

type T = (zh: string, params?: Record<string, string | number>) => string;

function rangeLabel(r: OiChartRange, t: T): string {
  if (r === "1d") return t("近 24 小时");
  if (r === "7d") return t("近 7 天");
  if (r === "30d") return t("近 30 天");
  return t("全部");
}

function signedPctText(f: number | null): string {
  return f == null ? "" : pctChange(f);
}

/** 全站未平仓量的嵌入卡(G31),和页底「把这张图嵌到别的网站」同一段代码。 */
const OI_EMBED: PanelEmbed = {
  path: "/embed/oi",
  title: "WhaleWatch · Polymarket open interest",
  width: 600,
  height: 400,
};

function OneChart({
  g,
  col,
  model,
  title,
  caveat,
  nowSec,
  locale,
  tz,
  embed,
}: {
  g: OiGlobal;
  col: OiCol;
  model: ChartModel;
  title: string;
  caveat: ReactNode;
  nowSec: number;
  locale: string;
  tz: string | null;
  /** 站里有对应嵌入卡的(全站未平仓量 → /embed/oi):标题条上多一个复制嵌入代码。 */
  embed?: PanelEmbed;
}) {
  const { t } = useLang();
  const s = chartSummary(model);
  const thisYear = new Date(nowSec * 1000).getFullYear();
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
  const unit = model.unit;
  const hasLine = model.line.some((p) => p != null);
  const hasBars = model.periods.some((p) => p.change != null);

  const level = col === "oi" ? g.oi : g.pusd;
  const note =
    g.since != null && g.since > model.from
      ? t("本站从 {date} 起记录，更早的读数上游不给。", {
          date: `${shortDate(g.since)} ${hourText(g.since)}`,
        })
      : undefined;

  // 按小时的区间不分日子,「全部」按 UTC 日(柱名上写着),只有按本地日的才写时区。
  const tzNote =
    unit === "day" && tz
      ? t("按这台设备的时区（{tz}）分日子。", { tz })
      : undefined;

  const barLabel =
    unit === "hour"
      ? t("每小时净变化")
      : unit === "utcDay"
        ? t("每天净变化（UTC）")
        : t("每天净变化");

  return (
    <Panel
      title={title}
      caveat={caveat}
      actions={embed ? { embed } : true}
      note={
        (hasLine || hasBars) && (note || tzNote) ? (
          <>
            {note ? <div>{note}</div> : null}
            {tzNote ? <div>{tzNote}</div> : null}
          </>
        ) : undefined
      }
    >
      {!hasLine && !hasBars ? (
        <PanelEmpty>
          {level == null
            ? t(
                "还没有读数。引擎每 10 分钟读一次，第一次读到以后这里就有线了。",
              )
            : t("这一段本站没有读数。")}
        </PanelEmpty>
      ) : (
        <>
          <div className="lag-summary">
            {s.first && s.last ? (
              <span>
                {t("这一段")}{" "}
                <b>
                  {usdShort(s.first.v)} → {usdShort(s.last.v)}
                </b>{" "}
                {s.change != null
                  ? signedUsdShort(s.change) +
                    (s.pct != null
                      ? t("（{p}）", { p: signedPctText(s.pct) })
                      : "")
                  : ""}
              </span>
            ) : null}
            {s.up + s.down > 0 ? (
              <span>
                {unit === "hour"
                  ? t("涨 {up} 小时、跌 {down} 小时", {
                      up: s.up,
                      down: s.down,
                    })
                  : t("涨 {up} 天、跌 {down} 天", { up: s.up, down: s.down })}
              </span>
            ) : null}
          </div>
          <LevelChart
            from={model.from}
            to={model.to}
            line={model.line}
            periods={model.periods}
            ariaLabel={t("{title}，{range}：{change}。用左右方向键逐段查看。", {
              title,
              range: rangeLabel(model.range, t),
              change:
                s.first && s.last
                  ? `${usdShort(s.first.v)} → ${usdShort(s.last.v)}`
                  : "—",
            })}
            barLabel={barLabel}
            axis={usdShort}
            barAxis={signedUsdShort}
            tickSteps={
              unit === "hour" ? [1, 2, 3, 6, 12] : [1, 2, 3, 5, 7, 14, 30]
            }
            tickLabel={(i) => {
              const p = model.periods[i];
              if (unit === "hour") return hourText(p.t0);
              return shortDate(p.t0, unit === "utcDay");
            }}
            tip={(i) => {
              const p = model.periods[i];
              const head =
                unit === "hour"
                  ? `${shortDate(p.t0)} ${hourText(p.t0)}–${hourText(p.t1)}`
                  : dateText(p.t0, unit === "utcDay") +
                    (unit === "utcDay" ? " UTC" : "");
              const pct =
                p.change != null && p.prev != null && p.prev > 0
                  ? p.change / p.prev
                  : null;
              return (
                <>
                  <div className="lag-tip__value">
                    {p.open ? t("{head}（到现在）", { head }) : head}
                  </div>
                  {p.close == null ? (
                    <div className="ds-hint">
                      {unit === "hour"
                        ? t("这一小时没有读数")
                        : t("这一天没有读数")}
                    </div>
                  ) : (
                    <>
                      <div className="lag-tip__value">
                        {unit === "hour"
                          ? t("这一小时最后一个读数 {v}", {
                              v: usdShort(p.close),
                            })
                          : t("这一天最后一个读数 {v}", {
                              v: usdShort(p.close),
                            })}
                      </div>
                      <div className="ds-hint">
                        {p.change == null
                          ? unit === "hour"
                            ? t("上一小时没有读数，算不出增减")
                            : t("前一天没有读数，算不出增减")
                          : unit === "hour"
                            ? t("较上一小时 {d}", {
                                d:
                                  signedUsdShort(p.change) +
                                  (pct != null
                                    ? t("（{p}）", { p: signedPctText(pct) })
                                    : ""),
                              })
                            : t("较前一天 {d}", {
                                d:
                                  signedUsdShort(p.change) +
                                  (pct != null
                                    ? t("（{p}）", { p: signedPctText(pct) })
                                    : ""),
                              })}
                      </div>
                    </>
                  )}
                </>
              );
            }}
          />
        </>
      )}
    </Panel>
  );
}

export function GlobalCharts({
  g,
  nowSec,
  locale,
}: {
  g: OiGlobal;
  nowSec: number;
  locale: string;
}) {
  const { t } = useLang();
  const ranges = chartRanges(g.since, nowSec);
  // 没点过就跟着默认走(记录满 3 天以后从近 24 小时换成近 7 天);点过就是点的那一档。
  const [picked, setPicked] = useState<OiChartRange | null>(null);
  const fallback = defaultChartRange(g.since, nowSec);
  const range = picked != null && ranges.includes(picked) ? picked : fallback;
  const oi = useMemo(
    () => chartModel(g, "oi", range, nowSec, browserDays),
    [g, range, nowSec],
  );
  const pusd = useMemo(
    () => chartModel(g, "pusd", range, nowSec, browserDays),
    [g, range, nowSec],
  );
  const tz = useMemo(() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
    } catch {
      return null;
    }
  }, []);

  const bars = (
    <p>
      {t(
        "柱子是每一段的净变化：这一段最后一个读数减去上一段最后一个读数。「近 24 小时」一小时一根，「近 7 天」「近 30 天」一天一根，按这台设备的时区分日子；「全部」按 UTC 日。缺一头的段不画柱。",
      )}
    </p>
  );

  return (
    <section className="oi-charts" aria-label={t("全站走势")}>
      <div className="oi-charts__bar">
        <h2 className="oi-charts__title">{t("全站走势")}</h2>
        <Segmented<OiChartRange>
          ariaLabel={t("看多久")}
          options={ranges.map((r) => ({ label: rangeLabel(r, t), value: r }))}
          value={range}
          onChange={setPicked}
        />
      </div>
      <div className="oi-charts__grid">
        <OneChart
          g={g}
          col="oi"
          model={oi}
          title={t("全站未平仓量")}
          embed={OI_EMBED}
          nowSec={nowSec}
          locale={locale}
          tz={tz}
          caveat={
            <>
              <p>
                {t(
                  "Polymarket 给的全站未平仓量（还留在全部市场里的钱），本站每 10 分钟读一次存下来。上游只给现在，过去的值问不回来，所以线从本站开始记录的那一刻起。",
                )}
              </p>
              {bars}
            </>
          }
        />
        <OneChart
          g={g}
          col="pusd"
          model={pusd}
          title={t("PUSD 总量")}
          nowSec={nowSec}
          locale={locale}
          tz={tz}
          caveat={
            <>
              <p>
                {t(
                  "PUSD 是 Polymarket 的美元抵押代币，充值时铸造。总量是它在链上一共有多少（totalSupply，本站每 10 分钟经公共 Polygon RPC 读一次），钱包里没下注的现金和锁在仓位里的抵押金都在里面，所以它的增减大致是平台整体的资金进出；未平仓量只是锁在仓位里的那一部分。",
                )}
              </p>
              {bars}
            </>
          }
        />
      </div>
    </section>
  );
}

"use client";

import Link from "next/link";
import { useMemo } from "react";
import type { PerpsInstrumentLiq } from "../../lib/perps/liqBoard";
import { FlowBars } from "../charts/FlowBars";
import { count, TONE_COLOR, usdShort } from "../format";
import { Panel, PanelEmpty } from "../home/Panel";
import { useLang } from "../i18n";
import { agoText } from "../markets/marketColumns";
import { Tag } from "../ui";
import { liqBuckets } from "./liqView";
import { perpsPriceText } from "./perpsView";

// 品种页「实际爆仓（近 24 小时）」（Z6）：放在「清算地图（估算）」下面。数是 Z5 读的成交流水里上游标了爆仓的成交
// （只有保险基金接管的那部分，是下限），和上面按大户仓位估算的清算价不是一回事，标题和说明都写明。还没读到过这个品种的
// 成交时写「还没有记录」，不写 0。

export function ActualLiq({
  liq,
  slug,
  display,
  nowSec,
}: {
  liq: PerpsInstrumentLiq;
  slug: string;
  display: string;
  nowSec: number;
}) {
  const { t, lang } = useLang();
  const locale = lang === "en" ? "en-US" : "zh-CN";
  const buckets = useMemo(() => liqBuckets(liq.hours, 1), [liq.hours]);
  const hourText = (sec: number) =>
    new Date(sec * 1000).toLocaleString(locale, {
      month: "numeric",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  const tot = liq.totals;
  const partial = liq.since != null && liq.since > liq.from;
  return (
    <Panel
      title={t("实际爆仓（近 24 小时）")}
      note={
        <>
          <div>
            {t(
              "这是成交流水里上游标了爆仓的成交（只有保险基金接管的那部分，是下限），不是估算；上面的清算地图是按大户仓位估算的。",
            )}
          </div>
          {liq.since != null ? (
            <div>
              {[
                partial
                  ? t("本站从 {time} 开始读到这个品种的成交，不满 24 小时。", {
                      time: hourText(liq.since),
                    })
                  : null,
                liq.readAt != null
                  ? t("成交读于 {ago}。", {
                      ago: agoText(liq.readAt, nowSec, t),
                    })
                  : null,
              ]
                .filter(Boolean)
                .join(lang === "en" ? " " : "")}{" "}
              <Link
                href={`/perps/liquidations?instrument=${encodeURIComponent(slug)}`}
              >
                {t("全站爆仓和大额成交")} →
              </Link>
            </div>
          ) : null}
        </>
      }
    >
      {liq.since == null ? (
        <PanelEmpty>
          {t(
            "还没有记录：本站还没读到这个品种的成交（每 2 到 10 分钟读一轮）。",
          )}
        </PanelEmpty>
      ) : (
        <>
          <p className="ds-hint" style={{ margin: "0 var(--s-4) var(--s-2)" }}>
            <span style={{ color: TONE_COLOR.up }}>
              {t("多头 {v}", { v: usdShort(tot.longUsd) })}
            </span>
            {" · "}
            <span style={{ color: TONE_COLOR.down }}>
              {t("空头 {v}", { v: usdShort(tot.shortUsd) })}
            </span>
            {" · "}
            {t("{n} 笔", { n: count(tot.count) })}
            {tot.largestUsd != null
              ? ` · ${t("最大一笔 {usd}", { usd: usdShort(tot.largestUsd) })}`
              : null}
          </p>
          {tot.count === 0 ? (
            <PanelEmpty>{t("近 24 小时没有上游标出的爆仓。")}</PanelEmpty>
          ) : (
            <>
              <FlowBars
                from={buckets[0].t0}
                to={buckets[buckets.length - 1].t1}
                periods={buckets}
                axis={(v) => usdShort(v)}
                upLabel={t("多头")}
                downLabel={t("空头")}
                ariaLabel={t(
                  "{name} 近 24 小时每小时的实际爆仓：多头 {l}、空头 {s}。用左右方向键逐小时查看。",
                  {
                    name: display,
                    l: usdShort(tot.longUsd),
                    s: usdShort(tot.shortUsd),
                  },
                )}
                tickSteps={[3, 6, 12]}
                tickLabel={(i) =>
                  new Date(buckets[i].t0 * 1000).toLocaleTimeString(locale, {
                    hour: "2-digit",
                    minute: "2-digit",
                    hour12: false,
                  })
                }
                tip={(i) => {
                  const b = buckets[i];
                  return (
                    <>
                      <div className="lag-tip__value">{hourText(b.t0)}</div>
                      {b.buy == null ? (
                        <div className="ds-hint">{t("这一段本站没读到")}</div>
                      ) : (
                        <>
                          <div>{t("多头 {v}", { v: usdShort(b.buy) })}</div>
                          <div>{t("空头 {v}", { v: usdShort(b.sell) })}</div>
                          <div>{t("{n} 笔", { n: count(b.count) })}</div>
                          {b.partial ? (
                            <div className="ds-hint">
                              {t("这一段没走完或有没读到的小时：数是下限")}
                            </div>
                          ) : null}
                        </>
                      )}
                    </>
                  );
                }}
              />
              <div className="pw-events__scroll">
                <table className="cat-table">
                  <thead>
                    <tr>
                      <th scope="col">{t("时间")}</th>
                      <th scope="col">{t("被强平")}</th>
                      <th scope="col" className="is-right">
                        {t("名义额")}
                      </th>
                      <th scope="col" className="is-right">
                        {t("成交价")}
                      </th>
                      <th scope="col" className="is-right">
                        {t("标记价")}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {liq.latest.map((r) => (
                      <tr key={r.tradeId}>
                        <td className="num">{hourText(r.ts)}</td>
                        <td>
                          <Tag variant={r.liqSide === "long" ? "up" : "down"}>
                            {r.liqSide === "long" ? t("多头") : t("空头")}
                          </Tag>
                        </td>
                        <td className="is-right num">{usdShort(r.notional)}</td>
                        <td className="is-right num">
                          {perpsPriceText(r.price)}
                        </td>
                        <td className="is-right num">
                          {perpsPriceText(r.mark)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </>
      )}
    </Panel>
  );
}

"use client";

import Link from "next/link";
import type { Overview } from "../../lib/overview";
import { count, DASH, pctChange, usdShort } from "../format";
import { useLang } from "../i18n";
import { Toned } from "../markets/marketColumns";
import { catLabelFineT } from "../ui";
import { categoryHref, categoryRows } from "./overviewView";
import { Panel, PanelEmpty } from "./Panel";

// 品类资金分布(G5):这一轮快照里的市场按品类合计,和 24 小时前那个整点比。

/** 品类的 24h 成交变化不到 0.05% 显示成「0.0%」,颜色也跟着持平。 */
const FLAT_PCT = 0.0005;

export function CategoryPanel({ o, locale }: { o: Overview; locale: string }) {
  const { t } = useLang();
  const rows = categoryRows(o.categories.rows);
  const refAt = o.categories.refAt;
  const markets = o.kpi.vol24?.markets ?? 0;

  const refTime =
    refAt == null
      ? null
      : new Date(refAt * 1000).toLocaleString(locale, {
          month: "numeric",
          day: "numeric",
          hour: "2-digit",
          minute: "2-digit",
          hour12: false,
        });

  // 卡底只说「现在缺了什么」;平时的口径在标题旁边的口径标签里。
  const note = o.partial
    ? t("最近一轮快照没有读完，合计可能缺一截，这一轮先不和 24 小时前比。")
    : refAt == null
      ? t(
          "本站还没有 24 小时前的合计可比：记录不满一天，或者那个整点没有拍到。",
        )
      : undefined;

  return (
    <Panel
      title={t("品类资金分布")}
      className="ov-panel--tall ov-desktop"
      tools={
        <Link className="ov-more" href="/markets">
          {t("全市场总表")} →
        </Link>
      }
      caveat={
        <>
          <p>
            {t(
              "这一轮快照里的 {n} 个市场按品类合计（快照每轮读 24h 成交最大的 1,000 个市场）。占比是这个品类的 24h 成交占全部的比例；Polymarket 没有给品类的市场归在「其他」。",
              { n: count(markets) },
            )}
          </p>
          <p>
            {refTime
              ? t(
                  "「较 24h 前」：这个品类的 24h 成交合计，和 {time} 那个整点拍下的同一种合计比，变了百分之几。",
                  { time: refTime },
                )
              : t(
                  "「较 24h 前」：这个品类的 24h 成交合计，和 24 小时前那个整点拍下的同一种合计比，变了百分之几。",
                )}
          </p>
          <p>{t("点品类的名字，在全市场总表里只看这个品类。")}</p>
        </>
      }
      note={rows.length > 0 ? note : undefined}
    >
      {rows.length === 0 ? (
        <PanelEmpty>{t("还没有行情快照，品类分布是空的。")}</PanelEmpty>
      ) : (
        <table className="cat-table">
          <thead>
            <tr>
              <th scope="col">{t("品类")}</th>
              <th scope="col" className="is-right">
                {t("24h 成交")}
              </th>
              <th scope="col" className="is-right">
                {t("占比")}
              </th>
              <th
                scope="col"
                className="is-right"
                title={t(
                  "这个品类的 24h 成交合计，和 24 小时前那个整点拍下的合计比，变了百分之几。",
                )}
              >
                {t("较 24h 前")}
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const name =
                r.key === "" ? t("其他") : catLabelFineT(t, r.key, null);
              return (
                <tr key={r.key}>
                  <td>
                    <Link
                      href={categoryHref(r.key)}
                      title={t("在全市场总表里只看这个品类")}
                    >
                      {name}
                    </Link>
                    <span className="cat-table__n">
                      {t("{n} 个市场", { n: count(r.markets) })}
                    </span>
                    <span className="cat-table__bar" aria-hidden>
                      <span
                        style={{
                          width: `${Math.max(0, Math.min(100, (r.share ?? 0) * 100))}%`,
                        }}
                      />
                    </span>
                  </td>
                  <td className="is-right">
                    {r.vol24 == null ? (
                      <span className="faint">{DASH}</span>
                    ) : (
                      usdShort(r.vol24)
                    )}
                  </td>
                  <td className="is-right">
                    {r.share == null ? (
                      <span className="faint">{DASH}</span>
                    ) : (
                      `${(r.share * 100).toFixed(1)}%`
                    )}
                  </td>
                  <td className="is-right">
                    <Toned
                      value={r.change}
                      dead={FLAT_PCT}
                      text={pctChange(r.change)}
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </Panel>
  );
}

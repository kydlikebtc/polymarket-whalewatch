"use client";

import Link from "next/link";
import type { Overview } from "../../lib/overview";
import { filterCatKey } from "../../lib/siteFilterRules";
import { Sparkline } from "../charts/Sparkline";
import { count, DASH, pctChange, usdShort } from "../format";
import { useLang } from "../i18n";
import { Toned } from "../markets/marketColumns";
import { catLabelFineT } from "../ui";
import { categoryRows } from "./overviewView";
import { Panel, PanelEmpty } from "./Panel";

// 品类资金分布(G5):这一轮快照里的市场按品类合计,和 24 小时前那个整点比。
//
// 这张表说的是全站,不跟全局筛选走(筛了品类它也还是列全部品类,不然就只剩一行了)。
// 它反过来是筛选的一个入口:点品类的名字,这一页别的块就只看这个品类;选中的那一行
// 标出来,再点一次回到全部品类。每个品类自己的一页在品类看板(/category,标题条右边的链接)。
//
// 「近 7 天」(图表化 V7,2026-11-13):这个品类的 24h 成交每 4 小时一个点(那几个小时里最后
// 一个整点拍下的合计),最后一个点是这一轮的数。成交是金额,线是灰的;每行按自己的高低
// 撑开,纵轴至少撑开这一行最高点的四分之一,平的品类画出来是平的。

/** 品类的 24h 成交变化不到 0.05% 显示成「0.0%」,颜色也跟着持平。 */
const FLAT_PCT = 0.0005;
/** 近 7 天的线:纵轴至少撑开这一行最高点的这么多。 */
const WEEK_MIN_RANGE = 0.25;

function peakOf(points: readonly (number | null)[]): number {
  let m = 0;
  for (const v of points) if (v != null && v > m) m = v;
  return m;
}

export function CategoryPanel({
  o,
  cat,
  onPick,
  locale,
}: {
  o: Overview;
  /** 全局筛选现在选的品类;null = 全部。 */
  cat: string | null;
  /** 选一个品类,或者 null 回到全部品类。 */
  onPick: (cat: string | null) => void;
  locale: string;
}) {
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
        <Link className="ov-more" href="/category">
          {t("品类看板")} →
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
            {t(
              "市场数算的是快照里的全部市场，连总表默认不显示的两类（24h 成交不到 $1,000 的、短周期盘）也在内，所以会比筛选条里的数多一点。",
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
          <p>
            {t(
              "这个品类的 24h 成交，近 7 天每 4 小时一个点（那几个小时里最后一个整点拍下的合计），最后一个点是这一轮的数。只看形状；没拍到的那几个小时断开。",
            )}
          </p>
          <p>
            {t(
              "点品类的名字，这一页的榜单、热力图、日历、动作流和总表就只看这个品类，和在顶上的筛选条里选是一回事；再点一次回到全部品类。这张表自己不跟筛选走，列的一直是全部品类。",
            )}
          </p>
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
              <th
                scope="col"
                className="is-right cat-table__week"
                title={t(
                  "这个品类的 24h 成交，近 7 天每 4 小时一个点（那几个小时里最后一个整点拍下的合计），最后一个点是这一轮的数。只看形状；没拍到的那几个小时断开。",
                )}
              >
                {t("近 7 天")}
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
              const key = filterCatKey(r.key);
              const picked = cat === key;
              return (
                <tr key={r.key} data-picked={picked ? "1" : undefined}>
                  <td>
                    <button
                      type="button"
                      className="cat-table__pick"
                      aria-pressed={picked}
                      title={
                        picked ? t("回到全部品类") : t("这一页只看这个品类")
                      }
                      onClick={() => onPick(picked ? null : key)}
                    >
                      {name}
                    </button>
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
                  <td className="is-right cat-table__week">
                    <Sparkline
                      points={r.week?.points ?? null}
                      from={r.week?.from}
                      total={o.sparkSlots + 1}
                      width={72}
                      height={22}
                      minRange={
                        r.week ? peakOf(r.week.points) * WEEK_MIN_RANGE : 0
                      }
                      tone="neutral"
                      label={t("{cat}近 7 天的 24h 成交走势", { cat: name })}
                    />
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

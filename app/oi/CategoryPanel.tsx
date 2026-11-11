"use client";

import { count, pctChange, signedUsdShort, usdShort } from "../format";
import { Panel, PanelEmpty } from "../home/Panel";
import { useLang } from "../i18n";
import { Dash, Toned } from "../markets/marketColumns";
import { catLabelFineT } from "../ui";
import type { OiCategoryRow } from "./oiView";

// 未平仓量页的「按品类」:下面那张市场表里的市场(前 500 名里读数新鲜的二元市场)按品类
// 加起来,这个时间窗里各品类的未平仓量进出了多少、各有几个市场新钱进场或资金撤出。
//
// 和首页的品类资金分布一样,这张表不跟品类筛选走(列的一直是全部品类),反过来是筛选的
// 一个入口:点品类的名字,指标条里的市场合计和下面的市场表就只看这个品类,再点一次回到
// 全部。「只看自选」也不管它。

const FLAT_USD = 0.5;
const FLAT_PCT = 0.0005;

export function CategoryPanel({
  rows,
  cat,
  onPick,
  winLabel,
  ago,
}: {
  rows: OiCategoryRow[];
  cat: string | null;
  onPick: (cat: string | null) => void;
  /** 时间窗在表头上怎么写:1h / 4h / 24h / 7 日。 */
  winLabel: string;
  /** 句子里「和多久以前比」:「24 小时前」。 */
  ago: string;
}) {
  const { t } = useLang();
  return (
    <Panel
      title={t("按品类")}
      className="oi-cats"
      caveat={
        <>
          <p>
            {t(
              "下面那张表里的市场（成交前 500 名里读数新鲜的二元市场）按品类加。占比是占这些市场未平仓量合计的比例，不是占全站。Polymarket 没有给品类的市场归在「其他」。",
            )}
          </p>
          <p>
            {t(
              "增减只加有 {ago}读数的市场，市场数下面写着几个；新钱进场、资金撤出是这些市场里各有几个是这种读法（读法见下面那张表的口径）。",
              { ago },
            )}
          </p>
          <p>
            {t(
              "点品类的名字，指标条里的市场合计和下面的表就只看这个品类，和在顶上的筛选条里选是一回事；再点一次回到全部品类。这张表自己不跟筛选走。",
            )}
          </p>
        </>
      }
    >
      {rows.length === 0 ? (
        <PanelEmpty>{t("还没有市场的未平仓量读数。")}</PanelEmpty>
      ) : (
        <table className="cat-table oi-cat-table">
          <thead>
            <tr>
              <th scope="col">{t("品类")}</th>
              <th scope="col" className="is-right">
                {t("未平仓量")}
              </th>
              <th scope="col" className="is-right">
                {t("{w} 增减", { w: winLabel })}
              </th>
              <th scope="col" className="is-right oi-cat-table__wide">
                {t("新钱进场")}
              </th>
              <th scope="col" className="is-right oi-cat-table__wide">
                {t("资金撤出")}
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const picked = cat === r.key;
              const pct = r.ref > 0 ? r.delta / r.ref : null;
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
                      onClick={() => onPick(picked ? null : r.key)}
                    >
                      {catLabelFineT(t, r.key === "other" ? null : r.key, null)}
                    </button>
                    <span className="cat-table__n">
                      {r.matched < r.markets
                        ? t("{n} 个市场，{m} 个可比", {
                            n: count(r.markets),
                            m: count(r.matched),
                          })
                        : t("{n} 个市场", { n: count(r.markets) })}
                    </span>
                    <span className="cat-table__bar" aria-hidden>
                      <span
                        style={{
                          width: `${Math.max(0, Math.min(100, r.share * 100))}%`,
                        }}
                      />
                    </span>
                  </td>
                  <td className="is-right">
                    <span className="cell-stack">
                      <span>{usdShort(r.oi)}</span>
                      <span className="cell-sub">
                        {`${(r.share * 100).toFixed(1)}%`}
                      </span>
                    </span>
                  </td>
                  <td className="is-right">
                    {r.matched === 0 ? (
                      <Dash />
                    ) : (
                      <span className="cell-stack">
                        <Toned
                          value={r.delta}
                          dead={FLAT_USD}
                          text={signedUsdShort(r.delta)}
                        />
                        <span className="cell-sub">
                          <Toned
                            value={pct}
                            dead={FLAT_PCT}
                            text={pctChange(pct)}
                          />
                        </span>
                      </span>
                    )}
                  </td>
                  <td className="is-right oi-cat-table__wide">
                    {count(r.readings.new_money)}
                  </td>
                  <td className="is-right oi-cat-table__wide">
                    {count(r.readings.outflow)}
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

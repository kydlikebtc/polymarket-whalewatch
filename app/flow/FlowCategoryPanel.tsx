"use client";

import type { FlowSiteWindow, FlowSums } from "../../lib/flowBoard";
import { FLOW_LAYER_FLOOR_USD } from "../../lib/flowRules";
import { count, signedUsdShort, usdShort } from "../format";
import { Panel, PanelEmpty } from "../home/Panel";
import { useLang } from "../i18n";
import { Dash, Toned, usdPlain } from "../markets/marketColumns";
import { catLabelFineT } from "../ui";
import {
  grossOf,
  netBuyOf,
  shareOf,
  sharePct,
  type FlowCategoryRow,
  type FlowOtherRow,
} from "./flowView";

// 资金流向页的「按品类」:下面那张表里的市场(这一轮行情快照的成交前 1,000 名)按品类加,
// 这个时间窗里各品类的大单买卖、买入占比,聪明钱和新钱包是在买还是在卖。表脚是没列进
// 市场表的几份(掉出前 1,000 的市场、字典外的小市场、短周期涨跌盘)和全站合计,加起来就是
// 全站。
//
// 和未平仓量页的品类表一样,这张表不跟品类筛选走(列的一直是全部品类),反过来是筛选的
// 一个入口:点品类的名字,下面的市场表就只看这个品类,再点一次回到全部。

const FLAT_USD = 0.5;

function NetCell({ s }: { s: FlowSums }) {
  const { t } = useLang();
  if (s.fills === 0) return <span className="faint">$0</span>;
  return (
    <span
      title={t("买入 {b} · 卖出 {s} · {n} 笔", {
        b: usdShort(s.buy),
        s: usdShort(s.sell),
        n: count(s.fills),
      })}
    >
      <Toned
        value={netBuyOf(s)}
        dead={FLAT_USD}
        text={signedUsdShort(netBuyOf(s))}
      />
    </span>
  );
}

function Cells({
  whale,
  smart,
  fresh,
  share,
  lower,
}: {
  whale: FlowSums;
  smart: FlowSums;
  fresh: FlowSums;
  share: number | null;
  /** 时间窗里有没读全的小时:合计是下限。 */
  lower?: boolean;
}) {
  const { t } = useLang();
  const gross = grossOf(whale);
  return (
    <>
      <td className="is-right">
        <span className="cell-stack">
          <span
            title={t("买入 {b} · 卖出 {s} · {n} 笔", {
              b: usdShort(whale.buy),
              s: usdShort(whale.sell),
              n: count(whale.fills),
            })}
          >
            {(lower ? "≥ " : "") + usdShort(gross)}
          </span>
          {share != null ? (
            <span className="cell-sub">{sharePct(share)}</span>
          ) : null}
        </span>
      </td>
      <td className="is-right">
        {gross > 0 ? sharePct(shareOf(whale.buy, whale.sell)) : <Dash />}
      </td>
      <td className="is-right">
        <NetCell s={whale} />
      </td>
      <td className="is-right fl-cat-table__wide">
        <NetCell s={smart} />
      </td>
      <td className="is-right fl-cat-table__wide">
        <NetCell s={fresh} />
      </td>
    </>
  );
}

export function FlowCategoryPanel({
  rows,
  others,
  site,
  cat,
  onPick,
  winLabel,
}: {
  rows: FlowCategoryRow[];
  others: FlowOtherRow[];
  site: FlowSiteWindow | null;
  cat: string | null;
  onPick: (cat: string | null) => void;
  /** 时间窗在表头上怎么写:1h / 4h / 24h / 7 日。 */
  winLabel: string;
}) {
  const { t } = useLang();
  const otherLabel = (r: FlowOtherRow): string =>
    r.key === "unlisted"
      ? t("掉出前 1,000 名的市场（{n} 个）", { n: count(r.group.markets) })
      : r.key === "outside"
        ? t("不在快照字典里的小市场")
        : t("短周期涨跌盘");
  const lower = site != null && site.missing > 0;
  return (
    <Panel
      title={t("按品类")}
      className="fl-cats"
      caveat={
        <>
          <p>
            {t(
              "下面那张表里的市场（这一轮行情快照的成交前 1,000 名，短周期涨跌盘除外）按品类加，只加这一段有成交的。大单买卖下面的百分比是占全站大单买卖的比例；Polymarket 没有给品类的市场归在「其他」。",
            )}
          </p>
          <p>
            {t(
              "表脚是没列进市场表的几份：这一段掉出了前 1,000 名的市场、从没进过前 1,000 名的小市场（不在本站的快照字典里，只有合计）、短周期涨跌盘（只有合计），最后一行是全站。逐行四舍五入，加起来可能差几美元。",
            )}
          </p>
          <p>
            {t(
              "净买入是主动买入减主动卖出：正数是这一段开仓、加仓的多，负数是平仓、减仓的多。聪明钱、新钱包两列按单笔 ≥ {usd} 算，不跟最小金额走。",
              { usd: usdPlain(FLOW_LAYER_FLOOR_USD) },
            )}
          </p>
          <p>
            {t(
              "点品类的名字，下面的市场表就只看这个品类，和在顶上的筛选条里选是一回事；再点一次回到全部品类。这张表自己不跟筛选走。",
            )}
          </p>
        </>
      }
    >
      {rows.length === 0 && others.length === 0 ? (
        <PanelEmpty>{t("这一段还没有读全的大单成交。")}</PanelEmpty>
      ) : (
        <table className="cat-table fl-cat-table">
          <thead>
            <tr>
              <th scope="col">{t("品类")}</th>
              <th scope="col" className="is-right">
                {t("大单买卖 {w}", { w: winLabel })}
              </th>
              <th scope="col" className="is-right">
                {t("买入占比")}
              </th>
              <th scope="col" className="is-right">
                {t("净买入")}
              </th>
              <th scope="col" className="is-right fl-cat-table__wide">
                {t("聪明钱净买入")}
              </th>
              <th scope="col" className="is-right fl-cat-table__wide">
                {t("新钱包净买入")}
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const picked = cat === r.key;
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
                  <Cells
                    whale={r.whale}
                    smart={r.smart}
                    fresh={r.fresh}
                    share={r.share}
                  />
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            {others.map((r) => (
              <tr key={r.key} className="fl-cat-table__other">
                <td>{otherLabel(r)}</td>
                <Cells
                  whale={r.group.whale}
                  smart={r.group.smart}
                  fresh={r.group.fresh}
                  share={r.share}
                />
              </tr>
            ))}
            {site ? (
              <tr className="fl-cat-table__total">
                <td>{t("全站")}</td>
                <Cells
                  whale={site.whale}
                  smart={site.smart}
                  fresh={site.fresh}
                  share={null}
                  lower={lower}
                />
              </tr>
            ) : null}
          </tfoot>
        </table>
      )}
    </Panel>
  );
}

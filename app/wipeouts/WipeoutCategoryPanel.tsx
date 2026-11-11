"use client";

import type { WipeoutTotals } from "../../lib/wipeoutBoard";
import { sharePct } from "../flow/flowView";
import { count, usdShort } from "../format";
import { Panel, PanelEmpty } from "../home/Panel";
import { useLang } from "../i18n";
import { catLabelFineT } from "../ui";
import {
  costLower,
  holdersLower,
  type WipeoutCategoryRow,
} from "./wipeoutView";

// 结算清零页的「按品类」:这个时间窗里结算的市场按事件的品类加,各品类清零了多少建仓成本、
// 占全站多少、多少人。表脚是全站合计(市场表没截断时,各品类加起来就是它)。
//
// 和资金流向页的品类表一样,这张表不跟品类筛选走(列的一直是全部品类),反过来是筛选的一个
// 入口:点品类的名字,下面的市场表就只看这个品类,再点一次回到全部。

function Cells({
  totals,
  share,
}: {
  totals: WipeoutTotals;
  share: number | null;
}) {
  const { t } = useLang();
  return (
    <>
      <td className="is-right">
        <span className="cell-stack">
          <span>{(costLower(totals) ? "≥ " : "") + usdShort(totals.cost)}</span>
          {share != null ? (
            <span className="cell-sub">{sharePct(share)}</span>
          ) : null}
        </span>
      </td>
      <td className="is-right">
        {(holdersLower(totals) ? "≥ " : "") + count(totals.holders)}
      </td>
      <td className="is-right wo-cat-table__wide">
        {totals.unread > 0 ? (
          <span title={t("名单没读到的市场：不知道，不是没人")}>
            {count(totals.unread)}
          </span>
        ) : (
          <span className="faint">0</span>
        )}
      </td>
    </>
  );
}

export function WipeoutCategoryPanel({
  rows,
  site,
  cat,
  onPick,
  winLabel,
  listCap,
  truncated,
}: {
  rows: WipeoutCategoryRow[];
  site: WipeoutTotals | null;
  cat: string | null;
  onPick: (cat: string | null) => void;
  /** 时间窗在表头上怎么写:1h / 4h / 24h / 7 日。 */
  winLabel: string;
  /** 名单是上游前多少名。 */
  listCap: number;
  /** 市场太多,表里只有最新的那些:各品类加起来比全站少。 */
  truncated: boolean;
}) {
  const { t } = useLang();
  return (
    <Panel
      title={t("按品类")}
      className="wo-cats"
      caveat={
        <>
          <p>
            {t(
              "这个时间窗里结算的市场按事件的品类加（本站的事件分类缓存）；查不到品类的归在「其他」。清零成本下面的百分比是占全站清零成本的比例。",
            )}
          </p>
          <p>
            {t(
              "「≥」是下限：这个品类里有名单满了的市场（只算了前 {cap} 名）、名单没读到的，或者有人查不到建仓成本。",
              { cap: listCap },
            )}
          </p>
          <p>
            {t(
              "点品类的名字，下面的市场表就只看这个品类，和在顶上的筛选条里选是一回事；再点一次回到全部品类。这张表自己不跟筛选走。",
            )}
          </p>
        </>
      }
      note={
        truncated ? (
          <div>
            {t(
              "这个时间窗里结算的市场太多，市场表只给了最新的那些，各品类加起来比全站少。",
            )}
          </div>
        ) : undefined
      }
    >
      {rows.length === 0 ? (
        <PanelEmpty>{t("这个时间窗里还没有记下结算的市场。")}</PanelEmpty>
      ) : (
        <table className="cat-table wo-cat-table">
          <thead>
            <tr>
              <th scope="col">{t("品类")}</th>
              <th scope="col" className="is-right">
                {t("清零成本 {w}", { w: winLabel })}
              </th>
              <th scope="col" className="is-right">
                {t("人数")}
              </th>
              <th scope="col" className="is-right wo-cat-table__wide">
                {t("没读到名单")}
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
                      {t("{n} 个市场", { n: count(r.totals.markets) })}
                    </span>
                    <span className="cat-table__bar" aria-hidden>
                      <span
                        style={{
                          width: `${Math.max(0, Math.min(100, (r.share ?? 0) * 100))}%`,
                        }}
                      />
                    </span>
                  </td>
                  <Cells totals={r.totals} share={r.share} />
                </tr>
              );
            })}
          </tbody>
          {site ? (
            <tfoot>
              <tr className="wo-cat-table__total">
                <td>
                  {t("全站")}
                  <span className="cat-table__n">
                    {t("{n} 个市场", { n: count(site.markets) })}
                  </span>
                </td>
                <Cells totals={site} share={null} />
              </tr>
            </tfoot>
          ) : null}
        </table>
      )}
    </Panel>
  );
}

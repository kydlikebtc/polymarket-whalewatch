"use client";

import { SiteA } from "../Link";
import { useState } from "react";
import type { WipeoutLoserRow } from "../../lib/wipeoutBoard";
import { AmountBar } from "../charts/Bars";
import { count, usdShort } from "../format";
import { Panel, PanelEmpty } from "../home/Panel";
import { shortWallet } from "../home/overviewView";
import { useLang } from "../i18n";
import { agoText } from "../markets/marketColumns";
import { Tag, WalletLink } from "../ui";

// 结算清零页的「单笔最大的清零」(Coinglass「最大单笔爆仓」的对应物):这个时间窗里全站一个
// 钱包在一个市场里被清零的建仓成本,前 20 名。只列成本查得到的;每个市场本站只记清零成本
// 最多的 10 个钱包,所以这里不会漏掉大的。不跟品类筛选、「只看自选」走:说的是全站。
//
// 先画 10 行,和旁边按品类那张表差不多高,下面一颗钮显示其余的。手机上三列放不下:钱包那一列
// 收掉,钱包挪到市场名下面那一行的开头(.wo-loser-table__who,桌面上不显示)。
//
// 清零成本那一列每行一根灰的横条(图表化 V20),按这 20 行里最大的那一笔画满,和表格里的金额条
// (V4)一个画法。

/** 先画几行。 */
const FIRST_ROWS = 10;

export function WipeoutLosersPanel({
  rows,
  nowSec,
  winLabel,
  listCap,
}: {
  rows: WipeoutLoserRow[];
  nowSec: number;
  winLabel: string;
  listCap: number;
}) {
  const { t } = useLang();
  const [showAll, setShowAll] = useState(false);
  const shown = showAll ? rows : rows.slice(0, FIRST_ROWS);
  const hidden = rows.length - shown.length;
  // 按全部 20 行的最大值画,点「显示其余」之后前 10 行的条不变。
  const maxCost = rows.reduce((m, r) => Math.max(m, r.cost ?? 0), 0);
  return (
    <Panel
      title={t("单笔最大的清零 {w}", { w: winLabel })}
      className="wo-losers"
      caveat={
        <>
          <p>
            {t(
              "这个时间窗里全站一个钱包在一个市场里被清零的建仓成本（不含手续费），从大到小。每个结算的市场本站记清零成本最多的 10 个钱包，只列查得到成本的。说的是全站，不跟品类筛选和「只看自选」走。",
            )}
          </p>
          <p>
            {t(
              "名单是上游按份额排的前 {cap} 名，不是按成本：名单满了的市场里，名单外可能还有成本更高的人。「两边都有」是读名单那一刻这个钱包也在赢的一侧（对冲、做市），这一笔不等于它在这个市场里亏了这么多。",
              { cap: listCap },
            )}
          </p>
          <p>
            {t(
              "只有拿到结算的人：结算前卖掉的不在里面。点钱包打开钱包档案，点市场打开市场卡。",
            )}
          </p>
        </>
      }
      note={
        hidden > 0 ? (
          <div className="dt__more">
            <button
              type="button"
              className="ds-btn ds-btn--sm"
              onClick={() => setShowAll(true)}
            >
              {t("显示其余 {n} 行", { n: count(hidden) })}
            </button>
          </div>
        ) : undefined
      }
    >
      {rows.length === 0 ? (
        <PanelEmpty>{t("这个时间窗里还没有查得到成本的清零。")}</PanelEmpty>
      ) : (
        <table className="cat-table wo-loser-table">
          <thead>
            <tr>
              <th scope="col">{t("钱包")}</th>
              <th scope="col">{t("市场")}</th>
              <th scope="col" className="is-right">
                {t("清零成本")}
              </th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={`${r.conditionId}:${r.rank}`}>
                <td>
                  <span className="cell-stack cell-stack--start">
                    <WalletLink address={r.wallet}>
                      {shortWallet(r.wallet)}
                    </WalletLink>
                    {r.bothSides ? (
                      <span
                        title={t(
                          "读名单那一刻这个钱包也在赢的一侧：可能是对冲或做市，这一笔不等于它在这个市场里的盈亏",
                        )}
                      >
                        <Tag>{t("两边都有")}</Tag>
                      </span>
                    ) : null}
                  </span>
                </td>
                <td className="wo-loser-table__market">
                  <SiteA
                    href={`/market/${r.conditionId}`}
                    target="_blank"
                    rel="noreferrer"
                    title={t("新标签打开市场卡")}
                  >
                    {r.title || r.slug || r.conditionId}
                  </SiteA>
                  <span className="cell-sub">
                    <span className="wo-loser-table__who">
                      <WalletLink address={r.wallet}>
                        {shortWallet(r.wallet)}
                      </WalletLink>
                      {r.bothSides ? " · " + t("两边都有") : ""}
                      {" · "}
                    </span>
                    {t("押了 {o} · {ago}结算", {
                      o: r.loserName ?? t("输的一边"),
                      ago: agoText(r.closedAt, nowSec, t),
                    })}
                  </span>
                </td>
                <td className="is-right wo-loser-table__cost">
                  <div className="cell-chart">
                    <span className="cell-stack">
                      <span>{usdShort(r.cost)}</span>
                      <span className="cell-sub">
                        {t("{n} 份", { n: count(r.shares) })}
                      </span>
                    </span>
                    <AmountBar value={r.cost} max={maxCost} />
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Panel>
  );
}

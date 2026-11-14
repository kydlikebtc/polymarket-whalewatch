"use client";

import { ChartLegend, type LegendItem } from "../../charts/ChartLegend";
import { SegmentBar } from "../../charts/Bars";
import { Treemap } from "../../charts/Treemap";
import { count } from "../../format";
import { useLang } from "../../i18n";
import {
  categoryParts,
  holdingTiles,
  HOLDING_TILES,
  partColor,
  type HoldingLike,
} from "./walletCharts";

// 钱包档案的两张小图(图表化 V30,2026-11-14),数都是档案已经拿到的,不多请求:
//   - HoldingsMap:「当前持仓」表上面一张方块树图,面积是市值,颜色是浮盈亏 %(和持仓榜的
//     仓位地图同一把尺),点一块进市场卡;
//   - CategoryBar:「专攻类别」一根分段条,前 4 个品类各一个系列色,其余并成灰的「其他」,
//     下面的图例写名字和占比。

export function HoldingsMap({
  holdings,
}: {
  holdings: readonly HoldingLike[];
}) {
  const { t } = useLang();
  const { items, hidden } = holdingTiles(holdings, {
    value: t("市值"),
    pnl: t("浮动盈亏"),
  });
  if (items.length < 2) return null;
  return (
    <div className="wd-hold-map">
      <Treemap
        items={items}
        ariaLabel={t(
          "当前持仓的方块树图：面积是市值，颜色是浮盈亏百分比，点一块打开市场卡。",
        )}
      />
      <div className="wd-hold-map__note">
        {t(
          "面积是市值，颜色是浮盈亏 %（绿赚红亏，±50% 封顶）；点一块打开市场卡。",
        )}
        {hidden > 0
          ? ` ${t("只画了市值最大的 {n} 个，其余 {m} 个在下面的表里。", {
              n: HOLDING_TILES,
              m: count(hidden),
            })}`
          : ""}
      </div>
    </div>
  );
}

export function CategoryBar({
  categories,
}: {
  categories: readonly { category: string; share: number }[];
}) {
  const { t } = useLang();
  const parts = categoryParts(categories);
  if (parts.length === 0) return null;
  const pct = (s: number): string =>
    s < 0.01 ? "<1%" : `${Math.round(s * 100)}%`;
  const legend: LegendItem[] = parts.map((p) => ({
    label: (
      <>
        {t(p.name)} <b>{pct(p.share)}</b>
      </>
    ),
    color: partColor(p),
    shape: "box",
  }));
  return (
    <div className="wd-cat-bar">
      <SegmentBar
        segments={parts.map((p) => ({
          key: p.category ?? "other",
          share: p.share,
          color: partColor(p),
          title: `${t(p.name)} ${pct(p.share)}`,
        }))}
      />
      <ChartLegend items={legend} />
    </div>
  );
}

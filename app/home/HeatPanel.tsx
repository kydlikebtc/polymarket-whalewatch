"use client";

import Link from "next/link";
import type { CSSProperties } from "react";
import { HOME_HEAT_CELLS } from "../../lib/overviewRules";
import type { FilterWindow } from "../../lib/siteFilterRules";
import { Treemap, type TreemapItem } from "../charts/Treemap";
import { centsChange, priceCents, usdShort } from "../format";
import { useLang } from "../i18n";
import {
  HEAT_CAP,
  heatCells,
  heatTone,
  scopedHref,
  type DashLists,
  type PanelScope,
} from "./overviewView";
import { Panel, PanelEmpty } from "./Panel";

// 市场热力图的预览(G6):成交最大的几十个市场,面积是 24h 成交,颜色是价格变化。
// 颜色看哪个时间窗跟着全局筛选走;面积一直是 24h 成交(上游只给这一个窗口的成交)。
// 标题条右边链到完整的热力图页(/heatmap:按品类分组、能换面积和颜色,下面还有品类 ×
// 时间的格子)。

/**
 * 图例上的七格:跌到封顶、跌四成、跌一成、持平,涨的三格对称。和图上的块用同一个算法
 * 上色(深浅按平方根走,所以中间两格取在封顶值的一成和四成上,看着是匀的)。
 */
const LEGEND_STEPS = [-1, -0.4, -0.1, 0, 0.1, 0.4, 1];

export function HeatPanel({
  lists: l,
  win,
  scopeEmpty,
  busy,
  scope,
  className,
}: {
  lists: DashLists;
  /** 全局筛选的时间窗:颜色看这段时间的价格变化。 */
  win: FilterWindow;
  /** 筛选之后一个可以画的市场都没有的时候说什么;没筛是 null。 */
  scopeEmpty: string | null;
  busy: boolean;
  /** 在品类页上:链接带上那个品类和筛选条的时间窗、最小金额(overviewView.ts 的 PanelScope)。 */
  scope?: PanelScope | null;
  /** 加在面板上的类(首页上它和全站走势一排,手机上收掉:ov-desktop)。 */
  className?: string;
}) {
  const { t } = useLang();
  const cells = heatCells(l.top, HOME_HEAT_CELLS, win);
  const heatCap = HEAT_CAP[win];
  const cap = Math.round(heatCap * 100);
  // 逐个写成字面量:翻译覆盖率测试只认得 t("…") 字面量。
  const winName: Record<FilterWindow, string> = {
    "1h": t("1 小时"),
    "4h": t("4 小时"),
    "24h": t("24 小时"),
    "7d": t("7 天"),
  };
  const winTab: Record<FilterWindow, string> = {
    "1h": "1h",
    "4h": "4h",
    "24h": "24h",
    "7d": t("7 日"),
  };
  const items: TreemapItem[] = cells.map((c) => {
    const { tone, pct } = heatTone(c.ch, heatCap);
    return {
      key: c.conditionId,
      value: c.vol24,
      tone,
      pct,
      href: `/market/${c.conditionId}`,
      title: t("{title} · 24h 成交 {vol} · {win} {ch} · 现价 {price}", {
        title: c.title,
        vol: usdShort(c.vol24),
        win: winTab[win],
        ch: centsChange(c.ch),
        price: priceCents(c.price),
      }),
      label: c.title,
      sub: centsChange(c.ch),
    };
  });
  // 4 小时的涨跌是本站两轮快照相减:四小时前那一轮没拍到,整张图就没有颜色。
  const noRef = win === "4h" && l.asOf != null && l.priceRefs["4h"] == null;

  return (
    <Panel
      actions
      title={t("市场热力图")}
      className={className ? `ov-panel--heat ${className}` : "ov-panel--heat"}
      busy={busy}
      tools={
        <Link className="ov-more" href={scopedHref("/heatmap", scope)}>
          {t("完整热力图")} →
        </Link>
      }
      caveat={
        <>
          <p>
            {t(
              "面积是 24h 成交，颜色是所选时间窗（现在是{win}）里的价格变化：绿涨红跌，变得越多越深，±{cap}¢ 封顶；±0.5¢ 以内和没有读数的是灰的。",
              { win: winName[win], cap },
            )}
          </p>
          <p>
            {t(
              "时间窗跟着顶上的筛选条走，越长封顶值越宽（1 小时 ±3¢、4 小时 ±5¢、24 小时 ±10¢、7 天 ±20¢）。面积不跟时间窗走，一直是 24h 成交。",
            )}
          </p>
          <p>
            {t(
              "只画 24h 成交最大的 {n} 个市场（不含短周期盘）。块太小放不下名字的时候只留颜色，鼠标停上去看得到全名和数；点一块打开它的市场卡。",
              { n: HOME_HEAT_CELLS },
            )}
          </p>
        </>
      }
      note={
        items.length > 0 ? (
          <>
            <div className="heat-legend">
              <span>{t("面积 = 24h 成交")}</span>
              <span>{t("颜色 = {win}的价格变化", { win: winName[win] })}</span>
              <span className="heat-legend__scale" aria-hidden>
                <span>{`−${cap}¢`}</span>
                {LEGEND_STEPS.map((step) => {
                  const { tone, pct } = heatTone(step * heatCap, heatCap);
                  const style: CSSProperties & Record<"--heat", string> = {
                    "--heat": `${pct}%`,
                  };
                  return (
                    <span
                      key={step}
                      className="heat-legend__swatch"
                      data-tone={tone}
                      style={style}
                    />
                  );
                })}
                <span>{`+${cap}¢`}</span>
              </span>
            </div>
            {noRef ? (
              <div>
                {t(
                  "4 小时前那一轮快照本站没有拍到，这个时间窗现在没有颜色。换一个时间窗，或者等下一轮快照。",
                )}
              </div>
            ) : null}
          </>
        ) : undefined
      }
    >
      {items.length === 0 ? (
        <PanelEmpty>
          {l.asOf == null
            ? t("还没有行情快照，热力图是空的。")
            : (scopeEmpty ?? t("表里现在没有可以排的市场。"))}
        </PanelEmpty>
      ) : (
        <Treemap items={items} ariaLabel={t("市场热力图")} />
      )}
    </Panel>
  );
}

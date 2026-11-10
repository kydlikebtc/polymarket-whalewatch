"use client";

import type { CSSProperties } from "react";
import type { Overview } from "../../lib/overview";
import { HOME_HEAT_CELLS } from "../../lib/overviewRules";
import { Treemap, type TreemapItem } from "../charts/Treemap";
import { centsChange, priceCents, usdShort } from "../format";
import { useLang } from "../i18n";
import { HEAT_CAP, heatCells, heatTone } from "./overviewView";
import { Panel, PanelEmpty } from "./Panel";

// 市场热力图的预览(G6):成交最大的几十个市场,面积是 24h 成交,颜色是 24 小时的价格变化。

/**
 * 图例上的七格:跌到封顶、跌四成、跌一成、持平,涨的三格对称。和图上的块用同一个算法
 * 上色(深浅按平方根走,所以中间两格取在封顶值的一成和四成上,看着是匀的)。
 */
const LEGEND_STEPS = [-1, -0.4, -0.1, 0, 0.1, 0.4, 1].map((k) => k * HEAT_CAP);

export function HeatPanel({ o }: { o: Overview }) {
  const { t } = useLang();
  const cells = heatCells(o.top, HOME_HEAT_CELLS);
  const cap = Math.round(HEAT_CAP * 100);
  const items: TreemapItem[] = cells.map((c) => {
    const { tone, pct } = heatTone(c.ch);
    return {
      key: c.conditionId,
      value: c.vol24,
      tone,
      pct,
      href: `/market/${c.conditionId}`,
      title: t("{title} · 24h 成交 {vol} · 24h {ch} · 现价 {price}", {
        title: c.title,
        vol: usdShort(c.vol24),
        ch: centsChange(c.ch),
        price: priceCents(c.price),
      }),
      label: c.title,
      sub: centsChange(c.ch),
    };
  });

  return (
    <Panel
      title={t("市场热力图")}
      className="ov-panel--heat"
      caveat={
        <>
          <p>
            {t(
              "面积是 24h 成交，颜色是 24 小时的价格变化：绿涨红跌，变得越多越深，±{cap}¢ 封顶；±0.5¢ 以内和上游没给变化的是灰的。",
              { cap },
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
          <div className="heat-legend">
            <span>{t("面积 = 24h 成交")}</span>
            <span>{t("颜色 = 24h 价格变化")}</span>
            <span className="heat-legend__scale" aria-hidden>
              <span>{`−${cap}¢`}</span>
              {LEGEND_STEPS.map((step) => {
                const { tone, pct } = heatTone(step);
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
        ) : undefined
      }
    >
      {items.length === 0 ? (
        <PanelEmpty>{t("还没有行情快照，热力图是空的。")}</PanelEmpty>
      ) : (
        <Treemap items={items} ariaLabel={t("市场热力图")} />
      )}
    </Panel>
  );
}

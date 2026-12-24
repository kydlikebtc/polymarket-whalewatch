"use client";

import { useCallback, useMemo, useState, type CSSProperties } from "react";
import { catLabel } from "../../lib/categoryLabel";
import {
  MAP_PER_WALLET,
  MAP_TILES,
  MAP_WALLETS,
  type HoldingsMap as MapData,
  type MapTile,
} from "../../lib/holdingsMap";
import { GroupedTreemap, type TreemapGroup } from "../charts/GroupedTreemap";
import type { TreemapItem } from "../charts/Treemap";
import { count, signedUsdShort, usdShort } from "../format";
import { tileBudget } from "../heatmap/heatmapView";
import { heatTone, shortWallet } from "../home/overviewView";
import { Panel, PanelEmpty } from "../home/Panel";
import { useLang } from "../i18n";
import { Segmented } from "../ui";
import { useElementWidth } from "../useElementWidth";
import {
  MAP_PCT_CAP,
  mapTone,
  pctText,
  pnlPct,
  tileLabel,
  type MapGrouping,
} from "./holdingsMapView";

// 持仓榜最上面的聪明钱仓位地图(图表化 V24,2026-11-13;Coinglass 爆仓热力图的对应物):
// 按品类分组的方块树图,一块是一个市场的一边,面积是聪明钱在这一边的现值合计,颜色是
// 浮盈亏 %;切到「按钱包」一组是一个钱包,一块是它的一个仓。数是 /api/holdings 的 map
// (lib/holdingsMap.ts,整张快照,不跟上面的筛选走),上色在 ./holdingsMapView.ts,块的
// 样子和热力图页同一个 GroupedTreemap。点一块在新标签页打开市场卡。只是展示。

/** 比这窄(手机)按钱包只画前几个钱包,组的标题条才写得下名字。 */
const NARROW_PX = 640;
const NARROW_WALLETS = 6;

/** 图例的几格(封顶值当 1),和热力图页同一套。 */
const LEGEND_STEPS = [-1, -0.4, -0.1, 0, 0.1, 0.4, 1];

export function HoldingsMap({ map }: { map: MapData | null | undefined }) {
  const { t, localPath } = useLang();
  const [by, setBy] = useState<MapGrouping>("cat");
  const [shown, setShown] = useState<number | null>(null);
  const onShown = useCallback((n: number) => setShown(n), []);
  const [box, boxWidth] = useElementWidth();
  const narrow = boxWidth != null && boxWidth < NARROW_PX;

  const item = useCallback(
    (x: MapTile, keyPrefix: string, withWallets: boolean): TreemapItem => {
      const pct = pnlPct(x);
      const { tone, pct: ink } = mapTone(pct);
      const side = x.outcome ? `${x.title} · ${x.outcome}` : x.title;
      const facts = [
        t("市值 {v}", { v: usdShort(x.valueUsd) }),
        t("浮盈亏 {v}（{p}）", {
          v: signedUsdShort(x.unrealizedUsd),
          p: pctText(pct),
        }),
      ];
      if (withWallets) {
        facts.push(t("{n} 个钱包", { n: count(x.wallets) }));
      }
      return {
        key: `${keyPrefix}${x.conditionId}:${x.outcomeIndex}`,
        value: x.valueUsd,
        tone,
        pct: ink,
        href: `/market/${x.conditionId}`,
        title: `${side}\n${facts.join(" · ")}`,
        label: tileLabel(x.short || x.title, x.outcome),
        sub: pctText(pct),
      };
    },
    [t],
  );

  const groups = useMemo<TreemapGroup[]>(() => {
    if (!map) return [];
    if (by === "cat") {
      return map.byCat.map((g) => {
        const total = g.tiles.reduce((a, x) => a + x.valueUsd, 0);
        const name = t(catLabel(g.category));
        return {
          key: g.key,
          label: name,
          sub: usdShort(total),
          pickTitle: t("{name}：画出来的这几块合计 {v}", {
            name,
            v: usdShort(total),
          }),
          items: g.tiles.map((x) => item(x, "", true)),
        };
      });
    }
    const wallets = narrow
      ? map.byWallet.slice(0, NARROW_WALLETS)
      : map.byWallet;
    return wallets.map((g) => {
      const name = g.name ?? shortWallet(g.wallet);
      return {
        key: g.wallet,
        label: name,
        sub: `${usdShort(g.valueUsd)} ${pctText(pnlPct(g))}`,
        onPick: () =>
          window.open(
            localPath(`/wallet/${g.wallet.toLowerCase()}`),
            "_blank",
            "noopener,noreferrer",
          ),
        pickTitle: t(
          "{name}：{n} 个仓合计 {v}，浮盈亏 {pnl}。点一下打开钱包档案",
          {
            name,
            n: count(g.positions),
            v: usdShort(g.valueUsd),
            pnl: signedUsdShort(g.unrealizedUsd),
          },
        ),
        items: g.tiles.map((x) => item(x, `${g.wallet}:`, false)),
      };
    });
  }, [map, by, item, t, narrow]);

  const tiles = groups.reduce((a, g) => a + g.items.length, 0);
  const cap = `${Math.round(MAP_PCT_CAP * 100)}%`;

  const caveat = (
    <>
      <p>
        {t(
          "下面那张表的同一张持仓快照，整张画，不跟上面的持有时长、最少钱包、结算进度和搜索走；口径也一样：一个钱包在一边的仓成本和现值都不到门槛的不算，两边差不多大的对冲仓两边都不算。",
        )}
      </p>
      <p>
        {t(
          "按品类：一块是一个市场的一边（押 Yes 的聪明钱和押 No 的聪明钱各是一块），面积是这一边的现值合计，按市场所在事件的品类分组，最多画现值最大的 {n} 块。按钱包：一组是一个钱包，现值最大的 {w} 个钱包，每个画它最大的 {k} 个仓（手机上只画前 {m} 个钱包）；组的标题写着这个钱包所有仓的合计和浮盈亏，点标题打开钱包档案。",
          {
            n: count(MAP_TILES),
            w: count(MAP_WALLETS),
            k: count(MAP_PER_WALLET),
            m: NARROW_WALLETS,
          },
        )}
      </p>
      <p>
        {t(
          "颜色是浮盈亏 %：现值 ÷ 成本 − 1，和表里「浮盈亏」同一个成本口径（不含手续费）。绿的赚、红的亏，越多越深，到 ±{cap} 封顶；±1% 以内算持平。上色沿用热力图的规矩。",
          { cap },
        )}
      </p>
      <p>
        {t(
          "画多少块看地方多大，块太小放不下名字的只留颜色，鼠标停上去看得到全名和数；点一块在新标签页打开市场卡。只是展示，不进信号与战绩。",
        )}
      </p>
    </>
  );

  const tools = (
    <Segmented<MapGrouping>
      ariaLabel={t("怎么分组")}
      value={by}
      onChange={setBy}
      options={[
        { value: "cat", label: t("按品类") },
        { value: "wallet", label: t("按钱包") },
      ]}
    />
  );

  const note =
    tiles > 0 ? (
      <>
        <div className="heat-legend">
          <span>{t("面积 = 现在的市值")}</span>
          <span>{t("颜色 = 浮盈亏 %")}</span>
          <span className="heat-legend__scale" aria-hidden>
            <span>{`−${cap}`}</span>
            {LEGEND_STEPS.map((step) => {
              const { tone, pct } = heatTone(step, 1, 0);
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
            <span>{`+${cap}`}</span>
          </span>
        </div>
        {shown != null && map ? (
          <div>
            {by === "cat"
              ? t(
                  "画了 {n} 块：快照里一共 {total} 块（市场的一边）可以画，按市值从大到小。",
                  { n: count(shown), total: count(map.sides) },
                )
              : t(
                  "画了 {g} 个钱包的 {n} 个仓：快照里一共 {total} 个钱包有仓，按市值从大到小。",
                  {
                    g: count(groups.length),
                    n: count(shown),
                    total: count(map.wallets),
                  },
                )}
          </div>
        ) : null}
      </>
    ) : undefined;

  return (
    <Panel
      actions
      title={t("聪明钱仓位地图")}
      className="ov-panel--heat hold-map"
      caveat={caveat}
      tools={tools}
      note={note}
    >
      <div ref={box} className="hold-map__box">
        {tiles === 0 ? (
          <PanelEmpty>{t("这张快照里没有算了人头的仓。")}</PanelEmpty>
        ) : (
          <GroupedTreemap
            key={by}
            groups={groups}
            ariaLabel={
              by === "cat"
                ? t("聪明钱仓位地图，按品类分组")
                : t("聪明钱仓位地图，按钱包分组")
            }
            maxItems={tileBudget}
            onShown={onShown}
          />
        )}
      </div>
    </Panel>
  );
}

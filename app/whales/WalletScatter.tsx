"use client";

import { useMemo, useState } from "react";
import type { PoolWhaleRow, WhaleBoardTable } from "../../lib/whalesBoard";
import { ChartLegend, type LegendItem } from "../charts/ChartLegend";
import { ScatterChart, type ScatterAxis } from "../charts/ScatterChart";
import type { ScatterPoint } from "../charts/scatterGeometry";
import { count, signedUsdShort, usdShort } from "../format";
import { shortWallet } from "../home/overviewView";
import { Panel, PanelEmpty } from "../home/Panel";
import { useLang } from "../i18n";
import { catLabelFineT, Segmented } from "../ui";
import { useElementWidth } from "../useElementWidth";
import {
  PNL_C,
  pnlRange,
  SCATTER_LABELS,
  SCATTER_LABELS_NARROW,
  walletScatter,
  winBounds,
  type ScatterSpan,
  type ScatterWho,
} from "./walletScatter";

// 鲸鱼页两块大单面板下面的钱包分布(图表化 V22,2026-11-13;Coinglass 没有直接的对应物,
// 是「谁在赚、赚得稳不稳、现在押了多少」三件事放进一张图)。一个钱包一个点:横轴是近 7 天
// 或近 30 天的盈亏(对称对数),纵轴是本站的胜率,面积是现在的敞口;池内的蓝、官方榜的橙
// (散点里只用这两个类别色,色盲下也分得开)。图模型在 ./walletScatter.ts。点一个点在新
// 标签页打开钱包档案。只是展示。

const POOL = "var(--ww-series-1)";
const BOARD = "var(--ww-series-2)";
const R_MAX = 14;
/** 没有敞口读数的点也要看得见、点得中(直径 8px)。 */
const R_MIN = 4;
/** 比这窄(手机)名字只写一半,和散点图自己的窄屏一致。 */
const NARROW_PX = 440;
/** 点旁边的名字最多这么长。 */
const NAME_MAX = 14;

const clip = (s: string): string =>
  s.length > NAME_MAX ? `${s.slice(0, NAME_MAX - 1)}…` : s;

const pct = (v: number): string => `${Math.round(v * 100)}%`;

export function WalletScatter({
  pool,
  week,
  month,
}: {
  /** 整个池子(不跟品类和搜索走)。 */
  pool: readonly PoolWhaleRow[];
  week: WhaleBoardTable;
  month: WhaleBoardTable;
}) {
  const { t, localPath } = useLang();
  const [who, setWho] = useState<ScatterWho>("both");
  const [span, setSpan] = useState<ScatterSpan>("30d");
  const [box, boxWidth] = useElementWidth();
  const labels =
    boxWidth != null && boxWidth < NARROW_PX
      ? SCATTER_LABELS_NARROW
      : SCATTER_LABELS;
  const model = useMemo(
    () => walletScatter(pool, { week, month }, who, span, labels),
    [pool, week, month, who, span, labels],
  );
  const dots = model.dots;
  const spanText = span === "7d" ? t("近 7 天盈亏") : t("近 30 天盈亏");

  const points = useMemo<ScatterPoint[]>(
    () =>
      dots.map((d): ScatterPoint => {
        const p: ScatterPoint = {
          x: d.pnl,
          y: d.winRate,
          size: d.exposure ?? 0,
          color: d.from === "pool" ? POOL : BOARD,
        };
        if (d.label) {
          p.label = clip(d.name ?? shortWallet(d.address));
          // 右半边的名字写在左边,不出图。
          p.labelSide = d.pnl > 0 ? "l" : "r";
        }
        return p;
      }),
    [dots],
  );

  const xr = pnlRange(dots.map((d) => d.pnl));
  const yr = winBounds(dots.map((d) => d.winRate));
  const x: ScatterAxis = {
    kind: "symlog",
    c: PNL_C,
    min: xr.min,
    max: xr.max,
    fmt: (v) => (v === 0 ? "0" : signedUsdShort(v)),
    title: spanText,
  };
  const y: ScatterAxis = {
    kind: "linear",
    min: yr.min,
    max: yr.max,
    fmt: pct,
    title: t("胜率"),
  };

  const nPool = dots.filter((d) => d.from === "pool").length;
  const nBoard = dots.length - nPool;
  const legend: LegendItem[] = [];
  if (who !== "board") {
    legend.push({
      label: t("聪明钱池 {n} 个", { n: count(nPool) }),
      color: POOL,
      shape: "dot",
    });
  }
  if (who !== "pool") {
    legend.push({
      label:
        span === "7d"
          ? t("官方周榜 {n} 个", { n: count(nBoard) })
          : t("官方月榜 {n} 个", { n: count(nBoard) }),
      color: BOARD,
      shape: "dot",
    });
  }

  const notes: string[] = [];
  if (model.noPnl > 0) {
    notes.push(
      t("{n} 个池内钱包还没有这段时间的盈亏读数，没画。", {
        n: count(model.noPnl),
      }),
    );
  }
  if (model.noWin > 0) {
    notes.push(
      t(
        "{n} 个钱包本站没有胜率读数（做市商不算胜率，官方榜上本站没读过的钱包也没有），没画。",
        { n: count(model.noWin) },
      ),
    );
  }

  const caveat = (
    <>
      <p>
        {t(
          "一个钱包一个点。横轴是这段时间的盈亏，按对称对数画：±$10k 以内是线性的，往外按数量级收，几个大赢家不会把其余的挤成一团。纵轴是本站的胜率：已结算的市场里赚钱的比例，和下面池子表那一列是同一个数。面积是现在的敞口（还开着的仓的现值）。",
        )}
      </p>
      <p>
        {t(
          "蓝点是聪明钱池里的钱包，盈亏是本站从上游 1 个月盈亏曲线算出的近 7 天或近 30 天变化。橙点是 Polymarket 官方周榜（7 天）或月榜（30 天）上、不在池里的钱包，盈亏是榜上写的那个数；本站读过它才有胜率；敞口只有池内钱包才拍，不在池里的橙点都画成最小的。同时在池里和榜上的钱包只画一次，画成蓝点。",
        )}
      </p>
      <p>
        {t(
          "整个池子和整张榜，不跟上面的品类筛选和下面的搜索走。名字写在盈亏离零最远的几个点旁边（两边都画时池内、榜上各两个）。悬停、点按或用方向键看一个钱包；点一下（手机上点两下）在新标签页打开它的钱包档案。研究读数，不是信号，不进信号与战绩。",
        )}
      </p>
    </>
  );

  const tools = (
    <>
      <Segmented<ScatterWho>
        ariaLabel={t("画哪些钱包")}
        value={who}
        onChange={setWho}
        options={[
          { value: "pool", label: t("池内") },
          { value: "board", label: t("官方榜") },
          { value: "both", label: t("两个都看") },
        ]}
      />
      <Segmented<ScatterSpan>
        ariaLabel={t("盈亏的时间段")}
        value={span}
        onChange={setSpan}
        options={[
          { value: "7d", label: t("近 7 天") },
          { value: "30d", label: t("近 30 天") },
        ]}
      />
    </>
  );

  const empty = (): string => {
    if (who === "board" && (span === "7d" ? week : month).readAt == null) {
      return span === "7d"
        ? t("还没读到过官方周榜。")
        : t("还没读到过官方月榜。");
    }
    return t("这段时间还没有既有盈亏、又有胜率读数的钱包。");
  };

  return (
    <Panel
      actions
      title={t("钱包分布")}
      className="wh-scatter"
      caveat={caveat}
      tools={tools}
      note={
        notes.length > 0 ? (
          <>
            {notes.map((n) => (
              <div key={n}>{n}</div>
            ))}
          </>
        ) : undefined
      }
    >
      <div ref={box}>
        {dots.length === 0 ? (
          <PanelEmpty>{empty()}</PanelEmpty>
        ) : (
          <>
            <ChartLegend
              items={legend}
              note={t("面积是现在的敞口 · 点一个点打开钱包档案")}
            />
            <ScatterChart
              points={points}
              x={x}
              y={y}
              height={340}
              heightNarrow={280}
              rMin={R_MIN}
              rMax={R_MAX}
              ariaLabel={t(
                "钱包分布：{n} 个钱包，横轴是{s}，纵轴是胜率，面积是现在的敞口。用左右方向键逐个查看，回车在新标签页打开钱包档案。",
                { n: count(dots.length), s: spanText },
              )}
              tip={(i) => {
                const d = dots[i];
                if (!d) return null;
                const exposure =
                  d.exposure == null
                    ? d.from === "pool"
                      ? t("持仓快照里没有")
                      : t("不在池里，不拍")
                    : `${d.exposureFull ? "" : "≥ "}${usdShort(d.exposure)}`;
                return (
                  <>
                    <div className="wh-scatter__who">
                      {d.name ?? shortWallet(d.address)}
                      <span className="faint">
                        {" · "}
                        {d.from === "pool" ? t("聪明钱池") : t("官方盈利榜")}
                      </span>
                    </div>
                    <div className="tp-tip__row">
                      {spanText}
                      <b>{signedUsdShort(d.pnl)}</b>
                    </div>
                    <div className="tp-tip__row">
                      {t("胜率")}
                      <b>
                        {pct(d.winRate)}
                        {d.settled != null
                          ? t("（{n} 个已结算）", { n: count(d.settled) })
                          : ""}
                      </b>
                    </div>
                    <div className="tp-tip__row">
                      {t("现在的敞口")}
                      <b>{exposure}</b>
                    </div>
                    {d.mainCat ? (
                      <div className="tp-tip__row">
                        {t("主攻品类")}
                        <b>
                          {catLabelFineT(t, d.mainCat, null)}
                          {d.mainCatShare != null
                            ? ` ${pct(d.mainCatShare)}`
                            : ""}
                        </b>
                      </div>
                    ) : null}
                    {d.rank != null ? (
                      <div className="tp-tip__row">
                        {span === "7d" ? t("周榜名次") : t("月榜名次")}
                        <b>#{d.rank}</b>
                      </div>
                    ) : null}
                  </>
                );
              }}
              onOpen={(i) => {
                const a = dots[i]?.address;
                if (a) {
                  window.open(
                    localPath(`/wallet/${a.toLowerCase()}`),
                    "_blank",
                    "noopener,noreferrer",
                  );
                }
              }}
            />
          </>
        )}
      </div>
    </Panel>
  );
}

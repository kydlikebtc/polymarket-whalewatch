"use client";

import Link from "next/link";
import { useState } from "react";
import {
  FLAT_PRICE_DIFF,
  MOVER_QUIET_MIN_HOURS,
  MOVERS_PER_WINDOW,
  SURGE_MIN_VOL24_USD,
  SURGE_ROWS,
  type MoverWindow,
} from "../../lib/overviewRules";
import type { FilterWindow } from "../../lib/siteFilterRules";
import { centsChange, priceCents, timesText, usdShort } from "../format";
import { useLang } from "../i18n";
import { namedOutcome, Toned } from "../markets/marketColumns";
import { catLabelFineT, Segmented, Tag } from "../ui";
import { scopedHref, type DashLists, type PanelScope } from "./overviewView";
import { Panel, PanelEmpty } from "./Panel";

// 异动榜(G3)和放量榜(G4),一块面板两张榜。数在 lib/boardLists.ts 排好了,这里只摆。
//
//   异动:一个时间窗里价格变得最多的市场。时间窗跟着顶上的全局筛选走(1h / 4h / 24h /
//         7 日);5 分和 30 分比筛选条上最短的还短,是这一栏自己的,点了只改这一栏。
//         全局的时间窗一换,这一栏回到跟着它走。
//   放量:24h 成交是 7 日日均的几倍。它的口径是固定的,不跟时间窗走。

type Tab = "movers" | "surge";
type ShortWindow = "5m" | "30m";

const clock = (sec: number, locale: string): string =>
  new Date(sec * 1000).toLocaleTimeString(locale, {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });

export function MoversPanel({
  lists: l,
  win: globalWin,
  scopeEmpty,
  busy,
  locale,
  scope,
}: {
  lists: DashLists;
  /** 全局筛选的时间窗。 */
  win: FilterWindow;
  /** 筛选之后一个可以排的市场都没有的时候说什么;没筛是 null。 */
  scopeEmpty: string | null;
  busy: boolean;
  locale: string;
  /** 在品类页上:链接带上那个品类(overviewView.ts 的 PanelScope)。 */
  scope?: PanelScope | null;
}) {
  const { t } = useLang();
  const [tab, setTab] = useState<Tab>("movers");
  // 记着是在哪个全局时间窗底下点的:全局的一换,这个选择就不作数了。
  const [short, setShort] = useState<{
    under: FilterWindow;
    pick: ShortWindow;
  } | null>(null);
  const win: MoverWindow =
    short && short.under === globalWin ? short.pick : globalWin;
  const list = l.movers[win];
  // 逐个写成字面量:翻译覆盖率测试只认得 t("…") 字面量。
  const winLabel: Record<MoverWindow, string> = {
    "5m": t("5 分钟"),
    "30m": t("30 分钟"),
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

  const quietTip =
    win === "24h"
      ? t(
          "近 24 小时里，本站没有读到这个市场单笔 $2,000 以上的主动成交（读全了至少 {n} 个整点小时）。",
          { n: MOVER_QUIET_MIN_HOURS },
        )
      : l.quietSpan
        ? t(
            "{from} 到 {to}，本站没有读到这个市场单笔 $2,000 以上的主动成交。",
            {
              from: clock(l.quietSpan.since, locale),
              to: clock(l.quietSpan.through, locale),
            },
          )
        : undefined;

  const noSnapshot = t("还没有行情快照，榜单是空的。");
  const noMarkets = scopeEmpty ?? t("表里现在没有可以排的市场。");
  const moversEmpty =
    list == null
      ? l.asOf == null
        ? noSnapshot
        : l.markets === 0
          ? noMarkets
          : win === "5m" || win === "30m" || win === "4h"
            ? l.stale
              ? t("行情快照停了，这个时间窗现在没有数。")
              : t(
                  "{win}前那一轮快照本站没有拍到，这个时间窗现在没有数。换一个时间窗，或者等下一轮快照。",
                  { win: winLabel[win] },
                )
            : noMarkets
      : list.length === 0
        ? t("这个时间窗里没有市场的价格变动超过 0.5¢。")
        : null;
  const surgeEmpty =
    l.surge == null
      ? noSnapshot
      : l.markets === 0
        ? noMarkets
        : l.surge.length === 0
          ? t(
              "现在没有市场的 24h 成交超过自己的 7 日日均（只排 24h 成交 {usd} 以上、上线满 7 天的）。",
              { usd: usdShort(SURGE_MIN_VOL24_USD) },
            )
          : null;

  const price = (outcome0: string | null, p: number | null): string =>
    namedOutcome(outcome0)
      ? `${namedOutcome(outcome0)} ${priceCents(p)}`
      : priceCents(p);

  return (
    <Panel
      title={tab === "movers" ? t("异动榜") : t("放量榜")}
      className="ov-panel--tall"
      busy={busy}
      tools={
        <Segmented<Tab>
          ariaLabel={t("看异动榜还是放量榜")}
          options={[
            { label: t("异动"), value: "movers" },
            { label: t("放量"), value: "surge" },
          ]}
          value={tab}
          onChange={setTab}
        />
      }
      caveat={
        tab === "movers" ? (
          <>
            <p>
              {t(
                "涨跌是价格差：+4.2¢ 就是概率涨了 4.2 个百分点。只排 24h 成交 $1k 以上、不是短周期盘的市场，每个时间窗列变得最多的 {n} 个。",
                { n: MOVERS_PER_WINDOW },
              )}
            </p>
            <p>
              {t(
                "时间窗跟着顶上的筛选条走。5 分和 30 分是这一栏自己的，比筛选条上最短的还短；筛选条上的时间窗一换，这一栏就回到跟着它走。",
              )}
            </p>
            <p>
              {t(
                "5 分钟、30 分钟、4 小时是本站两轮快照的价格相减，1 小时、24 小时、7 天是 Polymarket 给的数。",
              )}
            </p>
            <p>
              {t(
                "「无大单」只在 1 小时和 24 小时标：那段时间里本站没有读到这个市场单笔 $2,000 以上的主动成交。它不跟筛选条上的最小金额走。没有标的不等于有大单，也可能是本站那段时间没有读全。",
              )}
            </p>
          </>
        ) : (
          <>
            <p>
              {t(
                "倍数 = 24h 成交 ÷ 7 日日均（7 日成交 ÷ 7）。3.0× 就是这 24 小时的成交是平时一天的三倍。成交是 Polymarket 给的数。",
              )}
            </p>
            <p>
              {t(
                "只排 24h 成交 {usd} 以上、倍数大于 1、不是短周期盘的市场，列倍数最大的 {n} 个。上线不满 7 天的不排：它的 7 日成交几乎就是全部成交，除以 7 得出的日均偏小，倍数是虚高的。",
                { usd: usdShort(SURGE_MIN_VOL24_USD), n: SURGE_ROWS },
              )}
            </p>
            <p>
              {scope
                ? t(
                    "最大是 7.0×：7 天的成交全在这 24 小时里。放量榜不跟筛选条上的时间窗和最小金额走，只列这个品类的市场。",
                  )
                : t(
                    "最大是 7.0×：7 天的成交全在这 24 小时里。放量榜不跟筛选条上的时间窗和最小金额走，只跟品类和自选走。",
                  )}
            </p>
          </>
        )
      }
    >
      <div className="ov-subbar">
        {tab === "movers" ? (
          <div className="filter-row">
            <span className="filter-row__label">{t("时间窗")}</span>
            <Segmented<MoverWindow>
              ariaLabel={t("异动榜的时间窗")}
              options={[
                { label: t("5 分"), value: "5m" },
                { label: t("30 分"), value: "30m" },
                { label: winTab[globalWin], value: globalWin },
              ]}
              value={win}
              onChange={(v) =>
                setShort(
                  v === "5m" || v === "30m"
                    ? { under: globalWin, pick: v }
                    : null,
                )
              }
            />
          </div>
        ) : (
          <>
            <span className="filter-row__label">
              {t("24h 成交 ÷ 7 日日均")}
            </span>
            <Link
              className="ov-more ov-subbar__end"
              href={scopedHref("/markets", scope, [["sort", "surge"]])}
            >
              {t("在总表里按量比排")} →
            </Link>
          </>
        )}
      </div>
      {tab === "movers" ? (
        moversEmpty ? (
          <PanelEmpty>{moversEmpty}</PanelEmpty>
        ) : (
          <ol
            className="mv-list"
            aria-label={t("{win}异动榜", { win: winLabel[win] })}
          >
            {(list ?? []).map((m, i) => (
              <li key={m.conditionId} className="mv-row">
                <span className="mv-row__rank">{i + 1}</span>
                <div className="mv-row__main">
                  <a
                    href={`/market/${m.conditionId}`}
                    target="_blank"
                    rel="noreferrer"
                    title={t("新标签打开市场卡")}
                  >
                    {m.title || m.conditionId}
                  </a>
                  <div className="mv-row__sub">
                    <span>{catLabelFineT(t, m.category, m.subcategory)}</span>{" "}
                    <span>
                      {t("24h 成交 {usd}", { usd: usdShort(m.vol24) })}
                    </span>{" "}
                    {m.quiet === true ? (
                      <span title={quietTip}>
                        <Tag>{t("无大单")}</Tag>
                      </span>
                    ) : null}
                  </div>
                </div>
                <div className="mv-row__nums">
                  <span className="mv-row__ch">
                    <Toned
                      value={m.ch}
                      dead={FLAT_PRICE_DIFF}
                      text={centsChange(m.ch)}
                    />
                  </span>
                  <span className="mv-row__price">
                    {price(m.outcome0, m.price)}
                  </span>
                </div>
              </li>
            ))}
          </ol>
        )
      ) : surgeEmpty ? (
        <PanelEmpty>{surgeEmpty}</PanelEmpty>
      ) : (
        <ol className="mv-list" aria-label={t("放量榜")}>
          {(l.surge ?? []).map((s, i) => (
            <li key={s.conditionId} className="mv-row">
              <span className="mv-row__rank">{i + 1}</span>
              <div className="mv-row__main">
                <a
                  href={`/market/${s.conditionId}`}
                  target="_blank"
                  rel="noreferrer"
                  title={t("新标签打开市场卡")}
                >
                  {s.title || s.conditionId}
                </a>
                <div className="mv-row__sub">
                  <span>{catLabelFineT(t, s.category, s.subcategory)}</span>{" "}
                  <span>{t("24h 成交 {usd}", { usd: usdShort(s.vol24) })}</span>{" "}
                  <span>
                    {t("7 日日均 {usd}", { usd: usdShort(s.dayAvg) })}
                  </span>
                </div>
              </div>
              <div className="mv-row__nums">
                <span
                  className="mv-row__ch"
                  title={t("24h 成交是 7 日日均的 {x} 倍", {
                    x: s.ratio.toFixed(2),
                  })}
                >
                  {timesText(s.ratio)}
                </span>
                <span className="mv-row__price">
                  {price(s.outcome0, s.price)}
                </span>
              </div>
            </li>
          ))}
        </ol>
      )}
    </Panel>
  );
}

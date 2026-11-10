"use client";

import { useState } from "react";
import type { Mover, Overview } from "../../lib/overview";
import {
  DEFAULT_MOVER_WINDOW,
  FLAT_PRICE_DIFF,
  MOVER_QUIET_MIN_HOURS,
  MOVERS_PER_WINDOW,
  type MoverWindow,
} from "../../lib/overviewRules";
import { centsChange, priceCents, usdShort } from "../format";
import { useLang } from "../i18n";
import { namedOutcome, Toned } from "../markets/marketColumns";
import { catLabelFineT, Segmented, Tag } from "../ui";
import { Panel, PanelEmpty } from "./Panel";

// 异动榜(G3):四个时间窗里价格变得最多的市场。数在 lib/overview.ts 算好了,这里只摆。

const clock = (sec: number, locale: string): string =>
  new Date(sec * 1000).toLocaleTimeString(locale, {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });

export function MoversPanel({ o, locale }: { o: Overview; locale: string }) {
  const { t } = useLang();
  const [win, setWin] = useState<MoverWindow>(DEFAULT_MOVER_WINDOW);
  const list = o.movers[win];
  // 逐个写成字面量:翻译覆盖率测试只认得 t("…") 字面量。
  const winLabel: Record<MoverWindow, string> = {
    "5m": t("5 分钟"),
    "30m": t("30 分钟"),
    "1h": t("1 小时"),
    "24h": t("24 小时"),
  };

  const quietTip =
    win === "24h"
      ? t(
          "近 24 小时里，本站没有读到这个市场单笔 $2,000 以上的主动成交（读全了至少 {n} 个整点小时）。",
          { n: MOVER_QUIET_MIN_HOURS },
        )
      : o.quietSpan
        ? t(
            "{from} 到 {to}，本站没有读到这个市场单笔 $2,000 以上的主动成交。",
            {
              from: clock(o.quietSpan.since, locale),
              to: clock(o.quietSpan.through, locale),
            },
          )
        : undefined;

  const empty =
    list == null
      ? o.asOf == null
        ? t("还没有行情快照，榜单是空的。")
        : win === "5m" || win === "30m"
          ? o.stale
            ? t("行情快照停了，这个时间窗现在没有数。")
            : t(
                "{win}前那一轮快照本站没有拍到，这个时间窗现在没有数。换一个时间窗，或者等下一轮快照。",
                { win: winLabel[win] },
              )
          : t("表里现在没有可以排的市场。")
      : list.length === 0
        ? t("这个时间窗里没有市场的价格变动超过 0.5¢。")
        : null;

  return (
    <Panel
      title={t("异动榜")}
      className="ov-panel--tall"
      tools={
        <Segmented<MoverWindow>
          ariaLabel={t("异动榜的时间窗")}
          options={[
            { label: t("5 分"), value: "5m" },
            { label: t("30 分"), value: "30m" },
            { label: "1h", value: "1h" },
            { label: "24h", value: "24h" },
          ]}
          value={win}
          onChange={setWin}
        />
      }
      caveat={
        <>
          <p>
            {t(
              "涨跌是价格差：+4.2¢ 就是概率涨了 4.2 个百分点。只排 24h 成交 $1k 以上、不是短周期盘的市场，每个时间窗列变得最多的 {n} 个。",
              { n: MOVERS_PER_WINDOW },
            )}
          </p>
          <p>
            {t(
              "5 分钟和 30 分钟是本站两轮快照的价格相减，1 小时和 24 小时是 Polymarket 给的数。",
            )}
          </p>
          <p>
            {t(
              "「无大单」只在 1 小时和 24 小时标：那段时间里本站没有读到这个市场单笔 $2,000 以上的主动成交。没有标的不等于有大单，也可能是本站那段时间没有读全。",
            )}
          </p>
        </>
      }
    >
      {empty ? (
        <PanelEmpty>{empty}</PanelEmpty>
      ) : (
        <ol
          className="mv-list"
          aria-label={t("{win}异动榜", { win: winLabel[win] })}
        >
          {(list as Mover[]).map((m, i) => (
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
                  <span>{t("24h 成交 {usd}", { usd: usdShort(m.vol24) })}</span>{" "}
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
                  {namedOutcome(m.outcome0)
                    ? `${namedOutcome(m.outcome0)} ${priceCents(m.price)}`
                    : priceCents(m.price)}
                </span>
              </div>
            </li>
          ))}
        </ol>
      )}
    </Panel>
  );
}

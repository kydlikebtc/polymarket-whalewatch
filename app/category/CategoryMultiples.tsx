"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import type { CategoryMultiples as Multiples } from "../../lib/categoryMultiples";
import {
  CATEGORY_MULTIPLES_OI_DAYS,
  CATEGORY_MULTIPLES_VOL_DAYS,
  categoryHref,
} from "../../lib/categoryRules";
import { TimePanes } from "../charts/TimePanes";
import { pctChange, usdShort } from "../format";
import { Panel, PanelEmpty } from "../home/Panel";
import { useLang } from "../i18n";
import { Toned } from "../markets/marketColumns";
import { Segmented } from "../ui";
import {
  multiplesModel,
  type MultipleCard,
  type MultiplesAxis,
  type MultiplesScale,
} from "./multiplesView";

// 品类表上方的小倍图(图表化 V14,2026-11-13;Coinglass 各币种小卡的对应物):一个品类一张小卡,
// 顺序和品类表一样。上面一条是近 30 个 UTC 日每天单笔 ≥ $2k 的成交(柱),下面一条是近 7 天
// 每个整点的事件未平仓量(线)。缺省「同一刻度」:同一个指标所有卡一把尺,高低直接比;切到
// 「各自刻度」每张卡按自己的读数撑满,看形状。数在 /api/category 的 multiples
// (lib/categoryMultiples.ts),图模型在 ./multiplesView.ts。只是展示。

const H = 40;
const VOL_FILL = "var(--ww-series-1)";
const OI_LINE = "var(--ww-series-3)";
/** 7 天的未平仓量变化不到 0.05% 算持平(和品类表的「较 24h 前」一样)。 */
const FLAT_PCT = 0.0005;

const blank = () => "";

export function CategoryMultiples({
  keys,
  multiples,
  locale,
  catName,
}: {
  /** 品类表的行(品类名),按这个顺序画卡。 */
  keys: readonly string[];
  multiples: Multiples | null;
  locale: string;
  catName: (key: string) => string;
}) {
  const { t } = useLang();
  const [scale, setScale] = useState<MultiplesScale>("shared");
  const m = useMemo(
    () => (multiples ? multiplesModel(keys, multiples) : null),
    [keys, multiples],
  );

  const dayText = (sec: number): string =>
    new Date(sec * 1000).toLocaleDateString(locale, {
      month: "numeric",
      day: "numeric",
      timeZone: "UTC",
    });
  const hourText = (sec: number): string =>
    new Date(sec * 1000).toLocaleString(locale, {
      month: "numeric",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });

  const caveat = (
    <>
      <p>
        {t(
          "一个品类一张卡，顺序和下面的表一样。柱子是近 {d} 个 UTC 日每天单笔 ≥ $2k 的成交，和品类页「成交额历史」是同一份日聚合：更小的单子不在里面，所以比表里的 24h 成交少。浅色的那天窗口没盖住全天，是下限；灰底的那天本站没有聚合，不知道。",
          { d: CATEGORY_MULTIPLES_VOL_DAYS },
        )}
      </p>
      <p>
        {t(
          "线是近 {d} 天每个整点拍下的事件未平仓量：那一刻行情快照里（成交前 1,000 名）的市场所在的事件，同一个事件只算一次，和未平仓量页按品类堆叠的是同一种数。没拍到的整点断开。卡上的变化是最近一个整点比 {d} 天里最早拍到的那个。",
          { d: CATEGORY_MULTIPLES_OI_DAYS },
        )}
      </p>
      <p>
        {t(
          "同一刻度：所有卡的柱子用同一把尺，线也用同一把尺（从 0 起），高低可以直接比，小品类会贴着底。各自刻度：每张卡按自己的读数撑满，看的是形状，不能跨卡比高低。只是展示，不进信号与战绩。",
        )}
      </p>
    </>
  );

  const tools = (
    <Segmented<MultiplesScale>
      ariaLabel={t("刻度")}
      value={scale}
      onChange={setScale}
      options={[
        { value: "shared", label: t("同一刻度") },
        { value: "own", label: t("各自刻度") },
      ]}
    />
  );
  const title = t("各品类走势");

  if (!m || m.cards.length === 0 || (!m.vol && !m.oi)) {
    return (
      <Panel title={title} className="cat-mult" caveat={caveat}>
        <PanelEmpty>
          {t("还没有日聚合，也还没有拍过分品类的整点合计。")}
        </PanelEmpty>
      </Panel>
    );
  }

  const shared = scale === "shared";
  const lastVol = m.vol ? m.vol.slots[m.vol.slots.length - 1] : null;
  const lastOi = m.oi ? m.oi.slots[m.oi.slots.length - 1] : null;
  const notes: string[] = [];
  if (lastVol) {
    notes.push(
      t("成交到 {day}（UTC）为止：日聚合在 UTC 零点过后补前一天。", {
        day: dayText(lastVol.t0),
      }),
    );
  }
  if (lastOi) {
    notes.push(
      t("未平仓量到 {time} 那个整点为止。", { time: hourText(lastOi.t0) }),
    );
  }

  return (
    <Panel
      actions
      title={title}
      className="cat-mult"
      caveat={caveat}
      tools={tools}
      note={
        <>
          {notes.map((n) => (
            <div key={n}>{n}</div>
          ))}
        </>
      }
    >
      <div className="cat-mult__grid">
        {m.cards.map((c) => (
          <Card
            key={c.key}
            card={c}
            name={catName(c.key)}
            vol={m.vol}
            oi={m.oi}
            shared={shared}
            dayText={dayText}
            hourText={hourText}
          />
        ))}
      </div>
    </Panel>
  );
}

function Card({
  card,
  name,
  vol,
  oi,
  shared,
  dayText,
  hourText,
}: {
  card: MultipleCard;
  name: string;
  vol: MultiplesAxis | null;
  oi: MultiplesAxis | null;
  shared: boolean;
  dayText: (sec: number) => string;
  hourText: (sec: number) => string;
}) {
  const { t } = useLang();
  return (
    <div className="cat-mult__card">
      <div className="cat-mult__name">
        <Link href={categoryHref(card.key)}>{name}</Link>
      </div>
      {vol ? (
        <>
          <div className="cat-mult__row">
            <span>{t("{d} 天成交", { d: CATEGORY_MULTIPLES_VOL_DAYS })}</span>
            <b>
              <span>{usdShort(card.volSum)}</span>
            </b>
          </div>
          <TimePanes
            spark
            from={vol.from}
            to={vol.to}
            slots={vol.slots}
            ariaLabel={t("{name}：近 {d} 个 UTC 日每天单笔 ≥ $2k 的成交", {
              name,
              d: CATEGORY_MULTIPLES_VOL_DAYS,
            })}
            panes={[
              {
                kind: "bars",
                h: H,
                axis: blank,
                fill: VOL_FILL,
                values: card.vol,
                ...(shared ? { max: vol.max } : {}),
              },
            ]}
            tip={(i) => {
              const s = vol.slots[i];
              const v = card.vol[i];
              return (
                <>
                  <div>{dayText(s.t0)} (UTC)</div>
                  {s.missing || v == null ? (
                    <div className="faint">{t("这一天本站没有聚合")}</div>
                  ) : (
                    <>
                      <div className="tp-tip__row">
                        {t("单笔 ≥ $2k 的成交")}
                        <b>{usdShort(v)}</b>
                      </div>
                      {s.partial ? (
                        <div className="faint">
                          {t("窗口没盖住全天，是下限")}
                        </div>
                      ) : null}
                    </>
                  )}
                </>
              );
            }}
          />
        </>
      ) : null}
      {oi ? (
        <>
          <div className="cat-mult__row">
            <span>{t("未平仓量")}</span>
            <b>
              <span>{usdShort(card.oiLast?.v ?? null)}</span>{" "}
              <Toned
                value={card.oiChange}
                dead={FLAT_PCT}
                text={pctChange(card.oiChange)}
                title={t("最近一个整点比 {d} 天里最早拍到的那个", {
                  d: CATEGORY_MULTIPLES_OI_DAYS,
                })}
              />
            </b>
          </div>
          <TimePanes
            spark
            from={oi.from}
            to={oi.to}
            slots={oi.slots}
            ariaLabel={t("{name}：近 {d} 天每个整点的事件未平仓量", {
              name,
              d: CATEGORY_MULTIPLES_OI_DAYS,
            })}
            panes={[
              {
                kind: "line",
                h: H,
                axis: blank,
                series: [
                  {
                    points: card.oi,
                    color: OI_LINE,
                    width: 1.5,
                    fill: true,
                  },
                ],
                ...(shared ? { min: 0, max: oi.max } : {}),
              },
            ]}
            tip={(i) => {
              const s = oi.slots[i];
              const p = card.oi[i];
              return (
                <>
                  <div>{hourText(s.t0)}</div>
                  {p == null ? (
                    <div className="faint">{t("这个整点没有拍到")}</div>
                  ) : (
                    <div className="tp-tip__row">
                      {t("未平仓量")}
                      <b>{usdShort(p.v)}</b>
                    </div>
                  )}
                </>
              );
            }}
          />
        </>
      ) : null}
    </div>
  );
}

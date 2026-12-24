"use client";

import { SiteA } from "../../Link";
import { useEffect, useState } from "react";
import type { LadderView } from "../../../lib/ladderBoard";
import type { EventPerp } from "../../../lib/perps/pairs";
import { BarList, Dumbbell } from "../../charts/Bars";
import { centsChange, priceCents } from "../../format";
import { useLang } from "../../i18n";
import { perpsPriceText } from "../../perps/perpsView";
import { Tag } from "../../ui";
import {
  ladderNumberText,
  medianText,
  perpComparable,
  rungFor,
  sumDevText,
} from "./ladderView";

// 事件页的「隐含分布」（Y12，T35）：这个事件是阶梯盘（同一个问题问了几个门槛或几个区间）时，把每一格的价格画出来，
// 标出隐含中位数和 24 小时前的中位数，有倒挂就列出来；配上了永续（T33）的再标永续现价落在哪一格。
// 区间盘画概率柱（BarList），阈值盘画每格「现在 vs 24 小时前」（Dumbbell，0–100¢），都是现成的图表组件。
// 数来自 /api/ladders（本站每 10 分钟随收益循环读一次 gamma 事件行），不是阶梯盘就什么都不画。

type TFn = (zh: string, params?: Record<string, string | number>) => string;

function kindTitle(kind: LadderView["kind"], t: TFn): string {
  if (kind === "range") return t("隐含分布（区间盘）");
  if (kind === "up") return t("隐含分布（向上的门槛）");
  return t("隐含分布（向下的门槛）");
}

function LadderBlock({
  view,
  perp,
  t,
}: {
  view: LadderView;
  perp: EventPerp | null;
  t: TFn;
}) {
  const medRung = rungFor(view, view.median);
  const med24Rung = rungFor(view, view.median24);
  const perpOk = perp != null && perpComparable(view, perp.markPrice);
  const perpRung = perpOk ? rungFor(view, perp!.markPrice) : null;
  const tags = (cid: string) => (
    <>
      {cid === medRung ? <Tag variant="brand">{t("中位数")}</Tag> : null}
      {cid === med24Rung && med24Rung !== medRung ? (
        <Tag>{t("24 小时前的中位数")}</Tag>
      ) : null}
      {cid === perpRung ? <Tag>{t("永续现价")}</Tag> : null}
    </>
  );
  const label = (cid: string, text: string) => (
    <span className="ladder-label">
      <SiteA href={`/market/${cid}`}>{text}</SiteA> {tags(cid)}
    </span>
  );

  return (
    <div className="ds-card ladder-card" style={{ marginBottom: "var(--s-4)" }}>
      <div className="card-bar section-bar" style={{ gap: "var(--s-2)" }}>
        <span style={{ fontWeight: 600 }}>{kindTitle(view.kind, t)}</span>
        <span className="muted section-bar__note">
          <span className="section-bar__dot">· </span>
          {t("隐含中位数 {m}，24 小时前 {m24}", {
            m: medianText(view.median, view.medianEdge, t),
            m24: medianText(view.median24, view.medianEdge, t),
          })}
          {view.kind === "range"
            ? t("；各格加总和 100% 差 {pp} 个百分点", {
                pp: sumDevText(view.sumDev),
              })
            : null}
        </span>
      </div>
      <div className="ladder-body">
        {view.kind === "range" ? (
          <BarList
            ariaLabel={t("各区间的价格")}
            max={1}
            rows={view.rungs.map((r) => ({
              key: r.conditionId,
              label: label(r.conditionId, r.label),
              value: r.price,
              text: (
                <span className="cell-stack">
                  <span>{priceCents(r.price)}</span>
                  {r.price != null && r.price24 != null ? (
                    <span className="cell-sub">
                      {t("24h {d}", { d: centsChange(r.price - r.price24) })}
                    </span>
                  ) : null}
                </span>
              ),
            }))}
          />
        ) : (
          <Dumbbell
            ariaLabel={t("各门槛的价格，现在和 24 小时前")}
            min={0}
            max={100}
            fmt={(v) => `${v}¢`}
            rows={view.rungs.map((r) => ({
              key: r.conditionId,
              label: label(r.conditionId, r.label),
              a: r.price24 == null ? null : r.price24 * 100,
              b: r.price == null ? null : r.price * 100,
              text: priceCents(r.price),
              title: t(
                "现在 {now}，24 小时前 {before}；买一 {bid}，卖一 {ask}",
                {
                  now: priceCents(r.price),
                  before: priceCents(r.price24),
                  bid: priceCents(r.bid),
                  ask: priceCents(r.ask),
                },
              ),
            }))}
          />
        )}
        {view.inversions.length > 0 ? (
          <div className="ladder-inv">
            <div style={{ fontWeight: 600 }}>
              {t("盘口倒挂 {n} 对（扣过两边吃单手续费）", {
                n: view.inversions.length,
              })}
            </div>
            <ul>
              {view.inversions.slice(0, 5).map((i) => (
                <li key={`${i.buy}|${i.sell}`}>
                  {t(
                    "买「{buy}」卖一 {ask}，卖「{sell}」买一 {bid}：每股 +{edge}（手续费 {fees}）",
                    {
                      buy: i.buyLabel,
                      sell: i.sellLabel,
                      ask: priceCents(i.ask),
                      bid: priceCents(i.bid),
                      edge: priceCents(i.edge),
                      fees: priceCents(i.fees),
                    },
                  )}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        <div className="note-strip">
          <div>
            {view.kind === "range"
              ? t(
                  "区间盘：几个区间互斥，价格就是市场给每个区间的概率。中位数是从低往高累加到 50% 的那一格。",
                )
              : t(
                  "阈值盘：每格问「会不会到这个门槛」，门槛越远价格应该越低。中位数是价格穿过 50% 的门槛（相邻两格之间按直线插）。蓝点是 24 小时前，橙点是现在。",
                )}
            {view.kind !== "range" ? (
              <>
                {" "}
                {t(
                  "倒挂按盘口算：更该贵的那格的卖一，低于更该便宜的那格的买一，扣掉两边吃单手续费后每股还剩钱，才算。只看最优价，挂了多少这里不管。",
                )}
              </>
            ) : null}
          </div>
          {perp && perpOk ? (
            <div>
              {t("{name} 永续现价 {px}（标在离它最近的那一格）。", {
                name: perp.display,
                px: perpsPriceText(perp.markPrice),
              })}
            </div>
          ) : null}
          {view.dropped > 0 ? (
            <div>
              {t("另有 {n} 格读不出门槛、或门槛重复，没画。", {
                n: view.dropped,
              })}
            </div>
          ) : null}
          <div>
            {t("门槛单位跟着档位名（{a} … {b}）。", {
              a: view.rungs[0]?.label ?? "—",
              b: view.rungs[view.rungs.length - 1]?.label ?? "—",
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

/** 事件页那一块：读 /api/ladders 和 /api/perps/pairs；不是阶梯盘就不画。 */
export function EventLadderSection({ slug }: { slug: string }) {
  const { t } = useLang();
  const [ladders, setLadders] = useState<LadderView[]>([]);
  const [perp, setPerp] = useState<EventPerp | null>(null);
  useEffect(() => {
    let alive = true;
    fetch(`/api/ladders?event=${encodeURIComponent(slug)}`)
      .then((r) => r.json() as Promise<{ ladders?: LadderView[] }>)
      .then((j) => {
        if (alive) setLadders(Array.isArray(j.ladders) ? j.ladders : []);
      })
      .catch(() => undefined);
    fetch(`/api/perps/pairs?event=${encodeURIComponent(slug)}`)
      .then((r) => r.json() as Promise<{ perps?: EventPerp[] }>)
      .then((j) => {
        if (alive)
          setPerp(Array.isArray(j.perps) ? (j.perps[0] ?? null) : null);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [slug]);
  if (ladders.length === 0) return null;
  return (
    <section style={{ marginBottom: "var(--s-4)" }}>
      {ladders.map((v) => (
        <LadderBlock key={v.kind} view={v} perp={perp} t={t} />
      ))}
    </section>
  );
}

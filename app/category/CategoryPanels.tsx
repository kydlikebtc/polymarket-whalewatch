"use client";

import Link, { SiteA } from "../Link";
import type { CategoryDetail } from "../../lib/categoryBoard";
import { subLabel } from "../../lib/categoryLabel";
import { CATEGORY_SETTLED_DAYS } from "../../lib/categoryRules";
import { count, pctChange, usdShort } from "../format";
import { Panel, PanelEmpty } from "../home/Panel";
import { useLang } from "../i18n";
import { Dash, Toned } from "../markets/marketColumns";
import {
  settledCost,
  settledCoverage,
  subRows,
  type SubRow,
} from "./categoryView";

// 品类页(/category/[slug])自己的三块:聪明钱持仓、近期结算、二级品类。别的几块
// (异动、动作流、热力图、未来 24 小时、总表)借的是首页的面板(app/home/)。
// 数是 lib/categoryBoard.ts 算好的;这几块不跟筛选条走,说的是这个品类的全部。

/** 二级品类的成交变化不到 0.05% 显示成「0.0%」,颜色也跟着持平。 */
const FLAT_PCT = 0.0005;

const shortTime = (sec: number, locale: string): string =>
  new Date(sec * 1000).toLocaleString(locale, {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });

// ---------------------------------------------------------------- 聪明钱持仓

export function SmartPanel({
  detail,
  smartAt,
  locale,
}: {
  detail: CategoryDetail;
  /** 持仓快照的时刻;没有或超过 3 小时是 null。 */
  smartAt: number | null;
  locale: string;
}) {
  const { t } = useLang();
  const smart = detail.smart;
  return (
    <Panel
      title={t("聪明钱持仓")}
      className="ov-panel--tall"
      tools={
        <Link className="ov-more" href="/holdings">
          {t("看全部持仓")} →
        </Link>
      }
      caveat={
        <>
          <p>
            {t(
              "本站聪明钱池里的钱包在这个品类的市场上押得最重的几个：人多的那一边在前，同人数比市值。和聪明钱持仓页是同一种排法、同一张快照。",
            )}
          </p>
          <p>
            {t(
              "一个钱包在一个市场只算一个人、只算在一边；两边仓位差不多大的对冲钱包不算进任何一边。市值是快照那一刻的价格算的。",
            )}
          </p>
          <p>
            {t(
              "市场的品类按事件查。本站从没给它的事件查过品类的（从没进过行情快照的事件），不算在任何一个品类里。",
            )}
          </p>
          <p>
            {t(
              "这是本站聪明钱池里的钱包，不是全市场的持仓；持仓不是信号，也不进战绩。",
            )}
          </p>
        </>
      }
      note={
        smart && smart.total > smart.markets.length ? (
          <div>
            {t("这个品类一共 {n} 个市场有聪明钱的仓，这里列人最多的 {k} 个。", {
              n: count(smart.total),
              k: smart.markets.length,
            })}
          </div>
        ) : smartAt != null ? (
          <div>
            {t("持仓快照 {time}。", { time: shortTime(smartAt, locale) })}
          </div>
        ) : undefined
      }
    >
      {smart == null ? (
        <PanelEmpty>
          {t("聪明钱的持仓快照还没有拍过，或者超过 3 小时没更新。")}
        </PanelEmpty>
      ) : smart.markets.length === 0 ? (
        <PanelEmpty>
          {t("这个品类现在没有聪明钱池里的钱包持仓。")}
        </PanelEmpty>
      ) : (
        <ol className="mv-list" aria-label={t("聪明钱持仓")}>
          {smart.markets.map((m, i) => (
            <li key={m.conditionId} className="mv-row">
              <span className="mv-row__rank">{i + 1}</span>
              <div className="mv-row__main">
                <SiteA
                  href={`/market/${m.conditionId}`}
                  target="_blank"
                  rel="noreferrer"
                  title={t("新标签打开市场卡")}
                >
                  {m.title || m.conditionId}
                </SiteA>
                <div className="mv-row__sub">
                  {m.other ? (
                    <span>
                      {t("{side} {n} 人 · {usd}", {
                        side: m.other.outcome || t("另一边"),
                        n: count(m.other.wallets),
                        usd: usdShort(m.other.usd),
                      })}
                    </span>
                  ) : (
                    <span>{t("另一边没有池内钱包")}</span>
                  )}{" "}
                  {m.hedged > 0 ? (
                    <span>
                      {t("对冲 {n} 人", { n: count(m.hedged) })}
                    </span>
                  ) : null}
                </div>
              </div>
              <div className="mv-row__nums">
                <span className="mv-row__ch">
                  {t("{n} 人", { n: count(m.lead.wallets) })}
                </span>
                <span className="mv-row__price">
                  {`${m.lead.outcome || t("这一边")} · ${usdShort(m.lead.usd)}`}
                </span>
              </div>
            </li>
          ))}
        </ol>
      )}
    </Panel>
  );
}

// ---------------------------------------------------------------- 近期结算

export function SettledPanel({
  detail,
  nowSec,
  locale,
}: {
  detail: CategoryDetail;
  nowSec: number;
  locale: string;
}) {
  const { t } = useLang();
  const s = detail.settled;
  const fromSec = nowSec - CATEGORY_SETTLED_DAYS * 86_400;
  const cover = settledCoverage(s.since, s.gaps, fromSec);
  return (
    <Panel
      title={t("近期结算")}
      caveat={
        <>
          <p>
            {t(
              "近 {d} 天结算的市场，新的在前。只记累计成交 $100,000 以上、一个结果结成 1、另一个结成 0 的市场（五五开、退款的不记），结算以后读一次输的那一边还有谁拿着。",
              { d: CATEGORY_SETTLED_DAYS },
            )}
          </p>
          <p>
            {t(
              "人数和成本是上游列出的输的一边前 100 名持有人里的：名单满了的写「≥」，只是下限；成本是他们的建仓成本（不含手续费），有人查不到成本的也写「≥」。拿到最后的人才在里面，结算前卖掉的不在。",
            )}
          </p>
          <p>
            {t(
              "品类按事件查。本站从没给它的事件查过品类的不算在任何一个品类里。",
            )}
          </p>
        </>
      }
      note={
        <>
          <div>
            {t(
              "近 24 小时本站记下这个品类 {d} 个结算，近 {w} 天 {n} 个。",
              {
                d: count(s.day),
                w: CATEGORY_SETTLED_DAYS,
                n: count(s.week),
              },
            )}
          </div>
          {s.since == null ? (
            <div>{t("结算记录还没有跑过一轮。")}</div>
          ) : cover.startsLate != null ? (
            <div>
              {t("结算记录从 {time} 开始，更早的不在这里。", {
                time: shortTime(cover.startsLate, locale),
              })}
            </div>
          ) : null}
          {cover.gaps.map((g) => (
            <div key={`${g.from}-${g.to}`}>
              {t("{from} 到 {to} 之间结算的市场本站没有列到。", {
                from: shortTime(g.from, locale),
                to: shortTime(g.to, locale),
              })}
            </div>
          ))}
        </>
      }
    >
      {s.rows.length === 0 ? (
        <PanelEmpty>
          {t("近 {d} 天本站没有记下这个品类的结算。", {
            d: CATEGORY_SETTLED_DAYS,
          })}
        </PanelEmpty>
      ) : (
        <ul className="mv-list" aria-label={t("近期结算")}>
          {s.rows.map((r) => {
            const cost = settledCost(r);
            return (
              <li key={r.conditionId} className="mv-row mv-row--norank">
                <div className="mv-row__main">
                  <SiteA
                    href={`/market/${r.conditionId}`}
                    target="_blank"
                    rel="noreferrer"
                    title={t("新标签打开市场卡")}
                  >
                    {r.title || r.conditionId}
                  </SiteA>
                  <div className="mv-row__sub">
                    <span>{shortTime(r.closedAt, locale)}</span>{" "}
                    {r.winner ? (
                      <span>{t("结果 {o}", { o: r.winner })}</span>
                    ) : null}{" "}
                    {r.vol != null ? (
                      <span>
                        {t("累计成交 {usd}", { usd: usdShort(r.vol) })}
                      </span>
                    ) : null}
                  </div>
                </div>
                <div className="mv-row__nums">
                  <span
                    className="mv-row__ch"
                    title={t(
                      "输的一边的建仓成本（上游列出的前 100 名持有人里查得到成本的那些人）",
                    )}
                  >
                    {cost.kind === "none"
                      ? t("成本不明")
                      : cost.kind === "atLeast"
                        ? `≥ ${usdShort(cost.usd)}`
                        : usdShort(cost.usd)}
                  </span>
                  <span className="mv-row__price">
                    {r.holders == null
                      ? t("名单没读到")
                      : r.capped
                        ? t("输家 ≥{n} 人", { n: count(r.holders) })
                        : t("输家 {n} 人", { n: count(r.holders) })}
                  </span>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}

// ---------------------------------------------------------------- 二级品类

export function SubcatPanel({
  detail,
  refAt,
  partial,
  locale,
}: {
  detail: CategoryDetail;
  /** 「较 24h 前」和哪个整点比;没有参照是 null。 */
  refAt: number | null;
  partial: boolean;
  locale: string;
}) {
  const { t } = useLang();
  const rows: SubRow[] = subRows(detail.stat);
  const note = partial
    ? t("最近一轮快照没有读完，合计可能缺一截，这一轮先不和 24 小时前比。")
    : refAt == null
      ? t(
          "本站还没有 24 小时前的合计可比：记录不满一天，或者那个整点没有拍到。",
        )
      : undefined;
  return (
    <Panel
      title={t("二级品类")}
      className="ov-desktop"
      caveat={
        <>
          <p>
            {t(
              "这个品类在这一轮快照里的市场按 Polymarket 给的二级标签分：市场数、24h 成交、占这个品类的比例。没有二级标签的归在「未细分」。",
            )}
          </p>
          <p>
            {refAt != null
              ? t(
                  "「较 24h 前」：同一个二级品类的 24h 成交合计，和 {time} 那个整点拍下的比。",
                  { time: shortTime(refAt, locale) },
                )
              : t(
                  "「较 24h 前」：同一个二级品类的 24h 成交合计，和 24 小时前那个整点拍下的比。",
                )}
          </p>
        </>
      }
      note={note ? <div>{note}</div> : undefined}
    >
      <table className="cat-table">
        <thead>
          <tr>
            <th scope="col">{t("二级品类")}</th>
            <th scope="col" className="is-right">
              {t("24h 成交")}
            </th>
            <th scope="col" className="is-right">
              {t("占比")}
            </th>
            <th scope="col" className="is-right">
              {t("较 24h 前")}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.name || "-"}>
              <td>
                <span>{r.name === "" ? t("未细分") : t(subLabel(r.name))}</span>
                <span className="cat-table__n">
                  {t("{n} 个市场", { n: count(r.markets) })}
                </span>
                <span className="cat-table__bar" aria-hidden>
                  <span
                    style={{
                      width: `${Math.max(0, Math.min(100, (r.share ?? 0) * 100))}%`,
                    }}
                  />
                </span>
              </td>
              <td className="is-right">{usdShort(r.vol24)}</td>
              <td className="is-right">
                {r.share == null ? <Dash /> : `${(r.share * 100).toFixed(1)}%`}
              </td>
              <td className="is-right">
                <Toned value={r.change} dead={FLAT_PCT} text={pctChange(r.change)} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Panel>
  );
}

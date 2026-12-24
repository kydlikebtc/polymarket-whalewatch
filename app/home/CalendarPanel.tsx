"use client";

import Link, { SiteA } from "../Link";
import { CALENDAR_ITEMS } from "../../lib/overviewRules";
import { count, usdShort } from "../format";
import { useLang } from "../i18n";
import { untilText } from "../markets/marketColumns";
import { catLabelFineT, Tag } from "../ui";
import {
  sameLocalDay,
  scopedHref,
  type DashLists,
  type PanelScope,
} from "./overviewView";
import { Panel, PanelEmpty } from "./Panel";

// 未来 24 小时(G25 的预览):要截止的市场和要开赛的比赛,按事件归并;底下是结算进度。
// 往后 7 天的全部日程和正在结算的全部市场在 /calendar(标题条右边的链接)。
// 列哪些市场跟着全局筛选的品类和自选走;时间窗和最小金额跟它没关系(它看的是往后的
// 24 小时,不是往回看)。

export function CalendarPanel({
  lists: l,
  scoped,
  busy,
  nowSec,
  locale,
  scope,
  wide = false,
}: {
  lists: DashLists;
  /** 筛了品类或者只看自选:空的时候换一句话说。 */
  scoped: boolean;
  busy: boolean;
  nowSec: number;
  locale: string;
  /** 在品类页上:品类是那一页的,链接带上它(overviewView.ts 的 PanelScope)。 */
  scope?: PanelScope | null;
  /** 一个人占一整行(首页):宽屏上列表分两列。 */
  wide?: boolean;
}) {
  const { t } = useLang();
  const cal = l.calendar;
  const offsetMin = new Date().getTimezoneOffset();

  const clock = (ts: number): string => {
    const d = new Date(ts * 1000);
    const time = d.toLocaleTimeString(locale, {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
    // 不是今天的要把日期写出来:「03:30」单看分不清是今晚还是明早。
    return sameLocalDay(ts, nowSec, offsetMin)
      ? time
      : `${d.toLocaleDateString(locale, { month: "numeric", day: "numeric" })} ${time}`;
  };

  const settle =
    cal.proposed + cal.disputed === 0 ? (
      scoped ? (
        t("结算进度：筛出来的市场里现在没有在挑战期或被质疑的。")
      ) : (
        t("结算进度：表里现在没有在挑战期或被质疑的市场。")
      )
    ) : (
      <>
        <div>
          {t(
            "结算进度：表里有 {p} 个市场有人提交了结果、还在挑战期；{d} 个被质疑。",
            { p: count(cal.proposed), d: count(cal.disputed) },
          )}
        </div>
        {cal.disputedTop.length > 0 ? (
          <div>
            {t("被质疑的：")}
            {cal.disputedTop.map((m, i) => (
              <span key={m.conditionId}>
                {i > 0 ? t("、") : null}
                <SiteA
                  href={`/market/${m.conditionId}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  {m.title || m.conditionId}
                </SiteA>
              </span>
            ))}
            {cal.disputed > cal.disputedTop.length
              ? t("（共 {n} 个）", { n: count(cal.disputed) })
              : null}
          </div>
        ) : null}
      </>
    );

  return (
    <Panel
      title={t("未来 24 小时")}
      className={wide ? "ov-panel--wide" : undefined}
      busy={busy}
      tools={
        <Link className="ov-more" href={scopedHref("/calendar", scope)}>
          {t("往后 7 天")} →
        </Link>
      }
      caveat={
        <>
          <p>
            {t(
              "未来 24 小时要截止的市场和要开赛的比赛，同一个事件的并成一行，按时间排。体育比赛看开赛时刻，别的市场看写明的截止时间；结算可能比截止晚。",
            )}
          </p>
          <p>
            {t(
              "只列 24h 成交最大的 {n} 个事件；只算这一轮快照里的市场（成交最大的 1,000 个），不含短周期盘。",
              { n: CALENDAR_ITEMS },
            )}
          </p>
          <p>
            {t(
              "结算进度读的是 Polymarket 给的 UMA 结算状态：有人提交了结果就进挑战期，挑战期里有人反对就是被质疑。",
            )}
          </p>
          <p>
            {scope
              ? t(
                  "只列这个品类的市场；它看的是往后的 24 小时，筛选条上的时间窗和最小金额不管它。",
                )
              : t(
                  "列哪些市场跟着顶上筛选条的品类和「只看自选」走；它看的是往后的 24 小时，时间窗和最小金额不管它。",
                )}
          </p>
        </>
      }
      note={
        l.asOf == null ? undefined : (
          <>
            {cal.events > cal.items.length ? (
              <div>
                {t(
                  "未来 24 小时共 {m} 个市场（{e} 个事件）截止或开赛，这里列 24h 成交最大的 {n} 个事件。",
                  {
                    m: count(l.ending.markets),
                    e: count(cal.events),
                    n: cal.items.length,
                  },
                )}
              </div>
            ) : null}
            {settle}
          </>
        )
      }
    >
      {cal.items.length === 0 ? (
        <PanelEmpty>
          {l.asOf == null
            ? t("还没有行情快照，这里是空的。")
            : scoped
              ? t("筛出来的市场里没有未来 24 小时截止或开赛的。")
              : t("表里没有未来 24 小时截止或开赛的市场。")}
        </PanelEmpty>
      ) : (
        <ul className="cal-list">
          {cal.items.map((it) => {
            const u = untilText(it.at, nowSec, t);
            return (
              <li key={it.key} className="cal-row">
                <div className="cal-row__when">
                  <span className="cal-row__clock">{clock(it.at)}</span>
                  <span className="cal-row__in">
                    {u == null
                      ? null
                      : u.past
                        ? u.text
                        : t("{span}后", { span: u.text })}
                  </span>
                </div>
                <div className="cal-row__main">
                  <SiteA
                    href={
                      it.eventSlug
                        ? `/event/${encodeURIComponent(it.eventSlug)}`
                        : `/market/${it.conditionId}`
                    }
                    target="_blank"
                    rel="noreferrer"
                    title={
                      it.eventSlug
                        ? t("新标签打开事件页")
                        : t("新标签打开市场卡")
                    }
                  >
                    {it.title || it.key}
                  </SiteA>
                  <div className="cal-row__sub">
                    <Tag>{it.kind === "start" ? t("开赛") : t("截止")}</Tag>{" "}
                    <span>{catLabelFineT(t, it.category, it.subcategory)}</span>{" "}
                    {it.markets > 1 ? (
                      <>
                        <span>
                          {t("{n} 个市场", { n: count(it.markets) })}
                        </span>{" "}
                      </>
                    ) : null}
                    <span>
                      {t("24h 成交 {usd}", { usd: usdShort(it.vol24) })}
                    </span>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}

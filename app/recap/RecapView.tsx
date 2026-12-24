"use client";

import Link from "../Link";
import { useMemo, type ReactNode } from "react";
import type {
  EventRecap,
  RecapAlert,
  RecapListItem,
} from "../../lib/eventRecap";
import { LevelChart } from "../charts/LevelChart";
import { Panel, PanelEmpty } from "../home/Panel";
import { useLang } from "../i18n";
import { indexChartModel } from "../indices/indexView";
import { MoreRows } from "../table/MoreRows";
import { useRowPager } from "../table/rowPager";
import { CaveatChip, PageHead, StatCard } from "../ui";
import {
  ALERT_TYPE_LABEL,
  MOMENT_LABEL,
  densePricePoints,
  recapCents,
  recapDay,
  recapLead,
  recapPct,
  recapTime,
  recapUsd,
  shortAddr,
  wonText,
} from "./recapView";

// 事件复盘页（Y28，T18）：/recap 列表、/recap/[slug] 一页。服务端读好定稿的内容（lib/eventRecap.ts）
// 传进来，这里只排版。钱包只显示地址和 Polymarket 上公开的昵称。

type T = (zh: string, params?: Record<string, string | number>) => string;

function RulesChip() {
  const { t } = useLang();
  return (
    <CaveatChip label={t("口径")}>
      <ul style={{ margin: 0, paddingLeft: "1.2em" }}>
        <li>
          {t(
            "成交额合计不少于 $500 万、事件下的市场都结算了的事件，最后一个市场结算满 24 小时后定稿一页，之后不再改写。",
          )}
        </li>
        <li>
          {t(
            "成交额只算本站结算清零记录里的市场（$10 万以上），赚得最多和亏得最多的名单只来自大赢家榜和每个市场前 10 名的清零记录，所以都是下限。",
          )}
        </li>
        <li>
          {t(
            "钱包只显示链上地址和 Polymarket 上公开的昵称，不做身份推断。全部读本站自己记下的数，不是买卖建议。",
          )}
        </li>
      </ul>
    </CaveatChip>
  );
}

function Wallet({ wallet, name }: { wallet: string; name?: string | null }) {
  return (
    <Link href={`/wallet/${wallet}`} className="num">
      {name ? `${name} · ${shortAddr(wallet)}` : shortAddr(wallet)}
    </Link>
  );
}

export function RecapIndexView({
  items,
  stories,
}: {
  items: RecapListItem[];
  /** 公开过的鲸鱼故事（app/story/StoryView.tsx 的 StoryList）。 */
  stories?: ReactNode;
}) {
  const { t } = useLang();
  // 服务端按宽屏渲染,全部的行都在网页里(搜索引擎读得到);手机上收成 30 行。
  const pager = useRowPager(items.length);
  return (
    <main className="ds-main">
      <PageHead
        title={t("事件复盘")}
        aside={<RulesChip />}
        desc={t(
          "大事件结算以后自动生成的一页复盘：谁赚得最多、谁亏得最多、聪明钱站对了没有、谁在消息出来前进场、本站当时报过什么。",
        )}
      />
      {stories}
      {items.length === 0 ? (
        <div className="ds-empty">
          {t(
            "还没有定稿的复盘。成交额合计不少于 $500 万的事件，最后一个市场结算满 24 小时后才有一页。",
          )}
        </div>
      ) : (
        <div className="ds-card ds-table-wrap">
          <table className="ds-table phone-cards">
            <thead>
              <tr>
                <th>{t("事件")}</th>
                <th className="is-right">{t("结算于")}</th>
                <th className="is-right">{t("成交额")}</th>
                <th className="is-right">{t("聪明钱站对")}</th>
                <th className="is-right">{t("赚得最多")}</th>
                <th className="is-right">{t("亏得最多")}</th>
              </tr>
            </thead>
            <tbody>
              {items.slice(0, pager.limit).map((r) => (
                <tr key={r.eventSlug}>
                  <td className="cell-wrap">
                    <Link href={`/recap/${r.eventSlug}`}>
                      {r.title ?? r.eventSlug}
                    </Link>
                    <span className="ds-hint">
                      {" · "}
                      {t("{n} 个市场", { n: r.marketCount })}
                    </span>
                  </td>
                  <td className="is-right num" data-label={t("结算于")}>
                    {recapDay(r.settledAt)}
                  </td>
                  <td className="is-right num" data-label={t("成交额")}>
                    ≥ {recapUsd(r.volumeUsd)}
                  </td>
                  <td className="is-right num" data-label={t("聪明钱站对")}>
                    {recapPct(r.smartShare)}
                  </td>
                  <td className="is-right num up" data-label={t("赚得最多")}>
                    {r.topWinner ? `+${recapUsd(r.topWinner.pnlUsd)}` : "—"}
                  </td>
                  <td className="is-right num down" data-label={t("亏得最多")}>
                    {r.topLoser ? `−${recapUsd(r.topLoser.costUsd)}` : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <MoreRows pager={pager} />
        </div>
      )}
    </main>
  );
}

function AlertRows({
  rows,
  t,
  lang,
  early,
}: {
  rows: (RecapAlert & {
    hoursBefore?: number;
    walletAgeDays?: number | null;
  })[];
  t: T;
  lang: string;
  early?: boolean;
}) {
  return (
    <table className="ds-table phone-cards">
      <thead>
        <tr>
          <th>{t("时间（UTC）")}</th>
          <th>{t("市场")}</th>
          <th>{t("钱包")}</th>
          <th className="is-right">{t("买的一侧 @ 价格")}</th>
          <th className="is-right">{t("金额")}</th>
          <th className="is-right">{early ? t("钱包年龄") : t("输赢")}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((a) => (
          <tr key={a.id}>
            <td className="num" data-label={t("时间（UTC）")}>
              {recapTime(a.at)}
              <div className="ds-hint">
                {t(ALERT_TYPE_LABEL[a.type] ?? a.type)}
                {early && a.hoursBefore != null
                  ? ` · ${recapLead(a.hoursBefore, lang)}`
                  : ""}
              </div>
            </td>
            <td className="cell-wrap">
              <Link href={`/market/${a.conditionId}`}>
                {a.title ?? a.conditionId.slice(0, 10)}
              </Link>
            </td>
            <td data-label={t("钱包")}>
              {a.wallet ? <Wallet wallet={a.wallet} /> : "—"}
            </td>
            <td className="is-right num" data-label={t("买的一侧 @ 价格")}>
              {a.side === "SELL" ? `${t("卖出")} ` : ""}
              {a.outcome ?? "—"} @ {recapCents(a.price)}
            </td>
            <td className="is-right num" data-label={t("金额")}>
              {recapUsd(a.usd)}
            </td>
            <td
              className={`is-right num ${!early && a.won === 1 ? "up" : !early && a.won === 0 ? "down" : ""}`}
              data-label={early ? t("钱包年龄") : t("输赢")}
            >
              {early
                ? a.walletAgeDays == null
                  ? "—"
                  : t("{n} 天", { n: a.walletAgeDays })
                : t(wonText(a.won))}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function RecapView({ recap }: { recap: EventRecap }) {
  const { t, lang } = useLang();
  const b = recap.body;
  const dense = useMemo(
    () => densePricePoints(b.price?.points ?? []),
    [b.price],
  );
  const model = useMemo(() => indexChartModel(dense, "all"), [dense]);
  const smart = b.smart;
  return (
    <main className="ds-main">
      <PageHead
        crumb={<Link href="/recap">{t("事件复盘")}</Link>}
        title={b.title ?? b.eventSlug}
        aside={<RulesChip />}
        desc={t(
          "{n} 个市场，最后一个在 {settled}（UTC）结算；这一页在 {frozen} 定稿，之后不再改。",
          {
            n: b.marketCount,
            settled: recapTime(b.settledAt),
            frozen: recapDay(recap.frozenAt),
          },
        )}
      />
      <section className="kpi" aria-label={t("这个事件")}>
        <StatCard label={t("成交额")}>
          <div className="kpi-value num">≥ {recapUsd(b.volumeUsd)}</div>
          <div className="kpi-sub">{t("只算 $10 万以上的市场")}</div>
        </StatCard>
        <StatCard label={t("聪明钱站对了没有")}>
          <div
            className={`kpi-value num ${smart?.share == null ? "" : smart.share >= 0.5 ? "up" : "down"}`}
          >
            {recapPct(smart?.share ?? null)}
          </div>
          <div className="kpi-sub">
            {smart
              ? t("池内钱包建仓成本在赢的一侧的占比（{day} 的持仓存档）", {
                  day: smart.day,
                })
              : t("结算前没有池内钱包的持仓存档")}
          </div>
        </StatCard>
        <StatCard label={t("消息出来前进场")}>
          <div className="kpi-value num">{b.earlyTotal}</div>
          <div className="kpi-sub">
            {t("结算前 24 小时以上、买在赢的一侧的提醒")}
          </div>
        </StatCard>
        <StatCard label={t("本站当时报过")}>
          <div className="kpi-value num">{b.alertsTotal}</div>
          <div className="kpi-sub">
            {t("条提醒 · {n} 条策略信号", { n: b.signals.length })}
          </div>
        </StatCard>
      </section>

      <Panel
        className="index-panel"
        title={t("价格走势和关键时点")}
        note={
          b.price
            ? t(
                "「{title}」赢的一侧（{outcome}）每天的收盘价；断开的地方是那一天没有读数。",
                {
                  title: b.price.title ?? "",
                  outcome: b.price.outcome ?? "—",
                },
              )
            : undefined
        }
      >
        {b.price && model && model.last ? (
          <>
            <LevelChart
              from={model.from}
              to={model.to}
              line={model.line}
              periods={model.periods}
              ariaLabel={t("赢的一侧的价格：{from} → {to}", {
                from: recapCents(model.first?.value ?? null),
                to: recapCents(model.last.value),
              })}
              barLabel={t("比前一天")}
              axis={(v) => recapCents(v)}
              barAxis={(v) =>
                `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(Math.round(v * 1000) / 10)}¢`
              }
              tickSteps={[1, 2, 3, 5, 7, 14, 30, 60, 91]}
              maxValue={1}
              tickLabel={(i) => model.periods[i].day.slice(5)}
              tip={(i) => {
                const p = model.periods[i];
                return (
                  <>
                    <div>{p.day} (UTC)</div>
                    <div className="num">
                      {p.value == null
                        ? t("这一天没有读数")
                        : recapCents(p.value)}
                    </div>
                  </>
                );
              }}
            />
            <dl className="index-parts index-pad">
              {b.price.moments.map((m) => (
                <div key={`${m.kind}-${m.ts}`}>
                  <dt>{t(MOMENT_LABEL[m.kind])}</dt>
                  <dd className="num">
                    {recapDay(m.ts)} · {recapCents(m.price)}
                  </dd>
                </div>
              ))}
            </dl>
          </>
        ) : (
          <PanelEmpty>{t("这个市场没有日线读数。")}</PanelEmpty>
        )}
      </Panel>

      <div className="ds-card ds-table-wrap recap-card">
        <div className="card-bar">
          <span className="ds-label">{t("各市场的结果")}</span>
          {b.marketCount > b.markets.length && (
            <span className="ds-hint">
              {t("按成交额列前 {n} 个", { n: b.markets.length })}
            </span>
          )}
        </div>
        <table className="ds-table">
          <thead>
            <tr>
              <th>{t("市场")}</th>
              <th>{t("结算为")}</th>
              <th className="is-right">{t("成交额")}</th>
              <th className="is-right">{t("输的一侧归零")}</th>
            </tr>
          </thead>
          <tbody>
            {b.markets.map((m) => (
              <tr key={m.conditionId}>
                <td className="cell-wrap">
                  <Link href={`/market/${m.conditionId}`}>
                    {m.title ?? m.conditionId.slice(0, 10)}
                  </Link>
                </td>
                <td data-label={t("结算为")}>{m.winner ?? "—"}</td>
                <td className="is-right num" data-label={t("成交额")}>
                  {recapUsd(m.volumeUsd)}
                </td>
                <td className="is-right num" data-label={t("输的一侧归零")}>
                  {m.holders == null
                    ? "—"
                    : t("{n}{plus} 人 · {cost}", {
                        n: m.holders,
                        plus: m.capped ? "+" : "",
                        cost: recapUsd(m.costUsd),
                      })}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="recap-pair">
        <div className="ds-card ds-table-wrap recap-card">
          <div className="card-bar">
            <span className="ds-label">{t("赚得最多")}</span>
            <span className="ds-hint">{t("大赢家榜上出现过的，下限")}</span>
          </div>
          {b.winners.length === 0 ? (
            <div className="ds-empty">
              {t("大赢家榜上没出现过这个事件的钱包。")}
            </div>
          ) : (
            <table className="ds-table">
              <thead>
                <tr>
                  <th>{t("钱包")}</th>
                  <th className="is-right">{t("成本")}</th>
                  <th className="is-right">{t("盈利")}</th>
                </tr>
              </thead>
              <tbody>
                {b.winners.map((w) => (
                  <tr key={w.wallet}>
                    <td>
                      <Wallet wallet={w.wallet} name={w.name} />
                    </td>
                    <td className="is-right num" data-label={t("成本")}>
                      {recapUsd(w.costUsd)}
                    </td>
                    <td className="is-right num up" data-label={t("盈利")}>
                      +{recapUsd(w.pnlUsd)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        <div className="ds-card ds-table-wrap recap-card">
          <div className="card-bar">
            <span className="ds-label">{t("亏得最多")}</span>
            <span className="ds-hint">
              {t("每个市场清零最多的 10 个合起来，下限")}
            </span>
          </div>
          {b.losers.length === 0 ? (
            <div className="ds-empty">{t("没读到清零名单。")}</div>
          ) : (
            <table className="ds-table">
              <thead>
                <tr>
                  <th>{t("钱包")}</th>
                  <th className="is-right">{t("市场数")}</th>
                  <th className="is-right">{t("归零的成本")}</th>
                </tr>
              </thead>
              <tbody>
                {b.losers.map((l) => (
                  <tr key={l.wallet}>
                    <td>
                      <Wallet wallet={l.wallet} />
                      {l.bothSides && (
                        <span className="ds-hint"> · {t("两边都持有")}</span>
                      )}
                    </td>
                    <td className="is-right num" data-label={t("市场数")}>
                      {l.markets}
                    </td>
                    <td
                      className="is-right num down"
                      data-label={t("归零的成本")}
                    >
                      −{recapUsd(l.costUsd)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {smart && (
        <div className="ds-card recap-card index-pad">
          <span className="ds-label">{t("聪明钱站对了没有")}</span>
          <p style={{ margin: "var(--s-2) 0 0" }}>
            {t(
              "结算前最后一次持仓存档（{day}）里，{markets} 个市场上池内钱包的建仓成本 {total}，其中 {win} 在赢的一侧（{share}）；赢的一侧 {ww} 个钱包次、输的一侧 {lw} 个。",
              {
                day: smart.day,
                markets: smart.markets,
                total: recapUsd(smart.totalCostUsd),
                win: recapUsd(smart.winCostUsd),
                share: recapPct(smart.share),
                ww: smart.winWallets,
                lw: smart.loseWallets,
              },
            )}
          </p>
        </div>
      )}

      <div className="ds-card ds-table-wrap recap-card">
        <div className="card-bar">
          <span className="ds-label">{t("谁在消息出来前进场")}</span>
          <span className="ds-hint">
            {b.earlyTotal > b.early.length
              ? t("共 {n} 条，按时间列前 {m} 条", {
                  n: b.earlyTotal,
                  m: b.early.length,
                })
              : t("结算前 24 小时以上、买在赢的一侧的大额或聪明钱提醒")}
          </span>
        </div>
        {b.early.length === 0 ? (
          <div className="ds-empty">{t("没有这样的提醒。")}</div>
        ) : (
          <AlertRows rows={b.early} t={t} lang={lang} early />
        )}
      </div>

      <div className="ds-card ds-table-wrap recap-card">
        <div className="card-bar">
          <span className="ds-label">{t("本站当时报过什么")}</span>
          <span className="ds-hint">
            {b.alertsTotal > b.alerts.length
              ? t("共 {n} 条提醒，按时间列前 {m} 条", {
                  n: b.alertsTotal,
                  m: b.alerts.length,
                })
              : t("结算前发出的提醒，结果按结算价判")}
          </span>
        </div>
        {b.alerts.length === 0 ? (
          <div className="ds-empty">{t("本站没有报过这个事件。")}</div>
        ) : (
          <AlertRows rows={b.alerts} t={t} lang={lang} />
        )}
      </div>

      {b.signals.length > 0 && (
        <div className="ds-card ds-table-wrap recap-card">
          <div className="card-bar">
            <span className="ds-label">{t("策略信号")}</span>
            <span className="ds-hint">
              {t("每条信号都进了当天的存证链，可以在公开战绩页自己复算")}
            </span>
          </div>
          <table className="ds-table phone-cards">
            <thead>
              <tr>
                <th>{t("时间（UTC）")}</th>
                <th>{t("市场")}</th>
                <th className="is-right">{t("跟的一侧 @ 价格")}</th>
                <th className="is-right">{t("输赢")}</th>
                <th>{t("当天存证")}</th>
              </tr>
            </thead>
            <tbody>
              {b.signals.map((s) => (
                <tr key={s.id}>
                  <td className="num" data-label={t("时间（UTC）")}>
                    {recapTime(s.at)}
                    {s.strategy && <div className="ds-hint">{s.strategy}</div>}
                  </td>
                  <td className="cell-wrap">
                    <Link href={`/market/${s.conditionId}`}>
                      {s.title ?? s.conditionId.slice(0, 10)}
                    </Link>
                  </td>
                  <td
                    className="is-right num"
                    data-label={t("跟的一侧 @ 价格")}
                  >
                    {s.outcome} @ {recapCents(s.entryPrice)}
                  </td>
                  <td
                    className={`is-right num ${s.won === 1 ? "up" : s.won === 0 ? "down" : ""}`}
                    data-label={t("输赢")}
                  >
                    {t(wonText(s.won))}
                  </td>
                  <td data-label={t("当天存证")}>
                    <Link href="/record" className="num">
                      {s.day}
                      {s.digest ? ` · ${s.digest}…` : ""}
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <nav className="filter-bar recap-card" aria-label={t("相关页面")}>
        <Link className="ds-btn ds-btn--sm" href={`/event/${b.eventSlug}`}>
          {t("事件页")} →
        </Link>
        <Link className="ds-btn ds-btn--sm" href="/wipeouts">
          {t("结算清零")} →
        </Link>
        <Link className="ds-btn ds-btn--sm" href="/record">
          {t("公开战绩")} →
        </Link>
        <Link className="ds-btn ds-btn--sm" href="/recap">
          {t("全部复盘")} →
        </Link>
      </nav>
    </main>
  );
}

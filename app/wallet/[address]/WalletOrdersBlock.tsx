"use client";

// 钱包档案「出手记录」（拆单聚合 S20，P18）。一行是这个钱包的一条跟进链：同一结果、同一方向上的
// 首发和之后的加码、撤退、反手；合单引擎没记过的大额成交在告警上现切，一行一张合单，只有规模和
// 结算。顶部一行注明完整记录从哪一天起（合单引擎的起点），下面一行汇总四个数，表里点开一行看每一次
// 出手。读法在 lib/orders/walletOrders.ts，每一格写什么在 ./walletOrdersView.ts。零上游，只展示。
//
// 有出手记录时表头右边多一个「按合单 / 按建仓」的切换（拆单聚合 S27，P25），默认按合单，和原来一样；
// 按建仓时一次建仓一行（./WalletBuildsTable.tsx），切过去才去取。
//
// 引擎记的链多一个「对手盘」按钮（拆单聚合 S28，P26）：点开才去读首发那一张合单的对手（../../CounterpartyPanel.tsx）。
//
// 引擎记的链在「过程」一格多一个执行方式标签（拆单聚合 S31，P29，首发那一张的），旁边问号点开写判法；
// 汇总下面一行写近 90 天四种的占比（../../execStyleView.ts）。

import { useCallback, useState } from "react";
import type {
  WalletOrderRow,
  WalletOrders,
} from "../../../lib/orders/walletOrders";
import { useLang } from "../../i18n";
import type { TFn } from "../../markets/marketColumns";
import { orderRuleLabel } from "../../orderRowView";
import { MarketSlugActions, Segmented, SideTag, Tag } from "../../ui";
import CounterpartyPanel from "../../CounterpartyPanel";
import { RelativeSizeCell } from "../../RelativeSizeCell";
import { ExecStyleTag } from "../../ExecStyleTag";
import { execSharesLine } from "../../execStyleView";
import WalletBuildsTable from "./WalletBuildsTable";
import {
  cappedNote,
  moreStepsText,
  processChips,
  resultCell,
  sinceNote,
  sizeCell,
  stepLines,
  summaryItems,
} from "./walletOrdersView";

const COLS = 5;

const pad2 = (n: number): string => String(n).padStart(2, "0");

// 表内时间和档案里其他表一样写「12-03 21:23」（月-日 时:分，24 小时制），完整时刻在悬停里。
function fmtWhen(sec: number): string {
  const d = new Date(sec * 1000);
  return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

// 完整记录的起点是页面级的口径，写到年月日。
function fmtDate(sec: number): string {
  const d = new Date(sec * 1000);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/** 引擎记的链的首发合单编号（key 是 chain:编号）；现切的没有。 */
function rootOrderId(r: WalletOrderRow): number | null {
  if (r.source !== "chain") return null;
  const id = Number(r.key.slice("chain:".length));
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function OrderRow({
  r,
  open,
  onToggle,
  cpOpen,
  onCpToggle,
  t,
  locale,
}: {
  r: WalletOrderRow;
  open: boolean;
  onToggle: (key: string) => void;
  cpOpen: boolean;
  onCpToggle: (key: string) => void;
  t: TFn;
  locale: string;
}) {
  const rootId = rootOrderId(r);
  const cpId = `wallet-order-cp-${r.key.replace(/[^\w-]/g, "_")}`;
  const size = sizeCell(r, t);
  const chips = processChips(r, t);
  const res = resultCell(r, t);
  const stepsId = `wallet-order-steps-${r.key.replace(/[^\w-]/g, "_")}`;
  const more = moreStepsText(r.moreSteps, t);
  return (
    <>
      <tr>
        <td className="cell-wrap" style={{ maxWidth: 380 }}>
          <div>
            {r.eventSlug ? (
              <a
                href={`https://polymarket.com/event/${r.eventSlug}`}
                target="_blank"
                rel="noreferrer"
              >
                {r.title || r.conditionId}
              </a>
            ) : (
              r.title || r.conditionId || "—"
            )}
            <div
              style={{
                display: "flex",
                alignItems: "center",
                flexWrap: "wrap",
                gap: "var(--s-2)",
                marginTop: "var(--s-1)",
                fontSize: "var(--t-sm)",
                color: "var(--ww-text-muted)",
              }}
            >
              <SideTag side={r.side} />
              {r.outcome ? <Tag>{r.outcome}</Tag> : null}
              <span
                title={new Date(r.firstTs * 1000).toLocaleString(locale, {
                  hour12: false,
                })}
              >
                {fmtWhen(r.firstTs)}
              </span>
              <span style={{ display: "inline-flex", alignItems: "center" }}>
                <MarketSlugActions
                  slug={r.slug}
                  eventSlug={r.eventSlug}
                  conditionId={r.conditionId}
                />
              </span>
            </div>
          </div>
        </td>
        <td className="is-right" data-label={t("规模")}>
          <div>
            <div
              className="mono"
              title={
                r.atLeast
                  ? t(
                      "这张合单是在页面上现切的，只看得到过门槛的成交，合计是下限。",
                    )
                  : undefined
              }
            >
              {size.amount}
            </div>
            <div className="muted" style={{ fontSize: "var(--t-sm)" }}>
              {size.avg}
            </div>
            <div style={{ fontSize: "var(--t-sm)" }}>
              {size.expandable ? (
                <button
                  type="button"
                  className="order-toggle"
                  aria-expanded={open}
                  aria-controls={open ? stepsId : undefined}
                  title={open ? t("收起每一次出手") : t("展开每一次出手")}
                  onClick={() => onToggle(r.key)}
                >
                  {size.count}
                  <span className="ds-btn__caret" aria-hidden />
                </button>
              ) : (
                <span className="muted">{size.count}</span>
              )}
            </div>
            {rootId != null ? (
              <div style={{ fontSize: "var(--t-sm)" }}>
                <button
                  type="button"
                  className="order-toggle"
                  aria-expanded={cpOpen}
                  aria-controls={cpOpen ? cpId : undefined}
                  title={
                    cpOpen
                      ? t("收起首发那一张的对手盘")
                      : t("看首发那一张是从谁手里成交的")
                  }
                  onClick={() => onCpToggle(r.key)}
                >
                  {t("对手盘")}
                  <span className="ds-btn__caret" aria-hidden />
                </button>
              </div>
            ) : null}
          </div>
        </td>
        <td
          className={r.relative ? "is-right" : "is-right col-desktop"}
          data-label={t("相对大小")}
        >
          {r.relative ? <RelativeSizeCell r={r.relative} /> : ""}
        </td>
        <td data-label={t("过程")}>
          {r.exec ? (
            <div style={{ marginBottom: "var(--s-1)" }}>
              <ExecStyleTag style={r.exec} />
            </div>
          ) : null}
          {chips.length === 0 ? (
            <span
              className="faint"
              title={
                r.source === "alerts"
                  ? t(
                      "引擎没记过的合单只有规模和结算，没有加码、撤退、反手的记录。",
                    )
                  : undefined
              }
            >
              —
            </span>
          ) : (
            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                gap: "var(--s-1)",
                justifyContent: "inherit",
              }}
            >
              {chips.map((c) => (
                <Tag key={c.label} variant={c.variant}>
                  {c.label}
                </Tag>
              ))}
            </div>
          )}
        </td>
        <td data-label={t("结算")}>
          <div>
            <Tag variant={res.variant}>{res.state}</Tag>
            {res.detail ? (
              <div
                className={`mono ${res.detailTone === "muted" ? "muted" : res.detailTone}`}
                style={{ fontSize: "var(--t-sm)", marginTop: "var(--s-1)" }}
              >
                {res.detail}
              </div>
            ) : null}
          </div>
        </td>
      </tr>
      {open && size.expandable ? (
        <tr className="scan-order-fills">
          <td colSpan={COLS}>
            <ol
              id={stepsId}
              className="order-fills"
              aria-label={t("这条链的每一次出手")}
            >
              {stepLines(r, t, fmtWhen).map((s, i) => (
                <li key={i} className="order-fills__row">
                  <span className="order-fills__ts">{s.when}</span>
                  <span className="order-steps__role">{s.role}</span>
                  <span className="order-fills__usd">{s.amount}</span>
                  <span className="order-steps__tail">
                    <span className="muted">
                      {s.fills} · {s.avg}
                    </span>
                    {s.mark ? (
                      <Tag variant={s.mark.variant}>{s.mark.label}</Tag>
                    ) : null}
                  </span>
                </li>
              ))}
              {more ? (
                <li className="order-fills__more muted">{more}</li>
              ) : null}
            </ol>
          </td>
        </tr>
      ) : null}
      {cpOpen && rootId != null ? (
        <tr className="scan-order-fills">
          <td colSpan={COLS} id={cpId}>
            <div className="muted" style={{ fontSize: "var(--t-sm)" }}>
              {t("首发那一张合单的对手盘")}
            </div>
            <CounterpartyPanel orderId={rootId} fmtWhen={fmtWhen} />
          </td>
        </tr>
      ) : null}
    </>
  );
}

type Grouping = "order" | "build";

export default function WalletOrdersBlock({
  orders,
  address,
}: {
  orders: WalletOrders;
  address: string;
}) {
  const { t, lang } = useLang();
  const locale = lang === "en" ? "en-US" : "zh-CN";
  // 点开了的行；刷新之后还开着。
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());
  const toggle = useCallback((key: string) => {
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);
  // 点开了对手盘的行。
  const [cpOpen, setCpOpen] = useState<ReadonlySet<string>>(() => new Set());
  const cpToggle = useCallback((key: string) => {
    setCpOpen((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);
  const { rows, rules } = orders;
  // 按合单还是按建仓；没有出手记录时不放切换。
  const [grouping, setGrouping] = useState<Grouping>("order");
  const byBuild = grouping === "build" && rows.length > 0;
  // 执行方式（拆单聚合 S31）：接口带 exec=1 时才有，近 90 天四种的占比一行。
  const execLine = orders.exec ? execSharesLine(orders.exec, t) : null;

  return (
    <section id="wallet-orders" style={{ marginBottom: "var(--s-5)" }}>
      <div className="ds-card" style={{ overflow: "hidden" }}>
        <div className="card-bar">
          <span>{t("出手记录 · 近 {d} 天", { d: rules.windowDays })}</span>
          {rows.length > 0 ? (
            <Segmented<Grouping>
              ariaLabel={t("按合单还是按建仓")}
              value={grouping}
              onChange={setGrouping}
              options={[
                { value: "order", label: t("按合单") },
                { value: "build", label: t("按建仓") },
              ]}
            />
          ) : null}
        </div>
        <div className="note-strip">{sinceNote(orders.since, t, fmtDate)}</div>
        {byBuild ? (
          <WalletBuildsTable address={address} fmtWhen={fmtWhen} />
        ) : rows.length === 0 ? (
          <div
            className="ds-empty"
            style={{
              border: 0,
              borderRadius: 0,
              borderTop: "1px solid var(--ww-border)",
            }}
          >
            {t("近 {d} 天没有出手记录", { d: rules.windowDays })}
          </div>
        ) : (
          <>
            <div
              className="scan-summary"
              style={{ padding: "var(--s-3) var(--s-4)" }}
            >
              {summaryItems(orders, t).map((i) => (
                <span key={i.key} className="scan-summary__item">
                  <span className="scan-summary__k">{i.label}</span>
                  <span className="scan-summary__v">
                    {i.value}
                    {i.note ? (
                      <span
                        className="muted"
                        style={{
                          marginLeft: "var(--s-2)",
                          fontSize: "var(--t-sm)",
                          fontWeight: 400,
                        }}
                      >
                        {i.note}
                      </span>
                    ) : null}
                  </span>
                </span>
              ))}
            </div>
            {execLine ? (
              <div
                className="muted"
                style={{
                  padding: "0 var(--s-4) var(--s-3)",
                  fontSize: "var(--t-sm)",
                }}
              >
                {execLine}
              </div>
            ) : null}
            <div
              className="ds-table-wrap"
              style={{
                border: 0,
                borderRadius: 0,
                boxShadow: "none",
                borderTop: "1px solid var(--ww-border)",
              }}
            >
              <table className="ds-table">
                <thead>
                  <tr>
                    <th>{t("市场")}</th>
                    <th className="is-right">{t("规模")}</th>
                    <th
                      className="is-right"
                      title={t(
                        "这条链的累计金额是这个钱包近 90 天合单金额中位数的几倍（不含这条链）；占这个市场 24 小时成交量的多少。只显示，不进推送和评分。",
                      )}
                    >
                      {t("相对大小")}
                    </th>
                    <th>{t("过程")}</th>
                    <th>{t("结算")}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <OrderRow
                      key={r.key}
                      r={r}
                      open={open.has(r.key)}
                      onToggle={toggle}
                      cpOpen={cpOpen.has(r.key)}
                      onCpToggle={cpToggle}
                      t={t}
                      locale={locale}
                    />
                  ))}
                </tbody>
              </table>
            </div>
            {orders.capped ? (
              <div
                className="ds-hint"
                style={{
                  padding: "var(--s-2) var(--s-4)",
                  borderTop: "1px solid var(--ww-border)",
                }}
              >
                {cappedNote(rows.length, t)}
              </div>
            ) : null}
          </>
        )}
        {byBuild ? null : (
          <div className="note-strip">
            <div>
              {t(
                "一行是一条跟进：同一钱包在同一结果、同一方向上的首发，和之后的加码、撤退、反手；点开看每一次出手。",
              )}
            </div>
            <div>{orderRuleLabel(rules.gapSec, t)}</div>
            <div>
              {t(
                "加码按加码提醒的规则计次：累计比上次提醒时大出一截才记一次，首发那一张还在成交时也会记；没跨过这一截的加单只算进出手次数。点开的明细里，发出加码提醒的那一次后面标着「加码」。",
              )}
            </div>
            <div>
              {t(
                "盈亏都不减手续费。买入没结算写若中净赚：剩下的份额按 $1 兑付，加上卖出拿回的钱，减去买入的累计；结算了写已实现。卖出不知道当初的买入成本，只写卖出金额。",
              )}
            </div>
            <div>
              {t(
                "合单命中率：已结算的买入合单里命中的比例，一张合单一个样本，平局不算；少于 {n} 张写样本不足。和本站告警战绩并排看，不进战绩。",
                { n: rules.minSamples },
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

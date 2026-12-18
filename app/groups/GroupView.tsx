"use client";

import Link from "next/link";
import type { WalletGroupView } from "../../lib/walletGroups";
import { usdShort } from "../format";
import { useLang } from "../i18n";
import { SideTag, StatCard, Tag } from "../ui";

// 钱包分组的视图（Y17 / T40）：个人页的分组和公开分享页共用。只读本地库：合计持仓（本站持仓快照只拍聪明钱池里
// 的钱包，别的写「没拍到」）、几个钱包都持有的市场、最近 7 天的大单。

const short = (w: string) => `${w.slice(0, 6)}…${w.slice(-4)}`;

export function GroupView({ view }: { view: WalletGroupView }) {
  const { lang } = useLang();
  const zh = lang === "zh";
  const text = (a: string, b: string) => (zh ? a : b);
  const locale = zh ? "zh-CN" : "en-US";
  const when = (sec: number) =>
    new Date(sec * 1000).toLocaleString(locale, {
      hour12: false,
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  const t = view.totals;
  const pnl = t.valueUsd - t.costUsd;
  return (
    <div className="group-view">
      <section className="kpi kpi--four" style={{ marginBottom: "var(--s-3)" }}>
        <StatCard label={text("合计持仓现值", "Holdings value")}>
          <div className="kpi-value">{usdShort(t.valueUsd)}</div>
          <div className="kpi-sub">
            {text(
              `${t.positions} 个仓`,
              `${t.positions} position${t.positions === 1 ? "" : "s"}`,
            )}
          </div>
        </StatCard>
        <StatCard label={text("浮盈亏", "Unrealized P&L")}>
          <div
            className={`kpi-value ${pnl > 0 ? "up" : pnl < 0 ? "down" : ""}`}
          >
            {pnl >= 0 ? "+" : "−"}
            {usdShort(Math.abs(pnl))}
          </div>
          <div className="kpi-sub">{text("现值 − 成本", "value − cost")}</div>
        </StatCard>
        <StatCard label={text("快照拍到的钱包", "Wallets in snapshot")}>
          <div className="kpi-value">
            {t.covered} / {view.group.wallets}
          </div>
          <div className="kpi-sub">
            {text("只拍聪明钱池里的", "smart-money pool only")}
          </div>
        </StatCard>
        <StatCard label={text("几个钱包都持有", "Shared positions")}>
          <div className="kpi-value">{view.shared.length}</div>
          <div className="kpi-sub">
            {text("至少 2 个钱包同一边", "2+ wallets, same side")}
          </div>
        </StatCard>
      </section>
      <p className="ds-hint">
        {text(
          "持仓来自本站的持仓快照，只拍聪明钱池里的钱包；不在池里的钱包写「没拍到」，合计里没有它们。",
          "Holdings come from this site's position snapshot, which only covers wallets in the smart-money pool. Wallets outside it show “not in snapshot” and are left out of the totals.",
        )}
        {view.snapshotAt
          ? text(
              ` 快照时间 ${when(view.snapshotAt)}。`,
              ` Snapshot at ${when(view.snapshotAt)}.`,
            )
          : ""}
      </p>

      <h3 className="group-view__h">
        {text("几个钱包都持有的市场", "Markets held by several wallets")}
      </h3>
      {view.shared.length === 0 ? (
        <p className="ds-empty">
          {text(
            "组里没有两个以上的钱包持有同一边。",
            "No market side is held by two or more wallets in this group.",
          )}
        </p>
      ) : (
        <div className="ds-table-wrap">
          <table className="ds-table ds-table--compact">
            <thead>
              <tr>
                <th>{text("市场 · 结果", "Market · outcome")}</th>
                <th className="is-right">{text("持有的钱包", "Wallets")}</th>
                <th className="is-right">{text("现值", "Value")}</th>
              </tr>
            </thead>
            <tbody>
              {view.shared.map((m) => (
                <tr key={`${m.conditionId}|${m.outcome}`}>
                  <td style={{ whiteSpace: "normal", minWidth: 200 }}>
                    <Link href={`/market/${m.conditionId}`}>{m.title}</Link>{" "}
                    <Tag>{m.outcome}</Tag>
                  </td>
                  <td
                    className="is-right num"
                    data-label={text("持有的钱包", "Wallets")}
                  >
                    {m.holders}
                  </td>
                  <td
                    className="is-right num"
                    data-label={text("现值", "Value")}
                  >
                    {usdShort(m.valueUsd)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <h3 className="group-view__h">
        {text(
          `最近 ${view.tradesDays} 天的大单`,
          `Big trades, last ${view.tradesDays} days`,
        )}
      </h3>
      {view.trades.length === 0 ? (
        <p className="ds-empty">
          {text(
            "这段时间组里的钱包没有本站记下的大单。",
            "No big trades recorded for these wallets in this period.",
          )}
        </p>
      ) : (
        <ul className="group-view__trades">
          {view.trades.map((x) => (
            <li key={x.alertId}>
              <span className="num muted">{when(x.at)}</span>
              <SideTag side={x.side} />
              <Link href={`/market/${x.conditionId}`}>{x.title}</Link>
              <span>
                {x.outcome} @ {(x.price * 100).toFixed(1)}¢ ·{" "}
                <span className="num">{usdShort(x.usd)}</span>
              </span>
              <Link className="num" href={`/wallet/${x.wallet}`}>
                {short(x.wallet)}
              </Link>
              {x.type === "smart" && <Tag>{text("聪明钱", "Smart money")}</Tag>}
            </li>
          ))}
        </ul>
      )}

      <h3 className="group-view__h">{text("钱包", "Wallets")}</h3>
      <ul className="group-view__wallets">
        {view.wallets.map((w) => (
          <li key={w.wallet}>
            <Link className="num" href={`/wallet/${w.wallet}`}>
              {short(w.wallet)}
            </Link>
            <span className="muted">
              {w.inSnapshot
                ? text(
                    `${w.positions} 个仓 · ${usdShort(w.valueUsd)}`,
                    `${w.positions} position${w.positions === 1 ? "" : "s"} · ${usdShort(w.valueUsd)}`,
                  )
                : text("没拍到", "not in snapshot")}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

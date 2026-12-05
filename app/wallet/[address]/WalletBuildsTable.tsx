"use client";

// 钱包档案「出手记录」按建仓（拆单聚合 S27，P25）：出手记录切到「按建仓」时才取 /api/wallet/{a}/builds，
// 一次建仓一行，点开是它包含的合单。读法在 lib/orders/builds.ts，每一格写什么在 ./walletBuildsView.ts。
// 零上游，只展示。

import { useCallback, useEffect, useState } from "react";
import type { WalletBuildRow, WalletBuilds } from "../../../lib/orders/builds";
import { priceCents, DASH } from "../../format";
import { useLang } from "../../i18n";
import type { TFn } from "../../markets/marketColumns";
import { MarketSlugActions, Tag } from "../../ui";
import {
  buildsCappedNote,
  buildsRuleNote,
  buildSizeCell,
  buildState,
  moreMembersText,
  spanText,
} from "./walletBuildsView";
import { usdExact } from "./walletOrdersView";

const COLS = 4;

function BuildRow({
  r,
  open,
  onToggle,
  t,
  fmtWhen,
  locale,
}: {
  r: WalletBuildRow;
  open: boolean;
  onToggle: (key: string) => void;
  t: TFn;
  fmtWhen: (sec: number) => string;
  locale: string;
}) {
  const size = buildSizeCell(r, t);
  const state = buildState(r, t);
  const listId = `wallet-build-orders-${r.key.replace(/[^\w-]/g, "_")}`;
  const more = moreMembersText(r.moreMembers, t);
  const full = (sec: number) =>
    new Date(sec * 1000).toLocaleString(locale, { hour12: false });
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
              r.title || r.conditionId || DASH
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
              {r.outcome ? <Tag>{r.outcome}</Tag> : null}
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
                      "这次建仓里有在页面上现切的合单，只看得到过门槛的成交，合计是下限。",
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
                  aria-controls={open ? listId : undefined}
                  title={open ? t("收起每一张合单") : t("展开每一张合单")}
                  onClick={() => onToggle(r.key)}
                >
                  {size.orders}
                  <span className="ds-btn__caret" aria-hidden />
                </button>
              ) : (
                <span className="muted">{size.orders}</span>
              )}
            </div>
          </div>
        </td>
        <td data-label={t("时间")}>
          <div>
            <div className="mono" style={{ whiteSpace: "nowrap" }}>
              <span title={full(r.firstTs)}>{fmtWhen(r.firstTs)}</span>
              {" → "}
              <span title={full(r.lastTs)}>{fmtWhen(r.lastTs)}</span>
            </div>
            <div className="muted" style={{ fontSize: "var(--t-sm)" }}>
              {spanText(r.lastTs - r.firstTs, t)}
            </div>
          </div>
        </td>
        <td data-label={t("状态")}>
          <div>
            <Tag variant={state.variant}>{state.label}</Tag>
            {state.detail ? (
              <div
                className="muted"
                style={{ fontSize: "var(--t-sm)", marginTop: "var(--s-1)" }}
              >
                {state.detail}
              </div>
            ) : null}
          </div>
        </td>
      </tr>
      {open && size.expandable ? (
        <tr className="scan-order-fills">
          <td colSpan={COLS}>
            <ol
              id={listId}
              className="order-fills"
              aria-label={t("这次建仓的每一张合单")}
            >
              {r.members.map((m) => (
                <li key={m.key} className="order-fills__row">
                  <span className="order-fills__ts" title={full(m.firstTs)}>
                    {fmtWhen(m.firstTs)}
                  </span>
                  <span className="order-fills__usd">
                    {m.source === "engine" ? "" : "≥"}
                    {usdExact(m.usd)}
                  </span>
                  <span className="order-steps__tail">
                    <span className="muted">
                      {m.vwap == null
                        ? DASH
                        : t("均价 {p}", { p: priceCents(m.vwap) })}
                    </span>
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
    </>
  );
}

export default function WalletBuildsTable({
  address,
  fmtWhen,
}: {
  address: string;
  fmtWhen: (sec: number) => string;
}) {
  const { t, lang } = useLang();
  const locale = lang === "en" ? "en-US" : "zh-CN";
  const [data, setData] = useState<WalletBuilds | null>(null);
  const [error, setError] = useState(false);
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());
  const toggle = useCallback((key: string) => {
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  useEffect(() => {
    let alive = true;
    setError(false);
    fetch(`/api/wallet/${address}/builds`)
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return (await res.json()) as WalletBuilds;
      })
      .then((b) => {
        if (alive) setData(b);
      })
      .catch(() => {
        if (alive) setError(true);
      });
    return () => {
      alive = false;
    };
  }, [address]);

  const emptyStyle = {
    border: 0,
    borderRadius: 0,
    borderTop: "1px solid var(--ww-border)",
  } as const;

  if (error) {
    return (
      <div className="ds-empty" style={emptyStyle}>
        {t("建仓这次没读到，刷新页面再试。")}
      </div>
    );
  }
  if (data == null) {
    return (
      <div className="ds-empty" style={emptyStyle}>
        {t("正在串建仓…")}
      </div>
    );
  }
  return (
    <>
      {data.rows.length === 0 ? (
        <div className="ds-empty" style={emptyStyle}>
          {t("近 {d} 天没有买入建仓", { d: data.rules.windowDays })}
        </div>
      ) : (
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
                <th>{t("时间")}</th>
                <th>{t("状态")}</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((r) => (
                <BuildRow
                  key={r.key}
                  r={r}
                  open={open.has(r.key)}
                  onToggle={toggle}
                  t={t}
                  fmtWhen={fmtWhen}
                  locale={locale}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data.capped ? (
        <div
          className="ds-hint"
          style={{
            padding: "var(--s-2) var(--s-4)",
            borderTop: "1px solid var(--ww-border)",
          }}
        >
          {buildsCappedNote(data.rows.length, t)}
        </div>
      ) : null}
      <div className="note-strip">
        <div>{buildsRuleNote(data.rules, t)}</div>
        <div>
          {t(
            "合单来自合单引擎（影子和正式都算）和本站大额、聪明钱提醒里引擎没记过的段；有现切的段时金额前带「≥」，是下限。建仓只是展示，不进推送，也不进战绩。",
          )}
        </div>
      </div>
    </>
  );
}

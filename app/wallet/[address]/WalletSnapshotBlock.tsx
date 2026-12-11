"use client";

// 钱包页「持仓日历」(下一轮脑暴 W2):这个钱包某个已收盘 UTC 日收盘时拿着什么,和前一天比加减了
// 什么。数据是 Polymarket 按天存的(/v2/positions/snapshot,2025-12-31 起),那条路由限流很紧:打开
// 页面只读本站已经存下的日子,有人点「读这一天」才排队去问,读到的存下来,再看不用等。读法在
// lib/positionSnapshot.ts,每一格写什么在 ../../walletSnapshotView.ts。

import { useCallback, useEffect, useRef, useState } from "react";
import type { WalletSnapshotResponse } from "../../api/wallet/[address]/snapshot/route";
import { pctChange, priceCents, signedUsdShort, usdShort } from "../../format";
import { useLang } from "../../i18n";
import { Tag } from "../../ui";
import {
  changeLabel,
  changeTag,
  isPending,
  sharesText,
  shiftDay,
  sourceLabel,
  stateText,
  summaryPnl,
} from "../../walletSnapshotView";

/** 表里先列几个仓(再多点「全部」)。 */
const FIRST_ROWS = 20;
/** 读到之前每隔多久再问一次本站。 */
const POLL_MS = 4_000;
/** 等这么久还没读到就不再自动问了(页面写「还在排队」,可以再点)。 */
const POLL_MAX_MS = 3 * 60_000;

export default function WalletSnapshotBlock({ address }: { address: string }) {
  const { t } = useLang();
  const [data, setData] = useState<WalletSnapshotResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [date, setDate] = useState<string | null>(null);
  const [compare, setCompare] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [gaveUp, setGaveUp] = useState(false);
  const pollRef = useRef<{ timer: number | null; since: number }>({
    timer: null,
    since: 0,
  });

  const stopPoll = () => {
    if (pollRef.current.timer != null) {
      window.clearTimeout(pollRef.current.timer);
      pollRef.current.timer = null;
    }
  };

  const load = useCallback(
    async (opts: { date?: string; compare?: boolean; fetch?: boolean }) => {
      const q = new URLSearchParams();
      if (opts.date) q.set("date", opts.date);
      if (opts.compare) q.set("compare", "1");
      if (opts.fetch) q.set("fetch", "1");
      try {
        const res = await fetch(`/api/wallet/${address}/snapshot?${q}`);
        const body = (await res.json()) as WalletSnapshotResponse & {
          error?: string;
        };
        if (!res.ok || body.error) {
          setError(body.error ?? `HTTP ${res.status}`);
          return null;
        }
        setError(null);
        setData(body);
        return body;
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
        return null;
      }
    },
    [address],
  );

  // 打开页面:只读本站存下的日子,不碰上游。
  useEffect(() => {
    setData(null);
    setDate(null);
    setGaveUp(false);
    stopPoll();
    void load({}).then((b) => {
      if (b) setDate(b.days.at(-1)?.date ?? b.lastDay);
    });
    return stopPoll;
  }, [address, load]);

  // 选了一天:本站有就直接给;没有就等人点「读这一天」。
  useEffect(() => {
    if (!date) return;
    stopPoll();
    setGaveUp(false);
    setShowAll(false);
    void load({ date, compare });
  }, [date, compare, load]);

  const poll = useCallback(
    (d: string, cmp: boolean) => {
      stopPoll();
      pollRef.current.since = Date.now();
      const step = async () => {
        const b = await load({ date: d, compare: cmp, fetch: true });
        if (!b) return;
        const waiting = isPending(b.dayState) || isPending(b.prevState);
        if (!waiting) return;
        if (Date.now() - pollRef.current.since > POLL_MAX_MS) {
          setGaveUp(true);
          return;
        }
        pollRef.current.timer = window.setTimeout(step, POLL_MS);
      };
      void step();
    },
    [load],
  );

  if (!data) {
    return error ? (
      <section id="wallet-snapshot" style={{ marginBottom: "var(--s-5)" }}>
        <div className="ds-card">
          <div className="card-bar">{t("持仓日历")}</div>
          <div className="ds-empty" style={{ border: 0 }}>
            {t("持仓日历这次没读到，刷新页面再试。")}
          </div>
        </div>
      </section>
    ) : null;
  }

  const day = data.date === date ? data.day : null;
  const prev = data.date === date ? data.prev : null;
  const s = day?.summary ?? null;
  const pnl = summaryPnl(s);
  const missing =
    date != null &&
    data.date === date &&
    (!day || (compare && data.prevDate != null && !prev));
  const status =
    stateText(data.dayState, t) ??
    (compare ? stateText(data.prevState, t) : null);
  const waiting = isPending(data.dayState) || isPending(data.prevState);
  const rows = day ? (showAll ? day.rows : day.rows.slice(0, FIRST_ROWS)) : [];
  const step = (n: number) =>
    date ? shiftDay(date, n, data.firstDay, data.lastDay) : null;

  return (
    <section id="wallet-snapshot" style={{ marginBottom: "var(--s-5)" }}>
      <div className="ds-card" style={{ overflow: "hidden" }}>
        <div className="card-bar">{t("持仓日历 · 某天收盘时拿着什么")}</div>
        <div
          style={{
            padding: "var(--s-3) var(--s-4)",
            display: "flex",
            gap: "var(--s-2)",
            alignItems: "center",
            flexWrap: "wrap",
          }}
        >
          <button
            type="button"
            className="ds-btn ds-btn--sm"
            disabled={!step(-1)}
            onClick={() => setDate(step(-1))}
            aria-label={t("前一天")}
          >
            ‹
          </button>
          <input
            type="date"
            className="ds-input ds-input--mono"
            style={{ height: "var(--h-btn-s)" }}
            value={date ?? ""}
            min={data.firstDay}
            max={data.lastDay}
            onChange={(e) => {
              const v = e.target.value;
              if (v >= data.firstDay && v <= data.lastDay) setDate(v);
            }}
            aria-label={t("哪一天（UTC）")}
          />
          <button
            type="button"
            className="ds-btn ds-btn--sm"
            disabled={!step(1)}
            onClick={() => setDate(step(1))}
            aria-label={t("后一天")}
          >
            ›
          </button>
          <label
            style={{
              display: "inline-flex",
              gap: "var(--s-1)",
              alignItems: "center",
            }}
          >
            <input
              type="checkbox"
              checked={compare}
              onChange={(e) => setCompare(e.target.checked)}
            />
            {t("和前一天比")}
          </label>
          {missing && !waiting ? (
            <button
              type="button"
              className="ds-btn ds-btn--sm ds-btn--primary"
              onClick={() => date && poll(date, compare)}
            >
              {compare ? t("读这两天") : t("读这一天")}
            </button>
          ) : null}
          {status ? <span className="faint">{status}</span> : null}
          {gaveUp && waiting ? (
            <span className="faint">{t("还在排队，过一会儿再点一次。")}</span>
          ) : null}
          {data.busy ? (
            <span className="faint">
              {t("现在排队的人太多，过几分钟再点。")}
            </span>
          ) : null}
        </div>
        {error ? (
          <div
            className="ds-hint"
            style={{ padding: "0 var(--s-4) var(--s-3)" }}
          >
            {error}
          </div>
        ) : null}

        {day ? (
          <>
            <div
              style={{
                padding: "0 var(--s-4) var(--s-3)",
                display: "flex",
                gap: "var(--s-4)",
                flexWrap: "wrap",
                alignItems: "baseline",
              }}
            >
              <span>
                {t("{d} 收盘", { d: day.date })} ·{" "}
                {t("{n} 个仓", { n: s?.positions ?? day.rowsRead })}
              </span>
              <span>
                {t("市值")} <b>{usdShort(s?.value)}</b>
              </span>
              <span>
                {t("成本")} {usdShort(s?.costBasis)}
              </span>
              <span>
                {t("浮盈")}{" "}
                <span className={pnl == null ? "" : pnl >= 0 ? "up" : "down"}>
                  {signedUsdShort(pnl)}
                </span>
                {pnl != null && s?.costBasis ? (
                  <span className="faint">
                    {" "}
                    ({pctChange(pnl / s.costBasis)})
                  </span>
                ) : null}
              </span>
              {s ? (
                <span className="faint">
                  {t("估值：收盘价 {m} · 结算价 {st} · 按成本 {b}", {
                    m: usdShort(s.bySource.mark),
                    st: usdShort(s.bySource.settlement),
                    b: usdShort(s.bySource.basis),
                  })}
                </span>
              ) : null}
            </div>
            {rows.length > 0 ? (
              <div
                className="ds-table-wrap"
                style={{ border: 0, borderRadius: 0 }}
              >
                <table className="ds-table">
                  <thead>
                    <tr>
                      <th>{t("市场 / 结果")}</th>
                      <th className="is-right">{t("份额")}</th>
                      <th className="is-right">{t("建仓均价")}</th>
                      <th className="is-right">{t("那天的价")}</th>
                      <th className="is-right">{t("市值")}</th>
                      <th className="is-right">{t("成本")}</th>
                      <th className="is-right">{t("浮盈")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => {
                      const p =
                        r.costBasis != null ? r.value - r.costBasis : null;
                      return (
                        <tr key={r.asset}>
                          <td className="cell-wrap" style={{ maxWidth: 380 }}>
                            {r.eventSlug ? (
                              <a
                                href={`https://polymarket.com/event/${r.eventSlug}`}
                                target="_blank"
                                rel="noreferrer"
                              >
                                {r.title}
                              </a>
                            ) : (
                              r.title
                            )}
                            <div className="ds-hint">{r.outcome}</div>
                          </td>
                          <td className="is-right" data-label={t("份额")}>
                            {sharesText(r.size)}
                          </td>
                          <td className="is-right" data-label={t("建仓均价")}>
                            {priceCents(r.avgPrice)}
                          </td>
                          <td className="is-right" data-label={t("那天的价")}>
                            {priceCents(r.price)}
                            {r.priceSource && r.priceSource !== "mark" ? (
                              <div className="ds-hint">
                                {sourceLabel(r.priceSource, t)}
                              </div>
                            ) : null}
                          </td>
                          <td className="is-right" data-label={t("市值")}>
                            {usdShort(r.value)}
                          </td>
                          <td className="is-right" data-label={t("成本")}>
                            {usdShort(r.costBasis)}
                          </td>
                          <td className="is-right" data-label={t("浮盈")}>
                            <span
                              className={
                                p == null ? "" : p >= 0 ? "up" : "down"
                              }
                            >
                              {signedUsdShort(p)}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : null}
            {day.rows.length > FIRST_ROWS ? (
              <div style={{ padding: "var(--s-2) var(--s-4)" }}>
                <button
                  type="button"
                  className="ds-btn ds-btn--sm"
                  onClick={() => setShowAll((v) => !v)}
                >
                  {showAll
                    ? t("只看前 {n} 个", { n: FIRST_ROWS })
                    : t("看全部 {n} 个", { n: day.rows.length })}
                </button>
              </div>
            ) : null}
          </>
        ) : null}

        {compare && day && prev && data.changes ? (
          <div style={{ borderTop: "1px solid var(--ww-border)" }}>
            <div
              className="ds-label"
              style={{ padding: "var(--s-3) var(--s-4) var(--s-2)" }}
            >
              {t("和前一天（{d}）比", { d: prev.date })}
              {s && prev.summary ? (
                <span className="faint">
                  {" "}
                  ·{" "}
                  {t("市值 {a} → {b}", {
                    a: usdShort(prev.summary.value),
                    b: usdShort(s.value),
                  })}
                </span>
              ) : null}
            </div>
            {data.changes.length === 0 ? (
              <div className="ds-empty" style={{ border: 0 }}>
                {t("两天的仓没有变化（份额变动不到 1% 的不算）。")}
              </div>
            ) : (
              <div
                className="ds-table-wrap"
                style={{ border: 0, borderRadius: 0 }}
              >
                <table className="ds-table">
                  <thead>
                    <tr>
                      <th>{t("变化")}</th>
                      <th>{t("市场 / 结果")}</th>
                      <th className="is-right">{t("份额（前 → 后）")}</th>
                      <th className="is-right">{t("约合")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.changes.slice(0, 30).map((c) => (
                      <tr key={`${c.kind}-${c.row.asset}`}>
                        <td>
                          <Tag variant={changeTag(c.kind)}>
                            {changeLabel(c.kind, t)}
                          </Tag>
                        </td>
                        <td className="cell-wrap" style={{ maxWidth: 380 }}>
                          {c.row.title}
                          <div className="ds-hint">{c.row.outcome}</div>
                        </td>
                        <td
                          className="is-right"
                          data-label={t("份额（前 → 后）")}
                        >
                          {sharesText(c.sizeBefore)} → {sharesText(c.sizeAfter)}
                        </td>
                        <td className="is-right" data-label={t("约合")}>
                          {usdShort(
                            Math.abs(c.sizeAfter - c.sizeBefore) *
                              (c.row.price ?? c.row.avgPrice ?? 0),
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {data.changesPartial ? (
              <div
                className="ds-hint"
                style={{ padding: "var(--s-2) var(--s-4)" }}
              >
                {t(
                  "这个钱包仓太多，只比了两天各自市值最大的 {n} 个：小仓掉出前 {n} 会显示成清仓。",
                  { n: data.rules.keepRows },
                )}
              </div>
            ) : null}
          </div>
        ) : null}

        {data.days.length > 0 ? (
          <div
            style={{
              padding: "var(--s-3) var(--s-4)",
              borderTop: "1px solid var(--ww-border)",
              display: "flex",
              gap: "var(--s-2)",
              flexWrap: "wrap",
              alignItems: "center",
            }}
          >
            <span className="ds-label">{t("读过的日子")}</span>
            {data.days
              .slice(-14)
              .reverse()
              .map((d) => (
                <button
                  key={d.date}
                  type="button"
                  className={
                    d.date === date
                      ? "ds-btn ds-btn--sm ds-btn--primary"
                      : "ds-btn ds-btn--sm"
                  }
                  onClick={() => setDate(d.date)}
                >
                  {d.date.slice(5)} · {usdShort(d.summary?.value)}
                </button>
              ))}
          </div>
        ) : null}
        <div className="note-strip">
          {t(
            "Polymarket 按 UTC 天存的收盘持仓（2025-12-31 起，到昨天），一天定了不再变；估值按那天的收盘价，已结算的按结算价，没有价的按成本。上游限流很紧：点了才去读，全站排队一次一单，读到的本站存 30 天。只展示，不进评分、信号和战绩。",
          )}
          {day && (day.truncated || day.rowsRead > day.rows.length)
            ? " " +
              t(
                "这一天读到 {n} 个仓，存下市值最大的 {k} 个；合计照 Polymarket 的。",
                {
                  n: day.rowsRead,
                  k: day.rows.length,
                },
              )
            : ""}
        </div>
      </div>
    </section>
  );
}

"use client";

// 市场卡第 08 段「出现在哪些组合单里」(第二轮 U10,2026-11-06)。数据在
// /api/market/[cid]/combos(lib/marketCombos.ts):组合单雷达自己收的成交和腿,零上游,
// 打开市场卡就读。一个组合单一行:这个市场那条腿押的结果、其余的腿、收录到的买入
// (买全中那边 / 买反过来那边分开记)、组合单的结果。
//
// 买反过来那边押的是「不全中」,和这个市场押哪边无关,所以「押哪个结果」的汇总只算
// 买全中那边的。只是展示,不进告警、信号和战绩。

import Link from "../../Link";
import { useEffect, useState } from "react";
import type { LegStatus } from "../../../lib/comboFills";
import { COMBO_VIEW_DAYS } from "../../../lib/comboRules";
import type { MarketComboRow, MarketCombos } from "../../../lib/marketCombos";
import { useLang } from "../../i18n";
import { InlineLoadError, Tag } from "../../ui";
import { timeLabel, usdShort } from "./replayLanes";
import { SectionBar } from "./SectionBar";

type T = ReturnType<typeof useLang>["t"];

const usd = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;

function LegStatusText({ status, t }: { status: LegStatus; t: T }) {
  if (status === "OPEN") return <span className="muted">{t("进行中")}</span>;
  if (status === "RESOLVED_WIN") return <span>✅ {t("中了")}</span>;
  if (status === "RESOLVED_LOSS") return <span>❌ {t("没中")}</span>;
  return <span title={status}>➖ {t("其他结算")}</span>;
}

/** 组合单的结果,按全中那边说(买反过来的人正好相反,所以不上涨跌色)。 */
function ResultText({ r, t }: { r: MarketComboRow; t: T }) {
  if (r.result == null) {
    return <span className="muted">{t("腿还没查全")}</span>;
  }
  if (r.result === "won") return <span>{t("全中")}</span>;
  if (r.result === "lost") return <span>{t("没全中")}</span>;
  if (r.result === "partial") {
    return (
      <span
        title={t(
          "全部腿已结算，有腿既不是赢也不是输（比如作废），只赔一部分。",
        )}
      >
        {t("部分赔付")}
      </span>
    );
  }
  const k = r.legsResolved ?? 0;
  return (
    <span
      className="muted"
      title={t("已结算 {k} 条腿，共 {n} 条", { k, n: r.legsTotal })}
    >
      {t("进行中 {k}/{n}", { k, n: r.legsTotal })}
    </span>
  );
}

function SideCell({ s, t }: { s: MarketComboRow["yes"]; t: T }) {
  if (s.fills === 0) return <span className="faint">—</span>;
  return (
    <div>
      {usd(s.usd)}
      <div className="ds-hint">
        {t("{w} 个钱包 · 中了得 {p}", { w: s.wallets, p: usdShort(s.payout) })}
      </div>
    </div>
  );
}

export function CombosSection({
  conditionId,
  slug,
  title,
}: {
  conditionId: string;
  slug: string | null;
  title: string | null;
}) {
  const { t } = useLang();
  const [state, setState] = useState<{
    data: MarketCombos | null;
    error: string | null;
  }>({ data: null, error: null });
  // 打开页面就自动加载、没有按钮:失败条上的「重试」把它加一,重跑加载。
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    setState({ data: null, error: null });
    const qs = slug ? `?slug=${encodeURIComponent(slug)}` : "";
    fetch(`/api/market/${conditionId}/combos${qs}`)
      .then(async (res) => {
        const json = (await res.json()) as MarketCombos & { error?: string };
        if (!active) return;
        if (!res.ok || json.error) {
          setState({ data: null, error: json.error ?? `HTTP ${res.status}` });
        } else {
          setState({ data: json, error: null });
        }
      })
      .catch((e) => {
        if (active) {
          setState({
            data: null,
            error: e instanceof Error ? e.message : String(e),
          });
        }
      });
    return () => {
      active = false;
    };
  }, [conditionId, slug, attempt]);

  const m = state.data;
  const radarHref = title
    ? `/combos?q=${encodeURIComponent(title.slice(0, 80))}`
    : "/combos";

  return (
    <section style={{ marginBottom: "var(--s-4)" }}>
      <div className="ds-card" style={{ overflow: "hidden" }}>
        <SectionBar
          n="08"
          title={t("出现在哪些组合单里")}
          note={t("组合单雷达收录的 · 只算买入 · 只展示")}
        />
        {state.error != null && (
          <div className="ds-empty" style={{ border: 0, borderRadius: 0 }}>
            <InlineLoadError
              error={state.error}
              center
              onRetry={() => setAttempt((n) => n + 1)}
            />
          </div>
        )}
        {state.error == null && m == null && (
          <div className="ds-empty" style={{ border: 0, borderRadius: 0 }}>
            {t("加载中…")}
          </div>
        )}
        {m != null && m.combos === 0 && (
          <div className="ds-empty" style={{ border: 0, borderRadius: 0 }}>
            <div>
              {t("近 {d} 天收录的组合单里，没有一条腿押在这个市场上", {
                d: m.rules.keepDays,
              })}
            </div>
            <div className="ds-hint" style={{ marginTop: "var(--s-2)" }}>
              {t("组合单雷达只收单笔 ≥ {min} 的组合单成交。", {
                min: usd(m.rules.collectMinUsd),
              })}
              {m.pendingLegs > 0
                ? ` ${t("还有 {n} 笔收录的买入没查到腿，查到后这里可能会多几个。", { n: m.pendingLegs })}`
                : ""}
            </div>
            <div style={{ marginTop: "var(--s-3)" }}>
              <Link href="/combos">{t("去组合单雷达")}</Link>
            </div>
          </div>
        )}
        {m != null && m.combos > 0 && (
          <>
            <div
              className="scan-summary"
              style={{ padding: "var(--s-3) var(--s-4)" }}
            >
              <span className="scan-summary__item">
                <span className="scan-summary__k">{t("组合单")}</span>
                <span className="scan-summary__v">{m.combos}</span>
              </span>
              <span className="scan-summary__item">
                <span className="scan-summary__k">{t("钱包")}</span>
                <span className="scan-summary__v">{m.wallets}</span>
              </span>
              <span className="scan-summary__item">
                <span className="scan-summary__k">{t("买入")}</span>
                <span className="scan-summary__v">{usd(m.usd)}</span>
              </span>
              {m.byOutcome.map((o) => (
                <span key={o.outcome} className="scan-summary__item">
                  <span className="scan-summary__k">
                    {t("全中押 {o}", { o: o.outcome || "—" })}
                  </span>
                  <span className="scan-summary__v">
                    {t("{n} 个 · {usd}", { n: o.combos, usd: usd(o.usd) })}
                  </span>
                </span>
              ))}
              {m.noSide.combos > 0 && (
                <span className="scan-summary__item">
                  <span className="scan-summary__k">{t("买反过来")}</span>
                  <span className="scan-summary__v">
                    {t("{n} 个 · {usd}", {
                      n: m.noSide.combos,
                      usd: usd(m.noSide.usd),
                    })}
                  </span>
                </span>
              )}
            </div>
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
                    <th>{t("这条腿押")}</th>
                    <th>{t("其余的腿")}</th>
                    <th className="is-right">{t("买全中")}</th>
                    <th className="is-right">{t("买反过来")}</th>
                    <th>{t("组合单结果")}</th>
                    <th className="is-right">{t("最近买入")}</th>
                  </tr>
                </thead>
                <tbody>
                  {m.rows.map((r) => (
                    <tr key={r.comboId}>
                      {/* 不带 data-label:窄屏卡片模式下这一格当卡头。 */}
                      <td>
                        <div
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 6,
                            flexWrap: "wrap",
                          }}
                        >
                          <Tag>{r.outcome || "—"}</Tag>
                          <LegStatusText status={r.legStatus} t={t} />
                        </div>
                        <div className="ds-hint">
                          {r.legPrice != null
                            ? t("共 {n} 条腿 · 这条腿 {p}", {
                                n: r.legsTotal,
                                p: `${+(r.legPrice * 100).toFixed(1)}¢`,
                              })
                            : t("共 {n} 条腿", { n: r.legsTotal })}
                        </div>
                      </td>
                      <td data-label={t("其余的腿")}>
                        {r.otherLegs.length === 0 ? (
                          <span className="faint">—</span>
                        ) : (
                          <div>
                            {r.otherLegs.map((l, i) => (
                              <div key={i} style={{ fontSize: "var(--t-sm)" }}>
                                <span>{l.question || "—"}</span>
                                <span className="muted">
                                  {` · ${l.outcome || "—"}`}
                                </span>
                                {l.status !== "OPEN" && (
                                  <>
                                    {" "}
                                    <span style={{ whiteSpace: "nowrap" }}>
                                      <LegStatusText status={l.status} t={t} />
                                    </span>
                                  </>
                                )}
                              </div>
                            ))}
                            {r.moreLegs > 0 && (
                              <div className="ds-hint">
                                {t("还有 {n} 条", { n: r.moreLegs })}
                              </div>
                            )}
                          </div>
                        )}
                      </td>
                      <td
                        className="is-right num mono"
                        data-label={t("买全中")}
                      >
                        <SideCell s={r.yes} t={t} />
                      </td>
                      <td
                        className="is-right num mono"
                        data-label={t("买反过来")}
                      >
                        <SideCell s={r.no} t={t} />
                        {r.unknown.fills > 0 && (
                          <div className="ds-hint">
                            {t("另有 {usd} 不知道买的哪边", {
                              usd: usd(r.unknown.usd),
                            })}
                          </div>
                        )}
                      </td>
                      <td data-label={t("组合单结果")}>
                        <ResultText r={r} t={t} />
                      </td>
                      <td
                        className="is-right mono muted"
                        data-label={t("最近买入")}
                      >
                        {timeLabel(r.lastTs)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {m.combos > m.rows.length && (
              <div
                className="ds-hint"
                style={{
                  padding: "var(--s-2) var(--s-4)",
                  borderTop: "1px solid var(--ww-border)",
                }}
              >
                {t("只列最近有买入的 {n} 个，共 {total} 个", {
                  n: m.rows.length,
                  total: m.combos,
                })}
              </div>
            )}
            <div className="note-strip">
              <div>
                {t(
                  "组合单雷达收录单笔 ≥ {min} 的组合单成交，留 {d} 天。腿有真市场 id 的按它认，只有持仓接口给的腿按市场短名认。买全中 = 押这条腿和其余几条腿都中；买反过来 = 押不全中，和这个市场押哪边无关。只是展示，不进信号与战绩。",
                  { min: usd(m.rules.collectMinUsd), d: m.rules.keepDays },
                )}
              </div>
              {m.pendingLegs > 0 && (
                <div>
                  {t(
                    "还有 {n} 笔收录的买入没查到腿，查到后这里可能会多几个。",
                    { n: m.pendingLegs },
                  )}
                </div>
              )}
              <div style={{ marginTop: "var(--s-2)" }}>
                <Link href={radarHref}>
                  {t("在组合单雷达里看近 {d} 天的逐笔成交", {
                    d: COMBO_VIEW_DAYS,
                  })}
                </Link>
              </div>
            </div>
          </>
        )}
      </div>
    </section>
  );
}

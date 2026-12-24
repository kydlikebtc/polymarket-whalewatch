"use client";

// 钱包档案「组合单」(第二轮 U8,2026-11-06)。组合单雷达收录到的、这个钱包的组合单
// 成交(lib/walletCombos.ts),一个组合单一行:押的哪边、各条腿、收录到的买入和卖出、
// 按它押的那边算的结果。零上游,只展示。雷达只收单笔 ≥ $1,000 的,所以这不是它的全部
// 组合单;「当前持仓」那一格的总资产里才是官方算的全部未结束组合单(按成本)。

import Link from "../../Link";
import type { LegStatus } from "../../../lib/comboFills";
import { COMBO_VIEW_DAYS } from "../../../lib/comboRules";
import type { WalletComboRow, WalletCombos } from "../../../lib/walletCombos";
import { timeLabel, usdShort } from "../../market/[conditionId]/replayLanes";
import { useLang } from "../../i18n";
import { Tag } from "../../ui";
import { marketUrl } from "../../../lib/polymarketLinks";

type T = ReturnType<typeof useLang>["t"];

const usd = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
const cents = (p: number) => `${+(p * 100).toFixed(1)}¢`;

function LegStatusText({ status, t }: { status: LegStatus; t: T }) {
  if (status === "OPEN") return <span className="muted">{t("进行中")}</span>;
  if (status === "RESOLVED_WIN") return <span>✅ {t("中了")}</span>;
  if (status === "RESOLVED_LOSS") return <span>❌ {t("没中")}</span>;
  return <span title={status}>➖ {t("其他结算")}</span>;
}

function PickTag({ pick, t }: { pick: WalletComboRow["pick"]; t: T }) {
  if (pick === "yes") return <Tag>{t("买全中")}</Tag>;
  if (pick === "no") return <Tag>{t("买反过来")}</Tag>;
  return (
    <span
      className="muted"
      title={t("持仓接口没给出这个仓（比如已经卖掉了），不知道买的哪边。")}
    >
      {t("不知道哪边")}
    </span>
  );
}

/**
 * 按这个钱包押的那边说结果(买反过来的,组合单全中就是没押中)。说不出来的写「说不准」,
 * 和上面的合计同一个词;为什么说不出来(腿还没查到、不知道押哪边)押哪边那一格已经写了。
 */
function ResultText({ r, t }: { r: WalletComboRow; t: T }) {
  if (r.buy.fills === 0) return <span className="muted">{t("只卖过")}</span>;
  if (r.result == null) return <span className="muted">{t("说不准")}</span>;
  if (r.result === "won") return <span>✅ {t("押中了")}</span>;
  if (r.result === "lost") return <span>❌ {t("没押中")}</span>;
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
  const n = r.legsTotal ?? 0;
  const k = r.legsResolved ?? 0;
  return (
    <span className="muted" title={t("已结算 {k} 条腿，共 {n} 条", { k, n })}>
      {t("进行中 {k}/{n}", { k, n })}
    </span>
  );
}

export default function WalletCombosBlock({
  address,
  combos,
}: {
  address: string;
  combos: WalletCombos;
}) {
  const { t } = useLang();
  const { results, rules } = combos;
  const resultItems: { key: keyof typeof results; label: string }[] = [
    { key: "won", label: t("押中了") },
    { key: "lost", label: t("没押中") },
    { key: "partial", label: t("部分赔付") },
    { key: "open", label: t("进行中") },
    { key: "unknown", label: t("说不准") },
  ];
  const radarHref = `/combos?q=${encodeURIComponent(address)}`;

  return (
    <section id="wallet-combos" style={{ marginBottom: "var(--s-5)" }}>
      <div className="ds-card" style={{ overflow: "hidden" }}>
        <div className="card-bar">
          <span>
            {t("组合单 · 组合单雷达收录的 · 近 {d} 天", {
              d: rules.keepDays,
            })}
          </span>
        </div>
        <div
          className="scan-summary"
          style={{ padding: "var(--s-3) var(--s-4)" }}
        >
          <span className="scan-summary__item">
            <span className="scan-summary__k">{t("组合单")}</span>
            <span className="scan-summary__v">{combos.combos}</span>
          </span>
          <span className="scan-summary__item">
            <span className="scan-summary__k">{t("买入")}</span>
            <span className="scan-summary__v">{usd(combos.buyUsd)}</span>
          </span>
          {combos.sellUsd > 0 && (
            <span className="scan-summary__item">
              <span className="scan-summary__k">{t("卖出")}</span>
              <span className="scan-summary__v">{usd(combos.sellUsd)}</span>
            </span>
          )}
          {resultItems
            .filter((it) => results[it.key] > 0)
            .map((it) => (
              <span key={it.key} className="scan-summary__item">
                <span className="scan-summary__k">{it.label}</span>
                <span className="scan-summary__v">{results[it.key]}</span>
              </span>
            ))}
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
                <th>{t("押哪边")}</th>
                <th>{t("各条腿")}</th>
                <th className="is-right">{t("买入")}</th>
                <th className="is-right">{t("卖出")}</th>
                <th>{t("输赢")}</th>
                <th className="is-right">{t("最近一笔")}</th>
              </tr>
            </thead>
            <tbody>
              {combos.rows.map((r) => (
                <tr key={`${r.comboId}:${r.pick ?? "?"}`}>
                  {/* 不带 data-label:窄屏卡片模式下这一格当卡头。 */}
                  <td>
                    <PickTag pick={r.pick} t={t} />
                    <div className="ds-hint">
                      {r.legsTotal != null
                        ? t("共 {n} 条腿 · 已结算 {k}", {
                            n: r.legsTotal,
                            k: r.legsResolved ?? 0,
                          })
                        : t("腿还没查到")}
                    </div>
                  </td>
                  <td
                    className="cell-wrap"
                    style={{ minWidth: 220 }}
                    data-label={t("各条腿")}
                  >
                    {r.legs == null || r.legs.length === 0 ? (
                      <span className="faint">—</span>
                    ) : (
                      <div>
                        {r.legs.map((l, i) => (
                          <div key={i} style={{ fontSize: "var(--t-sm)" }}>
                            {l.eventSlug ? (
                              <a
                                href={marketUrl(l.eventSlug)}
                                target="_blank"
                                rel="noreferrer"
                              >
                                {l.question || "—"}
                              </a>
                            ) : (
                              <span>{l.question || "—"}</span>
                            )}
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
                  <td className="is-right num mono" data-label={t("买入")}>
                    {r.buy.fills === 0 ? (
                      <span className="faint">—</span>
                    ) : (
                      <div>
                        {usd(r.buy.usd)}
                        <div className="ds-hint">
                          {r.avgBuyPrice == null
                            ? t("{n} 笔", { n: r.buy.fills })
                            : r.sell.fills > 0
                              ? t("{n} 笔 · 均价 {p}", {
                                  n: r.buy.fills,
                                  p: cents(r.avgBuyPrice),
                                })
                              : t("{n} 笔 · 均价 {p} · 中了得 {pay}", {
                                  n: r.buy.fills,
                                  p: cents(r.avgBuyPrice),
                                  pay: usdShort(r.buy.size),
                                })}
                        </div>
                      </div>
                    )}
                  </td>
                  <td className="is-right num mono" data-label={t("卖出")}>
                    {r.sell.fills === 0 ? (
                      <span className="faint">—</span>
                    ) : (
                      <div>
                        {usd(r.sell.usd)}
                        <div className="ds-hint">
                          {r.sell.size > 0
                            ? t("{n} 笔 · 均价 {p}", {
                                n: r.sell.fills,
                                p: cents(r.sell.usd / r.sell.size),
                              })
                            : t("{n} 笔", { n: r.sell.fills })}
                        </div>
                      </div>
                    )}
                  </td>
                  <td data-label={t("输赢")}>
                    <ResultText r={r} t={t} />
                  </td>
                  <td
                    className="is-right mono muted"
                    data-label={t("最近一笔")}
                  >
                    {timeLabel(r.lastTs)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {combos.combos > combos.rows.length && (
          <div
            className="ds-hint"
            style={{
              padding: "var(--s-2) var(--s-4)",
              borderTop: "1px solid var(--ww-border)",
            }}
          >
            {t("只列最近有成交的 {n} 个，共 {total} 个", {
              n: combos.rows.length,
              total: combos.combos,
            })}
          </div>
        )}
        <div className="note-strip">
          <div>
            {t(
              "组合单雷达只收单笔 ≥ {min} 的组合单成交，留 {d} 天，所以这里是这个钱包被收录的那些，不是它的全部组合单。买全中 = 押各条腿都中；买反过来 = 押不全中；结果按它押的那边算。上面「当前持仓」的总资产里，组合单是官方按成本算的全部未结束组合单。只是展示，不进信号与战绩。",
              { min: usd(rules.collectMinUsd), d: rules.keepDays },
            )}
          </div>
          {combos.pendingLegs > 0 && (
            <div>
              {t("还有 {n} 笔收录的成交没查到腿，查到后这里会补上。", {
                n: combos.pendingLegs,
              })}
            </div>
          )}
          {combos.fillsCapped && (
            <div>{t("这个钱包收录的成交太多，只算了最新的那些。")}</div>
          )}
          <div style={{ marginTop: "var(--s-2)" }}>
            <Link href={radarHref}>
              {t("在组合单雷达里看这个钱包近 {d} 天的逐笔成交", {
                d: COMBO_VIEW_DAYS,
              })}
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}

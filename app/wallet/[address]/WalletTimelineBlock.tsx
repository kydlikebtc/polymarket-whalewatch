"use client";

// 钱包档案「持仓时间线」(第二轮 U8,2026-11-06)。池内钱包每小时一张持仓快照,和它
// 上一张比出的新开、加仓、减仓、清仓(lib/walletTimeline.ts,与 /holdings「变动」页
// 同一张表),按快照分组,新的在前。零上游,只展示。

import Link from "../../Link";
import { Fragment } from "react";
import { MOVE_KINDS, STALE_AFTER_HOURS } from "../../../lib/holdingsRules";
import type { WalletTimeline } from "../../../lib/walletTimeline";
import {
  ago,
  KindCell,
  kindName,
  MarketCell,
  PriceCell,
  shares,
  usd,
} from "../../holdings/moveCells";
import { useLang } from "../../i18n";

const fmtMoney = (n: number): string =>
  `$${Math.round(n).toLocaleString("en-US")}`;

export default function WalletTimelineBlock({
  address,
  timeline,
}: {
  address: string;
  timeline: WalletTimeline;
}) {
  const { t, lang } = useLang();
  const fmtTime = (sec: number, withDate: boolean) =>
    new Date(sec * 1000).toLocaleString(lang === "en" ? "en-US" : "zh-CN", {
      ...(withDate ? { month: "2-digit", day: "2-digit" } : {}),
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  const { moves, summary, rules, snapshotAt } = timeline;
  const stale =
    snapshotAt != null &&
    Date.now() / 1000 - snapshotAt > STALE_AFTER_HOURS * 3600;
  const anyNoPrice = moves.some(
    (m) =>
      m.price == null &&
      !((m.kind === "open" || m.kind === "add") && m.tradePrice != null),
  );
  const movesHref = `/holdings?view=moves&hours=720&q=${encodeURIComponent(address)}`;

  return (
    <section id="wallet-timeline" style={{ marginBottom: "var(--s-5)" }}>
      <div className="ds-card" style={{ overflow: "hidden" }}>
        <div className="card-bar">
          <span>
            {t("持仓时间线 · 近 {d} 天 · 池内钱包每小时一张快照", {
              d: rules.keepDays,
            })}
          </span>
        </div>
        {stale && snapshotAt != null ? (
          <div className="note-strip note-strip--warn">
            {t(
              "这个钱包最近一次快照在 {ago}，超过 {h} 小时没有新的：下面是那之前的变动。",
              { ago: ago(snapshotAt, t), h: STALE_AFTER_HOURS },
            )}
          </div>
        ) : null}
        <div
          className="scan-summary"
          style={{ padding: "var(--s-3) var(--s-4)" }}
        >
          {MOVE_KINDS.map((k) => (
            <span key={k} className="scan-summary__item">
              <span className="scan-summary__k">{kindName(k, t)}</span>
              <span className="scan-summary__v">
                {summary[k].moves > 0
                  ? t("{n} 笔 · {usd}", {
                      n: summary[k].moves,
                      usd: fmtMoney(summary[k].usd),
                    })
                  : "0"}
              </span>
            </span>
          ))}
        </div>
        {timeline.total === 0 ? (
          <div
            className="ds-empty"
            style={{
              border: 0,
              borderRadius: 0,
              borderTop: "1px solid var(--ww-border)",
            }}
          >
            {t("近 {d} 天没有单笔 ≥ {min} 的持仓变动", {
              d: rules.keepDays,
              min: fmtMoney(rules.floorUsd),
            })}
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
                  <th>{t("动作")}</th>
                  <th
                    className="is-right"
                    title={t("变动的股数；下一行是变动前 → 变动后。")}
                  >
                    {t("股数")}
                  </th>
                  <th
                    className="is-right"
                    title={t(
                      "变动的股数 × 现价，与成本的变化，取大的（成本不含手续费）。",
                    )}
                  >
                    {t("金额")}
                  </th>
                  <th
                    className="is-right"
                    title={t(
                      "新开、加仓：加进来那部分的均价（成本变化 ÷ 股数变化，不含手续费），下一行是快照时的现价。减仓、清仓只有现价，清仓用的是上一张快照里的。",
                    )}
                  >
                    {t("价格")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {moves.map((m, i) => {
                  const newGroup = i === 0 || moves[i - 1].ts !== m.ts;
                  const delta = m.sizeAfter - m.sizeBefore;
                  return (
                    <Fragment key={m.key}>
                      {newGroup && (
                        <tr>
                          <td
                            colSpan={5}
                            className="muted"
                            style={{
                              background: "var(--ww-surface)",
                              fontSize: "var(--t-sm)",
                            }}
                          >
                            {t("{time} 的快照（{ago}）", {
                              time: fmtTime(m.ts, true),
                              ago: ago(m.ts, t),
                            })}
                          </td>
                        </tr>
                      )}
                      <tr>
                        <MarketCell m={m} t={t} />
                        <td data-label={t("动作")}>
                          <KindCell m={m} t={t} />
                        </td>
                        <td className="is-right mono" data-label={t("股数")}>
                          <div>
                            <span
                              className={delta >= 0 ? "up" : "down"}
                              style={{ display: "block" }}
                            >
                              {delta >= 0 ? "+" : "−"}
                              {shares(delta)}
                            </span>
                            <span
                              className="muted"
                              style={{
                                display: "block",
                                fontSize: "var(--t-sm)",
                              }}
                            >
                              {shares(m.sizeBefore)} → {shares(m.sizeAfter)}
                            </span>
                          </div>
                        </td>
                        <td className="is-right mono" data-label={t("金额")}>
                          {usd(m.usd)}
                        </td>
                        <td className="is-right mono" data-label={t("价格")}>
                          <PriceCell m={m} t={t} />
                        </td>
                      </tr>
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {timeline.total > moves.length ? (
          <div
            className="ds-hint"
            style={{
              padding: "var(--s-2) var(--s-4)",
              borderTop: "1px solid var(--ww-border)",
            }}
          >
            {t("只列最新的 {n} 笔，共 {total} 笔", {
              n: moves.length,
              total: timeline.total,
            })}
          </div>
        ) : null}
        <div className="note-strip">
          <div>
            {snapshotAt != null
              ? timeline.complete
                ? t("这个钱包最近一次快照在 {time}（{ago}）。", {
                    time: fmtTime(snapshotAt, true),
                    ago: ago(snapshotAt, t),
                  })
                : t(
                    "这个钱包最近一次快照在 {time}（{ago}），那次只取到市值最大的一部分仓。",
                    {
                      time: fmtTime(snapshotAt, true),
                      ago: ago(snapshotAt, t),
                    },
                  )
              : t(
                  "这个钱包已经不在持仓快照名单里（离开了聪明钱池），下面是它还在池里时的变动。",
                )}
          </div>
          <div>
            {t(
              "每小时拿池内钱包的持仓和它上一张快照比，单笔 ≥ {min} 才记，留 {d} 天{since}。清仓在这个钱包下一次比过之前可能撤回。只是展示，不进信号与战绩。",
              {
                min: fmtMoney(rules.floorUsd),
                d: rules.keepDays,
                since:
                  timeline.firstTs != null
                    ? t("（记录从 {time} 起）", {
                        time: fmtTime(timeline.firstTs, true),
                      })
                    : "",
              },
            )}
          </div>
          {anyNoPrice ? (
            <div>{t("价格一栏的 — 表示上游这次没给现价。")}</div>
          ) : null}
          <div style={{ marginTop: "var(--s-2)" }}>
            <Link href={movesHref}>
              {t("在持仓页「变动」里看这个钱包近 {d} 天的全部变动", {
                d: rules.keepDays,
              })}
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}

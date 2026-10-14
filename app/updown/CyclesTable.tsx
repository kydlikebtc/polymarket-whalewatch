"use client";

import type { CSSProperties } from "react";
import type { CycleView } from "../../lib/updown/read";
import type { Scenario } from "../../lib/updown/types";
import { useLang } from "../i18n";
import { Tag } from "../ui";
import {
  fmtPrice,
  fmtSignedUsd,
  fmtUsd,
  fmtWindow,
  polymarketHref,
  toneOf,
} from "./format";

export function CyclesTable({
  rows,
  total,
  page,
  pageSize,
  onPage,
  onOpen,
  scenarioLabel,
  flush,
  hideMarket = false,
}: {
  rows: CycleView[];
  total: number;
  page: number;
  pageSize: number;
  onPage: (page: number) => void;
  onOpen: (id: number) => void;
  scenarioLabel: (s: Scenario | null) => string;
  /**
   * 纯呈现开关(不改列、不改内容):外层已有一张卡时(详情弹窗「轮明细」的区块卡)
   * 把表自己的卡壳归零,避免卡中卡的双描边 + 双阴影(同策略中心 SettledTable)。
   */
  flush?: boolean;
  /**
   * 详情弹窗(单一币种 × 周期)模式,默认 false,别处照旧:隐去逐行同值的「市场」列,
   * 逐轮的 Polymarket 链接挪到窗口时间上(信息不丢);「回放」列吸附在表格右缘 ——
   * 去掉市场列后表仍比弹窗内容区宽(1280 宽实测 1189px 对 1111px),横向滚动时它始终可见。
   */
  hideMarket?: boolean;
}) {
  const { t } = useLang();
  // 白底盖住滚到下面的内容;窄屏表格折成卡片、不横向滚动,吸附不生效。
  const actionCell: CSSProperties | undefined = hideMarket
    ? { position: "sticky", right: 0, background: "var(--ww-surface)" }
    : undefined;
  const flagLabel = (f: string) =>
    f === "early_trigger"
      ? t("开盘 15 秒内触发")
      : f === "partial"
        ? t("部分成交")
        : f === "unfilled"
          ? t("触发未成交")
          : f;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const pager = (
    <div className="filter-row" style={{ marginTop: "var(--s-3)" }}>
      <button
        type="button"
        className="ds-btn ds-btn--sm"
        disabled={page <= 1}
        // 越界页(陈旧的 ?page=N)先夹回最后一个有数据的页;一轮都没有时即第 1 页。
        onClick={() => onPage(Math.min(page - 1, pages))}
      >
        {t("上一页")}
      </button>
      <span className="ds-hint">
        {t("第 {page} 页 · 共 {total} 轮", { page, total })}
      </span>
      <button
        type="button"
        className="ds-btn ds-btn--sm"
        disabled={page >= pages}
        onClick={() => onPage(page + 1)}
      >
        {t("下一页")}
      </button>
    </div>
  );
  if (rows.length === 0)
    return (
      <div style={flush ? { padding: "var(--s-4)" } : undefined}>
        <div className="ds-empty">{t("暂无轮次")}</div>
        {/* 本页为空但不是第 1 页 = 页码越界:仍给分页条,否则这条链接回不去。 */}
        {page > 1 && pager}
      </div>
    );
  return (
    <div
      className="ds-table-wrap"
      style={
        flush
          ? {
              border: 0,
              borderRadius: 0,
              boxShadow: "none",
              background: "transparent",
            }
          : undefined
      }
    >
      <table className="ds-table">
        <thead>
          <tr>
            <th>{t("窗口")}</th>
            {hideMarket ? null : <th>{t("市场")}</th>}
            <th>{t("触发")}</th>
            <th className="is-right">{t("触发买一")}</th>
            <th className="is-right">{t("执行买一")}</th>
            <th className="is-right">{t("成交均价")}</th>
            <th className="is-right">{t("滑点")}</th>
            <th className="is-right">{t("费")}</th>
            <th className="is-right">{t("赎回")}</th>
            <th className="is-right">{t("净盈亏")}</th>
            <th>{t("结局")}</th>
            <th>{t("标记")}</th>
            <th style={actionCell} />
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const first = r.fills[0];
            const trig = r.triggers[0];
            const outcome =
              r.status === "void" ? (
                <Tag variant="warn">
                  {t("剔除：{reason}", { reason: r.voidReason ?? "" })}
                </Tag>
              ) : r.scenario === "loser_stopped" ? (
                <Tag variant="up">{scenarioLabel(r.scenario)}</Tag>
              ) : r.scenario === "winner_stopped" ||
                r.scenario === "both_stopped" ? (
                <Tag variant="down">{scenarioLabel(r.scenario)}</Tag>
              ) : (
                <Tag>{scenarioLabel(r.scenario)}</Tag>
              );
            return (
              <tr key={r.id}>
                <td data-label={t("窗口")} style={{ whiteSpace: "nowrap" }}>
                  {hideMarket ? (
                    <a
                      href={polymarketHref(r.slug)}
                      target="_blank"
                      rel="noopener"
                    >
                      {fmtWindow(r.windowStart)}
                    </a>
                  ) : (
                    fmtWindow(r.windowStart)
                  )}
                </td>
                {hideMarket ? null : (
                  <td data-label={t("市场")}>
                    <a
                      href={polymarketHref(r.slug)}
                      target="_blank"
                      rel="noopener"
                    >
                      {r.coin.toUpperCase()} {r.duration}
                    </a>
                  </td>
                )}
                <td data-label={t("触发")}>
                  {trig
                    ? `${trig.side} +${Math.round((trig.tsMs - r.windowStart * 1000) / 1000)}s`
                    : "—"}
                </td>
                <td className="is-right" data-label={t("触发买一")}>
                  {fmtPrice(first?.trigger_bid)}
                </td>
                <td className="is-right" data-label={t("执行买一")}>
                  {fmtPrice(first?.exec_bid)}
                </td>
                <td className="is-right" data-label={t("成交均价")}>
                  {fmtPrice(first?.avg_price)}
                </td>
                <td className="is-right" data-label={t("滑点")}>
                  {r.fills.length ? fmtUsd(r.slippageUsd, 3) : "—"}
                </td>
                <td className="is-right" data-label={t("费")}>
                  {r.feeUsd == null ? "—" : fmtUsd(r.feeUsd, 3)}
                </td>
                <td className="is-right" data-label={t("赎回")}>
                  {r.redeemUsd == null ? "—" : fmtUsd(r.redeemUsd)}
                </td>
                <td className="is-right" data-label={t("净盈亏")}>
                  {r.pnlNet == null ? (
                    <span className="faint">—</span>
                  ) : (
                    <span className={toneOf(r.pnlNet)}>
                      {fmtSignedUsd(r.pnlNet)}
                    </span>
                  )}
                </td>
                <td data-label={t("结局")}>{outcome}</td>
                <td data-label={t("标记")}>
                  {r.flags.map((f) => (
                    <Tag key={f}>{flagLabel(f)}</Tag>
                  ))}
                </td>
                <td style={actionCell}>
                  <button
                    type="button"
                    className="ds-btn ds-btn--sm"
                    onClick={() => onOpen(r.id)}
                  >
                    {t("回放")}
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="note-strip">
        {t(
          "触发列：边 + 窗口内秒偏移；成交均价是逐档加权；滑点 = (止损价 − 成交均价) × 股数。",
        )}
      </div>
      {pager}
    </div>
  );
}

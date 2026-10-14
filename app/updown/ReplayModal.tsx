"use client";

import { useEffect, useState } from "react";
import type { CycleDetail } from "../../lib/updown/read";
import { variantByCode } from "../../lib/updown/variants";
import { useLang } from "../i18n";
import { Modal } from "../ui";
import { fmtOffset, fmtPrice, fmtSignedUsd, fmtUsd } from "./format";

/** 单轮回放:买一路径(Up 实线 / Down 虚线)+ 止损线 + 成交点 + 成交明细。 */
export function ReplayModal({
  id,
  preview,
  onClose,
}: {
  id: number | null;
  preview: boolean;
  onClose: () => void;
}) {
  const { t } = useLang();
  const [detail, setDetail] = useState<CycleDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (id == null) return;
    setDetail(null);
    setError(null);
    const headers: Record<string, string> = {};
    if (preview) {
      const tok = window.localStorage.getItem("adminToken") ?? "";
      if (tok) headers["x-admin-token"] = tok;
    }
    let cancelled = false;
    fetch(`/api/updown/cycle/${id}`, { cache: "no-store", headers })
      .then(async (r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const json = (await r.json()) as CycleDetail;
        if (cancelled) return;
        setDetail(json);
      })
      .catch((e) => {
        if (cancelled) return;
        setError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      cancelled = true;
    };
  }, [id, preview]);

  const W = 720;
  const H = 240;
  const padL = 36;
  const padR = 12;
  const padT = 10;
  const padB = 24;

  const body = () => {
    if (error)
      return (
        <div className="ds-callout ds-callout--error">
          {t("读取失败：{msg}", { msg: error })}
        </div>
      );
    if (!detail) return <div className="ds-empty">{t("读取中…")}</div>;
    const { cycle, market, path } = detail;
    const n = market.windowEnd - market.windowStart;
    const sx = (sec: number) => padL + (sec / n) * (W - padL - padR);
    const sy = (mills: number) =>
      padT + ((1000 - mills) / 1000) * (H - padT - padB);
    const line = (arr: (number | null)[]) => {
      let d = "";
      arr.forEach((v, i) => {
        if (v == null) return;
        d += `${d ? " L" : "M"} ${sx(i).toFixed(1)} ${sy(v).toFixed(1)}`;
      });
      return d;
    };
    // 止损价取变体注册表;认不出的码就不画止损线(不切字符串,也不静默回落 0.10)。
    const stopPrice = variantByCode(cycle.variant)?.stopPrice;
    const stopMills = stopPrice == null ? null : Math.round(stopPrice * 1000);
    return (
      <>
        <p className="ds-hint">
          {market.winner
            ? t("结算：{winner} 胜 · 断线 {downtime}s · {msgs} 条消息", {
                winner: market.winner === "up" ? "Up" : "Down",
                downtime: market.downtimeSec.toFixed(1),
                msgs: market.msgCount,
              })
            : t("未结算")}
        </p>
        {path ? (
          <svg
            viewBox={`0 0 ${W} ${H}`}
            width="100%"
            role="img"
            aria-label={t("回放 · {slug}", { slug: market.slug })}
            style={{ display: "block" }}
          >
            {[0, 250, 500, 750, 1000].map((m) => (
              <g key={m}>
                <line
                  x1={padL}
                  x2={W - padR}
                  y1={sy(m)}
                  y2={sy(m)}
                  stroke="var(--ww-gridline, #e5e7eb)"
                />
                <text
                  x={padL - 4}
                  y={sy(m) + 4}
                  textAnchor="end"
                  fontSize={11}
                  fill="currentColor"
                  className="muted"
                >
                  {(m / 1000).toFixed(2)}
                </text>
              </g>
            ))}
            {stopMills != null && (
              <line
                x1={padL}
                x2={W - padR}
                y1={sy(stopMills)}
                y2={sy(stopMills)}
                stroke="var(--ww-warn, #d97706)"
                strokeDasharray="2 3"
              />
            )}
            <path
              d={line(path.up.bb)}
              fill="none"
              stroke="var(--ww-up, #16a34a)"
              strokeWidth={1.5}
            />
            <path
              d={line(path.down.bb)}
              fill="none"
              stroke="var(--ww-down, #dc2626)"
              strokeWidth={1.5}
              strokeDasharray="5 3"
            />
            {cycle.fills.map((f) => (
              <circle
                key={`${f.side}-${f.exec_ts_ms}`}
                cx={sx((f.exec_ts_ms - market.windowStart * 1000) / 1000)}
                cy={sy(Math.round(f.avg_price * 1000))}
                r={4}
                fill={
                  f.side === "up"
                    ? "var(--ww-up, #16a34a)"
                    : "var(--ww-down, #dc2626)"
                }
              />
            ))}
          </svg>
        ) : (
          <div className="ds-callout ds-callout--warn">
            {t("路径已按保留期清理，只剩成交记录。")}
          </div>
        )}
        <p className="ds-hint">
          {t("买一价格路径：Up 实线、Down 虚线；横线为止损价；圆点为成交。")}
        </p>
        <div className="ds-table-wrap">
          <table className="ds-table">
            <thead>
              <tr>
                <th>{t("触发")}</th>
                <th className="is-right">{t("触发买一")}</th>
                <th className="is-right">{t("执行买一")}</th>
                <th className="is-right">{t("成交均价")}</th>
                <th className="is-right">{t("滑点")}</th>
                <th className="is-right">{t("费")}</th>
              </tr>
            </thead>
            <tbody>
              {cycle.fills.map((f) => (
                <tr key={`${f.side}-${f.exec_ts_ms}`}>
                  <td style={{ whiteSpace: "nowrap" }}>
                    {f.side}{" "}
                    {fmtOffset(
                      (f.trigger_ts_ms - market.windowStart * 1000) / 1000,
                    )}
                  </td>
                  <td className="is-right">{fmtPrice(f.trigger_bid)}</td>
                  <td className="is-right">{fmtPrice(f.exec_bid)}</td>
                  <td className="is-right">
                    {fmtPrice(f.avg_price)} ×{f.shares_sold}
                  </td>
                  <td className="is-right">{fmtUsd(f.slippage_usd, 3)}</td>
                  <td className="is-right">
                    {f.fee == null ? "—" : fmtUsd(f.fee, 3)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {cycle.pnlNet != null && (
          <p className="ds-hint">
            {t("净盈亏")}:{" "}
            <b className={cycle.pnlNet >= 0 ? "up" : "down"}>
              {fmtSignedUsd(cycle.pnlNet)}
            </b>
          </p>
        )}
      </>
    );
  };

  return (
    <Modal
      open={id != null}
      onClose={onClose}
      title={
        detail ? t("回放 · {slug}", { slug: detail.market.slug }) : t("回放")
      }
      width="min(900px, 94vw)"
    >
      {body()}
    </Modal>
  );
}

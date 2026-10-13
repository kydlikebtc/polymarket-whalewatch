"use client";

import type { CellStats } from "../../lib/updown/stats";
import type { Duration } from "../../lib/updown/types";
import { useLang } from "../i18n";
import { fmtPct, fmtSignedUsd, fmtUsd, toneOf } from "./format";

export type Metric = "pnl" | "reversal" | "trigger" | "avg" | "slippage";

const DURS: Duration[] = ["5m", "15m"];

/** 16 格总览:行 = 币,列 = 周期;点格子即筛选。第二阶段把行换成「变体 × 市场类型」矩阵。 */
export function GridTable({
  cells,
  coins,
  metric,
  selected,
  onSelect,
}: {
  cells: CellStats[];
  coins: string[];
  metric: Metric;
  selected: { coin: string | null; duration: Duration | null };
  onSelect: (coin: string, duration: Duration) => void;
}) {
  const { t } = useLang();
  const byKey = new Map(cells.map((c) => [`${c.coin}_${c.duration}`, c]));
  const render = (c: CellStats | undefined) => {
    if (!c || c.n === 0) return <span className="faint">—</span>;
    switch (metric) {
      case "pnl":
        return (
          <span className={toneOf(c.pnlNet)}>{fmtSignedUsd(c.pnlNet)}</span>
        );
      case "reversal":
        return c.reversalRate == null ? (
          <span className="faint">—</span>
        ) : (
          <span>
            {fmtPct(c.reversalRate)}
            <span className="muted">
              {" "}
              ({fmtPct(c.reversalLo, 0)}–{fmtPct(c.reversalHi, 0)})
            </span>
          </span>
        );
      case "trigger":
        return <span>{fmtPct(c.triggerRate)}</span>;
      case "avg":
        return c.avgPnl == null ? (
          <span className="faint">—</span>
        ) : (
          <span className={toneOf(c.avgPnl)}>{fmtSignedUsd(c.avgPnl)}</span>
        );
      case "slippage":
        return (
          <span>{c.avgSlippage == null ? "—" : fmtUsd(c.avgSlippage, 3)}</span>
        );
    }
  };
  return (
    <div className="ds-table-wrap">
      <table className="ds-table">
        <thead>
          <tr>
            <th>{t("币种 \\ 周期")}</th>
            {DURS.map((d) => (
              <th key={d} className="is-right">
                {d}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {coins.map((coin) => (
            <tr key={coin}>
              <td>{coin.toUpperCase()}</td>
              {DURS.map((d) => {
                const c = byKey.get(`${coin}_${d}`);
                const active =
                  selected.coin === coin && selected.duration === d;
                return (
                  <td key={d} className="is-right" data-label={d}>
                    <button
                      type="button"
                      className={
                        active
                          ? "ds-btn ds-btn--sm ds-btn--active"
                          : "ds-btn ds-btn--sm"
                      }
                      aria-pressed={active}
                      onClick={() => onSelect(coin, d)}
                      title={
                        c
                          ? t("{n} 轮 · 剔除 {v}", { n: c.n, v: c.nVoid })
                          : undefined
                      }
                    >
                      {render(c)}
                      {c && c.n > 0 && <span className="muted"> · {c.n}</span>}
                    </button>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="note-strip">
        {t(
          "格内数字后的「· n」是已结算轮数；反转率括号内是 Wilson 95% 区间。点格子即筛选下方曲线与轮明细。",
        )}
      </div>
    </div>
  );
}

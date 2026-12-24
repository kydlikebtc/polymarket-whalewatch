"use client";

// 策略卡上的三段战绩：近 30 天、近 90 天、全部，一段一行。每一格写什么在 ./recordWindowsView.ts。
// 不用 .ds-table：那一套在手机上会把每行拆成一张卡，这里三行四列放得下，留成表才能上下对着看。

import type { RecordWindow, RecordWindowKey } from "../../lib/recordFeed";
import { MIN_RATE_SAMPLE } from "../../lib/signalRecord";
import { useLang } from "../i18n";
import { recordWindowCells } from "./recordWindowsView";

const LABEL: Record<RecordWindowKey, string> = {
  "30d": "近 30 天",
  "90d": "近 90 天",
  all: "全部",
};

export function RecordWindowsTable({
  windows,
  money,
}: {
  windows: readonly RecordWindow[];
  money: (n: number) => string;
}) {
  const { t } = useLang();
  return (
    <table className="rec-win">
      <thead>
        <tr>
          <th title={t("按信号发出的时刻框")}>{t("时间")}</th>
          <th
            title={t(
              "已结算 = 有胜负判定的已发布信号,盈亏 $0 的平局不进分母;已发布 = 经信号通道公开发出的条数,含尚未结算的",
            )}
          >
            {t("已结算 / 已发布")}
          </th>
          <th
            title={t(
              "入场价本身就是市场给的概率,跑赢它才是本事 —— 所以命中数旁必印市场同价位预期;基准% = 市场预期命中数 ÷ 已结算数",
            )}
          >
            {t("命中率 · 基准")}
          </th>
          <th
            title={t(
              "已结算信号的模拟跟单盈亏合计,不含真实执行成本;任一行缺结算回填盈亏则整格不给数",
            )}
          >
            {t("纸面盈亏")}
          </th>
        </tr>
      </thead>
      <tbody>
        {windows.map((w) => {
          const c = recordWindowCells(w);
          return (
            <tr key={w.key}>
              <th scope="row">{t(LABEL[w.key])}</th>
              <td>
                {c.settled} <span className="muted">/ {c.pushed}</span>
              </td>
              <td>
                {c.hits == null ? (
                  <span className="faint">—</span>
                ) : (
                  <span className="rec-win__rate">
                    {c.rate != null ? (
                      <span>
                        <b>{c.rate}</b>{" "}
                        <span className="muted rec-win__base">
                          {t("基准 {pct}", { pct: c.baseline ?? "—" })}
                        </span>
                      </span>
                    ) : (
                      <span
                        title={t("不到 {n} 条,只写几中几,不给百分数", {
                          n: MIN_RATE_SAMPLE,
                        })}
                      >
                        {t("{hits} 中", { hits: c.hits })}{" "}
                        <span className="muted rec-win__base">
                          {t("样本少")}
                        </span>
                      </span>
                    )}
                    {c.excess != null ? (
                      <span className="rec-win__sub">
                        {t("超额 {x}", { x: c.excess })}
                        {c.sigma != null ? (
                          <span className="rec-win__sigma"> · {c.sigma}</span>
                        ) : null}
                      </span>
                    ) : null}
                  </span>
                )}
              </td>
              <td>
                {c.pnl == null ? (
                  <span className="faint">—</span>
                ) : (
                  <span
                    className={
                      c.pnl > 0 ? "up" : c.pnl < 0 ? "down" : undefined
                    }
                  >
                    {money(c.pnl)}
                  </span>
                )}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

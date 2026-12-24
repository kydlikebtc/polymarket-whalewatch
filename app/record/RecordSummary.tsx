"use client";

// 战绩页最上面的一张总表（下一轮优化 R13）：每一档一行，近 30 天和全部各给命中率和市场同价位预期，
// 再给全部的纸面盈亏。原来要把十几张卡一张张划完才能比出高低。每一格和下面卡里的是同一个算法
// （./recordWindowsView.ts），点名字跳到那一档。

import type { RecordFeedStrategy } from "../../lib/recordFeed";
import { strategyEn } from "../../lib/xComposer";
import { useLang } from "../i18n";
import { Tag } from "../ui";
import { PnlCell, RateCell } from "./RecordWindowsTable";
import { recordWindowCells } from "./recordWindowsView";

/** 那一档的卡在页面里的锚点。 */
export const tierAnchor = (id: number): string => `tier-${id}`;

export function RecordSummary({
  strategies,
  money,
}: {
  strategies: readonly RecordFeedStrategy[];
  money: (n: number) => string;
}) {
  const { t, lang } = useLang();
  // 手机上每一档默认收着；从这里点过去的那一档顺手打开。
  const open = (id: number): void => {
    const el = document.getElementById(tierAnchor(id));
    if (el instanceof HTMLDetailsElement) el.open = true;
  };
  return (
    <section className="ds-card rec-win-card rec-sum">
      <table className="rec-win">
        <thead>
          <tr>
            <th>{t("策略")}</th>
            <th title={t("命中率 · 基准")}>{t("近 30 天")}</th>
            <th title={t("命中率 · 基准")}>{t("全部")}</th>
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
          {strategies.map((s) => {
            const win = (key: "30d" | "all") => {
              const w = s.windows.find((x) => x.key === key);
              return w ? recordWindowCells(w) : null;
            };
            const recent = win("30d");
            const all = win("all");
            return (
              <tr key={s.id}>
                <th scope="row">
                  <a href={`#${tierAnchor(s.id)}`} onClick={() => open(s.id)}>
                    {lang === "en" ? strategyEn(s.name) : s.name}
                  </a>
                  {s.status === "leading" ? (
                    <>
                      {" "}
                      <Tag variant="up">{t("目前领先")}</Tag>
                    </>
                  ) : s.status === "retired" ? (
                    <>
                      {" "}
                      <Tag>{t("已退役")}</Tag>
                    </>
                  ) : s.status === "paused" ? (
                    <>
                      {" "}
                      <Tag>{t("已停推")}</Tag>
                    </>
                  ) : null}
                </th>
                <td>{recent ? <RateCell c={recent} brief /> : "—"}</td>
                <td>{all ? <RateCell c={all} brief /> : "—"}</td>
                <td>
                  <PnlCell pnl={all?.pnl ?? null} money={money} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="note-strip">
        {t(
          "「基准」是市场同价位预期的命中率，高过它才算跑赢；纸面盈亏是全部时间的。点名字看那一档的明细。",
        )}
      </div>
    </section>
  );
}

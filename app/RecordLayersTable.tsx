"use client";

// 三层战绩表（拆单聚合 S23，P21）：逐笔、合单、市场三行，列是口径、样本、命中、市场同价位预期、
// 超额和判词。钱包页「本工具历史命中」顶上和 /record 的「大额提醒战绩 · 三层并排」面板共用。每一格
// 写什么在 ./recordLayersView.ts。
//
// 列宽按比例写在表头上：/record 上下两张表（大额、聪明钱）的同一列才对得齐。不用 <colgroup>：窄屏下
// 行变成块，colgroup 会把整张卡挤进第一列（app/holdings/page.tsx 踩过）。第一格不带 data-label，窄屏
// 下铺满整行做卡头。

import type { LayerSet } from "../lib/orders/recordLayers";
import { Dash, type TFn } from "./markets/marketColumns";
import { LAYER_KEYS, layerCells, layerLabel } from "./recordLayersView";
import { Tag } from "./ui";

export function RecordLayersTable({
  set,
  t,
  main = "fill",
}: {
  set: LayerSet;
  t: TFn;
  /** 主口径（lib/orders/mainBasis.ts）。切到合单时合单那一行名字旁边多一个「主口径」标签。 */
  main?: "fill" | "order";
}) {
  return (
    <table className="ds-table ds-table--compact">
      <thead>
        <tr>
          <th style={{ width: "36%" }}>{t("样本单位")}</th>
          <th className="is-right" style={{ width: "9%" }}>
            {t("样本")}
          </th>
          <th className="is-right" style={{ width: "9%" }}>
            {t("命中")}
          </th>
          <th className="is-right" style={{ width: "16%" }}>
            {t("市场同价位预期")}
          </th>
          <th className="is-right" style={{ width: "10%" }}>
            {t("超额")}
          </th>
          <th style={{ width: "20%" }}>{t("判词")}</th>
        </tr>
      </thead>
      <tbody>
        {LAYER_KEYS.map((k) => {
          const l = layerLabel(k, t, main);
          const c = layerCells(set[k], t);
          return (
            <tr key={k}>
              <td>
                <span className="cell-stack cell-stack--start">
                  {main === "order" && k === "order" ? (
                    <span>
                      <b>{l.name}</b> <Tag>{t("主口径")}</Tag>
                    </span>
                  ) : (
                    <b>{l.name}</b>
                  )}
                  <span className="ds-hint">{l.hint}</span>
                </span>
              </td>
              <td className="is-right" data-label={t("样本")}>
                {c.samples}
              </td>
              <td className="is-right" data-label={t("命中")}>
                {c.wins}
              </td>
              <td className="is-right" data-label={t("市场同价位预期")}>
                {c.implied ?? <Dash />}
              </td>
              <td className="is-right" data-label={t("超额")}>
                {c.excess ?? <Dash />}
              </td>
              <td data-label={t("判词")}>
                {c.tone === "warn" ? (
                  <Tag variant="warn">{c.verdict}</Tag>
                ) : c.tone === "strong" ? (
                  <b>{c.verdict}</b>
                ) : c.tone === "muted" ? (
                  // 是一句话，不是占位符：用次要文字的灰（最淡那档当字读不清，Z12）。
                  <span className="muted">{c.verdict}</span>
                ) : (
                  c.verdict
                )}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

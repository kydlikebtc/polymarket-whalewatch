// 三层战绩表（拆单聚合 S23，P21）每一格写什么：钱包页「本工具历史命中」顶上的小表和 /record 的
// 「大额提醒战绩 · 三层并排」面板共用。纯函数，有测试。读数在 lib/orders/recordLayers.ts。
//
// 判词只认 lib/signalRecord.ts 的 formatRecordLine：推送里的战绩行怎么写，这里就怎么判（样本不到
// 5 个是「样本不足」，超额超过 2 倍运气尺度是「已超运气范围」，否则「仍在运气范围内」）。样本不足
// 时和推送一样只给计数，不给市场预期和超额。

import type { TFn } from "./markets/marketColumns";
import type { LayerSet } from "../lib/orders/recordLayers";
import { formatRecordLine, type SignalRecord } from "../lib/signalRecord";

export type LayerKey = keyof LayerSet;

/** 表里三行的顺序：逐笔、合单、市场。 */
export const LAYER_KEYS: readonly LayerKey[] = ["fill", "order", "market"];

export type LayerVerdict = "none" | "small" | "within" | "beyond";

/** 判词，和推送里的战绩行同一个实现。 */
export function layerVerdict(r: SignalRecord): LayerVerdict {
  const line = formatRecordLine("", r);
  if (line == null) return "none";
  if (line.includes("样本不足")) return "small";
  return line.includes("已超运气范围") ? "beyond" : "within";
}

/**
 * 一行的口径名和一句说明。main 是主口径（lib/orders/mainBasis.ts）：默认逐笔，说明和原来一字不差；
 * 切到合单时「推送里用的就是这个数」挪到合单那一行。
 */
export function layerLabel(
  key: LayerKey,
  t: TFn,
  main: "fill" | "order" = "fill",
): { name: string; hint: string } {
  switch (key) {
    case "fill":
      return {
        name: t("逐笔"),
        hint:
          main === "fill"
            ? t("一笔提醒一个样本；推送里用的就是这个数")
            : t("一笔提醒一个样本"),
      };
    case "order":
      return {
        name: t("合单"),
        hint:
          main === "order"
            ? t("一张合单一个样本，按合单的均价判；推送里用的就是这个数")
            : t("一张合单一个样本，按合单的均价判"),
      };
    case "market":
      return {
        name: t("市场"),
        hint: t("一个钱包在一个市场上一个样本，取最早那张合单"),
      };
  }
}

export interface LayerCells {
  samples: string;
  wins: string;
  /** 市场同价位预期；没有样本或样本不足时是 null（写「—」）。 */
  implied: string | null;
  /** 超额（带正负号）；同上。 */
  excess: string | null;
  verdict: string;
  /** 判词的样式：超出运气范围的用强调色，样本不足的用提示色。 */
  tone: "muted" | "warn" | "plain" | "strong";
}

const signed1 = (n: number): string =>
  `${n >= 0 ? "+" : "−"}${Math.abs(n).toFixed(1)}`;

/** 一行的几格。 */
export function layerCells(r: SignalRecord, t: TFn): LayerCells {
  const v = layerVerdict(r);
  const graded = v === "within" || v === "beyond";
  return {
    samples: r.settled.toLocaleString("en-US"),
    wins: r.wins.toLocaleString("en-US"),
    implied: graded ? r.implied.toFixed(1) : null,
    excess: graded ? signed1(r.excess) : null,
    verdict:
      v === "none"
        ? t("还没有结算的样本")
        : v === "small"
          ? t("样本不足")
          : v === "beyond"
            ? t("已超运气范围")
            : t("仍在运气范围内"),
    tone:
      v === "none"
        ? "muted"
        : v === "small"
          ? "warn"
          : v === "beyond"
            ? "strong"
            : "plain",
  };
}

/** 三层都没有样本。 */
export function isEmptyLayers(set: LayerSet): boolean {
  return LAYER_KEYS.every((k) => set[k].settled === 0);
}

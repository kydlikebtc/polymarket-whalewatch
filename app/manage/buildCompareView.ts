import type { BuildCompareReport } from "../../lib/orders/builds";
import { count } from "./orderCalibrationView";

// 「合单校准」分区「建仓层和拆单累计」卡片的纯展示逻辑（拆单聚合 S27，P25；和渲染分开，才测得动）。

export type BuildCompareView = BuildCompareReport & {
  /** 拆单累计评估卡片的结论，原样引用。 */
  accumConclusion: string;
};

const usdK = (n: number): string => `$${count(Math.round(n / 1000))}k`;

/** 一条拆单累计提醒都没有、也没有过第一档的建仓：卡片只写这句话。 */
export const isEmptyBuildCompare = (r: BuildCompareReport): boolean =>
  r.accumAlerts === 0 && r.builds === 0;

export function buildCompareEmptyText(r: BuildCompareReport): string {
  return `近 ${r.rules.days} 天没有拆单累计的提醒，也没有累计过 ${usdK(r.rules.compareTierUsd)} 的建仓。`;
}

/** 表头上的口径一行。 */
export function buildCompareLedger(r: BuildCompareReport): string {
  const day = new Date(r.since * 1000).toISOString().slice(0, 10);
  return `近 ${r.rules.days} 天（${day} 起）· 拆单累计 ${count(r.accumAlerts)} 条 · 过 ${usdK(r.rules.compareTierUsd)} 的建仓 ${count(r.builds)} 次`;
}

/** 三类计数和多看到的建仓，一行一个。 */
export function buildCompareRows(
  r: BuildCompareReport,
): { key: string; label: string; value: string; hint: string }[] {
  const share = (n: number): string =>
    r.accumAlerts > 0 ? `${Math.round((n / r.accumAlerts) * 100)}%` : "—";
  const hours = Math.round(r.rules.gapSec / 3600);
  return [
    {
      key: "mixed",
      label: "落在大小混合的建仓里",
      value: `${count(r.mixed)} 条 · ${share(r.mixed)}`,
      hint: `建仓里有单笔不小于 ${usdK(r.rules.bigFillUsd)} 的合单`,
    },
    {
      key: "small",
      label: "落在全是小单的建仓里",
      value: `${count(r.smallOnly)} 条 · ${share(r.smallOnly)}`,
      hint: `建仓里每一笔都不到 ${usdK(r.rules.bigFillUsd)}`,
    },
    {
      key: "unmatched",
      label: "找不到对应的建仓",
      value: `${count(r.unmatched)} 条 · ${share(r.unmatched)}`,
      hint: `合单引擎和大额提醒都没记到这个钱包在这个结果上的买入，或者离得超过 ${hours} 小时`,
    },
    {
      key: "buildOnly",
      label: "建仓层多看到的",
      value: `${count(r.buildOnly)} 次 / ${count(r.builds)} 次`,
      hint: `累计过 ${usdK(r.rules.compareTierUsd)}、拆单累计没提醒的建仓`,
    },
  ];
}

/** 卡片底部的口径说明。 */
export function buildCompareNote(r: BuildCompareReport): string {
  const hours = Math.round(r.rules.gapSec / 3600);
  const days = Math.round(r.rules.maxSpanSec / 86_400);
  return (
    `建仓：同一钱包、同一结果代币的买入合单，相邻两张间隔不超过 ${hours} 小时、从首笔起不超过 ${days} 天串成一次，` +
    `中间卖出到买入份额的 ${r.rules.exitPct}% 以上就断开。合单来自合单引擎（影子和正式都算）和大额提醒现切的段。` +
    `一条拆单累计提醒对上同一钱包、同一结果上时间窗相距不超过 ${hours} 小时的那次建仓。只是对照：拆单累计的规则、推送和评估卡片都不按这里改。`
  );
}

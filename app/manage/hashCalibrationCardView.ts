import type {
  CalibrationRun,
  HashCalibrationCard,
} from "../../lib/orders/hashCalibration";
import { count, pct } from "./orderCalibrationView";

// 「合单校准」分区「链上订单哈希校准」卡片的纯展示逻辑（拆单聚合 S35，P33；和渲染分开，才测得动）。

const utc = (sec: number): string =>
  new Date(sec * 1000).toISOString().slice(5, 16).replace("T", " ");

/** 「12（6.0%）」：认得出的合单里占多少。分母是 0 只写数。 */
const withShare = (n: number, of: number): string => {
  const p = of > 0 ? pct(n / of) : null;
  return p ? `${count(n)}（${p}）` : count(n);
};

export function hashCalibrationEmptyText(r: HashCalibrationCard): string {
  return r.runs.length === 0
    ? "还没跑过。研究脚本 npm run order-hash-calibrate 在运行器或自己的电脑上读链，跑完把结果写回这里。"
    : "";
}

/** 一次一行。比例的分母是认得出的合单（样本减认不出）。 */
export function hashCalibrationRow(r: CalibrationRun): {
  key: string;
  runAt: string;
  orders: string;
  consistent: string;
  split: string;
  merged: string;
  unknown: string;
  txs: string;
} {
  const known = r.orders - r.unknown;
  return {
    key: String(r.runAt),
    runAt: `${utc(r.runAt)} UTC`,
    orders: count(r.orders),
    consistent: withShare(r.consistent, known),
    split: withShare(r.split, known),
    merged: withShare(r.merged, known),
    unknown: count(r.unknown),
    txs:
      r.txErrors > 0
        ? `${count(r.txs)}（读不到 ${count(r.txErrors)}）`
        : count(r.txs),
  };
}

/** 卡片下面的口径一行。 */
export function hashCalibrationRuleNote(r: HashCalibrationCard): string {
  return `每次抽近 ${r.rules.sampleDays} 天收了单的合单，最多 ${r.rules.maxOrders} 张，只看合单钱包是吃单方的成交：链上成交事件里它自己那张订单的哈希是真值。一致 = 这张合单的成交订单哈希全相同、这个哈希的成交也都在这张合单里；拆开 = 同一张订单被分进了同一钱包、同一代币的几张合单；合并 = 一张合单里有两张以上的订单。一张合单可以既拆开又合并。百分比的分母是认得出的合单；有成交读不到回执、或回执里认不出这个钱包自己的订单，整张记「认不出」。样本外的合单看不到，拆开是下限。`;
}

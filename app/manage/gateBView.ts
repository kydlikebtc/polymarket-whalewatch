import { interpolate } from "../../lib/i18n/core";
import type { GateBReport, GateBWallet } from "../../lib/orders/recordLayers";
import type { SignalRecord } from "../../lib/signalRecord";
import { orderRuleLabel } from "../orderRowView";
import { count, utcStamp } from "./orderCalibrationView";

// 「合单校准」分区「闸门 B」卡片的纯展示逻辑（拆单聚合 S23，P21；和渲染分开，才测得动）。三条标准
// 各写读数和过没过；三条都过只说明合单口径可以当主口径用，切不切由运营者定，默认不切。

const DAY = 86_400;

export function gateBEmptyText(): string {
  return "还没有数据：近 30 天没有已结算的大额、聪明钱提醒。提醒结算回填之后，这里才有读数。";
}

export interface GateBCriterion {
  key: "days" | "markets" | "wallets";
  /** 标准本身。 */
  label: string;
  /** 现在的读数。 */
  reading: string;
  ok: boolean;
}

/** 三条标准：并排天数、已结算的市场数、差得最多的钱包解释得了解释不了。 */
export function gateBCriteria(r: GateBReport): GateBCriterion[] {
  const { minDays, minMarkets, topWallets } = r.rules;
  const left = r.since == null ? 0 : minDays * DAY - (r.nowSec - r.since);
  const days =
    r.since == null || r.days == null
      ? "还没开始并排"
      : `已并排 ${count(r.days)} 天（从 ${utcStamp(r.since)} UTC 起）` +
        (r.daysOk || left <= 0 ? "" : `，还差 ${Math.ceil(left / DAY)} 天`);
  const wallets =
    r.wallets.length === 0
      ? "还没有钱包有样本"
      : r.unexplained.length === 0
        ? `列出 ${count(r.wallets.length)} 个，全部解释得了`
        : `列出 ${count(r.wallets.length)} 个，解释不了 ${count(r.unexplained.length)} 个`;
  return [
    {
      key: "days",
      label: `合单口径和逐笔并排满 ${minDays} 天`,
      reading: days,
      ok: r.daysOk,
    },
    {
      key: "markets",
      label: `合单口径下已结算的市场不少于 ${count(minMarkets)} 个`,
      reading: `${count(r.markets)} 个`,
      ok: r.marketsOk,
    },
    {
      key: "wallets",
      label: `两层超额差得最多的 ${topWallets} 个钱包都解释得了`,
      reading: wallets,
      ok: r.walletsOk,
    },
  ];
}

/**
 * 口径标签，写在合单口径的读数旁边：和成交页、钱包页、/record 同一句（orderRowView 的 orderRuleLabel），
 * 间隔读这份报告带的合单规则，跟着合单引擎的配置。管理页只有中文，模板原样填数。
 */
export const gateBRuleLabel = (r: GateBReport): string =>
  orderRuleLabel(r.rules.gapSec, interpolate);

/** 卡片上的结论。 */
export function gateBVerdict(r: GateBReport): string {
  if (r.allOk) {
    return "三条都过：合单口径可以当主口径用；切不切由运营者定，默认不切。";
  }
  const failed = gateBCriteria(r).filter((c) => !c.ok).length;
  return `还有 ${failed} 条没过，合单口径先只并排看，不当主口径。`;
}

const signed1 = (n: number): string =>
  `${n >= 0 ? "+" : "−"}${Math.abs(n).toFixed(1)}`;

/** 一层的读数：样本、命中、预期、超额；没有样本写 null（画成「—」）。 */
export function layerBrief(r: SignalRecord): string[] | null {
  if (r.settled === 0) return null;
  return [
    `${count(r.settled)} 个样本，中 ${count(r.wins)}`,
    `预期 ${r.implied.toFixed(1)}，超额 ${signed1(r.excess)}`,
  ];
}

/** 「超额差」那一格：合单层减逐笔层。 */
export const diffText = (w: GateBWallet): string => signed1(w.diff);

/** 「解释得了吗」那一格。 */
export function explainText(w: GateBWallet): string {
  return w.explainable ? "解释得了" : `解释不了 ${count(w.unexplained)} 笔`;
}

/** 钱包短地址。 */
export const shortWallet = (w: string): string =>
  w.length > 12 ? `${w.slice(0, 6)}…${w.slice(-4)}` : w;

/** 口径（事先定好，不按结果改）。 */
export function gateBDeclarations(r: GateBReport): string[] {
  return [
    `读哪些行：大额、聪明钱两类提醒，近 ${r.windowDays} 天入库、已经结算的；逐笔层一行一个样本，和推送页脚的战绩同一个算法。`,
    `合单层：一张合单一个样本。提醒落在合单引擎记的哪张合单里按去重键查，价格是合单的均价（含门槛以下的吃单和点名补读补上的成交，不含挂单成交）；归不到合单的按告警现切（相邻成交间隔不超过 ${r.rules.gapSec} 秒、从首笔起不超过 ${Math.round(r.rules.maxSpanSec / 60)} 分钟），和同一个钱包、同一结果、同一方向上引擎记的合单首尾相接的并进那张合单。胜负用结算价和合单的均价重新判，判成平局的不进分母。`,
    "并排天数：从 order_record_since（这一版第一次打开库的时刻）起算的整天数。",
    "已结算的市场数：合单层判出胜负的样本涉及多少个不同的市场。",
    `差得最多的钱包：每个钱包算逐笔和合单两层的样本、命中、预期和超额，按两层超额之差的绝对值排，列前 ${r.rules.topWallets} 个。一个钱包「解释得了」是说它的每个逐笔样本都落在一张判出胜负的合单里，而且胜负和那张合单相同；两层的差只来自同一次出手被拆成几笔、各笔价格不同。`,
    "三条都过只说明合单口径可以当主口径用；切不切由运营者定，默认不切，切换口径的配置不在这一版。",
  ];
}

import {
  EXEC_STYLE_RULES,
  EXEC_STYLES,
  type ExecStyle,
  type ExecStyleShares,
} from "../lib/orders/execStyle";
import type { TFn } from "./markets/marketColumns";

// 执行方式标签（拆单聚合 S31，P29）每一处写什么：钱包页出手记录每一行的小标签和上方那一行占比，成交页
// 按订单点开以后的一行。判法在 lib/orders/execStyle.ts。文案逐个写成 t("…") 字面量：翻译覆盖率测试只
// 认得字面量。只是描述，不上色。

export function execStyleLabel(s: ExecStyle, t: TFn): string {
  switch (s) {
    case "maker":
      return t("挂单为主");
    case "sweep":
      return t("一口吃完");
    case "even":
      return t("均匀拆单");
    default:
      return t("混合");
  }
}

/** 问号点开的判法，一类一行，按判的先后。 */
export function execStyleRulesText(t: TFn): string[] {
  const R = EXEC_STYLE_RULES;
  return [
    t(
      "挂单为主：点名补读读到的挂单成交占这张合单的一半以上（没有读完的补读不判这一类）。",
    ),
    t("一口吃完：吃单成交不超过 {n} 笔，或者首末笔相隔不超过 {s} 秒。", {
      n: R.sweepMaxFills,
      s: R.sweepMaxSpanSec,
    }),
    t(
      "均匀拆单：吃单成交至少 {n} 笔，每笔金额差不多（变异系数不超过 {u}），间隔也差不多（不超过 {g}）。",
      {
        n: R.evenMinFills,
        u: R.evenMaxUsdCv,
        g: R.evenMaxGapCv,
      },
    ),
    t("混合：都不是。先判前面的，判中就停。只是描述，不进评分和推送。"),
  ];
}

/** 钱包页出手记录上方那一行：「近 90 天 42 张合单：一口吃完 52% · …」；一张都判不出是 null。 */
export function execSharesLine(s: ExecStyleShares, t: TFn): string | null {
  if (s.orders === 0) return null;
  const parts = EXEC_STYLES.filter((k) => s.counts[k] > 0).map(
    (k) => `${execStyleLabel(k, t)} ${Math.round((s.shares[k] ?? 0) * 100)}%`,
  );
  return t("执行方式（近 {d} 天 {n} 张合单）：{parts}", {
    d: EXEC_STYLE_RULES.walletDays,
    n: s.orders,
    parts: parts.join(" · "),
  });
}

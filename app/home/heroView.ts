import type { TopBet } from "../../lib/topBet";
import { DASH, pctChange, priceCents, signedUsdShort } from "../format";
import type { TFn } from "../markets/marketColumns";

// 首页第一屏上「今天最大的一笔」那句「现在赚还是亏」怎么写(下一轮优化 R11)。纯函数,
// 组件(HomeHero.tsx)和测试共用。数的口径在 lib/topBet.ts。

export interface ResultText {
  /** 小标题:还没结算、已结算、还没有价格。 */
  label: string;
  /** 大字:盈亏;没有数时是「—」。 */
  value: string;
  tone: "up" | "down" | "flat";
  /** 大字下面的一行:现价或结算结果。 */
  note: string;
}

/** 不到 $1 的盈亏算持平:四舍五入以后是 $0,不上色。 */
const FLAT_USD = 0.5;

export function resultText(bet: TopBet, t: TFn): ResultText {
  if (bet.pnlUsd == null || bet.now == null) {
    return {
      label: t("现在赚还是亏"),
      value: DASH,
      tone: "flat",
      note: t("行情快照里暂时没有它的价格，结算后补上"),
    };
  }
  const value =
    signedUsdShort(bet.pnlUsd) +
    (bet.pnlPct == null ? "" : ` (${pctChange(bet.pnlPct)})`);
  const tone =
    Math.abs(bet.pnlUsd) < FLAT_USD ? "flat" : bet.pnlUsd > 0 ? "up" : "down";
  switch (bet.state) {
    case "won":
      return { label: t("已结算"), value, tone, note: t("买中了") };
    case "lost":
      return { label: t("已结算"), value, tone, note: t("没买中") };
    case "split":
      return {
        label: t("已结算"),
        value,
        tone,
        note: t("按 {p} 结算", { p: priceCents(bet.now) }),
      };
    default:
      return {
        label:
          tone === "down"
            ? t("现在亏")
            : tone === "up"
              ? t("现在赚")
              : t("现在持平"),
        value,
        tone,
        note: t("买入 {a}，现价 {b}", {
          a: priceCents(bet.price),
          b: priceCents(bet.now),
        }),
      };
  }
}

import { RELATIVE_RULES, type RelativeSize } from "../lib/orders/relativeSize";
import type { TFn } from "./markets/marketColumns";

// 合单的相对大小（拆单聚合 S29，P27）：成交页按订单、首页鲸鱼动态按订单、钱包页出手记录三处的那一格。
// 读法在 lib/orders/relativeSize.ts，这里只管每一格写什么。只显示，不上色；倍数到 10 倍加粗。文案逐个
// 写成 t("…") 字面量：翻译覆盖率测试只认得字面量。

/** 倍数：10 倍以上取整，以下留一位，不到 0.1 写「< 0.1×」。 */
export function fmtMultiple(x: number): string {
  if (x >= 10) return `${Math.round(x)}×`;
  if (x < 0.1) return "< 0.1×";
  return `${x.toFixed(1)}×`;
}

/** 占比：10% 以上取整，以下留一位，不到 0.1% 写「< 0.1%」。 */
export function fmtShare(f: number): string {
  const p = f * 100;
  if (p >= 10) return `${Math.round(p)}%`;
  if (p < 0.1) return "< 0.1%";
  return `${p.toFixed(1)}%`;
}

export interface RelativeCell {
  /** 「钱包 3.2×」或「钱包 —」。 */
  wallet: string;
  /** 「—」时写在格子里的原因（触屏上看不到悬停提示）；有倍数是 null。 */
  walletNote: string | null;
  /** 到 10 倍加粗。 */
  bold: boolean;
  /** 「市场 0.4%」或「市场 —」。 */
  market: string;
  /** 悬停提示：两个数各是什么，「—」的原因。 */
  title: string;
}

/** 一格的两行和悬停提示。 */
export function relativeCell(r: RelativeSize, t: TFn): RelativeCell {
  const wallet =
    r.wallet == null
      ? t("钱包 —")
      : t("钱包 {x}", { x: fmtMultiple(r.wallet) });
  const market =
    r.market == null ? t("市场 —") : t("市场 {p}", { p: fmtShare(r.market) });
  const walletWhy =
    r.wallet == null
      ? t("近 {d} 天合单不到 {n} 张（有 {k} 张），不算倍数。", {
          d: RELATIVE_RULES.windowDays,
          n: RELATIVE_RULES.minOrders,
          k: r.walletOrders,
        })
      : t("是这个钱包近 {d} 天合单金额中位数的 {x}（{k} 张，不含这张）。", {
          d: RELATIVE_RULES.windowDays,
          x: fmtMultiple(r.wallet),
          k: r.walletOrders,
        });
  const marketWhy =
    r.marketNote === "stale"
      ? t("行情快照超过 30 分钟，不算占比。")
      : r.marketNote === "missing"
        ? t("行情快照里没有这个市场，不算占比。")
        : t("占这个市场 24 小时成交量的 {p}（按现在的快照）。", {
            p: fmtShare(r.market ?? 0),
          });
  return {
    wallet,
    walletNote:
      r.wallet == null
        ? t("近 {d} 天合单不到 {n} 张", {
            d: RELATIVE_RULES.windowDays,
            n: RELATIVE_RULES.minOrders,
          })
        : null,
    bold: r.wallet != null && r.wallet >= RELATIVE_RULES.boldX,
    market,
    title: `${walletWhy}\n${marketWhy}`,
  };
}

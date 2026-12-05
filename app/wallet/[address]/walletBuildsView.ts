import type { WalletBuildRow } from "../../../lib/orders/builds";
import { count, DASH, priceCents } from "../../format";
import type { TFn } from "../../markets/marketColumns";
import { usdExact } from "./walletOrdersView";

// 钱包页「出手记录」按建仓（拆单聚合 S27，P25）每一格写什么。读法在 lib/orders/builds.ts。文案逐个
// 写成 t("…") 字面量：翻译覆盖率测试只认得字面量。

export interface BuildSizeCell {
  /** 累计金额；有现切的段时前面带「≥」。 */
  amount: string;
  avg: string;
  /** 「3 次」。 */
  orders: string;
  /** 不止一张合单：能点开看每一张。 */
  expandable: boolean;
}

export function buildSizeCell(r: WalletBuildRow, t: TFn): BuildSizeCell {
  return {
    amount: `${r.atLeast ? "≥" : ""}${usdExact(r.usd)}`,
    avg: r.vwap == null ? DASH : t("均价 {p}", { p: priceCents(r.vwap) }),
    orders: t("{n} 次", { n: count(r.orders) }),
    expandable: r.orders > 1 || r.members.length > 1,
  };
}

/** 「3 天 4 小时」「5 小时」「12 分钟」：建仓从首笔到末笔多久。 */
export function spanText(sec: number, t: TFn): string {
  const s = Math.max(0, Math.round(sec));
  const days = Math.floor(s / 86_400);
  const hours = Math.floor((s % 86_400) / 3600);
  if (days > 0) {
    return hours > 0
      ? t("{d} 天 {h} 小时", { d: days, h: hours })
      : t("{d} 天", { d: days });
  }
  if (hours > 0) return t("{h} 小时", { h: hours });
  return t("{m} 分钟", { m: Math.max(1, Math.round(s / 60)) });
}

export interface BuildState {
  label: string;
  variant: "up" | "down" | "default";
  /** 卖出了多少（没卖出是 null）。 */
  detail: string | null;
}

/** 还在加、撤退了、停了。 */
export function buildState(r: WalletBuildRow, t: TFn): BuildState {
  const sold =
    r.soldShares > 0
      ? t("卖出 {p} 的份额", {
          p: `${Math.round(r.shares > 0 ? (r.soldShares / r.shares) * 100 : 0)}%`,
        })
      : null;
  if (r.exited) return { label: t("撤退"), variant: "down", detail: sold };
  if (r.adding) return { label: t("还在加"), variant: "up", detail: sold };
  return { label: t("停了"), variant: "default", detail: sold };
}

/** 点开后没列出来的合单。 */
export function moreMembersText(n: number, t: TFn): string | null {
  return n > 0 ? t("还有 {n} 张更早的合单没列出", { n: count(n) }) : null;
}

/** 列满了。 */
export function buildsCappedNote(n: number, t: TFn): string {
  return t("只列最近的 {n} 次建仓。", { n: count(n) });
}

/** 卡片底部的口径。 */
export function buildsRuleNote(
  rules: { gapSec: number; maxSpanSec: number; exitPct: number },
  t: TFn,
): string {
  return t(
    "一行是一次建仓：同一钱包在同一结果上的买入合单，相邻两张间隔不超过 {h} 小时、从首笔起不超过 {d} 天就串在一起；中间卖出到买入份额的 {p}% 以上算撤退，后面的买入另起一次。最后一张在 {h} 小时以内、没撤退的写「还在加」。均价按金额加权。",
    {
      h: Math.round(rules.gapSec / 3600),
      d: Math.round(rules.maxSpanSec / 86_400),
      p: rules.exitPct,
    },
  );
}

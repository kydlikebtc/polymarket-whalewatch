import type { MmNet, MmSkew, MmWalletNet } from "../../../lib/mmInventory";
import type { MmLeadSummary } from "../../api/market/[conditionId]/mm-skew/route";
import { usdShort } from "../../format";
import type { TFn } from "../../markets/marketColumns";

// 市场卡「做市商库存」那一块的文字(下一轮脑暴 W19)。纯函数,有测试。文案逐个写成 t("…")
// 字面量:翻译覆盖率测试只认得字面量。

type Names = Pick<MmSkew, "outcome0" | "outcome1">;

const outcomeName = (idx: 0 | 1, n: Names): string =>
  (idx === 0 ? n.outcome0 : n.outcome1) ?? `#${idx}`;

/** 股数写短:35K、1.2M。 */
export function sharesShort(n: number): string {
  const a = Math.abs(n);
  if (a >= 1e6) return `${(a / 1e6).toFixed(1).replace(/\.0$/, "")}M`;
  if (a >= 1e3)
    return `${(a / 1e3).toFixed(a >= 1e4 ? 0 : 1).replace(/\.0$/, "")}K`;
  return String(Math.round(a));
}

/** 「已识别做市商 3 个，合计净多「Yes」35K 股（约 $14K）」;short 只写后半句(24 小时前那一行)。 */
export function mmNetText(
  net: MmNet,
  wallets: number,
  names: Names,
  t: TFn,
  short = false,
): string {
  if (net.longIdx == null) {
    return short
      ? t("大致持平")
      : t("已识别做市商 {n} 个，两边大致持平（净差不到 $1,000）", {
          n: wallets,
        });
  }
  const vars = {
    n: wallets,
    o: outcomeName(net.longIdx, names),
    s: sharesShort(net.shares),
    usd: usdShort(net.usd),
  };
  return short
    ? t("净多「{o}」{s} 股（约 {usd}）", vars)
    : t("已识别做市商 {n} 个，合计净多「{o}」{s} 股（约 {usd}）", vars);
}

/** 单个做市商:「0xa1a1…a1a1 净多「Yes」$14K」。 */
export function mmWalletText(
  w: MmWalletNet & { usd: number | null },
  names: Names,
  t: TFn,
): string {
  const addr = `${w.wallet.slice(0, 6)}…${w.wallet.slice(-4)}`;
  if (w.net === 0) return t("{w} 两边持平", { w: addr });
  return t("{w} 净多「{o}」{usd}", {
    w: addr,
    o: outcomeName(w.net > 0 ? 0 : 1, names),
    usd: usdShort(w.usd),
  });
}

const pct = (f: number): string => `${Math.round(f * 100)}%`;

/** 全站回看那一句;没有分出方向的读数是 null。 */
export function mmLeadText(lead: MmLeadSummary, t: TFn): string | null {
  if (lead.hitRate == null || lead.interval == null) return null;
  return t(
    "回看最近 {d} 天（{m} 个市场）：做市商净多超过 {min} 以后 24 小时，价格往它多的那边走的占 {p}（95% 区间 {lo}–{hi}），其余往反方向走（没动的不算）。",
    {
      d: lead.days,
      m: lead.markets,
      min: usdShort(lead.minUsd),
      p: pct(lead.hitRate),
      lo: pct(lead.interval.lo),
      hi: pct(lead.interval.hi),
    },
  );
}

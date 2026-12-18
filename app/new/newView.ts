import type { NewMarketTrade } from "../../lib/newMarketsBoard";
import { usdShort } from "../format";

// /new 新盘雷达表格里的几段文字（纯函数，有测试）。t 由页面传进来（已经过字典）。

type T = (zh: string, params?: Record<string, string | number>) => string;

/** 上线多久：不到 1 小时按分钟，不到 2 天按小时。 */
export function agoText(sec: number, t: T): string {
  const s = Math.max(0, sec);
  if (s < 3600) return t("{n} 分钟前", { n: Math.max(1, Math.round(s / 60)) });
  return t("{n} 小时前", { n: Math.round(s / 3600) });
}

/** 一笔首批大单：上线后多久、买卖、结果、金额、价格。 */
export function firstTradeText(
  x: NewMarketTrade,
  firstSeen: number,
  t: T,
): string {
  const after = Math.max(0, x.ts - firstSeen);
  const when =
    after < 3600
      ? t("上线 {n} 分钟", { n: Math.max(1, Math.round(after / 60)) })
      : t("上线 {n} 小时", { n: Math.round(after / 3600) });
  const act = x.side === "SELL" ? t("卖") : t("买");
  const px = x.price != null ? ` @ ${Math.round(x.price * 1000) / 10}¢` : "";
  return `${when} · ${act}${x.outcome ? ` ${x.outcome}` : ""} ${usdShort(x.usd)}${px}`;
}

/** 第一小时的起点和终点（最早和最后一个有读数的分钟），单位美分。没有路径 null。 */
export function pathSummary(
  path: readonly (number | null)[] | null,
): { from: string; to: string } | null {
  if (!path) return null;
  const vals = path.filter((v): v is number => v != null);
  if (vals.length === 0) return null;
  const c = (v: number) => `${Math.round(v * 1000) / 10}¢`;
  return { from: c(vals[0]), to: c(vals[vals.length - 1]) };
}

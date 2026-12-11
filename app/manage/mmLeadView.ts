import type { MmLeadReport } from "../../lib/mmInventory";
import { utcStamp } from "../format";

// /manage「持仓信号验证」里「做市商库存回看」卡片的文字(下一轮脑暴 W19)。纯函数,有测试。

const pct = (f: number): string => `${Math.round(f * 100)}%`;

/** 卡顶那一句结论。 */
export function leadHeadline(r: MmLeadReport): string {
  if (r.readings === 0) {
    return r.recorded.rows === 0
      ? "还没有读数：引擎每小时读一次成交前 50 名的市场，攒满一天以后才有第一批能回看的。"
      : `最近 ${r.days} 天还没有能回看的读数（要做市商净多至少 $${r.minUsd.toLocaleString("en-US")}、24 小时后那一小时也读过）。`;
  }
  if (r.hitRate == null || r.interval == null) {
    return `最近 ${r.days} 天 ${r.readings} 个读数，24 小时后价格都没动（±0.5¢ 以内）。`;
  }
  const lean =
    r.interval.lo > 0.5
      ? "价格多半往做市商多的那边走：库存偏斜领先价格。"
      : r.interval.hi < 0.5
        ? "价格多半往反方向走：做市商是被动接了盘、被吃了，偏斜是反向读数。"
        : "区间跨过 50%：看不出领先还是落后。";
  const sample = r.enough
    ? ""
    : `（只有 ${r.markets} 个市场，不到 ${r.minMarkets} 个，样本不足，先别下结论）`;
  return `最近 ${r.days} 天，分出方向的读数里价格往做市商多的那边走的占 ${pct(r.hitRate)}（95% 区间 ${pct(r.interval.lo)}–${pct(r.interval.hi)}，按市场聚簇）。${r.enough ? lean : sample}`;
}

/** 读数表的一行格子。 */
export function leadCells(r: MmLeadReport) {
  return {
    readings: String(r.readings),
    markets: String(r.markets),
    same: String(r.same),
    against: String(r.against),
    flat: String(r.flat),
    avg:
      r.avgTowardCents == null
        ? "—"
        : `${r.avgTowardCents >= 0 ? "+" : "−"}${Math.abs(r.avgTowardCents).toFixed(2)}¢`,
  };
}

/** 表下面那一句:表里记了多少、从什么时候开始。 */
export function recordedNote(r: MmLeadReport): string {
  if (r.recorded.rows === 0) return "mm_inventory 还是空的。";
  return `mm_inventory 里 ${r.recorded.rows.toLocaleString("en-US")} 行、${r.recorded.markets} 个市场，最早一小时 ${utcStamp(r.recorded.firstAt ?? 0)} UTC（存 90 天）。`;
}

import type { FlowBarPeriod } from "../charts/flowBarsGeometry";
import type { PerpsLiqHour } from "../../lib/perps/liqBoard";

// 永续爆仓（Z6）的柱怎么分段、提示框写什么（纯函数，有测试）。爆仓页（app/perps/liquidations/page.tsx）和品种页
// 「实际爆仓（近 24 小时）」共用。
//
// 柱是 FlowBars 的对开柱：多头被强平的名义额朝上（绿），空头被强平的朝下（红），和清算地图、多头 / 空头 Tag 同一个
// 方向语义。接口给的是每小时一个；4 小时、24 小时一根时按访客自己的时区合并（日子从当地 0 点起，4 小时从当地
// 0、4、8……点起）。一段里有本站没读到的小时、没走完（当前这一段）、或者被 7 天的窗口切掉了一截，都画浅：数是下限。
// 一个小时都没读到的段是 null，不画柱。

export type LiqBarWidth = 1 | 4 | 24;
export const LIQ_BAR_WIDTHS: readonly LiqBarWidth[] = [1, 4, 24];

export interface LiqBucket extends FlowBarPeriod {
  /** 爆仓笔数；一个小时都没读到是 null。 */
  count: number | null;
  /** 这一段里有几个小时、读到了几个。 */
  hours: number;
  readHours: number;
}

/** 一个小时属于哪一段：按当地时间的日子（和 4 小时的格）。 */
export function localBucketKey(hourSec: number, width: LiqBarWidth): string {
  const d = new Date(hourSec * 1000);
  const day = `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
  return width === 4 ? `${day}|${Math.floor(d.getHours() / 4)}` : day;
}

export function liqBuckets(
  hours: readonly PerpsLiqHour[],
  width: LiqBarWidth,
  keyOf: (hourSec: number, width: LiqBarWidth) => string = localBucketKey,
): LiqBucket[] {
  const out: LiqBucket[] = [];
  let cur: LiqBucket | null = null;
  let curKey = "";
  for (const h of hours) {
    const key = width === 1 ? String(h.hour) : keyOf(h.hour, width);
    if (cur == null || key !== curKey) {
      cur = {
        t0: h.hour,
        t1: h.hour + 3600,
        buy: null,
        sell: null,
        count: null,
        partial: false,
        hours: 0,
        readHours: 0,
      };
      out.push(cur);
      curKey = key;
    }
    cur.t1 = h.hour + 3600;
    cur.hours += 1;
    if (h.longUsd != null) {
      cur.buy = (cur.buy ?? 0) + h.longUsd;
      cur.sell = (cur.sell ?? 0) + (h.shortUsd ?? 0);
      cur.count = (cur.count ?? 0) + (h.count ?? 0);
      cur.readHours += 1;
    }
    if (h.partial) cur.partial = true;
  }
  for (const b of out) {
    if (b.readHours > 0 && (b.readHours < b.hours || b.hours < width))
      b.partial = true;
  }
  return out;
}

/** 横轴写字的段：每段开头落在当地新的一天的（1 小时一根时是当地 0 点那一根）。 */
export function liqDayTicks(buckets: readonly LiqBucket[]): number[] {
  const out: number[] = [];
  let prev = "";
  buckets.forEach((b, i) => {
    const day = localBucketKey(b.t0, 24);
    if (day !== prev) {
      if (i > 0 || buckets.length <= 8) out.push(i);
      prev = day;
    }
  });
  return out;
}

/** 一段里多头、空头被强平的合计；没读到是 null。 */
export function bucketTotal(b: LiqBucket): number | null {
  return b.buy == null ? null : b.buy + (b.sell ?? 0);
}

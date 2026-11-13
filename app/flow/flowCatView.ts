import type { FlowCatDaily } from "../../lib/flowCatDaily";
import type { Slot } from "../charts/timePanesGeometry";

// 资金流向页页尾「按品类的每天净流」(图表化 V18)的图模型:纯函数,有测试。数从 /api/flow 的
// cats 来(lib/flowCatDaily.ts)。

const DAY = 86_400;

export interface FlowCatModel {
  /** 一天(UTC)一格;一个读全的小时都没有是 missing,不满 24 小时是 partial(下限)。 */
  slots: Slot[];
  /** values[层][格],和 cats.keys 同序。 */
  values: (number | null)[][];
  /** 最后一个有读数的格;一格都没有是 −1。 */
  lastIdx: number;
  /** 每层这几天的净流合计(没读数的天不加)。 */
  sums: number[];
}

export function flowCatModel(c: FlowCatDaily): FlowCatModel {
  const slots: Slot[] = c.hours.map((h, i) => {
    const t0 = c.t0 + i * DAY;
    return { t0, t1: t0 + DAY, partial: h > 0 && h < 24, missing: h === 0 };
  });
  let lastIdx = -1;
  c.hours.forEach((h, i) => {
    if (h > 0) lastIdx = i;
  });
  const sums = c.net.map((layer) =>
    layer.reduce<number>((a, v) => a + (v ?? 0), 0),
  );
  return { slots, values: c.net, lastIdx, sums };
}

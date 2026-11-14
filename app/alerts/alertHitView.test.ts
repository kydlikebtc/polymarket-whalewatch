import { describe, expect, it } from "vitest";
import {
  clusteredInterval,
  type SummaryAlert,
  type SummaryOutcome,
} from "../../lib/outcomeStats";
import { HIT_MIN_CLUSTERS, hitGroups } from "./alertHitView";

const ORDER = ["large", "smart", "consensus", "cohort"];

function mk(
  n: number,
  type: string,
  hitEvery: number,
  opts: { market?: (i: number) => string; start?: number } = {},
) {
  const alerts: SummaryAlert[] = [];
  const outcomes: Record<number, SummaryOutcome> = {};
  for (let i = 0; i < n; i++) {
    const id = (opts.start ?? 0) + i + 1;
    alerts.push({
      id,
      type,
      side: "BUY",
      price: 0.5,
      clusterKey: opts.market ? opts.market(i) : `m${id}`,
    });
    const up = i % hitEvery === 0;
    outcomes[id] = {
      price10m: up ? 0.52 : 0.48,
      price1h: up ? 0.53 : 0.47,
      // 24 小时还没算到
      price24h: null,
      resolved: false,
      won: null,
    };
  }
  return { alerts, outcomes };
}

describe("hitGroups", () => {
  it("全部一组加每种类型一组,按给的顺序;读数和信号验证那条同一个算法", () => {
    const a = mk(20, "smart", 2);
    const b = mk(12, "large", 3, { start: 100 });
    const g = hitGroups(
      [...a.alerts, ...b.alerts],
      { ...a.outcomes, ...b.outcomes },
      ORDER,
    );
    expect(g.map((x) => x.key)).toEqual(["all", "large", "smart"]);
    const [all] = g;
    expect(all.bars.map((x) => x.mark)).toEqual(["dir10m", "dir1h", "dir24h"]);
    expect(all.bars[0]).toMatchObject({ hits: 14, total: 32, clusters: 32 });
    expect(all.bars[0].rate).toBeCloseTo(14 / 32);
    const ci = clusteredInterval(14, 32, 32);
    expect(all.bars[0].lo).toBeCloseTo(ci.lo);
    expect(all.bars[0].hi).toBeCloseTo(ci.hi);
    expect(all.bars[0].small).toBe(false);
    // 24 小时没有能评的:没有读数,不是 0
    expect(all.bars[2]).toMatchObject({ total: 0, rate: null, lo: null });
  });

  it("样本门槛看市场数:同一个市场的几条只算一个", () => {
    const a = mk(30, "smart", 2, { market: (i) => `m${i % 4}` });
    const [all] = hitGroups(a.alerts, a.outcomes, ORDER);
    expect(all.bars[0].total).toBe(30);
    expect(all.bars[0].clusters).toBe(4);
    expect(all.bars[0].small).toBe(true);
    expect(4).toBeLessThan(HIT_MIN_CLUSTERS);
  });

  it("只有一种类型不重复画;没有能评的组不给;没列出来的类型排后面", () => {
    const a = mk(5, "smart", 2);
    expect(hitGroups(a.alerts, a.outcomes, ORDER).map((x) => x.key)).toEqual([
      "all",
    ]);
    expect(hitGroups(a.alerts, {}, ORDER)).toEqual([]);
    const b = mk(3, "zzz", 1, { start: 50 });
    const c = mk(3, "large", 1, { start: 80 });
    expect(
      hitGroups(
        [...b.alerts, ...c.alerts],
        { ...b.outcomes, ...c.outcomes },
        ORDER,
      ).map((x) => x.key),
    ).toEqual(["all", "large", "zzz"]);
  });
});

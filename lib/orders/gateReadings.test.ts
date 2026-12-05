import { describe, expect, it } from "vitest";
import { openDb } from "../db";
import { loadGapStatsReport } from "./gapStats";
import { gateAdvice, renderGateReadings } from "./gateReadings";
import { loadGateB } from "./recordLayers";

// 每周闸门读数（GitHub 定时任务用）：空库读出来写「还没有读数」、全部建议先别开；三条都过才建议开。
// 开库时就记下合单战绩的起点（order_record_since），所以空库的闸门 B 已经在并排、只是没有市场。

const NOW = 1_800_000_000;
const AT = new Date(NOW * 1000);

describe("闸门读数", () => {
  it("空库：闸门 A 没有读数，闸门 B 没有已结算市场，建议全部先别开", () => {
    const db = openDb(":memory:");
    const text = renderGateReadings(
      loadGapStatsReport(db, NOW),
      loadGateB(db, NOW),
      AT,
    );
    db.close();
    expect(text).toContain("还没有读数（引擎没跑，或者部署的不是最新代码）");
    expect(text).toContain("| 已结算市场 | 0/100 个 | 不过 |");
    expect(text).toContain("- 合单推送：先别开");
    expect(text).toContain("- 全小单推送：先别开");
    expect(text).toContain("- 主口径切换：先别动");
    expect(text).toContain("这里只读，不碰任何开关。");
    expect(
      renderGateReadings(loadGapStatsReport(openDb(":memory:"), NOW), null, AT),
    ).toContain("读不到。");
  });

  it("建议：第 1、2 条过开合单推送；再加第 3 条开全小单；闸门 B 全过才动主口径", () => {
    const db = openDb(":memory:");
    const a = loadGapStatsReport(db, NOW).gateA;
    const b = loadGateB(db, NOW);
    db.close();
    const pass = { ...a.c1, verdict: "pass" as const };
    const c2 = { ...a.c2, verdict: "pass" as const };
    const c3 = { ...a.c3, verdict: "pass" as const };
    expect(gateAdvice({ ...a, c1: pass }, b)).toEqual({
      orderPush: false,
      smallOnlyPush: false,
      mainBasis: false,
    });
    expect(gateAdvice({ ...a, c1: pass, c2 }, b)).toEqual({
      orderPush: true,
      smallOnlyPush: false,
      mainBasis: false,
    });
    expect(
      gateAdvice({ ...a, c1: pass, c2, c3 }, { ...b, allOk: true }),
    ).toEqual({
      orderPush: true,
      smallOnlyPush: true,
      mainBasis: true,
    });
    // 第 3 条单独过不算：全小单推送要先过合单推送那两条。
    expect(gateAdvice({ ...a, c3 }, b).smallOnlyPush).toBe(false);
  });
});

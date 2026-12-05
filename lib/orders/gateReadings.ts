import type { GapStatsReport, GateVerdict } from "./gapStats";
import type { GateBReport } from "./recordLayers";

// 每周闸门读数（拆单聚合收尾之后）：GitHub 的定时任务（.github/workflows/gate-readings.yml，脚本
// scripts/gate-readings.ts）从管理员接口读闸门 A（GET /api/admin/order-gaps 的 gateA）和闸门 B
// （GET /api/admin/orders/gate-b），这里把两份报告写成一段 Markdown，进运行摘要。只是读数和建议：
// 不碰任何开关，开关只能运营者在管理页上点。
//
// 建议的规矩（和管理页确认框、开发文档的闸门一致）：
// - 合单推送：闸门 A 第 1、2 条都过。
// - 全小单推送：合单推送那两条之外，第 3 条也过。
// - 同事件合并：合单推送开着以后再开（只管 Telegram）。
// - 主口径切换：闸门 B 三条都过。

const VERDICT: Record<GateVerdict, string> = {
  pass: "过",
  fail: "不过",
  insufficient: "数据不足",
  pending: "还没有读数",
};

const pct = (v: number | null): string =>
  v == null ? "—" : `${(v * 100).toFixed(1)}%`;

const REASON: Record<GapStatsReport["gateA"]["reason"], string> = {
  ok: "读数够",
  empty: "还没有读数（引擎没跑，或者部署的不是最新代码）",
  "under-7-days": "还不满 7 个记全的整天",
  "too-many-gaps": "缺口超过一成",
};

export interface GateAdvice {
  orderPush: boolean;
  smallOnlyPush: boolean;
  mainBasis: boolean;
}

export function gateAdvice(
  a: GapStatsReport["gateA"],
  b: GateBReport | null,
): GateAdvice {
  const orderPush = a.c1.verdict === "pass" && a.c2.verdict === "pass";
  return {
    orderPush,
    smallOnlyPush: orderPush && a.c3.verdict === "pass",
    mainBasis: Boolean(b?.allOk),
  };
}

/** 两份报告写成一段 Markdown。gateB 读不到时传 null。 */
export function renderGateReadings(
  gaps: GapStatsReport,
  gateB: GateBReport | null,
  readAt: Date,
): string {
  const a = gaps.gateA;
  const adv = gateAdvice(a, gateB);
  const lines = [
    `## 闸门读数（${readAt.toISOString().slice(0, 16).replace("T", " ")} UTC）`,
    "",
    "### 闸门 A（合单推送、全小单推送）",
    "",
    `读数：${REASON[a.reason]}，记全了 ${gaps.coverage.fullDays}/${gaps.rules.days} 天，缺口 ${pct(gaps.coverage.missingShare)}。`,
    "",
    "| 条件 | 读数 | 结论 |",
    "| --- | --- | --- |",
    `| 1. 成交间隔 | 按笔数 ${a.c1.byCount ?? "—"} 秒、按金额 ${a.c1.byUsd ?? "—"} 秒，取 ${a.c1.gapSec ?? "—"} 秒 | ${VERDICT[a.c1.verdict]} |`,
    `| 2. 影子期通知覆盖率 | ${pct(a.c2.coverage)}（${a.c2.fullDays} 个整天） | ${VERDICT[a.c2.verdict]} |`,
    `| 3. 全小单合单占比 | ${a.c3.smallOnly}/${a.c3.anchored} = ${pct(a.c3.ratio)}（按 ${a.c3.gapSec} 秒） | ${VERDICT[a.c3.verdict]} |`,
    "",
    "### 闸门 B（主口径切换）",
    "",
  ];
  if (!gateB) {
    lines.push("读不到。", "");
  } else if (gateB.since == null) {
    lines.push("还没有开始并排（合单战绩的起点没记下）。", "");
  } else {
    const unexplained = gateB.unexplained.length;
    lines.push(
      "| 条件 | 读数 | 结论 |",
      "| --- | --- | --- |",
      `| 并排天数 | ${gateB.days ?? 0}/${gateB.rules.minDays} 天 | ${gateB.daysOk ? "过" : "不过"} |`,
      `| 已结算市场 | ${gateB.markets}/${gateB.rules.minMarkets} 个 | ${gateB.marketsOk ? "过" : "不过"} |`,
      `| 前 ${gateB.rules.topWallets} 个钱包的差异 | 列出 ${gateB.wallets.length} 个，解释不了 ${unexplained} 个 | ${gateB.walletsOk ? "过" : "不过"} |`,
      "",
    );
  }
  lines.push(
    "### 建议",
    "",
    adv.orderPush
      ? "- 合单推送：可以开（管理页「合单引擎」卡片）。"
      : "- 合单推送：先别开，等闸门 A 第 1、2 条都过。",
    adv.smallOnlyPush
      ? "- 全小单推送：可以开。"
      : "- 全小单推送：先别开（要合单推送那两条之外再加第 3 条）。",
    adv.orderPush
      ? "- 同事件合并：合单推送开了以后可以开（只管 Telegram）。"
      : "- 同事件合并：等合单推送开了再说。",
    adv.mainBasis
      ? "- 主口径切换：闸门 B 三条都过，可以切（管理页「合单引擎」卡片的「主口径」）。"
      : "- 主口径切换：先别动，等闸门 B 三条都过。",
    "",
    "这里只读，不碰任何开关。",
  );
  return lines.join("\n");
}

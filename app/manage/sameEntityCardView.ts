import type { EntityRead } from "../../lib/sameEntity";
import {
  type EntityChainRun,
  FUND_PUBLIC_DAYS,
} from "../../lib/sameEntityChain";
import { utcStamp } from "../format";

// /manage「疑似同一人」卡片（下一轮脑暴 W18）的几句话。纯函数，好测。

/** 读了多少：入金、剔掉的服务地址、太大的组。 */
export function entityLedger(r: EntityRead): string {
  const strong = r.clusters.filter((c) => c.strong).length;
  const parts = [
    `${r.clusters.length} 组（同一个入金地址 ${strong} 组、只有同步出手 ${r.clusters.length - strong} 组）`,
    `入金读了 ${r.fundingRead} 个钱包，找到普通地址 ${r.fundingFound} 个，太老读不到 ${r.fundingOld} 个`,
  ];
  if (r.hubs > 0) parts.push(`剔掉服务地址 ${r.hubs} 个`);
  if (r.oversized > 0) parts.push(`超过 12 个钱包没列的组 ${r.oversized} 个`);
  return parts.join(" · ");
}

/** 引擎上一轮链上读数。 */
export function entityRunText(
  run: EntityChainRun | null,
  passCalls: number,
): string {
  if (!run) return "引擎还没跑过链上读数（每 10 分钟一轮，启动后几分钟开始）。";
  const left =
    run.fundingLeft > 0
      ? `，还排着 ${run.fundingLeft} 个`
      : "，候选钱包都读过了";
  const err =
    run.errors > 0
      ? `；出错 ${run.errors} 次${run.lastError ? `（${run.lastError}）` : ""}`
      : "";
  const nodes = run.archive
    ? "节点用的是 ENTITY_RPC_URLS，不限钱包年龄"
    : `节点用的是公共节点，只读第一笔活动在 ${FUND_PUBLIC_DAYS} 天以内的钱包（设 ENTITY_RPC_URLS 换能读老日志的节点就不限）`;
  return `上一轮 ${utcStamp(run.at)} UTC：入金读了 ${run.funding} 个（找到 ${run.funded}，太老没读 ${run.old}），节点 ${run.calls} 次（每轮上限 ${passCalls}）${left}${err}。${nodes}。`;
}

export function publicStateText(on: boolean): string {
  return on
    ? "钱包页正在显示：这个钱包在某一组里时，档案上方多一块「疑似同一人」。"
    : "钱包页不显示，只在这里看。";
}

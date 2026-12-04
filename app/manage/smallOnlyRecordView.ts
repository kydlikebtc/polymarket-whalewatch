import type {
  SmallOnlyGroup,
  SmallOnlyRecordReport,
} from "../../lib/orders/smallOnlyRecord";
import { count, pct, tookText, utcStamp } from "./orderCalibrationView";
import { ppText } from "./orderFollowView";

// 「合单校准」分区「全小单战绩」卡片的纯展示逻辑（拆单聚合 S17；和渲染分开，才测得动）。读数照
// 报告给；报告里的 null 由调用方画成灰色的「—」，不当 0。

/** 一张全小单合单都没记过：卡片只写这句话，不画一表的 0。 */
export const isEmptySmallOnly = (r: SmallOnlyRecordReport): boolean =>
  r.groups[0].orders === 0;

export function smallOnlyEmptyText(): string {
  return "还没有数据：order_outcomes 里还没有全小单合单。合单引擎收单时记下全小单合单、结果回填循环补上结算结果之后，这里才有读数。";
}

const DAY = 86_400;

/** 概况那一行：多少张、哪段时间、推送了几张、结算补到哪了。 */
export function smallOnlyLedgerText(r: SmallOnlyRecordReport): string {
  const [all, pushed] = r.groups;
  const span =
    r.firstTs != null && r.lastTs != null
      ? `（${utcStamp(r.firstTs)} 到 ${utcStamp(r.lastTs)} UTC 收单，${Math.max(1, Math.round((r.lastTs - r.firstTs) / DAY))} 天）`
      : "";
  const unchecked =
    all.unchecked > 0
      ? `还有 ${count(all.unchecked)} 张没查过结算，结果回填循环每 10 分钟补一轮。`
      : "";
  const took = r.elapsedMs != null ? `这次算了 ${tookText(r.elapsedMs)}。` : "";
  // 市场数跟着合单数走（是全部合单落在的市场），不接在「已结算」后面。
  return (
    `全小单合单 ${count(all.orders)} 张，落在 ${count(all.markets)} 个市场${span}，` +
    `其中推送了 ${count(pushed.orders)} 张；已结算 ${count(all.settled)} 张。${unchecked}${took}`
  );
}

/** 行名：「全部」「推送了的」。 */
export const smallOnlyGroupLabel = (g: SmallOnlyGroup): string =>
  g.key === "all" ? "全部" : "推送了的";

/** 行名下面那句：这一组是什么。 */
export const smallOnlyGroupHint = (g: SmallOnlyGroup): string =>
  g.key === "all" ? "推没推都算" : "全小单推送开着时触发的";

/** 「合单」那一格：张数，下面是市场数。 */
export function smallOnlyOrdersLines(g: SmallOnlyGroup): string[] {
  return [`${count(g.orders)} 张`, `${count(g.markets)} 个市场`];
}

/**
 * 「已结算」那一格：张数；还在等的另起一行，其中回填循环还没查过的再起一行（等着的一张都没
 * 查过时写「都还没查过」，刚部署时就是这样）。
 */
export function smallOnlySettledLines(g: SmallOnlyGroup): string[] {
  const unchecked =
    g.unchecked >= g.waiting
      ? "都还没查过"
      : `其中没查过 ${count(g.unchecked)} 张`;
  return [
    `${count(g.settled)} 张`,
    ...(g.waiting > 0 ? [`还在等 ${count(g.waiting)} 张`] : []),
    ...(g.unchecked > 0 ? [unchecked] : []),
  ];
}

/**
 * 命中率格子：第一行是读数，下面每行一件事。分出输赢的不到门槛写「样本不足」（报告在这时
 * 不给命中率），一张都没有写「还没有结算的」，这一组一张合单都没有写「还没有合单」（推送了的
 * 那一组写「还没推送过」）。
 */
export function smallOnlyHitLines(
  g: SmallOnlyGroup,
  minSample: number,
): { main: string; lines: string[] } {
  if (g.orders === 0) {
    return {
      main: g.key === "pushed" ? "还没推送过" : "还没有合单",
      lines: [],
    };
  }
  const h = g.hit;
  if (h.n === 0) return { main: "还没有结算的", lines: [] };
  if (h.n < minSample || h.rate == null) {
    return {
      main: "样本不足",
      lines: [`分出输赢的 ${count(h.n)} 张`, `${count(h.markets)} 个市场`],
    };
  }
  const band =
    h.lo != null && h.hi != null ? [`区间 ${pct(h.lo)}–${pct(h.hi)}`] : [];
  return {
    main: pct(h.rate) ?? "—",
    lines: [`${count(h.n)} 张 · ${count(h.markets)} 个市场`, ...band],
  };
}

const oneDecimal = (v: number): string => (Math.round(v * 10) / 10).toFixed(1);

/** 多中 / 少中几张：「多中 3.8 张」「少中 1.2 张」「和预期持平」。 */
export function smallOnlyExcessCount(excess: number): string {
  const s = oneDecimal(Math.abs(excess));
  if (s === "0.0") return "和预期持平";
  return excess > 0 ? `多中 ${s} 张` : `少中 ${s} 张`;
}

/** 「市场预期」那一格：预期命中率，下面是预期中几张；样本不足是 null。 */
export function smallOnlyExpectedLines(g: SmallOnlyGroup): string[] | null {
  const e = g.excess;
  if (e.expected == null || e.expectedRate == null) return null;
  return [pct(e.expectedRate) ?? "—", `预期中 ${oneDecimal(e.expected)} 张`];
}

/** 「超额」那一格：百分点，下面是多中几张、几个标准差、在不在运气范围内；样本不足是 null。 */
export function smallOnlyExcessLines(g: SmallOnlyGroup): string[] | null {
  const e = g.excess;
  if (e.excess == null || e.excessRate == null) return null;
  const sd =
    e.z != null ? `${oneDecimal(Math.abs(e.z))} 个标准差` : "没有标准差";
  const verdict = e.verdict === "beyond" ? "超出运气范围" : "在运气范围内";
  return [
    ppText(e.excessRate) ?? "—",
    smallOnlyExcessCount(e.excess),
    sd,
    verdict,
  ];
}

/** 表格下面那条说明。 */
export function smallOnlyNote(r: SmallOnlyRecordReport): string {
  return `一张全小单合单一个样本：没有一笔单独过提醒门槛、合计过了门槛的根合单，收单时还是全小单。命中按合单的金额加权均价判，买入的结算价高于均价算中、卖出的低于均价算中；市场预期是每张按均价（卖出按 1 − 均价）该中的概率加起来，超额的绝对值不少于 ${r.rules.significanceSd} 个标准差才算超出运气范围，同一市场同一结果的合单算一份。分出输赢的不到 ${r.rules.minSample} 张写「样本不足」，不给命中率、市场预期和超额。这份战绩单独记，不进逐笔和合单两种口径，也不进 /record 和推送里的战绩行。「—」是没有读数，不是 0。`;
}

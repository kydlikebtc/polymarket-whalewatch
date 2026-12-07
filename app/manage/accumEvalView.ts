import type {
  AccumEvalGroup,
  AccumEvalReport,
} from "../../lib/orders/accumEval";
import { currentTotal } from "../../lib/orders/accumEval";
import { count, pct, tookText, utcStamp } from "./orderCalibrationView";
import { ppText, signedPct } from "./orderFollowView";

// 「合单校准」分区「拆单累计评估」卡片的纯展示逻辑（和渲染分开，才测得动）。读数照报告给；
// 报告里的 null 由调用方画成灰色的「—」，不当 0。

/** 一条拆单累计的提醒都没有：卡片只写这句话，不画一表的 0。 */
export const isEmptyAccumEval = (r: AccumEvalReport): boolean =>
  r.ledger.rows === 0;

export function accumEmptyText(): string {
  return "还没有数据：accum_alerts 里还没有拆单累计的提醒。引擎记下过档、结果回填循环补上结算结果之后，这里才有读数。";
}

const DAY = 86_400;

/** 概况那一行：多少条、哪段时间、结算补到哪了。 */
export function accumLedgerText(r: AccumEvalReport): string {
  const l = r.ledger;
  const span =
    l.firstTs != null && l.lastTs != null
      ? `（${utcStamp(l.firstTs)} 到 ${utcStamp(l.lastTs)} UTC，${Math.max(1, Math.round((l.lastTs - l.firstTs) / DAY))} 天）`
      : "";
  const unchecked =
    l.unchecked > 0
      ? `还有 ${count(l.unchecked)} 条没查过结算，结果回填循环每 10 分钟补一轮。`
      : "";
  const unpriced =
    l.unpriced > 0
      ? `另有 ${count(l.unpriced)} 条没有可用的买入均价或提醒时价格，没算进来。`
      : "";
  const took = r.elapsedMs != null ? `这次算了 ${tookText(r.elapsedMs)}。` : "";
  return (
    `上线以来的拆单累计提醒 ${count(l.rows)} 条${span}，已结算 ${count(l.settled)} 条，` +
    `落在 ${count(l.markets)} 个市场。${unchecked}${unpriced}${took}`
  );
}

/** 档位：「过 $25K」；全部档写「全部档」。有几个规则版本时后面带版本。 */
export function accumTierLabel(
  g: Pick<AccumEvalGroup, "tierUsd" | "ruleVersion">,
  r: Pick<AccumEvalReport, "versions">,
): string {
  const base =
    g.tierUsd == null ? "全部档" : `过 $${Math.round(g.tierUsd / 1_000)}K`;
  return r.versions.length > 1 ? `${base} · 第 ${g.ruleVersion} 版` : base;
}

/** 「提醒」那一格：条数，下面是市场数。 */
export function accumRowsLines(g: AccumEvalGroup): string[] {
  return [`${count(g.rows)} 条`, `${count(g.markets)} 个市场`];
}

/**
 * 「已结算」那一格：条数；还在等的另起一行，其中回填循环还没查过的再起一行（等着的一条都没
 * 查过时写「都还没查过」，刚部署时就是这样）。
 */
export function accumSettledLines(g: AccumEvalGroup): string[] {
  const waiting = g.rows - g.settled;
  const unchecked =
    g.unchecked >= waiting
      ? "都还没查过"
      : `其中没查过 ${count(g.unchecked)} 条`;
  return [
    `${count(g.settled)} 条`,
    ...(waiting > 0 ? [`还在等 ${count(waiting)} 条`] : []),
    ...(g.unchecked > 0 ? [unchecked] : []),
  ];
}

/**
 * 命中率格子：第一行是读数，下面每行一件事。分出输赢的不到门槛写「样本不足」（报告在这时
 * 不给命中率），一个都没有写「还没有结算的」，这一档一条提醒都没有写「还没有提醒」。
 */
export function accumHitLines(
  g: AccumEvalGroup,
  minSample: number,
): { main: string; lines: string[] } {
  if (g.rows === 0) return { main: "还没有提醒", lines: [] };
  const h = g.hit;
  if (h.n === 0) return { main: "还没有结算的", lines: [] };
  const sample = `${count(h.n)} 条 · ${count(h.markets)} 个市场`;
  if (h.n < minSample || h.rate == null) {
    // 拆成两行：这张表列多，一格写长了会把最右边的列挤出卡片。
    return {
      main: "样本不足",
      lines: [`分出输赢的 ${count(h.n)} 条`, `${count(h.markets)} 个市场`],
    };
  }
  const band =
    h.lo != null && h.hi != null ? [`区间 ${pct(h.lo)}–${pct(h.hi)}`] : [];
  return { main: pct(h.rate) ?? "—", lines: [sample, ...band] };
}

const oneDecimal = (v: number): string => (Math.round(v * 10) / 10).toFixed(1);

/** 「市场预期」那一格：预期命中率，下面是预期中几条；样本不足是 null。 */
export function accumExpectedLines(g: AccumEvalGroup): string[] | null {
  const e = g.excess;
  if (e.expected == null || e.expectedRate == null) return null;
  return [pct(e.expectedRate) ?? "—", `预期中 ${oneDecimal(e.expected)} 条`];
}

/** 多中 / 少中几条：「多中 3.8 条」「少中 1.2 条」「和预期持平」。 */
export function excessCountText(excess: number): string {
  const s = oneDecimal(Math.abs(excess));
  if (s === "0.0") return "和预期持平";
  return excess > 0 ? `多中 ${s} 条` : `少中 ${s} 条`;
}

/**
 * 「超额」那一格：百分点，下面每行一件事：多中几条、几个标准差、在不在运气范围内（拆短，
 * 这张表列多）；样本不足是 null。
 */
export function accumExcessLines(g: AccumEvalGroup): string[] | null {
  const e = g.excess;
  if (e.excess == null || e.excessRate == null) return null;
  const sd =
    e.z != null ? `${oneDecimal(Math.abs(e.z))} 个标准差` : "没有标准差";
  const verdict = e.verdict === "beyond" ? "超出运气范围" : "在运气范围内";
  return [ppText(e.excessRate) ?? "—", excessCountText(e.excess), sd, verdict];
}

/** 回报格子：平均回报；样本不足或者没有已结算的是 null（画成「—」）。 */
export const accumRetText = (mean: number | null): string | null =>
  signedPct(mean);

/**
 * 卡片底部那一句结论：当前规则版本的全部档相对提醒时的市场价格有没有超额、样本够不够，
 * 以及按计划阶段 4 的建仓层怎么并（有超额才并进拆单累计，否则只做展示）。
 */
export function accumConclusion(r: AccumEvalReport): string {
  const g = currentTotal(r);
  const version =
    r.versions.length > 1 ? `当前规则（第 ${r.rules.currentVersion} 版）` : "";
  if (g == null || g.rows === 0) {
    return `还下不了结论：${version || "当前规则"}还没有拆单累计的提醒。`;
  }
  const e = g.excess;
  const waiting = g.rows - g.settled;
  const unchecked =
    g.unchecked <= 0
      ? ""
      : g.unchecked >= waiting
        ? "（都还没查过）"
        : `（其中 ${count(g.unchecked)} 条还没查过）`;
  const waitText =
    waiting > 0 ? `，还在等 ${count(waiting)} 条结算${unchecked}` : "";
  if (e.verdict === "none") {
    return `还下不了结论：${version}还没有分出输赢的提醒${waitText}；建仓层怎么并先不定。`;
  }
  if (
    e.verdict === "insufficient" ||
    e.expected == null ||
    e.excess == null ||
    e.excessRate == null
  ) {
    return `样本不足，还下不了结论：${version}分出输赢的只有 ${count(e.n)} 条${waitText}，至少要 ${r.rules.minSample} 条；建仓层怎么并先不定。`;
  }
  const sd = e.z != null ? `，${oneDecimal(Math.abs(e.z))} 个标准差` : "";
  const facts =
    `${version}分出输赢的 ${count(e.n)} 条（${count(g.hit.markets)} 个市场）中了 ${count(e.hits)} 条，` +
    `按提醒时的价格市场预期中 ${oneDecimal(e.expected)} 条，${excessCountText(e.excess)}` +
    `（${ppText(e.excessRate) ?? "—"}${sd}）`;
  if (e.verdict === "beyond" && e.excess > 0) {
    return `有超额：${facts}，超出运气范围，样本够下结论；按计划，建仓层并进拆单累计。`;
  }
  if (e.verdict === "beyond") {
    return `没有超额，跑输市场预期：${facts}，超出运气范围，样本够下结论；按计划，建仓层只做展示。`;
  }
  const need =
    e.sd != null
      ? `，要多中 ${oneDecimal(r.rules.significanceSd * e.sd)} 条以上才算超出`
      : "";
  return `看不出超额：${facts}，还在运气范围内${need}；按计划，建仓层先只做展示，样本再多些可以再看。`;
}

/**
 * 建仓层并进来的那些（开关 buildAccum 打开后才有）单写一句：当前规则版本的全部档有没有超额。
 * 不下「并不并」的结论，开关怎么翻看上面那句。
 */
export function buildAccumEvalLine(r: AccumEvalReport): string {
  const g = currentTotal(r);
  if (g == null || g.rows === 0) return "建仓层并进来的：还没有。";
  const e = g.excess;
  const head = `建仓层并进来的 ${count(g.rows)} 条`;
  if (
    e.verdict === "none" ||
    e.verdict === "insufficient" ||
    e.expected == null ||
    e.excess == null ||
    e.excessRate == null
  ) {
    return `${head}：分出输赢的 ${count(e.n)} 条，样本不足（至少 ${r.rules.minSample} 条），还看不出超额。`;
  }
  const sd = e.z != null ? `，${oneDecimal(Math.abs(e.z))} 个标准差` : "";
  const range = e.verdict === "beyond" ? "超出运气范围" : "在运气范围内";
  return `${head}：分出输赢的 ${count(e.n)} 条中了 ${count(e.hits)} 条，按提醒时的价格市场预期中 ${oneDecimal(e.expected)} 条，${excessCountText(e.excess)}（${ppText(e.excessRate) ?? "—"}${sd}），${range}。`;
}

import type {
  GroupCell,
  HoldingsValidationReport,
  HorizonKey,
  ValidationRun,
  Verdict,
} from "../../lib/holdingsValidation";

// 「持仓信号验证」卡的纯展示逻辑(与渲染分开,才测得动 —— walkforwardView 同一纪律)。
// 读数一律是概率点(1 点 = 每份额 0.01 美元),正负号用真减号。

/** 概率点,带正负号:0.0123 → +1.23。 */
export const pts = (v: number): string =>
  `${v >= 0 ? "+" : "−"}${Math.abs(v * 100).toFixed(2)}`;

export const HORIZON_LABEL: Record<HorizonKey, string> = {
  "1d": "1 天后卖",
  "3d": "3 天后卖",
  "7d": "7 天后卖",
  settle: "持有到结算",
};

export const VERDICT_LABEL: Record<Verdict, string> = {
  insufficient: "样本不足",
  above: "区间在 0 以上",
  includes: "区间含 0",
  below: "区间在 0 以下",
};

/** 「+1.20 [−0.40, +2.80]」;没有读数 → null(由调用方画灰色的 —)。 */
export function intervalText(c: Pick<GroupCell, "point" | "lo" | "hi">) {
  if (c.point == null) return null;
  if (c.lo == null || c.hi == null) return `${pts(c.point)}（区间估不出）`;
  return `${pts(c.point)} [${pts(c.lo)}, ${pts(c.hi)}]`;
}

/** 卡顶那句话:判定档(持有到结算)的结论,照事先定好的规则说。 */
export function headline(r: HoldingsValidationReport): string {
  const p = r.primary;
  const waiting = p.waiting > 0 ? `还有 ${p.waiting} 个事件在等结算。` : "";
  if (p.verdict === "insufficient") {
    return (
      `持有到结算：已结算、能算的 ${p.n} 个事件，${p.markets} 个市场，` +
      `不到 ${r.rules.minMarkets} 个市场，先不下结论。${waiting}`
    );
  }
  const head =
    `持有到结算：扣费后平均 ${pts(p.point ?? 0)} 点，95% 区间 ` +
    `[${pts(p.lo ?? 0)}, ${pts(p.hi ?? 0)}]，${p.n} 个事件、${p.markets} 个市场。`;
  const rule =
    p.verdict === "above"
      ? "区间在 0 以上：按事先定的规则，可以考虑让持仓榜发信号。"
      : p.verdict === "below"
        ? "区间在 0 以下：跟着买是亏的，不发。"
        : "区间含 0：继续只展示，存档照攒。";
  return `${head}${rule}${waiting}`;
}

const ago = (sec: number): string => {
  if (sec < 90) return "刚刚";
  if (sec < 5400) return `${Math.round(sec / 60)} 分钟前`;
  if (sec < 172_800) return `${Math.round(sec / 3600)} 小时前`;
  return `${Math.round(sec / 86_400)} 天前`;
};

/** 上一轮补数的情况。 */
export function runLine(run: ValidationRun | null, nowSec: number): string {
  if (run == null) {
    return "引擎还没跑过验证：每小时一轮，引擎启动后约 4 分钟跑第一轮。";
  }
  return (
    `上一轮 ${ago(Math.max(0, nowSec - run.finishedAt))}：新事件 ${run.newEvents} 个，` +
    `查市场 ${run.metaFound}/${run.metaAsked}，取价格史 ${run.seriesFetched} 条` +
    (run.seriesFailed > 0 ? `，失败 ${run.seriesFailed} 条` : "") +
    (run.seriesBacklog > 0 ? `，还有 ${run.seriesBacklog} 条到期没取` : "") +
    "。"
  );
}

/** 上一轮超过 3 小时(三轮)没跑:引擎多半停了,报告停在旧的读数上。 */
export const STALE_RUN_SEC = 3 * 3600;
export function runStale(run: ValidationRun | null, nowSec: number): boolean {
  return run != null && nowSec - run.finishedAt > STALE_RUN_SEC;
}

/** 存档覆盖与起始日。 */
export function coverageLine(r: HoldingsValidationReport): string {
  const a = r.archive;
  if (a.firstDay == null) {
    return "按天存档还是空的：持仓快照跑满一天后才有第一天的存档。";
  }
  const missing =
    a.missingCount > 0
      ? `，中间整天没有存档的 ${a.missingCount} 天（${a.missingDays.join("、")}${
          a.missingCount > a.missingDays.length ? "…" : ""
        }）`
      : "";
  return (
    `存档 ${a.firstDay} 至 ${a.lastDay}，共 ${a.days} 天${missing}。` +
    (r.startDay != null
      ? `起始日 ${r.startDay} 就有的 ${r.counts.censored} 个边不算事件（不知道它们哪天凑齐的）。`
      : "")
  );
}

/** 事件的来源与缺口。 */
export function countsLine(r: HoldingsValidationReport): string {
  const c = r.counts;
  return (
    `事件 ${c.events} 个（前一天没有存档的 ${c.gapBefore} 个），已结算 ${c.resolved} 个。` +
    `入场价：价格史 ${c.entryClob}、快照现价 ${c.entrySnapshot}、没有价格 ${c.entryNone}、` +
    `还没取 ${c.entryPending}。费率：免费 ${c.feeOff}、已知 ${c.feeKnown}、` +
    `不知道 ${c.feeUnknown}、市场还没查到 ${c.metaPending}。`
  );
}

/** 价格读数:0.4321 → 0.432;null → null(调用方画 —)。 */
export const priceText = (v: number | null): string | null =>
  v == null ? null : v.toFixed(3);

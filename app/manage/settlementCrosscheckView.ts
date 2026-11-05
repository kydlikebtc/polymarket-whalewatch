import type {
  Bucket,
  CrosscheckReport,
  CrosscheckRun,
  MarketLine,
  ResState,
  SourceStanding,
  TokState,
  VerdictKey,
} from "../../lib/settlementCrosscheck";

// 「结算口径核对」卡的纯展示逻辑(与渲染分开,才测得动 —— holdingsValidationView
// 同一纪律)。

export const BUCKET_ORDER: Bucket[] = [
  "agree",
  "mismatch",
  "unresolved",
  "missing",
  "unreadable",
  "error",
  "unchecked",
  "local_mixed",
  "local_unreadable",
];

export const BUCKET_LABEL: Record<Bucket, string> = {
  agree: "三边一致",
  mismatch: "结果不一致",
  unresolved: "v2 还没结",
  missing: "v2 查不到",
  unreadable: "v2 读不出结果",
  error: "上游没问到",
  unchecked: "还没核对",
  local_mixed: "本站自己前后不一",
  local_unreadable: "本站读不出结果",
};

export const BUCKET_HINT: Record<Bucket, string> = {
  agree: "两个接口都结了，结果和本站一样",
  mismatch: "至少一个接口结了、结果和本站不一样",
  unresolved: "至少一个接口还在提议、质疑或争议中",
  missing: "至少一个接口没有这个市场的记录",
  unreadable: "接口说结了，但结算价或 payouts 读不出谁赢",
  error: "最近一次两边都没问到，1 小时后重试",
  unchecked: "引擎还没轮到它",
  local_mixed: "本站几条记录给出不同的结果，不拿去比",
  local_unreadable: "本站的记录一条都读不出谁赢，不拿去比",
};

export const STANDING_ORDER: SourceStanding[] = [
  "agree",
  "differ",
  "unresolved",
  "missing",
  "unreadable",
  "error",
];

export const STANDING_LABEL: Record<SourceStanding, string> = {
  agree: "一致",
  differ: "不一致",
  unresolved: "还没结",
  missing: "查不到",
  unreadable: "读不出",
  error: "没问到",
};

export const RES_PHASE_LABEL: Record<ResState, string> = {
  pending: "还没提议",
  proposed: "提议中",
  challenged: "被质疑",
  disputed: "争议中",
  resolved: "已结算",
  unknown: "看不懂的状态",
  missing: "查不到",
};

export const TOK_STATE_LABEL: Record<TokState, string> = {
  resolved: "已结算",
  unresolved: "还没结",
  missing: "查不到",
};

/** 「Yes 赢」「五五开」;没有结果是 null(调用方画 —)。 */
export function verdictText(
  v: VerdictKey | null,
  labels: MarketLine["labels"],
): string | null {
  if (v == null) return null;
  if (v === "split") return "五五开";
  if (v === "other") return "读不出";
  const i = v === "0" ? 0 : 1;
  const name = labels[i];
  return name != null ? `${name} 赢` : `第 ${i + 1} 个结果赢`;
}

/** 本站这一边:一个结果,或者几条记录各说各的。 */
export function localText(l: MarketLine): string {
  if (l.local != null) return verdictText(l.local, l.labels) ?? "—";
  const parts = l.localVerdicts.map((v) => verdictText(v, l.labels) ?? "—");
  if (l.localUnreadable > 0) parts.push(`${l.localUnreadable} 条读不出`);
  return parts.join(" / ");
}

/** 一个接口那一格:和本站的关系 + 它自己说的结果。 */
export function sourceText(
  standing: SourceStanding | null,
  verdict: VerdictKey | null,
  labels: MarketLine["labels"],
): string {
  if (standing == null) return "—";
  const v = verdictText(verdict, labels);
  if (standing === "agree" || standing === "differ") {
    return `${STANDING_LABEL[standing]}（${v ?? "—"}）`;
  }
  return STANDING_LABEL[standing];
}

/**
 * 没拿去和本站比的市场(本站还没结、或本站自己对不上):只说这个接口自己的状态,
 * 结了再带上它说的结果。没问过是 null。
 */
export function resStateText(l: MarketLine): string | null {
  if (l.resPhase == null) return null;
  const v =
    l.resPhase === "resolved" ? verdictText(l.resVerdict, l.labels) : null;
  return v == null ? RES_PHASE_LABEL[l.resPhase] : `已结算（${v}）`;
}

export function tokStateText(l: MarketLine): string | null {
  if (l.tokState == null) return null;
  const v =
    l.tokState === "resolved" ? verdictText(l.tokVerdict, l.labels) : null;
  return v == null ? TOK_STATE_LABEL[l.tokState] : `已结算（${v}）`;
}

/** 0x 开头的 66 位 condition id 太长,表里只放头尾,全文放 title。 */
export const shortCid = (c: string): string =>
  c.length > 20 ? `${c.slice(0, 10)}…${c.slice(-6)}` : c;

/** 秒数 → 「44 秒」「12 分钟」「3.2 小时」「2.1 天」。 */
export function durationText(sec: number): string {
  const s = Math.abs(sec);
  if (s < 90) return `${Math.round(s)} 秒`;
  if (s < 5400) return `${Math.round(s / 60)} 分钟`;
  if (s < 172_800) return `${(s / 3600).toFixed(1)} 小时`;
  return `${(s / 86_400).toFixed(1)} 天`;
}

/** 时间差:正数是本站晚,负数是本站早。 */
export function lagText(sec: number | null): string | null {
  if (sec == null) return null;
  return sec < 0 ? `早 ${durationText(sec)}` : `晚 ${durationText(sec)}`;
}

/** 已经拿去和 v2 比的市场(本站结果读得出、引擎问过的)。 */
export function comparedCount(r: CrosscheckReport): number {
  const b = r.buckets;
  return (
    b.agree + b.mismatch + b.unresolved + b.missing + b.unreadable + b.error
  );
}

/** 卡顶那句话。 */
export function headline(r: CrosscheckReport): string {
  const p = r.population;
  if (p.settledMarkets === 0) {
    return "本站还没有结算过的信号或告警成绩，没有可比的。";
  }
  const comparable =
    p.settledMarkets - r.buckets.local_mixed - r.buckets.local_unreadable;
  const compared = comparedCount(r);
  if (compared === 0) {
    return (
      `本站结算过 ${p.settledMarkets} 个市场，还没核对到：引擎每 ${r.rules.tickMin} 分钟` +
      `核对 ${r.rules.perRound} 个，先核对还有已公开信号在等结算的、再核对结算过信号的、最后是只有告警的。`
    );
  }
  const b = r.buckets;
  const mismatch =
    b.mismatch === 0
      ? "结果不一致的目前是 0"
      : `结果不一致的 ${b.mismatch} 个，逐条列在下面`;
  const rest = [
    b.unresolved > 0 ? `v2 还没结的 ${b.unresolved} 个` : null,
    b.missing + b.unreadable > 0
      ? `v2 查不到或读不出的 ${b.missing + b.unreadable} 个`
      : null,
    b.error > 0 ? `上游没问到的 ${b.error} 个` : null,
  ].filter((x): x is string => x != null);
  return (
    `已核对 ${compared}/${comparable} 个本站结算过的市场：三边一致 ${b.agree} 个，${mismatch}` +
    (rest.length > 0 ? `；${rest.join("，")}` : "") +
    "。"
  );
}

/** 范围那一行。 */
export function populationLine(r: CrosscheckReport): string {
  const p = r.population;
  return (
    `范围：本站结算过的 ${p.settledMarkets} 个市场（策略信号 ${p.settledSignals} 条，其中已公开 ` +
    `${p.publishedSettled} 条；告警成绩 ${p.settledAlerts} 条），另有 ${p.openMarkets} 个市场还有没结算的信号。` +
    `下面每张清单最多列 ${r.rules.listLimit} 个，已公开的信号多的在前（下载的 JSON 也一样）。`
  );
}

/** 时间差那一行。 */
export function lagLine(r: CrosscheckReport): string {
  const l = r.lag;
  if (l.n === 0) {
    return "时间差：还没有能算的市场（要 resolutions 结果一致、本站又有信号的结算时刻；告警不记结算时刻）。";
  }
  return (
    `时间差（本站结算 − v2 链上结算，${l.n} 个市场）：中位数${lagText(l.medianSec)}，` +
    `90% 分位${lagText(l.p90Sec)}，最多${lagText(l.maxSec)}；本站反而更早的 ${l.localFirst} 个，` +
    `晚了 ${Math.round(r.rules.slowLagSec / 3600)} 小时以上的 ${l.slow} 个。`
  );
}

/** v2 先结了、本站还在等的那一行。 */
export function aheadLine(r: CrosscheckReport): string {
  const open = r.population.openMarkets;
  if (open === 0) return "本站没有还在等结算的信号。";
  if (r.aheadCount === 0) {
    return `本站还在等结算的 ${open} 个市场，v2 也都还没结（或还没核对到）。`;
  }
  return (
    `本站还在等结算的 ${open} 个市场里，v2 已经结了 ${r.aheadCount} 个：` +
    "多半是 gamma 还没关盘，或本站的 gamma 缓存还没过期（一小时）。"
  );
}

const ago = (sec: number): string => {
  if (sec < 90) return "刚刚";
  if (sec < 5400) return `${Math.round(sec / 60)} 分钟前`;
  if (sec < 172_800) return `${Math.round(sec / 3600)} 小时前`;
  return `${Math.round(sec / 86_400)} 天前`;
};

/** 上一轮核对的情况。 */
export function runLine(run: CrosscheckRun | null, nowSec: number): string {
  if (run == null) {
    return "引擎还没跑过核对：每 10 分钟一轮，引擎启动后约 5 分钟跑第一轮。";
  }
  return (
    `上一轮 ${ago(Math.max(0, nowSec - run.finishedAt))}：范围里 ${run.population} 个市场，` +
    `到点 ${run.due} 个，问了 ${run.checked} 个` +
    (run.failed > 0 ? `，其中 ${run.failed} 个有一边没问到` : "") +
    (run.due > run.checked ? `，还有 ${run.due - run.checked} 个排着` : "") +
    "。"
  );
}

/** 上一轮超过 30 分钟(三轮)没跑:引擎多半停了,报告停在旧的读数上。 */
export const STALE_RUN_SEC = 30 * 60;
export function runStale(run: CrosscheckRun | null, nowSec: number): boolean {
  return run != null && nowSec - run.finishedAt > STALE_RUN_SEC;
}

/** token 的两个结算价:「1 / 0」。 */
export function tokenPricesText(l: MarketLine): string | null {
  if (l.tokPrices == null) return null;
  const f = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(3));
  return `${f(l.tokPrices[0])} / ${f(l.tokPrices[1])}`;
}

/** 这个市场上本站的记录:「信号 3（公开 2）· 告警 5」。 */
export function recordsText(l: MarketLine): string {
  const parts: string[] = [];
  if (l.settledSignals > 0) {
    parts.push(`信号 ${l.settledSignals}（公开 ${l.publishedSettled}）`);
  }
  if (l.openSignals > 0) {
    parts.push(`没结的信号 ${l.openSignals}（公开 ${l.publishedOpen}）`);
  }
  if (l.settledAlerts > 0) parts.push(`告警 ${l.settledAlerts}`);
  return parts.length > 0 ? parts.join(" · ") : "—";
}

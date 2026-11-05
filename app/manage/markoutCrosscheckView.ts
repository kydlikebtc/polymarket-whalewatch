import type {
  DiffStats,
  HitTally,
  MarkBucket,
  MarkKey,
  MarkLine,
  MarkoutReport,
  MarkoutRun,
  Verdict,
} from "../../lib/markoutCrosscheck";

// 「markout 价格源核对」卡的纯展示逻辑(与渲染分开,才测得动 —— settlementCrosscheckView
// 同一纪律)。只从 lib 拿类型:那边连着取价和存表的代码,不进客户端包;下面两份顺序表由
// 测试对着 lib 的那两份校验。

export const MARK_ORDER: MarkKey[] = [
  "10m",
  "1h",
  "24h",
  "formation",
  "30m",
  "2h",
];

export const MARK_LABEL: Record<MarkKey, string> = {
  "10m": "告警 · 10 分钟",
  "1h": "告警 · 1 小时",
  "24h": "告警 · 24 小时",
  formation: "跟单 · 形成价",
  "30m": "跟单 · 形成后 30 分钟",
  "2h": "跟单 · 形成后 2 小时",
};

/** 清单里用的短名(前面已经写了是告警还是跟单仓)。 */
export const MARK_SHORT: Record<MarkKey, string> = {
  "10m": "10 分钟",
  "1h": "1 小时",
  "24h": "24 小时",
  formation: "形成价",
  "30m": "形成后 30 分钟",
  "2h": "形成后 2 小时",
};

/** 按格数那张表的列名(上面一行表头已经分了告警成绩、跟单仓)。 */
export const MARK_COLUMN: Record<MarkKey, string> = {
  "10m": "10 分钟",
  "1h": "1 小时",
  "24h": "24 小时",
  formation: "形成价",
  "30m": "30 分钟",
  "2h": "2 小时",
};

/** 两段价格区间的名字:形成价只看以前的点。 */
export const nearLabel = (m: MarkKey): string =>
  m === "formation" ? "此前 10 分钟" : "前后 5 分钟";
export const winLabel = (m: MarkKey): string =>
  m === "formation" ? "此前 30 分钟" : "前后 30 分钟";

export const BUCKET_ORDER: MarkBucket[] = [
  "agree",
  "grid",
  "timing",
  "differ",
  "v2_empty",
  "gap_v2_has",
  "gap_both",
  "error",
  "unchecked",
  "too_old",
];

export const BUCKET_LABEL: Record<MarkBucket, string> = {
  agree: "一致",
  grid: "网格差",
  timing: "时点差",
  differ: "对不上",
  v2_empty: "v2 没数据",
  gap_v2_has: "本站没取到、v2 有",
  gap_both: "两边都没有",
  error: "v2 没问到",
  unchecked: "还没核对",
  too_old: "超出 v2 保留期",
};

export const BUCKET_HINT: Record<MarkBucket, string> = {
  agree: "两边差不到半分",
  grid: "差半分以上，但本站的值在 v2 目标时刻前后 5 分钟的价格区间里（CLOB 约 10 分钟一根）",
  timing:
    "在 v2 前后 30 分钟的价格区间里、不在前后 5 分钟里（CLOB 那边点稀，取到了更远的点）",
  differ: "v2 在整个窗口里都没到过本站这个价",
  v2_empty: "本站有值，v2 窗口里一个点都没有",
  gap_v2_has: "问过 CLOB、窗口里没有点，v2 补得上",
  gap_both: "CLOB 和 v2 的窗口里都没有点",
  error: "最近一次没问到，1 小时后重试，问满 4 次不再问",
  unchecked: "窗口还没收齐，或引擎还没轮到它",
  too_old: "没赶在 v2 的 1 分钟数据过期（约 7 天）前核对，核对不了",
};

/** 拿去比了的格(两边都有值)。 */
const COMPARED: MarkBucket[] = ["agree", "grid", "timing", "differ"];
/** 问到了的格(不管两边有没有值)。 */
const CHECKED: MarkBucket[] = [
  ...COMPARED,
  "v2_empty",
  "gap_v2_has",
  "gap_both",
];

export const VERDICT_LABEL: Record<Verdict, string> = {
  hit: "命中",
  miss: "落空",
  push: "平推",
  up: "涨",
  flat: "平",
  down: "跌",
};

const TYPE_NAME: Record<string, string> = {
  large: "大额成交",
  smart: "聪明钱",
  consensus: "聪明钱共识",
  cohort: "同批新钱包",
};

/** 价格 → 「53.4¢」;没有是 null(调用方画 —)。 */
export function priceText(p: number | null): string | null {
  if (p == null) return null;
  return `${(p * 100).toFixed(1).replace(/\.0$/, "")}¢`;
}

/** 价差 → 「+0.7¢」「−1.2¢」「0¢」。 */
export function diffText(d: number | null): string | null {
  if (d == null) return null;
  const c = Math.round(d * 1000) / 10;
  if (c === 0) return "0¢";
  return `${c > 0 ? "+" : "−"}${Math.abs(c).toFixed(1).replace(/\.0$/, "")}¢`;
}

/** 不带符号的差 → 「0.7¢」。 */
export function absCentsText(d: number | null): string | null {
  if (d == null) return null;
  return `${(Math.round(Math.abs(d) * 1000) / 10).toFixed(1).replace(/\.0$/, "")}¢`;
}

/** 价格区间 → 「52¢–53.5¢」,两头一样只写一个。 */
export function rangeText(lo: number | null, hi: number | null): string | null {
  if (lo == null || hi == null) return null;
  const a = priceText(lo) as string;
  const b = priceText(hi) as string;
  return a === b ? a : `${a}–${b}`;
}

/** v2 取到的点离目标时刻多远:「正点」「早 1 分钟」「晚 2 分钟」。 */
export function offsetText(
  v2Ts: number | null,
  targetTs: number,
): string | null {
  if (v2Ts == null) return null;
  const d = v2Ts - targetTs;
  const m = Math.round(Math.abs(d) / 60);
  if (m === 0) return "正点";
  return d < 0 ? `早 ${m} 分钟` : `晚 ${m} 分钟`;
}

/** 这条读数是谁的:「告警 #12 · 大额成交 · 买 @ 50¢」「跟单仓 #3」。 */
export function itemText(l: MarkLine): string {
  if (l.kind === "position") return `跟单仓 #${l.refId}`;
  const parts = [`告警 #${l.refId}`];
  if (l.type) parts.push(TYPE_NAME[l.type] ?? l.type);
  const entry = priceText(l.entry);
  parts.push(`${l.side === "SELL" ? "卖" : "买"}${entry ? ` @ ${entry}` : ""}`);
  return parts.join(" · ");
}

/** 判定那一格:变了写「命中 → 落空」,没变或没有判定写格名。 */
export function verdictText(l: MarkLine): string {
  if (l.verdictStored != null && l.verdictV2 != null) {
    if (l.verdictStored !== l.verdictV2) {
      return `${VERDICT_LABEL[l.verdictStored]} → ${VERDICT_LABEL[l.verdictV2]}`;
    }
    return `${BUCKET_LABEL[l.bucket]}（都是${VERDICT_LABEL[l.verdictStored]}）`;
  }
  return BUCKET_LABEL[l.bucket];
}

const sumBuckets = (r: MarkoutReport, which: MarkBucket[]): number =>
  MARK_ORDER.reduce(
    (s, m) => s + which.reduce((t, b) => t + r.buckets[m][b], 0),
    0,
  );

export const bucketTotal = (r: MarkoutReport, b: MarkBucket): number =>
  sumBuckets(r, [b]);

/** 问到了的读数(不管两边有没有值)。 */
export const checkedCount = (r: MarkoutReport): number =>
  sumBuckets(r, CHECKED);
/** 两边都有值、拿去比了的读数。 */
export const comparedCount = (r: MarkoutReport): number =>
  sumBuckets(r, COMPARED);

const pct = (n: number, d: number): string =>
  d === 0 ? "—" : `${((n / d) * 100).toFixed(1).replace(/\.0$/, "")}%`;

/** 卡顶那句话。 */
export function headline(r: MarkoutReport): string {
  const p = r.population;
  const total = p.alertMarks + p.alertGaps + p.positionMarks;
  if (total === 0) {
    return "最近 90 天本站还没有发布过 markout 读数，没有可比的。";
  }
  const checked = checkedCount(r);
  if (checked === 0) {
    return (
      `最近 90 天本站发布过 ${total} 个 markout 读数，还没核对到：引擎每 ${r.rules.tickMin} 分钟` +
      `核对 ${r.rules.perRound} 条（跟单仓在前，新的在前），窗口收齐再过 5 分钟才问。`
    );
  }
  const compared = comparedCount(r);
  const agree = bucketTotal(r, "agree");
  const explained = bucketTotal(r, "grid") + bucketTotal(r, "timing");
  const differ = bucketTotal(r, "differ");
  const v2Empty = bucketTotal(r, "v2_empty");
  const gap = bucketTotal(r, "gap_v2_has");
  const rest = [
    v2Empty > 0 ? `v2 没数据的 ${v2Empty} 个` : null,
    gap > 0 ? `本站没取到、v2 补得上的 ${gap} 个` : null,
  ].filter((x): x is string => x != null);
  const c = r.verdictChangeCount;
  return (
    `已核对 ${checked}/${total} 个 markout 读数：两边都有值的 ${compared} 个里，差不到半分的 ${agree} 个` +
    `（${pct(agree, compared)}），网格或时点能解释的 ${explained} 个，` +
    (differ === 0
      ? "对不上的目前是 0"
      : `对不上的 ${differ} 个，逐条列在下面`) +
    (rest.length > 0 ? `；${rest.join("，")}` : "") +
    `。按 v2 重算，告警的方向判定会变的 ${c.alerts} 个，跟单仓 2 小时 markout 的涨跌会变的 ${c.positions} 个。`
  );
}

/** 范围那一行。 */
export function populationLine(r: MarkoutReport): string {
  const p = r.population;
  const old = bucketTotal(r, "too_old");
  return (
    `范围：最近 90 天，告警 ${p.alerts} 条（存了价的读数 ${p.alertMarks} 个，问过 CLOB 没取到的 ${p.alertGaps} 个），` +
    `跟单仓 ${p.positions} 个（读数 ${p.positionMarks} 个）` +
    (old > 0
      ? `；其中 ${old} 个没赶在 v2 的 1 分钟数据过期前核对（多半是这项核对上线前的），核对不了`
      : "") +
    `。下面每张清单最多列 ${r.rules.listLimit} 个（下载的 JSON 也一样）。`
  );
}

/** 「54.2%（13/24）」;一条都没有是「—」。 */
export function hitRateText(t: HitTally): string {
  if (t.total === 0) return "—";
  return `${pct(t.hits, t.total)}（${t.hits}/${t.total}）`;
}

/** 跟单仓的两行:延迟成本、形成后 2 小时 markout。 */
export function followLines(r: MarkoutReport): [string, string] {
  const d = r.follow.delay;
  const m = r.follow.markout2h;
  return [
    d.n === 0
      ? "跟单仓延迟成本：还没有两边都有形成价的仓位。"
      : `跟单仓延迟成本（进场价 − 形成价，${d.n} 个仓位）：本站平均 ${diffText(d.stored)}，按 v2 ${diffText(d.v2)}。`,
    m.n === 0
      ? "形成后 2 小时 markout：还没有两边都齐的仓位。"
      : `形成后 2 小时 markout（${m.n} 个仓位）：本站平均 ${diffText(m.stored)}，按 v2 ${diffText(m.v2)}；` +
        `按 /follow 的 ±0.5 分死区，涨跌会变的 ${m.toneChanges} 个。`,
  ];
}

/** 差多少那张表的一行:中位数、90% 分位、最多、平均偏向。 */
export function diffCells(d: DiffStats): {
  median: string | null;
  p90: string | null;
  max: string | null;
  bias: string | null;
} {
  return {
    median: absCentsText(d.medianAbs),
    p90: absCentsText(d.p90Abs),
    max: absCentsText(d.maxAbs),
    bias: diffText(d.meanSigned),
  };
}

const ago = (sec: number): string => {
  if (sec < 90) return "刚刚";
  if (sec < 5400) return `${Math.round(sec / 60)} 分钟前`;
  if (sec < 172_800) return `${Math.round(sec / 3600)} 小时前`;
  return `${Math.round(sec / 86_400)} 天前`;
};

/** 上一轮核对的情况。 */
export function runLine(run: MarkoutRun | null, nowSec: number): string {
  if (run == null) {
    return "引擎还没跑过核对：每 10 分钟一轮，引擎启动后约 6 分钟跑第一轮。";
  }
  return (
    `上一轮 ${ago(Math.max(0, nowSec - run.finishedAt))}：范围里 ${run.population} 条，` +
    `到点 ${run.due} 条，问了 ${run.checked} 条（${run.requests} 个窗口）` +
    (run.failed > 0 ? `，其中 ${run.failed} 个窗口没问到` : "") +
    (run.due > run.checked ? `，还有 ${run.due - run.checked} 条排着` : "") +
    "。"
  );
}

/** 上一轮超过 30 分钟(三轮)没跑:引擎多半停了,报告停在旧的读数上。 */
export const STALE_RUN_SEC = 30 * 60;
export function runStale(run: MarkoutRun | null, nowSec: number): boolean {
  return run != null && nowSec - run.finishedAt > STALE_RUN_SEC;
}

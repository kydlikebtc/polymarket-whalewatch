import type {
  FollowReport,
  FollowSide,
  FollowTierReading,
  RetentionKey,
  RetentionReading,
} from "../../lib/orders/followReport";
import { count, pct, tookText, utcStamp } from "./orderCalibrationView";

// 「合单校准」分区「可跟性」卡片的纯展示逻辑（和渲染分开，才测得动）。读数照报告给；
// 报告里的 null 由调用方画成灰色的「—」，不当 0。

/** 窗口里一条买入的大额提醒都没有：卡片只写这句话，不画一表的 0。 */
export const isEmptyFollow = (r: FollowReport): boolean => r.ledger.rows === 0;

export function followEmptyText(r: FollowReport): string {
  return `还没有数据：近 ${r.window.days} 天的账本里没有买入的大额提醒。告警引擎记下大额成交、结果回填循环取到价格之后，这里才有读数。`;
}

/** 账本概况那一行。 */
export function followLedgerText(r: FollowReport): string {
  const l = r.ledger;
  const skipped =
    l.skipped > 0 ? `另有 ${count(l.skipped)} 行缺字段，没算进来。` : "";
  const took = r.elapsedMs != null ? `这次算了 ${tookText(r.elapsedMs)}。` : "";
  return (
    `近 ${r.window.days} 天买入的大额提醒 ${count(l.rows)} 条，已结算 ${count(l.settled)} 条，` +
    `落在 ${count(l.markets)} 个市场。${skipped}${took}`
  );
}

/** 延迟：「晚 1 分钟」「晚 1 小时」；鲸鱼成交价那一档写「鲸鱼成交价」。 */
export function tierLabel(
  t: Pick<FollowTierReading, "key" | "delaySec">,
): string {
  if (t.key === "whale") return "鲸鱼成交价";
  if (t.delaySec % 3_600 === 0) return `晚 ${t.delaySec / 3_600} 小时`;
  return `晚 ${t.delaySec / 60} 分钟`;
}

/**
 * 「有价格的提醒」那一格：条数；有价格但那一刻市场已经停止交易、这一档不算的，另起一行。
 */
export function pricedLines(
  t: Pick<FollowTierReading, "priced" | "afterClose">,
): string[] {
  return [
    `${count(t.priced)} 条`,
    ...(t.afterClose > 0 ? [`另有 ${count(t.afterClose)} 条已收盘`] : []),
  ];
}

/** 这一档的价格从哪来（延迟那一格的第二行）。 */
export function tierSourceText(t: FollowTierReading, r: FollowReport): string {
  if (t.source === "whale") return "鲸鱼自己的成交价";
  if (t.source === "mark") return "十分钟档，取最近的点";
  return r.minuteSince == null
    ? "一分钟档，还没加列"
    : `一分钟档，${utcStamp(r.minuteSince)} UTC 起的提醒`;
}

/** 带符号的百分比：0.082 →「+8.2%」，−0.031 →「−3.1%」；null → null。 */
export function signedPct(v: number | null): string | null {
  if (v == null || !Number.isFinite(v)) return null;
  const s = `${(Math.abs(v) * 100).toFixed(1)}%`;
  if (s === "0.0%") return s;
  return v > 0 ? `+${s}` : `−${s}`;
}

/** 两个回报之差，写成百分点：「−1.9 个百分点」「+0.4 个百分点」「持平」。 */
export function ppText(delta: number | null): string | null {
  if (delta == null || !Number.isFinite(delta)) return null;
  const s = (Math.abs(delta) * 100).toFixed(1);
  if (s === "0.0") return "持平";
  return `${delta > 0 ? "+" : "−"}${s} 个百分点`;
}

/**
 * 命中率格子：第一行是读数，下面每行一件事（表格不折行，所以拆短）。分出输赢的不到门槛写
 * 「样本不足」（报告在这时不给命中率），一个都没有写「还没有结算的」；还在等的另起一行。
 */
export function followHitLines(
  side: FollowSide,
  minSample: number,
): { main: string; lines: string[] } {
  const h = side.hit;
  const waiting = h.pending > 0 ? [`还在等 ${count(h.pending)} 条`] : [];
  if (h.n === 0) return { main: "还没有结算的", lines: waiting };
  const sample = `${count(h.n)} 条 · ${count(h.markets)} 个市场`;
  if (h.n < minSample || h.rate == null) {
    return { main: "样本不足", lines: [`分出输赢的 ${sample}`, ...waiting] };
  }
  const band =
    h.lo != null && h.hi != null ? [`区间 ${pct(h.lo)}–${pct(h.hi)}`] : [];
  return { main: pct(h.rate) ?? "—", lines: [sample, ...band, ...waiting] };
}

/** 一档的命中率格子：这一档一条价格都没有时写「还没有价格」，不说「还没有结算的」。 */
export function tierHitLines(
  t: FollowTierReading,
  minSample: number,
): { main: string; lines: string[] } {
  if (t.priced === 0) return { main: "还没有价格", lines: [] };
  return followHitLines(t.atTier, minSample);
}

/** 回报格子：平均回报；样本不足或者没有已结算的是 null（画成「—」）。 */
export function followRetText(side: FollowSide): string | null {
  return signedPct(side.ret.mean);
}

/** 「同一批按鲸鱼价」那一格：回报一行，命中率一行。鲸鱼价那一档没有这一格。 */
export function wholeBatchLines(t: FollowTierReading): string[] | null {
  if (t.atWhale == null) return null;
  const ret = signedPct(t.atWhale.ret.mean);
  const hit = pct(t.atWhale.hit.rate);
  if (ret == null && hit == null) return null;
  return [`回报 ${ret ?? "—"}`, `命中 ${hit ?? "—"}`];
}

/** 晚跟的代价：这一档的平均回报减去同一批按鲸鱼价的。 */
export function delayCost(t: FollowTierReading): number | null {
  const a = t.atTier.ret.mean;
  const b = t.atWhale?.ret.mean ?? null;
  return a == null || b == null ? null : a - b;
}

const GROUP_LABELS: Record<RetentionKey, string> = {
  ge90: "不低于 90%",
  "70to90": "70% 到 90%",
  "50to70": "50% 到 70%",
  lt50: "低于 50%（已跑远）",
};

/** 保留率分组的列名；低于 50% 那组就是合单推送里会标「已跑远」的。 */
export function retentionGroupLabel(key: RetentionKey): string {
  return GROUP_LABELS[key];
}

/**
 * 保留率分组的格子：第一行是占比，下面是条数和这一组按晚跟价买入的命中率、回报
 * （分出输赢的不到门槛写「样本不足」）。这一档一行都没有是 null。
 */
export function retentionLines(
  g: RetentionReading,
  minSample: number,
): string[] | null {
  if (g.share == null) return null;
  const head = [pct(g.share) ?? "—", `${count(g.rows)} 条`];
  const h = g.atTier.hit;
  if (g.rows === 0) return head;
  if (h.n === 0) return [...head, "还没有结算的"];
  if (h.n < minSample || h.rate == null) {
    return [...head, `样本不足（分出输赢 ${count(h.n)}）`];
  }
  return [
    ...head,
    `命中 ${pct(h.rate)} · 回报 ${signedPct(g.atTier.ret.mean) ?? "—"}`,
  ];
}

/**
 * 标题那句话只说到这个延迟：规格问的是晚 1、5、15 分钟；1 小时、24 小时两档里比赛盘多半
 * 已经收盘（收盘时间不知道，排除不了），留在表里当参考。
 */
export const HEADLINE_MAX_DELAY_SEC = 900;

/** 卡片标题下那句话：按鲸鱼价的回报，以及 15 分钟以内各档比同一批按鲸鱼价少多少。 */
export function followHeadline(r: FollowReport): string {
  const whale = r.tiers.find((t) => t.key === "whale");
  const base = whale ? signedPct(whale.atTier.ret.mean) : null;
  if (whale == null || base == null) {
    return `已结算、分出输赢的提醒还不到 ${r.rules.minSample} 条，先不给命中率和回报。`;
  }
  const head = `按鲸鱼成交价买入，每 1 美元平均回报 ${base}（命中 ${pct(whale.atTier.hit.rate) ?? "—"}）。`;
  const costs = r.tiers
    .filter((t) => t.key !== "whale" && t.delaySec <= HEADLINE_MAX_DELAY_SEC)
    .map((t) => ({ t, d: delayCost(t) }))
    .filter((x): x is { t: FollowTierReading; d: number } => x.d != null);
  if (costs.length === 0) {
    return `${head}晚跟的各档样本还不够，先不比。`;
  }
  const parts = costs.map(
    ({ t, d }) => `${tierLabel(t).replace(/^晚 /, "")} ${ppText(d)}`,
  );
  return `${head}晚跟比同一批按鲸鱼价买入：${parts.join("，")}。`;
}

/** 一分钟三档还没有任何价格时的说明（卡片上的提示条）；有价格了是 null。 */
export function minuteNotice(r: FollowReport): string | null {
  const minute = r.tiers.filter((t) => t.source === "minute");
  if (minute.some((t) => t.priced > 0)) return null;
  if (r.minuteSince == null) {
    return "1、5、15 分钟三档还没有加列的记录，这三档都是空的。";
  }
  return `1、5、15 分钟三档从 ${utcStamp(r.minuteSince)} UTC 起入库的提醒才有（成交 20 分钟之后的下一轮回填才取），现在还没有取到价格；要等这些提醒结算才有命中率和回报。`;
}

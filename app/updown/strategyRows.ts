// /updown 首页的纯逻辑:一条策略 = 变体 × 币种 × 周期(第一阶段 8 币 × 2 周期 = 16 条)。
// 列表、卡片、详情弹窗三处共用这里的行与标签判定 —— 与策略中心「卡态判定放 lib、
// 不在两种视图里各写一份」同一条纪律。page.tsx 不能有命名导出,可测逻辑一律放这里。
import { LOW_SAMPLE_THRESHOLD } from "../../lib/followCardView";
import type { TParams } from "../../lib/i18n/core";
import type {
  CycleView,
  RecorderStatusView,
  UpdownQuery,
  UpdownView,
} from "../../lib/updown/read";
import { STRATEGY_KEY_RE } from "../../lib/updown/settings";
import { marketTypeKey } from "../../lib/updown/slugs";
import type { CellStats, TimingBucket } from "../../lib/updown/stats";
import type { Duration } from "../../lib/updown/types";
import { fmtClock, fmtOffset } from "./format";

/** 分组与组内行序的周期顺序。 */
export const DURATIONS: readonly Duration[] = ["5m", "15m"];

export type StrategyRow = {
  /** `${variant}|${coin}|${duration}`,与日汇总 / 曲线的 cellKey 同一格式。 */
  key: string;
  variant: string;
  coin: string;
  duration: Duration;
  /** 窗口内没有任何日汇总行时为 null。 */
  stats: CellStats | null;
  /** 已结算轮数。 */
  n: number;
  /** 剔除轮数:未完整录到的窗口(断线超过 2 秒、引擎重启、策略关闭)。 */
  nVoid: number;
  /** 0 < n < LOW_SAMPLE_THRESHOLD(与策略中心同一阈值)。 */
  lowSample: boolean;
  /** n === 0:还没有一轮结算。 */
  empty: boolean;
  /** 本周期组内领先的那一条(每组至多一条),规则见 pickLeader;已停用、未露出的不参选。 */
  leading: boolean;
  /** 运营在 /manage 单独关掉了这条策略(view.disabledKeys 里有它的 `${coin}_${duration}` 键)。 */
  disabled: boolean;
  /**
   * 运营在 /manage 把这条策略设为不对公众露出(view.hiddenKeys 里有它的键)。只在管理预览里可能为 true:
   * 匿名响应里未露出的策略整条不在 visibleKeys 中、hiddenKeys 恒为 []。
   */
  hidden: boolean;
  /** 变体不是主组(次要对照组)。 */
  control: boolean;
};

/**
 * 领先(传入的是同一周期组的行):只在 n ≥ LOW_SAMPLE_THRESHOLD、没有停用也没有未露出的行里比,
 * 净盈亏最高且**严格**高于第二名才标;候选不足两条或并列第一都不标(同策略中心「≥2 张卡且严格
 * 领先」,外加样本不足、已停用不参选)。未露出的不参选,管理预览里的领先才与公众看到的是同一条。
 * 按组评而不是 16 条一起评:5m 每轮 $20、15m 每轮 $60,本金不同,跨组比净盈亏永远偏向 15m。
 */
function pickLeader(rows: readonly StrategyRow[]): string | null {
  const ranked = rows
    .filter(
      (r) =>
        r.stats != null &&
        r.n >= LOW_SAMPLE_THRESHOLD &&
        !r.disabled &&
        !r.hidden,
    )
    .map((r) => ({ key: r.key, pnl: r.stats?.pnlNet ?? 0 }))
    .sort((a, b) => b.pnl - a.pnl);
  return ranked.length >= 2 && ranked[0].pnl > ranked[1].pnl
    ? ranked[0].key
    : null;
}

/** 策略键 `${coin}_${duration}`(同 settings.STRATEGY_KEY_RE)→ 币种与周期;格式不对 → null。 */
function parseStrategyKey(
  key: string,
): { coin: string; duration: Duration } | null {
  if (!STRATEGY_KEY_RE.test(key)) return null;
  const i = key.lastIndexOf("_");
  return { coin: key.slice(0, i), duration: key.slice(i + 1) as Duration };
}

/**
 * 本变体的策略行:响应实际包含的每条策略(view.visibleKeys,顺序 = coins × [5m, 15m])恰好一行,
 * 没有日汇总就补空行 —— 匿名时未露出的策略不在 visibleKeys 里,于是整条没有行。缺 visibleKeys 的旧响应
 * 按 coins × [5m, 15m] 全集;disabledKeys / hiddenKeys 缺失按全开 / 全露出处理。
 */
export function buildStrategyRows(
  view: Pick<UpdownView, "cells" | "coins" | "variants"> &
    Partial<Pick<UpdownView, "disabledKeys" | "hiddenKeys" | "visibleKeys">>,
  variant: string,
): StrategyRow[] {
  const control =
    view.variants.find((v) => v.code === variant)?.primary === false;
  const off = new Set(view.disabledKeys ?? []);
  const hidden = new Set(view.hiddenKeys ?? []);
  const strategyKeys =
    view.visibleKeys ??
    view.coins.flatMap((coin) => DURATIONS.map((d) => marketTypeKey(coin, d)));
  const rows = strategyKeys.flatMap((strategyKey): StrategyRow[] => {
    const parsed = parseStrategyKey(strategyKey);
    if (parsed == null) return [];
    const { coin, duration } = parsed;
    // 按字段匹配而不是拼键:不依赖 cellKey 的串格式(行键另由测试钉住与它一致)。
    const stats =
      view.cells.find(
        (c) =>
          c.variant === variant && c.coin === coin && c.duration === duration,
      ) ?? null;
    const n = stats?.n ?? 0;
    return [
      {
        key: `${variant}|${coin}|${duration}`,
        variant,
        coin,
        duration,
        stats,
        n,
        nVoid: stats?.nVoid ?? 0,
        lowSample: n > 0 && n < LOW_SAMPLE_THRESHOLD,
        empty: n === 0,
        leading: false,
        disabled: off.has(strategyKey),
        hidden: hidden.has(strategyKey),
        control,
      },
    ];
  });
  const leaders = new Set(
    DURATIONS.map((d) => pickLeader(rows.filter((r) => r.duration === d))),
  );
  return rows.map((r) => (leaders.has(r.key) ? { ...r, leading: true } : r));
}

/**
 * 页面上的每条策略都已单独停用(至少有一条):总开关开着、没有连接时,录制状态据此显示中性的
 * 「全部策略已关闭」而不是红色「离线」。只看这份响应里的行 —— 匿名时未露出的策略不在其中(disabledKeys
 * 也只含露出的键);管理预览时行 = 全部策略,与 settings.allStrategiesOff 等价。
 */
export function allRowsDisabled(rows: readonly StrategyRow[]): boolean {
  return rows.length > 0 && rows.every((r) => r.disabled);
}

/** KPI「录制状态」一格显示哪一种(页面据此选文案与颜色)。 */
export type RecorderState = "none" | "stopped" | "online" | "allOff" | "offline";

/**
 * KPI「录制状态」:
 *  · none —— 页面上一条策略都没有(全部未露出):中性「—」。不报「全部策略已关闭」(等于告诉匿名访客藏起来的
 *    也都停了)、不报红色「离线」,也不报在线连接数(那只可能是在录未露出的策略);
 *  · stopped —— 总开关关着:「已停用」;
 *  · online —— 有在线连接:「在线 · …」;
 *  · allOff —— 总开关开、没有连接、页面上每条都已单独停用:中性「全部策略已关闭」;
 *  · offline —— 其余:红色「离线」。
 */
export function recorderState(
  rec: Pick<RecorderStatusView, "enabled" | "connected"> | undefined,
  rows: readonly StrategyRow[],
): RecorderState {
  if (rows.length === 0) return "none";
  if (!rec?.enabled) return "stopped";
  if (rec.connected > 0) return "online";
  return allRowsDisabled(rows) ? "allOff" : "offline";
}

/**
 * 详情弹窗的回落守卫:弹窗按本策略的 coin + duration 取数,服务端对不露出(或不存在)的键会把两者回落成不限
 * (read.parseUpdownQuery)。响应回显的 query 与弹窗所看的策略对不上 = 这条策略在页面加载之后被设为不露出:
 * 弹窗按「未公开」处理,不把别的策略的轮明细画在这个标题下。
 */
export function queryMatchesStrategy(
  query: Pick<UpdownQuery, "coin" | "duration"> | undefined,
  coin: string,
  duration: Duration,
): boolean {
  return query != null && query.coin === coin && query.duration === duration;
}

/** 按周期分组,恒为 5m、15m 两组;组内保持输入顺序。 */
export function groupByDuration(
  rows: readonly StrategyRow[],
): { duration: Duration; rows: StrategyRow[] }[] {
  return DURATIONS.map((duration) => ({
    duration,
    rows: rows.filter((r) => r.duration === duration),
  }));
}

/** 结局分布(详情弹窗的四段条)。计数原样返回 —— 与 n 对不上也不在展示层归一或修正。 */
export function outcomeDistribution(s: CellStats): {
  noTrigger: number;
  loserStopped: number;
  winnerStopped: number;
  bothStopped: number;
} {
  return {
    noTrigger: s.nNoTrigger,
    loserStopped: s.nLoserStopped,
    winnerStopped: s.nWinnerStopped,
    bothStopped: s.nBothStopped,
  };
}

/**
 * 反转率格 / 卡的悬停说明:「触发 10 轮中反转 2 · 95%CI 5.7–51.0%」。分母是触发轮数
 * (未触发的轮不进反转率),所以括号与这句都报 nTrigger,不报已结算轮数 n;没有触发轮
 * (反转率为 null)→ null。t 由组件传入(模块层不能调 hook)。
 */
export function reversalTooltip(
  s: CellStats,
  t: (zh: string, params?: TParams) => string,
): string | null {
  if (s.reversalRate == null) return null;
  return [
    t("触发 {n} 轮中反转 {r}", { n: s.nTrigger, r: s.reversals }),
    ciLabel(s.reversalLo, s.reversalHi),
  ]
    .filter(Boolean)
    .join(" · ");
}

/**
 * 卡片与战绩全景里反转率的副行:「(10) · 95%CI 5.7–51.0%」—— 括号是触发轮数(分母),
 * 与列表格的括号、reversalTooltip 同一口径;没有触发轮(反转率为 null)→ null。
 */
export function reversalSub(s: CellStats): string | null {
  if (s.reversalRate == null) return null;
  return [`(${s.nTrigger})`, ciLabel(s.reversalLo, s.reversalHi)]
    .filter(Boolean)
    .join(" · ");
}

/**
 * 反转率的 Wilson 95% 区间展示串,如「95%CI 3.1–12.5%」;任一端缺失 → null。
 * 语言中立,不走 t()(同策略中心 winRateCILabel)。反转率本身是个位数百分比,
 * 取一位小数 —— 取整会把 3.1–12.5 抹成 3–13,和盈亏平衡点(约 9.4%)比不出高低。
 */
export function ciLabel(lo: number | null, hi: number | null): string | null {
  if (lo == null || hi == null) return null;
  return `95%CI ${(lo * 100).toFixed(1)}–${(hi * 100).toFixed(1)}%`;
}

/**
 * 轮明细 / 导出口径的「触发」格:首个止损触发的边 + 窗口内偏移,如「down +4:21」;未触发「—」。
 * 偏移优先取 trigger_offset_sec 列(CycleView.triggerOffsetSec),列为空(旧数据未回填)时按 triggers[0] 现算。
 */
export function triggerLabel(
  c: Pick<CycleView, "triggers" | "triggerOffsetSec" | "windowStart">,
): string {
  const first = c.triggers[0];
  if (!first) return "—";
  const sec =
    c.triggerOffsetSec ?? (first.tsMs - c.windowStart * 1000) / 1000;
  return `${first.side} ${fmtOffset(sec)}`;
}

/**
 * 止损时点分布的横轴刻度:首桶起点 + 每桶终点(共 桶数 + 1 个)写成「m:ss」——
 * 5m 为 0:00 / 0:30 / … / 5:00,15m 为 0:00 / 1:30 / … / 15:00。没有桶 → []。
 */
export function timingAxisLabels(
  buckets: readonly Pick<TimingBucket, "from" | "to">[],
): string[] {
  if (buckets.length === 0) return [];
  return [buckets[0].from, ...buckets.map((b) => b.to)].map(fmtClock);
}

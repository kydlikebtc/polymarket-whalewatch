"use client";

// 策略中心看板(产品名改版前叫「纸面跟单」,2026-08)。只读消费 /api/follow ——
// 现价进场、持有到结算、固定 $/信号、仅结算盈亏(不做浮盈)。设计系统组件/类
// 全部复用 app/ui.tsx + globals.css,
// 净值曲线用内联 SVG 平滑曲线(单调三次插值,无图表依赖;结算点本身仍是
// 唯一真实数据,曲线只是连接方式——见 lib/followCardView.ts smoothCurvePath
// 顶部注释「为什么能从阶梯改成平滑」),多策略靠"线型 × 颜色"组合区分
// (同屏叠画档数多时仅线型不够用,颜色也要真正承担区分职责,组合表见
// lib/followCardView.ts 的 STRATEGY_STROKES,容量与超限报警见其字段注释)。

import Link from "next/link";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import {
  CaveatChip,
  Icon,
  LoadError,
  Modal,
  PageHead,
  RefreshControl,
  Segmented,
  StateBlock,
  Tag,
} from "../ui";
import { useLang } from "../i18n";
import { useSession } from "../session";
import { DeepAnalysisPanel, EdgeMatrixTable } from "./DeepAnalysis";
import type { DecayVerdict } from "../../lib/decaySentinel";
import type { ExitCounterfactualSummary } from "../../lib/exitCounterfactual";
import { buildEdgeMatrix } from "../../lib/followInsights";
import {
  cardParamsHint,
  fmtUsd0,
  paramsHint,
  type TFn,
} from "../../lib/followParamsHint";
import {
  DISPLAY_FALLBACK,
  effectiveDisplay,
  isPreviewRequested,
  previewGate,
  type DisplayFlags,
  type PreviewGate,
} from "./previewMode";
// BUCKET_LOW_SAMPLE_N 不再在本页出现:优势矩阵的「淡显格 = <N 仓」读法只由
// EdgeMatrixTable 表下那一条琥珀说明,矩阵上方的图例行不再重复一遍阈值。
import { useCurrentPrices } from "../useCurrentPrices";
import {
  classifyCardState,
  computeTimeTicks,
  equityCurveMarkerRadius,
  estimateAxisLabelWidth,
  formatAxisUsd,
  smoothCurvePath,
  sparklineAreaPath,
  strokeFor,
  strokeOverflowCount,
  STRATEGY_STROKES,
} from "../../lib/followCardView";
import { marketUrl } from "../../lib/polymarketLinks";

/* ------------------------------------------------------------- API types */
// 客户端本地类型:镜像 lib/follow 的视图结构,但独立声明,避免把 server 侧
// (better-sqlite3 依赖链)拖进浏览器 bundle。title/event_slug 为 route 直选列,
// 运行时存在、类型上设为可选以保持宽容。

type FollowPositionRow = {
  strategy_id: number;
  condition_id: string;
  outcome: string;
  title?: string;
  event_slug?: string;
  // CLOB token id(route 直选)。持仓中列表「当前价」列按它惰性取价(见
  // app/useCurrentPrices.ts)——类型上设可选以对旧响应/极端老仓位宽容,
  // 缺失时该行当前价单元格按"不可取价"降级显示「—」,不是当成加载中。
  asset?: string;
  size_usd: number;
  entry_price: number;
  smart_avg_price: number;
  shares: number;
  status: "open" | "settled";
  entry_ts: number;
  exit_ts: number | null;
  exit_price: number | null;
  realized_pnl: number | null;
  // P1 三段成本分解归因列(route 直选,老仓位/取价失败为 null;类型上设可选以对
  // 旧响应宽容):formation_ts/price = 共识形成时刻与彼时市价,markout_30m/2h =
  // 形成后 30min/2h 的回填市价。只用于归因展示,绝不参与盈亏计算。
  formation_ts?: number | null;
  formation_price?: number | null;
  markout_30m?: number | null;
  markout_2h?: number | null;
  // 执行层归因:开仓瞬间盘口快照模拟吃单(仅新仓有值,老仓 null)。
  exec_price?: number | null;
  exec_best_ask?: number | null;
  exec_filled_usd?: number | null;
  // 赛道(gamma 事件标签,server 侧 buildFollowView 逐行附带,2026-08-13 起)。
  // 深度分析面板的「赛道细分」维度消费;旧响应缺失 → 面板归「未分类」。
  category?: string | null;
  // 二级分类(体育联盟/加密资产等,同日追加):赛道细分的缩进子行数据源。
  subcategory?: string | null;
};

type StrategyMetrics = {
  totalRealized: number;
  invested: number;
  roi: number | null;
  wins: number;
  settledCount: number;
  winRate: number | null;
  winRateCI: { lo: number; hi: number };
  openCount: number;
  avgHoldingDays: number | null;
  maxDrawdown: number;
  slippageCost: number;
  // 已结算仓口径的追价成本(与全量 slippageCost 区分)。
  slippageCostSettled: number;
  // 「含追价+协议费」净额,只覆盖协议费已知的那批已结算仓(见 lib/follow)。
  netAfterCostsCovered: number;
  // 协议 taker 费(2026-08 起采集)。feeSamples 是覆盖率分子 —— 上线前的
  // 老仓 fee_usd 为 null,「含协议费」一档必须带着 n= 一起读。
  feeCost: number;
  feeSamples: number;
  feeUnknown: number;
  // 容量标尺(2026-08-28 起采集):开仓瞬间 +1¢/+3¢ 带内深度中位数。老仓无
  // 快照不回填,bookCapSamples 是覆盖率 —— 数字必须带 n= 一起读。
  bookCap1cMedian: number | null;
  bookCap3cMedian: number | null;
  bookCapSamples: number;
  equityCurve: { ts: number; cum: number }[];
  byCategory: Record<string, { realized: number; settledCount: number }>;
};

// 基金式档案(镜像 lib/follow 的 FundMetrics):成立/运行/峰值占用/年化。
type FundMetrics = {
  startTs: number | null;
  runDays: number | null;
  maxConcurrentUsd: number;
  annualizedRoi: number | null;
};

// 账户推演(镜像 lib/follow 的 AccountSimRow/AccountPlan):备多少钱→接住多少。
type AccountSimRow = {
  accountUsd: number;
  taken: number;
  missed: number;
  realizedPnl: number;
  missedPnl: number;
  annualizedRoi: number | null;
  utilization: number | null;
};

type AccountPlan = {
  rows: AccountSimRow[];
  recommendedUsd: number | null;
  suggestedUsd: number | null;
  avgOccupiedUsd: number;
  utilization: number | null;
  annualizedOnRecommended: number | null;
};

type FollowStrategyView = {
  id: number;
  name: string;
  enabled: boolean;
  /** 反事实退出摘要(服务端算好;null/缺失 = 回填中,面板第⑧块省略)。 */
  exitCounterfactual?: ExitCounterfactualSummary | null;
  /** 衰变哨兵(服务端序贯监控;缺失 = 现算降级,徽章与哨兵 Metric 省略)。 */
  decay?: DecayVerdict | null;
  params: {
    // ⚠️ 这四个 2026-09-14 起是**可选**的:展示面可配置后,无管理令牌的请求
    // 拿到的是剥过的 params(只剩 source/reverse,见 lib/followPublicView)——
    // 阈值字段是整个键都不存在,不是值为 0。判据统一用 display.showParams
    // (API 契约保证 flag 为真 ⟺ 数据在),不要靠这几个字段自己判空。
    minWallets?: number;
    minPerWalletUsd?: number;
    sizeUsd?: number;
    exitRule?: string;
    // 进场价偏离护栏(¢)。server 侧 parseParamsView 恒有值(默认 10);类型上留
    // 可选以对旧响应宽容,展示时按 10 兜底。
    maxEntryDeviationCents?: number;
    // 全部档扩充(Task 13):source 决定这一档属于哪个信号族(见 familyOf);
    // maxPrice/freshSec 是全局护栏,server 侧 parseParamsView 恒有值,可选只
    // 为兼容旧响应。其余五个是各信号族的专属阈值——只有对应 source 的策略
    // 才会有值,其它策略里恒为 undefined(不是"阈值 0","缺失"与"阈值为 0"
    // 含义完全不同,见 sourceCoreHint 的 != null 判断)。
    source?: string;
    maxPrice?: number;
    freshSec?: number;
    minWalletScore?: number;
    minTotalNetUsd?: number;
    minSingleFillUsd?: number;
    minTiltPct?: number;
    minNetUsd?: number;
    // 反向对照档标记(2026-08-13):true = 每个信号买对面 outcome。server 侧
    // parseParamsView 恒有值(缺失/脏值 → false),类型可选仅为兼容旧响应,
    // 展示按 === true 判断(方向开关绝不能被脏值悄悄置真)。
    reverse?: boolean;
    // 拆单聚合 P23:heavy_order 的合单合计门槛,和影子档标记(只有影子档有这个键;
    // 公开响应里没有影子档,只有带令牌的管理视图会出现)。
    minOrderUsd?: number;
    shadow?: true;
    // 第五批(lib/follow.ts FollowStrategyView.params 同步镜像,见本文件顶部
    // 注释「这份镜像是刻意重复」):phase/pool 是档位身份,公开面也保留
    // (D3);其余七个是阈值,showParams=false 时公开响应里整个键都不存在。
    phase?: "pregame" | "inplay";
    pool?: "skill";
    minPrice?: number;
    minImpact24h?: number;
    minFamilies?: number;
    minDistinctWallets?: number;
    maxAgeDays?: number;
    birthSpanHours?: number;
    minTotalUsd?: number;
  };
  metrics: StrategyMetrics;
  // 基金式档案与账户推演:新响应恒有;类型可选以对旧响应宽容,缺失时不渲染/显示「—」。
  fund?: FundMetrics;
  account?: AccountPlan;
  open: FollowPositionRow[];
  settled: FollowPositionRow[];
};

// 展示面开关(服务端 lib/followDisplaySettings → /api/follow 的 `display`)与
// 管理预览门都住在 ./previewMode.ts —— 那边是纯逻辑、有单测,这里只消费。
//
// 四个模块开关只影响**画不画**:未露出的档已经在服务端整条剔除,而这四个
// 开关管的是「这批数据要不要铺成这一块」。showParams 与数据强绑定:
// `display.showParams === false` 时 params 里根本没有阈值可画。

// 用 context 而不是逐层 prop:消费点有三处(卡片门槛条、详情弹窗完整参数、
// 列表行 title),分别埋在 StrategyCard / StrategyDetailDialog / StrategyListRow
// 里,而后两者是从 CardActions 与 StrategyListView 里挂起来的 —— 穿 prop 要
// 过四层,且以后任何新的参数展示点都可能忘记接上。本页已有 useLang 的
// context 先例,同一套姿态。
const DisplayCtx = createContext<DisplayFlags>(DISPLAY_FALLBACK);
function useDisplay(): DisplayFlags {
  return useContext(DisplayCtx);
}

type FollowResponse = {
  strategies: FollowStrategyView[];
  display?: DisplayFlags;
  /** 这次响应是不是未经投影的全量(服务端认了管理令牌)。 */
  admin?: boolean;
  /** 2026-09-17:这一屏按谁的档位投影。旧响应无此字段 → 视为不受限(数据已由服务端裁过)。 */
  viewer?: {
    tier: "anon" | "free" | "paid" | "dev" | "admin";
    historyDays: number | null;
    depthLimited: boolean;
  };
  error?: string;
};

// 合并各策略仓位到一张表时,给每行贴上来源策略名(表内可标注归属)。
type LabeledRow = FollowPositionRow & { strategyName: string };

// 仓位明细的两个 tab:已结算 / 持有中(替代旧版上下两段排列)。
type PosTab = "settled" | "open";

// 策略筛选的「全部」哨兵值。策略 id 从 1 起(AUTOINCREMENT),0 不会撞真实 id。
const FILTER_ALL = 0;

// 卡片/列表视图切换,记住用户选择。key 沿用 app/useSound.ts 的 ww_ 前缀
// 约定(该文件是本仓库目前唯一在用 localStorage 的先例)。
type ViewMode = "card" | "list";
const VIEW_MODE_KEY = "ww_follow_view";

// 首页三个数据区(净值曲线/优势矩阵/仓位明细)的副 tab(2026-08-13 收敛,
// 见 FollowPage 渲染处注释)。会话级状态,不持久化。
type CenterTab = "curve" | "matrix" | "positions";

/* --------------------------------------------------------------- format */

const MINUS = "−"; // U+2212,与 ui.tsx fmtSignedUsdCompact 一致(不用 ASCII 连字符)

// TFn(useLang().t 的签名别名)与 fmtUsd0 都从 lib/followParamsHint 来 ——
// 它们是参数提示那一族函数的公共依赖,2026-09-14 随那族函数一起提到 lib
// (同一句门槛描述现在要在 /follow 与 /manage 两处渲染,留在本文件就会出现
// 两份实现)。组件外辅助函数经参数接收 t:模块层函数自己不能调 hook,而把
// 中文串上移到调用方会把拼接逻辑拆散在两处。

// 带符号美元:+$1,234 / −$1,234。0 记为 +$0。
function fmtSignedUsd(n: number): string {
  const sign = n < 0 ? MINUS : "+";
  return `${sign}$${fmtUsd0(Math.abs(n))}`;
}

// 概率价(0–1)转美分标签:0.62 → 62.0¢。
function cents(p: number): string {
  return `${(p * 100).toFixed(1)}¢`;
}

// 持有时长:<1 天用小时,否则一位小数的天。
function fmtHold(sec: number, t: TFn): string {
  const days = sec / 86400;
  if (days < 1) return t("{n} 小时", { n: Math.max(0, Math.round(days * 24)) });
  return t("{n} 天", { n: days.toFixed(1) });
}

// 成立日期:秒时间戳 → YYYY-MM-DD(本地时区,基金档案用)。
function fmtDate(ts: number): string {
  const d = new Date(ts * 1000);
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mm}-${dd}`;
}

// 年化收益率:±X%。|值|≥100% 取整(±1825% 不需要小数),否则一位小数。
function fmtAnnualized(r: number): string {
  const pct = Math.abs(r * 100);
  return `${r >= 0 ? "+" : MINUS}${pct.toFixed(pct >= 100 ? 0 : 1)}%`;
}

// 动作时间:M/D HH:mm(本地时区,操作历史用);完整时间放 title 悬停。
function fmtDateTime(ts: number): string {
  const d = new Date(ts * 1000);
  const hh = String(d.getHours()).padStart(2, "0");
  const mi = String(d.getMinutes()).padStart(2, "0");
  return `${d.getMonth() + 1}/${d.getDate()} ${hh}:${mi}`;
}

function pnlTone(n: number): "up" | "down" {
  return n >= 0 ? "up" : "down";
}

// 单仓追价成本(旧称跟单滑点,美元)= 份额 ×(自己入场价 − 聪明钱建仓均价)。
// 与 lib/follow 的 positionSlippage 同口径,此处就地计算,避免把 server lib 引入客户端。
function rowSlippage(p: FollowPositionRow): number {
  return p.shares * (p.entry_price - p.smart_avg_price);
}

// 单仓追价 ¢ 差 =(自己入场价 − 聪明钱建仓均价)× 100 —— 看板主显示口径。
// 美元口径受份额膨胀影响(入场价越低份额越大,绝对值可超本金),¢ 差才可跨仓横比。
function rowSlipCents(p: FollowPositionRow): number {
  return (p.entry_price - p.smart_avg_price) * 100;
}

// 买入成本三段分解:聪明钱均价 →(信息租金,拿不到别追)→ 形成价 →(延迟成本,
// 系统可优化)→ 进场价。下面两个函数是后两段的展示口径。

// 单仓延迟成本 ¢ =(进场价 − 形成价)× 100。正=共识形成后我们追贵了(检测+执行
// 延迟);formation_price 缺失(老仓位/取价失败)返回 null,由调用方显示「—」。
function rowDelayCents(p: FollowPositionRow): number | null {
  return p.formation_price != null
    ? (p.entry_price - p.formation_price) * 100
    : null;
}

// 形成后 2h 走势 ¢ =(markout_2h − 形成价)× 100,衡量"共识形成后还有没有肉"。
// 两值任一缺失(未到期/回填失败/老仓位)返回 null。
function rowMarkout2hCents(p: FollowPositionRow): number | null {
  return p.markout_2h != null && p.formation_price != null
    ? (p.markout_2h - p.formation_price) * 100
    : null;
}

// 形成后走势着色:这是价格方向(不是成本),沿用全站涨绿跌红语义,与信号验证
// 1h/24h 口径一致 —— ±0.5¢ 死区内记平推(muted)。
function markoutToneClass(c: number): string {
  if (Math.abs(c) <= 0.5) return "muted";
  return c > 0 ? "up" : "down";
}

// 执行滑点 ¢ =(盘口模拟成交均价 − 报价入场价)× 100 —— 买入成本分解的最后一段
// (价差 + 深度)。开仓瞬间盘口快照;盘口无历史,老仓恒 null。
function rowExecCents(p: FollowPositionRow): number | null {
  return p.exec_price != null ? (p.exec_price - p.entry_price) * 100 : null;
}

// 执行滑点单元格:中性色(是成本不是盈亏);盘口深度吃不满本仓名义金额时转琥珀
// 并标「薄」,悬停给出实际可成交额 —— 薄盘警示与部分成交事实一体呈现。
function ExecCell({ p }: { p: FollowPositionRow }) {
  const { t } = useLang();
  const c = rowExecCents(p);
  if (c == null) return <span className="muted">—</span>;
  const partial =
    p.exec_filled_usd != null && p.exec_filled_usd < p.size_usd * 0.999;
  return (
    <span
      className="mono"
      style={partial ? { color: "var(--warn-700)" } : undefined}
      title={
        partial
          ? t(
              "盘口深度不足:${total} 名义只能成交 ${filled},均价按已成交部分计",
              {
                total: fmtUsd0(p.size_usd),
                filled: fmtUsd0(p.exec_filled_usd ?? 0),
              },
            )
          : undefined
      }
    >
      {fmtSignedCents(c)}
      {partial ? <span className="muted">{t("(薄)")}</span> : null}
    </span>
  );
}

// 带符号 ¢ 差:+5.9¢ / −19.9¢(0 记 +0.0¢)。
function fmtSignedCents(c: number): string {
  const sign = c < 0 ? MINUS : "+";
  return `${sign}${Math.abs(c).toFixed(1)}¢`;
}

// 追价成本着色原则:一律中性 —— 负值绝不标绿(它常意味着「价格已反向/接飞刀」,
// 不是捡便宜);正值也不标红(不是亏损,是成本)。仅 |¢差| 超过警示线时用琥珀
// (全站琥珀=警示语义),与开仓侧默认护栏 10¢ 同一分界。
const SLIP_WARN_CENTS = 10;
function slipWarnStyle(cents: number): CSSProperties | undefined {
  return Math.abs(cents) > SLIP_WARN_CENTS
    ? { color: "var(--warn-700)" }
    : undefined;
}

// 胜率的 Wilson 95% 区间副行,如「95%CI 44–97%」。胜率百分数本身是值行,
// 区间是副行 —— 50% / 8 仓 和 58% / 24 仓不该长得一样重,区间宽度就是这份
// 轻重,把它和百分数塞进同一行会让两个数字互相抢读。无判定样本时返回 null。
function winRateCILabel(m: StrategyMetrics): string | null {
  if (m.winRate == null) return null;
  const lo = Math.round(m.winRateCI.lo * 100);
  const hi = Math.round(m.winRateCI.hi * 100);
  return `95%CI ${lo}–${hi}%`;
}

/* ------------------------------------------------------- 全部档 · 信号族分类 */
// source → 信号族的分组呈现(Task 13)。四族按"信息强度递减"排序,也是各族
// 内部实现的顺序:共识(多人独立同向)→ 异常大额(单笔巨量本身即信号)→
// 分歧(聪明钱不合但有主导边)→ 钱包画像(单钱包的历史身份撑腰)。每族一句
// 话回答"这一族在验证什么假设",与 docs/plans/2026-08-11-follow-strategy-
// tiers-design.md §9.1(战绩不可跨档相加)是同一处设计决策的两个呈现面。
// 「共振」(第五批,2026-09-23)追加在这四族之后:它不是自成一类的信号,而是
// 上面几族"是否同时指向同一边"这件事本身,所以不参与"信息强度递减"这把
// 排序尺——它排在钱包画像之后,只是因为在这四族的判定都做完之后才谈得上
// "是否共振"。
type FamilyKey =
  "consensus" | "heavy" | "disagreement" | "wallet" | "confluence" | "other";

const FAMILY_META: Record<FamilyKey, { title: string; blurb: string }> = {
  consensus: {
    title: "共识",
    blurb:
      "N 个聪明钱同时看多同一边,值不值得跟。" +
      "「技能共识」与「激进」规则相同,只是计票的钱包换成技能池(按「在买入价" +
      "基础上多赢了多少」选出)——两档成对读,差异就是选人方法的价值。",
  },
  heavy: {
    title: "异常大额",
    // 第二句(v4 反向对照档上线新增,照抄分歧族为「逆势少数边」补第二句的
    // 先例):交代族内三对正/反档的关系 —— 同一笔巨额单、同一个时刻,正向
    // 跟单、反向买对面,读战绩必须成对着读。
    blurb:
      "一笔巨额单本身算不算信号(不等第 N 人到位)。「反巨鲸」「反超级巨鲸」" +
      "「反巨鲸精英」是对应正向档的反向对照:同一笔单、同一时刻买对面 —— " +
      "正向档持续亏而反向档持续赢,说明巨鲸大单在这个市场结构里更像流动性" +
      "需求方而非信息方,该反着用;两边都亏,则是执行成本在吃双边。" +
      "「赛前巨鲸」「滚球巨鲸」把「巨鲸」按开赛时间一分为二,看它的钱来自" +
      "开赛前还是开赛后;「相对冲击」不看绝对金额,看这一笔占该市场 24 小时" +
      "成交量的比例。",
  },
  disagreement: {
    title: "分歧",
    // 第二句(第 13 档「逆势少数边」上线新增)专门交代这一族里「一边倒分歧」
    // 与「逆势少数边」的关系:不是两个碰巧同族的独立策略,是共用同一批市场、
    // 同一个倾斜形成时刻的一组对照——两档战绩才可以互相印证着读(用户明确
    // 要求把这层"怎么读"的说明放在族说明里,卡片视图的族标题下与列表/曲线
    // 共用的 FamilyToggles 悬停提示都消费这同一份 blurb)。
    blurb:
      "聪明钱意见不一致时,跟主导边还是少数边——「一边倒分歧」跟多数、" +
      "「逆势少数边」跟少数,同一批市场、同一个形成时刻的一组对照,不是两个" +
      "独立策略:主导边持续赢说明质量权重判据有效,少数边持续赢则提示评分" +
      "体系可能有盲区,或少数派掌握了权重算法看不见的信息。「反分歧解除」" +
      "(v4)同理是「分歧解除」的镜像:少数边认输时,正向跟主导边,反向买" +
      '被放弃的那一边 —— 验证"认输"到底是趋势确认还是底部信号。',
  },
  wallet: {
    title: "钱包画像",
    blurb:
      "一个足够好的钱包,一个人说了算吗。「反高分独狼」「反早期赢家」是对应" +
      "正向档的反向对照:同一个钱包信号、同一时刻买对面 —— 画像档持续亏而" +
      "反向档持续赢,说明该画像筛出的是反向指标人群,信号仍有价值,只是方向" +
      "用反了。「同批新钱包」看的是一群几乎同时出生的新钱包同向重仓——画像" +
      "是「新」而不是「好」;只能看到年龄已缓存的钱包(约四成,且不随机)。",
  },
  // 第五批(2026-09-23):信号共振单独成族 —— 它不是某一类信号,而是「多类信号
  // 同时指向同一边」本身,放进任何既有族都会被误读成那一族的变体。
  confluence: {
    title: "共振",
    blurb:
      "不同来源的信号先后指向同一边,是否比单一来源更可信——「信号共振」要求" +
      "至少两个不同检测族、至少两个不同钱包看多同一边。",
  },
  // 兜底组:未来新增 source 但还没来得及接进上面各族时,不能让那张策略卡从
  // 页面上消失——消失比归类不准更危险(会被误读成"这条策略被停用/没生效"),
  // 卡片本身的指标/仓位渲染跟 source 无关,照样能完整展示。命中这一组本身
  // 就是一个待办信号,提醒开发者回来给新 source 在 familyOf 里分类。
  other: {
    title: "其它",
    blurb: "尚未归入以上各族的信号源。",
  },
};

const FAMILY_ORDER: FamilyKey[] = [
  "consensus",
  "heavy",
  "disagreement",
  "wallet",
  "confluence",
  "other",
];

// 按族分组后的一组(FollowPage 的 groups 就是这个形状)。FamilyToggles 与
// 新增的 StrategyListView(卡片/列表切换)都要接这份数据,提成一个类型
// 别名,不在两处各写一遍相同的内联对象类型。
type FamilyGroup = {
  key: FamilyKey;
  meta: { title: string; blurb: string };
  items: FollowStrategyView[];
};

// source → 信号族。与 lib/followCandidate.ts 的 FOLLOW_SOURCE_KINDS 八个值
// 一一对应;任何不在这八种里的字符串(含 undefined,调用处已兜到 "consensus")
// 都归入 "other",绝不抛错或让卡片消失。
function familyOf(source: string): FamilyKey {
  switch (source) {
    case "consensus":
      return "consensus";
    case "heavy":
    // 拆单聚合 P23:巨鲸档按合单的影子档,和巨鲸族画在一起。
    case "heavy_order":
      return "heavy";
    case "lopsided":
    case "resolved":
      return "disagreement";
    case "lone_wolf":
    case "early_winner":
      return "wallet";
    case "confluence":
      return "confluence";
    case "cohort_follow":
      return "wallet";
    default:
      return "other";
  }
}

// 每档一个 emoji(卡片标题行、列表策略列都用同一份,单一映射源)。核实过
// 项目里已经在用的 emoji 语义,避免撞车:
//   🐳 = 大额成交"巨鲸"档位(lib/alert.ts WHALE_TIER_USD、page.tsx/
//       accumulation.tsx/alerts.tsx 全站一致)——「巨鲸」这一档复用它,读者
//       不用学新符号。
//   💰 = "大单"(次于巨鲸的成交量级),🏆 = 聪明钱白名单(钱包身份,不是
//       策略维度的东西)——两个都已被占满,不会再拿来标某个策略档。
//   🔥 = 共识,⚖️ = 分歧(app/consensus/page.tsx「🔥 共识 · ⚖️ 分歧」、
//       市场信号卡「⚖️ 聪明钱分歧」、Telegram 播报同一对):「分歧解除」
//       所在的分歧族用 ⚖️ 是同一语义的延伸,不是新造。
//   🎯 表面看合适(app/discovery/page.tsx 与 lib/walletTags.ts 都把
//       early_winner 标成 🎯「早期赢家」,与「早期赢家跟投」这档同源),但
//       它在全站的主要角色是 app/ui.tsx 的 MarketSlugActions 里"点开这个
//       市场的信号卡"这个可点击动作(几乎每张列表/表格的市场列旁边都有)。
//       在这里把它摆成纯装饰、不可点击的策略图标,容易让人以为点了会跳转。
//       改用 🌱(早期/新生)避开这个"看着像按钮"的风险。
//   🐋 是 app/ui.tsx TopNav 的站点品牌图标("🐋 Polymarket 监控",每页顶栏
//       常驻),「超级巨鲸」原计划沿用 🐋 会和站点 logo 撞在同一屏——改用
//       🌊,仍在"海洋"的视觉家族里,但不会被读成"这是另一个 logo"。
// 其余 8 个此前未被占用,按"同族内视觉关联、跨族能区分"选定。
const STRATEGY_EMOJI: Record<string, string> = {
  保守: "🛡️",
  激进: "⚡",
  精英共识: "💎",
  重仓共识: "🏋️",
  首发共识: "🚀",
  巨鲸: "🐳",
  超级巨鲸: "🌊",
  巨鲸精英: "🦈",
  一边倒分歧: "⚖️",
  分歧解除: "🏳️",
  高分独狼: "🐺",
  早期赢家跟投: "🌱",
  // 🔄(循环箭头,"反向/切换"语义)= 分歧族第三个成员「逆势少数边」,C1「一边
  // 倒分歧」的对照组(跟同一批市场的相反方向)。与同族的 ⚖️(跟主导边)、
  // 🏳️(认输/分歧解除)视觉上可区分,又直白传达"和另一档反着来"这个核心
  // 特征,不会被误读成本文件已用过的其它任何语义。
  逆势少数边: "🔄",
  // ---- v4 反向对照档(2026-08-13):六个"反"档各配与被镜像档成对的反语义
  // 符号,继续沿用"同族内视觉关联、跨族能区分"的选定原则,均已 grep 核实
  // 未被本仓库其它语义占用:
  //   🪝 鱼钩 = 反巨鲸:钓那头 🐳,"跟它反着来"的具象;与 🎣 同属渔具家族
  //       (heavy 族的正向是海洋动物、反向是渔具,族内成对关系一眼可读)。
  //   ⚓ 锚 = 反超级巨鲸:压住 🌊 的浪 —— 比 🪝 更重的器械对更大的鲸。
  //   🎣 钓竿 = 反巨鲸精英:钓 🦈(精英鲨)用竿不用钩,与 🪝 可区分。
  //   🏴 黑旗 = 反分歧解除:🏳️(白旗认输)的直接反面,同为旗帜、颜色即语义。
  //   🐑 羊 = 反高分独狼:🐺 的经典对立面,"狼买什么我买对面"。
  //   🍂 落叶 = 反早期赢家:🌱(新芽/早期)的反面,凋落对新生。
  反巨鲸: "🪝",
  反超级巨鲸: "⚓",
  反巨鲸精英: "🎣",
  反分歧解除: "🏴",
  反高分独狼: "🐑",
  反早期赢家: "🍂",
  // ---- 第五批(2026-09-23):均已 grep 核实选择理由 ——
  //   🪨 石头 = 相对冲击:小池塘里扔进大石头(相对规模),延续巨鲸族「水」的意象。
  //   🎼 乐谱 = 信号共振:多个声部奏同一个音。
  //   🐣 小鸡 = 同批新钱包:**有意复用** —— 全站 11 处都用它表示「同批新钱包」
  //       这同一个概念(告警类型、TG 推送种类、市场卡标签),这一档跟的正是它。
  //   🌅 海上日出 = 赛前巨鲸:开赛之前;📺 电视 = 滚球巨鲸:直播中。
  //   🎓 学位帽 = 技能共识:按技能选人。
  //   弃用:🔗(存证链 16 处)、🎯(55 处)、⏳(加载态 22 处)、🏟️(钱包档案 1 处)。
  相对冲击: "🪨",
  信号共振: "🎼",
  同批新钱包: "🐣",
  赛前巨鲸: "🌅",
  滚球巨鲸: "📺",
  技能共识: "🎓",
  // 拆单聚合 P23:🪢 绳结 = 把同一钱包拆开的几笔系成一张合单(全站未用过;🧩 已是
  // 「全小单合单」的标记,不复用)。
  "巨鲸（合单影子）": "🪢",
};
// 兜底:未来加新档、来不及补映射时不能让页面报 undefined 或崩掉——退回
// 空字符串(不显示图标,而不是显示一个可能撞语义的占位符号)。
function strategyEmoji(name: string): string {
  return STRATEGY_EMOJI[name] ?? "";
}

// 市场展示名:优先 title,回退到 event_slug / condition_id。
function marketLabel(p: FollowPositionRow): string {
  return p.title || p.event_slug || p.condition_id;
}

/* ---------------------------------------------------- equity curve (SVG) */

// 多策略叠加的"线型 × 颜色"组合表(STRATEGY_STROKES/strokeFor/
// strokeOverflowCount)提到了 lib/followCardView.ts —— 这是这份组合表第一次
// 被要求证明"相邻组合线型必不同""颜色不撞 up/down 语义色"这两条性质,纯函数
// 里断言比只靠人眼审图可靠。当前容量见该文件 STRATEGY_STROKES 的字段注释
// (含"超过容量会怎样"与"为什么不追求无限增长"的完整论证);超容量时的
// console.warn 报警见下方 FollowPage 组件里对 strokeOverflowCount 的调用。

type CurveSeries = {
  id: number;
  name: string;
  strokeIdx: number;
  // 族开关(改版 Task 4)按这个字段过滤要不要画这条线;strokeIdx 仍按
  // shown 的原始顺序分配、不受族过滤影响,保证同一策略的线型+颜色不会
  // 因为切换族开关而改变(见 FollowPage 里 series 的构造注释)。
  family: FamilyKey;
  curve: { ts: number; cum: number }[];
};

// 格式化逻辑下沉到 lib/followCardView.ts 的 formatAxisUsd:与下面
// estimateAxisLabelWidth(算 padL 用的宽度估算)共享同一份格式化,保证
// "实际画出来的文字"与"用来估宽的文字"永远是同一个计算结果——这正是
// Bug 修复的关键,两者一旦分开维护、各自改动,负号裁切问题会以另一种
// 数量级重新出现。这里保留 axisFmt 这个名字只是不用改下面一堆调用点。
const axisFmt = formatAxisUsd;

function EquityCurve({ series }: { series: CurveSeries[] }) {
  // hover 高亮(改版 Task 4):悬停/聚焦某条图例时,该线加粗、其余线连同
  // 结算点一起降到 20% 透明度,帮读者从全部档同屏叠画里挑出一条线看。放在
  // 最前面、任何 early return 之前——Hooks 规则要求每次渲染都无条件调用,
  // 不能被下面「暂无已结算仓位」的提前 return 跳过。
  const [hoverId, setHoverId] = useState<number | null>(null);
  const { t } = useLang();
  const withData = series.filter((s) => s.curve.length > 0);
  if (withData.length === 0) {
    return (
      <div className="ds-empty">
        {t("暂无已结算仓位 — 有策略平仓后这里会画出结算净值曲线")}
      </div>
    );
  }

  const W = 720;
  const H = 220;
  const padR = 12;
  const padT = 14;
  const padB = 26;

  // x 域:所有策略的结算时间戳;y 域:累计已实现盈亏,始终含 0 基线。放在
  // padL 计算之前——padL(左侧留白)现在要按 cMin/cMax 的标签宽度动态算,
  // 必须先知道这两个值。
  let tMin = Infinity;
  let tMax = -Infinity;
  let cMin = 0;
  let cMax = 0;
  for (const s of withData) {
    for (const pt of s.curve) {
      if (pt.ts < tMin) tMin = pt.ts;
      if (pt.ts > tMax) tMax = pt.ts;
      if (pt.cum < cMin) cMin = pt.cum;
      if (pt.cum > cMax) cMax = pt.cum;
    }
  }

  // 左侧留白(y 轴文字锚定在 x0 - AXIS_LABEL_GAP,textAnchor="end")按峰值/
  // 谷底两个标签里较宽的那个动态算(见 lib/followCardView.ts
  // estimateAxisLabelWidth 顶部注释)。Bug 修复(2026-08):曾经固定 48px,
  // 一笔 −$11,448 的大额亏损在 10px mono 字体下要接近 50px 宽,负号(标签
  // 最左侧字符)被裁出 SVG viewBox,显示成看似盈利的 $11,448。48 仍作为
  // 下限保留——小额场景维持原有留白观感,不会因为这次改动突然变窄;真正
  // 需要更宽时(大额/负数)才会超过这个下限,不会像原来的固定值一样在
  // 数据再大一个数量级时重演同一个裁切 bug。
  //
  // AXIS_LABEL_SAFETY:浏览器实测 --font-mono 字符宽度与 0.6 比例算出的
  // 估算值分毫不差(用 canvas/DOM 量过 "−$11,448" 等样本,像素级吻合),
  // 但那是本机装了 JetBrains Mono 的结果——globals.css 的字体栈还有 SF
  // Mono/Menlo/Liberation Mono/系统 monospace 兜底,不同操作系统上真正
  // 生效的字体不一样,前进宽度不保证跟这里完全一致。不留余量的话,估算值
  // 和实际渲染值分毫不差时,文字左边缘恰好落在 x=0——不算裁切,但零容错,
  // 换一种字体度量就可能变成裁一两个像素。留 2px 纯保险,换来的是"稍微
  // 宽一点点"而不是"在别的系统上重新裁到负号"。
  const AXIS_FONT_SIZE = 10; // 必须与下面 <text fontSize=...> 保持一致
  const AXIS_LABEL_GAP = 6; // 必须与下面 x={x0 - AXIS_LABEL_GAP} 保持一致
  const AXIS_LABEL_SAFETY = 2;
  const padL = Math.max(
    48,
    Math.ceil(
      Math.max(
        estimateAxisLabelWidth(cMax, AXIS_FONT_SIZE),
        estimateAxisLabelWidth(cMin, AXIS_FONT_SIZE),
      ),
    ) +
      AXIS_LABEL_GAP +
      AXIS_LABEL_SAFETY,
  );
  const x0 = padL;
  const x1 = W - padR;
  const y0 = padT;
  const y1 = H - padB;

  const padY = (cMax - cMin) * 0.08 || 1; // 峰谷各留一点头部空间;全平时给 1
  const yMax = cMax + padY;
  const yMin = cMin - padY;

  const tSpan = tMax - tMin;
  const sx = (t: number) =>
    tSpan === 0 ? (x0 + x1) / 2 : x0 + ((t - tMin) / tSpan) * (x1 - x0);
  const ySpan = yMax - yMin;
  const sy = (v: number) =>
    ySpan === 0 ? (y0 + y1) / 2 : y1 - ((v - yMin) / ySpan) * (y1 - y0);

  const yZero = sy(0);

  // x 轴时间刻度:选点/格式化/去重逻辑下沉到 lib/followCardView.ts 的
  // computeTimeTicks(详情弹窗放大版 Sparkline 现在也要画同一套坐标轴,见
  // 该函数顶部注释)——这里只按自己的 sx() 把 ts 换算成像素坐标 x,选点
  // 和格式化本身不再是这个组件私有的实现。
  const ticks = computeTimeTicks(tMin, tMax).map((t) => ({
    ...t,
    x: sx(t.ts),
  }));

  return (
    <div>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        width="100%"
        style={{ height: "auto", display: "block" }}
        role="img"
        aria-label={t(
          "各策略结算净值(累计已实现盈亏)平滑曲线,标记点为真实结算点",
        )}
      >
        {/* 0 基线 */}
        <line
          x1={x0}
          y1={yZero}
          x2={x1}
          y2={yZero}
          stroke="var(--n-300)"
          strokeWidth={1}
          strokeDasharray="3 3"
        />
        {/* y 轴刻度:峰值 / 0 / 谷底。x 偏移量、字号都取上面算 padL 时用的
            同一对常量——三处必须保持一致,否则留白和实际渲染位置又会各算
            各的,重新具备裁字符的条件。 */}
        <text
          x={x0 - AXIS_LABEL_GAP}
          y={sy(cMax)}
          textAnchor="end"
          dominantBaseline="middle"
          fontSize={AXIS_FONT_SIZE}
          fill="var(--n-500)"
          className="mono"
        >
          {axisFmt(cMax)}
        </text>
        <text
          x={x0 - AXIS_LABEL_GAP}
          y={yZero}
          textAnchor="end"
          dominantBaseline="middle"
          fontSize={AXIS_FONT_SIZE}
          fill="var(--n-400)"
          className="mono"
        >
          $0
        </text>
        <text
          x={x0 - AXIS_LABEL_GAP}
          y={sy(cMin)}
          textAnchor="end"
          dominantBaseline="middle"
          fontSize={AXIS_FONT_SIZE}
          fill="var(--n-500)"
          className="mono"
        >
          {axisFmt(cMin)}
        </text>
        {/* x 轴时间刻度:浅色竖网格线 + 底部时间标签 */}
        {ticks.map((t) => (
          <g key={t.x}>
            <line
              x1={t.x}
              y1={y0}
              x2={t.x}
              y2={y1}
              stroke="var(--n-200)"
              strokeWidth={1}
              strokeDasharray="2 4"
            />
            <text
              x={t.x}
              y={y1 + 15}
              textAnchor={t.anchor}
              fontSize={10}
              fill="var(--n-500)"
              className="mono"
            >
              {t.label}
            </text>
          </g>
        ))}
        {/* 各策略平滑曲线 + 结算点标记。用 <g> 整组设 opacity——同一组里的
            线和它的结算点一起淡化,不必在 path 和每个 circle 上分别算一遍
            (也不会出现"线淡了、点还是实心"这种半淡化的观感,这正是圆点
            会浮在淡化线上的问题的根)。

            标记点半径(2026-08 两次修订):曲线从阶梯改成平滑(单调三次插值,
            见 lib/followCardView.ts smoothCurvePath)后,两次结算之间的
            连线不再是"维持前值"的直角转折,视觉上容易被误读成净值连续
            变化——而实际口径仍是"只在结算这一刻发生变化"(computeStrategyMetrics
            顶部注释)。第一次修订把标记加到固定 r=3.2+白色描边环,在任何
            线色/线型下都清晰凸出;但真机截图很快暴露了反效果——「激进」
            档 30 个结算点在这块 720×220 的共享画布上挤成一条实心珠链,
            把曲线本身盖住了,与详情弹窗放大版 Sparkline(一次只画一条线,
            标记加强只有好处)恰好相反。第二次修订把半径改成按点数密度
            自适应,规则与理由见 lib/followCardView.ts 的
            equityCurveMarkerRadius 顶部注释——那份注释是这个决定的完整
            记录,这里不重复,只强调一点:下面两处半径不同不是遗留的不
            一致,是同一个"标记要不要显眼"的决定在两种数据密度下刻意给出
            的不同答案,不要为了"统一"把它们改成同一个值。
            默认态(未 hover)去掉白色描边环并缩小半径,弱化到不再抢戏;
            hover/聚焦该线时半径放大且恢复描边环,配合下面 dimmed 的整组
            淡化,做到"平时看曲线整体形状、想看某条线的点就去 hover 图例"。 */}
        {withData.map((s) => {
          const st = strokeFor(s.strokeIdx);
          const isHovered = hoverId === s.id;
          const dimmed = hoverId != null && !isHovered;
          const markerRadius = equityCurveMarkerRadius(
            s.curve.length,
            isHovered,
          );
          return (
            <g key={s.id} opacity={dimmed ? 0.2 : 1}>
              <path
                d={smoothCurvePath(s.curve, sx, sy)}
                fill="none"
                stroke={st.color}
                strokeWidth={isHovered ? 2.6 : 1.8}
                strokeDasharray={st.dash}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
              {s.curve.map((pt, i) => (
                <circle
                  key={i}
                  cx={sx(pt.ts)}
                  cy={sy(pt.cum)}
                  r={markerRadius}
                  fill={st.color}
                  stroke={isHovered ? "var(--n-0)" : "none"}
                  strokeWidth={isHovered ? 1.2 : 0}
                />
              ))}
            </g>
          );
        })}
      </svg>
      {/* 图例:虚实样条 + 策略名 + 净值。每项可 hover 也可键盘 Tab 到再用
          onFocus/onBlur 触发——onMouseEnter/onMouseLeave 只覆盖鼠标用户,
          纯键盘用户等于没有这个功能。tabIndex=0(不是 ui.tsx tip-pop 那种
          -1)是特意的:-1 只能点击聚焦、永远不进 Tab 顺序,这里恰恰需要
          Tab 能到达。 */}
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          gap: "var(--s-4)",
          marginTop: "var(--s-2)",
        }}
      >
        {withData.map((s) => {
          const st = strokeFor(s.strokeIdx);
          const net = s.curve[s.curve.length - 1]?.cum ?? 0;
          return (
            <span
              key={s.id}
              tabIndex={0}
              onMouseEnter={() => setHoverId(s.id)}
              onMouseLeave={() => setHoverId(null)}
              onFocus={() => setHoverId(s.id)}
              onBlur={() => setHoverId(null)}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "var(--s-2)",
              }}
            >
              <svg width={26} height={8} aria-hidden>
                <line
                  x1={1}
                  y1={4}
                  x2={25}
                  y2={4}
                  stroke={st.color}
                  strokeWidth={2}
                  strokeDasharray={st.dash}
                />
              </svg>
              <span className="ds-hint">{t(s.name)}</span>
              <span className={`mono ${pnlTone(net)}`}>
                {fmtSignedUsd(net)}
              </span>
            </span>
          );
        })}
      </div>
    </div>
  );
}

// 族开关(改版 Task 4):默认全开,点击独立切换某族的可见性。用一排独立
// 切换按钮而不是 Segmented——Segmented 是单选语义(同一时刻只有一个
// value),但读者的真实需求是任意子集:可能只想看共识族,也可能想把共识族
// 和异常大额族放在一起比。groups 直接复用页面已经算好的按族分组结果(卡片
// 分组用的同一份),只给「确实有策略」的族一个按钮——族数 <2 时开关没有
// 意义(无从比较),不渲染。
//
// 视觉状态:on = ds-btn--active(蓝描边 + 6% 蓝底 + 蓝字,这套皮里
// FilterButton 的选中语义),off = 默认的描边白底 .ds-btn。曾经给 off 态
// 挂过 --ghost/--subtle 一类修饰,结果关掉的族看起来比选中的族更突出,
// 状态被视觉说反了 —— 现在 off 就是基类本身,只有 on 态额外加一层蓝。
function FamilyToggles({
  groups,
  active,
  onToggle,
}: {
  groups: FamilyGroup[];
  active: Set<FamilyKey>;
  onToggle: (key: FamilyKey) => void;
}) {
  const { t } = useLang();
  if (groups.length < 2) return null;
  return (
    <div
      className="filter-row"
      role="group"
      aria-label={t("按信号族筛选净值曲线")}
      style={{ marginBottom: "var(--s-3)" }}
    >
      {groups.map((g) => {
        const on = active.has(g.key);
        return (
          <button
            key={g.key}
            type="button"
            className={`ds-btn ${on ? "ds-btn--active" : ""}`}
            aria-pressed={on}
            onClick={() => onToggle(g.key)}
            title={t(g.meta.blurb)}
          >
            {t(g.meta.title)} · {g.items.length}
          </button>
        );
      })}
      {/* 「可多选」这层语义必须写出来:一排独立按钮长得像单选,不说明的话
          读者不会想到可以同时开两族。族序的由来(信息强度递减)顺带落在这
          一行 —— 它原本占着页头描述的一整句。 */}
      <span className="filter-row__label">
        {t("族序 = 信息强度递减 · 可多选叠画")}
      </span>
    </div>
  );
}

/* ------------------------------------------------------- metric / cards */

// (?) 提示图标 —— 这套皮的标志性细节:每一个有口径的小标后面跟一个 13px
// 的淡色问号圈,口径写在它所在容器的 title 里(桌面悬停可见)。纯装饰,
// aria-hidden —— 口径文本本身已经挂在外层 title/aria 上,读屏不需要念一个
// 问号。用内联样式画圈而不是引 sprite:本仓库没有 lucide sprite 基建,
// 为一个 13px 的圆再引一套图标管线不划算。
function HelpDot() {
  return (
    <span
      aria-hidden
      style={{
        flex: "0 0 auto",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        width: 13,
        height: 13,
        borderRadius: "var(--r-pill)",
        border: "1px solid var(--ww-text-faint)",
        color: "var(--ww-text-faint)",
        fontSize: 9,
        lineHeight: 1,
      }}
    >
      ?
    </span>
  );
}

// 有口径的列头 = 列名 + 一枚 (?):这套皮的规矩是「每一个有口径的列头都带
// 一个 (?),口径写在它的 title 里」(设计系统 §6)。口径文本仍然挂在外层
// <th title> 上,这里只补那枚可见的圈 —— 否则读者根本不知道这一列还有一段
// 口径可读。inline-flex + gap 4:th 是 nowrap 且常带 .is-right,包一层
// inline-flex 才能让圈跟着文字一起靠右,而不是单独掉到下一行。
function ThHelp({ children }: { children: ReactNode }) {
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
      {children}
      <HelpDot />
    </span>
  );
}

// 单个指标块(Metric):12px 大写小标(+ 口径 (?))· 15px 值 · 12px 副行。
// 扁平等权 —— 一格与另一格之间没有主次,字号一律相同,轻重靠读者在问什么。
// sub 是独立的插槽(不再把副行塞进 value):值行要 nowrap + 省略兜底,副行
// 要换行,两者的排版规则相反,混在一个节点里必然有一边被将就。
function Metric({
  label,
  value,
  sub,
  title,
  span2,
}: {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  title?: string;
  // 占两格:副行本身就长的那几项(胜率的区间 + push 口径、哨兵的基线→近端)
  // 单格宽度会把副行挤成三行。占两格是版式需要,不是"这一项更重要"。
  span2?: boolean;
}) {
  return (
    <div
      style={{ minWidth: 0, ...(span2 ? { gridColumn: "span 2" } : null) }}
      title={title}
    >
      <div className="metric__label">
        <span
          style={{
            minWidth: 0,
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
        >
          {label}
        </span>
        {title ? <HelpDot /> : null}
      </div>
      <div
        className="metric__value"
        style={{
          whiteSpace: "nowrap",
          overflow: "hidden",
          textOverflow: "ellipsis",
        }}
      >
        {value}
      </div>
      {sub != null ? <div className="metric__sub">{sub}</div> : null}
    </div>
  );
}

/**
 * 净值走势图(原「卡片 sparkline」,U6 从卡片移入详情弹窗并放大;本次追加
 * x 轴日期刻度 + 结算点选中交互,再之后又从阶梯改成平滑曲线)。详情弹窗改
 * tab 切换后挂在「总览」tab,与战绩全景一起——见 StrategyDetailDialog
 * 顶部注释。
 *
 * U6 的起点:240×52 的卡片尺寸画不出可读坐标轴,形状又因各自缩放不可横比,
 * 只回答得了"大致涨还是跌"——这件事结算净值的正负号已经答过了,占卡片上
 * 最大一块视觉面积不值当。放大到详情弹窗(接近 1200px 宽)后这两个限制都
 * 不存在了,遂加上坐标轴,让它真正回答"这档的盈亏是怎么走出来的"。
 *
 * width/height 是入参,调用方按场地大小传。曲线路径用 lib/followCardView.ts
 * 的 smoothCurvePath(与页面下方大图 EquityCurve 共用同一个函数)——那个
 * 函数要求调用方传入 sx/sy,这里沿用改版前"局部坐标 + <g transform>
 * 平移"的画法:把 padL/padT/padB 这部分留白从局部坐标系里预先扣掉,再用
 * <g transform="translate(...)"> 整体平移腾出坐标轴文字的位置,局部
 * sx/sy 直接从下面已经算好的绝对坐标 sx/sy 平移得到(细节见下方 localSx/
 * localSy 定义处的注释)。
 *
 * x 轴日期刻度复用 lib/followCardView.ts 的 computeTimeTicks——与页面下方
 * 大图 EquityCurve 同一份选点/格式化逻辑,不新造第二套日期表达。
 *
 * 点选交互:每个数据点对应一次真实结算,不是连续函数的采样——曲线改成
 * 平滑之后这一点反而更容易被忽略(阶梯图的直角转折本身就在提醒"这是离散
 * 事件",平滑曲线看着更像连续过程),所以"选中"的目标必须仍然是这些真实
 * 点本身,不能是鼠标/触摸位置插值出的中间点,标记点本身也要画得比曲线更
 * 显眼(见下方 circle 的 stroke 描边环)。每个结算点渲染一个可视圆点 + 一个
 * 更大的透明命中圆(方便鼠标/触屏精确点中);命中圆同时挂
 * onMouseEnter/onMouseLeave(鼠标悬停)与 onFocus/onBlur(键盘 Tab 聚焦),
 * 两者触发同一个选中态——纯键盘用户 Tab 到某个点也能看到与鼠标悬停完全
 * 相同的信息读出,不是鼠标专属功能(与本文件 EquityCurve 图例 hover 高亮的
 * 既有约定同一原则)。选中结果显示在图表上方的信息条:日期复用
 * fmtDateTime,净值复用 fmtSignedUsd——都是页面已有的格式化函数,不新造
 * 第二套。
 *
 * 这里的标记半径固定、不随点数收缩(与上方 EquityCurve 刻意不同,
 * 2026-08):本组件一次只画一条线,画布接近全宽,点数再多也不会像 EquityCurve
 * 那样十几条线共享一块 720×220 画布挤成珠链——固定显眼的标记只有好处。
 * 两处半径若看着不一样,是同一个"标记要不要显眼"的决定在两种数据密度下
 * 给出的不同答案,不是实现漂移,不要"统一"成同一个值(完整推演见
 * lib/followCardView.ts equityCurveMarkerRadius 顶部注释)。
 *
 * 颜色按终值正负取 up/down 语义色,与「结算净值」的着色一致。
 */
function Sparkline({
  curve,
  width,
  height,
}: {
  curve: { ts: number; cum: number }[];
  width: number;
  height: number;
}) {
  // 选中态:见上方"点选交互"段落。放在任何 early return 之前——Hooks
  // 规则要求每次渲染都无条件调用,不能被下面"空曲线不渲染"的提前 return
  // 跳过(与 EquityCurve 的 hoverId 状态同一处理方式)。索引指向排序后的
  // 结算点数组(下面 pts/单点分支的 curve[0]),不是曲线上的坐标值——
  // 选中的永远是真实结算点,没有"插值出一个索引"这回事。
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);
  const { t } = useLang();
  if (curve.length === 0) return null;
  const net = curve[curve.length - 1]?.cum ?? 0;
  const tone = net >= 0 ? "var(--up-500)" : "var(--down-500)";
  // 字号与下面每个 <text fontSize=...> 用同一个常量,gap 与每个
  // x={padL - AXIS_LABEL_GAP} 用同一个常量——padL 的宽度估算必须按实际会
  // 画出来的字号/偏移量算,三处一旦分开维护、各自改动,负号裁切 bug 会
  // 在下一次调参时重新出现(2026-08 的教训,详见下面 padL 计算处的注释)。
  // AXIS_LABEL_SAFETY 见 EquityCurve 同名常量的注释:估算比例(0.6)经浏览
  // 器实测与本机字体像素级吻合,但字体栈还有 SF Mono/Menlo/系统 monospace
  // 兜底,不同操作系统实际生效的字体前进宽度未必分毫不差,零余量时文字左
  // 边缘恰好落在 x=0——不算裁切,但零容错。2px 纯保险。
  const AXIS_FONT_SIZE = 11;
  const AXIS_LABEL_GAP = 6;
  const AXIS_LABEL_SAFETY = 2;
  // 上下留白改成非对称(原来 padTB=12 对称,上下相同):底部现在要放 x 轴
  // 日期刻度文字,与 EquityCurve 的 padB=26 同一量级(这里字号 10、行距
  // 略紧,26 仍够用)。
  const padT = 12;
  const padB = 26;

  // 选中点信息条:hover/focus 任意结算点时显示该点日期+净值,否则显示
  // 操作提示——不藏进 title/tip-pop,一眼可见(与卡片默认视图同一诚实
  // 展示原则)。单点/多点两个分支共用同一段渲染,提成局部函数——纯 JSX,
  // 不是值得放进 lib/ 的可测纯逻辑,留在组件内部就近复用即可。
  const readout = (pt: { ts: number; cum: number } | null) =>
    pt ? (
      <>
        <span className="mono">{fmtDateTime(pt.ts)}</span>
        <span className="muted"> · </span>
        <span className={`mono ${pnlTone(pt.cum)}`}>
          {fmtSignedUsd(pt.cum)}
        </span>
      </>
    ) : (
      <span className="muted">
        {t("点选或用 Tab 聚焦任意结算点,查看该笔的日期与净值")}
      </span>
    );
  // 固定最小高度,避免"提示文案"与"选中读数"两种内容行高不同时,图表
  // 随选中状态上下跳动。
  const readoutStyle: CSSProperties = {
    marginBottom: "var(--s-1)",
    minHeight: "1.4em",
  };

  // 单点特判(逻辑不变,W/H 换成入参):smoothCurvePath 对唯一点只产出
  // "M x y"(无 C 段),SVG 不会画出任何可见线段;sparklineAreaPath 仍会把
  // 这个孤点和两个底角连成一个与曲线形状无关的楔形色块(见
  // lib/followCardView.ts 顶部注释)。画一条贯穿绘图区的虚线 + 这一个值
  // 本身——只有一个样本点,谈不上走势,虚线明确传达"数据不足以连线"。
  // padL 只需要装下这一个标签,单独按 net 算(下面多点分支按 hi/lo 算)。
  if (curve.length === 1) {
    const pt = curve[0];
    const padL = Math.max(
      56,
      Math.ceil(estimateAxisLabelWidth(net, AXIS_FONT_SIZE)) +
        AXIS_LABEL_GAP +
        AXIS_LABEL_SAFETY,
    );
    const y = padT + (height - padT - padB) / 2;
    // 只有一个点,tMin===tMax → computeTimeTicks 恒返回单个 middle 锚定
    // 刻度(见该函数顶部注释),复用而不是为这一个特判再写一遍日期格式化。
    const tickLabel = computeTimeTicks(pt.ts, pt.ts)[0].label;
    const px = (padL + width) / 2; // 与下方虚线的水平范围 [padL, width] 居中对齐
    const isSelected = selectedIdx === 0;
    return (
      <div>
        <div className="ds-hint" style={readoutStyle} aria-live="polite">
          {readout(isSelected ? pt : null)}
        </div>
        <svg
          viewBox={`0 0 ${width} ${height}`}
          style={{ width: "100%", height: "auto", display: "block" }}
          role="img"
          aria-label={t("唯一一笔已结算:{v}", { v: fmtSignedUsd(net) })}
        >
          <line
            x1={padL}
            y1={y}
            x2={width}
            y2={y}
            stroke={tone}
            strokeWidth={1.6}
            strokeDasharray="3 3"
          />
          <text
            x={padL - AXIS_LABEL_GAP}
            y={y}
            textAnchor="end"
            dominantBaseline="middle"
            fontSize={AXIS_FONT_SIZE}
            fill={tone}
            className="mono"
          >
            {axisFmt(net)}
          </text>
          {/* x 轴日期(唯一一点,居中标注,不画网格线——只有一个点时竖线
              没有可比较对象,不如留白干净)。 */}
          <text
            x={px}
            y={height - 8}
            textAnchor="middle"
            fontSize={10}
            fill="var(--n-500)"
            className="mono"
          >
            {tickLabel}
          </text>
          {/* 可视圆点 + 透明命中圆:同一个点的双重表示,见函数顶部"点选
              交互"注释。role="button":SVG 图形元素没有隐式 role,补一个
              才能被读屏软件识别成可交互控件(与下面 EquityCurve 图例的
              纯文本 <span> 不同,那里文字内容本身就能被朗读)。默认态也带
              白色描边环(不再是"只有选中才有环"),与下面多点分支、
              EquityCurve 的标记点统一——曲线改平滑后,标记必须无条件比线
              本身醒目,不能只在交互态才凸显(见函数顶部"点选交互"注释)。 */}
          <circle
            cx={px}
            cy={y}
            r={isSelected ? 4.5 : 3.2}
            fill={tone}
            stroke="var(--n-0)"
            strokeWidth={isSelected ? 1.5 : 1}
          />
          <circle
            cx={px}
            cy={y}
            r={8}
            fill="transparent"
            tabIndex={0}
            role="button"
            aria-label={t("结算于 {d},净值 {v}", {
              d: fmtDateTime(pt.ts),
              v: fmtSignedUsd(pt.cum),
            })}
            onMouseEnter={() => setSelectedIdx(0)}
            onMouseLeave={() => setSelectedIdx(null)}
            onFocus={() => setSelectedIdx(0)}
            onBlur={() => setSelectedIdx(null)}
            style={{ cursor: "pointer" }}
          />
        </svg>
      </div>
    );
  }

  // 左侧留白按峰值/谷底两个标签(下面会画出来)里较宽的那个动态算。
  // Bug 修复(2026-08):曾经固定 56px(注释写"美元额可能到 5 位数"但没有
  // 真的按位数算),大额亏损时负号(标签最左侧字符)会被裁出 SVG
  // viewBox,显示成看似盈利的正数——与 EquityCurve 的 padL=48 是同一个
  // bug。56 仍作为下限保留,小额场景维持原有留白观感;真正需要更宽时
  // (大额/负数)才会超过这个下限。
  const vals = curve.map((p) => p.cum);
  const lo = Math.min(...vals);
  const hi = Math.max(...vals);
  const padL = Math.max(
    56,
    Math.ceil(
      Math.max(
        estimateAxisLabelWidth(hi, AXIS_FONT_SIZE),
        estimateAxisLabelWidth(lo, AXIS_FONT_SIZE),
      ),
    ) +
      AXIS_LABEL_GAP +
      AXIS_LABEL_SAFETY,
  );
  const plotW = width - padL;
  const plotH = height - padT - padB;

  // y 轴定域:峰值/谷底(下面会画出来的两个标签)。AXIS_PAD 常量与
  // lib/followCardView.ts 的 PAD 保持一致,否则标签位置会和实际画出来的
  // 曲线端点对不上。
  const AXIS_PAD = 4;
  const span = hi - lo;
  const sy = (v: number) =>
    padT +
    (span > 0
      ? AXIS_PAD + (1 - (v - lo) / span) * (plotH - AXIS_PAD * 2)
      : plotH / 2);
  const showZero = lo <= 0 && 0 <= hi;

  // 结算点的真实(ts, cum)列表(按时间排序)——x 轴刻度、逐点选中标记都
  // 按这份数据算;smoothCurvePath 内部对入参做的排序是同一个比较器,这里
  // 各自排一次不会得到不同的点序,保证圆点与它下面那条曲线严丝合缝。
  const pts = [...curve].sort((a, b) => a.ts - b.ts);
  const tMin = pts[0].ts;
  const tSpan = pts[pts.length - 1].ts - tMin;
  const sx = (t: number) =>
    padL + (tSpan > 0 ? ((t - tMin) / tSpan) * plotW : plotW / 2);
  const ticks = computeTimeTicks(tMin, tMin + tSpan);
  const selectedPt = selectedIdx != null ? (pts[selectedIdx] ?? null) : null;

  // 曲线路径:smoothCurvePath 要求调用方传入 sx/sy(统一给 EquityCurve 那种
  // 多策略共享坐标系的场景用,见 lib/followCardView.ts 顶部注释)。这里沿用
  // 改版前"局部坐标 + <g transform> 平移"的画法(下面 JSX 里的
  // translate(padL, padT)):局部 sx/sy 就是上面已经算好的绝对坐标 sx/sy
  // 各减掉一次平移量——不是又推了一遍定域公式,只是把同一个函数在两个
  // 坐标原点下各求值一次,不会出现"两份公式各自维护、互相漂移"的老问题
  // (这正是这次改造前 sy 那段注释在抱怨的事)。
  const localSx = (t: number) => sx(t) - padL;
  const localSy = (v: number) => sy(v) - padT;
  const line = smoothCurvePath(curve, localSx, localSy);
  if (!line) return null;

  return (
    <div>
      <div className="ds-hint" style={readoutStyle} aria-live="polite">
        {readout(selectedPt)}
      </div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        style={{ width: "100%", height: "auto", display: "block" }}
        role="img"
        aria-label={t("结算净值走势,当前 {v}", { v: fmtSignedUsd(net) })}
      >
        {/* 0 基线:只在 0 真的落在这条曲线的取值范围内才画,否则会在可视区
            之外画一条不对应任何东西的线,比不画更误导。 */}
        {showZero ? (
          <line
            x1={padL}
            y1={sy(0)}
            x2={width}
            y2={sy(0)}
            stroke="var(--n-300)"
            strokeWidth={1}
            strokeDasharray="3 3"
          />
        ) : null}
        <text
          x={padL - AXIS_LABEL_GAP}
          y={sy(hi)}
          textAnchor="end"
          dominantBaseline="middle"
          fontSize={AXIS_FONT_SIZE}
          fill="var(--n-500)"
          className="mono"
        >
          {axisFmt(hi)}
        </text>
        {showZero ? (
          <text
            x={padL - AXIS_LABEL_GAP}
            y={sy(0)}
            textAnchor="end"
            dominantBaseline="middle"
            fontSize={AXIS_FONT_SIZE}
            fill="var(--n-400)"
            className="mono"
          >
            $0
          </text>
        ) : null}
        {/* span===0(全部结算点累计值相同)时峰值=谷底,不重复画同一个标签。 */}
        {span > 0 ? (
          <text
            x={padL - AXIS_LABEL_GAP}
            y={sy(lo)}
            textAnchor="end"
            dominantBaseline="middle"
            fontSize={AXIS_FONT_SIZE}
            fill="var(--n-500)"
            className="mono"
          >
            {axisFmt(lo)}
          </text>
        ) : null}
        {/* x 轴日期刻度:浅色竖网格线 + 底部日期标签,与页面下方大图
            EquityCurve 共用同一份 computeTimeTicks,同一种视觉语言。 */}
        {ticks.map((t) => {
          const x = sx(t.ts);
          return (
            <g key={x}>
              <line
                x1={x}
                y1={padT}
                x2={x}
                y2={height - padB}
                stroke="var(--n-200)"
                strokeWidth={1}
                strokeDasharray="2 4"
              />
              <text
                x={x}
                y={height - 8}
                textAnchor={t.anchor}
                fontSize={10}
                fill="var(--n-500)"
                className="mono"
              >
                {t.label}
              </text>
            </g>
          );
        })}
        <g transform={`translate(${padL}, ${padT})`}>
          <path
            d={sparklineAreaPath(line, plotW, plotH)}
            fill={tone}
            opacity={0.1}
          />
          <path d={line} fill="none" stroke={tone} strokeWidth={1.6} />
        </g>
        {/* 逐个结算点的可视圆点 + 透明命中圆,见函数顶部"点选交互"注释:
            曲线是平滑插值,这里遍历的是真实结算点(pts),不是曲线上的任意
            位置——键盘 Tab 与鼠标悬停触发同一个选中态。默认态也带白色描边
            环(不再是"只有选中才有环"):平滑曲线本身看着更像连续过程,
            标记必须无条件比线更醒目,才能让读者确认"数据只在这些点上,
            中间是插值连接"。 */}
        {pts.map((pt, i) => {
          const cx = sx(pt.ts);
          const cy = sy(pt.cum);
          const isSelected = selectedIdx === i;
          return (
            <g key={i}>
              <circle
                cx={cx}
                cy={cy}
                r={isSelected ? 4.5 : 3.2}
                fill={tone}
                stroke="var(--n-0)"
                strokeWidth={isSelected ? 1.5 : 1}
              />
              <circle
                cx={cx}
                cy={cy}
                r={8}
                fill="transparent"
                tabIndex={0}
                role="button"
                aria-label={t("结算于 {d},当时净值 {v}", {
                  d: fmtDateTime(pt.ts),
                  v: fmtSignedUsd(pt.cum),
                })}
                onMouseEnter={() => setSelectedIdx(i)}
                onMouseLeave={() => setSelectedIdx(null)}
                onFocus={() => setSelectedIdx(i)}
                onBlur={() => setSelectedIdx(null)}
                style={{ cursor: "pointer" }}
              />
            </g>
          );
        })}
      </svg>
    </div>
  );
}

// 策略卡标准尺寸(不自适应)。宽度固定值(见下方网格 `repeat(auto-fit,
// ${CARD_WIDTH}px)`,不用 minmax(…, 1fr)——1fr 会把列宽拉伸到随容器变化,
// 380px 容器和 900px 容器下同样 3 列但卡宽能差 100px,三种卡态高度又参差,
// 整片卡片区显得凌乱。
//
// 紧凑化那轮考虑过把 320 缩窄到 280 左右换 1180px 容器下 4 列——算过账发现
// 不划算:6 指标 2×3 网格靠 `minmax(130px, 1fr)` 撑开,2 列需要内容区
// ≥130+16+130=276px;卡宽缩到 280、内边距按下面收紧到 12px 后,内容区只剩
// 280-24=256px,不够 276,网格会从 2 列塌成 1 列,指标区从 3 行变 6 行——
// 宽度省的那点空间,换来的是高度反涨,与"更紧凑"的目标正好相反。保持
// 320 不动,把紧凑化全部压在高度上(见下方 CARD_MIN_HEIGHT)。
const CARD_WIDTH = 320;
// 高度取 normal/low_sample 态(两者结构相同,是三态里内容最多的)的估算自然
// 高度,按紧凑化后的新结构逐块加总(均取 320px 卡宽、真实种子数据里最长的
// 名字/参数提示串为准):
//   卡内 padding(--s-4→--s-3,上下各 12px)          ≈ 24px
//   标题行(emoji+名字+可能的标签)                   1 行 ≈ 36px
//   参数提示(cardParamsHint 只剩差异化门槛,压到 1 行,
//     不再是 paramsHint 全量版本那 3 行)             ≈ 18px
//   6 个核心指标 2×3 网格(结算胜率的 Wilson CI 文本
//     较长,保守按换行 2 行估;行间距收紧到 --s-2=8px,
//     3 行 + 2 道行间距)                             ≈162px
//   元信息行(已结算·持有·运行,含上边框/内边距)       ≈ 39px
//   CardActions(含上边框/内边距,单行按钮)             ≈ 57px
// 合计 ≈336px,取整加一点余量 → 350(比上一轮的 420 少 70,主要来自参数
// 提示 3 行→1 行省下的 ~52px、padding 收紧省的 8px、网格行距收紧省的
// 8px)。minHeight 仍然只是地板:偏高一点不会裁内容,偏低才会让长文案挤出
// 这个"标准尺寸"的假象。
const CARD_MIN_HEIGHT = 350;

function StrategyCard({
  s,
  leading,
  depthLimited,
  historyDays,
}: {
  s: FollowStrategyView;
  leading: boolean;
  // 2026-09-17:详情弹窗深度提示要用,一路从 FollowPage 传下来(见调用处)。
  depthLimited: boolean;
  historyDays: number | null;
}) {
  const { t } = useLang();
  const { showParams } = useDisplay();
  const m = s.metrics;
  const fund = s.fund; // 旧响应可能缺失 → 档案各项显示「—」
  const state = classifyCardState(m);
  // 建议跟单额度(U6 从 CardActions 收进指标网格)所需。
  const acct = s.account;
  const hasPlan = !!acct && acct.rows.length > 0 && acct.suggestedUsd != null;
  const empty = state === "empty";
  // 卡底琥珀条 —— 「需留神的口径」收成一行:衰变哨兵亮牌时先报哨兵读数
  // (它是这张卡当下最该被看见的口径),否则报容量标尺(信号真不真是一回事,
  // 能装下多少跟随资金是另一回事)。哨兵 ok / 样本不足不占这一行 —— 健康是
  // 默认预期,不发奖章;样本不足不装懂。
  const showDecayNote =
    s.decay != null &&
    (s.decay.state === "degraded" || s.decay.state === "watch");
  const showCapNote = m.bookCapSamples > 0 && m.bookCap1cMedian != null;
  return (
    <div
      className="ds-card"
      style={{
        // 卡宽固定 320px(不用 minmax(…,1fr)):1fr 会让同样 3 列在 380px 与
        // 900px 容器下差出 100px 卡宽,三种卡态高度又参差,整片卡片区显得
        // 凌乱。minHeight 只设下限,策略名换行时卡自然长高而不裁内容。
        width: CARD_WIDTH,
        minHeight: CARD_MIN_HEIGHT,
        display: "flex",
        flexDirection: "column",
        // 卡内是一叠 1px 分格的横条(标题 / 门槛 / 指标 / 元信息 / 口径 /
        // 动作),圆角要把每一条的边裁齐。
        overflow: "hidden",
        // 领先卡:蓝描边 + 蓝调抬升阴影,全部走 token,不硬编码色。
        ...(leading
          ? {
              borderColor: "var(--ww-link-border)",
              boxShadow: "var(--shadow-card-leading)",
            }
          : null),
        // 空档(尚无已结算仓位):虚线边框 + 浅灰底 + 无阴影,把「还没轮到它」
        // 和「跑了但没赚到钱」在视觉上分开 —— 见下方 empty 分支注释。
        ...(empty
          ? {
              borderStyle: "dashed",
              borderColor: "var(--ww-border-dashed)",
              background: "var(--ww-surface-muted)",
              boxShadow: "none",
            }
          : null),
      }}
    >
      {/* 标题条:emoji + 档名 + 徽章。emoji 与列表视图共用同一份
          STRATEGY_EMOJI 映射,同一档在两种视图下永远是同一个符号。
          aria-hidden:纯装饰,策略名本身已经是可读的文字标识。 */}
      <div
        style={{
          padding: "var(--s-3)",
          display: "flex",
          alignItems: "center",
          gap: "var(--s-2)",
          flexWrap: "wrap",
          borderBottom: "1px solid var(--ww-border)",
        }}
      >
        <span
          aria-hidden
          style={{ flex: "0 0 auto", fontSize: 18, lineHeight: 1 }}
        >
          {strategyEmoji(s.name)}
        </span>
        <strong style={{ fontSize: "var(--t-lg)", fontWeight: 600 }}>
          {t(s.name)}
        </strong>
        {/* 反向对照标记:紧跟名字,先于状态类标签 —— 它是档位的身份属性
            (这一档永远买对面),不是会变的运行状态,故用灰底名称标签。 */}
        {s.params.reverse === true ? <Tag>{t("反向对照")}</Tag> : null}
        {/* 影子档(拆单聚合 P23):只做纸面记录、不推送。公开读数里没有它,只有带令牌的
            管理视图看得到这个标签。 */}
        {s.params.shadow === true ? <Tag>{t("影子档")}</Tag> : null}
        {leading ? <Tag variant="up">{t("本窗口领先")}</Tag> : null}
        {/* 样本不足:读数存在,但 Wilson 区间宽到不该据此下判断 —— 琥珀是
            「需留神的口径」,不是错误。 */}
        {state === "low_sample" ? (
          <Tag variant="warn">
            {t("样本不足 · {n} 仓", { n: m.settledCount })}
          </Tag>
        ) : null}
        {!s.enabled ? <Tag variant="warn">{t("已停用")}</Tag> : null}
        {/* 衰变哨兵徽章:只亮 watch/degraded 两态 —— ok 不发奖章(健康是
            默认预期),insufficient 不装懂(样本不足连「健康」都不敢说)。
            证据在详情面板的哨兵 Metric。两态都走琥珀:watch 与 degraded
            同属「需留神的口径」,只是程度不同(文案区分),灰底在这套皮里
            只表示「这是个名字」,拿来标运行状态会把状态降级成分类名。 */}
        {s.decay?.state === "degraded" ? (
          <Tag variant="warn">{t("⚠ 疑似衰变")}</Tag>
        ) : s.decay?.state === "watch" ? (
          <Tag variant="warn">{t("衰变观察")}</Tag>
        ) : null}
      </div>
      {/* 门槛条(见 cardParamsHint 注释):只留跨档差异化门槛 —— 全部档统一的
          三项(单价/偏离护栏/退出规则)挪进了详情弹窗,不是丢了。门槛说明
          永不截断,超长换行(overflowWrap:anywhere)。
          2026-09-14:整条受 display.showParams 管 —— 关掉时连同它的边框一起
          不渲染(而不是渲染一个空条),卡片在视觉上就像从来没有这一行。 */}
      {showParams ? (
        <div
          style={{
            padding: "var(--s-2) var(--s-3)",
            borderBottom: "1px solid var(--ww-border)",
            fontSize: "var(--t-sm)",
            lineHeight: 1.5,
            color: "var(--ww-text-muted)",
            overflowWrap: "anywhere",
          }}
        >
          {cardParamsHint(s.params, t)}
        </div>
      ) : null}
      {empty ? (
        // 空档:新档刚上线时全是这个状态。六个指标位**不摊成六个「—」**——
        // 沿用正常卡样式会显示一堆写满「—」的同样大小的卡,容易被误判成
        // 「新档都不工作」。一句等待态 + 虚线灰底就够了。
        <div
          style={{
            flex: 1,
            padding: "var(--s-7) var(--s-3)",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            gap: 6,
            textAlign: "center",
          }}
        >
          <span style={{ fontSize: 15 }}>
            {m.openCount > 0 ? t("尚无已结算仓位") : t("尚无仓位")}
          </span>
          <span
            style={{ fontSize: "var(--t-sm)", color: "var(--ww-text-muted)" }}
          >
            {m.openCount > 0
              ? t("持有 {n} 仓 · 等待首次结算", { n: m.openCount })
              : t("等待信号命中")}
          </span>
        </div>
      ) : (
        // 6 个核心指标 2×3 网格。320px 卡宽下固定两列(不用 auto-fit:列数
        // 不该随内容长度在同一片卡片区里跳来跳去)。
        <div
          style={{
            padding: "var(--s-3)",
            display: "grid",
            gridTemplateColumns: "1fr 1fr",
            gap: "var(--s-2) var(--s-4)",
          }}
        >
          <Metric
            label={t("结算净值")}
            title={t("已结算仓位累计已实现盈亏(不含持仓浮盈)")}
            value={
              <span className={pnlTone(m.totalRealized)}>
                {fmtSignedUsd(m.totalRealized)}
              </span>
            }
          />
          <Metric
            label="ROI"
            title={t("结算净值 ÷ 已投入本金(仅已结算仓)")}
            value={
              m.roi == null ? (
                <span className="muted">—</span>
              ) : (
                <span className={pnlTone(m.roi)}>
                  {m.roi >= 0 ? "+" : MINUS}
                  {Math.abs(m.roi * 100).toFixed(1)}%
                </span>
              )
            }
          />
          {/* 平均年化:小样本外推极不可靠(真实数据出现过 2.6 天窗口外推
              +20205% 的先例)。title 里把「短窗口外推不可靠」原样带上——与
              战绩全景的同一个 Metric 完全同源,不是另写一份可能措辞不一致
              的说明。 */}
          <Metric
            label={t("平均年化")}
            title={t(
              "结算净值 ÷ 峰值占用资金 × 365 ÷ 运行天数。把策略当一只小基金:按历史峰值备足本金、自成立日起折算年化。短窗口/小样本外推极不可靠,仅供横向对比;无结算仓或运行不足 1 天显示 —",
            )}
            value={
              fund?.annualizedRoi == null ? (
                <span className="muted">—</span>
              ) : (
                <span className={pnlTone(fund.annualizedRoi)}>
                  {fmtAnnualized(fund.annualizedRoi)}
                </span>
              )
            }
          />
          {/* 胜率与它的 Wilson 区间分成值行/副行:50% / 8 仓 和 58% / 24 仓
              不该长得一样重,区间宽度就是这份轻重。 */}
          <Metric
            label={t("结算胜率")}
            title={t(
              "盈利仓 ÷(盈利+亏损)仓 · Wilson 95% 置信区间;平局不计入分母",
            )}
            value={
              m.winRate == null ? (
                <span className="muted">—</span>
              ) : (
                `${Math.round(m.winRate * 100)}%`
              )
            }
            sub={m.winRate == null ? undefined : winRateCILabel(m)}
          />
          <Metric
            label={t("最大回撤")}
            title={t("净值曲线从峰值到后续谷底的最大跌幅(美元)")}
            value={
              <span className={m.maxDrawdown > 0 ? "down" : "muted"}>
                {m.maxDrawdown > 0
                  ? `${MINUS}$${fmtUsd0(m.maxDrawdown)}`
                  : "$0"}
              </span>
            }
          />
          <Metric
            label={t("建议跟单额度")}
            title={t(
              "= 历史峰值占用 × 1.25(按单仓金额向上取整),即恰好接住全部历史信号的最小资金 + ~25% 冗余;历史窗口口径,未来峰值可能更高。推导细节与五档精确回放见「查看详情 → 账户推演」",
            )}
            value={
              hasPlan ? (
                `$${fmtUsd0(acct!.suggestedUsd!)}`
              ) : (
                <span className="muted">—</span>
              )
            }
            sub={hasPlan ? t("备付现金 · 无杠杆") : undefined}
          />
        </div>
      )}
      {/* 元信息行:运行状态(已结算/持有/运行天数),不是战绩读数 —— 空档
          态照样有值,不显示成「—」。marginTop:auto 把它连同下面两条压到卡底,
          minHeight 撑出来的富余空间留给上面的指标区。 */}
      <div
        style={{
          marginTop: "auto",
          padding: "10px var(--s-3)",
          borderTop: "1px solid var(--ww-border)",
          display: "flex",
          gap: "var(--s-2)",
          flexWrap: "wrap",
          fontSize: "var(--t-sm)",
          color: "var(--ww-text-muted)",
        }}
      >
        <span>{t("已结算 {n} 仓", { n: m.settledCount })}</span>
        <span>{t("持有 {n}", { n: m.openCount })}</span>
        {fund?.runDays != null ? (
          <span>{t("运行 {n} 天", { n: Math.floor(fund.runDays) })}</span>
        ) : null}
      </div>
      {showDecayNote || showCapNote ? (
        <div
          style={{
            padding: "var(--s-2) var(--s-3)",
            borderTop: "1px solid var(--ww-border)",
            background: "var(--ww-warn-wash-2)",
            fontSize: "var(--t-sm)",
            lineHeight: 1.5,
          }}
          title={
            showDecayNote
              ? t(
                  "序贯监控这档策略是否在失效:已结算仓折成市场级观察点,前段做基线,后段跑单侧 CUSUM 盯下行漂移。哨兵只亮牌,不自动停用任何档",
                )
              : t(
                  "开仓瞬间盘口 +1¢ 带内深度的中位数 —— 跟随资金把成交价推高 1¢ 之前最多能吃的金额。详情面板有 +3¢ 档与覆盖率",
                )
          }
        >
          {showDecayNote
            ? t("基线 {a}¢ → 近端 {b}¢ · 市场点 {n}", {
                a: ((s.decay!.baselinePoint ?? 0) * 100).toFixed(1),
                b: ((s.decay!.recentPoint ?? 0) * 100).toFixed(1),
                n: s.decay!.marketPoints,
              })
            : t("容量(+1¢) ~${a} · n={n}", {
                a: fmtUsd0(m.bookCap1cMedian!),
                n: m.bookCapSamples,
              })}
        </div>
      ) : null}
      <CardActions
        s={s}
        depthLimited={depthLimited}
        historyDays={historyDays}
      />
    </div>
  );
}

// 均延迟成本 / 均执行滑点的派生计算。策略详情弹窗(Task 3)里战绩全景
// (StrategyFullMetrics)与成本四段分解(CostChain)两区都要展示这两个数——
// 在 StrategyDetailDialog 层级算一次、两区传参复用,避免同一个 reduce 在
// 同一次弹窗渲染里跑两遍(两区口径一致,分别再算一遍也不会得到不同数字,
// 纯粹是浪费)。
type DelayExecAverages = {
  avgDelayCents: number | null;
  delaySamples: number;
  avgExecCents: number | null;
  execSamples: number;
};

function computeDelayExecAverages(
  positions: FollowPositionRow[],
): DelayExecAverages {
  // 均延迟成本:仅统计有 formation_price 的仓位(老仓位/取价失败不进样本),
  // 每仓等权算术平均;样本数以 n=N 标注,提醒读者小样本不可过度解读。
  const delayVals = positions
    .map(rowDelayCents)
    .filter((c): c is number => c != null);
  const avgDelayCents =
    delayVals.length > 0
      ? delayVals.reduce((sum, c) => sum + c, 0) / delayVals.length
      : null;
  // 均执行滑点:仅统计有盘口快照的仓位(执行层上线后的新仓),每仓等权平均。
  const execVals = positions
    .map(rowExecCents)
    .filter((c): c is number => c != null);
  const avgExecCents =
    execVals.length > 0
      ? execVals.reduce((sum, c) => sum + c, 0) / execVals.length
      : null;
  return {
    avgDelayCents,
    delaySamples: delayVals.length,
    avgExecCents,
    execSamples: execVals.length,
  };
}

/**
 * 卡片瘦身(改版 Task 2)后被下沉的 10 个指标,从原 StrategyCard 原样搬迁
 * 而来,Task 3 挂进策略详情弹窗「战绩全景」区(StrategyDetailDialog)。
 * tab 化后与净值走势同挂在「总览」tab——两者本是一体,见该函数顶部注释。
 * 用「整体搬迁函数体」而不是删掉重写,是为了保证这些 Metric 的 title
 * (例如「平均年化」那条解释了短窗外推不可靠)不经过人手转录、零丢失风险。
 * U6 之后「平均年化」这一条在卡片正文里也有一份同源渲染(见 StrategyCard),
 * 是有意的重复——详情本就该有全景,不是漏删。
 *
 * delayExec 由调用方算好传入(见上面 computeDelayExecAverages 的注释),
 * 不在本函数内部重算;avgSlipCents 只在本区使用,仍然就地算。
 */
function StrategyFullMetrics({
  s,
  delayExec,
}: {
  s: FollowStrategyView;
  delayExec: DelayExecAverages;
}) {
  const { t } = useLang();
  const m = s.metrics;
  const fund = s.fund; // 旧响应可能缺失 → 档案各项显示「—」
  const slip = m.slippageCost;
  // 均 ¢ 差/仓:所有仓位(open+settled,追价成本在进场即产生)的单仓 ¢ 差算术平均。
  // 简单口径 —— 每仓等权、不按 usd 加权;目的只是把美元合计还原成可横比的偏离度。
  const allPos = [...s.open, ...s.settled];
  const avgSlipCents =
    allPos.length > 0
      ? allPos.reduce((sum, p) => sum + rowSlipCents(p), 0) / allPos.length
      : null;
  const { avgDelayCents, delaySamples, avgExecCents, execSamples } = delayExec;
  return (
    <>
      {/* 扁平等权网格:全部读数同一字号、同一格宽 —— 这里没有主次,谁重要
          取决于读者在问什么。跨两格的三项(胜率/哨兵/净盈亏)是因为它们的
          副行本身就长,不是因为它们更重要。 */}
      <div className="metric-grid">
        <Metric
          label={t("平均年化")}
          title={t(
            "结算净值 ÷ 峰值占用资金 × 365 ÷ 运行天数。把策略当一只小基金:按历史峰值备足本金、自成立日起折算年化。短窗口/小样本外推极不可靠,仅供横向对比;无结算仓或运行不足 1 天显示 —",
          )}
          value={
            fund?.annualizedRoi == null ? (
              <span className="muted">—</span>
            ) : (
              <span className={pnlTone(fund.annualizedRoi)}>
                {fmtAnnualized(fund.annualizedRoi)}
              </span>
            )
          }
        />
        <Metric
          label={t("已结算 · 持有")}
          title={t("已结算平仓数 · 当前持仓待结算数")}
          value={
            <>
              {m.settledCount}
              <span className="muted"> · </span>
              {m.openCount}
            </>
          }
        />
        {/* 结算净值 / 结算胜率 / 最大回撤:卡片与列表的三个主读数在全景里
            同样有一份 —— 详情本就该是全景,重复不是漏删。 */}
        <Metric
          label={t("结算净值")}
          title={t("已结算仓位累计已实现盈亏(不含持仓浮盈)")}
          value={
            <span className={pnlTone(m.totalRealized)}>
              {fmtSignedUsd(m.totalRealized)}
            </span>
          }
          sub={
            m.roi == null
              ? undefined
              : `ROI ${m.roi >= 0 ? "+" : MINUS}${Math.abs(m.roi * 100).toFixed(1)}%`
          }
        />
        <Metric
          label={t("结算胜率")}
          title={t(
            "盈利仓 ÷(盈利+亏损)仓 · Wilson 95% 置信区间;平局不计入分母",
          )}
          value={
            m.winRate == null ? (
              <span className="muted">—</span>
            ) : (
              `${Math.round(m.winRate * 100)}%`
            )
          }
          sub={
            m.winRate == null ? undefined : (
              <>
                {winRateCILabel(m)}
                <span> · </span>
                {t("push 不进分母")}
              </>
            )
          }
          span2
        />
        <Metric
          label={t("最大回撤")}
          title={t("净值曲线从峰值到后续谷底的最大跌幅(美元)")}
          value={
            <span className={m.maxDrawdown > 0 ? "down" : "muted"}>
              {m.maxDrawdown > 0 ? `${MINUS}$${fmtUsd0(m.maxDrawdown)}` : "$0"}
            </span>
          }
        />
        <Metric
          label={t("累计追价成本")}
          title={t(
            "旧称「累计滑点」。份额 ×(自己入场价 − 聪明钱建仓均价)之和(美元)。正=追高多付的成本;负≠捡便宜(常是行情已反向/接飞刀)。注意:这不是盘口执行滑点——纸面按报价快照成交,价差/深度等执行成本未计入。中性展示,请结合单仓 ¢ 差与已实现盈亏一起看",
          )}
          /* 配色中性:追价成本不是盈亏,不用涨绿跌红。 */
          value={slip >= 0 ? `$${fmtUsd0(slip)}` : `${MINUS}$${fmtUsd0(-slip)}`}
          sub={
            avgSlipCents != null
              ? t("均 {c}/仓", { c: fmtSignedCents(avgSlipCents) })
              : undefined
          }
        />
        <Metric
          label={t("协议费(taker)")}
          title={t(
            "开仓瞬间按 gamma feeSchedule 算的协议 taker 费之和(仅已结算仓)。公式 fee = 份额 × rate × p ×(1−p);对定额买单等价于 金额 × rate ×(1−p) —— 随成交价单调递减,冷门票才是相对最贵的($500 @0.2 约 4%、@0.5 约 2.5%、@0.9 约 0.5%)。「Polymarket 零手续费」已于 2026-08-04 实测作废:头部 100 市场 72 个收费、占 24h 量 57.8%,横跨 7 个品类。这一项通常远大于盘口执行滑点。费率表是当前值,老仓不回填,故带 n= 覆盖率",
          )}
          /* 配色中性:费用是成本不是盈亏。 */
          value={
            m.feeSamples === 0 ? (
              <span className="muted">—</span>
            ) : (
              `${MINUS}$${fmtUsd0(m.feeCost)}`
            )
          }
          sub={
            m.feeSamples === 0 ? (
              "n=0"
            ) : (
              <>
                n={m.feeSamples}
                {m.feeUnknown > 0
                  ? t(" · {n} 仓未知", { n: m.feeUnknown })
                  : null}
              </>
            )
          }
        />
        <Metric
          label={t("容量(+1¢ · +3¢)")}
          title={t(
            "开仓瞬间 ask 簿的带内深度中位数:把成交价推出最优价 +1¢/+3¢ 之前,跟随资金最多能吃的美元额。回答「这个信号能装下多少钱」—— 信号是真的但只有 $3k 深,跟随者必须知道。中位数抗离群(一次厚簿会把均值拉爆);盘口无历史,2026-08-28 前的老仓无此快照,故带 n= 覆盖率。纯归因展示,不参与开仓与盈亏",
          )}
          /* 配色中性:容量是盘口事实,不是盈亏。 */
          value={
            m.bookCapSamples === 0 ||
            m.bookCap1cMedian == null ||
            m.bookCap3cMedian == null ? (
              <span className="muted">—</span>
            ) : (
              <>
                ${fmtUsd0(m.bookCap1cMedian)}
                <span className="muted"> · </span>${fmtUsd0(m.bookCap3cMedian)}
              </>
            )
          }
          sub={
            m.bookCapSamples === 0 ||
            m.bookCap1cMedian == null ||
            m.bookCap3cMedian == null
              ? "n=0"
              : `n=${m.bookCapSamples}`
          }
        />
        <Metric
          label={t("衰变哨兵")}
          title={t(
            "序贯监控这档策略是否在失效:已结算仓折成市场级观察点(同市场多仓共享同一次结算,只算一点),前段做基线,后段跑单侧 CUSUM 盯下行漂移。观察线 2.5σ、报警线 4σ;逐仓贡献与 walk-forward 同口径((已实现−协议费)÷份额,概率点)。哨兵只亮牌,不自动停用任何档 —— 生产参数永不自动改",
          )}
          value={
            !s.decay || s.decay.state === "insufficient" ? (
              <span className="muted">{t("样本不足")}</span>
            ) : (
              <span
                style={
                  s.decay.state === "degraded"
                    ? { color: "var(--ww-warn)" }
                    : undefined
                }
              >
                {s.decay.state === "degraded"
                  ? t("⚠ 疑似衰变")
                  : s.decay.state === "watch"
                    ? t("衰变观察")
                    : t("健康")}
              </span>
            )
          }
          sub={
            !s.decay || s.decay.state === "insufficient"
              ? t("市场点 {n}(需 ≥15)", { n: s.decay?.marketPoints ?? 0 })
              : t("基线 {a}¢ → 近端 {b}¢ · 市场点 {n}", {
                  a: ((s.decay.baselinePoint ?? 0) * 100).toFixed(1),
                  b: ((s.decay.recentPoint ?? 0) * 100).toFixed(1),
                  n: s.decay.marketPoints,
                })
          }
          span2
        />
        <Metric
          label={t("净盈亏(含追价+协议费)")}
          title={t(
            "三档口径里最接近实盘的一档:已实现盈亏 − 追价成本 − 协议费。上面的「已实现盈亏」是纸面档,不含任何执行成本。⚠️ 口径范围:三项都只在【协议费已知】的那批已结算仓上计算,而不是拿部分覆盖的费用去减全量盈亏(那会得到一个介于两档之间、无法解释的数)。协议费自 2026-08 起才采集、老仓不回填,所以这一档目前只覆盖一个子集;随着老仓陆续结算完毕会自然收敛到全量",
          )}
          value={
            m.feeSamples === 0 ? (
              <span className="muted">—</span>
            ) : (
              <span className={pnlTone(m.netAfterCostsCovered)}>
                {fmtSignedUsd(m.netAfterCostsCovered)}
              </span>
            )
          }
          sub={
            m.feeSamples === 0
              ? "n=0"
              : t("覆盖 {a}/{b} 仓", {
                  a: m.feeSamples,
                  b: m.settledCount,
                })
          }
          span2
        />
        <Metric
          label={t("均延迟成本")}
          title={t(
            "有形成价的仓位的(进场价 − 形成价)¢ 算术平均。正=共识形成后我们追贵了 —— 检测+执行延迟造成的可优化成本;与「累计追价成本」(vs 聪明钱均价、含拿不到的信息租金)口径不同。老仓位无形成价,不进样本",
          )}
          /* 配色中性:延迟成本不是盈亏;|¢|>10 琥珀,与进场偏离护栏阈一致。 */
          value={
            avgDelayCents == null ? (
              <span className="muted">—</span>
            ) : (
              <span style={slipWarnStyle(avgDelayCents)}>
                {fmtSignedCents(avgDelayCents)}
              </span>
            )
          }
          sub={avgDelayCents == null ? undefined : `n=${delaySamples}`}
        />
        <Metric
          label={t("均执行滑点")}
          title={t(
            "有盘口快照的仓位的(模拟成交均价 − 报价入场价)¢ 算术平均 —— 真实执行成本(跨价差+吃深度)的实测估计。开仓瞬间抓 CLOB 订单簿、按本仓名义金额模拟市价吃单;盘口无历史,执行层上线前的老仓不进样本",
          )}
          /* 配色中性:执行滑点是成本不是盈亏。 */
          value={
            avgExecCents == null ? (
              <span className="muted">—</span>
            ) : (
              fmtSignedCents(avgExecCents)
            )
          }
          sub={avgExecCents == null ? undefined : `n=${execSamples}`}
        />
        <Metric
          label={t("开始时间")}
          title={t(
            "策略上线(成立)日期;运行时间与年化都以此为锚。老库缺创建时间时回退首仓开仓日",
          )}
          value={
            fund?.startTs != null ? (
              fmtDate(fund.startTs)
            ) : (
              <span className="muted">—</span>
            )
          }
        />
        <Metric
          label={t("运行时间")}
          title={t("自开始时间至今的时长(策略持续在跑,含无信号的空窗期)")}
          value={
            fund?.runDays != null ? (
              fmtHold(fund.runDays * 86400, t)
            ) : (
              <span className="muted">—</span>
            )
          }
        />
        <Metric
          label={t("最大占用资金")}
          title={t(
            "历史上任一时刻同时持有仓位的本金峰值(扫描线口径,open 仓占用至结算才释放)。即照此策略实盘需准备的本金,也是「平均年化」的分母",
          )}
          value={
            fund ? (
              `$${fmtUsd0(fund.maxConcurrentUsd)}`
            ) : (
              <span className="muted">—</span>
            )
          }
          sub={fund ? t("平均年化的分母") : undefined}
        />
      </div>
      {/* 卡底说明条压到一行:只留会改变读数的两句(成本类是成本不是盈亏、
          带 n= 的要连样本量读)。「为负不标绿/为正不标红」的完整论证与
          「均延迟成本 >10¢ 转琥珀」的分界仍在对应格自己的 (?) 里。 */}
      <div className="note-strip">
        {t(
          "成本三项(追价 / 协议费 / 容量)是成本不是盈亏,一律中性色;带 n= 的读数须连样本量一起读。",
        )}
        {m.avgHoldingDays != null ? (
          <> {t("平均持有 {d} 天", { d: m.avgHoldingDays.toFixed(1) })}</>
        ) : null}
      </div>
    </>
  );
}

const fmtPct = (u: number | null) =>
  u == null ? "—" : `${(u * 100).toFixed(0)}%`;

/**
 * 成本四段分解(策略详情弹窗「成本分解」tab,改版 Task 3 唯一新增的信息
 * 组织)。追价成本→延迟成本→执行滑点→协议费四项此前是四个并列的 Metric(见
 * StrategyFullMetrics),读者看不出它们是一条链——串起来才回答「纸面盈亏
 * 和实盘差在哪」。呈现选横向流程条(auto-fit 网格 + label 前缀箭头)而不是
 * 纵向列表:详情弹窗够宽(见 DETAIL_DIALOG_WIDTH),横向能让"链式推进"的
 * 阅读顺序一眼可见;窄窗口下网格自动换行到单列,退化成事实上的纵向列表,
 * 不会溢出(与 StrategyFullMetrics 的指标网格同一套机制,已验证不溢出)。
 *
 * ⚠️ 这条链不是严格可加总的:四项口径互不相同(追价成本 vs 聪明钱均价、
 * 延迟成本 vs 信号形成价、执行滑点 vs 报价入场、协议费是协议抽成),链尾
 * 「净盈亏(含成本)」目前只把追价成本 + 协议费两项实际计入净额(与
 * lib/follow.ts netAfterCostsCovered 的定义一致),延迟成本/执行滑点是
 * 归因诊断读数,不重复计入——不能因为摆成一条链就暗示四项相减得到链尾数字。
 */
function CostChain({
  s,
  delayExec,
}: {
  s: FollowStrategyView;
  delayExec: DelayExecAverages;
}) {
  const { t } = useLang();
  const m = s.metrics;
  const { avgDelayCents, delaySamples, avgExecCents, execSamples } = delayExec;
  // 追价成本用「已结算仓」口径(slippageCostSettled),不是战绩全景那个
  // open+settled 全量的 slippageCost —— 这条链最终要和协议费、净盈亏在
  // 同一批已结算仓上对得上,持有中仓位还没有已实现盈亏,没有"实盘差多少"
  // 这回事。
  const slip = m.slippageCostSettled;
  return (
    <>
      {/* 口径先行:这条链不是可加总的,这句话必须在四个数字之前被读到,
          不能放脚注。 */}
      <div
        style={{
          padding: "var(--s-3) var(--s-4)",
          borderBottom: "1px solid var(--ww-border)",
          fontSize: "var(--t-base)",
          lineHeight: "var(--lh-note)",
          color: "var(--ww-text-muted)",
        }}
      >
        {t(
          "只看已结算仓。链尾净盈亏只计入追价成本与协议费,延迟成本 / 执行滑点是归因诊断读数,不重复计入。",
        )}
      </div>
      <div
        className="metric-grid"
        style={{ gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))" }}
      >
        <Metric
          label={t("追价成本")}
          title={t(
            "已结算仓的追价成本合计:份额 ×(自己入场价 − 聪明钱建仓均价)之和(美元)。链的起点——我们比聪明钱买贵了多少,含拿不到的信息租金。口径与战绩全景「累计追价成本」相同但只算已结算仓,为了能与下面的协议费、净盈亏在同一批仓上相减。中性色:是成本不是盈亏",
          )}
          value={slip >= 0 ? `$${fmtUsd0(slip)}` : `${MINUS}$${fmtUsd0(-slip)}`}
          sub={t("链的起点 · 已结算仓口径")}
        />
        <Metric
          label={t("→ 延迟成本")}
          title={t(
            "有形成价的仓位的(进场价 − 形成价)¢ 算术平均。正=共识形成后我们追贵了 —— 检测+执行延迟造成的可优化成本;与「追价成本」(vs 聪明钱均价、含拿不到的信息租金)口径不同。老仓位无形成价,不进样本",
          )}
          value={
            avgDelayCents == null ? (
              <span className="muted">—</span>
            ) : (
              <span style={slipWarnStyle(avgDelayCents)}>
                {fmtSignedCents(avgDelayCents)}
              </span>
            )
          }
          sub={
            avgDelayCents == null
              ? undefined
              : t("n={n} · 检测 + 执行延迟", { n: delaySamples })
          }
        />
        <Metric
          label={t("→ 执行滑点")}
          title={t(
            "有盘口快照的仓位的(模拟成交均价 − 报价入场价)¢ 算术平均 —— 真实执行成本(跨价差+吃深度)的实测估计。开仓瞬间抓 CLOB 订单簿、按本仓名义金额模拟市价吃单;盘口无历史,执行层上线前的老仓不进样本",
          )}
          value={
            avgExecCents == null ? (
              <span className="muted">—</span>
            ) : (
              fmtSignedCents(avgExecCents)
            )
          }
          sub={
            avgExecCents == null
              ? undefined
              : t("n={n} · 跨价差 + 吃深度", { n: execSamples })
          }
        />
        <Metric
          label={t("→ 协议费")}
          title={t(
            "开仓瞬间按 gamma feeSchedule 算的协议 taker 费之和(仅已结算仓)。公式 fee = 份额 × rate × p ×(1−p);对定额买单等价于 金额 × rate ×(1−p) —— 随成交价单调递减,冷门票才是相对最贵的($500 @0.2 约 4%、@0.5 约 2.5%、@0.9 约 0.5%)。「Polymarket 零手续费」已于 2026-08-04 实测作废:头部 100 市场 72 个收费、占 24h 量 57.8%,横跨 7 个品类。费率表是当前值,老仓不回填,故带 n= 覆盖率",
          )}
          value={
            m.feeSamples === 0 ? (
              <span className="muted">—</span>
            ) : (
              `${MINUS}$${fmtUsd0(m.feeCost)}`
            )
          }
          sub={
            m.feeSamples === 0 ? (
              "n=0"
            ) : (
              <>
                n={m.feeSamples}
                {m.feeUnknown > 0
                  ? t(" · {n} 仓未知", { n: m.feeUnknown })
                  : null}
              </>
            )
          }
        />
      </div>
      {/* 链尾:净盈亏(含成本)。沉底色框与上面四项拉开层级——它是链的结论,
          不是并列的第五项。覆盖率标注(feeSamples/settledCount)必须跟着数字
          一起出现,否则读者会把"费用已知"的子集误读成全量,这正是
          lib/follow.ts netAfterCostsCovered 注释警告过的坑。 */}
      <div
        style={{
          margin: "0 var(--s-4) var(--s-4)",
          padding: "14px var(--s-4)",
          background: "var(--ww-surface-sunken)",
          borderRadius: "var(--r-btn)",
        }}
      >
        <Metric
          label={t("⇒ 净盈亏(含追价成本+协议费)")}
          title={t(
            "三档口径里最接近实盘的一档:已实现盈亏 − 追价成本 − 协议费。上面的「已实现盈亏」是纸面档,不含任何执行成本。⚠️ 口径范围:三项都只在【协议费已知】的那批已结算仓上计算,而不是拿部分覆盖的费用去减全量盈亏(那会得到一个介于两档之间、无法解释的数)。协议费自 2026-08 起才采集、老仓不回填,所以这一档目前只覆盖一个子集;随着老仓陆续结算完毕会自然收敛到全量",
          )}
          value={
            m.feeSamples === 0 ? (
              <span className="muted">—</span>
            ) : (
              <span
                className={pnlTone(m.netAfterCostsCovered)}
                style={{ fontSize: 18 }}
              >
                {fmtSignedUsd(m.netAfterCostsCovered)}
              </span>
            )
          }
          sub={
            m.feeSamples === 0
              ? "n=0"
              : t("覆盖 {a}/{b} 仓", {
                  a: m.feeSamples,
                  b: m.settledCount,
                })
          }
        />
      </div>
      {/* 覆盖率口径是这一区最容易被误读的地方,一条说明讲清楚;「为什么只
          覆盖一个子集」的来龙去脉在链尾那格的 (?) 里。 */}
      <div className="note-strip">
        {t(
          "三项只在协议费已知的那批已结算仓上计算(覆盖率见 n=),不是拿部分费用去减全量盈亏。",
        )}
      </div>
    </>
  );
}

// 卡片底部动作行:一个「查看详情」弹窗入口(合并原「账户推演」「操作历史」
// 两个按钮——内容没丢,并进同一个弹窗的两个区,见下方 StrategyDetailDialog)。
// 细节全部收进弹窗,卡片保持紧凑。仅展示,不参与任何决策。
//
// U6:「建议跟单额度」从这一行收进了卡片正文的指标网格(见 StrategyCard),
// 这里不再重复渲染,按钮行只剩「查看详情」一个。
//
// 与更早版本的一处行为差异:更早版本在 !hasPlan && !hasHistory 时整行
// 隐藏(两个弹窗各自都没数据可看,按钮就没有意义)。合并后「查看详情」还
// 解锁了恒有内容的「总览」tab(战绩全景部分)——哪怕 0 仓位,策略的创建
// 日期/运行天数依然有值(见 lib/follow.ts computeFundMetrics 的 startTs
// ?? firstEntryTs),所以这里不整行隐藏。
function CardActions({
  s,
  depthLimited,
  historyDays,
}: {
  s: FollowStrategyView;
  depthLimited: boolean;
  historyDays: number | null;
}) {
  const [detailOpen, setDetailOpen] = useState(false);
  const { t } = useLang();
  return (
    <div
      style={{
        padding: "10px var(--s-3)",
        borderTop: "1px solid var(--ww-border)",
        display: "flex",
        alignItems: "center",
      }}
    >
      {/* 卡底动作行右端的蓝色文字入口(不是描边按钮):整张卡本身就是这一档
          的入口,再加一个 32px 描边钮会和上面那叠横条抢重量。 */}
      <button
        type="button"
        onClick={() => setDetailOpen(true)}
        title={t(
          "总览(净值走势 · 战绩全景) · 深度分析 · 成本分解 · 账户推演 · 操作历史 · 仓位明细",
        )}
        style={{
          marginLeft: "auto",
          appearance: "none",
          border: 0,
          background: "none",
          padding: 0,
          color: "var(--ww-link)",
          font: "400 var(--t-base)/1.5 var(--ww-font)",
          cursor: "pointer",
        }}
      >
        {t("查看详情")} →
      </button>
      <StrategyDetailDialog
        s={s}
        open={detailOpen}
        onClose={() => setDetailOpen(false)}
        depthLimited={depthLimited}
        historyDays={historyDays}
      />
    </div>
  );
}

// 弹窗内容:建议跟单额度(含推导)+ 平均占用/效率 + 五档推演表 + 口径说明。
// 反事实精确回放:固定 $/仓 + 仓位独立 ⇒「若账户只备 $X」按开仓顺序重演是
// 精确值(资金不够即错过、结算即释放),不是估计。
function AccountPlanDialog({ acct }: { acct: AccountPlan }) {
  const { t } = useLang();
  const suggestedRow =
    acct.rows.find((r) => r.accountUsd === acct.suggestedUsd) ?? null;
  return (
    <>
      {/* 推导先行:建议额度怎么来的、平均占用多少 —— 读表之前就该知道的两
          件事。完整推导(恰好接住全部信号的最小资金、按单仓金额向上取整)在
          卡片「建议跟单额度」那格的 (?) 里,这里只留会改变读数的口径。 */}
      <div
        style={{
          padding: "var(--s-3) var(--s-4)",
          borderBottom: "1px solid var(--ww-border)",
          fontSize: "var(--t-base)",
          lineHeight: "var(--lh-note)",
          color: "var(--ww-text-muted)",
        }}
      >
        {t("= 历史峰值占用 ${v} + ~25% 冗余(历史窗口口径,未来峰值可能更高)", {
          v: fmtUsd0(acct.recommendedUsd ?? 0),
        })}
        {" · "}
        {t("平均占用 ${v}", { v: fmtUsd0(acct.avgOccupiedUsd) })}
        {acct.utilization != null
          ? t(" · 峰值额度下使用效率 {pct}", {
              pct: fmtPct(acct.utilization),
            })
          : ""}
        {suggestedRow?.annualizedRoi != null ? (
          <>
            {" · "}
            {t("按此额度年化")}{" "}
            <span className={pnlTone(suggestedRow.annualizedRoi)}>
              {fmtAnnualized(suggestedRow.annualizedRoi)}
            </span>
          </>
        ) : null}
      </div>
      {/* 卡已经是外框,这里的 wrap 只保留「装不下时横向滚动」这一个职责,
          边框/阴影/圆角全部让给外面那张卡。 */}
      <div
        className="ds-table-wrap"
        style={{
          border: 0,
          borderRadius: 0,
          boxShadow: "none",
          background: "transparent",
        }}
      >
        <table className="ds-table">
          <thead>
            <tr>
              <th
                title={t("若账户只备这么多钱(0.25/0.5/0.75/1/1.25 × 峰值占用)")}
              >
                {t("若账户")}
              </th>
              <th title={t("按开仓顺序回放:资金不足即错过该信号")}>
                {t("接住 · 错过")}
              </th>
              <th
                className="is-right"
                title={t("接住且已结算仓位的已实现盈亏合计(不含浮盈)")}
              >
                {t("落袋")}
              </th>
              <th
                className="is-right"
                title={t(
                  "落袋 ÷ 账户额 × 365 ÷ 运行天数;无结算仓或运行不足 1 天为 —",
                )}
              >
                {t("年化")}
              </th>
              <th
                className="is-right"
                title={t("时间加权平均占用 ÷ 账户额(含零仓闲置期)")}
              >
                {t("效率")}
              </th>
              <th
                className="is-right"
                title={t(
                  "资金不够而错过的那些信号,事后按已结算口径合计的盈亏 —— 中性色:是「没接住」,不是亏损",
                )}
              >
                {t("错过的钱")}
              </th>
            </tr>
          </thead>
          <tbody>
            {acct.rows.map((r) => {
              const isSuggested = r.accountUsd === acct.suggestedUsd;
              const total = r.taken + r.missed;
              const takenPct = total > 0 ? (r.taken / total) * 100 : 0;
              return (
                // 行级强调是禁忌(整行染色会把"这一档是建议值"说成"这一行更
                // 重要"):建议档只把账户额本身标成蓝色 + 一个名称标签,比例条
                // 也跟着换成蓝,行底色保持与其余行完全一致。
                <tr key={r.accountUsd}>
                  <td data-label={t("若账户")}>
                    <span
                      style={
                        isSuggested ? { color: "var(--ww-link)" } : undefined
                      }
                    >
                      ${fmtUsd0(r.accountUsd)}
                    </span>
                    {isSuggested ? (
                      <>
                        {" "}
                        <Tag variant="brand">{t("建议")}</Tag>
                      </>
                    ) : r.accountUsd === acct.recommendedUsd ? (
                      <>
                        {" "}
                        <Tag>{t("恰接住")}</Tag>
                      </>
                    ) : null}
                  </td>
                  {/* 比例条一眼看出哪一档开始「钱不够用」—— 数字之外再给一条
                    长度,不必逐行心算 taken/(taken+missed)。 */}
                  <td data-label={t("接住 · 错过")} className="cell-wrap">
                    <span style={{ display: "block", minWidth: 0, flex: 1 }}>
                      <span style={{ display: "block", textAlign: "right" }}>
                        {r.taken}{" "}
                        <span className="muted">
                          · {t("错过 {n}", { n: r.missed })}
                        </span>
                      </span>
                      <span
                        className="split-bar"
                        style={{ marginTop: 6 }}
                        aria-hidden
                      >
                        <span
                          style={{
                            width: `${takenPct}%`,
                            background: isSuggested
                              ? "var(--ww-link)"
                              : "var(--ww-text-faint)",
                          }}
                        />
                      </span>
                    </span>
                  </td>
                  <td className="is-right" data-label={t("落袋")}>
                    <span className={pnlTone(r.realizedPnl)}>
                      {fmtSignedUsd(r.realizedPnl)}
                    </span>
                  </td>
                  <td className="is-right" data-label={t("年化")}>
                    {r.annualizedRoi == null ? (
                      <span className="muted">—</span>
                    ) : (
                      <span className={pnlTone(r.annualizedRoi)}>
                        {fmtAnnualized(r.annualizedRoi)}
                      </span>
                    )}
                  </td>
                  <td className="is-right" data-label={t("效率")}>
                    {fmtPct(r.utilization)}
                  </td>
                  {/* 中性色:错过的钱是「没接住」,不是亏损,不用涨绿跌红。 */}
                  <td className="is-right muted" data-label={t("错过的钱")}>
                    {r.missedPnl === 0 ? "$0" : fmtSignedUsd(r.missedPnl)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {/* 只留会改变读数的那句:这几列是精确回放不是估计。回放规则与「效率」
          的定义各自留在对应列头的 title 里。 */}
      <div className="note-strip">
        {t(
          "回放是精确值不是估计:每仓固定 $/信号且互相独立,资金不够即错过、结算即释放。",
        )}
      </div>
    </>
  );
}

/* ------------------------------------------------------ action history */

// 操作历史事件:每仓一条「买入」(entry_ts,附信号形成时间),已结算再加一条
// 「兑现」(exit_ts)。仅记录已执行的纸面动作——被新鲜度闸门/偏离护栏拦下、
// 或(推演意义上)资金外的信号不产生仓位行,自然不在此表。
type HistoryEvent = {
  ts: number;
  kind: "open" | "settle";
  p: FollowPositionRow;
};

// 倒序(最新在前);同一时刻「兑现」排在「买入」上方——同刻时兑现在时间线上
// 是更靠后的动作(entry==exit 的零时长异常仓也因此顺序自然)。
function buildHistory(positions: FollowPositionRow[]): HistoryEvent[] {
  const events: HistoryEvent[] = [];
  for (const p of positions) {
    events.push({ ts: p.entry_ts, kind: "open", p });
    if (p.status === "settled" && p.exit_ts != null) {
      events.push({ ts: p.exit_ts, kind: "settle", p });
    }
  }
  return events.sort(
    (a, b) =>
      b.ts - a.ts || (a.kind === b.kind ? 0 : a.kind === "settle" ? -1 : 1),
  );
}

function HistoryDialog({ positions }: { positions: FollowPositionRow[] }) {
  const { t } = useLang();
  const events = buildHistory(positions);
  const buys = events.filter((e) => e.kind === "open").length;
  if (events.length === 0) {
    return (
      <div style={{ padding: "var(--s-4)" }}>
        <div className="ds-empty">
          {t(
            "该策略尚无操作历史 —— 信号命中并开出第一仓后,这里会按时间倒序记录买入与兑现",
          )}
        </div>
      </div>
    );
  }
  return (
    <>
      <div
        style={{
          padding: "var(--s-3) var(--s-4)",
          borderBottom: "1px solid var(--ww-border)",
          fontSize: "var(--t-base)",
          lineHeight: "var(--lh-note)",
          color: "var(--ww-text-muted)",
        }}
      >
        {/* 「倒序 · 纸面模拟」已在区块标题条的口径半句里,这里不重复;留下
            的是会改变读数的那句:这张表不是全部信号,只是已执行的动作。 */}
        {t(
          "{a} 次买入 · {b} 次兑现 · 仅记录已执行动作,被护栏 / 新鲜度闸门拦下的信号不在此列",
          { a: buys, b: events.length - buys },
        )}
      </div>
      <div
        className="ds-table-wrap"
        style={{
          border: 0,
          borderRadius: 0,
          boxShadow: "none",
          background: "transparent",
        }}
      >
        <table className="ds-table">
          <thead>
            <tr>
              <th title={t("动作发生时刻(本地时区),悬停看完整时间")}>
                {t("时间")}
              </th>
              <th
                title={t(
                  "买入 = 信号触发后现价开仓(绿);兑现 = 市场结算平仓(蓝)。输赢由右侧「金额 / 盈亏」的颜色回答,不由动作徽章回答",
                )}
              >
                {t("动作")}
              </th>
              <th>{t("市场 · 结果")}</th>
              <th
                className="is-right"
                title={t(
                  "买入行 = 进场价,下附信号形成时间与检测延迟;兑现行 = 结算价,下附持有时长",
                )}
              >
                {t("价格")}
              </th>
              <th
                className="is-right"
                title={t("买入行 = 投入本金;兑现行 = 已实现盈亏")}
              >
                {t("金额 / 盈亏")}
              </th>
            </tr>
          </thead>
          <tbody>
            {events.map((e, i) => (
              <tr key={`${e.p.condition_id}-${e.p.outcome}-${e.kind}-${i}`}>
                <td
                  className="muted"
                  data-label={t("时间")}
                  title={new Date(e.ts * 1000).toLocaleString("zh-CN")}
                >
                  {fmtDateTime(e.ts)}
                </td>
                {/* 动作徽章只回答「这一行是买还是卖」:买入走绿(全站「买」的
                  语义色),兑现走蓝(可点/流程节点)。输赢交给金额列的颜色,
                  一个色块只承担一件事。 */}
                <td data-label={t("动作")}>
                  {e.kind === "open" ? (
                    <Tag variant="up">{t("买入")}</Tag>
                  ) : (
                    <Tag variant="brand">{t("兑现")}</Tag>
                  )}
                </td>
                {/* 市场名永不截断:超长换行(cell-wrap),不撑出横向滚动。 */}
                <td data-label={t("市场 · 结果")} className="cell-wrap">
                  <MarketCell p={e.p} />
                </td>
                <td className="is-right" data-label={t("价格")}>
                  {e.kind === "open" ? (
                    <>
                      {cents(e.p.entry_price)}
                      {e.p.formation_ts != null ? (
                        <div className="metric__sub">
                          {t("信号 {d} · 延迟 {n} 分", {
                            d: fmtDateTime(e.p.formation_ts),
                            n: Math.max(
                              0,
                              Math.round(
                                (e.p.entry_ts - e.p.formation_ts) / 60,
                              ),
                            ),
                          })}
                        </div>
                      ) : null}
                    </>
                  ) : (
                    <>
                      {e.p.exit_price != null ? (
                        cents(e.p.exit_price)
                      ) : (
                        <span className="muted">—</span>
                      )}
                      <div className="metric__sub">
                        {t("持有 {v}", {
                          v: fmtHold(
                            (e.p.exit_ts ?? e.p.entry_ts) - e.p.entry_ts,
                            t,
                          ),
                        })}
                      </div>
                    </>
                  )}
                </td>
                <td className="is-right" data-label={t("金额 / 盈亏")}>
                  {e.kind === "open" ? (
                    <span className="muted">${fmtUsd0(e.p.size_usd)}</span>
                  ) : (
                    <span className={pnlTone(e.p.realized_pnl ?? 0)}>
                      {fmtSignedUsd(e.p.realized_pnl ?? 0)}
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {/* 卡底说明条删掉:「金额 / 盈亏」一列两义已写在该列表头的 title 里
          (买入行=本金、兑现行=已实现盈亏),「只记已执行动作」已在表上方那
          条说明里 —— 两句都有去处,不必在表下再讲一遍。 */}
    </>
  );
}

/* ------------------------------------------------------ detail dialog */

// 尽量占满视口宽:五区共存,取原两个独立弹窗里较宽的那个——操作历史表格
// 原本就是 1200(见上面 HistoryDialog 曾经的调用点);账户推演原本是 680,
// 共用 1200 只是给它的表格多一点留白,不会挤压或产生新的换行。
//
// 响应式(bug 修复,2026-08):曾经是裸的数字 1200,窄视口下用户反馈弹窗
// 底部出现横向滚动条、右侧内容被截断。改成 CSS min() 表达式——大屏按
// 1200 走(原设计宽度),视口不够宽时按 92vw 收窄,直接把"够不够宽"的
// 决定权交给视口,不依赖 Modal 内部 flex 收缩的隐式行为(那个隐式行为
// 这次一并加固了,见 ui.tsx Modal 的 minWidth:0 注释)。Modal 的 width
// prop 因此从 number 放宽到 number | string。
const DETAIL_DIALOG_WIDTH = "min(1200px, 92vw)";
// 净值走势图(U6 从卡片移入的 Sparkline)尺寸:宽度按弹窗内容区域的量级取
// (1200 减掉 Modal/section 的内边距后大致这个数量级,SVG 本身靠 viewBox +
// width:100% 响应式伸缩,数字不用精确到像素);高度取协调方给的 160-200px
// 区间中段。
const DETAIL_SPARK_WIDTH = 1120;
const DETAIL_SPARK_HEIGHT = 180;

// tab 内容区地板高度(五区改 tab 切换新增):四个 tab 内容量差异很大——
// 「总览」(净值走势+战绩全景)与「操作历史」相差近 10 倍(操作历史每笔仓位
// 1-2 行,几十仓的档能到几十行)。不给地板的话切到内容少的 tab(成本分解/
// 账户推演)弹窗会突然收缩,来回切换观感跳动。取实测最大的"可预期"tab
// (总览,内容量只随指标是否为空小幅变化,不随仓位数暴涨)作为地板:1400px
// 桌面宽度下 getBoundingClientRect 量得净值走势 230px + 区块间 gap 24px +
// 战绩全景 181px ≈ 435px,取整加一点余量。超过地板的内容(操作历史)不再
// 单独滚动,交给 Modal 自身已有的 maxHeight:85vh + overflow:auto,不重复
// 造一套滚动机制。
const DETAIL_TAB_MIN_HEIGHT = 440;

type DetailTab =
  "overview" | "analysis" | "cost" | "account" | "history" | "positions";

// 详情弹窗里的一个区块 = 一张白卡:卡内标题条(14/600 区块名 + 400 muted 的
// 一句口径)→ 内容 → 可选的卡底说明条。抽成一个纯展示组件,六个 tab 用同一
// 套外壳,不在六处各写一遍同样的三段结构。note 走灰条(口径 / 设计说明);
// 2026-10-30 起不再有琥珀变体 —— 琥珀只留给运行时异常,口径一律灰条。
function DetailSection({
  title,
  meta,
  children,
  note,
  flush,
}: {
  title: string;
  meta?: string;
  children: ReactNode;
  note?: string;
  /**
   * 纯呈现开关(不改内容/顺序):子内容自带卡壳(仓位表、深度分析块)时置
   * true —— 子组件用自己的 flush 把内层框归零,这里同时不裁 overflow:
   * 那些块里的 (?) 点开是绝对定位的弹出层,一裁触屏读者就再也读不到口径。
   */
  flush?: boolean;
}) {
  return (
    <section
      className="ds-card"
      style={flush ? undefined : { overflow: "hidden" }}
    >
      <div className="card-bar">
        <span style={{ fontWeight: 600 }}>{title}</span>
        {meta ? (
          <span
            style={{
              fontWeight: 400,
              color: "var(--ww-text-muted)",
              minWidth: 0,
            }}
          >
            {meta}
          </span>
        ) : null}
      </div>
      {children}
      {note ? (
        <div className="note-strip">{note}</div>
      ) : null}
    </section>
  );
}

/**
 * 策略详情弹窗(改版 Task 3,U6 追加区 1;先把"五区平铺向下罗列"改成 tab
 * 切换,后又追加第五个 tab):内容分进五个 tab:
 *   总览     净值走势(Sparkline)+ 战绩全景(StrategyFullMetrics)一起放——
 *            走势是战绩的视觉引导,拆成两个 tab 反而要来回切才能对照着看,
 *            这两块本质是同一件事的两种呈现,不拆
 *   成本分解 成本四段分解,本任务唯一新增的信息组织,见 CostChain
 *   账户推演 AccountPlanDialog 内容原样(只换容器,内容一字不改)
 *   操作历史 HistoryDialog 内容原样(只换容器,内容一字不改)
 *   仓位明细 该策略的仓位表(已结算/持有中),2026-08 追加——直接复用首页
 *            「仓位明细」区同一套 SettledTable/OpenTable + Segmented,见
 *            下方渲染处注释。放在最后一位:前四个 tab 的相对顺序原样不动
 *            (不打乱已有的心智模型),仓位明细是这五个 tab 里颗粒度最细的
 *            "原始数据"视图——总览是整体战绩,成本分解/账户推演是从同一批
 *            仓位算出来的汇总结论,操作历史把仓位转成买入/兑现的时间线
 *            叙事,仓位明细才是这些结论背后逐仓的原始行,放在最后正好是
 *            "从宏观结论到最细粒度明细"这条阅读顺序的终点,也与首页本身把
 *            「仓位明细」放在净值曲线之后、页面最底部的位置照应。
 * avgDelayCents/avgExecCents 在本层算一次(computeDelayExecAverages),
 * 通过 delayExec 传给"总览""成本分解"两个 tab 的消费者,不重复 reduce。
 * 设计见 docs/plans/2026-08-12-follow-page-card-redesign-design.md §3.2,
 * tab 化 · 内边距 · minHeight 的实测依据见对应提交说明。
 */
function StrategyDetailDialog({
  s,
  open,
  onClose,
  depthLimited,
  historyDays,
}: {
  s: FollowStrategyView;
  open: boolean;
  onClose: () => void;
  // 2026-09-17:历史深度受限时,正文顶部加一行提示(见下方渲染处)——两个
  // 入口 CardActions 与 StrategyListRow 都要传,漏一个就会有一半入口看到
  // 半份仓位历史却没有任何提示。
  depthLimited: boolean;
  historyDays: number | null;
}) {
  const [tab, setTab] = useState<DetailTab>("overview");
  const { t } = useLang();
  const { showParams } = useDisplay();
  // 详情要登录才能看(2026-09-15)。门放在**弹窗内部**而不是两个入口按钮上 ——
  // CardActions(卡片)与 StrategyListRow(列表行)各有一个入口,挡在这里两处
  // 自动覆盖,不会有一处漏改。同一思路见 lib/freePlanKinds.clampKindsForPlan。
  //
  // 这是**展示层**的门,不是访问控制:对已登录用户(free/paid),数据本来
  // 就在 /api/follow 的响应里,决心绕过的人读 network 面板即可 —— 这里的
  // 作用是把「看详情」变成注册转化点。对匿名访客,这层展示门之下已经有了
  // 一层真实的数据边界(2026-09-17 加的 applyHistoryDepth):匿名响应的
  // open[]/settled[] 本身就是空数组,不是"数据都在,只是弹窗不给看" ——
  // 数据分级已经在 API 侧做完,不再是留给下一个读者去办的事。
  const { signedIn } = useSession();
  // 仓位明细 tab 内部的二级切换(已结算/持有中),与首页同名 state
  // (posTab/PosTab)是同一个概念在不同作用域的两份独立状态——特意不提到
  // FollowPage 层通过 prop 共享:那样会把"在详情弹窗里切了一下 tab"和
  // "首页仓位明细跟着一起变"绑在一起,这是两个读者预期不到的联动,弹窗
  // 是"看这一档的细节",不该反过来影响首页正在看的视图。
  const [posTab, setPosTab] = useState<PosTab>("settled");
  // tab 是弹窗级 state、不持久化:每次 open 从 false→true 都要回到"总览"
  // (这是"看某一档的细节",不是用户的长期偏好)。但组件本身在 open=false
  // 时只是提前 return null(见下面),并不会卸载——普通 useState 不会自己
  // 重置,必须主动比较 open 是否变化。用"渲染期间比较 prop 变化"而不是
  // useEffect:后者在 commit 之后才跑,open 翻转的第一帧会先画出上次选中
  // 的 tab、再跳回总览,这里把重置和 open 的变化钉在同一次渲染里,不闪烁。
  // posTab 同一套逻辑一起重置——不然关掉「持有中」态的弹窗、换一档策略再
  // 打开,会莫名其妙直接落在「持有中」而不是默认的「已结算」。
  const [prevOpen, setPrevOpen] = useState(open);
  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) {
      setTab("overview");
      setPosTab("settled");
    }
  }
  // Modal 自己在 !open 时也会返回 null;这里提前短路,避免弹窗关闭期间
  // 每次父组件重渲染(如 30s 自动刷新)都要为页面上 12 张卡各算一遍
  // delayExec、拼一遍 allPos。上面两个 useState 必须留在这行之前——Hooks
  // 规则要求每次渲染都无条件调用,不能被这个提前 return 跳过。
  if (!open) return null;

  if (!signedIn) {
    return (
      <Modal open={open} onClose={onClose} title={t("查看详情需要登录")}>
        <div style={{ padding: "var(--s-4)" }}>
          <p>
            {t(
              "策略详情包含净值走势、战绩全景、成本分解与仓位明细，登录后即可查看。",
            )}
          </p>
          <p className="ds-hint">
            {t("用 Discord 或 Telegram 登录，无需密码。")}
          </p>
          <p style={{ marginTop: "var(--s-4)" }}>
            <a className="ds-btn ds-btn--primary" href="/login">
              {t("去登录")}
            </a>
          </p>
        </div>
      </Modal>
    );
  }

  const m = s.metrics;
  const allPos = [...s.open, ...s.settled];
  const delayExec = computeDelayExecAverages(allPos);
  const acct = s.account;
  const hasPlan = !!acct && acct.rows.length > 0 && acct.suggestedUsd != null;
  // 仓位明细 tab 用的两份表:与首页 FollowPage 里 settledRows/openRows 的
  // 构造方式(map 贴策略名 + 已结算按结算时间倒序)完全一致,只是这里天然
  // 只有一档策略,不需要再走首页那套"多策略拼一起 + 按 stratFilter 筛选"
  // 的逻辑——直接用 s.settled/s.open 即可。放在 !open 短路之后:关闭状态
  // 不必为每张卡都算一遍。当前价惰性取价(useCurrentPrices)在 OpenTable
  // 组件内部,只有真正挂载 OpenTable 时才发起请求(见下方渲染处与该 hook
  // 顶部注释)——这里只是拼数组,不涉及网络请求的时机。
  const settledRows: LabeledRow[] = s.settled
    .map((p) => ({ ...p, strategyName: s.name }))
    .sort((a, b) => (b.exit_ts ?? 0) - (a.exit_ts ?? 0));
  const openRows: LabeledRow[] = s.open.map((p) => ({
    ...p,
    strategyName: s.name,
  }));

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={
        <span
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: "var(--s-2)",
            flexWrap: "wrap",
          }}
        >
          <span aria-hidden style={{ fontSize: 20, lineHeight: 1 }}>
            {strategyEmoji(s.name)}
          </span>
          <span>{t("{name} · 策略详情", { name: t(s.name) })}</span>
          {s.params.reverse === true ? <Tag>{t("反向对照")}</Tag> : null}
          {s.params.shadow === true ? <Tag>{t("影子档")}</Tag> : null}
          {/* 与卡片/列表同一套:两态都走琥珀,灰底只留给名称标签。 */}
          {s.decay?.state === "degraded" ? (
            <Tag variant="warn">{t("⚠ 疑似衰变")}</Tag>
          ) : s.decay?.state === "watch" ? (
            <Tag variant="warn">{t("衰变观察")}</Tag>
          ) : null}
        </span>
      }
      width={DETAIL_DIALOG_WIDTH}
    >
      {/* 历史深度受限提示(2026-09-17,历经 2026-09-18 三次改稿)。这条线
          必须按"数字从哪来"画,不能按"在哪个 tab"画——第一次改稿试过按 tab
          归类("成本分解只覆盖最近 N 天"),结果是一句假话:成本分解里的
          追价成本/协议费/净盈亏三项读的是 s.metrics,深度分析里的反事实
          退出读的是 s.exitCounterfactual,两者都在 /api/follow 里于
          buildFollowView/withExitCounterfactual 阶段算好、早于 applyHistoryDepth
          裁剪,是全历史聚合,不受档位影响;同一个 tab 里另一些数字——
          延迟/滑点均值、仓位行、买入/兑现记录、深度分析的逐仓图表——却是
          拿裁剪后的 s.open/s.settled 现场算的,只覆盖窗口内。好几个 tab
          因此天然混着两种口径,按 tab 归类第一次就撞上了这个事实。改按
          "这个数字算自服务端聚合、还是现场从仓位表算出来"分两句话说,这
          条线不会因为以后有人往某个 tab 里加一个新指标就变假。
          第三次改稿:第二版把"操作历史"当整个 tab 的名字点了进去——这句
          话此刻恰好为真(那个 tab 目前 100% 是拿 allPos 现场算的,见
          HistoryDialog/buildHistory),但真假系于"以后永远不会有人往那个
          tab 加一个全历史数字"这个偶然事实,不是数字本身的来源,所以改成
          直接说这些行是什么——每仓一条「买入」(entry_ts)、已结算再加一条
          「兑现」(exit_ts)。"深度分析里的逐仓图表"不受影响、原样保留——
          它没有断言整个 tab 是哪一种,只是限定到 tab 内一个具体部分(逐仓
          图表),该 tab 里全历史的那部分(反事实退出)已经写进第一句,两句
          话对同一个 tab 的不同部分各自归对了边;tab 名字只能用来限定到它
          内部的具体一块,不能用来断言整个 tab 属于哪一侧。账户推演 tab 读
          的是 s.account,不在这两类里,不受影响,不提及。 */}
      {depthLimited ? (
        <p className="ds-hint">
          {t(
            "净盈亏、ROI、胜率、成本合计与反事实退出合计,是服务端按完整历史算好的战绩汇总数字,不受档位影响。延迟与滑点均值、仓位行、买入/兑现记录,以及深度分析里的逐仓图表,是现场从仓位表算出来的,仅覆盖最近 {n} 天。",
            { n: historyDays ?? 0 },
          )}
        </p>
      ) : null}
      {/* 完整参数提示(paramsHint 全量版本,一字不改):卡片紧凑化那轮把
          全部档统一的三项(单价/偏离护栏/退出规则)从卡上拿掉了,不是丢掉——
          详情弹窗承接完整版,读者想看这档的确切规则,点开详情就有。门槛说明
          永不截断,超长换行。
          2026-09-14:参数隐藏后这一块整段不渲染 —— 详情弹窗从「战绩 + 规则」
          变成纯战绩,其余六个 tab 一个不少。 */}
      {showParams ? (
        <div
          style={{
            fontSize: "var(--t-base)",
            lineHeight: "var(--lh-note)",
            color: "var(--ww-text-muted)",
            overflowWrap: "anywhere",
            marginBottom: "var(--s-4)",
          }}
        >
          {paramsHint(s.params, t)}
        </div>
      ) : null}

      {/* tab 切换:复用页面上"卡片/列表"视图切换同一个 Segmented 组件,不
          新造 tab 组件。className="ds-segmented--wrap" 是防御性的——六个
          选项本身够短,桌面/主流窄屏都不会真的换行,但 375px 是本项目实测
          踩过 .ds-segmented 溢出坑的宽度(见 globals.css 该修饰类注释),
          按同一条既有约定处理,不单独验证"这次到底会不会溢出"。 */}
      <Segmented<DetailTab>
        ariaLabel={t("策略详情分区")}
        className="ds-segmented--wrap"
        options={[
          { label: t("总览"), value: "overview" },
          // 深度分析紧跟总览:总览是结论,深度分析是对同一批仓位的深挖
          // (赔率校准/分布/走势),阅读顺序自然;其余 tab 相对顺序不动
          // (与追加「仓位明细」时同一条"不打乱已有心智模型"的纪律)。
          { label: t("深度分析"), value: "analysis" },
          { label: t("成本分解"), value: "cost" },
          { label: t("账户推演"), value: "account" },
          { label: t("操作历史"), value: "history" },
          { label: t("仓位明细"), value: "positions" },
        ]}
        value={tab}
        onChange={setTab}
      />

      {/* 每个区块都是一张白卡:卡内标题条 → 内容 → 灰色说明条 / 琥珀口径条。
          区块之间 24px。 */}
      <div
        style={{
          minHeight: DETAIL_TAB_MIN_HEIGHT,
          marginTop: "var(--s-4)",
          display: "flex",
          flexDirection: "column",
          gap: "var(--s-6)",
        }}
      >
        {tab === "overview" ? (
          <>
            <DetailSection
              title={t("净值走势")}
              meta={t("· 累计已实现盈亏 · 不含持仓浮盈")}
              /* 只留会改变读数的那句;「标记点为什么画得比线醒目」是画法说明,
                 不占页面(推演留在 Sparkline 顶部的代码注释里)。 */
              note={t(
                "结算点才是真实数据,曲线只是连接方式 —— 净值只在结算这一刻变化。",
              )}
            >
              <div style={{ padding: "14px var(--s-4)" }}>
                {m.equityCurve.length > 0 ? (
                  <Sparkline
                    curve={m.equityCurve}
                    width={DETAIL_SPARK_WIDTH}
                    height={DETAIL_SPARK_HEIGHT}
                  />
                ) : (
                  <div className="ds-empty">
                    {t("暂无已结算仓位 — 有仓位结算后这里会画出净值走势")}
                  </div>
                )}
              </div>
            </DetailSection>

            <DetailSection title={t("战绩全景")}>
              <StrategyFullMetrics s={s} delayExec={delayExec} />
            </DetailSection>
          </>
        ) : tab === "analysis" ? (
          // 每个 tab = 一张 section 卡,内容直接铺在卡里。面板自身是一叠白卡,
          // 所以走 flush:面板把每一块的卡壳归零(只留 1px 分格线),外层
          // DetailSection 也不裁 overflow —— 块内 (?) 点开是绝对定位的弹出层
          // (globals.css .tip-pop:focus::after),裁掉触屏就读不到口径。
          <DetailSection title={t("深度分析")} flush>
            {/* rows 直接喂 open+settled:open 仓只进面板头部「不计入」说明,
                所有指标只看 settled(口径见 DeepAnalysisPanel 顶部注释)。 */}
            <DeepAnalysisPanel
              rows={allPos}
              exitCounterfactual={s.exitCounterfactual}
              flush
            />
          </DetailSection>
        ) : tab === "cost" ? (
          <DetailSection
            title={t("成本分解")}
            meta={t("· 四项口径不同,不是同口径数字的简单相加")}
          >
            <CostChain s={s} delayExec={delayExec} />
          </DetailSection>
        ) : tab === "account" ? (
          <DetailSection
            title={t("账户推演 · 该备多少钱")}
            meta={
              hasPlan
                ? t("· 建议 ${v} · Polymarket 无杠杆", {
                    v: fmtUsd0(acct!.suggestedUsd!),
                  })
                : undefined
            }
          >
            {hasPlan ? (
              <AccountPlanDialog acct={acct!} />
            ) : (
              <div style={{ padding: "var(--s-4)" }}>
                <div className="ds-empty">
                  {t("该档暂无账户推演数据(尚无仓位,或建议额度不可用)")}
                </div>
              </div>
            )}
          </DetailSection>
        ) : tab === "history" ? (
          <DetailSection
            title={t("操作历史")}
            meta={t("· 倒序 · 纸面模拟,无真实成交")}
          >
            <HistoryDialog positions={allPos} />
          </DetailSection>
        ) : (
          // 同「深度分析」tab:一张 section 卡,二级切换 + 表直接铺在卡里,
          // 表用 flush 把自己的卡壳归零(不然就是卡中卡)。原来那句"这是
          // 首页同一套表、已按这一档筛好"删掉 —— 弹窗标题已写明是哪一档,
          // 表长什么样一眼就看得见,不需要先解释一遍。
          <DetailSection title={t("仓位明细")} flush>
            <div
              className="filter-row"
              style={{
                padding: "10px var(--s-4)",
                borderBottom: "1px solid var(--ww-border)",
              }}
            >
              <Segmented<PosTab>
                ariaLabel={t("仓位状态")}
                options={[
                  {
                    label: t("已结算 · 落袋({n})", { n: settledRows.length }),
                    value: "settled",
                  },
                  {
                    label: t("持有中 · 待结算({n})", { n: openRows.length }),
                    value: "open",
                  },
                ]}
                value={posTab}
                onChange={setPosTab}
              />
              {posTab === "open" ? (
                <span className="ds-hint">{t("不显示浮盈")}</span>
              ) : null}
            </div>
            {/* SettledTable/OpenTable 与首页完全同一个组件、同一批列,一字
                未改——「策略」列在这里逐行都是同一个值(纯冗余,弹窗标题
                已经写明是哪一档),真机实测两张表在弹窗当前内容区宽度下都
                不触发横向滚动,用不着为一个空跑的假设特意拆出第二套渲染
                逻辑。 */}
            {posTab === "settled" ? (
              <SettledTable
                rows={settledRows}
                emptyText={t("该策略尚无已结算的纸面仓位")}
                flush
              />
            ) : (
              <OpenTable
                rows={openRows}
                emptyText={t("该策略当前没有持仓中的纸面仓位")}
                flush
              />
            )}
          </DetailSection>
        )}
      </div>
    </Modal>
  );
}

/* --------------------------------------------------------- list view */

// 列表视图(卡片/列表切换):**全部档位一张整表,不按族分小节**。
// 行序按信号族分组(FAMILY_ORDER,信息强度递减)+ 族内原有顺序,复用 groups
// ——与卡片视图同一份分组结果,保证两种视图的策略顺序看起来是"同一件事的
// 两种画法",不是两套互相对不上的排序。族名以灰底名称标签的形式跟在策略名
// 后面,不独占一列(实测过:族独立成列要额外吃一份列内边距,而族名最多 4 字,
// 并进策略格更省宽度)。
//
// 为什么不切成"一族一张卡":列表视图存在的意义就是"全部档并排横向对比"。
// 一旦按族切成四张卡,每张卡自带一份表头,同一列在四张卡里各自算列宽,
// 结算净值/ROI/胜率这些数就不再上下对齐 —— 横向对比这件事当场作废,
// 那正是卡片视图已经在做的事,两种视图会退化成同一种。这条已裁决过一次
// (Etherscan 换皮时被改成分族卡片,用户实测后要求改回),列表不重开讨论。
//
// **不提供点列头排序**:小样本下按 ROI/结算净值排序,会让"3 仓刚好赢 2 仓"
// 的运气档窜到第一名,排序动作本身就在撒谎——这与卡片"不做排序,固定按信号
// 族分组"是同一条已裁决的口径。
function StrategyListView({
  groups,
  leaderId,
  depthLimited,
  historyDays,
}: {
  groups: FamilyGroup[];
  leaderId: number | null;
  // 2026-09-17:详情弹窗深度提示要用,一路从 FollowPage 传下来(见调用处)。
  depthLimited: boolean;
  historyDays: number | null;
}) {
  const { t, lang } = useLang();
  const rows = groups.flatMap((g) =>
    g.items.map((s) => ({ s, familyTitle: g.meta.title })),
  );
  if (rows.length === 0) {
    return <div className="ds-empty">{t("暂无启用中的跟单策略")}</div>;
  }
  // 全部档都还没有已结算仓位(新部署 / 新库常见)—— 2026-10-30 UI 评审:
  // 此前这里是 N 行 × 6 列的「—」,每行再挂同一枚「等待命中 / 等待结算」,
  // 一屏重复同一句话 N 遍而什么都没说清。改成一块说明 + 只留「策略 /
  // 持有·运行 / 详情」的窄表:在等什么一处说清,每档的运行状态照常可读。
  // 只要有一档出了战绩就回到完整对比表(那时列对齐才有意义,空档行的
  // 「—」+ 成因标签见 StrategyListRow 注释)。
  if (rows.every(({ s }) => classifyCardState(s.metrics) === "empty")) {
    const waitingSettle = rows.filter(
      ({ s }) => s.metrics.openCount > 0,
    ).length;
    const waitingSignal = rows.length - waitingSettle;
    return (
      <div className="ds-table-wrap">
        <StateBlock
          title={t("{n} 档策略都还没有已结算的仓位", { n: rows.length })}
        >
          {waitingSettle > 0 && waitingSignal > 0
            ? t("{a} 档已有持仓、在等市场结算，{b} 档还在等第一个信号。", {
                a: waitingSettle,
                b: waitingSignal,
              })
            : waitingSettle > 0
              ? t("都已有持仓，在等市场结算。")
              : t("都还在等第一个信号。")}
          {lang === "zh" ? "" : " "}
          {t(
            "结算净值、ROI、胜率等战绩列要等第一笔仓位结算后才有数，届时这里自动换成完整对比表。",
          )}
        </StateBlock>
        <table className="ds-table">
          <thead>
            <tr>
              <th>{t("策略")}</th>
              <th
                className="is-right"
                title={t("当前持仓待结算数 / 策略运行天数")}
              >
                <ThHelp>{t("持有 / 运行")}</ThHelp>
              </th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ s, familyTitle }) => (
              <StrategyListRow
                key={s.id}
                s={s}
                familyTitle={familyTitle}
                leading={false}
                depthLimited={depthLimited}
                historyDays={historyDays}
                condensed
              />
            ))}
          </tbody>
        </table>
      </div>
    );
  }
  return (
    <div className="ds-table-wrap">
      <table className="ds-table">
        <thead>
          <tr>
            {/* emoji + 名字 + 族标签 + 状态徽章 + 门槛说明全部收进一格:
                      门槛说明是这张表里唯一需要换行的文本,给它整整一列的宽度。 */}
            <th>{t("策略")}</th>
            <th
              className="is-right"
              title={t("已结算仓位累计已实现盈亏(不含持仓浮盈)")}
            >
              <ThHelp>{t("结算净值")}</ThHelp>
            </th>
            <th
              className="is-right"
              title={t("结算净值 ÷ 已投入本金(仅已结算仓)")}
            >
              <ThHelp>ROI</ThHelp>
            </th>
            <th
              className="is-right"
              title={t(
                "结算净值 ÷ 峰值占用资金 × 365 ÷ 运行天数。短窗口/小样本外推极不可靠,仅供横向对比",
              )}
            >
              <ThHelp>{t("平均年化")}</ThHelp>
            </th>
            <th
              className="is-right"
              title={t(
                "盈利仓 ÷(盈利+亏损)仓,括号内为已结算样本量(样本不足前面加 ⚠);平局不计入分母。Wilson 95% 置信区间在「详情」里 —— 区间文本挤不进表格一行",
              )}
            >
              <ThHelp>{t("胜率")}</ThHelp>
            </th>
            <th
              className="is-right"
              title={t("净值曲线从峰值到后续谷底的最大跌幅(美元)")}
            >
              <ThHelp>{t("最大回撤")}</ThHelp>
            </th>
            <th
              className="is-right"
              title={t(
                "= 历史峰值占用 × 1.25(按单仓金额向上取整);推导细节与五档精确回放见「详情 → 账户推演」",
              )}
            >
              <ThHelp>{t("建议额度")}</ThHelp>
            </th>
            <th
              className="is-right"
              title={t("当前持仓待结算数 / 策略运行天数")}
            >
              <ThHelp>{t("持有 / 运行")}</ThHelp>
            </th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ s, familyTitle }) => (
            <StrategyListRow
              key={s.id}
              s={s}
              familyTitle={familyTitle}
              leading={s.id === leaderId}
              depthLimited={depthLimited}
              historyDays={historyDays}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}

// 单行:三态判定复用 classifyCardState(lib/followCardView.ts)——与卡片
// 用的是同一个函数、同一个 LOW_SAMPLE_THRESHOLD,不重写一份判定逻辑,不然
// 两种视图迟早会因为各自维护阈值而对同一档给出不同的"这是小样本吗"结论。
//
// empty 态的呈现:表格行不做任何行级强调(没有左边线、没有整行调暗、没有
// 字号跳档),所以不能像卡片那样靠虚线边框区分空档。改用一句跨列的说明
// 取代六个并排的「—」——六个「—」既占地方又什么都没说,一句话直接回答
// 「为什么这一行是空的」。「持有 / 运行」不在这条规则里:它是运行状态
// (当前持仓数、上线多久),不是战绩指标,哪怕 0 结算也是真实数字,照常显示。
//
// 详情弹窗状态挂在每一行自己身上(与 CardActions 同一个模式:每张卡/每行
// 各自持有自己的 open/close,不是页面级"当前打开哪一条"的单一状态)。
function StrategyListRow({
  s,
  familyTitle,
  leading,
  depthLimited,
  historyDays,
  condensed = false,
}: {
  s: FollowStrategyView;
  familyTitle: string;
  leading: boolean;
  depthLimited: boolean;
  historyDays: number | null;
  // 全部档皆空时的窄表(见 StrategyListView):不画六个战绩列,也不挂
  // 「等待命中 / 等待结算」—— 那句话已由表上方的说明块统一说过。
  condensed?: boolean;
}) {
  const [detailOpen, setDetailOpen] = useState(false);
  const { t } = useLang();
  const { showParams } = useDisplay();
  const m = s.metrics;
  const fund = s.fund;
  const acct = s.account;
  const hasPlan = !!acct && acct.rows.length > 0 && acct.suggestedUsd != null;
  const state = classifyCardState(m);
  const empty = state === "empty";
  const dash = <span className="muted">—</span>;
  return (
    <tr className={empty ? "muted" : undefined}>
      {/* 一档一行,行高就是一行 —— 这张表存在的理由是「全部档并排横向对比」,
          任何让单行变两行的东西都在削它的功能。所以:
          不加 .cell-wrap(它会逼这一格换行)、名字与标签横向并排、
          样本不足只在胜率格里用 ⚠ 标一次(不再额外挂一枚标签,那会把标签
          挤到第二行)、门槛说明只进 title。
          2026-09-14:参数隐藏时连 title 一起不给 —— 悬停提示同样是对外展示,
          漏掉它就等于「页面上看不见但鼠标一停就有」。 */}
      <td
        data-label={t("策略")}
        title={showParams ? cardParamsHint(s.params, t) : undefined}
      >
        <span
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: "var(--s-2)",
            flexWrap: "wrap",
          }}
        >
          <span aria-hidden>{strategyEmoji(s.name)}</span>
          <span style={{ fontWeight: 600 }}>{t(s.name)}</span>
          {/* 族名:灰底名称标签。整表不按族切小节(见 StrategyListView 顶部
              注释),族归属就得在行内可读 —— 而族是这一档的身份属性(它验证
              的是哪一类假设),不是状态,所以是灰底 name tag 不是语义色徽章。 */}
          <Tag>{t(familyTitle)}</Tag>
          {/* 与卡片视图同一判定(=== true):反向档在列表里同样一眼可辨,
              正/反成对读战绩是这批档位存在的意义。 */}
          {s.params.reverse === true ? <Tag>{t("反向对照")}</Tag> : null}
          {s.params.shadow === true ? <Tag>{t("影子档")}</Tag> : null}
          {leading ? <Tag variant="brand">{t("领先")}</Tag> : null}
          {/* 空档行六个战绩列全是「—」,这枚标签就是那六个「—」的成因,
              少了它读者会以为这一档跑了但一分钱没赚。 */}
          {empty && !condensed ? (
            <Tag>{m.openCount > 0 ? t("等待结算") : t("等待命中")}</Tag>
          ) : null}
          {/* 与卡片视图同一判定:哨兵只亮 watch/degraded。 */}
          {s.decay?.state === "degraded" ? (
            <Tag variant="warn">{t("⚠ 疑似衰变")}</Tag>
          ) : s.decay?.state === "watch" ? (
            <Tag>{t("衰变观察")}</Tag>
          ) : null}
        </span>
      </td>
      {condensed ? null : empty ? (
        // 六个战绩列各给一个「—」,不合成跨列的一句话:跨列会把这一行的
        // 列对齐整个撕开,而「全部档同列上下对齐」正是这张表存在的理由。
        // 「—」是判不了不是零 —— 成因由名字后面那枚「等待命中 / 等待结算」
        // 标签承担,整行再走 tr.muted 降一档,读者不会误以为跑了没赚到。
        <>
          <td className="is-right" data-label={t("结算净值")}>
            {dash}
          </td>
          <td className="is-right" data-label="ROI">
            {dash}
          </td>
          <td className="is-right" data-label={t("平均年化")}>
            {dash}
          </td>
          <td className="is-right" data-label={t("胜率")}>
            {dash}
          </td>
          <td className="is-right" data-label={t("最大回撤")}>
            {dash}
          </td>
          <td className="is-right" data-label={t("建议额度")}>
            {dash}
          </td>
        </>
      ) : (
        <>
          <td className="is-right" data-label={t("结算净值")}>
            <span className={pnlTone(m.totalRealized)}>
              {fmtSignedUsd(m.totalRealized)}
            </span>
          </td>
          <td className="is-right" data-label="ROI">
            {m.roi != null ? (
              <span className={pnlTone(m.roi)}>
                {m.roi >= 0 ? "+" : MINUS}
                {Math.abs(m.roi * 100).toFixed(1)}%
              </span>
            ) : (
              <span className="muted">—</span>
            )}
          </td>
          <td className="is-right" data-label={t("平均年化")}>
            {fund?.annualizedRoi != null ? (
              <span className={pnlTone(fund.annualizedRoi)}>
                {fmtAnnualized(fund.annualizedRoi)}
              </span>
            ) : (
              <span className="muted">—</span>
            )}
          </td>
          {/* 胜率一格一行:百分数 + 括号里的已结算样本量,样本不足前面加 ⚠。
              **Wilson 95% 区间不放这张表** —— 这是原版就裁决过的口径:区间
              文本("95%CI 53–78%")挤不进一行,硬塞就得多起一层副行,而多一层
              副行会让这张表可视档位少一半。区间留在「详情」弹窗,
              悬停本格 title 也能读到。 */}
          <td
            className="is-right"
            data-label={t("胜率")}
            title={[
              t("盈利仓 ÷(盈利+亏损)仓;平局不计入分母"),
              winRateCILabel(m),
            ]
              .filter(Boolean)
              .join(" · ")}
          >
            {m.winRate != null ? (
              <>
                {Math.round(m.winRate * 100)}%{" "}
                <span className="muted">
                  (
                  {state === "low_sample"
                    ? `⚠ ${m.settledCount}`
                    : m.settledCount}
                  )
                </span>
              </>
            ) : (
              <span className="muted">—</span>
            )}
          </td>
          <td className="is-right" data-label={t("最大回撤")}>
            {m.maxDrawdown > 0 ? (
              <span className="down">
                {MINUS}${fmtUsd0(m.maxDrawdown)}
              </span>
            ) : (
              <span className="muted">$0</span>
            )}
          </td>
          <td className="is-right" data-label={t("建议额度")}>
            {hasPlan ? (
              `$${fmtUsd0(acct!.suggestedUsd!)}`
            ) : (
              <span className="muted">—</span>
            )}
          </td>
        </>
      )}
      <td className="is-right" data-label={t("持有 / 运行")}>
        {m.openCount} /{" "}
        {fund?.runDays != null
          ? t("{n}天", { n: Math.floor(fund.runDays) })
          : "—"}
      </td>
      <td className="is-right" data-label={t("操作")}>
        {/* 蓝色文字入口,不是描边按钮 —— 每一行都有一个 32px 描边钮会让
            整张表变成一列按钮墙,轻重全乱。.ds-linkbtn 是全站行尾「详情」
            的唯一写法(/updown 同一个类,2026-10-30 起两页长得一样)。 */}
        <button
          type="button"
          className="ds-linkbtn"
          onClick={() => setDetailOpen(true)}
        >
          {t("详情")}
        </button>
        <StrategyDetailDialog
          s={s}
          open={detailOpen}
          onClose={() => setDetailOpen(false)}
          depthLimited={depthLimited}
          historyDays={historyDays}
        />
      </td>
    </tr>
  );
}

/* --------------------------------------------------------------- tables */

// 策略归属小标签(合并表里标注该行来自哪条策略)。策略名是数据值,但全部档
// 名称在字典里有官方英文名(与 lib/xComposer.ts STRATEGY_EN 一致),t() 缺译
// 回退原文,不会出现空洞。
function StratChip({ name }: { name: string }) {
  const { t } = useLang();
  return <span className="ds-tag">{t(name)}</span>;
}

function MarketCell({ p }: { p: FollowPositionRow }) {
  const label = marketLabel(p);
  return (
    <>
      {p.event_slug ? (
        <a
          href={marketUrl(p.event_slug)}
          target="_blank"
          rel="noreferrer"
        >
          {label}
        </a>
      ) : (
        label
      )}
      <div className="kpi-sub">{p.outcome}</div>
    </>
  );
}

function SettledTable({
  rows,
  emptyText,
  flush,
}: {
  rows: LabeledRow[];
  emptyText?: string;
  /**
   * 纯呈现开关(不改列、不改内容):外层已经有一张卡时(详情弹窗「仓位明细」
   * tab 的 DetailSection)把自己的卡壳归零,避免卡中卡的双描边 + 双阴影。
   */
  flush?: boolean;
}) {
  const { t } = useLang();
  if (rows.length === 0) {
    const empty = (
      <div className="ds-empty">{emptyText ?? t("尚无已结算的纸面仓位")}</div>
    );
    return flush ? <div style={{ padding: "var(--s-4)" }}>{empty}</div> : empty;
  }
  const now = Math.floor(Date.now() / 1000);
  return (
    // 白卡 = 表 + 卡底降级态说明条。表本身仍在 .ds-table-wrap 里(窄内容区
    // 时横向滚动),但描边/圆角/阴影交给外层卡,不然滚动区自己一层框、卡再
    // 一层框,就成了卡中卡;说明条作为卡的直接子级放在滚动区外 —— 放进去
    // 的话向右滚表时它会跟着移出视区。
    <div
      className={flush ? undefined : "ds-card"}
      style={flush ? undefined : { overflow: "hidden" }}
    >
      <div
        className="ds-table-wrap"
        style={{
          border: 0,
          borderRadius: 0,
          boxShadow: "none",
          background: "transparent",
        }}
      >
        <table className="ds-table">
          <thead>
            <tr>
              <th>{t("策略")}</th>
              <th>{t("市场 · 结果")}</th>
              <th className="is-right" title={t("现价进场 → 结算价(美分)")}>
                <ThHelp>{t("进价→结算价")}</ThHelp>
              </th>
              <th
                className="is-right"
                title={t(
                  "旧称「滑点」。入场价 − 聪明钱建仓均价(¢ 差,括号内为美元口径)。正=追高;负≠捡便宜(常是行情已反向);|¢差|>10 琥珀警示。口径含聪明钱的信息租金(他们买得早/便宜,拿不到别追)—— 与「延迟成本」(vs 形成价)不同;也不是盘口执行滑点(纸面按报价快照成交,不吃盘口)",
                )}
              >
                <ThHelp>{t("追价成本")}</ThHelp>
              </th>
              <th
                className="is-right"
                title={t(
                  "进场价 − 形成价(¢)。形成价=第 N 个白名单钱包到位那一刻的市价;正=共识形成后追贵了,是系统检测+执行延迟造成的可优化成本(不含信息租金,与「追价成本」口径不同)。老仓位/取价失败显示 —;|¢|>10 琥珀,与进场偏离护栏阈一致",
                )}
              >
                <ThHelp>{t("延迟成本")}</ThHelp>
              </th>
              <th
                className="is-right"
                title={t(
                  "开仓瞬间抓 CLOB 盘口快照,按本仓名义金额模拟市价吃单:模拟成交均价 − 报价入场价(¢)。真实执行成本(跨价差+吃深度)的实测估计;琥珀(薄)=盘口深度不足只能部分成交。盘口无历史,仅新开仓有值,老仓显示 —",
                )}
              >
                <ThHelp>{t("执行滑点")}</ThHelp>
              </th>
              <th
                className="is-right"
                title={t(
                  "markout:形成后 2 小时市价 − 形成价(¢),衡量共识形成后还有没有肉。涨绿跌红(±0.5¢ 死区记平推);形成价或 2h 回填价缺失显示 —",
                )}
              >
                <ThHelp>{t("形成后2h")}</ThHelp>
              </th>
              <th className="is-right">{t("持有期")}</th>
              <th className="is-right">{t("已实现")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => {
              const slip = rowSlippage(p);
              const slipC = rowSlipCents(p);
              const delayC = rowDelayCents(p);
              const mo2 = rowMarkout2hCents(p);
              const held = (p.exit_ts ?? now) - p.entry_ts;
              const realized = p.realized_pnl ?? 0;
              return (
                <tr key={`${p.strategy_id}:${p.condition_id}:${p.outcome}`}>
                  <td data-label={t("策略")}>
                    <StratChip name={p.strategyName} />
                  </td>
                  <td
                    data-label={t("市场 · 结果")}
                    style={{ whiteSpace: "normal", maxWidth: 360 }}
                  >
                    <MarketCell p={p} />
                  </td>
                  <td className="mono is-right" data-label={t("进价→结算价")}>
                    {cents(p.entry_price)}
                    <span className="muted"> → </span>
                    {p.exit_price != null ? (
                      cents(p.exit_price)
                    ) : (
                      // 降级态一律走 muted:「—」是判不了,不是一个正常读数。
                      <span className="muted">—</span>
                    )}
                  </td>
                  {/* 主显示 ¢ 差(可跨仓横比),美元退居括号小字;中性色,超警示线转琥珀。 */}
                  <td
                    className="mono is-right"
                    data-label={t("追价成本")}
                    style={slipWarnStyle(slipC)}
                  >
                    {fmtSignedCents(slipC)}
                    <span className="muted"> ({fmtSignedUsd(slip)})</span>
                  </td>
                  {/* 延迟成本:中性色(是成本不是盈亏),超护栏阈转琥珀;无形成价显示 —。 */}
                  <td
                    className="mono is-right"
                    data-label={t("延迟成本")}
                    style={delayC != null ? slipWarnStyle(delayC) : undefined}
                  >
                    {delayC != null ? (
                      fmtSignedCents(delayC)
                    ) : (
                      <span className="muted">—</span>
                    )}
                  </td>
                  {/* 执行滑点:盘口快照模拟吃单 vs 报价入场;仅新仓有值。 */}
                  <td className="is-right" data-label={t("执行滑点")}>
                    <ExecCell p={p} />
                  </td>
                  {/* 形成后 2h:价格方向,涨绿跌红(±0.5¢ 死区平推);缺值显示 —。 */}
                  <td className="mono is-right" data-label={t("形成后2h")}>
                    {mo2 != null ? (
                      <span className={markoutToneClass(mo2)}>
                        {fmtSignedCents(mo2)}
                      </span>
                    ) : (
                      <span className="muted">—</span>
                    )}
                  </td>
                  <td className="mono muted is-right" data-label={t("持有期")}>
                    {fmtHold(held, t)}
                  </td>
                  {/* 轻重只靠颜色(涨绿跌红),不靠字重 —— 表格行里任何一格
                    加粗都会变成事实上的行级强调,这套皮里每一行平等。 */}
                  <td
                    className={`mono is-right ${pnlTone(realized)}`}
                    data-label={t("已实现")}
                  >
                    {fmtSignedUsd(realized)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {/* 卡底说明条:降级态必须列全(触屏读不到列头 title),但用最短句式 ——
          成本列的配色语义已在各自列头的 (?) 里,不在这里再讲一遍。 */}
      <div className="note-strip">
        {t(
          "「—」= 判不了,不是 0:延迟成本 / 形成后2h = 老仓无形成价 · 执行滑点 = 盘口无历史 · 结算价 = 无读数;「薄」= 盘口吃不满本仓,均价按已成交部分计。",
        )}
      </div>
    </div>
  );
}

// 持仓中「当前价」单元格(前端惰性加载,见 app/useCurrentPrices.ts)。只显示
// 当前价 + 相对进场价的 ¢ 差(涨绿跌红),不显示浮盈美元数——这个项目的口径
// 是「只记结算盈亏,不做浮盈」(页面页头 hint、lib/follow.ts
// computeStrategyMetrics 顶部注释同一句话),ROI/胜率/年化/回撤/净值曲线
// 全部只认结算这一刻的 realized_pnl。浮盈美元数回答的是"赚了多少"(业绩),
// 会与这条口径打架;¢ 差回答的是"这仓现在处在什么位置"(状态快照),
// 两者不冲突,只有前者不该出现在这张表里。
//
// price 的三态(与 useCurrentPrices 返回值同一约定,调用方不需要自己再判断
// 一次"是不是还没发请求"——absent/null/number 三种情况在这里穷举):
// undefined(prices 记录里没这个 key)=仍在加载,null=已请求但取价失败/
// 无数据(mock token、太新太冷的市场),number=当前价(0–1 概率)。
function CurrentPriceCell({
  p,
  price,
}: {
  p: FollowPositionRow;
  price: number | null | undefined;
}) {
  const { t } = useLang();
  if (!p.asset) {
    // 理论上不应发生(asset 是 route 直选的必填列),防御性兜底——没有
    // token id 就没有可查的对象,不该显示成"加载中"卡死不动。
    return <span className="muted">—</span>;
  }
  if (price === undefined) {
    return <span className="mono muted">…</span>;
  }
  if (price === null) {
    return (
      <span
        className="muted"
        title={t("取价失败,或该市场暂无可用的近期行情数据")}
      >
        —
      </span>
    );
  }
  const deltaCents = (price - p.entry_price) * 100;
  return (
    <span className="mono">
      {cents(price)}{" "}
      <span className={pnlTone(deltaCents)}>
        ({fmtSignedCents(deltaCents)})
      </span>
    </span>
  );
}

function OpenTable({
  rows,
  emptyText,
  flush,
}: {
  rows: LabeledRow[];
  emptyText?: string;
  /** 见 SettledTable 同名 prop:外层已有卡时把自己的卡壳归零(纯呈现)。 */
  flush?: boolean;
}) {
  // 当前价惰性加载:无条件放在任何 early return 之前(Hooks 规则,与本文件
  // EquityCurve/Sparkline 的既有约定同一原则)。空表时 rows.map 是 [],
  // useCurrentPrices 收到空数组直接短路、不发请求,调用这个 hook 本身零
  // 成本。按 asset 去重是 hook 内部的职责(见 dedupeAssets),这里只管把
  // 原始(可能重复的)asset 列表转发过去。
  const { prices } = useCurrentPrices(rows.map((p) => p.asset));
  const { t } = useLang();
  if (rows.length === 0) {
    const empty = (
      <div className="ds-empty">
        {emptyText ?? t("当前没有持仓中的纸面仓位")}
      </div>
    );
    return flush ? <div style={{ padding: "var(--s-4)" }}>{empty}</div> : empty;
  }
  const now = Math.floor(Date.now() / 1000);
  return (
    // 与已结算表同一外壳:白卡 = 表(滚动区不再自带描边)+ 卡底说明条。
    <div
      className={flush ? undefined : "ds-card"}
      style={flush ? undefined : { overflow: "hidden" }}
    >
      <div
        className="ds-table-wrap"
        style={{
          border: 0,
          borderRadius: 0,
          boxShadow: "none",
          background: "transparent",
        }}
      >
        <table className="ds-table">
          <thead>
            <tr>
              <th>{t("策略")}</th>
              <th>{t("市场 · 结果")}</th>
              <th className="is-right" title={t("现价进场价(美分)")}>
                <ThHelp>{t("进价")}</ThHelp>
              </th>
              <th
                className="is-right"
                title={t(
                  "当前市价快照(括号内为相对进场价的 ¢ 差,涨绿跌红),仅供参考——不进 ROI/胜率/年化等任何战绩口径;本页所有指标均为结算口径(只记结算盈亏,不做浮盈)。前端惰性加载,取价失败或该 token 暂无行情数据显示 —",
                )}
              >
                <ThHelp>{t("当前价")}</ThHelp>
              </th>
              <th
                className="is-right"
                title={t(
                  "旧称「滑点」。入场价 − 聪明钱建仓均价(¢ 差,括号内为美元口径)。正=追高;负≠捡便宜(常是行情已反向);|¢差|>10 琥珀警示。口径含聪明钱的信息租金(他们买得早/便宜,拿不到别追)—— 与「延迟成本」(vs 形成价)不同;也不是盘口执行滑点(纸面按报价快照成交,不吃盘口)",
                )}
              >
                <ThHelp>{t("追价成本")}</ThHelp>
              </th>
              <th
                className="is-right"
                title={t(
                  "进场价 − 形成价(¢)。形成价=第 N 个白名单钱包到位那一刻的市价;正=共识形成后追贵了,是系统检测+执行延迟造成的可优化成本(不含信息租金,与「追价成本」口径不同)。老仓位/取价失败显示 —;|¢|>10 琥珀,与进场偏离护栏阈一致",
                )}
              >
                <ThHelp>{t("延迟成本")}</ThHelp>
              </th>
              <th
                className="is-right"
                title={t(
                  "开仓瞬间抓 CLOB 盘口快照,按本仓名义金额模拟市价吃单:模拟成交均价 − 报价入场价(¢)。真实执行成本(跨价差+吃深度)的实测估计;琥珀(薄)=盘口深度不足只能部分成交。盘口无历史,仅新开仓有值,老仓显示 —",
                )}
              >
                <ThHelp>{t("执行滑点")}</ThHelp>
              </th>
              <th className="is-right">{t("已持有")}</th>
              <th>{t("状态")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => {
              const slip = rowSlippage(p);
              const slipC = rowSlipCents(p);
              const delayC = rowDelayCents(p);
              const held = now - p.entry_ts;
              return (
                <tr key={`${p.strategy_id}:${p.condition_id}:${p.outcome}`}>
                  <td data-label={t("策略")}>
                    <StratChip name={p.strategyName} />
                  </td>
                  <td
                    data-label={t("市场 · 结果")}
                    style={{ whiteSpace: "normal", maxWidth: 360 }}
                  >
                    <MarketCell p={p} />
                  </td>
                  <td className="mono is-right" data-label={t("进价")}>
                    {cents(p.entry_price)}
                  </td>
                  <td className="is-right" data-label={t("当前价")}>
                    <CurrentPriceCell
                      p={p}
                      price={p.asset ? prices[p.asset] : null}
                    />
                  </td>
                  {/* 主显示 ¢ 差(可跨仓横比),美元退居括号小字;中性色,超警示线转琥珀。 */}
                  <td
                    className="mono is-right"
                    data-label={t("追价成本")}
                    style={slipWarnStyle(slipC)}
                  >
                    {fmtSignedCents(slipC)}
                    <span className="muted"> ({fmtSignedUsd(slip)})</span>
                  </td>
                  {/* 延迟成本:中性色(是成本不是盈亏),超护栏阈转琥珀;无形成价显示 —。 */}
                  <td
                    className="mono is-right"
                    data-label={t("延迟成本")}
                    style={delayC != null ? slipWarnStyle(delayC) : undefined}
                  >
                    {delayC != null ? (
                      fmtSignedCents(delayC)
                    ) : (
                      <span className="muted">—</span>
                    )}
                  </td>
                  {/* 执行滑点:盘口快照模拟吃单 vs 报价入场;仅新仓有值。 */}
                  <td className="is-right" data-label={t("执行滑点")}>
                    <ExecCell p={p} />
                  </td>
                  <td className="mono muted is-right" data-label={t("已持有")}>
                    {fmtHold(held, t)}
                  </td>
                  <td data-label={t("状态")}>
                    <Tag variant="warn">{t("待结算")}</Tag>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {/* 卡底说明条:三处成因不同的「—」+ 中间态「…」必须列全(触屏读不到
          列头 title),再加一句"当前价不进战绩"—— 不写这句会有人拿浮盈当
          业绩读。惰性取价等实现细节不占版面,留在列头的 (?) 里。 */}
      <div className="note-strip">
        {t(
          "「—」= 判不了,不是 0:当前价 = 缺 asset 或取价失败(取价中显示「…」)· 延迟成本 = 老仓无形成价 · 执行滑点 = 盘口无历史;「薄」= 盘口吃不满本仓,均价按已成交部分计。当前价仅供参考,不进任何战绩口径。",
        )}
      </div>
    </div>
  );
}

/* ----------------------------------------------------------------- page */

// 口径声明的完整文案(改版 U10 从常驻 callout 收进 Icon 的悬停/点击弹出层,
// 见下方渲染处的注释)。原样保留原 callout 的三句话,只是从 JSX(带
// <strong> 强调)拍平成纯文本——data-tip/title 都只能渲染纯文本,拍平后的
// 唯一代价是丢掉"不可跨档相加"六个字的加粗强调,信息本身一字不少。
const CROSS_TIER_CAVEAT =
  "各档持仓存在重叠(同一市场可能同时命中多个信号源——例如「激进」的持仓是「保守」的超集、「巨鲸精英」是「巨鲸」的子集)。每一档的战绩都是「只跟这一档」的独立假设下算出的,不可跨档相加;同理,每张卡的「建议跟单额度」也是单档口径——所有档一起跟所需的总资金,不是各档峰值之和。";

/* ---------------------------------------------------- edge matrix */

/**
 * 深度受限提示(2026-09-17)。优势矩阵与仓位明细吃的是完整仓位历史,匿名与
 * 免费档拿到的是裁剪后的数组(服务端 applyHistoryDepth),在半份数据上算出
 * 的统计是错的 —— 所以整块不渲染,给出下一步。文案区分「先登录」与「升级」。
 */
function DepthLimitedNote({
  historyDays,
  signedIn,
}: {
  historyDays: number | null;
  signedIn: boolean;
}) {
  const { t } = useLang();
  return (
    <div className="ds-callout">
      <p>{t("该视图需要完整的仓位历史。")}</p>
      <p className="ds-hint">
        {signedIn
          ? t(
              "当前档位只包含最近 {n} 天的已结算仓位，升级后可查看全量并解锁优势矩阵与仓位明细。",
              { n: historyDays ?? 0 },
            )
          : t(
              "登录后可查看最近 30 天的仓位；付费档解锁全量历史、优势矩阵与仓位明细。",
            )}
      </p>
      <a className="ds-btn ds-btn--sm" href={signedIn ? "/me" : "/login"}>
        {signedIn ? t("查看我的档位") : t("去登录")}
      </a>
    </div>
  );
}

/**
 * 「优势矩阵」副 tab 的内容体(表格本身在 app/follow/DeepAnalysis.tsx 的
 * EdgeMatrixTable —— 详情弹窗「赛道 edge 对照」块与此共用同一份呈现)。
 * 行 = 「全部(聚合)」+ 有结算仓的策略;列 = 细赛道按全体样本数降序 ——
 * 新档位设计的选题池。设计见
 * docs/plans/2026-08-13-edge-matrix-diagnosis-design.md §2。
 */
function EdgeMatrixBody({ shown }: { shown: FollowStrategyView[] }) {
  const { t } = useLang();
  const withSettled = shown.filter((s) => s.settled.length > 0);
  const matrix =
    withSettled.length > 0
      ? buildEdgeMatrix([
          // 聚合伪策略行:id 用 FILTER_ALL(0,策略 id 从 1 起永不相撞)。
          {
            id: FILTER_ALL,
            name: "全部",
            positions: shown.flatMap((s) => [...s.open, ...s.settled]),
          },
          ...withSettled.map((s) => ({
            id: s.id,
            name: s.name,
            positions: [...s.open, ...s.settled],
          })),
        ])
      : null;
  if (!matrix || matrix.tracks.length === 0) {
    // 副 tab 被选中却空手而归会像坏了 —— 给明确的空态,不是返回 null。
    return (
      <div className="ds-empty">
        {t(
          "暂无已结算仓位 — 有仓位结算后这里会给出「哪类信号在哪个赛道有 edge」的透视矩阵",
        )}
      </div>
    );
  }
  return (
    <>
      {/* 一行图例 + 一句会改变读数的口径(聚合行含重复下注)。淡显格/「·」/
          「—」的读法在表下那条琥珀里,列序的由来在列头 title 里,不重复。 */}
      <div className="ds-hint" style={{ marginBottom: "var(--s-2)" }}>
        {t(
          "格子 = edge(实际胜率 − 隐含胜率)· 胜率 · 仓数 · 落袋;「全部」行跨档聚合,样本含重复下注。",
        )}
      </div>
      <EdgeMatrixTable matrix={matrix} aggregateId={FILTER_ALL} />
    </>
  );
}

export default function FollowPage() {
  const { t } = useLang();
  // 2026-09-17:历史深度受限提示要区分「先登录」与「升级」文案 —— 只用来
  // 挑文案,不是权限判断(真正的裁剪已经在服务端按 viewer 完成)。
  const { signedIn } = useSession();
  const [data, setData] = useState<FollowResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [lastRefreshed, setLastRefreshed] = useState<string>("");
  const [autoRefresh, setAutoRefresh] = useState<boolean>(false);
  // 仓位明细:tab(已结算/持有中)+ 策略筛选(FILTER_ALL=全部,否则策略 id)。
  const [posTab, setPosTab] = useState<PosTab>("settled");
  const [stratFilter, setStratFilter] = useState<number>(FILTER_ALL);
  // 深度分析弹窗(页面级聚合入口):分析对象跟随上面的策略筛选 —— 复用
  // 同一个 stratFilter,不为弹窗另造一套选择器(选「全部策略」时是跨档聚合,
  // 面板内会声明重复下注口径)。每档策略自己的深度分析在详情弹窗的
  // 「深度分析」tab,两个入口共用同一个 DeepAnalysisPanel 组件。
  const [analysisOpen, setAnalysisOpen] = useState(false);
  // 管理预览(?preview=admin,入口只在 /manage,页面上不对外露出任何提示)。
  // 初值恒 false、挂载后才读 URL —— 与本页 viewMode 读 localStorage 同一条
  // 纪律:服务端渲染时没有 window,首屏若与客户端首次渲染不一致就是
  // hydration mismatch。false 也是更安全的那一边(先当普通访客)。
  const [preview, setPreview] = useState(false);
  useEffect(() => {
    setPreview(isPreviewRequested(window.location.search));
  }, []);
  // 三个数据区的副 tab,默认净值曲线(保持旧版首屏第一眼不变)。
  // 2026-09-14:曲线可能被运营关掉,届时 centerTab 由 effCenterTab 改读第一个
  // 还开着的块 —— 不改这个 state 本身(用户手选过的偏好要留着,万一那块又被
  // 开回来,他回到的还是自己选的那一个)。
  const [centerTab, setCenterTab] = useState<CenterTab>("curve");
  // 结算净值曲线的族开关(改版 Task 4):默认全开。FamilyKey 是固定的小
  // 枚举,不像 stratFilter 那样需要在渲染期核对"选中的还存在吗"——某族
  // 当前没有策略只是不渲染对应按钮,Set 里留着那个 key 不会造成任何问题。
  const [activeFamilies, setActiveFamilies] = useState<Set<FamilyKey>>(
    () => new Set(FAMILY_ORDER),
  );
  // 卡片/列表视图切换。初值必须是与服务端渲染一致的固定默认值("list",
  // 2026-08 从 "card" 改过来——只改这一个字面量,下面读 localStorage 的
  // effect 原样不动:已经手动选过视图的用户,存在 VIEW_MODE_KEY 里的选择
  // 必须继续生效,这次改的只是"没存过选择时给什么默认值",不是持久化逻辑
  // 本身),不能在这里直接读 localStorage——服务端渲染时没有 window,读不
  // 到;客户端首次渲染如果读到了非默认值,两次渲染的 DOM 对不上就是
  // hydration mismatch。正确做法(与 app/useSound.ts 的 useSoundToggle 同一
  // 套写法):首屏先出默认值,挂载后在 useEffect 里读 localStorage 再切换。
  const [viewMode, setViewMode] = useState<ViewMode>("list");
  useEffect(() => {
    try {
      const saved = localStorage.getItem(VIEW_MODE_KEY);
      if (saved === "card" || saved === "list") setViewMode(saved);
    } catch {
      // localStorage 不可用(隐私模式等)——保持默认的列表视图。
    }
  }, []);
  const changeViewMode = (v: ViewMode) => {
    setViewMode(v);
    try {
      localStorage.setItem(VIEW_MODE_KEY, v);
    } catch {
      // 忽略持久化失败,不影响本次切换本身。
    }
  };
  const activeReq = useRef<number>(0);

  const load = useCallback(async () => {
    const reqId = ++activeReq.current;
    setLoading(true);
    try {
      // 管理预览:只有显式请求了 ?preview=admin 才把令牌发出去。普通访客的
      // 每一次请求都是干净的,页面也不会因为浏览器里存着令牌就偷偷变成
      // 管理视角 —— 那会让运营分不清自己在看谁的页面。
      // 令牌与 /manage 共用 localStorage 的 adminToken(用户在那边验证过)。
      const headers: Record<string, string> = {};
      if (preview) {
        const tok = window.localStorage.getItem("adminToken") ?? "";
        if (tok) headers["x-admin-token"] = tok;
      }
      const res = await fetch("/api/follow", { cache: "no-store", headers });
      const json = (await res.json()) as FollowResponse;
      if (reqId !== activeReq.current) return;
      setData(json);
      // 只记成功的那一次:它是刷新控件与失败条「下方仍是几点的数据」的依据。
      if (!json.error) {
        setLastRefreshed(
          new Date().toLocaleTimeString("zh-CN", { hour12: false }),
        );
      }
    } catch (e) {
      if (reqId !== activeReq.current) return;
      const error = e instanceof Error ? e.message : String(e);
      // 网络失败时已显示的战绩留在页上、标成旧数据(失败条写明是哪一刻
      // 的),不被「暂无启用中的跟单策略」顶掉 —— 那句话在失败时是假的。
      setData((prev) =>
        prev && prev.strategies.length > 0
          ? { ...prev, error }
          : { strategies: [], error },
      );
    } finally {
      if (reqId === activeReq.current) setLoading(false);
    }
  }, [preview]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (!autoRefresh) return;
    const id = setInterval(load, 30000);
    return () => clearInterval(id);
  }, [autoRefresh, load]);

  // 只展示启用中的策略;整页(卡片/曲线/表)都从这份集合派生,保持一致。
  // 逐档露出的过滤在**服务端**做(未露出的档整条不在响应里),这里不再滤
  // 一遍 —— 客户端过滤挡不住 curl,真相只能有一处。
  const shown = (data?.strategies ?? []).filter((s) => s.enabled);

  // 展示面开关。`configured` 是**公众此刻看到的配置**(服务端事实,不随
  // 请求者变化),预览横幅要靠它说真话;`display` 才是这一屏实际按什么渲染。
  // 旧响应(无 display)按 DISPLAY_FALLBACK 兜底,见其注释。
  const configured = data?.display ?? DISPLAY_FALLBACK;
  // 预览门:请求了预览但服务端没认令牌 → denied,页面给一道门而不是退回
  // 公开视图装作没事(见 previewMode.ts 顶注)。响应还没回来时不判 denied,
  // 否则加载过程中会闪一下门。
  const gate: PreviewGate =
    data == null ? "off" : previewGate(preview, data.admin === true);
  const viewer = data?.viewer;
  const depthLimited = viewer?.depthLimited === true && gate !== "granted";
  const display = effectiveDisplay(configured, gate);
  // 三个数据区里还开着的那些,按固定顺序 —— 副 tab 的选项表与"默认停在哪"
  // 都由它派生。
  const openCenterTabs = (
    [
      ["curve", display.curve],
      ["matrix", display.matrix],
      ["positions", display.positions],
    ] as const
  )
    .filter(([, on]) => on)
    .map(([k]) => k as CenterTab);
  // 用户选中的那块被关掉时退到第一个还开着的块。三块全关则为 null,整个
  // 数据区连同 Segmented 一起不渲染。
  const effCenterTab: CenterTab | null = openCenterTabs.includes(centerTab)
    ? centerTab
    : (openCenterTabs[0] ?? null);
  // 四块全关 —— 有数据但一块都不画。单独识别出来是为了给一句兜底文案,
  // 否则页面会在有策略的情况下渲染出一片空白,读起来像挂了。
  const allHidden = !display.cards && effCenterTab == null;

  // 领先策略:净值最高者,仅在有 ≥2 张卡且严格领先(不并列)时高亮,避免任意高亮。
  const ranked = [...shown].sort(
    (a, b) => b.metrics.totalRealized - a.metrics.totalRealized,
  );
  const leaderId =
    shown.length >= 2 &&
    ranked[0].metrics.totalRealized > ranked[1].metrics.totalRealized
      ? ranked[0].id
      : null;

  // strokeIdx 按 shown 的原始顺序分配(与族过滤无关)——这样切换族开关时
  // 剩下的线不会因为「前面几条被隐藏了」而重新编号、变成另一种颜色/线型,
  // 同一策略在任何开关组合下都是同一条视觉表示。
  const series: CurveSeries[] = shown.map((s, i) => ({
    id: s.id,
    name: s.name,
    strokeIdx: i,
    family: familyOf(s.params.source ?? "consensus"),
    curve: s.metrics.equityCurve,
  }));
  // 线型+颜色组合表(lib/followCardView.ts STRATEGY_STROKES)容量有限、
  // 超出后会静默回绕(见该文件字段注释)——不能让这件事只在代码注释里,真的
  // 发生时必须有人看得到,故在此主动 console.warn。用 useEffect 而非直接在
  // render 里 warn:自动刷新每 30s 触发一次重渲染,若不去重,超容量后浏览器
  // 控制台会被同一条警告刷屏;依赖数组只放 shown.length,策略数不变时(绝大
  // 多数刷新)不会重复告警,只有数量真的变化(比如新加了一档)才提醒一次。
  useEffect(() => {
    const overflow = strokeOverflowCount(shown.length);
    if (overflow > 0) {
      console.warn(
        `[follow] 净值曲线线型+颜色组合已用尽(容量 ${STRATEGY_STROKES.length},当前 ${shown.length} 档启用中)—— ` +
          `超出容量的 ${overflow} 档会与更早的策略共用同一条视觉表示,图例可能出现分不清的线,` +
          `需要扩容 lib/followCardView.ts 的 STRATEGY_DASHES/STRATEGY_COLORS。`,
      );
    }
  }, [shown.length]);
  const visibleSeries = series.filter((s) => activeFamilies.has(s.family));
  const toggleFamily = (key: FamilyKey) => {
    setActiveFamilies((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const settledRows: LabeledRow[] = shown
    .flatMap((s) => s.settled.map((p) => ({ ...p, strategyName: s.name })))
    .sort((a, b) => (b.exit_ts ?? 0) - (a.exit_ts ?? 0));
  const openRows: LabeledRow[] = shown.flatMap((s) =>
    s.open.map((p) => ({ ...p, strategyName: s.name })),
  );
  // 策略筛选:渲染期派生「有效筛选值」而非 setState —— 选中的策略可能在下一次
  // 刷新后消失(被停用),此时静默回退「全部」,不在 render 里改状态。
  const effFilter = shown.some((s) => s.id === stratFilter)
    ? stratFilter
    : FILTER_ALL;
  const byFilter = (rows: LabeledRow[]) =>
    effFilter === FILTER_ALL
      ? rows
      : rows.filter((r) => r.strategy_id === effFilter);
  const shownSettled = byFilter(settledRows);
  const shownOpen = byFilter(openRows);
  const filterName =
    effFilter === FILTER_ALL
      ? null
      : (shown.find((s) => s.id === effFilter)?.name ?? null);

  // 全部档扩充(Task 13):按 source 分成信号族分组呈现(未知/缺失 source 落
  // 「其它」兜底组,见 FAMILY_ORDER/familyOf),每族内部顺序沿用 shown 的原有
  // 顺序(即 API 返回的 id 升序)。空族被 filter 掉不占页面——已上线的八种
  // source 目前恰好落进五族,不会出现「其它」组,直到未来有新 source 上线还
  // 没接进 familyOf 的窗口期。
  const groups = FAMILY_ORDER.map((key) => ({
    key,
    meta: FAMILY_META[key],
    items: shown.filter(
      (s) => familyOf(s.params.source ?? "consensus") === key,
    ),
  })).filter((g) => g.items.length > 0);

  return (
    // 展示面开关经 context 下发:三个参数展示点(卡片门槛条 / 详情弹窗完整
    // 参数 / 列表行 title)分别埋在三层组件里,穿 prop 要过四层且以后新增
    // 展示点容易漏接。Provider 包住整页,包括弹窗(它们渲染在这棵树里)。
    <DisplayCtx.Provider value={display}>
      <main className="ds-main">
        {/* 页头 —— 产品名从「纸面跟单」改成「策略中心」后,「纸面」二字自带
            的「不动真金」含义从名字里消失了 —— 这层意思必须与标题同一眼读到,
            否则「策略中心」读起来像是在做真实交易。2026-10-30 起它由标题旁
            的口径标签承担(取代原来的小标「模拟策略 · 不动真金」、两枚
            「真实数据 / 模拟策略」标签和页头下那条常驻琥珀框):标签上常驻
            核心口径,点开是完整条文。动作位是全站统一的刷新控件。 */}
        <PageHead
          title={t("策略中心")}
          aside={
            <CaveatChip label={t("纸面模拟 · 不含执行成本")}>
              <ul>
                <li>
                  {t(
                    "策略本身不动真金:按报价快照纸面成交,不产生真实订单,用来检验「跟着信号买」这套策略有没有 alpha",
                  )}
                </li>
                <li>
                  {t(
                    "真实市场行情 · 真实聪明钱成交 · 真实结算价——策略吃的是市场当时的真实报价,不是模拟盘口",
                  )}
                </li>
                <li>
                  {t(
                    "纸面成交不含盘口执行成本(价差 / 深度),盈亏偏乐观 —— 实测见「执行滑点」列。",
                  )}
                </li>
                {shown.length >= 2 ? <li>{t(CROSS_TIER_CAVEAT)}</li> : null}
              </ul>
            </CaveatChip>
          }
          // 一句话说清「这页是什么」。2026-09-14:原句里的「持有到结算 ·
          // 固定 $/信号」是**策略参数**,随参数隐藏一并去掉。留下的两项是
          // **读数口径**(进场价怎么取、盈亏怎么算)—— 不读就会把数字读错。
          desc={t("各档纸面策略的战绩:现价进场 · 仅结算盈亏(不做浮盈)。")}
          actions={
            <RefreshControl
              updatedAt={lastRefreshed || null}
              loading={loading}
              failed={Boolean(data?.error)}
              auto={autoRefresh}
              onAutoChange={setAutoRefresh}
              intervalLabel={t("每 30 秒自动刷新")}
              onRefresh={() => load()}
            />
          }
        >
          {/* 「不可跨档相加」是会把数字读错的那一句(各档持仓重叠):口径标签
              里有全文,两档以上时这里再常驻一行 —— 并排的战绩表最容易诱人
              把各行加起来。悬停 / 点按看完整论证。 */}
          {shown.length >= 2 ? (
            <p className="page-head__desc" style={{ marginTop: "var(--s-1)" }}>
              <Icon
                s={t("各档持仓重叠,战绩不可跨档相加")}
                title={t(CROSS_TIER_CAVEAT)}
              />
            </p>
          ) : null}
        </PageHead>

        {data?.error ? (
          <div style={{ marginBottom: "var(--s-4)" }}>
            <LoadError
              error={data.error}
              staleAt={shown.length > 0 ? lastRefreshed || null : null}
              autoRetry={autoRefresh}
              onRetry={() => load()}
            />
          </div>
        ) : null}

        {/* 预览生效时**不加任何横幅**(2026-09-14 用户定向)。此处曾有一条
            「已忽略全部展示开关 · 公众此刻看到的是…」的琥珀条,已按要求去掉
            —— 预览页因此与公众页在版式上完全一致,这正是「所见即所得」要的
            效果。代价是页面本身不再自报视角:进预览的唯一入口在 /manage 那枚
            按钮上(它的 title 写明了这是管理视角),当前对外配置去那张表看。
            `configured` 因此只用于渲染判据(effectiveDisplay),不再有展示位。 */}

        {gate === "denied" ? (
          // 明确拒绝,不退回公开视图装作没事(2026-09-14 用户定向)。整页
          // 内容不渲染 —— 否则运营会把公众视角误当成预览结果。
          <div className="ds-empty">
            <b>{t("管理预览需要有效令牌")}</b>
            <div className="ds-hint" style={{ marginTop: "var(--s-2)" }}>
              {t(
                "这个浏览器里没有已验证的管理令牌,或它已失效。去运营管理页验证后再从那里进入预览。",
              )}
            </div>
            <div style={{ marginTop: "var(--s-3)" }}>
              <Link className="ds-btn" href="/manage">
                {t("去运营管理页 →")}
              </Link>
            </div>
          </div>
        ) : !data ? (
          <div className="ds-empty">{t("正在加载策略中心战绩…")}</div>
        ) : shown.length === 0 && data.error ? null : shown.length === 0 ? (
          <div className="ds-empty">
            {t(
              "暂无启用中的跟单策略 — 引擎播种聪明钱白名单并跑通一轮跟单后,这里会按信号族出现各档的纸面战绩",
            )}
          </div>
        ) : allHidden ? (
          // 四块全关:不让页面变成一片空白(那会被当成挂了),但也不说「被藏了」
          // —— 那句话本身就是情报。与 /manage 未验证时整页不渲染同一条纪律。
          <div className="ds-empty">{t("策略中心暂未开放")}</div>
        ) : (
          <>
            {/* 筛选条:一排 32px 控件,直接躺在页面底上(不套卡)—— 它是主表卡
              的参数,不是与主表并列的第二块内容。

              卡片/列表切换用 Segmented(互斥语义:同一时刻只能看一种视图),
              与下面「按策略筛选仓位」那种任选/筛选语义的一排 .ds-btn 刻意
              不是同一种控件。默认列表,选择记进 localStorage(见
              changeViewMode)。

              「不可跨档相加」的声明原本挂在这一行右端,现已并进页头那条唯一的
              琥珀口径条 —— 两种视图消费同一份 shown/groups,声明只需要一处。

              2026-09-14:卡片区关掉时这条切换器也一起收起 —— 它切的就是卡片
              /列表两种**策略卡**视图,没有卡片可切时留着它是个空旋钮。 */}
            {display.cards ? (
              <div className="filter-bar">
                <Segmented<ViewMode>
                  ariaLabel={t("展示方式")}
                  options={[
                    { label: t("列表"), value: "list" },
                    { label: t("卡片"), value: "card" },
                  ]}
                  value={viewMode}
                  onChange={changeViewMode}
                />
              </div>
            ) : null}

            {!display.cards ? null : viewMode === "card" ? (
              // 策略卡:按信号族分组(共识 → 异常大额 → 分歧 → 钱包画像,按
              // 信息强度递减排列,也是 FAMILY_ORDER 的实现顺序;「共振」排在
              // 这四族之后,因为它不是自成一类的信号,而是这四族"是否同时
              // 指向同一边"本身,不参与信息强度这把排序尺)。族标题行只留
              // 「族名 + 档数 + (?)」——"这一族在回答什么"那几句(含反向对照档
              // 怎么成对读)收进 (?) 的悬停,不占正文;与族开关按钮的 title 是
              // 同一份 blurb,不写第二套。
              groups.map((g) => (
                <section key={g.key} style={{ marginBottom: "var(--s-5)" }}>
                  <div
                    style={{
                      display: "flex",
                      alignItems: "baseline",
                      gap: "var(--s-3)",
                      flexWrap: "wrap",
                      paddingBottom: "10px",
                    }}
                  >
                    <span style={{ fontSize: "var(--t-lg)", fontWeight: 600 }}>
                      {t(g.meta.title)}
                    </span>
                    <span className="ds-hint">
                      {t("{n} 档", { n: g.items.length })}
                    </span>
                    <span
                      className="ds-hint"
                      style={{ color: "var(--ww-text-faint)" }}
                    >
                      <Icon s="(?)" title={t(g.meta.blurb)} />
                    </span>
                  </div>
                  {/* 卡宽固定 320px、左对齐平铺(见 StrategyCard 顶部注释):
                    用 flex-wrap 而不是 grid —— 卡宽本来就固定,grid 的列
                    轨道在这里只会多出一层"某族卡片填不满一行时空轨道怎么
                    折叠"的行为要推演,平铺没有这个问题。 */}
                  <div
                    style={{
                      display: "flex",
                      flexWrap: "wrap",
                      gap: "var(--s-4)",
                    }}
                  >
                    {g.items.map((s) => (
                      <StrategyCard
                        key={s.id}
                        s={s}
                        leading={s.id === leaderId}
                        depthLimited={depthLimited}
                        historyDays={viewer?.historyDays ?? 0}
                      />
                    ))}
                  </div>
                </section>
              ))
            ) : (
              // 列表:全部档位一张整表,不按族分小节(见 StrategyListView 顶部
              // 注释)。行序仍按信号族分组(与卡片视图共用同一份 groups),族名
              // 以灰底标签跟在策略名后。
              <section style={{ marginBottom: "var(--s-5)" }}>
                <StrategyListView
                  groups={groups}
                  leaderId={leaderId}
                  depthLimited={depthLimited}
                  historyDays={viewer?.historyDays ?? 0}
                />
              </section>
            )}

            {/* 三个数据区(净值曲线/优势矩阵/仓位明细)收敛为副 tab
              (2026-08-13,用户定向):此前三块纵向堆叠,首屏要滚很久才到
              仓位明细;三块回答的是同一批仓位的三个视角(走势/赛道透视/
              原始行),互斥切换比并排铺开更贴合阅读方式。默认停在净值
              曲线 —— 保持旧版首屏第一眼看到的东西不变。tab 状态不持久化:
              这是"本次会话看到哪了",不是长期偏好(与详情弹窗 tab 同一
              裁决,区别于卡片/列表视图的 localStorage)。

              2026-09-14:选项表由 openCenterTabs 派生 —— 关掉的块连它的
              tab 标签一起不出现(而不是标签还在、点进去是空的),页面读不出
              曾经有过这一块。只剩一块时索性连 Segmented 也不画:一个只有
              一个选项的切换器是纯噪音。 */}
            {effCenterTab != null ? (
              <section>
                {openCenterTabs.length >= 2 ? (
                  <Segmented<CenterTab>
                    ariaLabel={t("数据区切换")}
                    className="ds-segmented--wrap"
                    options={openCenterTabs.map((k) =>
                      k === "curve"
                        ? { label: t("结算净值曲线"), value: k }
                        : k === "matrix"
                          ? { label: t("赛道 × 策略优势矩阵"), value: k }
                          : {
                              // 深度受限时不显示计数(2026-09-17 最终评审
                              // M4):depthLimited 为真时这里的计数只是
                              // "服务端按档位裁剪之后剩下几条",不是这档
                              // 的真实仓位数——匿名恒为 0,读起来像"没有
                              // 仓位"而不是"被隐藏了"。tab 体本身已经在
                              // depthLimited 时换成升级提示,标题不再需要
                              // 数字来解释里面有什么。
                              label: depthLimited
                                ? t("仓位明细")
                                : t("仓位明细({n})", {
                                    n: shownSettled.length + shownOpen.length,
                                  }),
                              value: k,
                            },
                    )}
                    value={effCenterTab}
                    onChange={setCenterTab}
                  />
                ) : null}
                <div style={{ marginTop: "var(--s-3)" }}>
                  {effCenterTab === "curve" ? (
                    <>
                      {/* 结算净值阶梯曲线:族开关放卡片外(既有约定),曲线卡片
                        本身只管画图。原区块标题降级为 hint —— tab 标签已经
                        承担了"这是什么"的职责。 */}
                      <div
                        className="ds-hint"
                        style={{ marginBottom: "var(--s-2)" }}
                      >
                        {t("累计已实现盈亏 · 实线/虚线区分策略")}
                      </div>
                      <FamilyToggles
                        groups={groups}
                        active={activeFamilies}
                        onToggle={toggleFamily}
                      />
                      <div
                        className="ds-card"
                        style={{ padding: "var(--s-4)" }}
                      >
                        <EquityCurve series={visibleSeries} />
                      </div>
                    </>
                  ) : effCenterTab === "matrix" ? (
                    depthLimited ? (
                      <DepthLimitedNote
                        historyDays={viewer?.historyDays ?? 0}
                        signedIn={signedIn}
                      />
                    ) : (
                      <EdgeMatrixBody shown={shown} />
                    )
                  ) : depthLimited ? (
                    <DepthLimitedNote
                      historyDays={viewer?.historyDays ?? 0}
                      signedIn={signedIn}
                    />
                  ) : (
                    <PositionsTabBody />
                  )}
                </div>
              </section>
            ) : null}
          </>
        )}
      </main>
    </DisplayCtx.Provider>
  );

  // 仓位明细 tab 体:已结算/持有中切换 + 按策略筛选 + 深度分析入口。
  // 提成局部函数(非顶层组件)是因为它闭包引用了 FollowPage 的一大把
  // state/派生值(posTab/stratFilter/shownSettled/analysisOpen…),提顶层
  // 要穿十来个 prop;而它不含任何 hook,作为渲染函数每次重算是安全的。
  function PositionsTabBody() {
    return (
      <>
        <div className="filter-bar">
          <Segmented<PosTab>
            ariaLabel={t("仓位状态")}
            options={[
              {
                label: t("已结算 · 落袋({n})", { n: shownSettled.length }),
                value: "settled",
              },
              {
                label: t("持有中 · 待结算({n})", { n: shownOpen.length }),
                value: "open",
              },
            ]}
            value={posTab}
            onChange={setPosTab}
          />
          {posTab === "open" ? (
            <span className="filter-row__label">{t("不显示浮盈")}</span>
          ) : null}
          {/* 深度分析(页面级入口):分析对象 = 当前策略筛选下的全部仓位。
              放筛选条右端 —— 它消费的就是这行筛出来的集合,语义同组;选中
              某一档时与详情弹窗「深度分析」tab 内容一致,选「全部策略」时
              是跨档聚合(详情弹窗给不了的视角)。 */}
          <span className="filter-bar__right">
            <button
              type="button"
              className="ds-btn"
              onClick={() => setAnalysisOpen(true)}
              title={t(
                "对当前筛选的全部历史下注做六维度可视化分析:下注质量 · 赔率带校准 · 盈亏分布 · 时间走势 · 持有时长 · 赛道细分",
              )}
            >
              {filterName
                ? t("深度分析({name})", { name: t(filterName) })
                : t("深度分析(全部策略)")}
            </button>
          </span>
        </div>
        {/* 按策略筛选:一排独立的筛选钮 + 蓝描边选中态,不是 Segmented ——
            Segmented 在这套皮里专表"互斥切换"(卡片/列表、已结算/持有中),
            而这里是「筛选入口」语义,而且 20 档时一条 Segmented 会挤成一整
            块灰底胶囊墙,选中项反而看不出来。只有一条策略时筛选没有意义,
            不渲染。 */}
        {shown.length >= 2 ? (
          <div
            className="filter-row"
            role="group"
            aria-label={t("按策略筛选仓位")}
            style={{ marginBottom: "var(--s-3)" }}
          >
            <span className="filter-row__label">{t("按策略筛选")}</span>
            <button
              type="button"
              className={`ds-btn ds-btn--sm ${effFilter === FILTER_ALL ? "ds-btn--active" : ""}`}
              aria-pressed={effFilter === FILTER_ALL}
              onClick={() => setStratFilter(FILTER_ALL)}
            >
              {t("全部策略")}
            </button>
            {/* 只写档名,不带 emoji —— emoji 只在三个位置出现(灰底名称
                标签内 / KPI 图标位 / 12px 小标前缀),按钮上不放。档位符号
                仍然在卡片标题条、列表行、详情弹窗标题这三处名称位出现,
                同一档在页面上认得出来,不靠这排筛选钮重复一遍。 */}
            {shown.map((s) => (
              <button
                key={s.id}
                type="button"
                className={`ds-btn ds-btn--sm ${effFilter === s.id ? "ds-btn--active" : ""}`}
                aria-pressed={effFilter === s.id}
                onClick={() => setStratFilter(s.id)}
              >
                {t(s.name)}
              </button>
            ))}
          </div>
        ) : null}
        <Modal
          open={analysisOpen}
          onClose={() => setAnalysisOpen(false)}
          title={t("深度分析 · {name}", {
            name: filterName ? t(filterName) : t("全部策略"),
          })}
          width={DETAIL_DIALOG_WIDTH}
        >
          {/* 全部策略聚合时声明重复下注口径:各档持仓大面积重叠(见
                  CROSS_TIER_CAVEAT),聚合样本把同一信号在多档下的仓各算
                  一笔 —— 这在「每档是独立纸面账户」的语义下成立,但读者
                  必须知道样本不独立。 */}
          <DeepAnalysisPanel
            rows={[...byFilter(settledRows), ...byFilter(openRows)]}
            exitCounterfactual={
              // 单档筛选时取该档摘要;跨档聚合不给(重复下注下 Δ 不可相加)。
              effFilter === FILTER_ALL
                ? undefined
                : shown.find((x) => x.id === effFilter)?.exitCounterfactual
            }
            scopeNote={
              effFilter === FILTER_ALL && shown.length >= 2
                ? t(
                    "全部策略聚合:多档会跟进同一信号,样本含跨档重复下注,不是相互独立的下注",
                  )
                : undefined
            }
          />
        </Modal>
        {posTab === "settled" ? (
          <SettledTable
            rows={shownSettled}
            emptyText={
              filterName
                ? t("「{name}」策略尚无已结算的纸面仓位", {
                    name: t(filterName),
                  })
                : undefined
            }
          />
        ) : (
          <OpenTable
            rows={shownOpen}
            emptyText={
              filterName
                ? t("「{name}」策略当前没有持仓中的纸面仓位", {
                    name: t(filterName),
                  })
                : undefined
            }
          />
        )}
      </>
    );
  }
}

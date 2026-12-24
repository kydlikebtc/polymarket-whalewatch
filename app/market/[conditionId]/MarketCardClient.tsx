"use client";
import { WatchButton } from "../../WatchButton";

import Link from "../../Link";
import { useParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
  fmtSignedUsdCompact,
  InlineLoadError,
  LoadError,
  MarketSlugActions,
  PageHead,
  Segmented,
  StatCard,
  Tag,
  WalletLink,
} from "../../ui";
import { EmbedSnippet } from "../../EmbedSnippet";
import { useLang } from "../../i18n";
import { CombosSection } from "./CombosSection";
import { BookSection } from "./BookSection";
import { ClarificationsNote } from "./ClarificationsNote";
import { MmSkewNote } from "./MmSkewNote";
import { RewardsNote } from "./RewardsNote";
import { HolderCommentsNote } from "./HolderCommentsNote";
import { ScoreTimeline } from "./ScoreTimeline";
import { CostDistributionBlock } from "./CostDistribution";
import { HolderConcentration } from "./HolderConcentration";
import { KlineView, useMarketKline } from "./KlineView";
import { useMarkerMode } from "./markerModeStore";
import {
  markDrawOrder,
  markerModeOptions,
  markRadius,
  orderMarkLine,
  orderMarkLower,
  orderMarksNote,
} from "./orderMarks";
import { MARKER_COLOR, MARKER_FALLBACK, MarkerKey } from "./replayMarks";
import { OiTrendSection } from "./OiTrendSection";
import { PretradeStrip } from "./PretradeStrip";
import { ReplayLanes } from "./ReplayLanes";
import {
  cursorFromPointer,
  lastIndexAtOrBefore,
  leaveCursor,
  plotX,
  REPLAY_PAD_L,
  REPLAY_PAD_R,
  REPLAY_W,
  replayTicks,
  timeLabel,
} from "./replayLanes";
import { SectionBar } from "./SectionBar";
import { VolumeSection } from "./VolumeSection";
import { catLabel, subLabel } from "../../../lib/categoryLabel";
import type { PulseBoardTag } from "../../../lib/marketPulse";
import type { ReplayOverlay } from "../../../lib/replayOverlay";
import type { ResolutionState, Verdict } from "../../../lib/resolutions";
import {
  DEFAULT_MARKER_MODE,
  MARKERS_PARAM,
  type MarkerMode,
} from "../../../lib/markerModeRules";
import type { OrderRule } from "../../../lib/orders/feedOrders";
import { orderRuleLabel } from "../../orderRowView";
import { marketUrl } from "../../../lib/polymarketLinks";

// 市场脉搏标签条(2026-08-31)。与 /pulse 的榜单行同一套视觉语言,刻意不另起
// 一套:分类用 --brand、本站的判断用 --warn、涨跌色 --up/--down 谁都不占。
// 读者在脉搏页看到的 chip 和在这里点进来看到的必须长一样,否则「同一个市场」
// 这件事就得靠标题去对。
//
// ⚠️ 时间口径与卡片其余部分不同:卡片其余字段是**此刻**的成交窗口,榜单标记是
// `day` 那个**已收盘的完整 UTC 日**。这个差别写在 title 里,不靠读者猜。
function PulseTags({ pulse }: { pulse: NonNullable<Payload["pulse"]> }) {
  const { t } = useLang();
  const primary = pulse.category != null ? t(catLabel(pulse.category)) : null;
  const sub = pulse.subcategory != null ? t(subLabel(pulse.subcategory)) : null;
  const boardLabel = (k: PulseBoardTag): string =>
    k === "anomaly"
      ? t("异常")
      : k === "divergence"
        ? t("分歧")
        : k === "ghost"
          ? t("无鲸")
          : t("洗量");
  if (primary == null && pulse.boards.length === 0) return null;
  // 返回片段而不是自带包裹:对齐交给外层那一行 flex 统一管。带 title 的
  // tooltip 包裹层必须也是 inline-flex —— 普通 span 作为 flex item 会按自己的
  // 行盒撑高,与直接放进去的 <Tag> 差出几像素(实测三种对齐上下文差 6.5px)。
  const tip = (key: string, title: string, node: ReactNode) => (
    <span key={key} title={title} style={{ display: "inline-flex" }}>
      {node}
    </span>
  );
  return (
    <>
      {primary != null && <Tag variant="brand">{primary}</Tag>}
      {sub != null && sub !== primary && <Tag>{sub}</Tag>}
      {pulse.boards.map((k) =>
        tip(
          k,
          t("{d}（UTC）日榜判定，不是此刻窗口", { d: pulse.day }),
          <Tag variant="warn">{boardLabel(k)}</Tag>,
        ),
      )}
      {pulse.anomalyScore != null &&
        tip(
          "score",
          t("{d}（UTC）异常分 {s}/100", {
            d: pulse.day,
            s: pulse.anomalyScore,
          }),
          <Tag variant="warn">
            {t("异常分 {s}", { s: pulse.anomalyScore })}
          </Tag>,
        )}
    </>
  );
}

// ---- API payload types (server truth lives in /api/market/[conditionId]) --

interface FlowWallet {
  wallet: string;
  exposureUsd: number;
  netShares: number;
  avgBuyPrice: number;
  score: number | null;
  winRate: number | null;
  isMarketMaker: boolean;
}
interface OutcomeFlow {
  outcome: string;
  totalExposureUsd: number;
  totalNetShares: number;
  wallets: FlowWallet[];
}
interface AccumRow {
  wallet: string;
  outcome: string;
  buyCount: number;
  exposureUsd: number;
  avgBuyPrice: number;
  hedgeSuspect: boolean;
  mmSuspect: boolean;
}
interface ConsensusInfo {
  outcome: string;
  walletCount: number;
  totalNetUsd: number;
  avgBuyPrice: number;
  wallets: { wallet: string; netUsd: number; score: number | null }[];
}
interface DisagreementSideInfo {
  outcome: string;
  walletCount: number;
  netUsd: number;
  weightedUsd: number;
}
interface Payload {
  conditionId: string;
  identity: { title: string; slug: string; eventSlug: string } | null;
  /** 市场脉搏视角(2026-08-31 additive)。旧缓存/旧部署可能没有这个键,
   *  故标可选 —— 与 /pulse 对 ghosts/washTop 同一套渲染侧防御。 */
  pulse?: {
    day: string;
    category: string | null;
    subcategory: string | null;
    boards: PulseBoardTag[];
    anomalyScore: number | null;
  } | null;
  meta: {
    volume24hr: number | null;
    liquidity: number | null;
    endDate: string | null;
    closed: boolean;
    outcomes: string[];
    outcomePrices: number[];
    /** gamma 的 UMA 状态:true 争议、false 提议过或已结算、null 没有动静。 */
    umaDisputed?: boolean | null;
  } | null;
  brief: {
    classification:
      | { kind: "consensus"; group: ConsensusInfo }
      | {
          kind: "disagreement";
          market: { sides: DisagreementSideInfo[]; tilt: string };
        }
      | { kind: "none" };
    smartFlow: OutcomeFlow[];
    accum: AccumRow[];
    /** 市场已终局结算 → 服务端已把 smartFlow 的敞口全部归零(见 lib/marketBrief)。 */
    settled: boolean;
  };
  freshFlow: {
    wallet: string;
    ageDays: number;
    usd: number;
    price: number;
    outcome: string;
    ts: number;
  }[];
  history: {
    type: string;
    createdAt: number;
    outcome: string;
    side: string;
    usd: number;
    price: number | null;
    won: number | null;
    price1h: number | null;
    price24h: number | null;
    resolved: boolean;
  }[];
  window: { trades: number; truncated: boolean; hours: number };
  error?: string;
}

const fmtUsd = (v: number) => Math.round(v).toLocaleString("en-US");
const fmtShares = (v: number) => Math.round(v).toLocaleString("en-US");
const fmtCents = (p: number) => `${+(p * 100).toFixed(1)}¢`;
// 变化写成 `41.9 → 44.1¢`(§1 数字格式):区间里只有末位带单位,前一位裸数字。
const fmtCentsNum = (p: number) => `${+(p * 100).toFixed(1)}`;
const fmtTime = (sec: number, locale: string) =>
  new Date(sec * 1000).toLocaleString(locale, { hour12: false });
const shortWallet = (w: string) =>
  w.length > 12 ? `${w.slice(0, 6)}…${w.slice(-4)}` : w;

// 信号类型的中文名 —— emoji 不裸放在正文里,收进灰底名称标签(§1)。
// 措辞与译文沿用 /wallet 档案页的同一张表(键已在 wallet 分片),两页说同
// 一件事就不该有两套说法;未知类型回退原始 type 串,不编造名字。
const TYPE_LABEL: Record<string, string> = {
  large: "💰 大单",
  smart: "🏆 聪明钱",
  consensus: "🔥 共识",
};

export default function MarketCard({
  initialTitle,
}: {
  /** 服务端从本地库读到的市场名:实时内容到之前先写在页头上。 */
  initialTitle: string | null;
}) {
  const { conditionId } = useParams<{ conditionId: string }>();
  const [data, setData] = useState<Payload | null>(null);
  const [error, setError] = useState<string | null>(null);
  // 「重试」= 把这个数加一,重跑下面的加载。(id 格式不对的地址到不了这里:
  // page.tsx 先 notFound() 了。)
  const [attempt, setAttempt] = useState(0);
  const { lang, t } = useLang();
  // 日期本地化:zh 沿用 zh-CN,en 用 en-US(格式随语言,数值不变)。
  const dtLocale = lang === "en" ? "en-US" : "zh-CN";

  useEffect(() => {
    let active = true;
    fetch(`/api/market/${conditionId}`)
      .then(async (r) => {
        const j = (await r.json().catch(() => ({}))) as Partial<Payload>;
        if (!active) return;
        // 上游额度用完时接口回 429 + 「retry shortly」:状态码一起收进技术
        // 细节,失败条的标题按它归类。
        if (!r.ok || j.error) {
          setError(
            r.ok
              ? (j.error ?? "")
              : `HTTP ${r.status}${j.error ? ` · ${j.error}` : ""}`,
          );
          return;
        }
        setError(null);
        setData(j as Payload);
      })
      .catch((e) => {
        if (active) setError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      active = false;
    };
  }, [conditionId, attempt]);

  // 整页没加载出来:页头照常给回市场卡的路,下面是全站同一个失败条 ——
  // 不再是一条只印原始报错、没有重试也没有出路的红框。
  if (error != null) {
    const shortId =
      conditionId.length > 14
        ? `${conditionId.slice(0, 8)}…${conditionId.slice(-6)}`
        : conditionId;
    return (
      <main className="ds-main">
        <PageHead
          crumb={<Link href="/market">← {t("市场卡")}</Link>}
          title={shortId}
          titleHint={conditionId}
        />
        <LoadError
          error={error}
          onRetry={() => {
            setError(null);
            setAttempt((n) => n + 1);
          }}
        />
      </main>
    );
  }
  if (!data) {
    return (
      <main className="ds-main">
        {initialTitle ? (
          <PageHead
            crumb={<Link href="/market">← {t("市场卡")}</Link>}
            title={initialTitle}
          />
        ) : null}
        <div className="ds-empty">{t("聚合中…")}</div>
      </main>
    );
  }

  const { identity, meta, brief, freshFlow, history, window: win } = data;
  const cls = brief.classification;
  const hoursToEnd =
    meta?.endDate != null
      ? (Date.parse(meta.endDate) - Date.now()) / 3_600_000
      : null;
  // 窗口留存敞口 KPI —— 就是下面 02 表按结果分组的合计,没有第二个口径。
  // 结算后服务端已把敞口归零(见 lib/marketBrief),那时这一格不出现。
  const exposureTotal = brief.smartFlow.reduce(
    (s, f) => s + f.totalExposureUsd,
    0,
  );
  const showExposureKpi = !brief.settled && exposureTotal > 0;
  // KPI 用的几个只读投影 —— 只为把 meta 的可空性收在一处,取值口径不变。
  const outcomes = meta?.outcomes ?? [];
  const prices = meta?.outcomePrices ?? [];
  const vol24h = meta?.volume24hr ?? null;
  const liquidity = meta?.liquidity ?? null;
  // 现价格里哪一侧是聪明钱站的那一侧 —— 蓝 = 当前选中(§2.1),纯展示派生。
  const smartSide = cls.kind === "consensus" ? cls.group.outcome : null;
  // 24h 量那一格的副行(设计稿 12 第 52 行:「流动性 $412,300 · 距结算 9 天」)。
  // 三个读数各自独立成条件、在这里拼:gamma 常见 volume24hr 为空而 liquidity
  // 有值(新市场/低活跃市场),把副行挂在主值上会让流动性与距结算一起消失 ——
  // 那是改版前没有的信息损失。主值缺就印「—」(判不了,不是 0,§1.2)。
  const volSubBits = [
    liquidity != null ? t("流动性 ${v}", { v: fmtUsd(liquidity) }) : null,
    hoursToEnd != null && hoursToEnd > 0
      ? `${t("距结算")} ${
          hoursToEnd < 48
            ? `${Math.round(hoursToEnd)}h`
            : t("{n}天", { n: Math.round(hoursToEnd / 24) })
        }`
      : null,
  ].filter((s): s is string => s != null);
  const showVolCell = vol24h != null || volSubBits.length > 0;
  const pulseBoardTagged =
    data.pulse != null &&
    (data.pulse.boards.length > 0 || data.pulse.anomalyScore != null);

  return (
    <main className="ds-main">
      {/* 页头 —— 上级导航(← 市场卡)· 24/600 标题(市场名永不截断,换行)·
          标签与 slug 同一行。原来的小标「🎯 市场信号卡 · 窗口近 Nh · M 笔」
          拆开:「市场卡」是真上级,进 crumb;窗口与笔数是这一屏读数的测量
          条件,进标签行打头(2026-10-30)。 */}
      <PageHead
        crumb={<Link href="/market">← {t("市场卡")}</Link>}
        title={identity?.title ?? data.conditionId}
        // 页头右侧动作钮 —— 关注 + 去 Polymarket 看原市场。地址走全站同一条
        // 约定 polymarket.com/event/ + eventSlug,不新造链接口径。刻意不是主
        // 按钮:本屏唯一那颗蓝底主按钮是 01 段的「拉一次价格曲线」。
        // 「事件页」(第二轮 N3)把同一事件的子市场并排看,站内跳转,不开新标签。
        actions={
          <>
            <WatchButton market={data.conditionId} />
            {/* 价格提醒(第四期 G27):去服务中心预填一条这个市场的价格穿越规则。
                已结算的市场价格不会再动,不给入口。 */}
            {!meta?.closed && (
              <WatchButton kind="price_cross" market={data.conditionId} />
            )}
            {identity?.eventSlug && (
              <Link
                className="ds-btn"
                href={`/event/${identity.eventSlug}`}
                title={t("这个市场所在事件的子市场并排看")}
                style={{ textDecoration: "none", flex: "0 0 auto" }}
              >
                {t("事件页")}
              </Link>
            )}
            {identity?.eventSlug && (
              <a
                className="ds-btn"
                href={marketUrl(identity.eventSlug)}
                target="_blank"
                rel="noreferrer"
                title={t("在 Polymarket 打开这个市场")}
                style={{ textDecoration: "none", flex: "0 0 auto" }}
              >
                Polymarket ↗
              </a>
            )}
          </>
        }
      >
        {/* 标签自成一行,不塞进 h1。h1 是 24px 字号,而 .ds-tag 固定 22px 高:
            塞进去就有三套并存的对齐上下文,实测垂直中心差 6.5px。单独一行 +
            align-items:center 一次性消掉。slug 与口径句一并收进这一行(设计稿
            12):页头下面紧跟 KPI,不再留一条孤零零的灰行。 */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            flexWrap: "wrap",
            gap: "var(--s-2)",
            marginTop: "var(--s-2)",
            fontSize: "var(--t-sm)",
            color: "var(--ww-text-muted)",
          }}
        >
          <span>
            {t("窗口近 {h}h · {n} 笔 ≥$500 成交", {
              h: win.hours,
              n: win.trades,
            })}
          </span>
          {meta?.closed && <Tag>{t("已结算")}</Tag>}
          {/* 结算进度:只在可能已进入结算流程时出现(已过结束时间、或 gamma 已有
              UMA 动静;已关的市场只在争议中时出现),点一下才查上游。 */}
          {meta &&
            (!meta.closed || meta.umaDisputed === true) &&
            ((hoursToEnd != null && hoursToEnd <= 0) ||
              meta.umaDisputed != null) && (
              <ResolutionProgress
                conditionId={data.conditionId}
                outcomes={outcomes}
              />
            )}
          {data.pulse && <PulseTags pulse={data.pulse} />}
          {/* 口径先行:榜单标记是已收盘那个 UTC 日的判定,不是此刻窗口。
              原来只写在 tooltip 里,触屏读者看不到 —— 提到明面上。 */}
          {pulseBoardTagged && data.pulse && (
            <span>
              {t("{d}（UTC）日榜判定，不是此刻窗口", { d: data.pulse.day })}
            </span>
          )}
          {identity && (
            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "var(--s-1)",
                minWidth: 0,
                color: "var(--ww-link)",
                overflowWrap: "anywhere",
              }}
            >
              {identity.slug}
              <MarketSlugActions
                slug={identity.slug}
                eventSlug={identity.eventSlug}
              />
            </span>
          )}
        </div>
      </PageHead>

      {/* 结算说明(W3):市场上贴过说明才出现,最新的一条整段显示。 */}
      <ClarificationsNote conditionId={data.conditionId} />

      {/* 统计声明放数据前面(§5 口径条),不放脚注 */}
      {win.truncated && (
        <div
          className="ds-callout ds-callout--warn"
          style={{ marginBottom: "var(--s-5)" }}
        >
          {t("窗口触顶截断：成交超过分页上限，下方计数与金额都是下界。")}
        </div>
      )}

      {/* KPI 分格卡 —— 现价各一格 + 24h 量 + 窗口留存敞口。格数随市场变
          (常见是三格),手机宽度两列时落单的最后一格占满一行,不留灰格子。 */}
      {(outcomes.length > 0 || showVolCell || showExposureKpi) && (
        <section
          className="kpi kpi--fill-odd"
          style={{ marginBottom: "var(--s-4)" }}
        >
          {outcomes.slice(0, 4).map((o, i) => {
            const isSmart = smartSide != null && smartSide === o;
            return (
              <StatCard key={o} label={t("现价 · {o}", { o })}>
                <div
                  className="kpi-value"
                  style={isSmart ? { color: "var(--ww-link)" } : undefined}
                >
                  {prices[i] != null ? (
                    fmtCents(prices[i])
                  ) : (
                    // 「—」是判不了(缺 asset 不可取价),不是 0（§1.2）
                    <span className="faint">—</span>
                  )}
                </div>
                {isSmart && <div className="kpi-sub">{t("聪明钱这一侧")}</div>}
              </StatCard>
            );
          })}
          {showVolCell && (
            <StatCard label={t("24h 量")}>
              <div className="kpi-value">
                {vol24h != null ? (
                  `$${fmtUsd(vol24h)}`
                ) : (
                  <span className="faint">—</span>
                )}
              </div>
              {volSubBits.length > 0 && (
                <div className="kpi-sub">{volSubBits.join(" · ")}</div>
              )}
            </StatCard>
          )}
          {showExposureKpi && (
            <StatCard label={t("窗口留存敞口")}>
              <div className="kpi-value">${fmtUsd(exposureTotal)}</div>
              <div className="kpi-sub">
                {brief.smartFlow
                  .map(
                    (f) =>
                      `${f.outcome} ${Math.round(
                        (f.totalExposureUsd / exposureTotal) * 100,
                      )}%`,
                  )
                  .join(" / ")}
              </div>
            </StatCard>
          )}
        </section>
      )}

      {/* 筹码条(T11):下单前要看的几个读数放在一屏里;持有人和盘口点了才读。 */}
      <PretradeStrip conditionId={data.conditionId} />

      {/* 共识 / 分歧判定条 —— 一张白卡:徽章担语义色,句子担事实,
          右侧灰底名称标签列出参与的钱包与评分。 */}
      <section style={{ marginBottom: "var(--s-4)" }}>
        <div
          className="ds-card"
          style={{
            display: "flex",
            alignItems: "center",
            gap: "var(--s-3)",
            flexWrap: "wrap",
            padding: "14px var(--s-4)",
            fontSize: "var(--t-md)",
          }}
        >
          {cls.kind === "consensus" && (
            <>
              <Tag variant="up">{t("🔥 共识")}</Tag>
              <span>
                <span style={{ fontWeight: 600 }}>
                  {t("{n} 个白名单钱包买入 {o}", {
                    n: cls.group.walletCount,
                    o: cls.group.outcome,
                  })}
                </span>
                {t(" · 合计净买入 ${v} · 均价 {p}", {
                  v: fmtUsd(cls.group.totalNetUsd),
                  p: fmtCents(cls.group.avgBuyPrice),
                })}
              </span>
              <span
                style={{
                  display: "flex",
                  gap: "var(--s-1)",
                  marginLeft: "auto",
                  flexWrap: "wrap",
                }}
              >
                {cls.group.wallets.map((w) =>
                  w.score != null ? (
                    <Tag key={w.wallet}>
                      {shortWallet(w.wallet)} · {Math.round(w.score)}
                    </Tag>
                  ) : (
                    // 没有评分的那一枚整枚压暗(设计稿 12)。灰底标签本身不表示
                    // 状态,这里压暗的是字:「—」是判不了、不是 0 分,与旁边那些
                    // 真有分数的标签同亮度会被读成「评分等于 —」。
                    <span
                      key={w.wallet}
                      className="ds-tag"
                      style={{ color: "var(--ww-text-muted)" }}
                    >
                      {shortWallet(w.wallet)} · —
                    </span>
                  ),
                )}
              </span>
            </>
          )}
          {cls.kind === "disagreement" && (
            <>
              <Tag>{t("⚖️ 分歧")}</Tag>
              <span>
                <span style={{ fontWeight: 600 }}>
                  {cls.market.tilt === "lopsided" ? t("一边倒") : t("势均力敌")}
                </span>
                {" · "}
                {/* 结算后这个金额仍是真话,但只在「窗口内投入了多少」这层为真
                    —— 裸 $ 会被读成「现在还押着这么多」,所以补上口径词。
                    检测器本身不动(与告警链路共用),只改称谓。 */}
                {cls.market.sides.map((s) => (
                  <span key={s.outcome} style={{ marginRight: "var(--s-3)" }}>
                    {brief.settled
                      ? t("{o} {n} 钱包 · 窗口净买入 ${v}", {
                          o: s.outcome,
                          n: s.walletCount,
                          v: fmtUsd(s.netUsd),
                        })
                      : t("{o} {n} 钱包 ${v}", {
                          o: s.outcome,
                          n: s.walletCount,
                          v: fmtUsd(s.netUsd),
                        })}
                  </span>
                ))}
              </span>
            </>
          )}
          {cls.kind === "none" && (
            <span className="muted">
              {t("窗口内无聪明钱共识/分歧（阈值：≥2 白名单钱包各 ≥$5k 敞口）")}
            </span>
          )}
        </div>
        {cls.kind !== "none" && (
          <div className="ds-hint" style={{ marginTop: "var(--s-2)" }}>
            {t("🤖 做市机器人不计入共识投票")}
          </div>
        )}
      </section>

      {/* 01 复盘 —— 点击才拉曲线,市场卡自身零上游的纪律不被稀释;
          曲线不可变,服务端 10 分钟缓存按市场去重。 */}
      <ReplaySection conditionId={conditionId} />

      {/* 02 Smart-money retained exposure — 结算后标题与口径都改写为「台账」,
          因为「留存」在结算后不成立(见 lib/marketBrief 结算闸门)。 */}
      <section style={{ marginBottom: "var(--s-4)" }}>
        {/* 结算口径原来是一条整页宽的琥珀条,与上面「窗口触顶截断」那条并存时
            一屏两条琥珀(全页至多一条)。会改变读数的那半句压成卡底一行(见下
            方 note-strip),REDEEM 为什么推不出仓位则收进「窗口净股数」表头的
            title —— 那是方法论,不占正文。 */}
        <div className="ds-card" style={{ overflow: "hidden" }}>
          <SectionBar
            n="02"
            title={brief.settled ? t("聪明钱窗口台账") : t("聪明钱留存敞口")}
            note={
              brief.settled
                ? t("近 {h}h · 市场已结算", { h: win.hours })
                : t("近 {h}h · 净股数 × 买入均价", { h: win.hours })
            }
          />
          {brief.smartFlow.length === 0 ? (
            <div className="ds-empty" style={{ border: 0, borderRadius: 0 }}>
              {t("窗口内无白名单钱包留仓")}
            </div>
          ) : (
            <div
              className="ds-table-wrap"
              style={{ border: 0, borderRadius: 0, boxShadow: "none" }}
            >
              <table className="ds-table">
                <thead>
                  <tr>
                    <th>{t("结果")}</th>
                    <th>{t("钱包")}</th>
                    {/* 结算后这一列若还印 $0 就是一排废数字;换成净股数,
                        台账才留得住「谁押得最大」这个唯一还成立的事实。 */}
                    <th
                      className="is-right"
                      title={
                        brief.settled
                          ? t(
                              "赎回（REDEEM）不走成交流水，无法从买卖推算，故结算后不声称任何仓位「仍持有」。",
                            )
                          : undefined
                      }
                    >
                      {brief.settled ? t("窗口净股数") : t("敞口")}
                    </th>
                    <th className="is-right">{t("买入均价")}</th>
                    <th className="is-right">{t("评分/胜率")}</th>
                  </tr>
                </thead>
                <tbody>
                  {brief.smartFlow.flatMap((f) =>
                    f.wallets.map((w, i) => (
                      <tr key={`${f.outcome}:${w.wallet}`}>
                        {/* 组首行才印结果与合计;行内不加粗,层级靠分格线 */}
                        <td data-label={t("结果")}>
                          {i === 0 ? (
                            <>
                              {f.outcome}{" "}
                              <span className="muted">
                                {brief.settled
                                  ? fmtShares(f.totalNetShares)
                                  : `$${fmtUsd(f.totalExposureUsd)}`}
                              </span>
                            </>
                          ) : (
                            ""
                          )}
                        </td>
                        <td data-label={t("钱包")}>
                          <span
                            style={{
                              display: "inline-flex",
                              alignItems: "center",
                              gap: "var(--s-2)",
                            }}
                          >
                            <WalletLink address={w.wallet}>
                              {shortWallet(w.wallet)}
                            </WalletLink>
                            {w.isMarketMaker && (
                              <span
                                title={t(
                                  "做市机器人：池内保留但不计入共识/分歧投票",
                                )}
                                style={{ display: "inline-flex" }}
                              >
                                <Tag variant="warn">{t("🤖 做市")}</Tag>
                              </span>
                            )}
                          </span>
                        </td>
                        <td
                          className="mono is-right"
                          data-label={
                            brief.settled ? t("窗口净股数") : t("敞口")
                          }
                        >
                          {brief.settled
                            ? fmtShares(w.netShares)
                            : `$${fmtUsd(w.exposureUsd)}`}
                        </td>
                        <td
                          className="mono is-right"
                          data-label={t("买入均价")}
                        >
                          {fmtCents(w.avgBuyPrice)}
                        </td>
                        {/* 评分/胜率与敞口、买入均价同亮度(设计稿 12 第 79-82
                            行是 #081d35 正文色):这一列是「这个钱包值不值得
                            跟」的判断依据,压暗会让它比左边的数字弱一档。 */}
                        <td
                          className="mono is-right"
                          data-label={t("评分/胜率")}
                        >
                          {w.score != null ? (
                            Math.round(w.score)
                          ) : (
                            <span className="faint">—</span>
                          )}
                          {w.winRate != null
                            ? ` / ${Math.round(w.winRate * 100)}%`
                            : ""}
                        </td>
                      </tr>
                    )),
                  )}
                </tbody>
              </table>
            </div>
          )}
          {brief.settled && brief.smartFlow.length > 0 && (
            <div className="note-strip">
              {t(
                "市场已结算：敞口归零，表中是窗口内的成交事实，不是当前持仓。",
              )}
            </div>
          )}
        </div>
      </section>

      {/* 03 持仓透视 —— 官方持仓快照,与 02 的「24h 成交推出来的留存」互补。
          与 01 同一条纪律:点一下才打上游(/v2/holders + /v2/oi 各 1 次)。 */}
      <HoldersSection conditionId={conditionId} />

      {/* 做市商库存(W19):成交前 50 名的市场,引擎每小时数一次前 100 名持有人里已识别做市商
          两边各持多少股。零上游,打开就读;没读过或没认出做市商就不画。 */}
      <MmSkewNote conditionId={conditionId} />
      <HolderCommentsNote conditionId={conditionId} />

      {/* 04 未平仓量走势(第二轮 U5)—— 读引擎每天攒的快照,零上游,打开就读。
          03 是此刻的持仓快照(谁拿着),这里是近 7–30 天这个市场的钱进出。 */}
      <OiTrendSection conditionId={conditionId} />

      {/* 05 Split-buy accumulators — 结算后只是改称谓:「拆单买入」是窗口内的
          行为观察,结算改变不了它;不成立的只有「敞口(still held)」这个词。 */}
      <section style={{ marginBottom: "var(--s-4)" }}>
        <div className="ds-card" style={{ overflow: "hidden" }}>
          <SectionBar
            n="05"
            title={t("拆单累计")}
            note={
              brief.settled
                ? t("≥3 笔 · 单笔 <$10k · 窗口净买入 ≥$2k")
                : t("≥3 笔 · 单笔 <$10k · 敞口 ≥$2k")
            }
          />
          {brief.accum.length === 0 ? (
            <div className="ds-empty" style={{ border: 0, borderRadius: 0 }}>
              {t("窗口内无拆单累计")}
            </div>
          ) : (
            <div
              className="ds-table-wrap"
              style={{ border: 0, borderRadius: 0, boxShadow: "none" }}
            >
              <table className="ds-table">
                <thead>
                  <tr>
                    <th>{t("钱包")}</th>
                    <th>{t("结果")}</th>
                    <th className="is-right">
                      {brief.settled ? t("窗口净买入") : t("敞口")}
                    </th>
                    <th className="is-right">{t("笔数")}</th>
                    <th className="is-right">{t("均价")}</th>
                    <th className="is-right">{t("标记")}</th>
                  </tr>
                </thead>
                <tbody>
                  {brief.accum.map((g) => (
                    <tr key={`${g.wallet}:${g.outcome}`}>
                      <td data-label={t("钱包")}>
                        <WalletLink address={g.wallet}>
                          {shortWallet(g.wallet)}
                        </WalletLink>
                      </td>
                      <td data-label={t("结果")}>{g.outcome}</td>
                      <td
                        className="mono is-right"
                        data-label={brief.settled ? t("窗口净买入") : t("敞口")}
                      >
                        ${fmtUsd(g.exposureUsd)}
                      </td>
                      <td className="mono is-right" data-label={t("笔数")}>
                        {g.buyCount}
                      </td>
                      <td className="mono is-right" data-label={t("均价")}>
                        {fmtCents(g.avgBuyPrice)}
                      </td>
                      {/* 标记 = 需留神的口径 → 琥珀描边(§2.1) */}
                      <td className="is-right" data-label={t("标记")}>
                        <span
                          style={{
                            display: "inline-flex",
                            gap: "var(--s-1)",
                            justifyContent: "flex-end",
                            flexWrap: "wrap",
                          }}
                        >
                          {g.hedgeSuspect && (
                            <Tag variant="warn">{t("疑似对冲")}</Tag>
                          )}
                          {g.mmSuspect && (
                            <Tag variant="warn">{t("🤖 疑似做市")}</Tag>
                          )}
                          {!g.hedgeSuspect && !g.mmSuspect && (
                            <span className="faint">·</span>
                          )}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      {/* 06 Fresh-wallet unusual flow */}
      <section style={{ marginBottom: "var(--s-4)" }}>
        <div className="ds-card" style={{ overflow: "hidden" }}>
          <SectionBar
            n="06"
            title={t("新钱包异常流")}
            note={t("账龄 ≤7 天 · 单笔 ≥$5k 买入")}
          />
          {freshFlow.length === 0 ? (
            <div className="ds-empty" style={{ border: 0, borderRadius: 0 }}>
              {t("窗口内无新钱包大额买入")}
            </div>
          ) : (
            <div
              className="ds-table-wrap"
              style={{ border: 0, borderRadius: 0, boxShadow: "none" }}
            >
              <table className="ds-table">
                <thead>
                  <tr>
                    <th>{t("钱包")}</th>
                    <th>{t("账龄")}</th>
                    <th>{t("结果")}</th>
                    <th className="is-right">{t("金额")}</th>
                    <th className="is-right">{t("价格")}</th>
                    <th className="is-right">{t("时间")}</th>
                  </tr>
                </thead>
                <tbody>
                  {freshFlow.map((f) => (
                    <tr key={`${f.wallet}:${f.ts}`}>
                      <td data-label={t("钱包")}>
                        <WalletLink address={f.wallet}>
                          {shortWallet(f.wallet)}
                        </WalletLink>
                      </td>
                      {/* 新钱包 = 需留神的口径 → 琥珀描边,emoji 收在标签内 */}
                      <td data-label={t("账龄")}>
                        <Tag variant="warn">
                          🆕{" "}
                          {f.ageDays < 1
                            ? t("{n}小时", { n: Math.round(f.ageDays * 24) })
                            : t("{n}天", { n: Math.round(f.ageDays) })}
                        </Tag>
                      </td>
                      <td data-label={t("结果")}>{f.outcome}</td>
                      <td className="mono is-right" data-label={t("金额")}>
                        ${fmtUsd(f.usd)}
                      </td>
                      <td className="mono is-right" data-label={t("价格")}>
                        {fmtCents(f.price)}
                      </td>
                      <td
                        className="mono is-right muted"
                        data-label={t("时间")}
                      >
                        {fmtTime(f.ts, dtLocale)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      {/* 07 Tool's own alert history */}
      <section style={{ marginBottom: "var(--s-4)" }}>
        <div className="ds-card" style={{ overflow: "hidden" }}>
          <SectionBar
            n="07"
            title={t("本工具告警史")}
            note={t("90 天内 · 含验证结果")}
          />
          {history.length === 0 ? (
            <div className="ds-empty" style={{ border: 0, borderRadius: 0 }}>
              {t("该市场暂无本工具告警")}
            </div>
          ) : (
            <>
              <div
                className="ds-table-wrap"
                style={{ border: 0, borderRadius: 0, boxShadow: "none" }}
              >
                <table className="ds-table">
                  <thead>
                    <tr>
                      <th>{t("时间")}</th>
                      <th>{t("类型")}</th>
                      <th>{t("方向")}</th>
                      <th className="is-right">{t("金额")}</th>
                      <th className="is-right">{t("价格")}</th>
                      <th
                        className="is-right"
                        title={t("信号后 1h / 24h 市场价")}
                      >
                        1h / 24h
                      </th>
                      <th
                        className="is-right"
                        title={t("结算验证：✅ 命中 ❌ 反向 ➖ 平")}
                      >
                        {t("结算")}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {history.map((h, i) => (
                      <tr key={i}>
                        <td className="mono muted" data-label={t("时间")}>
                          {fmtTime(h.createdAt, dtLocale)}
                        </td>
                        {/* 信号类型 = 名称标签(灰底，不表示状态)，emoji 收在标签内 */}
                        <td data-label={t("类型")}>
                          <Tag>{t(TYPE_LABEL[h.type] ?? h.type)}</Tag>
                        </td>
                        {/* 方向是金融含义：BUY 绿 / SELL 红（§2.1） */}
                        <td data-label={t("方向")}>
                          <span className={h.side === "SELL" ? "down" : "up"}>
                            {h.side} · {h.outcome}
                          </span>
                        </td>
                        <td className="mono is-right" data-label={t("金额")}>
                          ${fmtUsd(h.usd)}
                        </td>
                        <td className="mono is-right" data-label={t("价格")}>
                          {h.price != null ? (
                            fmtCents(h.price)
                          ) : (
                            <span className="faint">—</span>
                          )}
                        </td>
                        {/* 变化写成 41.9 → 44.1¢（§1 数字格式）。这一列不上
                            涨绿跌红：它是「信号发出后市场怎么走」的读数，
                            方向判定归右边的结算徽章。 */}
                        <td className="mono is-right" data-label="1h / 24h">
                          {h.price1h != null ? (
                            fmtCentsNum(h.price1h)
                          ) : (
                            <span className="faint">—</span>
                          )}
                          {" → "}
                          {h.price24h != null ? (
                            fmtCents(h.price24h)
                          ) : (
                            <span className="faint">—</span>
                          )}
                        </td>
                        <td className="is-right" data-label={t("结算")}>
                          {!h.resolved ? (
                            // 「还没到结果」不是一种判定 —— 压暗的灰底标签,
                            // 与 ✅/❌ 那两枚有语义色的判定分开(设计稿 12)。
                            <span
                              className="ds-tag"
                              style={{ color: "var(--ww-text-muted)" }}
                            >
                              {t("待结算")}
                            </span>
                          ) : h.won == null ? (
                            <Tag>{t("➖ 平")}</Tag>
                          ) : h.won ? (
                            <Tag variant="up">{t("✅ 命中")}</Tag>
                          ) : (
                            <Tag variant="down">{t("❌ 反向")}</Tag>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {/* 「—」是判不了，不是 0 —— 成因按列列全，一行说完（§1.2） */}
              <div className="note-strip">
                {t(
                  "「—」是判不了不是 0：价格 = 缺 asset 取不到价 · 1h/24h = 该时点无价格历史。",
                )}
              </div>
            </>
          )}
        </div>
      </section>

      {/* 08 这个市场出现在哪些组合单里(第二轮 U10) */}
      <CombosSection
        conditionId={conditionId}
        slug={identity?.slug ?? null}
        title={identity?.title ?? null}
      />

      {/* 09 成交额历史(Coinglass 方向第三期 G13)—— 读市场日聚合,零上游,打开就读。 */}
      <VolumeSection conditionId={conditionId} />

      {/* 流动性奖励(Z4)—— 每天奖励 ≥ $1 的市场才画,读奖励循环存下的表,零上游。 */}
      <RewardsNote conditionId={conditionId} />

      {/* 10 盘口深度(图表化 V11)—— 点一下读一次 CLOB 盘口,已结算的不画。 */}
      <BookSection
        conditionId={conditionId}
        outcomes={outcomes}
        closed={meta?.closed === true}
      />

      {/* 把这个市场的价格走势嵌到别的网站(Coinglass 方向第四期 G31):卡读本站的行情
          序列(/embed/market/[conditionId]),零上游;本站没记录的市场卡上会说明。 */}
      <EmbedSnippet
        path={`/embed/market/${conditionId}`}
        title="WhaleWatch · market price"
        summary={t("把这个市场的价格走势嵌到别的网站")}
        width={600}
        height={360}
      />
    </main>
  );
}

type ReplayMarkerView = {
  ts: number;
  type: string;
  side: "BUY" | "SELL";
  price: number;
  usd: number;
  outcome: string | null;
  mappedFromOtherSide: boolean;
  /** 按合单画时才有:笔数、首末两笔相隔几秒、合单编号(现切的组是 null)。 */
  fills?: number | null;
  durationSec?: number | null;
  orderId?: number | null;
};
// 一笔大额成交(近 7 天视图的空心圈)。price 已映射到曲线那一侧的坐标。
type ReplayTradeView = {
  ts: number;
  side: "BUY" | "SELL";
  price: number;
  usd: number;
  outcome: string;
  mappedFromOtherSide: boolean;
};
// 服务端的两种视图:7d = Data API 1 分钟曲线 + 大额成交;full = CLOB 10 分钟曲线。
type ReplayView = "7d" | "full";
// 页面上的四档区间:前三档是同一份 7d 数据的放大,「全程」是另一份。
type ReplayRange = "6h" | "24h" | "7d" | "full";
type ReplayData = {
  outcome: string | null;
  binary: boolean;
  closed: boolean;
  resolutionPrice: number | null;
  fineAvailable: boolean;
  view: ReplayView;
  /** 要了近 7 天但曲线没取到、退回全程时的原因。 */
  fineError: string | null;
  bucketSec: number;
  startTs: number;
  endTs: number;
  series: { t: number; p: number }[];
  seriesTruncated: boolean;
  markers: ReplayMarkerView[];
  earlierMarkers: number;
  markersCapped: boolean;
  trades: ReplayTradeView[] | null;
  tradesTruncated: boolean;
  tradesError: string | null;
  tradeFloorUsd: number | null;
  tradeTiersUsd: number[] | null;
  /** 叠层(分歧轨迹、聪明钱持仓、未平仓量);读失败为 null。 */
  overlay: ReplayOverlay | null;
  /** 按合单画时才有:合单怎么归并(口径标签用)。有它就说明这一份是按合单画的。 */
  orderRule?: OrderRule;
  error?: string;
};

/** 这一份复盘是按哪种画法拉的(看响应本身:按合单的带 orderRule)。 */
const markersOf = (d: ReplayData): MarkerMode =>
  d.orderRule ? "order" : "fill";

// 大额成交的空心圈(2026-11-03):这段时间该市场的全部大额成交,不论本站
// 有没有为它告警。它们是背景,本站告警是前景 —— 所以用最淡的中性灰、只描边、
// 画在曲线下面;实心点照旧画在最上层。半径按金额档(本站大单门槛 / 🐳 门槛),
// 图例的圈跟着同一个函数走。
const TRADE_RING = "var(--ww-text-faint)";
function tradeRadius(usd: number, tiers: number[]): number {
  const idx = tiers.filter((v) => usd >= v).length - 1;
  return 3.5 + 2 * Math.max(0, idx);
}

// 近 7 天视图的两档放大,右边界都钉在数据末端(最近这段最常被问)。
const ZOOM_SEC = { "6h": 6 * 3600, "24h": 24 * 3600 } as const;

const pad2 = (n: number) => String(n).padStart(2, "0");

// 空心圈图例的一枚:圈 + 金额档。
function RingKey({ r, label }: { r: number; label: string }) {
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: "var(--s-1)",
      }}
    >
      <span
        aria-hidden
        style={{
          width: r * 2,
          height: r * 2,
          borderRadius: 99,
          flex: "0 0 auto",
          border: `1.25px solid ${TRADE_RING}`,
        }}
      />
      {label}
    </span>
  );
}

function ReplaySection({ conditionId }: { conditionId: string }) {
  const { t, lang } = useLang();
  // 大单和聪明钱的标记默认按合单画(拆单聚合 S19),K 线和价格曲线共用一个开关;选回逐笔记在
  // 这台设备上(./markerModeStore)。从本机读出来之前两张图都先不拉。
  const {
    ready: markersReady,
    mode: markerMode,
    setMode: setMarkerMode,
  } = useMarkerMode();
  // K 线(图表化 V8):读本站存的快照,打开就读;进过行情快照的市场默认看它,没进过的
  // (status none)只有下面的价格曲线。拉到之前先不摆价格曲线,免得闪一下。
  const kl = useMarketKline(conditionId, markersReady ? markerMode : null);
  const [mode, setMode] = useState<"kline" | "line" | null>(null);
  const klineOk = kl.status === "ok";
  const showKline = klineOk && (mode ?? "kline") === "kline";
  const deciding = kl.status == null && kl.error == null;
  const [views, setViews] = useState<Partial<Record<ReplayView, ReplayData>>>(
    {},
  );
  const [range, setRange] = useState<ReplayRange | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // 价格图和下面三条窄带共用的一条竖线(时刻);null = 没在看某一时刻。
  const [cursor, setCursor] = useState<number | null>(null);

  // 最近一次 load 的编号:换了画法重拉时,上一种画法晚回来的响应不要。
  const loadSeq = useRef(0);
  // want 为 null = 让服务端挑(有近 7 天就给近 7 天)。近 7 天的曲线没取到时
  // 服务端退回全程并带上原因,所以落到哪个视图以响应里的 view 为准。
  const load = async (
    want: ReplayView | null,
    then: ReplayRange,
    mk: MarkerMode = markerMode,
  ) => {
    const mine = ++loadSeq.current;
    setLoading(true);
    setError(null);
    try {
      const q = new URLSearchParams();
      if (want) q.set("view", want);
      // 逐笔是接口的默认,不带参数(请求和改动之前一样)。
      if (mk !== DEFAULT_MARKER_MODE) q.set(MARKERS_PARAM, mk);
      const qs = q.toString() ? `?${q.toString()}` : "";
      const res = await fetch(`/api/market/${conditionId}/replay${qs}`);
      const json = (await res.json()) as ReplayData;
      if (mine !== loadSeq.current) return;
      if (!res.ok || json.error) {
        setError(json.error ?? `HTTP ${res.status}`);
        return;
      }
      setViews((v) =>
        json.view === "7d"
          ? {
              // 近 7 天这次取到了:全程那份上「没取到」的旧说明作废
              ...v,
              ...(v.full ? { full: { ...v.full, fineError: null } } : {}),
              "7d": json,
            }
          : { ...v, full: json },
      );
      setRange(json.view === "7d" ? (then === "full" ? "7d" : then) : "full");
    } catch (e) {
      if (mine === loadSeq.current)
        setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (mine === loadSeq.current) setLoading(false);
    }
  };

  const pick = (r: ReplayRange) => {
    setCursor(null);
    const need: ReplayView = r === "full" ? "full" : "7d";
    const have = views[need];
    // 手里那一份是另一种画法拉的(切过开关),要重拉。
    if (have && markersOf(have) === markerMode) setRange(r);
    else if (!loading) void load(need, r); // 正在拉的时候再点,不叠第二个请求
  };

  const view: ReplayView | null =
    range == null ? null : range === "full" ? "full" : "7d";
  // 换画法:K 线跟着开关自己重拉;价格曲线拉过的话,重拉正在看的那一档(新的到之前先画旧的)。
  const pickMarkers = (mk: MarkerMode) => {
    if (mk === markerMode) return;
    setMarkerMode(mk);
    if (view != null && range != null) void load(view, range, mk);
  };
  const d = view ? (views[view] ?? null) : null;
  const fine = views["7d"];
  const fineSpan = fine ? fine.endTs - fine.startTs : Infinity;
  // 区间档:没有近 7 天(收盘早于 7 天前)就只有全程,不摆控件;数据不满 24h /
  // 6h 的档不给(给了也和「7 天」一样)。
  const options: { value: ReplayRange; label: string }[] =
    d?.fineAvailable === true
      ? [
          ...(fineSpan > ZOOM_SEC["6h"]
            ? [{ value: "6h" as const, label: t("6 小时") }]
            : []),
          ...(fineSpan > ZOOM_SEC["24h"]
            ? [{ value: "24h" as const, label: t("24 小时") }]
            : []),
          { value: "7d", label: t("7 天") },
          { value: "full", label: t("全程") },
        ]
      : [];
  const zoom = range === "6h" || range === "24h" ? ZOOM_SEC[range] : null;
  const from = d ? (zoom ? Math.max(d.startTs, d.endTs - zoom) : d.startTs) : 0;
  const to = d ? d.endTs : 0;
  const tradesShown = d?.trades
    ? d.trades.filter((x) => x.ts >= from && x.ts <= to).length
    : 0;
  const warn = { color: "var(--ww-warn)" };

  return (
    <section style={{ marginBottom: "var(--s-4)" }}>
      <div className="ds-card" style={{ overflow: "hidden" }}>
        <SectionBar
          n="01"
          title={t("复盘")}
          note={
            showKline
              ? t("K 线 × 成交 × 大单流向 × 未平仓量")
              : t("价格曲线 × 本站告警 × 大额成交 × 结算")
          }
        />
        {!deciding && (
          <div className="replay-mode">
            {klineOk ? (
              <>
                <Segmented<"kline" | "line">
                  options={[
                    { value: "kline", label: t("K 线") },
                    { value: "line", label: t("价格曲线") },
                  ]}
                  value={showKline ? "kline" : "line"}
                  onChange={(v) => {
                    setCursor(null);
                    setMode(v);
                  }}
                  ariaLabel={t("复盘视图")}
                />
                <span className="ds-hint">
                  {showKline
                    ? t("本站存的快照，打开就画")
                    : t("价格曲线点一下才向上游拉")}
                </span>
              </>
            ) : kl.status === "none" ? (
              <span className="ds-hint">
                {t(
                  "这个市场没进过行情快照（成交最大的 1,000 个），没有 K 线，只有价格曲线。",
                )}
              </span>
            ) : null}
            {/* 标记画法(拆单聚合 S19):K 线和价格曲线共用一个开关。 */}
            <span className="replay-marks">
              <span className="ds-label">{t("标记画法")}</span>
              <Segmented<MarkerMode>
                options={markerModeOptions(t)}
                value={markerMode}
                onChange={pickMarkers}
                ariaLabel={t("标记画法")}
              />
            </span>
          </div>
        )}
        {deciding && (
          <div className="ds-empty" style={{ border: 0, borderRadius: 0 }}>
            {t("加载中…")}
          </div>
        )}
        {showKline && (
          <KlineView kl={kl} locale={lang === "en" ? "en-US" : "zh-CN"} />
        )}
        {!deciding && !showKline && !d && (
          // 未加载态:灰底居中带 —— 一个主按钮 + 为什么要点它 + 点完能看到什么。
          // 空态必须给内容和出路,不返回 null。
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              gap: "10px",
              padding: "var(--s-5) var(--s-4)",
              background: "var(--ww-surface-muted)",
              textAlign: "center",
            }}
          >
            <button
              className="ds-btn ds-btn--primary"
              disabled={loading}
              onClick={() => void load(null, "7d", markerMode)}
            >
              {loading ? t("加载中…") : t("拉一次价格曲线")}
            </button>
            <span className="ds-hint">
              {t("点一下才拉曲线 —— 这页对上游仍是零请求")}
            </span>
            <span
              style={{
                display: "flex",
                gap: "var(--s-1)",
                flexWrap: "wrap",
                justifyContent: "center",
                marginTop: "var(--s-1)",
              }}
            >
              <Tag>{t("💰 大单")}</Tag>
              <Tag>{t("🏆 聪明钱")}</Tag>
              <Tag>{t("🔥 共识")}</Tag>
              <Tag>{t("🐣 同批新钱包")}</Tag>
            </span>
            <span className="ds-label" style={{ textTransform: "none" }}>
              {t("默认近 7 天 · 1 分钟一个点 · 叠上这段时间的全部大额成交")}
            </span>
            <span className="ds-label" style={{ textTransform: "none" }}>
              {t("曲线为第一结果一侧 · 另一侧按 1−p 映射（标记带 ↔）")}
            </span>
            {/* 重试就是上面那颗「拉一次价格曲线」。 */}
            {error && <InlineLoadError error={error} center />}
          </div>
        )}
        {!deciding && !showKline && d && (
          <>
            {(options.length > 0 || d.series.length > 0) && (
              <div style={{ padding: "var(--s-4)" }}>
                {options.length > 0 && (
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: "var(--s-2)",
                      flexWrap: "wrap",
                      marginBottom:
                        d.series.length > 0 ? "var(--s-3)" : undefined,
                    }}
                  >
                    <Segmented
                      options={options}
                      value={range ?? "7d"}
                      onChange={pick}
                      ariaLabel={t("复盘区间")}
                    />
                    {loading && <span className="ds-hint">{t("加载中…")}</span>}
                    {/* 换区间没取到:再点一次那一档就会重拉。 */}
                    {error && <InlineLoadError error={error} />}
                  </div>
                )}
                {d.series.length > 0 && (
                  <ReplayChart
                    d={d}
                    from={from}
                    to={to}
                    zoomed={zoom != null}
                    cursor={cursor}
                    onCursor={setCursor}
                  />
                )}
                {d.series.length > 0 && d.overlay && (
                  <ReplayLanes
                    overlay={d.overlay}
                    view={d.view}
                    from={from}
                    to={to}
                    series={d.series}
                    cursor={cursor}
                    onCursor={setCursor}
                  />
                )}
              </div>
            )}
            {d.series.length === 0 && (
              <div className="ds-empty" style={{ border: 0, borderRadius: 0 }}>
                {t("该区间没有价格历史点（市场太新或曲线不可用）。")}
              </div>
            )}
            <div className="note-strip">
              {/* 坐标口径压成一行「·」串:不读会把另一侧的标记读错位置。
                  未加载态那句 ds-label 说的是同一件事,两者互斥出现。 */}
              <div>
                {d.binary
                  ? t("曲线为 {o} 一侧 · 另一侧按 1−p 映射（标记带 ↔）", {
                      o: d.outcome ?? "index 0",
                    })
                  : t("曲线为 {o} 一侧 · 非二元，其余边不显示告警", {
                      o: d.outcome ?? "index 0",
                    })}
                {d.closed && d.resolutionPrice != null
                  ? ` · ${t("虚线为结算价")}`
                  : ""}
              </div>
              {/* 曲线从哪来、多细。2026-12-11 CLOB 的价格历史下线,全程视图也改取 Data API:
                  越早的段落网格越粗(lib/priceHistory.ts pickGrid)。 */}
              <div>
                {d.view === "7d"
                  ? t("曲线：Polymarket Data API，1 分钟一个点 · 只用于展示")
                  : t(
                      "曲线：Polymarket Data API，10 分钟到 3 小时一个点（越早越粗）",
                    )}
              </div>
              {d.view === "full" && !d.fineAvailable && (
                <div>
                  {t("1 分钟价格上游只留 7 天，这个市场收盘更早，只有全程")}
                </div>
              )}
              {/* 三条叠层窄带的口径:各自一根纵轴,不和价格比高低。 */}
              {d.series.length > 0 && d.overlay && (
                <div>
                  {t(
                    "下面三条带和价格共用一条时间轴、各自一根纵轴：分歧轨迹是近 {h} 小时单笔 ≥ {floor} 的成交里，聪明钱按质量加权的净买押在 {o} 的占比，每 5 分钟一行；持仓是每天最后一张快照里 ≥ {n} 个池内钱包持有的一边；未平仓量每天 UTC 0 点后读一次。全是本站自己攒的读数，不多打上游，只是展示，不进信号与战绩。",
                    {
                      h: d.overlay.rules.tiltWindowSec / 3600,
                      floor: `$${fmtUsd(d.overlay.rules.tiltTradeFloorUsd)}`,
                      o: d.outcome ?? "index 0",
                      n: d.overlay.rules.holdingsMinWallets,
                    },
                  )}
                </div>
              )}
              {/* 按合单画时的读法和口径(拆单聚合 S19);逐笔画法没有这一段。 */}
              {d.orderRule &&
                d.markers.some(
                  (m) =>
                    m.fills != null &&
                    (m.type === "large" || m.type === "smart"),
                ) && (
                  <>
                    <div>
                      {orderMarksNote(t, d.markers.some(orderMarkLower))}
                    </div>
                    {/* 口径标签单独一行(和鲸鱼动态按订单时一样),间隔读合单引擎的配置。 */}
                    <div>{orderRuleLabel(d.orderRule.gapSec, t)}</div>
                  </>
                )}
              {d.view === "7d" && d.earlierMarkers > 0 && (
                <div>
                  {d.orderRule
                    ? t("另有 {n} 个更早的标记，切到「全程」看", {
                        n: d.markersCapped
                          ? `${d.earlierMarkers}+`
                          : d.earlierMarkers,
                      })
                    : t("另有 {n} 条更早的本站告警，切到「全程」看", {
                        n: d.markersCapped
                          ? `${d.earlierMarkers}+`
                          : d.earlierMarkers,
                      })}
                </div>
              )}
              {/* 下面几条是运行时异常(没取到、取不全),琥珀色,与读法说明分开。 */}
              {d.fineError && (
                <div style={warn}>
                  {t("近 7 天曲线没取到（{err}），先显示全程", {
                    err: d.fineError,
                  })}
                </div>
              )}
              {d.seriesTruncated && (
                <div style={warn}>{t("曲线有一段没拿全，中间可能有缺口")}</div>
              )}
              {d.series.length > 0 && d.overlay == null && (
                <div style={warn}>
                  {t("叠层（分歧轨迹、持仓、未平仓量）没读出来，图上只有价格")}
                </div>
              )}
              {d.markersCapped &&
                !(d.view === "7d" && d.earlierMarkers > 0) && (
                  <div style={warn}>
                    {d.orderRule
                      ? d.view === "7d"
                        ? t("标记只画了最近 {n} 个", { n: d.markers.length })
                        : t("标记只画了最早 {n} 个", { n: d.markers.length })
                      : d.view === "7d"
                        ? t("本站告警只标了最近 {n} 条", {
                            n: d.markers.length,
                          })
                        : t("本站告警只标了最早 {n} 条", {
                            n: d.markers.length,
                          })}
                  </div>
                )}
              {d.tradesError && (
                <div style={warn}>
                  {t("大额成交没取到（{err}），图上只有本站告警", {
                    err: d.tradesError,
                  })}
                </div>
              )}
              {d.tradesTruncated && d.trades && (
                <div style={warn}>
                  {t("大额成交太多，只叠了最近 {n} 笔", {
                    n: d.trades.length,
                  })}
                </div>
              )}
              {/* 图例 —— 原来是一句「标记色：💰大单 🏆聪明钱…」:emoji 摆在
                  正文句子中间(readme §1 不允许),而且自称「标记色」却不带一个
                  色样,读者无法把图上的点映射回类型。改成真的色样对照。 */}
              {d.series.length > 0 && (
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "var(--s-3)",
                    flexWrap: "wrap",
                    marginTop: "var(--s-2)",
                  }}
                >
                  <span className="ds-label">{t("标记色")}</span>
                  <MarkerKey type="large" label={t("大单")} />
                  <MarkerKey type="smart" label={t("聪明钱")} />
                  <MarkerKey type="consensus" label={t("共识")} />
                  <MarkerKey type="cohort" label={t("同批新钱包")} />
                  {d.orderRule ? (
                    <span className="muted">
                      {t("大单、聪明钱：一张合单一个点，大小按合计")}
                    </span>
                  ) : null}
                </div>
              )}
              {d.series.length > 0 &&
                d.trades &&
                d.tradeTiersUsd &&
                d.tradeTiersUsd.length > 0 && (
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: "var(--s-3)",
                      flexWrap: "wrap",
                      marginTop: "var(--s-2)",
                    }}
                  >
                    <span className="ds-label">
                      {t("空心圈 · 全部大额成交")}
                    </span>
                    {d.tradeTiersUsd.map((v) => (
                      <RingKey
                        key={v}
                        r={tradeRadius(v, d.tradeTiersUsd ?? [])}
                        label={`≥ $${fmtUsd(v)}`}
                      />
                    ))}
                    <span className="muted">
                      {t("{n} 笔", { n: tradesShown })}
                    </span>
                  </div>
                )}
            </div>
          </>
        )}
        <ScoreTimeline conditionId={conditionId} />
      </div>
    </section>
  );
}

function ReplayChart({
  d,
  from,
  to,
  zoomed,
  cursor,
  onCursor,
}: {
  d: ReplayData;
  from: number;
  to: number;
  zoomed: boolean;
  /** 和下面三条窄带共用的竖线(时刻)。 */
  cursor: number | null;
  onCursor: (ts: number | null) => void;
}) {
  const { t } = useLang();
  // 横向几何和下面的叠层窄带是同一份(./replayLanes),同一时刻落在同一条竖线上。
  const W = REPLAY_W;
  const H = 220;
  const PAD = { l: REPLAY_PAD_L, r: REPLAY_PAD_R, t: 10, b: 22 };
  const t0 = from;
  const t1 = Math.max(to, t0 + 1);
  const inWin = (ts: number) => ts >= t0 && ts <= t1;
  // 窗口内的点,外加两侧各一个邻点:放大后线从框外接进来,而不是在框边上凭空
  // 起笔;伸出框的那一截由 clipPath 剪掉。
  let lo = d.series.length;
  let hi = -1;
  d.series.forEach((s, i) => {
    if (inWin(s.t)) {
      if (i < lo) lo = i;
      hi = i;
    }
  });
  const inside = hi >= lo ? d.series.slice(lo, hi + 1) : [];
  let drawn: { t: number; p: number }[];
  if (hi >= lo) {
    drawn = d.series.slice(Math.max(0, lo - 1), hi + 2);
  } else {
    // 窗口里一个点都没有(落在缺口里):只画跨过窗口的那一段。
    const k = d.series.findIndex((s) => s.t > t1);
    drawn =
      k === -1 ? d.series.slice(-1) : d.series.slice(Math.max(0, k - 1), k + 1);
  }
  // 不放大时沿用旧规矩:窗口外的标记钉到边上(全程视图的区间本来就按告警定)。
  const markers = zoomed ? d.markers.filter((m) => inWin(m.ts)) : d.markers;
  const tiers = d.tradeTiersUsd ?? [];
  const trades = (d.trades ?? []).filter((x) => inWin(x.ts));
  const ys = [
    ...(inside.length > 0 ? inside : drawn).map((s) => s.p),
    ...markers.map((m) => m.price),
    ...trades.map((x) => x.price),
    ...(d.resolutionPrice != null ? [d.resolutionPrice] : []),
  ];
  const yMin = Math.max(0, Math.min(...ys) - 0.05);
  const yMax = Math.min(1, Math.max(...ys) + 0.05);
  // 曲线的点不夹:邻点落在框外,由 clipPath 剪;标记、圈和刻度夹到框内。
  const xRaw = (ts: number) => plotX(ts, t0, t1);
  const x = (ts: number) => xRaw(Math.min(Math.max(ts, t0), t1));
  const y = (p: number) =>
    PAD.t +
    (1 - (p - yMin) / Math.max(1e-9, yMax - yMin)) * (H - PAD.t - PAD.b);
  const points = drawn
    .map((s) => `${xRaw(s.t).toFixed(1)},${y(s.p).toFixed(1)}`)
    .join(" ");
  // 刻度按跨度换写法:≥2 天只写日期,6 小时以内只写钟点,中间两者都写。
  const span = t1 - t0;
  const tickLabel = (ts: number) => {
    const dt = new Date(ts * 1000);
    const md = `${dt.getMonth() + 1}/${dt.getDate()}`;
    const hm = `${pad2(dt.getHours())}:${pad2(dt.getMinutes())}`;
    return span >= 2 * 86_400 ? md : span > 6 * 3600 ? `${md} ${hm}` : hm;
  };
  const ticks = replayTicks(t0, t1);
  const anchors = ["start", "middle", "middle", "end"] as const;
  // 竖线所在时刻的价格:最后一个不晚于它的点。
  const ci =
    cursor != null ? lastIndexAtOrBefore(d.series, cursor, (s) => s.t) : -1;
  const cursorPrice = ci >= 0 ? d.series[ci].p : null;
  const move = (e: React.PointerEvent<SVGSVGElement>) =>
    onCursor(cursorFromPointer(e, t0, t1));
  return (
    // 图表区:1px 边 + 圆角 8(§4),不再套一层卡 —— 外面已经是 01 段那张卡了
    <div
      style={{
        overflowX: "auto",
        border: "1px solid var(--ww-border)",
        borderRadius: "var(--r-btn)",
        background: "var(--ww-surface)",
      }}
    >
      <svg
        width="100%"
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label="market replay"
        style={{ display: "block", touchAction: "pan-y" }}
        onPointerMove={move}
        onPointerDown={move}
        onPointerLeave={(e) => leaveCursor(e, onCursor)}
      >
        <defs>
          <clipPath id="replay-plot">
            <rect
              x={PAD.l}
              y={0}
              width={W - PAD.l - PAD.r}
              height={H - PAD.b}
            />
          </clipPath>
        </defs>
        {[yMin, (yMin + yMax) / 2, yMax].map((p) => (
          <g key={p}>
            <line
              x1={PAD.l}
              y1={y(p)}
              x2={W - PAD.r}
              y2={y(p)}
              stroke="currentColor"
              opacity={0.12}
            />
            <text
              x={PAD.l - 6}
              y={y(p) + 4}
              textAnchor="end"
              fontSize={11}
              fill="currentColor"
              opacity={0.6}
            >
              {(p * 100).toFixed(0)}¢
            </text>
          </g>
        ))}
        {ticks.map((ts, i) => (
          <text
            key={i}
            x={x(ts)}
            y={H - 6}
            textAnchor={anchors[i]}
            fontSize={11}
            fill="currentColor"
            opacity={0.6}
          >
            {tickLabel(ts)}
          </text>
        ))}
        {d.resolutionPrice != null && (
          <line
            x1={PAD.l}
            y1={y(d.resolutionPrice)}
            x2={W - PAD.r}
            y2={y(d.resolutionPrice)}
            stroke="currentColor"
            strokeDasharray="4 4"
            opacity={0.5}
          />
        )}
        {trades.map((tr, i) => {
          const fill = tr.mappedFromOtherSide ? 1 - tr.price : tr.price;
          return (
            <circle
              key={`t${i}`}
              cx={x(tr.ts)}
              cy={y(tr.price)}
              r={tradeRadius(tr.usd, tiers)}
              fill="none"
              stroke={TRADE_RING}
              strokeWidth={1.25}
            >
              <title>
                {`${t("大额成交（全市场）")} · ${tr.side} ${tr.outcome} @ ${(fill * 100).toFixed(1)}¢${tr.mappedFromOtherSide ? ` (↔ ${(tr.price * 100).toFixed(1)}¢)` : ""} · $${fmtUsd(tr.usd)} · ${timeLabel(tr.ts)}`}
              </title>
            </circle>
          );
        })}
        <polyline
          points={points}
          fill="none"
          stroke="currentColor"
          strokeWidth={1.5}
          strokeLinejoin="round"
          opacity={0.85}
          clipPath="url(#replay-plot)"
        />
        {/* 按合单画时大的先画,挨得近的小点压在上面;逐笔画法照时刻(和改动之前一样)。 */}
        {markDrawOrder(markers).map((m, i) => {
          const line = orderMarkLine(m, t);
          return (
            <circle
              key={i}
              cx={x(m.ts)}
              cy={y(m.price)}
              r={markRadius(m)}
              fill={MARKER_COLOR[m.type] ?? MARKER_FALLBACK}
              stroke="var(--ww-surface)"
              strokeWidth={1}
            >
              <title>
                {`${m.type} · ${m.side} · ${(m.price * 100).toFixed(1)}¢ · ${orderMarkLower(m) ? "≥ " : ""}$${Math.round(m.usd).toLocaleString("en-US")}${m.mappedFromOtherSide ? " · ↔" : ""} · ${timeLabel(m.ts)}${line ? ` · ${line}` : ""}`}
              </title>
            </circle>
          );
        })}
        {/* 和下面窄带同一条竖线;点落在那一刻的价格上。 */}
        {cursor != null && (
          <g pointerEvents="none">
            <line
              x1={x(cursor)}
              x2={x(cursor)}
              y1={PAD.t}
              y2={H - PAD.b}
              stroke="var(--ww-text-muted)"
              strokeWidth={1}
              opacity={0.6}
            />
            {cursorPrice != null && (
              <circle
                cx={x(cursor)}
                cy={y(cursorPrice)}
                r={3.5}
                fill="currentColor"
                stroke="var(--ww-surface)"
                strokeWidth={1.5}
              />
            )}
          </g>
        )}
      </svg>
    </div>
  );
}

// ---- 03 持仓透视 ------------------------------------------------------------
// 服务端真相在 /api/market/[conditionId]/holders(lib/marketHolders)。

type HolderRowView = {
  wallet: string;
  name: string | null;
  rank: number;
  shares: number;
  avgPrice: number | null;
  valueUsd: number | null;
  unrealizedPnlUsd: number | null;
  bothSides: boolean;
  smart: {
    score: number | null;
    winRate: number | null;
    isMarketMaker: boolean;
  } | null;
};
type HolderSideView = {
  tokenId: string;
  outcomeIndex: number | null;
  outcome: string | null;
  capped: boolean;
  /** 这一边的现价(和名单同一份快照);没读到是 null。 */
  price: number | null;
  listedCount: number;
  listedValueUsd: number;
  smartCount: number;
  smartValueUsd: number;
  holders: HolderRowView[];
};
type HoldersData = {
  limitPerSide: number;
  sides: HolderSideView[];
  bothSidesWallets: number;
  burnAddressExcluded: boolean;
  openInterestUsd: number | null;
  topN: number;
  topShareOfOi: number | null;
  closed: boolean;
  fetchedAt: number;
  error?: string;
};

// 收起时每边印前几名。池内聪明钱不论排第几都印 —— KPI 写着「聪明钱 2 人」,
// 读者下一眼就要找是谁,不该让他先点展开。
const HOLDERS_COLLAPSED = 10;
const holderShownCollapsed = (h: HolderRowView) =>
  h.rank <= HOLDERS_COLLAPSED || h.smart != null;

function HoldersSection({ conditionId }: { conditionId: string }) {
  const { lang, t } = useLang();
  const dtLocale = lang === "en" ? "en-US" : "zh-CN";
  const [state, setState] = useState<{
    loading: boolean;
    data: HoldersData | null;
    error: string | null;
  }>({ loading: false, data: null, error: null });
  const [expanded, setExpanded] = useState(false);

  const load = async () => {
    setState({ loading: true, data: null, error: null });
    try {
      const res = await fetch(`/api/market/${conditionId}/holders`);
      const json = (await res.json()) as HoldersData;
      if (!res.ok || json.error) {
        setState({
          loading: false,
          data: null,
          error: json.error ?? `HTTP ${res.status}`,
        });
        return;
      }
      setState({ loading: false, data: json, error: null });
    } catch (e) {
      setState({
        loading: false,
        data: null,
        error: e instanceof Error ? e.message : String(e),
      });
    }
  };

  const d = state.data;
  const sideName = (s: HolderSideView) =>
    s.outcome ??
    (s.outcomeIndex != null ? `#${s.outcomeIndex}` : t("结果未知"));
  const totalRows = d ? d.sides.reduce((n, s) => n + s.holders.length, 0) : 0;
  const collapsedRows = d
    ? d.sides.reduce(
        (n, s) => n + s.holders.filter(holderShownCollapsed).length,
        0,
      )
    : 0;
  return (
    <section style={{ marginBottom: "var(--s-4)" }}>
      <div className="ds-card" style={{ overflow: "hidden" }}>
        <SectionBar
          n="03"
          title={t("持仓透视")}
          note={t("官方持仓快照 · 每边前 {n} 名", {
            n: d?.limitPerSide ?? 100,
          })}
        />
        {!d && (
          // 未加载态与 01 同一套:按钮 + 为什么要点 + 点完能看到什么。按钮是
          // 次级钮 —— 本屏唯一的蓝底主按钮留给 01 段。
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              gap: "10px",
              padding: "var(--s-5) var(--s-4)",
              background: "var(--ww-surface-muted)",
              textAlign: "center",
            }}
          >
            <button
              type="button"
              className="ds-btn"
              disabled={state.loading}
              onClick={() => void load()}
            >
              {state.loading ? t("加载中…") : t("拉一次持有人")}
            </button>
            <span className="ds-hint">
              {t("点一下才查持有人 —— 这页对上游仍是零请求")}
            </span>
            <span className="ds-label" style={{ textTransform: "none" }}>
              {t(
                "每边按份额前 100 名 · 建仓均价和成本分布 · 市值 · 浮动盈亏 · 聪明钱标记",
              )}
            </span>
            {/* 重试就是上面那颗「拉一次持有人」。 */}
            {state.error && <InlineLoadError error={state.error} center />}
          </div>
        )}
        {d && d.sides.length === 0 && (
          <div className="ds-empty" style={{ border: 0, borderRadius: 0 }}>
            {t("上游没有这个市场的持仓数据")}
          </div>
        )}
        {d && d.sides.length > 0 && (
          <>
            {/* 卡内 KPI:未平仓量(+ 前 N 名占比)与两边的聪明钱持仓。格线与
                落地页「卡里会告诉你」那组同一个写法。三格时手机宽度落单的
                那格占满一行(kpi--fill-odd)。 */}
            <section
              className="kpi kpi--fill-odd"
              style={{
                border: 0,
                borderRadius: 0,
                boxShadow: "none",
                borderBottom: "1px solid var(--ww-border)",
              }}
            >
              {d.openInterestUsd != null && (
                <StatCard label={t("未平仓量")}>
                  <div className="kpi-value">${fmtUsd(d.openInterestUsd)}</div>
                  {d.topShareOfOi != null && (
                    <div className="kpi-sub">
                      {t("前 {n} 名持有人占 {p}%", {
                        n: d.topN,
                        p: Math.round(d.topShareOfOi * 100),
                      })}
                    </div>
                  )}
                </StatCard>
              )}
              {d.sides.map((s) => (
                <StatCard
                  key={s.tokenId}
                  label={t("{o} · 聪明钱持仓", { o: sideName(s) })}
                >
                  <div className="kpi-value">${fmtUsd(s.smartValueUsd)}</div>
                  <div className="kpi-sub">
                    {s.capped
                      ? t("{n} 人 · 前 {m} 名共 ${v}", {
                          n: s.smartCount,
                          m: s.listedCount,
                          v: fmtUsd(s.listedValueUsd),
                        })
                      : t("{n} 人 · 列出的 {m} 人共 ${v}", {
                          n: s.smartCount,
                          m: s.listedCount,
                          v: fmtUsd(s.listedValueUsd),
                        })}
                  </div>
                </StatCard>
              ))}
            </section>
            {/* 持有人成本分布(G8):同一份名单,不多打上游。已结算的市场不画 —— 赢的一边
                会陆续赎回、走出名单,剩下的分布读不出东西(结算清零页 /wipeouts 看输的一边)。 */}
            {/* 两边对比和集中度(图表化 V10):同一份名单。已结算的不画,理由同下面的成本分布。 */}
            {!d.closed && (
              <HolderConcentration
                limitPerSide={d.limitPerSide}
                sides={d.sides.map((s) => ({
                  label: sideName(s),
                  holders: s.holders,
                }))}
              />
            )}
            {!d.closed && (
              <CostDistributionBlock
                limitPerSide={d.limitPerSide}
                sides={d.sides.map((s) => ({
                  tokenId: s.tokenId,
                  label: sideName(s),
                  price: s.price,
                  holders: s.holders,
                }))}
              />
            )}
            <div
              className="ds-table-wrap"
              style={{ border: 0, borderRadius: 0, boxShadow: "none" }}
            >
              <table className="ds-table">
                <thead>
                  <tr>
                    <th>{t("结果")}</th>
                    <th>{t("钱包")}</th>
                    <th className="is-right">{t("份额")}</th>
                    <th
                      className="is-right"
                      title={t("建仓成本 ÷ 份额，不含手续费，与浮动盈亏同口径")}
                    >
                      {t("建仓均价")}
                    </th>
                    <th className="is-right">{t("市值")}</th>
                    <th className="is-right">{t("浮动盈亏")}</th>
                    <th className="is-right">{t("评分/胜率")}</th>
                  </tr>
                </thead>
                <tbody>
                  {d.sides.flatMap((s) =>
                    (expanded
                      ? s.holders
                      : s.holders.filter(holderShownCollapsed)
                    ).map((h, i) => (
                      <tr key={`${s.tokenId}:${h.wallet}`}>
                        {/* 组首行才印结果名,与 02 同一个分组写法 */}
                        <td data-label={t("结果")}>
                          {i === 0 ? sideName(s) : ""}
                        </td>
                        <td data-label={t("钱包")}>
                          <span
                            style={{
                              display: "inline-flex",
                              alignItems: "center",
                              gap: "var(--s-2)",
                              flexWrap: "wrap",
                            }}
                          >
                            <span className="faint mono">#{h.rank}</span>
                            <WalletLink
                              address={h.wallet}
                              title={
                                h.name
                                  ? t(
                                      "{name} · {address} · 新标签打开钱包档案",
                                      {
                                        name: h.name,
                                        address: h.wallet,
                                      },
                                    )
                                  : undefined
                              }
                            >
                              {shortWallet(h.wallet)}
                            </WalletLink>
                            {h.name && (
                              <span
                                className="muted"
                                style={{
                                  maxWidth: 160,
                                  overflow: "hidden",
                                  textOverflow: "ellipsis",
                                  whiteSpace: "nowrap",
                                }}
                              >
                                {h.name}
                              </span>
                            )}
                            {h.smart?.isMarketMaker && (
                              <span
                                title={t(
                                  "做市机器人：池内保留但不计入共识/分歧投票",
                                )}
                                style={{ display: "inline-flex" }}
                              >
                                <Tag variant="warn">{t("🤖 做市")}</Tag>
                              </span>
                            )}
                            {/* 单边毛持仓会把对冲仓读成方向仓 → 需留神的读数,琥珀 */}
                            {h.bothSides && (
                              <span
                                title={t(
                                  "这个钱包在另一边的名单里也有持仓：这里的份额是这一边的毛持仓，不是净方向。",
                                )}
                                style={{ display: "inline-flex" }}
                              >
                                <Tag variant="warn">{t("两边都持")}</Tag>
                              </span>
                            )}
                          </span>
                        </td>
                        <td className="mono is-right" data-label={t("份额")}>
                          {fmtShares(h.shares)}
                        </td>
                        {/* 成本类数字一律中性色:建仓均价不是盈亏 */}
                        <td
                          className="mono is-right"
                          data-label={t("建仓均价")}
                        >
                          {h.avgPrice != null ? (
                            fmtCents(h.avgPrice)
                          ) : (
                            <span className="faint">—</span>
                          )}
                        </td>
                        <td className="mono is-right" data-label={t("市值")}>
                          {h.valueUsd != null ? (
                            `$${fmtUsd(h.valueUsd)}`
                          ) : (
                            <span className="faint">—</span>
                          )}
                        </td>
                        <td
                          className="mono is-right"
                          data-label={t("浮动盈亏")}
                        >
                          {/* 涨跌色挂在 span 上:挂在 td 上会被 .ds-table td 的
                              正文色(特异性更高)盖掉 */}
                          {h.unrealizedPnlUsd != null ? (
                            <span
                              className={
                                h.unrealizedPnlUsd >= 0 ? "up" : "down"
                              }
                            >
                              {fmtSignedUsdCompact(h.unrealizedPnlUsd)}
                            </span>
                          ) : (
                            <span className="faint">—</span>
                          )}
                        </td>
                        <td
                          className="mono is-right"
                          data-label={t("评分/胜率")}
                        >
                          {h.smart == null ? (
                            <span className="faint">·</span>
                          ) : (
                            <>
                              {h.smart.score != null ? (
                                Math.round(h.smart.score)
                              ) : (
                                <span className="faint">—</span>
                              )}
                              {h.smart.winRate != null
                                ? ` / ${Math.round(h.smart.winRate * 100)}%`
                                : ""}
                            </>
                          )}
                        </td>
                      </tr>
                    )),
                  )}
                </tbody>
              </table>
            </div>
            {(expanded || totalRows > collapsedRows) && (
              <div
                style={{
                  padding: "var(--s-3) var(--s-4)",
                  borderTop: "1px solid var(--ww-border)",
                }}
              >
                <button
                  type="button"
                  className="ds-btn ds-btn--sm"
                  onClick={() => setExpanded((x) => !x)}
                >
                  {expanded
                    ? t("收起，每边只看前 {n} 名", { n: HOLDERS_COLLAPSED })
                    : t("展开全部 {total} 行（还有 {rest} 条）", {
                        total: totalRows,
                        rest: totalRows - collapsedRows,
                      })}
                </button>
              </div>
            )}
            {/* 不读就会把数字读错的口径,按会改读数的程度排:先口径差异,
                再毛持仓/成本口径,最后是只在部分市场出现的两句。 */}
            <div className="note-strip">
              <div>
                {t(
                  "官方持仓快照（{time}），每边按份额取前 {n} 名；和 02 段按近 24h 成交推出来的留存敞口不是一个口径。",
                  { time: fmtTime(d.fetchedAt, dtLocale), n: d.limitPerSide },
                )}
              </div>
              <div>
                {t(
                  "份额是这一边的毛持仓，两边都持有的钱包两边各列一次 · 均价与盈亏按不含手续费的成本算，上游成本为 0 的记「—」 · 🤖 做市不计入聪明钱合计 · 评分只有本站聪明钱池成员才有",
                )}
              </div>
              {!d.closed && (
                <div>
                  {t(
                    "成本分布只画名单里有成本价的人：建仓均价高于这份快照的现价算水下（不含手续费）。选一格看价格到那里时的水下仓：现价左边的格按跌到它的下沿算，右边的按涨到它的上沿算。名单外的人不在图里，水下占比是名单里的，不是全市场的。",
                  )}
                </div>
              )}
              {d.burnAddressExcluded && (
                <div>
                  {t(
                    "已剔除负风险转换的 No 销毁地址：转换掉的 No 份额会转到那里作废，它不是持有人。",
                  )}
                </div>
              )}
              {d.closed && (
                <div>
                  {t("市场已结算：这里只剩还没赎回的仓位，所以不画成本分布。")}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </section>
  );
}

// 市场卡「结算进度」(2026-11-03,/v2/resolutions)。挂在页头标签行,点一下查
// 1 次上游 —— 与 01 复盘、03 持仓透视同一条纪律。只展示 UMA 走到哪一步:
// 本站的结算判定(gamma closed + 非争议)一个字不改。
function ResolutionProgress({
  conditionId,
  outcomes,
}: {
  conditionId: string;
  outcomes: string[];
}) {
  const { lang, t } = useLang();
  const dtLocale = lang === "en" ? "en-US" : "zh-CN";
  const [s, setS] = useState<{
    loading: boolean;
    loaded: boolean;
    state: ResolutionState | null;
    error: string | null;
  }>({ loading: false, loaded: false, state: null, error: null });

  const load = async () => {
    setS({ loading: true, loaded: false, state: null, error: null });
    try {
      const res = await fetch(`/api/market/${conditionId}/resolution`);
      const json = (await res.json()) as {
        state?: ResolutionState | null;
        error?: string;
      };
      if (!res.ok || json.error) {
        setS({
          loading: false,
          loaded: false,
          state: null,
          error: json.error ?? `HTTP ${res.status}`,
        });
        return;
      }
      setS({
        loading: false,
        loaded: true,
        state: json.state ?? null,
        error: null,
      });
    } catch (e) {
      setS({
        loading: false,
        loaded: false,
        state: null,
        error: e instanceof Error ? e.message : String(e),
      });
    }
  };

  const when = (sec: number) =>
    new Date(sec * 1000).toLocaleString(dtLocale, {
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  const label = (v: Verdict | null): string | null =>
    v == null
      ? null
      : v.kind === "split"
        ? t("五五开")
        : (outcomes[v.index] ?? t("第 {n} 个结果", { n: v.index + 1 }));

  if (!s.loaded) {
    return (
      <>
        <button
          className="ds-btn ds-btn--sm"
          disabled={s.loading}
          onClick={() => void load()}
          title={t(
            "只展示 UMA 结算走到哪一步，不改本站的结算判定 · 点一下查 1 次上游",
          )}
        >
          {s.loading ? t("查询中…") : t("查结算进度")}
        </button>
        {s.error && (
          <span title={s.error} style={{ color: "var(--ww-down)" }}>
            {t("结算进度没查到，稍后再试")}
          </span>
        )}
      </>
    );
  }

  const st = s.state;
  if (st == null) return <span>{t("上游没有这个市场的结算记录")}</span>;
  const v = label(st.verdict);
  const bits: string[] = [];
  let tag: ReactNode;
  switch (st.phase) {
    case "pending":
      tag = <Tag>{t("结算：待提议")}</Tag>;
      break;
    case "proposed":
      tag = <Tag>{t("结算：挑战期")}</Tag>;
      if (v) bits.push(t("提议 {o}", { o: v }));
      if (st.uma?.challengeEndsAt != null) {
        bits.push(t("挑战期到 {t}", { t: when(st.uma.challengeEndsAt) }));
      } else if (st.expectedAt != null) {
        bits.push(t("预计 {t}", { t: when(st.expectedAt) }));
      }
      break;
    case "challenged":
      tag = <Tag variant="warn">{t("结算：被质疑")}</Tag>;
      if (v) bits.push(t("被质疑的提议 {o}", { o: v }));
      if (st.updatedAt != null) {
        bits.push(t("自 {t}", { t: when(st.updatedAt) }));
      }
      bits.push(t("等重新提议"));
      break;
    case "disputed":
      tag = <Tag variant="warn">{t("结算：UMA 投票中")}</Tag>;
      if (v) bits.push(t("被争议的提议 {o}", { o: v }));
      if (st.updatedAt != null) {
        bits.push(t("自 {t}", { t: when(st.updatedAt) }));
      }
      break;
    case "resolved":
      tag = <Tag>{t("结算：已结算")}</Tag>;
      if (v) bits.push(t("结果 {o}", { o: v }));
      break;
    default:
      tag = <Tag>{t("结算状态 {s}", { s: st.status })}</Tag>;
  }
  // 新版(V2)市场走 UMA 的(W4):第几轮、一共提议 / 质疑过几次。第一轮、没人质疑过就不写。
  if (st.uma && st.phase !== "resolved") {
    if ((st.uma.cycle ?? 1) > 1) {
      bits.push(t("UMA 第 {n} 轮", { n: st.uma.cycle ?? 1 }));
    }
    if (st.uma.disputeCount > 0) {
      bits.push(
        t("提议 {p} 次 · 质疑 {d} 次", {
          p: st.uma.proposalCount,
          d: st.uma.disputeCount,
        }),
      );
    }
  }
  return (
    <>
      <span
        title={t(
          "UMA 结算进度（Polymarket 官方结算接口），只展示，不改本站的结算判定；预计时间是上游估计，不是保证",
        )}
        style={{ display: "inline-flex", alignItems: "center" }}
      >
        {tag}
      </span>
      {bits.length > 0 && <span>{bits.join(" · ")}</span>}
      {st.extendedReview && <Tag variant="warn">{t("超时复核中")}</Tag>}
      {st.contested && st.phase !== "challenged" && st.phase !== "disputed" && (
        <Tag>{t("曾被质疑")}</Tag>
      )}
    </>
  );
}

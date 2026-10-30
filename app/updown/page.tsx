"use client";

// 涨跌模拟单看板(第一阶段):只读消费 /api/updown。拆分 → 买一 ≤ 止损价市价卖出
// (真实盘口逐档撮合 + 执行延迟 + 吃单费)→ 赎回剩余。不进顶部导航;公开可见默认关。
// 2026-10-14 改版:主体与策略中心同构 —— 一条策略 = 币种 × 周期,按周期分两组,
// 列表 / 卡片两种画法 + 详情弹窗(总览 / 轮明细);首页不再放矩阵与总曲线,URL 只剩 days。
// 设计:docs/plans/2026-10-13-updown-sim-design.md §9

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { UpdownView } from "../../lib/updown/read";
import { isPreviewRequested } from "../follow/previewMode";
import { useLang } from "../i18n";
import {
  CaveatChip,
  LoadError,
  PageHead,
  RefreshControl,
  Segmented,
  StatCard,
  StateBlock,
  Tag,
} from "../ui";
import { buildQueryString, parseNumParam, replaceUrlQuery } from "../urlQuery";
import { fmtPct, fmtSignedUsd, toneOf } from "./format";
import { StrategyCards } from "./StrategyCards";
import { StrategyDetailModal } from "./StrategyDetailModal";
import { StrategyList } from "./StrategyList";
import {
  buildStrategyRows,
  groupByDuration,
  recorderState,
} from "./strategyRows";

type Payload = Partial<UpdownView> & {
  visible: boolean;
  admin: boolean;
  error?: string;
};
// 卡片 / 列表视图切换,记住用户选择(ww_ 前缀同 ww_follow_view)。
type ViewMode = "list" | "card";
const VIEW_MODE_KEY = "ww_updown_view";

const DAYS = [7, 30, 90] as const;
const DEFAULT_DAYS = 30;

// URL 只剩 days(app/urlQuery.ts):缺省 / 非法回默认,默认值不写进 URL。币种 / 周期 /
// 结局等轮明细筛选搬进了详情弹窗,弹窗里不写 URL。
function readDays(search: string): number {
  const days = parseNumParam(new URLSearchParams(search).get("days"), {
    int: true,
  });
  return days != null && (DAYS as readonly number[]).includes(days)
    ? days
    : DEFAULT_DAYS;
}

/** 首页请求 / URL 的查询串条目;处在默认值的给 null,由 buildQueryString 省略。 */
function daysEntry(days: number): [string, string | null] {
  return ["days", days === DEFAULT_DAYS ? null : String(days)];
}

/**
 * KPI 行里的一格(flex 项,基宽 150px、可伸缩)。本页把 .kpi 局部换成 flex-wrap(全局
 * .kpi 的 auto-fit 网格不动):桌面五格一行;窄屏两格一行时第五格自动撑满末行,不像
 * 网格那样留一格灰底空位。基宽 150:360 宽(内宽 334)放得下两格(2 × 150 + 1),
 * 768 宽 4 + 1,1120 宽五格一行。内层单格 grid 让 StatCard 撑满整格的宽高。
 */
function KpiCell({ children }: { children: ReactNode }) {
  return (
    <div style={{ flex: "1 1 150px", minWidth: 0, display: "grid" }}>
      {children}
    </div>
  );
}

export default function UpdownPage() {
  const { t } = useLang();
  const [data, setData] = useState<Payload | null>(null);
  const [loading, setLoading] = useState(true);
  const [preview, setPreview] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(false);
  const [lastRefreshed, setLastRefreshed] = useState<string | null>(null);
  const [days, setDays] = useState<number>(DEFAULT_DAYS);
  // null = 不带 variant,由服务端注册表定主变体;页面一律读回 view.query.variant。
  const [variant, setVariant] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<ViewMode>("list");
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [mounted, setMounted] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const activeReq = useRef(0);

  // 初值恒默认、挂载后才读 URL / localStorage(与策略中心同一条 hydration 纪律:服务端
  // 渲染时没有 window,首屏若与客户端首次渲染不一致就是 hydration mismatch)。
  useEffect(() => {
    setPreview(isPreviewRequested(window.location.search));
    setDays(readDays(window.location.search));
    try {
      const saved = localStorage.getItem(VIEW_MODE_KEY);
      if (saved === "card" || saved === "list") setViewMode(saved);
    } catch {
      // localStorage 不可用(隐私模式等)—— 保持默认的列表视图。
    }
    setMounted(true);
  }, []);

  const changeViewMode = (v: ViewMode) => {
    setViewMode(v);
    try {
      localStorage.setItem(VIEW_MODE_KEY, v);
    } catch {
      // 忽略持久化失败,不影响本次切换本身。
    }
  };

  const load = useCallback(async () => {
    if (!mounted) return;
    const reqId = ++activeReq.current;
    setLoading(true);
    try {
      const headers: Record<string, string> = {};
      if (preview) {
        const tok = window.localStorage.getItem("adminToken") ?? "";
        if (tok) headers["x-admin-token"] = tok;
      }
      // 首页不渲染轮明细:pageSize=1 让响应只带一行(轮明细由详情弹窗按本策略另取)。
      const res = await fetch(
        `/api/updown${buildQueryString([
          daysEntry(days),
          ["variant", variant],
          ["pageSize", "1"],
        ])}`,
        { cache: "no-store", headers },
      );
      const json = (await res.json()) as Payload;
      // 服务端报错(HTTP 200 + error)与网络失败同一处理:都不清空手里的看板。
      if (json.error && !json.visible) throw new Error(json.error);
      if (reqId !== activeReq.current) return;
      setData(json);
      setLoadError(null);
      setLastRefreshed(
        new Date().toLocaleTimeString("zh-CN", { hour12: false }),
      );
    } catch (e) {
      if (reqId !== activeReq.current) return;
      const msg = e instanceof Error ? e.message : String(e);
      // 刷新失败不清空看板:手里有视图就留着,只亮一行 loadError;首次加载
      // (还没有可保留的视图)照旧走整页错误态。
      setData((prev) =>
        prev && !prev.error
          ? prev
          : { visible: false, admin: false, error: msg },
      );
      setLoadError(msg);
    } finally {
      if (reqId === activeReq.current) setLoading(false);
    }
  }, [days, mounted, preview, variant]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!autoRefresh) return;
    const id = setInterval(() => void load(), 30_000);
    return () => clearInterval(id);
  }, [autoRefresh, load]);

  // days 写回 URL(replaceUrlQuery:不进历史栈、保留 hash;preview 参数原样保留)。
  // 旧版的 coin / duration / scenario / flag / status / page 参数在这里被一并清掉。
  useEffect(() => {
    if (!mounted) return;
    replaceUrlQuery(
      buildQueryString([
        daysEntry(days),
        ["preview", preview ? "admin" : null],
      ]),
    );
  }, [days, mounted, preview]);

  const view = data?.visible ? (data as Payload & UpdownView) : null;
  const effVariant = view?.query.variant ?? null;
  const rows = useMemo(
    () => (view && effVariant ? buildStrategyRows(view, effVariant) : []),
    [view, effVariant],
  );
  // 一组(同一周期)的策略全部未露出时,匿名响应里没有它们的行:整组不画,不留一个「0 条」的空组头。
  const groups = useMemo(
    () => groupByDuration(rows).filter((g) => g.rows.length > 0),
    [rows],
  );
  // 弹窗只记键、行每次从当前 rows 取:30 秒自动刷新后标题上的标签跟着数据走。
  const openRow = rows.find((r) => r.key === openKey) ?? null;
  // KPI 的累计净盈亏 / 反转率跟着当前变体走(第二阶段切变体时一起变);按变体汇总里
  // 找不到时回落主变体汇总。
  const kpiTotals =
    view?.totals.find((c) => c.variant === effVariant) ??
    view?.summary.primary ??
    null;
  const rec = view?.recorder;
  const recState = recorderState(rec, rows);
  const allEmpty = rows.length > 0 && rows.every((r) => r.empty);
  // 失败条的原始串:刷新失败(loadError)优先;首次加载失败时两者是同一串。
  const failMsg = loadError ?? data?.error ?? null;

  return (
    <main className="ds-main">
      {/* 页头 —— 「纸面模拟、不动真金」由标题旁的口径标签常驻(取代原来的
          小标、「纸面模拟单」标签与页头下那条常驻琥珀框,2026-10-30);
          灰底名称标签是当前变体与每轮名义金额。动作位是全站统一的刷新控件。 */}
      <PageHead
        title={t("涨跌模拟单")}
        aside={
          <>
            <CaveatChip label={t("纸面模拟 · 不动真金")}>
              <p>
                {view
                  ? t(
                      "全部为纸面模拟，不动真金。成交价来自触发后 {delay} 毫秒时的真实买盘逐档撮合并已扣吃单费；拆分视为窗口前完成；录制断线超过 2 秒的窗口已整窗剔除并单独计数；非投资建议。",
                      { delay: view.execDelayMs },
                    )
                  : t("全部为纸面模拟，不动真金；非投资建议。")}
              </p>
            </CaveatChip>
            {view ? (
              <Tag>
                {`${view.query.variant} · $${view.notional["5m"]} / $${view.notional["15m"]}`}
              </Tag>
            ) : null}
          </>
        }
        desc={t(
          "窗口前拆分 → 买一 ≤ 止损价即市价卖出（真实盘口逐档撮合、扣吃单费）→ 结算赎回剩余 → 下一窗口重来。",
        )}
        actions={
          <RefreshControl
            updatedAt={lastRefreshed}
            loading={loading}
            failed={failMsg != null}
            auto={autoRefresh}
            onAutoChange={setAutoRefresh}
            intervalLabel={t("每 30 秒自动刷新")}
            onRefresh={() => void load()}
          />
        }
      />

      {/* 首次加载失败(手里没有看板)与刷新失败(看板留着、标成旧数据)同一条
          失败条,区别只在「下方仍是几点的数据」那一句。 */}
      {failMsg != null ? (
        <div style={{ marginBottom: "var(--s-4)" }}>
          <LoadError
            error={failMsg}
            staleAt={view ? lastRefreshed : null}
            autoRetry={autoRefresh}
            onRetry={() => void load()}
          />
        </div>
      ) : null}

      {!data && <div className="ds-empty">{t("读取中…")}</div>}

      {data && !data.visible && !data.error && (
        <div className="ds-empty">
          <b>{preview ? t("预览需要管理令牌") : t("尚未公开")}</b>
          <div className="ds-hint" style={{ marginTop: "var(--s-2)" }}>
            {preview
              ? t("请先在 /manage 验证令牌，再从那里打开本页。")
              : t("这页的数据还没有对外开放。")}
          </div>
        </div>
      )}

      {view && (
        <>
          {/* 五格(2026-10-14 收拢):六张 StatCard 在 1080px 内容宽里放不下(.kpi 每格下限 200px),
              会折成 5 + 1 并留一大块灰底。已结算与剔除并成一格;累计净盈亏去掉变体后缀
              (页头标签已写变体)。录制状态与反转率原样。 */}
          <section
            className="kpi"
            style={{
              marginBottom: "var(--s-4)",
              display: "flex",
              flexWrap: "wrap",
            }}
          >
            <KpiCell>
              <StatCard label={t("录制状态")}>
                {/* 判定见 strategyRows.recorderState:按页面上的行判(匿名时只含露出的策略);
                    一行都没有(全部未露出)时只给中性的「—」,不报停用 / 离线 / 在线。 */}
                {recState === "none" ? (
                  <span className="muted">—</span>
                ) : recState === "stopped" ? (
                  <span className="muted">{t("已停用")}</span>
                ) : recState === "online" ? (
                  <span className="up">
                    {t("在线 · {live} 个市场在录 · {mps} 条/秒", {
                      live: rec?.liveMarkets ?? 0,
                      mps: rec?.msgsPerSec ?? 0,
                    })}
                  </span>
                ) : recState === "allOff" ? (
                  // 总开关开着、页面上的每条策略都单独关掉:合法状态,不是离线。
                  <span className="muted">{t("全部策略已关闭")}</span>
                ) : (
                  <span className="down">{t("离线")}</span>
                )}
                {recState !== "none" && rec && rec.discoveryStallSec > 0 && (
                  <div className="ds-hint down">
                    {t("发现停滞 {sec} 秒（≥600 秒引擎扣心跳）", {
                      sec: rec.discoveryStallSec,
                    })}
                  </div>
                )}
              </StatCard>
            </KpiCell>
            <KpiCell>
              <StatCard label={t("已记录窗口")}>
                {view.summary.markets}
              </StatCard>
            </KpiCell>
            <KpiCell>
              <StatCard label={t("已结算 · 剔除")}>
                <span
                  title={t(
                    "剔除 = 未完整录到的窗口（断线超过 2 秒、引擎重启、策略关闭），整窗剔除、不计入战绩",
                  )}
                >
                  {view.summary.settledCycles}{" "}
                  <span className="muted">· {view.summary.voidCycles}</span>
                </span>
              </StatCard>
            </KpiCell>
            <KpiCell>
              <StatCard label={t("累计净盈亏")}>
                {kpiTotals ? (
                  <span className={toneOf(kpiTotals.pnlNet)}>
                    {fmtSignedUsd(kpiTotals.pnlNet)}
                  </span>
                ) : (
                  "—"
                )}
              </StatCard>
            </KpiCell>
            <KpiCell>
              <StatCard label={t("反转率")}>
                {kpiTotals && kpiTotals.reversalRate != null ? (
                  <>
                    {fmtPct(kpiTotals.reversalRate)}
                    <div className="ds-hint">
                      {t("触发 {n} 轮中反转 {r} 轮 · 盈亏平衡 {be}", {
                        n: kpiTotals.nTrigger,
                        r: kpiTotals.reversals,
                        be: fmtPct(kpiTotals.breakeven),
                      })}
                    </div>
                  </>
                ) : (
                  "—"
                )}
              </StatCard>
            </KpiCell>
          </section>

          <div className="filter-bar">
            <Segmented
              options={DAYS.map((d) => ({
                value: d,
                label: t("{n} 天", { n: d }),
              }))}
              value={days}
              onChange={setDays}
              ariaLabel={t("近 {days} 天", { days })}
            />
            {/* 变体切换只在可见变体 > 1 时出现(第一阶段只有 stop10_keep);写进请求参数,不写 URL。 */}
            {view.variants.length > 1 && (
              <Segmented
                options={view.variants.map((v) => ({
                  value: v.code,
                  label: v.code,
                }))}
                value={view.query.variant}
                onChange={setVariant}
                ariaLabel={t("变体")}
                className="ds-segmented--wrap"
              />
            )}
            <div className="filter-bar__right">
              <Segmented<ViewMode>
                ariaLabel={t("视图")}
                options={[
                  { label: t("列表"), value: "list" },
                  { label: t("卡片"), value: "card" },
                ]}
                value={viewMode}
                onChange={changeViewMode}
              />
            </div>
          </div>

          {/* 一条露出的策略都没有(运营在 /manage 把露出全关了):不画两个空组。 */}
          {rows.length === 0 ? (
            <div className="ds-empty" style={{ marginBottom: "var(--s-5)" }}>
              {t("暂无公开的策略")}
            </div>
          ) : null}

          {/* 全部策略都还没有一轮结算(新部署常见):一块说明讲清在等什么,
              列表退成「策略 / 已结算·剔除 / 详情」窄表,不再每行五个「—」加
              一枚同样的「等待首轮」(2026-10-30 UI 评审)。说明按录制状态分
              两种:在线 = 等窗口结束;不在线 = 恢复录制之前不会有新一轮。 */}
          {allEmpty ? (
            <div
              className="ds-card"
              style={{ overflow: "hidden", marginBottom: "var(--s-5)" }}
            >
              <StateBlock
                title={t("{n} 条策略都还没有结算过一轮", { n: rows.length })}
              >
                {recState === "online"
                  ? t(
                      "录制器在线：每个窗口结束后结算一轮，净盈亏、反转率等战绩列随之出现。",
                    )
                  : t(
                      "录制器当前没有在录，恢复录制之前不会有新的一轮；状态见上方「录制状态」。",
                    )}
              </StateBlock>
            </div>
          ) : null}

          {groups.map((g) => (
            <section key={g.duration} style={{ marginBottom: "var(--s-5)" }}>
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
                  {g.duration} ·{" "}
                  {t("每轮 ${n}", { n: view.notional[g.duration] })}
                </span>
                <span className="ds-hint">
                  {t("{n} 条", { n: g.rows.length })}
                </span>
              </div>
              {viewMode === "card" ? (
                <StrategyCards rows={g.rows} onOpen={setOpenKey} />
              ) : (
                <StrategyList
                  rows={g.rows}
                  onOpen={setOpenKey}
                  condensed={allEmpty}
                />
              )}
            </section>
          ))}

          <StrategyDetailModal
            key={openRow?.key}
            row={openRow}
            days={days}
            preview={preview}
            notional={openRow ? view.notional[openRow.duration] : 0}
            onClose={() => setOpenKey(null)}
          />
        </>
      )}
    </main>
  );
}

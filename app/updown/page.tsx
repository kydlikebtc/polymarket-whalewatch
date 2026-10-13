"use client";

// 涨跌模拟单看板(第一阶段):只读消费 /api/updown。拆分 → 买一 ≤ 止损价市价卖出
// (真实盘口逐档撮合 + 执行延迟 + 吃单费)→ 赎回剩余。不进顶部导航;公开可见默认关。
// 设计:docs/plans/2026-10-13-updown-sim-design.md

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { UpdownView } from "../../lib/updown/read";
import type { Duration, Scenario } from "../../lib/updown/types";
import { isPreviewRequested } from "../follow/previewMode";
import { useLang } from "../i18n";
import { Icon, Segmented, StatCard, Tag } from "../ui";
import {
  buildQueryString,
  parseChoiceParam,
  parseNumParam,
  replaceUrlQuery,
} from "../urlQuery";
import { CurveChart } from "./CurveChart";
import { CyclesTable } from "./CyclesTable";
import { fmtPct, fmtSignedUsd, toneOf } from "./format";
import { GridTable, type Metric } from "./GridTable";
import { ReplayModal } from "./ReplayModal";

type Payload = Partial<UpdownView> & {
  visible: boolean;
  admin: boolean;
  error?: string;
};
type Status = "settled" | "void" | "all";
/** 轮标记(lib/updown/cycle.ts 写进 flags_json;/api/updown 的 flag 参数按它筛,设计 §3 / §9)。 */
type Flag = "early_trigger" | "partial" | "unfilled";
interface Filters {
  coin: string | null;
  duration: Duration | null;
  scenario: Scenario | null;
  flag: Flag | null;
  status: Status;
  days: number;
  page: number;
}

const DAYS = [7, 30, 90] as const;
const DURATIONS: Duration[] = ["5m", "15m"];
const STATUSES: Status[] = ["settled", "void", "all"];
const SCENARIOS: Scenario[] = [
  "no_trigger",
  "loser_stopped",
  "winner_stopped",
  "both_stopped",
];
// 与 lib/updown/read.ts 的 FLAGS 同一组码;客户端页只引类型,不从 read.ts 取值(那边带服务端依赖)。
const FLAGS: Flag[] = ["early_trigger", "partial", "unfilled"];
const DEFAULT_FILTERS: Filters = {
  coin: null,
  duration: null,
  scenario: null,
  flag: null,
  status: "settled",
  days: 30,
  page: 1,
};

// URL ↔ 筛选走 app/urlQuery.ts(设计 §9):缺省 / 非法一律回默认,默认值不写进 URL。
function readFilters(search: string): Filters {
  const p = new URLSearchParams(search);
  const days = parseNumParam(p.get("days"), { int: true });
  return {
    coin: p.get("coin")?.toLowerCase() || null,
    duration: parseChoiceParam(p.get("duration"), DURATIONS),
    scenario: parseChoiceParam(p.get("scenario"), SCENARIOS),
    flag: parseChoiceParam(p.get("flag"), FLAGS),
    status: parseChoiceParam(p.get("status"), STATUSES) ?? "settled",
    days:
      days != null && (DAYS as readonly number[]).includes(days) ? days : 30,
    page: parseNumParam(p.get("page"), { min: 1, int: true }) ?? 1,
  };
}

/** 筛选 → 查询串条目;处在默认值的给 null,由 buildQueryString 省略。 */
function filterEntries(f: Filters): Array<[string, string | null]> {
  return [
    ["coin", f.coin],
    ["duration", f.duration],
    ["scenario", f.scenario],
    ["flag", f.flag],
    ["status", f.status === "settled" ? null : f.status],
    ["days", f.days === 30 ? null : String(f.days)],
    ["page", f.page === 1 ? null : String(f.page)],
  ];
}

export default function UpdownPage() {
  const { t } = useLang();
  const [data, setData] = useState<Payload | null>(null);
  const [loading, setLoading] = useState(true);
  const [preview, setPreview] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(false);
  const [lastRefreshed, setLastRefreshed] = useState<string | null>(null);
  const [metric, setMetric] = useState<Metric>("pnl");
  const [filters, setFilters] = useState<Filters>(DEFAULT_FILTERS);
  const [mounted, setMounted] = useState(false);
  const [openId, setOpenId] = useState<number | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const activeReq = useRef(0);

  // 初值恒默认、挂载后才读 URL / localStorage(与策略中心同一条 hydration 纪律)。
  useEffect(() => {
    setPreview(isPreviewRequested(window.location.search));
    setFilters(readFilters(window.location.search));
    setMounted(true);
  }, []);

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
      // 不带 variant:主变体由服务端注册表决定(页面一律读回 view.query.variant)。
      const res = await fetch(
        `/api/updown${buildQueryString(filterEntries(filters))}`,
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
  }, [filters, mounted, preview]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!autoRefresh) return;
    const id = setInterval(() => void load(), 30_000);
    return () => clearInterval(id);
  }, [autoRefresh, load]);

  // 筛选写回 URL(replaceUrlQuery:不进历史栈、保留 hash;preview 参数原样保留)。
  useEffect(() => {
    if (!mounted) return;
    replaceUrlQuery(
      buildQueryString([
        ...filterEntries(filters),
        ["preview", preview ? "admin" : null],
      ]),
    );
  }, [filters, mounted, preview]);

  const update = (patch: Partial<Filters>) =>
    setFilters((f) => ({ ...f, ...patch, page: patch.page ?? 1 }));

  const scenarioLabel = useCallback(
    (s: Scenario | null): string =>
      s === "no_trigger"
        ? t("未触发")
        : s === "loser_stopped"
          ? t("止损打在输方")
          : s === "winner_stopped"
            ? t("止损打在赢方（反转）")
            : s === "both_stopped"
              ? t("两边都触发")
              : "—",
    [t],
  );
  // 与轮明细表的标记 Tag 同一组文案(CyclesTable.flagLabel)。
  const flagLabel = useCallback(
    (f: Flag): string =>
      f === "early_trigger"
        ? t("开盘 15 秒内触发")
        : f === "partial"
          ? t("部分成交")
          : t("触发未成交"),
    [t],
  );

  const view = data?.visible ? (data as Payload & UpdownView) : null;
  const coins = view?.coins ?? [];
  const variant = view?.query.variant ?? null;
  const curveKeys = useMemo(() => {
    if (!variant) return [];
    const durs: Duration[] = filters.duration
      ? [filters.duration]
      : ["5m", "15m"];
    const cs = filters.coin ? [filters.coin] : coins;
    return durs.flatMap((d) => cs.map((c) => `${variant}|${c}|${d}`));
  }, [coins, filters.coin, filters.duration, variant]);
  const curveLabels = useMemo(
    () =>
      Object.fromEntries(
        curveKeys.map((k) => [
          k,
          `${k.split("|")[1].toUpperCase()} ${k.split("|")[2]}`,
        ]),
      ),
    [curveKeys],
  );
  const primary = view?.summary.primary ?? null;
  const rec = view?.recorder;

  return (
    <main className="ds-main">
      <header className="page-head">
        <div style={{ minWidth: 0 }}>
          <div className="page-head__eyebrow">
            {t("🧪 纸面模拟 · 加密涨跌 5m / 15m")}
          </div>
          <h1 className="page-head__title">{t("涨跌模拟单")}</h1>
          <p className="page-head__desc">
            {t(
              "窗口前拆分 → 买一 ≤ 止损价即市价卖出（真实盘口逐档撮合、扣吃单费）→ 结算赎回剩余 → 下一窗口重来。",
            )}
          </p>
          <div
            style={{
              display: "flex",
              gap: "var(--s-2)",
              flexWrap: "wrap",
              marginTop: "var(--s-3)",
            }}
          >
            <Tag variant="warn">
              <Icon s={t("🧪 纸面模拟单")} />
            </Tag>
            {view && (
              <Tag>
                <Icon
                  s={`${view.query.variant} · $${view.notional["5m"]} / $${view.notional["15m"]}`}
                />
              </Tag>
            )}
          </div>
        </div>
        <div className="page-head__actions">
          <button
            type="button"
            className="ds-btn ds-btn--primary"
            onClick={() => void load()}
            disabled={loading}
          >
            {t("刷新数据")}
          </button>
          <label
            className="ds-hint"
            style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
          >
            <input
              type="checkbox"
              checked={autoRefresh}
              onChange={(e) => setAutoRefresh(e.target.checked)}
            />
            {t("每 30 秒自动刷新")}
          </label>
          {lastRefreshed && (
            <span className="ds-hint">
              {t("更新于 {time}", { time: lastRefreshed })}
            </span>
          )}
        </div>
      </header>

      {data?.error && (
        <div
          className="ds-callout ds-callout--error"
          style={{ marginBottom: "var(--s-4)" }}
        >
          {t("读取失败：{msg}", { msg: data.error })}
        </div>
      )}

      {loadError && data && !data.error && (
        <div
          className="note-strip note-strip--warn"
          style={{ marginBottom: "var(--s-4)" }}
        >
          {t("读取失败：{msg}", { msg: loadError })}
        </div>
      )}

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
          <div
            className="ds-callout ds-callout--warn"
            style={{ marginBottom: "var(--s-4)" }}
          >
            {t(
              "全部为纸面模拟，不动真金。成交价来自触发后 {delay} 毫秒时的真实买盘逐档撮合并已扣吃单费；拆分视为窗口前完成；录制断线超过 2 秒的窗口已整窗剔除并单独计数；非投资建议。",
              { delay: view.execDelayMs },
            )}
          </div>

          <section className="kpi">
            <StatCard label={t("录制状态")} icon="📡">
              {rec?.enabled ? (
                rec.connected > 0 ? (
                  <span className="up">
                    {t("在线 · {live} 个市场在录 · {mps} 条/秒", {
                      live: rec.liveMarkets,
                      mps: rec.msgsPerSec ?? 0,
                    })}
                  </span>
                ) : (
                  <span className="down">{t("离线")}</span>
                )
              ) : (
                <span className="muted">{t("已停用")}</span>
              )}
              {rec && rec.discoveryStallSec > 0 && (
                <div className="ds-hint down">
                  {t("发现停滞 {sec} 秒（≥600 秒引擎扣心跳）", {
                    sec: rec.discoveryStallSec,
                  })}
                </div>
              )}
            </StatCard>
            <StatCard label={t("已记录窗口")}>{view.summary.markets}</StatCard>
            <StatCard label={t("已结算轮")}>
              {view.summary.settledCycles}
            </StatCard>
            <StatCard label={t("剔除轮（断线）")}>
              {view.summary.voidCycles}
            </StatCard>
            <StatCard
              label={t("累计净盈亏 · {variant}", {
                variant: view.query.variant,
              })}
              icon="💰"
            >
              {primary ? (
                <span className={toneOf(primary.pnlNet)}>
                  {fmtSignedUsd(primary.pnlNet)}
                </span>
              ) : (
                "—"
              )}
            </StatCard>
            <StatCard label={t("反转率")} icon="🔁">
              {primary && primary.reversalRate != null ? (
                <>
                  {fmtPct(primary.reversalRate)}
                  <div className="ds-hint">
                    {t("触发 {n} 轮中反转 {r} 轮 · 盈亏平衡 {be}", {
                      n: primary.nTrigger,
                      r: primary.reversals,
                      be: fmtPct(primary.breakeven),
                    })}
                  </div>
                </>
              ) : (
                "—"
              )}
            </StatCard>
          </section>

          <div className="filter-bar">
            <Segmented
              options={DAYS.map((d) => ({
                value: d,
                label: t("{n} 天", { n: d }),
              }))}
              value={filters.days}
              onChange={(v) => update({ days: v })}
              ariaLabel={t("近 {days} 天", { days: filters.days })}
            />
            <Segmented
              options={[
                { value: "pnl" as Metric, label: t("净盈亏") },
                { value: "reversal" as Metric, label: t("反转率") },
                { value: "trigger" as Metric, label: t("触发率") },
                { value: "avg" as Metric, label: t("平均每轮") },
                { value: "slippage" as Metric, label: t("平均滑点") },
              ]}
              value={metric}
              onChange={setMetric}
              className="ds-segmented--wrap"
            />
          </div>

          <section
            className="ds-card"
            style={{ padding: "var(--s-5)", marginBottom: "var(--s-5)" }}
          >
            <h2 style={{ marginTop: 0 }}>{t("16 格总览")}</h2>
            <GridTable
              cells={view.cells.filter((c) => c.variant === view.query.variant)}
              coins={coins}
              metric={metric}
              selected={{ coin: filters.coin, duration: filters.duration }}
              onSelect={(coin, duration) =>
                update(
                  filters.coin === coin && filters.duration === duration
                    ? { coin: null, duration: null }
                    : { coin, duration },
                )
              }
            />
          </section>

          <section
            className="ds-card"
            style={{ padding: "var(--s-5)", marginBottom: "var(--s-5)" }}
          >
            <h2 style={{ marginTop: 0 }}>{t("净值曲线（按日累计）")}</h2>
            <CurveChart
              curves={view.curves}
              keys={curveKeys}
              labels={curveLabels}
            />
          </section>

          <section
            className="ds-card"
            style={{ padding: "var(--s-5)", marginBottom: "var(--s-5)" }}
          >
            <h2 style={{ marginTop: 0 }}>{t("轮明细")}</h2>
            <div className="filter-row" style={{ marginBottom: "var(--s-3)" }}>
              <Segmented
                options={[
                  { value: "", label: t("全部币种") },
                  ...coins.map((c) => ({ value: c, label: c.toUpperCase() })),
                ]}
                value={filters.coin ?? ""}
                onChange={(v) => update({ coin: v || null })}
                className="ds-segmented--wrap"
              />
              <Segmented
                options={[
                  { value: "", label: t("全部周期") },
                  { value: "5m", label: "5m" },
                  { value: "15m", label: "15m" },
                ]}
                value={filters.duration ?? ""}
                onChange={(v) =>
                  update({ duration: (v || null) as Duration | null })
                }
              />
            </div>
            <div className="filter-row" style={{ marginBottom: "var(--s-3)" }}>
              <Segmented
                options={[
                  { value: "", label: t("全部结局") },
                  ...SCENARIOS.map((s) => ({
                    value: s,
                    label: scenarioLabel(s),
                  })),
                ]}
                value={filters.scenario ?? ""}
                onChange={(v) =>
                  update({ scenario: (v || null) as Scenario | null })
                }
                className="ds-segmented--wrap"
              />
              <Segmented
                options={[
                  { value: "settled" as Status, label: t("已结算") },
                  { value: "void" as Status, label: t("剔除") },
                  { value: "all" as Status, label: t("已结算 + 剔除") },
                ]}
                value={filters.status}
                onChange={(v) => update({ status: v })}
              />
            </div>
            <div className="filter-row" style={{ marginBottom: "var(--s-3)" }}>
              <Segmented
                options={[
                  { value: "", label: t("全部") },
                  ...FLAGS.map((f) => ({ value: f, label: flagLabel(f) })),
                ]}
                value={filters.flag ?? ""}
                onChange={(v) => update({ flag: (v || null) as Flag | null })}
                ariaLabel={t("标记")}
                className="ds-segmented--wrap"
              />
            </div>
            <CyclesTable
              rows={view.cycles.rows}
              total={view.cycles.total}
              page={view.cycles.page}
              pageSize={view.cycles.pageSize}
              onPage={(page) => setFilters((f) => ({ ...f, page }))}
              onOpen={setOpenId}
              scenarioLabel={scenarioLabel}
            />
          </section>
        </>
      )}

      <ReplayModal
        key={openId}
        id={openId}
        preview={preview}
        onClose={() => setOpenId(null)}
      />
    </main>
  );
}

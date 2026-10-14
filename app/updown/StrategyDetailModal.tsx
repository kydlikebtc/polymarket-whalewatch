"use client";

import { useEffect, useState, type ReactNode } from "react";
import type { UpdownView } from "../../lib/updown/read";
import type { CellStats } from "../../lib/updown/stats";
import type { Scenario } from "../../lib/updown/types";
import { useLang } from "../i18n";
import { Modal, Segmented } from "../ui";
import { buildQueryString } from "../urlQuery";
import { CurveChart } from "./CurveChart";
import { CyclesTable } from "./CyclesTable";
import { ExportCsvLink } from "./ExportCsvLink";
import { fmtPct, fmtSignedUsd, fmtUsd, toneOf } from "./format";
import { ReplayModal } from "./ReplayModal";
import { Metric } from "./StrategyCards";
import { StrategyTags } from "./StrategyList";
import { TriggerTimingChart } from "./TriggerTimingChart";
import {
  outcomeDistribution,
  queryMatchesStrategy,
  reversalSub,
  reversalTooltip,
  type StrategyRow,
} from "./strategyRows";

type Payload = Partial<UpdownView> & {
  visible: boolean;
  admin: boolean;
  error?: string;
};
type DetailTab = "overview" | "cycles";
type Status = "settled" | "void" | "all";
/** 轮标记(lib/updown/cycle.ts 写进 flags_json;/api/updown 的 flag 参数按它筛)。 */
type Flag = "early_trigger" | "partial" | "unfilled";
interface CycleFilters {
  scenario: Scenario | null;
  status: Status;
  flag: Flag | null;
  page: number;
}

const DEFAULT_CYCLE_FILTERS: CycleFilters = {
  scenario: null,
  status: "settled",
  flag: null,
  page: 1,
};
const SCENARIOS: Scenario[] = [
  "no_trigger",
  "loser_stopped",
  "winner_stopped",
  "both_stopped",
];
// 与 lib/updown/read.ts 的 FLAGS 同一组码;客户端只引类型,不从 read.ts 取值(那边带服务端依赖)。
const FLAGS: Flag[] = ["early_trigger", "partial", "unfilled"];
// 两页切换时弹窗不跳高(同策略中心详情弹窗的 DETAIL_TAB_MIN_HEIGHT)。
const DETAIL_TAB_MIN_HEIGHT = 440;
// 响应 visible:false 且没带 error(运营刚关掉公开可见)时的占位;渲染时换成文案。
const HIDDEN = "__hidden__";

// 弹窗里的一个区块 = 一张白卡:卡内标题条(区块名 + muted 的一句口径 + 可选的右侧操作)→ 内容
// (同策略中心 DetailSection 的外壳,那边是模块私有,这里本地一份)。
function DetailSection({
  title,
  meta,
  action,
  children,
}: {
  title: string;
  meta?: string;
  /** 标题条右侧的操作(自带 marginLeft: auto 靠右),如轮明细的「导出 CSV」。 */
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="ds-card" style={{ overflow: "hidden" }}>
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
        {action}
      </div>
      {children}
    </section>
  );
}

/**
 * 单条策略(币种 × 周期 × 变体)的详情弹窗:总览(净值曲线 + 战绩全景 + 结局分布 +
 * 止损时点分布)| 轮明细(结局 / 状态 / 标记筛选 + 分页表,「回放」叠第二层弹窗)。
 *
 * 父级按 key={row.key} 挂载,每次打开都是新实例 —— tab 与筛选天然回到默认(总览 /
 * 已结算),不用像策略中心那样在渲染期比较 open 的变化。数据自取同一个 /api/updown
 * (带本币种周期 + 筛选),首页那份响应不带轮明细;弹窗里不写 URL。
 */
export function StrategyDetailModal({
  row,
  days,
  preview,
  notional,
  onClose,
}: {
  row: StrategyRow | null;
  days: number;
  preview: boolean;
  /** 本周期的每轮本金(view.notional[row.duration])。 */
  notional: number;
  onClose: () => void;
}) {
  const { t } = useLang();
  const [tab, setTab] = useState<DetailTab>("overview");
  const [filters, setFilters] = useState<CycleFilters>(DEFAULT_CYCLE_FILTERS);
  const [view, setView] = useState<UpdownView | null>(null);
  const [error, setError] = useState<string | null>(null);
  // 一次取数在飞(打开、换筛选、翻页):轮明细在区块标题条写「读取中…」并把旧表压暗。
  const [loading, setLoading] = useState(true);
  const [openId, setOpenId] = useState<number | null>(null);
  const variant = row?.variant ?? null;
  const coin = row?.coin ?? null;
  const duration = row?.duration ?? null;

  useEffect(() => {
    if (variant == null || coin == null || duration == null) return;
    const headers: Record<string, string> = {};
    if (preview) {
      const tok = window.localStorage.getItem("adminToken") ?? "";
      if (tok) headers["x-admin-token"] = tok;
    }
    // 筛选与页码只作用于轮明细;cells / curves 不受它们影响,总览照用同一份响应。
    const qs = buildQueryString([
      ["variant", variant],
      ["coin", coin],
      ["duration", duration],
      ["days", String(days)],
      ["status", filters.status === "settled" ? null : filters.status],
      ["scenario", filters.scenario],
      ["flag", filters.flag],
      ["page", filters.page === 1 ? null : String(filters.page)],
    ]);
    let cancelled = false;
    setLoading(true);
    fetch(`/api/updown${qs}`, { cache: "no-store", headers })
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = (await res.json()) as Payload;
        if (!json.visible) throw new Error(json.error ?? HIDDEN);
        // 服务端把本策略的 coin / duration 回落成了不限 = 它在页面加载之后被设为不露出:与整页未公开同一条路,
        // 不把别的策略的轮明细画在这个标题下(strategyRows.queryMatchesStrategy)。
        if (!queryMatchesStrategy(json.query, coin, duration)) {
          throw new Error(HIDDEN);
        }
        if (cancelled) return;
        setView(json as Payload & UpdownView);
        setError(null);
      })
      .catch((e) => {
        if (cancelled) return;
        // 刷新失败不清空手里的数据:有视图就留着,只亮一行提示(同首页)。
        setError(e instanceof Error ? e.message : String(e));
      })
      .finally(() => {
        // 已被下一次取数取代的请求不动 loading,由最新那次收尾。
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [variant, coin, duration, days, preview, filters]);

  if (!row) return null;

  // 「导出 CSV」带本弹窗的变体 / 币种 / 周期 / 天数;状态不带 = 已结算 + 剔除
  // (与轮明细当前的状态筛选无关:导出要能看到哪些窗口被剔除了)。
  const exportHref = `/api/updown/cycles.csv${buildQueryString([
    ["variant", row.variant],
    ["coin", row.coin],
    ["duration", row.duration],
    ["days", String(days)],
  ])}`;

  const errorText =
    error == null
      ? null
      : error === HIDDEN
        ? t("这页的数据还没有对外开放。")
        : t("读取失败：{msg}", { msg: error });

  return (
    <>
      <Modal
        open
        // 回放叠在上面时 Esc 只关回放:两层 Modal 都在 document 上听 Esc,这一层先让路。
        onClose={() => {
          if (openId == null) onClose();
        }}
        title={
          <span
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "var(--s-2)",
              flexWrap: "wrap",
            }}
          >
            <span>{`${row.coin.toUpperCase()} · ${row.duration} · ${row.variant}`}</span>
            <StrategyTags row={row} />
          </span>
        }
        width="min(1200px, 92vw)"
      >
        <Segmented<DetailTab>
          ariaLabel={t("策略详情分区")}
          className="ds-segmented--wrap"
          options={[
            { label: t("总览"), value: "overview" },
            { label: t("轮明细"), value: "cycles" },
          ]}
          value={tab}
          onChange={setTab}
        />
        <div
          style={{
            minHeight: DETAIL_TAB_MIN_HEIGHT,
            marginTop: "var(--s-4)",
            display: "flex",
            flexDirection: "column",
            gap: "var(--s-6)",
          }}
        >
          {errorText && view ? (
            <div className="note-strip note-strip--warn">{errorText}</div>
          ) : null}
          {view == null ? (
            errorText ? (
              <div className="ds-callout ds-callout--error">{errorText}</div>
            ) : (
              <div className="ds-empty">{t("读取中…")}</div>
            )
          ) : tab === "overview" ? (
            <OverviewTab row={row} view={view} notional={notional} />
          ) : (
            <CyclesTab
              view={view}
              loading={loading}
              filters={filters}
              onFilters={setFilters}
              onOpen={setOpenId}
              exportHref={exportHref}
              preview={preview}
            />
          )}
        </div>
      </Modal>
      {/* 第二层弹窗:与详情弹窗是兄弟节点(不嵌进它的卡里),后渲染者在上。 */}
      <ReplayModal
        key={openId}
        id={openId}
        preview={preview}
        onClose={() => setOpenId(null)}
      />
    </>
  );
}

/** 总览:本策略的净值曲线 + 战绩全景 + 结局分布 + 止损时点分布。 */
function OverviewTab({
  row,
  view,
  notional,
}: {
  row: StrategyRow;
  view: UpdownView;
  notional: number;
}) {
  const { t } = useLang();
  // 按字段取本币种周期那一格(响应里的 cells 是全部格,不受轮明细筛选影响)。
  const cell =
    view.cells.find(
      (c) =>
        c.variant === row.variant &&
        c.coin === row.coin &&
        c.duration === row.duration,
    ) ?? null;
  const settled = cell != null && cell.n > 0;
  return (
    <>
      <DetailSection title={t("净值曲线")} meta={t("· 按日累计")}>
        <div style={{ padding: "14px var(--s-4)" }}>
          {/* 只有剔除轮的格,日汇总照样出曲线点(净值恒 0):没有一轮结算时
              按「暂无已结算数据」处理,不画一条假的 $0 平线。 */}
          <CurveChart
            curves={settled ? view.curves : {}}
            keys={[row.key]}
            labels={{ [row.key]: `${row.coin.toUpperCase()} ${row.duration}` }}
          />
        </div>
      </DetailSection>
      <DetailSection
        title={t("战绩全景")}
        meta={`· ${t("每轮 ${n}", { n: notional })}`}
      >
        {settled ? (
          <>
            <FullMetrics s={cell} />
            <OutcomeMix s={cell} />
          </>
        ) : (
          <div style={{ padding: "var(--s-4)" }}>
            <div className="ds-empty">{t("等待首轮结算")}</div>
          </div>
        )}
      </DetailSection>
      {/* triggerTiming 在请求带 coin + duration 时才有值(弹窗恒带,否则 null);与结局分布
          同一批轮(按 UTC 日对齐),不受轮明细的筛选与分页影响。 */}
      <DetailSection
        title={t("止损时点分布")}
        meta={`· ${t("已结算且触发的轮 · 按窗口内秒数分 10 桶")}`}
      >
        <div style={{ padding: "14px var(--s-4)" }}>
          <TriggerTimingChart buckets={view.triggerTiming ?? null} />
        </div>
      </DetailSection>
    </>
  );
}

/** 轮明细:结局 / 状态 / 标记三组筛选 + 分页表(表本身原样复用 CyclesTable,flush)+ 右上「导出 CSV」。 */
function CyclesTab({
  view,
  loading,
  filters,
  onFilters,
  onOpen,
  exportHref,
  preview,
}: {
  view: UpdownView;
  loading: boolean;
  filters: CycleFilters;
  onFilters: (update: (f: CycleFilters) => CycleFilters) => void;
  onOpen: (id: number) => void;
  exportHref: string;
  preview: boolean;
}) {
  const { t } = useLang();
  const scenarioLabel = (s: Scenario | null): string =>
    s === "no_trigger"
      ? t("未触发")
      : s === "loser_stopped"
        ? t("止损打在输方")
        : s === "winner_stopped"
          ? t("止损打在赢方（反转）")
          : s === "both_stopped"
            ? t("两边都触发")
            : "—";
  // 与轮明细表的标记 Tag 同一组文案(CyclesTable.flagLabel)。
  const flagLabel = (f: Flag): string =>
    f === "early_trigger"
      ? t("开盘 15 秒内触发")
      : f === "partial"
        ? t("部分成交")
        : t("触发未成交");
  // 筛选一变页码回 1;翻页单独走 onPage。
  const update = (patch: Partial<CycleFilters>) =>
    onFilters((f) => ({ ...f, ...patch, page: 1 }));
  // 小标与它的 Segmented 包成一组:换行时一起走,小标不会孤悬在上一行行尾。
  const pair = {
    display: "inline-flex",
    alignItems: "center",
    gap: "var(--s-2)",
  } as const;
  return (
    <DetailSection
      title={t("轮明细")}
      meta={loading ? t("读取中…") : undefined}
      action={<ExportCsvLink href={exportHref} preview={preview} />}
    >
      <div
        className="filter-row"
        style={{
          padding: "10px var(--s-4)",
          borderBottom: "1px solid var(--ww-border)",
        }}
      >
        <span style={pair}>
          <span className="filter-row__label">{t("结局")}</span>
          <Segmented
            ariaLabel={t("结局")}
            className="ds-segmented--wrap"
            options={[
              { value: "", label: t("全部") },
              ...SCENARIOS.map((s) => ({ value: s, label: scenarioLabel(s) })),
            ]}
            value={filters.scenario ?? ""}
            onChange={(v) =>
              update({ scenario: (v || null) as Scenario | null })
            }
          />
        </span>
        <span style={pair}>
          <span className="filter-row__label">{t("状态")}</span>
          <Segmented
            ariaLabel={t("状态")}
            options={[
              { value: "settled" as Status, label: t("已结算") },
              { value: "void" as Status, label: t("剔除") },
              { value: "all" as Status, label: t("已结算 + 剔除") },
            ]}
            value={filters.status}
            onChange={(v) => update({ status: v })}
          />
        </span>
        <span style={pair}>
          <span className="filter-row__label">{t("标记")}</span>
          <Segmented
            ariaLabel={t("标记")}
            className="ds-segmented--wrap"
            options={[
              { value: "", label: t("全部") },
              ...FLAGS.map((f) => ({ value: f, label: flagLabel(f) })),
            ]}
            value={filters.flag ?? ""}
            onChange={(v) => update({ flag: (v || null) as Flag | null })}
          />
        </span>
      </div>
      {/* 换筛选 / 翻页的请求在飞时旧表压暗,回来再换成新表。 */}
      <div
        aria-busy={loading}
        style={{
          opacity: loading ? 0.5 : 1,
          transition: "opacity var(--d-fast) var(--ease)",
        }}
      >
        <CyclesTable
          rows={view.cycles.rows}
          total={view.cycles.total}
          page={view.cycles.page}
          pageSize={view.cycles.pageSize}
          onPage={(page) => onFilters((f) => ({ ...f, page }))}
          onOpen={onOpen}
          scenarioLabel={scenarioLabel}
          flush
          hideMarket
        />
      </div>
    </DetailSection>
  );
}

/** 战绩全景:十二格扁平等权(.metric-grid),同策略中心的版式。 */
function FullMetrics({ s }: { s: CellStats }) {
  const { t } = useLang();
  const dash = <span className="muted">—</span>;
  const signed = (v: number | null) =>
    v == null ? dash : <span className={toneOf(v)}>{fmtSignedUsd(v)}</span>;
  return (
    <div className="metric-grid">
      <Metric label={t("净盈亏")} value={signed(s.pnlNet)} />
      <Metric label={t("毛盈亏")} value={signed(s.pnlGross)} />
      <Metric label={t("费用")} value={fmtUsd(s.fee)} />
      <Metric
        label={t("反转率")}
        value={s.reversalRate == null ? dash : fmtPct(s.reversalRate)}
        sub={reversalSub(s) ?? undefined}
        title={reversalTooltip(s, t) ?? undefined}
      />
      <Metric
        label={t("盈亏平衡反转率")}
        value={s.breakeven == null ? dash : fmtPct(s.breakeven)}
      />
      <Metric label={t("触发率")} value={fmtPct(s.triggerRate)} />
      <Metric label={t("平均每轮")} value={signed(s.avgPnl)} />
      <Metric label={t("平均盈")} value={signed(s.avgWin)} />
      {/* avgLoss 存的是正数(平均一次反转亏多少),展示成带负号的金额。 */}
      <Metric
        label={t("平均亏")}
        value={signed(s.avgLoss == null ? null : -s.avgLoss)}
      />
      <Metric
        label={t("平均滑点")}
        value={s.avgSlippage == null ? dash : fmtUsd(s.avgSlippage, 3)}
      />
      <Metric label={t("已结算 · 剔除")} value={`${s.n} · ${s.nVoid}`} />
      <Metric label={t("触发未成交的亏损轮")} value={s.nUnfilledLoss} />
    </div>
  );
}

/** 结局分布:四段比例条(.split-bar)+ 图例。止损打在输方是赚钱的那一边(绿),打在赢方 = 反转(红)。 */
function OutcomeMix({ s }: { s: CellStats }) {
  const { t } = useLang();
  const d = outcomeDistribution(s);
  const segments = [
    {
      key: "no_trigger",
      label: t("未触发"),
      n: d.noTrigger,
      color: "var(--ww-border-dashed)",
    },
    {
      key: "loser_stopped",
      label: t("止损打在输方"),
      n: d.loserStopped,
      color: "var(--ww-up)",
    },
    {
      key: "winner_stopped",
      label: t("打在赢方"),
      n: d.winnerStopped,
      color: "var(--ww-down)",
    },
    {
      key: "both_stopped",
      label: t("两边都触发"),
      n: d.bothStopped,
      color: "var(--ww-down-border)",
    },
  ];
  return (
    <div style={{ padding: "0 var(--s-4) var(--s-4)" }}>
      <div className="metric__label">{t("结局分布")}</div>
      <div
        className="split-bar"
        aria-hidden
        style={{ marginTop: "var(--s-2)" }}
      >
        {segments.map((g) =>
          g.n > 0 ? (
            <span key={g.key} style={{ flex: g.n, background: g.color }} />
          ) : null,
        )}
      </div>
      <div className="filter-row" style={{ marginTop: "var(--s-2)" }}>
        {segments.map((g) => (
          <span
            key={g.key}
            className="ds-hint"
            style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
          >
            <span
              aria-hidden
              style={{
                width: 10,
                height: 10,
                borderRadius: 2,
                background: g.color,
              }}
            />
            {g.label} {g.n}
          </span>
        ))}
      </div>
    </div>
  );
}

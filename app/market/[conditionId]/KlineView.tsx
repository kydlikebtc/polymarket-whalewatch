"use client";

import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  flowAtTier,
  flowLower,
  KLINE_DEFAULT_INTERVAL,
  KLINE_DEFAULT_TIER,
  KLINE_FLOW_TIERS,
  KLINE_FULL_READINGS,
  KLINE_INTERVALS,
  type KlineInterval,
  type KlineUma,
  type MarketKline,
} from "../../../lib/marketKlineRules";
import type { ReplayMarker } from "../../../lib/marketReplay";
import {
  DEFAULT_MARKER_MODE,
  MARKER_MODES,
  MARKERS_PARAM,
  type MarkerMode,
} from "../../../lib/markerModeRules";
import { ChartLegend, type LegendItem } from "../../charts/ChartLegend";
import { lastPointIn } from "../../charts/timePanesGeometry";
import { TimePanes, type TimePane } from "../../charts/TimePanes";
import {
  centsChange,
  DASH,
  priceCents,
  signedUsdShort,
  usdShort,
} from "../../format";
import { useLang } from "../../i18n";
import { Toned } from "../../markets/marketColumns";
import { orderRuleLabel } from "../../orderRowView";
import { InlineLoadError, Segmented } from "../../ui";
import { useElementWidth } from "../../useElementWidth";
import {
  DAILY_GAP_SEC,
  klineModel,
  klineTicks,
  maxBarsFor,
  readingBefore,
  type KlineSlot,
} from "./klineView";
import {
  markDrawOrder,
  markRadius,
  orderMarkLine,
  orderMarkLower,
} from "./orderMarks";
import { MARKER_COLOR, MARKER_FALLBACK, MARKER_RADIUS } from "./replayMarks";

// 市场卡 01 复盘的「K 线」视图(图表化 V8,2026-11-13)。数据在 /api/market/[cid]/kline
// (lib/marketKline.ts,只读本站存的行情快照、小时线、日线和大单流向,零上游),所以和 04、09
// 段一样打开就读,不用像价格曲线那样点一下。四格上下排、共用一条时间轴和一条悬停竖条
// (TimePanes):
//   - 第一个结果的价格蜡烛(涨绿跌红,美分);
//   - 每一根的成交(灰柱);
//   - 大单净流入第一个结果(以 0 为轴的正负柱,门槛可选 $2k / $10k / $50k;5 分钟线没有,
//     大单按小时汇总);
//   - 未平仓量(线;成交前 500 的市场每小时一读,别的市场用每天 UTC 0 点后那一读);
//   - 分歧轨迹(聪明钱押第一个结果的占比,50% 一条虚线)和聪明钱持仓(两边的市值),和价格
//     曲线下面那两条窄带同一份读数(lib/replayOverlay.ts),这段时间没有就不画这一格。
// 蜡烛上叠本站告警和拆单累计过档(颜色、半径和价格曲线那边一样,./replayMarks),UMA 结算
// 进度变化是一条竖虚线。大单和聪明钱默认按合单画(拆单聚合 S19):一张合单一个点,大小按合计,
// 多笔的提示框里多一句笔数、均价和时长(./orderMarks);开关在 01 段顶上,和价格曲线共用。5 分钟 / 1 小时 / 1 天是这一块自己的状态,不进地址栏。窄屏一根蜡烛
// 不到 4 像素时只画最近的几根。图模型在 ./klineView.ts(有测试)。只是展示,不进信号与战绩。

const REFRESH_MS = 5 * 60_000;
/** 价格差不到 0.5¢ 算持平(全站同一个死区)。 */
const FLAT_CENTS = 0.005;
/** 净流入四舍五入到整美元以后是 0 算持平。 */
const FLAT_USD = 0.5;

type T = ReturnType<typeof useLang>["t"];

/** 一份 K 线数据的键:粒度 × 标记画法。 */
const dataKey = (iv: KlineInterval, mk: MarkerMode): string => `${iv}:${mk}`;

/**
 * 三种粒度、两种标记画法的数据各拉各的、各留一份;选中的那种每 5 分钟重拉一次(标签页在后台时
 * 不拉)。markers 为 null = 画法还没从本机读出来,先不拉(免得按默认白拉一次)。
 */
export function useMarketKline(
  conditionId: string,
  markers: MarkerMode | null,
) {
  const [interval, pick] = useState<KlineInterval>(KLINE_DEFAULT_INTERVAL);
  const [data, setData] = useState<Partial<Record<string, MarketKline>>>({});
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);

  const load = useCallback(
    async (iv: KlineInterval, mk: MarkerMode) => {
      const mine = ++seq.current;
      try {
        // 逐笔是接口的默认,不带参数(请求和改动之前一样)。
        const qs = mk === DEFAULT_MARKER_MODE ? "" : `&${MARKERS_PARAM}=${mk}`;
        const res = await fetch(
          `/api/market/${conditionId}/kline?interval=${iv}${qs}`,
        );
        const j = (await res.json()) as MarketKline & { error?: string };
        if (!res.ok || j.error)
          throw new Error(j.error ?? `HTTP ${res.status}`);
        setData((d) => ({ ...d, [dataKey(iv, mk)]: j }));
        if (mine === seq.current) setError(null);
      } catch (e) {
        // 留着上一份,只把错误挂出来。
        if (mine === seq.current)
          setError(e instanceof Error ? e.message : String(e));
      }
    },
    [conditionId],
  );

  useEffect(() => {
    if (markers == null) return;
    void load(interval, markers);
    const id = setInterval(() => {
      if (!document.hidden) void load(interval, markers);
    }, REFRESH_MS);
    return () => clearInterval(id);
  }, [load, interval, markers]);

  // 刚换了画法、这一种还没拉到:先接着画另一种(只差蜡烛上的点),不整块闪成「加载中」。
  const k =
    markers == null
      ? null
      : (data[dataKey(interval, markers)] ??
        MARKER_MODES.map((mk) => data[dataKey(interval, mk)]).find(Boolean) ??
        null);
  const any = k ?? Object.values(data)[0] ?? null;
  return {
    interval,
    pick,
    k,
    /** none = 没进过行情快照;还没拉到是 null。 */
    status: any?.status ?? null,
    error,
    retry: () => {
      if (markers != null) void load(interval, markers);
    },
  };
}

export type MarketKlineState = ReturnType<typeof useMarketKline>;

function intervalLabel(iv: KlineInterval, t: T): string {
  if (iv === "5m") return t("5 分钟");
  if (iv === "1h") return t("1 小时");
  return t("1 天");
}

const tierLabel = (k: number): string => `≥ ${usdShort(KLINE_FLOW_TIERS[k])}`;

/** 0–1 的价格 → 美分(一位小数),和蜡烛同单位。 */
const toCents = (p: number): number => Math.round(p * 1000) / 10;

/** 图例里标记的顺序(和价格曲线那边一样,拆单在最后)。 */
const MARK_TYPES = ["large", "smart", "consensus", "cohort", "accum"] as const;

function markLabel(type: string, t: T): string {
  if (type === "large") return t("大单");
  if (type === "smart") return t("聪明钱");
  if (type === "consensus") return t("共识");
  if (type === "cohort") return t("同批新钱包");
  if (type === "accum") return t("拆单累计");
  return type;
}

/** UMA 竖虚线:被质疑、投票中是琥珀,提议和结算是灰。 */
const umaWarn = (u: KlineUma): boolean =>
  u.phase === "challenged" || u.phase === "disputed";

/** 提示框里一行告警的值:买 / 卖哪一边、多少钱(现切的多笔组合计是下限,带「≥」)。 */
function markText(mk: ReplayMarker, t: T): string {
  const verb =
    mk.type === "accum"
      ? t("累计买入")
      : mk.side === "BUY"
        ? t("买入")
        : t("卖出");
  const usd = orderMarkLower(mk) ? `≥ ${usdShort(mk.usd)}` : usdShort(mk.usd);
  return [verb, mk.outcome, usd].filter(Boolean).join(" ");
}

export function KlineView({
  kl,
  locale,
}: {
  kl: MarketKlineState;
  locale: string;
}) {
  const { t } = useLang();
  const [tier, setTier] = useState(KLINE_DEFAULT_TIER);
  const [box, width] = useElementWidth();
  const { k, interval } = kl;
  // 图在 .lag-chart 里,左右各留 var(--s-4)。
  const maxBars = maxBarsFor(width == null ? null : width - 32);
  const m = useMemo(
    () => (k && k.status === "ok" ? klineModel(k, tier, maxBars) : null),
    [k, tier, maxBars],
  );

  const hasFlow = interval !== "5m" && k?.flowSince != null;
  const tools = (
    <div className="kline-tools">
      <Segmented<KlineInterval>
        ariaLabel={t("K 线粒度")}
        options={KLINE_INTERVALS.map((v) => ({
          value: v,
          label: intervalLabel(v, t),
        }))}
        value={interval}
        onChange={kl.pick}
      />
      {hasFlow ? (
        <Segmented<number>
          ariaLabel={t("大单门槛")}
          options={KLINE_FLOW_TIERS.map((_, i) => ({
            value: i,
            label: tierLabel(i),
          }))}
          value={tier}
          onChange={setTier}
        />
      ) : null}
    </div>
  );

  if (!m || !k) {
    return (
      <div ref={box}>
        {tools}
        <div className="ds-empty" style={{ border: 0, borderRadius: 0 }}>
          {kl.error ? (
            <InlineLoadError error={kl.error} center onRetry={kl.retry} />
          ) : (
            t("加载中…")
          )}
        </div>
      </div>
    );
  }

  const o0 = k.outcome0 ?? t("第一个结果");
  // 这一份是按合单画的(看数据,不看开关:刚切换、新的一份还没到时画的还是上一种)。
  const rule = k.orderRule ?? null;
  const orderSized =
    rule != null &&
    m.marks.some((mk) => mk.fills != null && mk.type !== "accum");
  const o1 = k.outcome1 ?? t("第二个结果");
  const read = m.slots.some((s) => s.bar.n > 0);
  const hasOi = m.oi.some((p) => p != null);
  const ov = k.overlay;

  const thisYear = new Date((k.asOf ?? 0) * 1000).getFullYear();
  const shortDate = (sec: number, utc = false): string =>
    new Date(sec * 1000).toLocaleDateString(locale, {
      month: "numeric",
      day: "numeric",
      ...(utc ? { timeZone: "UTC" } : {}),
    });
  const hourText = (sec: number): string =>
    new Date(sec * 1000).toLocaleTimeString(locale, {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  const dayText = (sec: number): string => {
    const dt = new Date(sec * 1000);
    return dt.toLocaleDateString(locale, {
      ...(dt.getUTCFullYear() !== thisYear ? { year: "numeric" } : {}),
      month: "numeric",
      day: "numeric",
      weekday: "short",
      timeZone: "UTC",
    });
  };
  const head = (s: KlineSlot): string => {
    const span =
      interval === "1d"
        ? `${dayText(s.t0)} UTC`
        : `${shortDate(s.t0)} ${hourText(s.t0)}–${hourText(s.t1)}`;
    return s.running ? t("{head}（还没走完）", { head: span }) : span;
  };
  const umaText = (u: KlineUma): string => {
    const side =
      u.verdict === 0
        ? o0
        : u.verdict === 1
          ? o1
          : u.verdict === "split"
            ? t("五五开")
            : null;
    if (u.phase === "proposed")
      return side
        ? t("有人提议了 {o}，进挑战期", { o: side })
        : t("有人提议了结果，进挑战期");
    if (u.phase === "challenged") return t("被质疑 · 等重新提议");
    if (u.phase === "disputed") return t("UMA 投票中");
    return side ? t("结算为 {o}", { o: side }) : t("已结算");
  };

  const tierText = tierLabel(tier);
  const panes: TimePane[] = [
    {
      kind: "candles",
      h: 200,
      hNarrow: 150,
      label: t("{o} 的价格", { o: o0 }),
      axis: (v) => `${+v.toFixed(1)}¢`,
      candles: m.candles,
      max: 100,
      // 按合单画时大的先画,挨得近的小点压在上面。
      marks: markDrawOrder(m.marks).map((mk) => ({
        t: mk.ts,
        v: toCents(mk.price),
        color: MARKER_COLOR[mk.type] ?? MARKER_FALLBACK,
        r: markRadius(mk),
      })),
      flags: m.uma.map((u) => ({
        t: u.ts,
        color: umaWarn(u) ? "var(--ww-warn)" : "var(--ww-text-muted)",
      })),
    },
    {
      kind: "bars",
      h: 56,
      hNarrow: 44,
      label:
        interval === "5m"
          ? t("每 5 分钟成交")
          : interval === "1h"
            ? t("每小时成交")
            : t("每天成交"),
      axis: usdShort,
      values: m.vol,
    },
    ...(m.net && hasFlow
      ? [
          {
            kind: "diverging" as const,
            h: 64,
            hNarrow: 48,
            label: t("大单净流入 {o}（{tier}）", { o: o0, tier: tierText }),
            axis: signedUsdShort,
            values: m.net,
          },
        ]
      : []),
    ...(hasOi
      ? [
          {
            kind: "line" as const,
            h: 64,
            hNarrow: 48,
            label: m.oiDaily ? t("未平仓量（每天一读）") : t("未平仓量"),
            axis: usdShort,
            series: [{ points: m.oi, fill: true, opacity: 0.75 }],
          },
        ]
      : []),
    ...(m.tilt
      ? [
          {
            kind: "line" as const,
            h: 56,
            hNarrow: 44,
            label: t("分歧轨迹：聪明钱押 {o} 的占比", { o: o0 }),
            axis: (v: number) => `${Math.round(v)}%`,
            series: [{ points: m.tilt, color: "var(--ww-link)" }],
            ref: 50,
            min: 0,
            max: 100,
          },
        ]
      : []),
    ...(m.holdings
      ? [
          {
            kind: "line" as const,
            h: 56,
            hNarrow: 44,
            label: t("聪明钱持仓（市值）"),
            axis: usdShort,
            series: [
              { points: m.holdings.curve, color: "var(--ww-text)" },
              {
                points: m.holdings.other,
                color: "var(--ww-text-muted)",
                dashed: true,
              },
            ],
          },
        ]
      : []),
  ];

  // 图例:蜡烛上有的那几类标记、UMA 竖线、持仓的两条线。分歧轨迹只有一条线,格子的小标就是名字。
  const legend: LegendItem[] = [];
  for (const type of MARK_TYPES) {
    if (!m.marks.some((mk) => mk.type === type)) continue;
    legend.push({
      label: markLabel(type, t),
      color: MARKER_COLOR[type],
      shape: "dot",
      size: MARKER_RADIUS[type] * 2,
    });
  }
  if (m.uma.some((u) => !umaWarn(u)))
    legend.push({
      label: t("UMA 提议 / 结算"),
      color: "var(--ww-text-muted)",
      shape: "vline",
    });
  if (m.uma.some(umaWarn))
    legend.push({
      label: t("UMA 被质疑 / 投票"),
      color: "var(--ww-warn)",
      shape: "vline",
    });
  if (m.holdings) {
    legend.push({
      label: t("聪明钱持仓 · {o}", { o: o0 }),
      color: "var(--ww-text)",
      shape: "line",
    });
    legend.push({
      label: t("聪明钱持仓 · {o}", { o: o1 }),
      color: "var(--ww-text-muted)",
      shape: "dashed",
    });
  }
  const lanes = [
    m.net && hasFlow ? t("、大单净流入") : "",
    hasOi ? t("、未平仓量") : "",
    m.tilt ? t("、分歧轨迹") : "",
    m.holdings ? t("、聪明钱持仓") : "",
  ].join("");
  /** 提示框里一根最多列几条告警。 */
  const TIP_MARKS = 3;

  /** 大单流向为什么没有。 */
  const flowWhy = (s: KlineSlot): string =>
    k.flowSince != null && s.t1 <= k.flowSince
      ? t("本站这时候还没开始记录")
      : t("没有读数");
  const flowLowerWhy = (s: KlineSlot): string | null => {
    const f = s.bar.flow;
    if (!f || !flowLower(f)) return null;
    if (interval === "1h")
      return s.running
        ? t("这一小时还没走完，是下限")
        : t("这一小时只读到一部分，是下限");
    return t("读全了 {r} / {n} 个小时，是下限", { r: f.whole, n: f.span });
  };

  const s = m.summary;
  const change = s.open != null && s.close != null ? s.close - s.open : null;
  const tickIdx = klineTicks(m, interval);
  const anyPartial = m.slots.some((x) => x.partial);
  const anyMissing = m.slots.some((x) => x.missing);

  return (
    <div ref={box}>
      {tools}
      {!read ? (
        <div className="ds-empty" style={{ border: 0, borderRadius: 0 }}>
          {interval === "5m"
            ? t(
                "这段时间没有 5 分钟快照：5 分钟读数只留 14 天，这个市场最后一次进快照更早。换小时线或日线看。",
              )
            : t("这段时间没有快照。")}
        </div>
      ) : (
        <>
          <div className="lag-summary">
            <span>
              {t("最新")} <b>{priceCents(s.close)}</b>
              {change != null ? (
                <>
                  {t("，这一段")}{" "}
                  <Toned
                    value={change}
                    dead={FLAT_CENTS}
                    text={centsChange(change)}
                  />
                </>
              ) : null}
            </span>
            <span>
              {t("这一段成交")}{" "}
              <b>
                {s.vol == null
                  ? DASH
                  : s.volLower
                    ? `≥ ${usdShort(s.vol)}`
                    : usdShort(s.vol)}
              </b>
            </span>
            {hasFlow ? (
              <span>
                {t("大单净流入（{tier}）", { tier: tierText })}{" "}
                {s.flowIn == null || s.flowOut == null ? (
                  <b>{DASH}</b>
                ) : (
                  <>
                    <Toned
                      value={s.flowIn - s.flowOut}
                      dead={FLAT_USD}
                      text={signedUsdShort(s.flowIn - s.flowOut)}
                    />{" "}
                    {t("（流入 {a} · 流出 {b}）", {
                      a: usdShort(s.flowIn),
                      b: usdShort(s.flowOut),
                    })}
                  </>
                )}
              </span>
            ) : null}
            {!k.live && k.asOf != null ? (
              <span style={{ color: "var(--ww-warn)" }}>
                {t("快照停在 {time}", {
                  time: `${shortDate(k.asOf)} ${hourText(k.asOf)}`,
                })}
              </span>
            ) : null}
          </div>
          <TimePanes
            from={m.from}
            to={m.to}
            slots={m.slots}
            panes={panes}
            ariaLabel={t(
              "K 线，{iv}一根：{o} 的价格、成交{lanes}{marks}。用左右方向键逐根查看。",
              {
                iv: intervalLabel(interval, t),
                o: o0,
                lanes,
                marks:
                  m.marks.length > 0 || m.uma.length > 0
                    ? t("，蜡烛上标着本站告警")
                    : "",
              },
            )}
            tipInside
            ticks={tickIdx ?? undefined}
            tickSteps={
              interval === "1d" ? [1, 2, 3, 5, 7, 14, 30] : [1, 2, 3, 6, 12, 24]
            }
            tickLabel={(i) => {
              const x = m.slots[i];
              if (interval === "1d") return shortDate(x.t0, true);
              if (interval === "1h" && tickIdx) return shortDate(x.t0);
              return hourText(x.t0);
            }}
            tip={(i) => {
              const x = m.slots[i];
              const b = x.bar;
              const f = b.flow ? flowAtTier(b.flow, tier) : null;
              const oi = m.oiDaily
                ? readingBefore(m.oi, x.t1, DAILY_GAP_SEC)
                : lastPointIn(m.oi, x.t0, x.t1);
              const tilt = m.tilt ? lastPointIn(m.tilt, x.t0, x.t1) : null;
              const hold = m.holdings
                ? {
                    a: readingBefore(m.holdings.curve, x.t1, DAILY_GAP_SEC),
                    b: readingBefore(m.holdings.other, x.t1, DAILY_GAP_SEC),
                  }
                : null;
              const here = m.marks.filter(
                (mk) => mk.ts >= x.t0 && mk.ts < x.t1,
              );
              const umaHere = m.uma.filter((u) => u.ts >= x.t0 && u.ts < x.t1);
              const lower = flowLowerWhy(x);
              const full = KLINE_FULL_READINGS[interval];
              const prevC = i > 0 ? m.slots[i - 1].bar.c : null;
              return (
                <>
                  <div className="lag-tip__value">{head(x)}</div>
                  {b.c == null ? null : interval === "5m" ? (
                    <>
                      <div className="tp-tip__row">
                        {t("价格")}
                        <b>{priceCents(b.c)}</b>
                      </div>
                      {prevC != null ? (
                        <div className="tp-tip__row">
                          {t("比上一次")}
                          <b>{centsChange(b.c - prevC)}</b>
                        </div>
                      ) : null}
                    </>
                  ) : (
                    <>
                      <div className="tp-tip__row">
                        {t("开 / 收")}
                        <b>
                          {priceCents(b.o)} / {priceCents(b.c)}
                        </b>
                      </div>
                      <div className="tp-tip__row">
                        {t("高 / 低")}
                        <b>
                          {priceCents(b.h)} / {priceCents(b.l)}
                        </b>
                      </div>
                      {b.o != null ? (
                        <div className="tp-tip__row">
                          {t("涨跌")}
                          <b>{centsChange(b.c - b.o)}</b>
                        </div>
                      ) : null}
                    </>
                  )}
                  <div className="tp-tip__row">
                    {t("成交")}
                    <b>
                      {b.vol != null
                        ? x.running
                          ? `≥ ${usdShort(b.vol)}`
                          : usdShort(b.vol)
                        : b.n > 0
                          ? t("前一根没拍到")
                          : t("没有读数")}
                    </b>
                  </div>
                  {hasFlow ? (
                    <>
                      <div className="tp-tip__row">
                        {t("大单净流入")}
                        <b>{f ? signedUsdShort(f.net) : flowWhy(x)}</b>
                      </div>
                      {f ? (
                        <div className="tp-tip__row">
                          {t("流入 / 流出")}
                          <b>
                            {usdShort(f.in)} / {usdShort(f.out)}
                          </b>
                        </div>
                      ) : null}
                    </>
                  ) : null}
                  {hasOi ? (
                    <div className="tp-tip__row">
                      {t("未平仓量")}
                      <b>{oi ? usdShort(oi.v) : DASH}</b>
                    </div>
                  ) : null}
                  {m.tilt ? (
                    <div className="tp-tip__row">
                      {t("分歧：押 {o}", { o: o0 })}
                      <b>{tilt ? `${Math.round(tilt.v)}%` : t("不在分歧里")}</b>
                    </div>
                  ) : null}
                  {hold ? (
                    <div className="tp-tip__row">
                      {t("聪明钱持仓 {a} / {b}", { a: o0, b: o1 })}
                      <b>
                        {hold.a ? usdShort(hold.a.v) : DASH} /{" "}
                        {hold.b ? usdShort(hold.b.v) : DASH}
                      </b>
                    </div>
                  ) : null}
                  {here.slice(-TIP_MARKS).map((mk, j) => {
                    // 多笔合单在它那一行下面多一句「4 笔 · 均价 57¢ · 42 秒」。
                    const line = orderMarkLine(mk, t);
                    return (
                      <Fragment key={`m${j}`}>
                        <div className="tp-tip__row">
                          <span className="kline-tip-key">
                            <span
                              className="kline-tip-dot"
                              style={{
                                background:
                                  MARKER_COLOR[mk.type] ?? MARKER_FALLBACK,
                              }}
                              aria-hidden
                            />
                            {markLabel(mk.type, t)}
                          </span>
                          <b>
                            {markText(mk, t)}
                            {mk.mappedFromOtherSide ? " ↔" : ""}
                          </b>
                        </div>
                        {line ? <div className="faint">{line}</div> : null}
                      </Fragment>
                    );
                  })}
                  {here.length > TIP_MARKS ? (
                    <div className="faint">
                      {t("还有 {n} 条更早的", { n: here.length - TIP_MARKS })}
                    </div>
                  ) : null}
                  {umaHere.map((u, j) => (
                    <div className="tp-tip__row" key={`u${j}`}>
                      {t("UMA 结算")}
                      <b>{umaText(u)}</b>
                    </div>
                  ))}
                  {lower ? <div className="faint">{lower}</div> : null}
                  {!x.running && x.partial ? (
                    <div className="faint">
                      {t("这一根只拍到 {n} / {full} 次快照", {
                        n: b.n,
                        full,
                      })}
                    </div>
                  ) : null}
                  {b.n === 0 ? (
                    <div className="faint">{t("这一根没有快照")}</div>
                  ) : null}
                </>
              );
            }}
          />
          {legend.length > 0 ? (
            <ChartLegend
              items={legend}
              note={
                orderSized
                  ? t("大单、聪明钱：一张合单一个点，大小按合计")
                  : null
              }
            />
          ) : null}
        </>
      )}
      <div className="note-strip" style={{ marginTop: "var(--s-3)" }}>
        <div>
          {t(
            "蜡烛是 {o} 一侧的价格，取自本站每 5 分钟一轮的行情快照：一根里第一次快照是开、最后一次是收，最高最低只在这些快照里取，两次快照之间的尖刺看不到。",
            { o: o0 },
          )}
          {interval === "5m"
            ? ` ${t("5 分钟线一根就一次快照，开是上一根的收。")}`
            : ""}
          {interval === "1d" ? ` ${t("日线按 UTC 0 点分日。")}` : ""}
        </div>
        <div>
          {t("成交是累计成交和前一根相减，前一根没拍到就不知道，不是 0。")}
          {hasFlow
            ? ` ${t(
                "大单净流入是单笔 {tier} 的主动成交里，买 {o0}、卖 {o1} 的减去卖 {o0}、买 {o1} 的，按整点小时汇总。",
                { tier: tierText, o0, o1 },
              )}`
            : interval === "5m"
              ? ` ${t("大单流向按小时汇总，5 分钟线没有这一格。")}`
              : ""}
        </div>
        {hasOi ? (
          <div>
            {m.oiDaily
              ? t(
                  "这个市场不在成交前 500，没有每小时的读数：未平仓量用的是每天 UTC 0 点后读的那一次，缺一天断开。",
                )
              : t("未平仓量每小时读一次，只读成交最大的 500 个市场。")}
            {k.negRisk || (m.oiDaily && ov?.oiNegRisk)
              ? ` ${t("这是负风险盘，读数跟着价格动，只看形状。")}`
              : ""}
          </div>
        ) : null}
        {m.marks.length > 0 || m.uma.length > 0 ? (
          <div>
            {m.marks.length > 0
              ? t(
                  "蜡烛上的点是本站在这个市场上发的告警和拆单累计过档，价格换到 {o} 一侧（另一侧按 1−p，提示框里带 ↔）。",
                  { o: o0 },
                )
              : ""}
            {m.uma.length > 0
              ? ` ${t(
                  "竖虚线是本站查到的 UMA 结算进度变化，时刻是查到的那一轮，不是链上的时刻；只跟踪持仓榜前列的市场。",
                )}`
              : ""}
          </div>
        ) : null}
        {orderSized && rule ? (
          <>
            <div>
              {t(
                "大单和聪明钱按合单画：一张合单一个点，画在首笔成交的时刻，价格是均价，点的大小按合计金额；多笔的悬停时多一句笔数、均价和时长。",
              )}
              {m.marks.some(orderMarkLower)
                ? ` ${t(
                    "引擎还没收单的成交（引擎上线之前、关着的时段、最新几笔）按本站告警现切，只看得到过门槛的成交，合计前带「≥」。",
                  )}`
                : ""}
            </div>
            {/* 口径标签单独一行(和鲸鱼动态按订单时一样),间隔读合单引擎的配置。 */}
            <div>{orderRuleLabel(rule.gapSec, t)}</div>
          </>
        ) : null}
        {ov && (m.tilt || m.holdings) ? (
          <div>
            {m.tilt
              ? t(
                  "分歧轨迹：两边都有聪明钱净买 ≥ {usd} 的时段里，近 {h} 小时单笔 ≥ {floor} 的成交中聪明钱按质量加权的净买押在 {o} 的占比，每 5 分钟一行，不在分歧里就断开，虚线是 50%；只留 {d} 天。",
                  {
                    usd: usdShort(ov.rules.tiltMinPerSideUsd),
                    h: ov.rules.tiltWindowSec / 3600,
                    floor: usdShort(ov.rules.tiltTradeFloorUsd),
                    o: o0,
                    d: ov.rules.tiltKeepDays,
                  },
                )
              : ""}
            {m.holdings
              ? ` ${t(
                  "聪明钱持仓是每天最后一张快照里 ≥ {n} 个池内钱包持有的那一边的市值，实线 {o0}、虚线 {o1}，缺一天断开。",
                  { n: ov.rules.holdingsMinWallets, o0, o1 },
                )}`
              : ""}
          </div>
        ) : null}
        {anyPartial || anyMissing || m.cropped > 0 ? (
          <div>
            {anyPartial
              ? t("浅色的蜡烛和柱是下限：那一根还没走完，或者快照不到一半。")
              : ""}
            {anyMissing ? ` ${t("灰底那一段没有快照：断开，不补 0。")}` : ""}
            {m.cropped > 0
              ? ` ${t("屏幕太窄，只画了最近 {n} 根。", { n: m.slots.length })}`
              : ""}
          </div>
        ) : null}
        <div>
          {t(
            "全是本站自己存的读数，打开就画，不打上游；只是展示，不进信号与战绩。",
          )}
        </div>
        {k.marksCapped ? (
          <div style={{ color: "var(--ww-warn)" }}>
            {t("告警和拆单太多，只标了最新的 {n} 条。", {
              n: k.marks.length,
            })}
          </div>
        ) : null}
        {k.overlay == null ? (
          <div style={{ color: "var(--ww-warn)" }}>
            {t(
              "叠层（分歧轨迹、持仓、每天一读的未平仓量）没读出来，这里没画。",
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
}

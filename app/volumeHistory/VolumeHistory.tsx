"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import type {
  VolumeDay,
  VolumeHistory,
  VolumeScope,
} from "../../lib/volumeHistoryRules";
import { FlowBars } from "../charts/FlowBars";
import { count, timesText, usdShort } from "../format";
import { Panel, PanelEmpty } from "../home/Panel";
import { useLang } from "../i18n";
import { InlineLoadError, Segmented } from "../ui";
import {
  defaultVolumeRange,
  VOLUME_TICK_STEPS,
  volumeBars,
  volumeDayStart,
  volumeRanges,
  volumeSummary,
  volumeWindow,
  type VolumeRange,
} from "./volumeView";

// 成交额历史(Coinglass 方向第三期 G13):每天单笔 ≥ $2k 的成交,一天一根柱,按单笔金额从下往上
// 分三档(≥ $50k、$10k–50k、$2k–10k)。全站的放在市场脉搏页,品类的放在品类页(都是 VolumePanel),
// 单个市场的是市场卡第 09 段(VolumeSection.tsx 套这里的 VolumeBody)。数据和口径在
// lib/volumeHistory.ts;切哪一档、合计和读法在 ./volumeView.ts(有测试)。
//
// 成交额没有涨跌,三档是灰的,越深单笔越大(DESIGN.md:没有方向的量是灰的)。柱图借资金流向页
// 的 FlowBars(单边、按截堆叠),悬停、点一下、方向键都能逐天读;那天的窗口没盖住全天的柱子
// 画浅一点(数是下限),没汇总的那天没有柱,提示框里写着不知道。

type T = (zh: string, params?: Record<string, string | number>) => string;

/** 从下往上:鲸鱼、中间、小单(和 volumeBars 的 stack 一一对应)。 */
const SEG_CLASSES = [
  "vol-seg vol-seg--whale",
  "vol-seg vol-seg--mid",
  "vol-seg vol-seg--small",
] as const;

export function rangeText(r: VolumeRange, t: T): string {
  if (r === 30) return t("近 30 天");
  if (r === 90) return t("近 90 天");
  return t("全部");
}

/** 拉一份成交额历史(打开就读,失败了给一颗重试)。 */
export function useVolumeHistory(url: string): {
  data: VolumeHistory | null;
  error: string | null;
  retry: () => void;
} {
  const [state, setState] = useState<{
    data: VolumeHistory | null;
    error: string | null;
  }>({ data: null, error: null });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setState({ data: null, error: null });
    fetch(url)
      .then(async (res) => {
        const json = (await res.json()) as VolumeHistory & { error?: string };
        if (!active) return;
        if (!res.ok || json.error) {
          setState({ data: null, error: json.error ?? `HTTP ${res.status}` });
        } else {
          setState({ data: json, error: null });
        }
      })
      .catch((e) => {
        if (active) {
          setState({
            data: null,
            error: e instanceof Error ? e.message : String(e),
          });
        }
      });
    return () => {
      active = false;
    };
  }, [url, attempt]);
  return { ...state, retry: () => setAttempt((n) => n + 1) };
}

/** 看哪一档:没点过就跟着默认走(./volumeView.ts),点过就是点的那一档。 */
export function useVolumeRange(h: VolumeHistory | null): {
  ranges: VolumeRange[];
  range: VolumeRange;
  setRange: (r: VolumeRange) => void;
} {
  const [picked, setPicked] = useState<VolumeRange | null>(null);
  const ranges = h ? volumeRanges(h) : [];
  const fallback = h ? defaultVolumeRange(h) : "all";
  const range = picked != null && ranges.includes(picked) ? picked : fallback;
  return { ranges, range, setRange: setPicked };
}

export function VolumeRangeSwitch({
  ranges,
  range,
  onChange,
}: {
  ranges: readonly VolumeRange[];
  range: VolumeRange;
  onChange: (r: VolumeRange) => void;
}) {
  const { t } = useLang();
  if (ranges.length <= 1) return null;
  return (
    <Segmented<VolumeRange>
      ariaLabel={t("成交额历史看多久")}
      options={ranges.map((r) => ({ label: rangeText(r, t), value: r }))}
      value={range}
      onChange={onChange}
    />
  );
}

/** 口径的几段话(面板的「口径」标签里一段一个 <p>,市场卡那一段的卡底一段一行)。 */
export function volumeCaveatLines(scope: VolumeScope, t: T): string[] {
  return [
    t(
      "每天 UTC 0 点过后，本站把前一天全天单笔 $2,000 以上的成交读一遍，按市场汇总（市场脉搏页用的是同一份）。一根柱是一天，按单笔金额从下往上分三档：≥$50k（鲸鱼）、$10k–50k、$2k–10k（小单）。单笔 $2,000 以下的成交不在这个窗口里，所以这不是全部成交。",
    ),
    ...(scope === "category"
      ? [
          t(
            "品类跟着事件走，和品类页一样：事件还没查到品类的市场不算进任何品类。5 分钟、15 分钟涨跌盘照算，提示框里单列一行。",
          ),
        ]
      : scope === "site"
        ? [t("5 分钟、15 分钟涨跌盘照算，提示框里单列一行。")]
        : []),
    t(
      "那天的窗口没盖住全天（往回翻到了页数上限）的柱子画浅一点，数是下限；引擎停过、那天没汇总的没有柱，提示框里写着不知道。只是展示，不进信号与战绩。",
    ),
  ];
}

export function VolumeCaveat({ scope }: { scope: VolumeScope }) {
  const { t } = useLang();
  return (
    <>
      {volumeCaveatLines(scope, t).map((line) => (
        <p key={line}>{line}</p>
      ))}
    </>
  );
}

/** 这一档缺了什么(卡底那一条):没汇总的天、是下限的天;单个市场还有从哪天画起。 */
export function volumeNote(
  h: VolumeHistory,
  range: VolumeRange,
  t: T,
): string[] {
  const s = volumeSummary(volumeWindow(h, range));
  const out: string[] = [];
  if (s.missing > 0) {
    out.push(
      t("{n} 天没有汇总（引擎停过），没有柱，合计是下限。", { n: s.missing }),
    );
  }
  if (s.partial > 0) {
    out.push(
      t("{n} 天的窗口没盖住全天，柱子画浅了，数是下限。", { n: s.partial }),
    );
  }
  if (h.scope === "market" && range === "all" && h.days.length > 0) {
    out.push(
      h.days[0].day === h.first
        ? t("本站从 {d} 起每天汇总，这个市场那天就有单笔 ≥$2k 的成交了。", {
            d: h.days[0].day,
          })
        : t("从这个市场第一次有单笔 ≥$2k 成交的那天（{d}）画起。", {
            d: h.days[0].day,
          }),
    );
  }
  return out;
}

function TierLine({
  kind,
  label,
  v,
  total,
}: {
  kind: "whale" | "mid" | "small";
  label: string;
  v: number | null;
  total: number;
}) {
  const { t } = useLang();
  const share = v != null && total > 0 ? Math.round((v / total) * 100) : null;
  return (
    <div className="vol-tip__tier">
      <span className={`vol-swatch vol-swatch--${kind}`} aria-hidden />
      <span>{label}</span>
      <b>
        {usdShort(v)}
        {share != null ? t("（{p}）", { p: `${share}%` }) : ""}
      </b>
    </div>
  );
}

/** 摘要、图例、柱图。外面套面板(VolumePanel)还是市场卡的一段(VolumeSection.tsx)由调用方定。 */
export function VolumeBody({
  h,
  range,
  title,
  locale,
}: {
  h: VolumeHistory;
  range: VolumeRange;
  /** 这张图叫什么(读屏用)。 */
  title: string;
  locale: string;
}) {
  const { t } = useLang();
  const days = useMemo(() => volumeWindow(h, range), [h, range]);
  const s = useMemo(() => volumeSummary(days), [days]);
  const bars = useMemo(() => volumeBars(days), [days]);
  const market = h.scope === "market";

  const lastYear = h.last ? Number(h.last.slice(0, 4)) : null;
  const dateText = (day: string): string => {
    const d = new Date(volumeDayStart(day) * 1000);
    return d.toLocaleDateString(locale, {
      ...(d.getUTCFullYear() !== lastYear ? { year: "numeric" } : {}),
      month: "numeric",
      day: "numeric",
      weekday: "short",
      timeZone: "UTC",
    });
  };
  const shortDate = (sec: number): string =>
    new Date(sec * 1000).toLocaleDateString(locale, {
      month: "numeric",
      day: "numeric",
      timeZone: "UTC",
    });
  const lower = s.missing > 0 || s.partial > 0;
  const ge = (d: VolumeDay): string => (d.partial ? "≥ " : "");

  const tip = (i: number): ReactNode => {
    const d = days[i];
    const head = (
      <div className="lag-tip__value">
        {t("{date}（UTC）", { date: dateText(d.day) })}
      </div>
    );
    if (d.usd == null) {
      return (
        <>
          {head}
          <div className="ds-hint">
            {t("这一天没有汇总（引擎停过），不知道")}
          </div>
        </>
      );
    }
    if (d.usd === 0) {
      return (
        <>
          {head}
          <div className="ds-hint">{t("这一天没有单笔 ≥$2k 的成交")}</div>
        </>
      );
    }
    return (
      <>
        {head}
        <div className="lag-tip__value">
          {t("单笔 ≥$2k：{v}", { v: ge(d) + usdShort(d.usd) })}
        </div>
        <TierLine kind="whale" label="≥$50k" v={d.whale} total={d.usd} />
        <TierLine kind="mid" label="$10k–50k" v={d.mid} total={d.usd} />
        <TierLine kind="small" label="$2k–10k" v={d.small} total={d.usd} />
        <div className="ds-hint">
          {market
            ? t("{n} 笔 · {w} 个钱包", {
                n: count(d.fills),
                w: count(d.wallets),
              })
            : t("{n} 笔 · {m} 个市场", {
                n: count(d.fills),
                m: count(d.markets),
              })}
        </div>
        {market && d.maxFill != null ? (
          <div className="ds-hint">
            {t("单笔最大 {v}", { v: usdShort(d.maxFill) })}
          </div>
        ) : null}
        {!market && (d.short ?? 0) > 0 ? (
          <div className="ds-hint">
            {t("其中 5 / 15 分钟涨跌盘 {v}", { v: usdShort(d.short) })}
          </div>
        ) : null}
        {d.partial ? (
          <div className="ds-hint">{t("那天的窗口没盖住全天：数是下限")}</div>
        ) : null}
      </>
    );
  };

  return (
    <>
      <div className="lag-summary">
        <span>
          {t("{range}单笔 ≥$2k 的成交", { range: rangeText(range, t) })}{" "}
          <b>{(lower ? "≥ " : "") + usdShort(s.usd)}</b>
        </span>
        {market ? (
          <span>
            {t("有成交的天")} <b>{count(s.active)}</b>
          </span>
        ) : (
          <span>
            {t("日均")} <b>{usdShort(s.avg)}</b>
          </span>
        )}
        {s.whaleShare != null ? (
          <span>
            {t("≥$50k 占")} <b>{`${Math.round(s.whaleShare * 100)}%`}</b>
          </span>
        ) : null}
        {s.latest != null && s.latestVsWeek != null ? (
          <span>
            {t("最近一天 {date}", {
              date: shortDate(volumeDayStart(s.latest.day)),
            })}{" "}
            <b>{ge(s.latest) + usdShort(s.latest.usd)}</b>
            {t("（前 7 天日均的 {x}）", { x: timesText(s.latestVsWeek) })}
          </span>
        ) : null}
      </div>
      <div className="vol-legend" aria-hidden>
        <span>
          <span className="vol-swatch vol-swatch--whale" />
          {t("≥$50k（鲸鱼）")}
        </span>
        <span>
          <span className="vol-swatch vol-swatch--mid" />
          $10k–50k
        </span>
        <span>
          <span className="vol-swatch vol-swatch--small" />
          {t("$2k–10k（小单）")}
        </span>
      </div>
      <div className="vol-chart">
        <FlowBars
          from={bars.from}
          to={bars.to}
          periods={bars.periods}
          oneSided
          stackClasses={SEG_CLASSES}
          ariaLabel={t(
            "{title}，{range}：单笔 ≥$2k 的成交 {v}。用左右方向键逐天查看。",
            {
              title,
              range: rangeText(range, t),
              v: (lower ? "≥ " : "") + usdShort(s.usd),
            },
          )}
          axis={usdShort}
          tickSteps={VOLUME_TICK_STEPS}
          tickLabel={(i) => shortDate(bars.periods[i].t0)}
          tip={tip}
        />
      </div>
    </>
  );
}

/** 全站(市场脉搏页)、品类(品类页)的那一块:面板,标题条右边是看多久。 */
export function VolumePanel({
  url,
  scope,
  title,
  locale,
}: {
  url: string;
  scope: "site" | "category";
  title: string;
  locale: string;
}) {
  const { t } = useLang();
  const { data: h, error, retry } = useVolumeHistory(url);
  const { ranges, range, setRange } = useVolumeRange(h);
  const notes = h && h.days.length > 0 ? volumeNote(h, range, t) : [];
  return (
    <div className="vol-panel">
      <Panel
        actions
        title={title}
        caveat={<VolumeCaveat scope={scope} />}
        tools={
          h && h.days.length > 0 ? (
            <VolumeRangeSwitch
              ranges={ranges}
              range={range}
              onChange={setRange}
            />
          ) : undefined
        }
        note={
          notes.length > 0 ? (
            <>
              {notes.map((n) => (
                <div key={n}>{n}</div>
              ))}
            </>
          ) : undefined
        }
      >
        {error != null ? (
          <PanelEmpty>
            <InlineLoadError error={error} center onRetry={retry} />
          </PanelEmpty>
        ) : h == null ? (
          <PanelEmpty>{t("加载中…")}</PanelEmpty>
        ) : h.days.length === 0 ? (
          <PanelEmpty>
            {h.first == null
              ? t(
                  "还没有汇总：引擎每天 UTC 0 点过后汇总前一天，部署后的第二天起这里就有柱。",
                )
              : t("从 {d} 起的每日汇总里，这个品类还没有单笔 ≥$2k 的成交。", {
                  d: h.first,
                })}
          </PanelEmpty>
        ) : (
          <VolumeBody h={h} range={range} title={title} locale={locale} />
        )}
      </Panel>
    </div>
  );
}

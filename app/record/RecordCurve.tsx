"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { RecordHistory } from "../../lib/recordHistory";
import { MIN_RECORD_SAMPLE } from "../../lib/signalRecord";
import { strategyEn } from "../../lib/xComposer";
import { RateBars, type RateBarGroup } from "../charts/RateBars";
import { TimePanes, type TimePane } from "../charts/TimePanes";
import { count, DASH, signedUsdShort } from "../format";
import { Panel } from "../home/Panel";
import { useLang } from "../i18n";
import { InlineLoadError, Segmented } from "../ui";
import {
  curveModel,
  curveMonths,
  curveTicks,
  type CurveRange,
} from "./recordCurveView";

// /record 顶上的战绩曲线(图表化 V28,2026-11-13)。数据在 /api/record/history
// (lib/recordHistory.ts),图模型在 ./recordCurveView.ts(有测试)。
//
// 上面一档一条线:这段时间里累计的等额纸面盈亏(每条信号 $100)。左边(窄屏在上面)是图例兼
// 挑选:点一档把它的线挑出来,下面的月度命中率换成这一档。下面每个结算月一根灰条(命中率),
// 短竖线是同一批信号按入场价算出来的市场预期。各档分开,没有合计。只是展示。

const pctText = (v: number | null): string =>
  v == null ? DASH : `${Math.round(v * 100)}%`;

export function RecordCurve() {
  const { t, lang } = useLang();
  const locale = lang === "en" ? "en-US" : "zh-CN";
  const [h, setH] = useState<RecordHistory | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [range, setRange] = useState<CurveRange>("90d");
  const [pick, setPick] = useState<number | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/record/history");
      const j = (await res.json()) as RecordHistory & { error?: string };
      if (!res.ok || j.error) throw new Error(j.error ?? `HTTP ${res.status}`);
      setH(j);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  // 策略名是中文库值;英文下换成推送里同一套英文档名(strategyEn),图例、
  // 曲线末端标签、月度命中率标题都从 m.lines 取名,在这一处换掉即可。
  const m = useMemo(() => {
    if (!h) return null;
    const named =
      lang === "en"
        ? {
            ...h,
            lines: h.lines.map((l) => ({ ...l, name: strategyEn(l.name) })),
          }
        : h;
    return curveModel(named, range, h.updatedAt);
  }, [h, range, lang]);
  const months = useMemo(
    () => (h && m ? curveMonths(h, pick, m, h.updatedAt) : []),
    [h, m, pick],
  );

  // 一档都没有(还没公开发过信号):页面自己写空态,这块不出。
  if (h && h.lines.length === 0) return null;

  const title = t("每档累计纸面盈亏");
  const tools = (
    <Segmented<CurveRange>
      ariaLabel={t("时间范围")}
      value={range}
      onChange={setRange}
      options={[
        { value: "90d", label: t("近 90 天") },
        { value: "all", label: t("全部") },
      ]}
    />
  );
  const caveat = (
    <>
      <p>
        {t(
          "只算经信号通道公开发出过、已经结算的信号，和下面各档的卡片同一个准入。每条信号按 $100 算：盈亏 = 纸面盈亏 ÷ 开仓金额 × $100。各档开仓金额不一样，这样线的形状只看信号本身；所以它和卡片里按纸面金额加起来的「纸面盈亏」不是一个数。不含真实执行成本。",
        )}
      </p>
      <p>
        {t(
          "线只在有信号结算的那天动（按结算那天，UTC）；近 90 天从左边的 0 起算，看的是这 90 天里挣了多少。条数最多的 4 档有颜色，其余灰。",
        )}
      </p>
      <p>
        {t(
          "下面是挑中那一档每个结算月的命中率：结算的信号里中了几条（平局不算）。短竖线是同一批信号按入场价算出来市场预期该中几成（基准），过了基准才算比市场看得准；落在基准附近说明和市场差不多。不到 {n} 条的月份和还没过完的本月画浅。",
          { n: MIN_RECORD_SAMPLE },
        )}
      </p>
      <p>
        {t(
          "各档分开看，没有合计：同一市场常被多档重叠开仓，战绩不可跨档相加。只是展示，不是投资建议。",
        )}
      </p>
    </>
  );

  if (!h || !m) {
    return (
      <Panel title={title} caveat={caveat} tools={tools}>
        <div className="ds-empty" style={{ border: 0, borderRadius: 0 }}>
          {error ? (
            <InlineLoadError error={error} center onRetry={() => void load()} />
          ) : (
            t("加载中…")
          )}
        </div>
      </Panel>
    );
  }

  const dateText = (sec: number): string =>
    new Date(sec * 1000).toLocaleDateString(locale, {
      month: "numeric",
      day: "numeric",
      timeZone: "UTC",
    });
  const monthText = (sec: number): string =>
    new Date(sec * 1000).toLocaleDateString(locale, {
      year: "numeric",
      month: "short",
      timeZone: "UTC",
    });
  const picked = m.lines.find((l) => l.id === pick) ?? null;
  const shownId = picked?.id ?? m.lines[0]?.id;
  const shownName = m.lines.find((l) => l.id === shownId)?.name ?? "";

  const panes: TimePane[] = [
    {
      kind: "line",
      h: 240,
      hNarrow: 180,
      label: t("累计纸面盈亏（每条 $100）"),
      axis: (v) => signedUsdShort(v),
      ref: 0,
      // 灰的先画,挑出来的最后画(在最上面)。
      series: [...m.lines]
        .map((l, i) => ({ l, i }))
        .sort(
          (a, b) =>
            Number(a.l.colored) - Number(b.l.colored) ||
            Number(a.l.id === pick) - Number(b.l.id === pick) ||
            b.i - a.i,
        )
        .map(({ l }) => ({
          points: l.points,
          color: l.color,
          label: l.colored ? `${l.name} ${signedUsdShort(l.total)}` : undefined,
          width: picked && l.id === pick ? 2.5 : l.colored ? 2 : 1.5,
          opacity: picked ? (l.id === pick ? 1 : 0.25) : l.colored ? 1 : 0.8,
        })),
    },
  ];

  const groups: RateBarGroup[] = months.map((x) => ({
    key: x.month,
    label: monthText(x.from),
    sub: x.partial ? t("还没过完") : x.small ? t("样本不足") : undefined,
    bars: [
      {
        key: "rate",
        value: x.rate,
        mark: x.bench,
        shade: 3,
        faded: x.partial || x.small,
        text: t("{rate} · 基准 {bench} · {n} 条", {
          rate: pctText(x.rate),
          bench: pctText(x.bench),
          n: count(x.settled),
        }),
        sr: t("{month}：命中率 {rate}，基准 {bench}，{n} 条", {
          month: monthText(x.from),
          rate: pctText(x.rate),
          bench: pctText(x.bench),
          n: count(x.settled),
        }),
      },
    ],
  }));

  const tickIdx = curveTicks(m);

  return (
    <Panel
      actions
      title={title}
      caveat={caveat}
      tools={tools}
      className="rec-curve"
      note={
        <>
          <div>
            {t("每条信号按 $100 算，不含真实执行成本；各档分开，不可相加。")}
          </div>
          {h.skipped > 0 ? (
            <div>
              {t("有 {n} 条已结算的信号缺纸面盈亏或开仓金额，没画进线里。", {
                n: count(h.skipped),
              })}
            </div>
          ) : null}
        </>
      }
    >
      <div className="ev-trend rec-curve__top">
        <ol className="ev-trend__list" aria-label={t("各档这段时间的累计")}>
          {m.lines.map((l) => {
            const on = pick === l.id;
            return (
              <li key={l.id}>
                <button
                  type="button"
                  className="ev-trend__row rec-curve__row"
                  aria-pressed={on}
                  data-dim={picked && !on ? "1" : undefined}
                  onClick={() => setPick(on ? null : l.id)}
                  title={t(
                    "点一下把这一档挑出来，下面换成它的每月命中率；再点一下还原",
                  )}
                >
                  <span
                    className="ev-trend__sw"
                    style={{ background: l.color }}
                    aria-hidden
                  />
                  <span className="ev-trend__name">{l.name}</span>
                  <span className="ev-trend__price">
                    {l.signals > 0 ? signedUsdShort(l.total) : DASH}
                  </span>
                  <span className="ev-trend__chg muted">
                    {t("{n} 条信号", { n: count(l.signals) })}
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
        <div className="ev-trend__chart lag-chart">
          {m.any ? (
            <TimePanes
              from={m.from}
              to={m.to}
              slots={m.slots}
              panes={panes}
              padL={56}
              tipInside
              ariaLabel={t(
                "各档已结算信号的累计纸面盈亏，每条按 $100 算，一天一格。用左右方向键逐天查看。",
              )}
              ticks={tickIdx ?? undefined}
              tickSteps={[7, 14, 30, 60]}
              tickLabel={(i) => dateText(m.slots[i].t0)}
              tip={(i) => {
                const s = m.slots[i];
                return (
                  <>
                    <div className="lag-tip__value">
                      {dateText(s.t0)}
                      {s.partial ? ` ${t("（今天还没过完）")}` : ""}
                    </div>
                    {m.lines.map((l) => (
                      <div className="tp-tip__row" key={l.id}>
                        <span className="ev-trend__tipname">
                          <span
                            className="ev-trend__sw"
                            style={{ background: l.color }}
                            aria-hidden
                          />
                          {l.name}
                          {l.n[i] > 0 ? (
                            <span className="muted">
                              {t("（当天结算 {n} 条）", { n: l.n[i] })}
                            </span>
                          ) : null}
                        </span>
                        <b>{signedUsdShort(l.cum[i])}</b>
                      </div>
                    ))}
                  </>
                );
              }}
            />
          ) : (
            <div className="ds-empty" style={{ border: 0, borderRadius: 0 }}>
              {range === "90d"
                ? t("近 90 天没有已结算的公开信号，切到「全部」看更早的。")
                : t("还没有已结算的公开信号。")}
            </div>
          )}
        </div>
      </div>
      <div className="rec-curve__months">
        <div className="rec-curve__head">
          {t("{name} · 每月命中率", { name: shownName })}
          <span className="muted">{t("短竖线 = 基准（市场预期）")}</span>
        </div>
        {groups.length > 0 ? (
          <RateBars
            groups={groups}
            ariaLabel={t("{name}每个结算月的命中率和基准", {
              name: shownName,
            })}
          />
        ) : (
          <div className="ds-empty" style={{ border: 0, borderRadius: 0 }}>
            {t("这一档在这段时间里没有能评的结算。")}
          </div>
        )}
      </div>
    </Panel>
  );
}

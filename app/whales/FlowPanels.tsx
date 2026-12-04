"use client";

import { useMemo, useState, type CSSProperties } from "react";
import type { FlowBasis } from "../../lib/flowBasisRules";
import type { FilterMinUsd, FilterWindow } from "../../lib/siteFilterRules";
import type { WhaleFlow } from "../../lib/whaleFlow";
import { count, usdShort } from "../format";
import { HeatGrid, type HeatGridLine } from "../heatmap/HeatGrid";
import { flowBasisLabel, flowBasisOptions } from "../orderRowView";
import { floorIndex, gridInk } from "../heatmap/heatmapView";
import { Panel, PanelEmpty } from "../home/Panel";
import { useLang } from "../i18n";
import { Segmented } from "../ui";
import {
  browserSlot,
  DEFAULT_WEEK_SPAN,
  spanHours,
  tierTable,
  WEEK_HOUR_LABELS,
  weekGrid,
  type WeekSpan,
} from "./whaleFlowView";

// 鲸鱼排行页上的两块大单面板(Coinglass 方向第三期 ⑥b,2026-11-11):
//   - 大单金额分档(G22):全局筛选的时间窗里,单笔 $2K–10K 到 ≥ $1M 五档各几笔、多少钱。
//   - 鲸鱼时段热力(G9):一周 7 天 × 24 个钟点,每一格是这个钟点的大单金额(单笔不小于
//     全局筛选的最小金额),按访客自己的时区折。
// 数来自 /api/whales 里的 flow(lib/whaleFlow.ts):全站所有市场,只算读全了的整点小时。
// 两块都不分品类,和钱包也无关。
//
// 大单金额分档可以切成按合单(拆单聚合 S24,P22):同一钱包、同一结果、同一方向的几笔并成
// 一张,按合计分档、数张数,整张记在首笔所在的小时。切换是全站一份(地址栏 basis=order、
// 本机记着),页面换了口径会带着 basis 重拉 /api/whales,按合单的读数在 flow.order 里。
// 鲸鱼时段热力不分口径。

/** 图例的几格深浅(和热力图页同一套)。 */
const LEGEND = [0, 1 / 3, 2 / 3, 1];

function tierLabel(floor: number, ceil: number | null): string {
  return ceil == null
    ? `≥ ${usdShort(floor)}`
    : `${usdShort(floor)}–${usdShort(ceil)}`;
}

const hourText = (h: number): string =>
  `${String(h).padStart(2, "0")}:00–${String((h + 1) % 24).padStart(2, "0")}:00`;

export function FlowPanels({
  flow,
  win,
  min,
  basis,
  onBasis,
  locale,
}: {
  flow: WhaleFlow;
  /** 全局筛选的时间窗:管大单金额分档。 */
  win: FilterWindow;
  /** 全局筛选的最小金额:管鲸鱼时段热力。 */
  min: FilterMinUsd;
  /** 大单金额分档按单笔还是按合单。 */
  basis: FlowBasis;
  onBasis: (b: FlowBasis) => void;
  locale: string;
}) {
  return (
    <div className="wh-flow">
      <TierPanel
        flow={flow}
        win={win}
        basis={basis}
        onBasis={onBasis}
        locale={locale}
      />
      <HoursPanel flow={flow} min={min} locale={locale} />
    </div>
  );
}

function useClock(locale: string) {
  return useMemo(() => {
    const at = (sec: number, withDate: boolean): string =>
      new Date(sec * 1000).toLocaleString(locale, {
        ...(withDate ? { month: "numeric", day: "numeric" } : {}),
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      });
    const sameDay = (a: number, b: number): boolean =>
      new Date(a * 1000).toDateString() === new Date(b * 1000).toDateString();
    return {
      at,
      /** 一段时间:同一天写「11/11 13:00–14:00」,跨天两头都带日期。 */
      range: (from: number, to: number): string =>
        sameDay(from, to - 1)
          ? `${at(from, true)}–${at(to, false)}`
          : `${at(from, true)} – ${at(to, true)}`,
    };
  }, [locale]);
}

function TierPanel({
  flow,
  win,
  basis,
  onBasis,
  locale,
}: {
  flow: WhaleFlow;
  win: FilterWindow;
  basis: FlowBasis;
  onBasis: (b: FlowBasis) => void;
  locale: string;
}) {
  const { t } = useLang();
  const clock = useClock(locale);
  // 逐个写成字面量:翻译覆盖率测试只认得 t("…") 字面量。
  const winName: Record<FilterWindow, string> = {
    "1h": t("最近 1 个整点小时"),
    "4h": t("最近 4 个整点小时"),
    "24h": t("最近 24 个整点小时"),
    "7d": t("最近 7 天"),
  };
  const byOrder = basis === "order";
  // 刚切到按合单、带 basis 的那一份还没回来:先空着,不拿按单笔的数冒充。
  const order = flow.order ?? null;
  const pending = byOrder && order == null;
  const w = byOrder
    ? (order?.windows?.[win] ?? null)
    : (flow.windows?.[win] ?? null);
  const since = byOrder ? (order?.since ?? null) : flow.tiersSince;
  const table = w ? tierTable(w) : null;
  const lb = table?.lowerBound ? "≥" : "";
  const usd = (v: number) => lb + usdShort(v);
  const fills = (v: number) => lb + count(v);

  const note =
    w && flow.end != null && w.read > 0 ? (
      <>
        <div>
          {t("{range}（本地时间），{n} 个整点小时。", {
            range: clock.range(flow.end - w.hours * 3600, flow.end),
            n: count(w.hours),
          })}
        </div>
        {byOrder && order ? (
          <div>{flowBasisLabel(order.rule.gapSec, t)}</div>
        ) : null}
        {w.before > 0 && since != null ? (
          <div>
            {byOrder
              ? t(
                  "本站从 {time} 起才按合单分，这一段里更早的 {n} 个小时不在表里，数是下限。",
                  { time: clock.at(since, true), n: count(w.before) },
                )
              : t(
                  "本站从 {time} 起才分这五档，这一段里更早的 {n} 个小时不在表里，数是下限。",
                  { time: clock.at(since, true), n: count(w.before) },
                )}
          </div>
        ) : null}
        {w.missing > 0 ? (
          <div>
            {byOrder
              ? t(
                  "有 {n} 个小时没读全或没按合单分（引擎停过，或者成交太密、窗口没盖住），数是下限。",
                  { n: count(w.missing) },
                )
              : t(
                  "有 {n} 个小时没读全（引擎停过，或者成交太密、窗口没盖住），数是下限。",
                  { n: count(w.missing) },
                )}
          </div>
        ) : null}
      </>
    ) : undefined;

  return (
    <Panel
      title={t("大单金额分档")}
      className="wh-tiers-panel"
      tools={
        <>
          <Segmented<FlowBasis>
            ariaLabel={t("按单笔还是按合单")}
            options={flowBasisOptions(t)}
            value={basis}
            onChange={onBasis}
          />
          <span className="muted">{winName[win]}</span>
        </>
      }
      caveat={
        <>
          <p>
            {t(
              "Polymarket 全站所有市场（连没进快照前 1,000 的小市场和短周期涨跌盘）单笔 $2,000 以上的主动成交，按单笔金额分五档，每一档几笔、多少钱，买入卖出加在一起。和首页指标条上的「大单成交 24h」读的是同一份。",
            )}
          </p>
          <p>
            {t(
              "数来自本站的大单资金流小时桶：引擎每 5 分钟读一次近 6 小时、单笔 $2,000 以上的成交，按整点小时存下合计，不另问上游。只算读全了的整点小时，所以「1h」是最近一个读全的整点小时，不是滚动的 60 分钟；整点过后几分钟才轮到上一个小时。",
            )}
          </p>
          <p>
            {t(
              "时间窗跟着顶上筛选条走。这张表不分品类，也不跟最小金额走：五档总是全列。",
            )}
          </p>
          <p>
            {t(
              "右上角可以换成按合单：同一钱包、同一结果、同一方向、相邻间隔不超过合单引擎配置（默认 120 秒，一张最长 10 分钟）的几笔并成一张，按合计分档、数张数。合单只由单笔 $2,000 以上的成交拼成，整张记在第一笔所在的小时，后面几笔落在下一个小时也一样，所以同一个小时两个口径的合计不一定相等。本站从上线这个功能前后才开始按合单分，更早的小时只有按单笔的读数。鲸鱼时段热力不分口径。",
            )}
          </p>
        </>
      }
      note={note}
    >
      {pending ? (
        <PanelEmpty>{t("加载中…")}</PanelEmpty>
      ) : flow.end == null || !w ? (
        <PanelEmpty>
          {t(
            "还没有大单读数。引擎跑起来以后，每个整点过后几分钟就有上一个小时的。",
          )}
        </PanelEmpty>
      ) : w.read === 0 || !table ? (
        <PanelEmpty>
          {byOrder
            ? since == null
              ? t(
                  "还没有按合单分过的整点小时：引擎换上这一版以后的第一轮就补上最近几个小时。",
                )
              : t("这个时间窗里没有按合单分过的整点小时。")
            : since == null
              ? t("还没有分好档的整点小时：下一个整点过后几分钟就有。")
              : t("这个时间窗里没有读全的整点小时。")}
        </PanelEmpty>
      ) : (
        <table className="cat-table wh-tiers">
          <thead>
            <tr>
              <th scope="col">{byOrder ? t("合单金额") : t("单笔金额")}</th>
              <th scope="col" className="is-right">
                {byOrder ? t("张数") : t("笔数")}
              </th>
              <th scope="col" className="is-right">
                {t("金额")}
              </th>
              <th scope="col" className="is-right">
                {t("占比")}
              </th>
            </tr>
          </thead>
          <tbody>
            {table.rows.map((r) => (
              <tr key={r.floor}>
                <td>
                  <span className="num">{tierLabel(r.floor, r.ceil)}</span>
                  <span className="cat-table__bar" aria-hidden>
                    <span
                      style={{
                        width: `${Math.max(0, Math.min(100, (r.share ?? 0) * 100))}%`,
                      }}
                    />
                  </span>
                </td>
                <td className="is-right">{fills(r.fills)}</td>
                <td className="is-right">{usd(r.usd)}</td>
                <td className="is-right">
                  {r.share == null ? (
                    <span className="faint">—</span>
                  ) : (
                    `${(r.share * 100).toFixed(1)}%`
                  )}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="wh-tiers__total">
              <td>
                {byOrder ? t("合计（全部合单）") : t("合计（单笔 ≥ $2K）")}
              </td>
              <td className="is-right">{fills(table.total.fills)}</td>
              <td className="is-right">{usd(table.total.usd)}</td>
              <td className="is-right" />
            </tr>
          </tfoot>
        </table>
      )}
    </Panel>
  );
}

function HoursPanel({
  flow,
  min,
  locale,
}: {
  flow: WhaleFlow;
  min: FilterMinUsd;
  locale: string;
}) {
  const { t, lang } = useLang();
  const clock = useClock(locale);
  const [span, setSpan] = useState<WeekSpan>(DEFAULT_WEEK_SPAN);
  const grid = useMemo(
    () =>
      flow.hours
        ? weekGrid(flow.hours, floorIndex(min), span, browserSlot)
        : null,
    [flow.hours, min, span],
  );
  const days = useMemo(() => {
    // 2024-01-01 是周一;按 UTC 写,不让时区把它挪到前一天。
    const f = new Intl.DateTimeFormat(locale, {
      weekday: "short",
      timeZone: "UTC",
    });
    return Array.from({ length: 7 }, (_, i) =>
      f.format(new Date(Date.UTC(2024, 0, 1 + i))),
    );
  }, [locale]);
  const tz = useMemo(() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
    } catch {
      return null;
    }
  }, []);

  const lines: HeatGridLine[] = grid
    ? grid.cells.map((row, day) => {
        const total = grid.totals[day];
        let peakHour = -1;
        let peakUsd = 0;
        row.forEach((c, h) => {
          if (c.mean != null && (peakHour < 0 || c.mean > peakUsd)) {
            peakHour = h;
            peakUsd = c.mean;
          }
        });
        return {
          key: String(day),
          head: <span className="hgrid__name">{days[day]}</span>,
          summary:
            peakHour >= 0
              ? t("{day}：{total}，最多的是 {hour}（{usd}）", {
                  day: days[day],
                  total: (total.partial ? "≥" : "") + usdShort(total.usd),
                  hour: hourText(peakHour),
                  usd: usdShort(peakUsd),
                })
              : t("{day}：没有读数", { day: days[day] }),
          cells: row.map((c, h) => ({
            ink: gridInk(c.mean, grid.max),
            cover: c.mean == null ? "none" : "full",
            title:
              c.mean == null
                ? t("{day} {hour} · 没有读数", {
                    day: days[day],
                    hour: hourText(h),
                  })
                : span === "7d" && c.last != null
                  ? t("{date} {day} {hour} · {usd}", {
                      date: new Date(c.last * 1000).toLocaleDateString(locale, {
                        month: "numeric",
                        day: "numeric",
                      }),
                      day: days[day],
                      hour: hourText(h),
                      usd: usdShort(c.mean),
                    })
                  : t("{day} {hour} · 平均每小时 {usd}（读到 {n} 个小时）", {
                      day: days[day],
                      hour: hourText(h),
                      usd: usdShort(c.mean),
                      n: count(c.read),
                    }),
          })),
          total: total.any
            ? (total.partial ? "≥" : "") + usdShort(total.usd)
            : "—",
        };
      })
    : [];

  const spanStart = flow.end != null ? flow.end - spanHours(span) * 3600 : null;
  const note =
    grid && grid.read > 0 ? (
      <>
        <div className="heat-legend">
          <span>{t("颜色 = 和最多的那一格比")}</span>
          <span className="heat-legend__scale" aria-hidden>
            <span>{t("少")}</span>
            {LEGEND.map((k) => {
              const style: CSSProperties & Record<"--ink", string> = {
                "--ink": `${gridInk(k, 1)}%`,
              };
              return <span key={k} className="hgrid__swatch" style={style} />;
            })}
            <span>{t("多")}</span>
            <span
              className="hgrid__swatch"
              data-cover="none"
              style={{ marginLeft: "var(--s-3)" }}
            />
            <span>{t("没有读数")}</span>
          </span>
        </div>
        <div>
          {grid.peak
            ? t("最多的一格：{day} {hour}（{usd}）。", {
                day: days[grid.peak.day],
                hour: hourText(grid.peak.hour),
                usd: usdShort(grid.max),
              }) + (lang === "en" ? " " : "")
            : null}
          {tz ? t("按本地时间（{tz}）折。", { tz }) : t("按本地时间折。")}
        </div>
        {grid.read < grid.hours ? (
          <div>
            {flow.since != null && spanStart != null && flow.since > spanStart
              ? t(
                  "这一段 {n} 个小时里读全了 {read} 个：本站从 {time} 起才有大单读数。",
                  {
                    n: count(grid.hours),
                    read: count(grid.read),
                    time: clock.at(flow.since, true),
                  },
                )
              : t(
                  "这一段 {n} 个小时里读全了 {read} 个，别的是引擎停过、或者成交太密窗口没盖住的时候。",
                  { n: count(grid.hours), read: count(grid.read) },
                )}
          </div>
        ) : null}
      </>
    ) : undefined;

  return (
    <Panel
      actions
      title={t("鲸鱼时段热力")}
      tools={
        <>
          <span className="muted">{`≥ ${usdShort(min)}`}</span>
          <Segmented<WeekSpan>
            ariaLabel={t("看多久")}
            options={[
              { label: t("4 周平均"), value: "4w" },
              { label: t("近 7 天"), value: "7d" },
            ]}
            value={span}
            onChange={setSpan}
          />
        </>
      }
      caveat={
        <>
          <p>
            {t(
              "一周 7 天 × 24 个钟点，看大单都在什么时候成交：每一格是这个钟点单笔不小于最小金额的主动成交金额（全站所有市场，买入卖出加在一起），按你这台设备的时区折。",
            )}
          </p>
          <p>
            {t(
              "4 周平均：最近 28 天里落在这个星期几、这个钟点的整点小时（最多 4 个），读全了的那几个的平均。近 7 天：最近 168 个整点小时，一格就是那一个小时。右边一列是这一天 24 格加起来（4 周平均时是平均一天）。",
            )}
          </p>
          <p>
            {t(
              "颜色和格子里最多的那一格比，越深越多；没有读数的格子是斜纹。最小金额跟着顶上筛选条走，三档就是本站存下来的三条线。不分品类。",
            )}
          </p>
        </>
      }
      note={note}
    >
      {grid && grid.read > 0 ? (
        <HeatGrid
          className="hgrid--week"
          cols={24}
          labels={WEEK_HOUR_LABELS}
          lines={lines}
          corner=""
          totalHead={span === "4w" ? t("日均") : t("合计")}
          ariaLabel={t("星期 × 钟点的大单金额")}
        />
      ) : (
        <PanelEmpty>
          {t(
            "还没有大单读数。引擎跑起来以后，每个整点过后几分钟就有上一个小时的。",
          )}
        </PanelEmpty>
      )}
    </Panel>
  );
}

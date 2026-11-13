"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { subLabel } from "../../lib/categoryLabel";
import {
  HEATGRID_REST,
  tileOfRow,
  type HeatPage,
  type HeatTile,
} from "../../lib/heatmapRules";
import type { MarketsBoard } from "../../lib/marketsBoard";
import {
  FILTER_CAT_OTHER,
  matchesFilterCat,
  siteFilterEntries,
  type FilterWindow,
} from "../../lib/siteFilterRules";
import { GroupedTreemap, type TreemapGroup } from "../charts/GroupedTreemap";
import { FilterBar } from "../filters/FilterBar";
import { useSiteFilter } from "../filters/siteFilterStore";
import { centsChange, pctChange, priceCents, usdShort } from "../format";
import { heatTone } from "../home/overviewView";
import { Panel, PanelEmpty } from "../home/Panel";
import { useLang } from "../i18n";
import {
  catLabelFineT,
  CaveatChip,
  LoadError,
  PageHead,
  RefreshControl,
  Segmented,
} from "../ui";
import { buildQueryString, replaceUrlQuery } from "../urlQuery";
import { useWatchlist } from "../watchlist";
import { HeatGrid, type HeatGridLine } from "./HeatGrid";
import {
  gridColLabels,
  gridGaps,
  gridInk,
  gridView,
  groupTiles,
  HEATMAP_DIMS,
  legendCap,
  tileArea,
  tileBudget,
  tileChange,
  tilesFor,
  tileTone,
  type GridMeasure,
  type GridSpan,
  type HeatArea,
  type HeatColor,
} from "./heatmapView";

// 热力图页(Coinglass 方向第三期 ③ G6 + G7,2026-11-11)。
//
// 两块:
//   市场热力图  一块一个市场,按品类分组(选了品类就按二级品类分)。面积是 24h 成交或
//               未平仓量,颜色是所选时间窗里的价格变化或未平仓量变化。
//   品类 × 时间 一行一个品类(选了品类就是它的二级品类),一列一个小时(最近 48 个)或
//               一天(最近 30 天),格子是成交或大单。
//
// 数全部来自本地,零上游:/api/heatmap?cat=…(lib/heatmap.ts)。「只看自选」的时候,
// 热力图的块从 /api/markets 的整张表里挑(自选的市场 id 不上传),格子不跟自选走。
//
// 只展示:这里没有任何一个数会进告警、战绩、评分或信号总线。

const REFRESH_MS = 60_000;
/** 图例上的七格(和首页那张同一种取法)。 */
const LEGEND_STEPS = [-1, -0.4, -0.1, 0, 0.1, 0.4, 1];
/** 格子图例上的几格深浅(每一行自己最多的那一格的几成;深浅按比例走,所以取得匀)。 */
const GRID_LEGEND = [0, 1 / 3, 2 / 3, 1];

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  const j = (await res.json()) as T & { error?: string };
  if (!res.ok || j.error) throw new Error(j.error ?? `HTTP ${res.status}`);
  return j;
}

export default function HeatmapPage() {
  const { t, lang } = useLang();
  const locale = lang === "en" ? "en-US" : "zh-CN";
  const { ready, filter, patch, clear } = useSiteFilter(HEATMAP_DIMS);
  const watch = useWatchlist();
  const watchSet = useMemo(() => new Set(watch.list), [watch.list]);
  const [page, setPage] = useState<HeatPage | null>(null);
  // 整张总表:只在「只看自选」的时候拉(一千行,压完两百多 KB)。
  const [board, setBoard] = useState<MarketsBoard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [auto, setAuto] = useState(true);
  // 这几样是这一页自己的切换,不写进地址栏,也不记。
  const [area, setArea] = useState<HeatArea>("vol");
  const [color, setColor] = useState<HeatColor>("price");
  const [span, setSpan] = useState<GridSpan>("hours");
  const [measure, setMeasure] = useState<GridMeasure>("vol");
  const [shown, setShown] = useState<number | null>(null);
  // 换了筛选之后,晚到的上一组筛选的响应不要盖掉新的。
  const seq = useRef(0);

  const apiUrl = `/api/heatmap${buildQueryString(siteFilterEntries(filter, ["cat"]))}`;
  const boardUrl = filter.watch ? "/api/markets" : null;

  const load = useCallback(async () => {
    const mine = ++seq.current;
    setLoading(true);
    try {
      const [next, nextBoard] = await Promise.all([
        getJson<HeatPage>(apiUrl),
        boardUrl ? getJson<MarketsBoard>(boardUrl) : null,
      ]);
      if (mine !== seq.current) return;
      setPage(next);
      if (nextBoard) setBoard(nextBoard);
      setError(null);
      setUpdatedAt(new Date().toLocaleTimeString(locale, { hour12: false }));
    } catch (e) {
      if (mine !== seq.current) return;
      // 留着上一份数据,只把错误挂出来(DESIGN.md 的 keep-stale-on-error)。
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, [apiUrl, boardUrl, locale]);

  // 筛选认领过了才拉:否则先按默认值白拉一次。之后筛选一变就重拉。
  useEffect(() => {
    if (ready) void load();
  }, [load, ready]);

  // 快照 5 分钟一轮,接口缓存半分钟:一分钟拉一次足够。标签页在后台时不拉。
  useEffect(() => {
    if (!auto || !ready) return;
    const id = setInterval(() => {
      if (!document.hidden) void load();
    }, REFRESH_MS);
    return () => clearInterval(id);
  }, [auto, load, ready]);

  // 筛选写进地址栏:发出去的链接打开是同一个视图。等于默认的不写。
  useEffect(() => {
    if (!ready) return;
    replaceUrlQuery(buildQueryString(siteFilterEntries(filter, HEATMAP_DIMS)));
  }, [filter, ready]);

  const catName = useCallback(
    (k: string): string =>
      k === FILTER_CAT_OTHER ? t("其他") : catLabelFineT(t, k, null),
    [t],
  );
  const subName = useCallback(
    (s: string): string => (s === "" ? t("未细分") : t(subLabel(s))),
    [t],
  );
  const win = filter.win;
  // 逐个写成字面量:翻译覆盖率测试只认得 t("…") 字面量。
  const winName: Record<FilterWindow, string> = {
    "1h": t("1 小时"),
    "4h": t("4 小时"),
    "24h": t("24 小时"),
    "7d": t("7 天"),
  };

  // ---- 市场热力图的块
  const pageMatches = page != null && page.cat === filter.cat;
  const allTiles: HeatTile[] = useMemo(() => {
    if (filter.watch) {
      if (!board) return [];
      const out: HeatTile[] = [];
      for (const r of board.rows) {
        if (!watchSet.has(r.conditionId)) continue;
        const tile = tileOfRow(r);
        if (tile && matchesFilterCat(tile.cat, filter.cat)) out.push(tile);
      }
      return out;
    }
    return page?.tiles ?? [];
  }, [filter.watch, filter.cat, board, watchSet, page]);
  const tiles = useMemo(() => tilesFor(allTiles, area), [allTiles, area]);
  const by = filter.cat == null ? "cat" : "sub";
  const priceRef4h = filter.watch
    ? (board?.priceRefs["4h"] ?? null)
    : (page?.priceRef4h ?? null);
  const asOf = filter.watch ? (board?.asOf ?? null) : (page?.asOf ?? null);
  const mapBusy = filter.watch ? board == null : !pageMatches;

  const groups: TreemapGroup[] = useMemo(() => {
    const winTab: Record<FilterWindow, string> = {
      "1h": t("1 小时"),
      "4h": t("4 小时"),
      "24h": t("24 小时"),
      "7d": t("7 天"),
    };
    return groupTiles(tiles, by, area).map((g) => {
      const label = by === "cat" ? catName(g.key) : subName(g.key);
      return {
        key: g.key,
        label,
        sub: usdShort(g.total),
        onPick: by === "cat" ? () => patch({ cat: g.key }) : undefined,
        pickTitle:
          by === "cat"
            ? t("只看{cat}：热力图按二级品类分，格子一行一个二级品类", {
                cat: label,
              })
            : undefined,
        items: g.tiles.map((x) => {
          const { tone, pct } = tileTone(x, color, win);
          const ch = tileChange(x, color, win);
          const chText = color === "price" ? centsChange(ch) : pctChange(ch);
          const lines = [
            x.title,
            `${label} · ${t("24h 成交 {usd}", { usd: usdShort(x.vol24) })}`,
            x.negRisk
              ? t("负风险盘：未平仓量的读数跟着价格动，不画也不上色")
              : t("未平仓量 {usd}", { usd: usdShort(x.oi) }),
            color === "price"
              ? t("{win}价格 {ch} · 现价 {price}", {
                  win: winTab[win],
                  ch: chText,
                  price: priceCents(x.price),
                })
              : t("{win}未平仓量 {ch} · 现价 {price}", {
                  win: winTab[win === "7d" ? "24h" : win],
                  ch: chText,
                  price: priceCents(x.price),
                }),
          ];
          return {
            key: x.conditionId,
            value: tileArea(x, area) ?? 0,
            tone,
            pct,
            href: `/market/${x.conditionId}`,
            title: lines.join("\n"),
            label: x.title,
            sub: chText,
          };
        }),
      };
    });
  }, [tiles, by, area, color, win, t, catName, subName, patch]);
  const onShown = useCallback((n: number) => setShown(n), []);

  const noRef4h =
    color === "price" && win === "4h" && asOf != null && priceRef4h == null;
  const cap = legendCap(color, win);
  const winTotal = filter.watch ? allTiles.length : (page?.tileTotal ?? 0);

  // ---- 品类 × 时间
  const grid = page ? (span === "hours" ? page.hours : page.days) : null;
  const view = useMemo(
    () => (grid ? gridView(grid, measure, filter.min) : null),
    [grid, measure, filter.min],
  );
  const gaps = view ? gridGaps(view) : null;
  const hourText = useCallback(
    (ts: number) =>
      new Date(ts * 1000).toLocaleTimeString(locale, {
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      }),
    [locale],
  );
  const localDate = useCallback(
    (ts: number) =>
      new Date(ts * 1000).toLocaleDateString(locale, {
        month: "2-digit",
        day: "2-digit",
      }),
    [locale],
  );
  const utcDate = useCallback(
    (ts: number) =>
      new Date(ts * 1000).toLocaleDateString(locale, {
        month: "2-digit",
        day: "2-digit",
        timeZone: "UTC",
      }),
    [locale],
  );
  const utcTime = useCallback(
    (ts: number) =>
      new Date(ts * 1000).toLocaleTimeString(locale, {
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
        timeZone: "UTC",
      }),
    [locale],
  );
  const colText = useCallback(
    (ts: number, step: number): string =>
      step < 86_400
        ? `${localDate(ts)} ${hourText(ts)}–${hourText(ts + step)}`
        : t("{date}（UTC）", { date: utcDate(ts) }),
    [localDate, hourText, utcDate, t],
  );
  const measureName =
    measure === "vol"
      ? t("成交额")
      : t("大单 ≥{usd}", { usd: usdShort(filter.min) });

  const lines: HeatGridLine[] = useMemo(() => {
    if (!view) return [];
    return view.rows.map((r) => {
      const name =
        r.key === HEATGRID_REST
          ? t("其余 {n} 个", { n: r.rest ?? 0 })
          : filter.cat == null
            ? catName(r.key)
            : subName(r.key);
      let peak = -1;
      r.cells.forEach((v, i) => {
        if (v != null && (peak < 0 || v > (r.cells[peak] ?? 0))) peak = i;
      });
      const total = `${view.partial ? "≥" : ""}${usdShort(r.total)}`;
      return {
        key: r.key,
        head:
          filter.cat == null && r.key !== HEATGRID_REST ? (
            <button
              type="button"
              className="hgrid__pick"
              title={t("只看{cat}：热力图按二级品类分，格子一行一个二级品类", {
                cat: name,
              })}
              onClick={() => patch({ cat: r.key })}
            >
              {name}
            </button>
          ) : (
            <span className="hgrid__name">{name}</span>
          ),
        summary:
          peak >= 0
            ? t("{name}：{measure}，合计 {total}，最多的一格是 {col}（{usd}）", {
                name,
                measure: measureName,
                total,
                col: colText(view.cols[peak], view.step),
                usd: usdShort(r.cells[peak]),
              })
            : t("{name}：没有读数", { name }),
        cells: r.cells.map((v, i) => {
          const at = colText(view.cols[i], view.step);
          const cover = view.cover[i];
          const from = view.from[i];
          return {
            ink: gridInk(v, r.max),
            cover,
            title:
              cover === "none"
                ? t("{name} · {col} · 没有读数", { name, col: at })
                : cover === "partial"
                  ? from != null
                    ? t(
                        "{name} · {col} · {measure} {usd}（只读到 {from} 以后的，是下限）",
                        {
                          name,
                          col: at,
                          measure: measureName,
                          usd: usdShort(v),
                          // 按天的列是 UTC 日，从几点起读到的也写 UTC。
                          from:
                            view.step < 86_400
                              ? hourText(from)
                              : t("UTC {time}", { time: utcTime(from) }),
                        },
                      )
                    : t("{name} · {col} · {measure} {usd}（没读全，是下限）", {
                        name,
                        col: at,
                        measure: measureName,
                        usd: usdShort(v),
                      })
                  : t("{name} · {col} · {measure} {usd}", {
                      name,
                      col: at,
                      measure: measureName,
                      usd: usdShort(v),
                    }),
          };
        }),
        total,
      };
    });
  }, [
    view,
    filter.cat,
    t,
    catName,
    subName,
    patch,
    colText,
    hourText,
    utcTime,
    measureName,
  ]);
  const labels = useMemo(
    () =>
      view
        ? gridColLabels(
            view.cols,
            view.step,
            (ts) => new Date(ts * 1000).getHours(),
            view.step < 86_400 ? localDate : utcDate,
            hourText,
          )
        : [],
    [view, localDate, utcDate, hourText],
  );
  const watchEmpty = filter.watch && watch.ready && watch.list.length === 0;
  const mapEmpty =
    asOf == null
      ? t("还没有行情快照，热力图是空的。")
      : watchEmpty
        ? t(
            "还没有自选市场。先关掉「只看自选」，在总表里点市场名前面的 ☆ 把市场加进来。",
          )
        : filter.watch
          ? t(
              "自选的市场里现在没有可以画的：要在成交最大的 1,000 个市场里、24h 成交够 $1k、不是短周期盘。",
            )
          : area === "oi"
            ? t("这些市场现在都没有未平仓量的读数。换成按 24h 成交画。")
            : filter.cat != null
              ? t("这个品类现在没有可以画的市场。")
              : t("表里现在没有可以画的市场。");

  return (
    <>
      <FilterBar
        dims={HEATMAP_DIMS}
        ready={ready}
        filter={filter}
        onChange={patch}
        onClear={clear}
        cats={page ? page.cats : null}
        watchCount={watch.list.length}
        caveat={
          <>
            <li>
              {t(
                "品类：热力图只画这个品类的市场，按二级品类分组；格子一行一个二级品类。",
              )}
            </li>
            <li>
              {t(
                "只看自选：热力图只画你加了星标的市场。格子不跟它走：一格说的是一个品类的全部。",
              )}
            </li>
            <li>
              {t(
                "时间窗：热力图的颜色看这段时间的变化（未平仓量没有 7 天的，按 24 小时）。格子不跟它走，自己选 48 小时或 30 天。",
              )}
            </li>
            <li>
              {t(
                "最小金额：格子选「大单成交」的时候，只加单笔不小于它的成交。热力图不跟它走。",
              )}
            </li>
          </>
        }
      />
      <main className="ds-main ds-main--wide">
        <PageHead
          title={t("热力图")}
          aside={
            <CaveatChip label={t("研究读数 · 不是信号")}>
              <ul style={{ margin: 0, paddingLeft: "1.2em" }}>
                <li>
                  {t(
                    "只算本站行情快照里的市场：Polymarket 上 24 小时成交最大的 1,000 个，每 5 分钟一轮。更小的市场和短周期涨跌盘不在这里。",
                  )}
                </li>
                <li>
                  {t(
                    "品类是 Polymarket 给事件打的标签（本站按事件查一次记下来）；有事件、没有标签的归在「其他」，本站还没查过的事件不算进任何一个品类。",
                  )}
                </li>
                <li>
                  {t(
                    "大单只算单笔 $2,000 以上的主动成交，买和卖加在一起：几个市场的净流朝向各自的第一个结果，加在一起说明不了方向。",
                  )}
                </li>
                <li>{t("这一页不发告警、不进战绩，也不改任何公开数字。")}</li>
              </ul>
            </CaveatChip>
          }
          desc={t(
            "钱在哪里、往哪边走：一块一个市场，面积是成交或未平仓量，颜色是涨跌；下面是每个品类每个小时、每一天的成交和大单。",
          )}
          actions={
            <RefreshControl
              updatedAt={updatedAt}
              loading={loading}
              failed={error != null}
              auto={auto}
              onAutoChange={setAuto}
              intervalLabel={t("每 60 秒自动刷新")}
              onRefresh={() => void load()}
            />
          }
        />

        {error ? (
          <LoadError
            error={error}
            staleAt={page ? updatedAt : null}
            autoRetry={auto}
            onRetry={() => void load()}
          />
        ) : null}
        {!page && !error ? (
          <div className="ds-empty">{t("加载中…")}</div>
        ) : null}

        {page ? (
          <>
            {page.asOf != null && page.stale ? (
              <div
                className="ds-callout ds-callout--warn"
                style={{ marginBottom: "var(--s-4)" }}
              >
                {t(
                  "行情快照停在 {time}，热力图是那一刻的样子。引擎恢复之后会自己接上。",
                  { time: hourText(page.asOf) },
                )}
              </div>
            ) : page.partial ? (
              <div
                className="ds-callout"
                style={{ marginBottom: "var(--s-4)" }}
              >
                {t(
                  "最近一轮行情快照没读完，热力图可能缺几个市场；下一轮读完就齐了。",
                )}
              </div>
            ) : null}
            {!page.known && filter.cat != null ? (
              <div
                className="ds-callout"
                style={{ marginBottom: "var(--s-4)" }}
              >
                {t(
                  "这一轮行情快照里没有「{cat}」这个品类的市场，记录里也没有。",
                  { cat: catName(filter.cat) },
                )}{" "}
                <button
                  type="button"
                  className="ds-btn ds-btn--sm"
                  onClick={() => patch({ cat: null })}
                >
                  {t("看全部品类")}
                </button>
              </div>
            ) : null}

            <Panel
              actions
              title={t("市场热力图")}
              className="ov-panel--heat hm-panel hm-panel--map"
              busy={mapBusy && tiles.length > 0}
              tools={
                <>
                  <Segmented<HeatArea>
                    ariaLabel={t("面积按什么")}
                    options={[
                      { label: t("24h 成交"), value: "vol" },
                      { label: t("未平仓量"), value: "oi" },
                    ]}
                    value={area}
                    onChange={setArea}
                  />
                  <Segmented<HeatColor>
                    ariaLabel={t("颜色按什么")}
                    options={[
                      { label: t("价格"), value: "price" },
                      { label: t("未平仓量变化"), value: "oi" },
                    ]}
                    value={color}
                    onChange={setColor}
                  />
                </>
              }
              caveat={
                <>
                  <p>
                    {t(
                      "一块一个市场，按品类分组（选了品类就按二级品类分）；组的标题写着这一组面积的合计，点一下就只看这个品类。",
                    )}
                  </p>
                  <p>
                    {t(
                      "面积：24h 成交，或未平仓量（还留在市场里的钱，每小时读一次，只有成交前 500 名的市场有）。负风险盘的未平仓量读数跟着价格动，和别的市场比不了：按未平仓量画的时候不画它们，按未平仓量变化上色的时候它们是灰的。",
                    )}
                  </p>
                  <p>
                    {t(
                      "颜色：所选时间窗里的价格变化（±0.5¢ 以内算持平），或未平仓量变化（±0.5% 以内算持平；钱进来是绿的，钱走了是红的）。变得越多越深，到封顶值为止；没有读数的是灰的。未平仓量没有 7 天的变化，选 7 日的时候按 24 小时上色。",
                    )}
                  </p>
                  <p>
                    {t(
                      "画多少块看地方多大，最多 150 块，按面积从大到小。块太小放不下名字的时候只留颜色，鼠标停上去看得到全名和数；点一块打开它的市场卡。",
                    )}
                  </p>
                </>
              }
              note={
                tiles.length > 0 ? (
                  <>
                    <div className="heat-legend">
                      <span>
                        {area === "vol"
                          ? t("面积 = 24h 成交")
                          : t("面积 = 未平仓量")}
                      </span>
                      <span>
                        {color === "price"
                          ? t("颜色 = {win}的价格变化", { win: winName[win] })
                          : t("颜色 = {win}的未平仓量变化", {
                              win: winName[win === "7d" ? "24h" : win],
                            })}
                      </span>
                      <span className="heat-legend__scale" aria-hidden>
                        <span>{`−${cap}`}</span>
                        {LEGEND_STEPS.map((step) => {
                          // 封顶值当 1:每一格是封顶值的几成,深浅和图上的块同一个算法。
                          const { tone, pct } = heatTone(step, 1, 0);
                          const style: CSSProperties &
                            Record<"--heat", string> = {
                            "--heat": `${pct}%`,
                          };
                          return (
                            <span
                              key={step}
                              className="heat-legend__swatch"
                              data-tone={tone}
                              style={style}
                            />
                          );
                        })}
                        <span>{`+${cap}`}</span>
                      </span>
                    </div>
                    {shown != null ? (
                      <div>
                        {t(
                          "画了 {n} 个市场：{scope}一共 {total} 个可以画的，按面积从大到小。",
                          {
                            n: shown,
                            total: winTotal,
                            scope: filter.watch
                              ? t("自选里")
                              : filter.cat != null
                                ? t("这个品类里")
                                : t("全部品类里"),
                          },
                        )}
                      </div>
                    ) : null}
                    {noRef4h ? (
                      <div>
                        {t(
                          "4 小时前那一轮快照本站没有拍到，这个时间窗现在没有颜色。换一个时间窗，或者等下一轮快照。",
                        )}
                      </div>
                    ) : null}
                    {color === "oi" && win === "7d" ? (
                      <div>
                        {t("未平仓量没有 7 天的变化，这里按 24 小时上色。")}
                      </div>
                    ) : null}
                  </>
                ) : undefined
              }
            >
              {tiles.length === 0 ? (
                <PanelEmpty>{mapEmpty}</PanelEmpty>
              ) : (
                <GroupedTreemap
                  groups={groups}
                  ariaLabel={t("市场热力图")}
                  maxItems={tileBudget}
                  onShown={onShown}
                />
              )}
            </Panel>

            <Panel
              actions
              title={
                filter.cat == null
                  ? t("品类 × 时间")
                  : t("{cat}的二级品类 × 时间", { cat: catName(filter.cat) })
              }
              className="hm-panel hm-panel--grid"
              busy={!pageMatches}
              tools={
                <>
                  <Segmented<GridSpan>
                    ariaLabel={t("按小时还是按天")}
                    options={[
                      { label: t("48 小时"), value: "hours" },
                      { label: t("30 天"), value: "days" },
                    ]}
                    value={span}
                    onChange={setSpan}
                  />
                  <Segmented<GridMeasure>
                    ariaLabel={t("格子里是什么")}
                    options={[
                      { label: t("成交额"), value: "vol" },
                      { label: t("大单成交"), value: "big" },
                    ]}
                    value={measure}
                    onChange={setMeasure}
                  />
                </>
              }
              caveat={
                <>
                  <p>
                    {t(
                      "一行一个品类（选了品类就是它的二级品类），按这一段的合计从大到小，排不下的并成最后一行「其余」。点品类名就只看这个品类。",
                    )}
                  </p>
                  <p>
                    {t(
                      "48 小时：一列一个整点小时（本地时间）。成交是每个整点那一轮快照里每个市场的累计成交和下一个整点相减，两轮都在的市场才算；大单是资金流小时桶里单笔不小于最小金额的买卖合计。",
                    )}
                  </p>
                  <p>
                    {t(
                      "30 天：一列一个 UTC 日，到昨天为止。成交是日线的累计成交和前一天相减；大单是本站每天零点过后把昨天全天单笔 $2,000 以上的成交读一遍的合计，没进过快照前 1,000 的小市场也算在里面，所以和 48 小时那一档不是同一个口径。",
                    )}
                  </p>
                  <p>
                    {t(
                      "颜色：每一行和它自己最多的那一格比，越深越多，看的是一个品类什么时候热闹；行和行之间比大小看右边的合计。没有读数的格子是斜纹，只读到一部分的描一圈琥珀色，数是下限。",
                    )}
                  </p>
                </>
              }
              note={
                view && gaps && view.rows.length > 0 ? (
                  <>
                    <div className="heat-legend">
                      <span>{t("颜色 = 和这一行最多的那一格比")}</span>
                      <span className="heat-legend__scale" aria-hidden>
                        <span>{t("少")}</span>
                        {GRID_LEGEND.map((k) => {
                          const style: CSSProperties & Record<"--ink", string> =
                            {
                              "--ink": `${gridInk(k, 1)}%`,
                            };
                          return (
                            <span
                              key={k}
                              className="hgrid__swatch"
                              style={style}
                            />
                          );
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
                    {gaps.before > 0 && view.since != null ? (
                      <div>
                        {t(
                          "{measure}从 {time} 开始有记录，更早的格子是空的。",
                          {
                            measure:
                              measure === "vol" ? t("成交额") : t("大单成交"),
                            time:
                              view.step < 86_400
                                ? `${localDate(view.since)} ${hourText(view.since)}`
                                : t("{date}（UTC）", {
                                    date: utcDate(view.since),
                                  }),
                          },
                        )}
                      </div>
                    ) : gaps.before > 0 ? (
                      <div>
                        {t("本站还没有这一样的记录，格子是空的。")}
                      </div>
                    ) : null}
                    {gaps.missing > 0 ? (
                      <div>
                        {span === "hours"
                          ? t(
                              "有 {n} 列没有读数：引擎停过，或者那个整点的快照没读完。",
                              { n: gaps.missing },
                            )
                          : t(
                              "有 {n} 列没有读数：那一天引擎停过，或者还没聚合（零点过后半小时内）。",
                              { n: gaps.missing },
                            )}
                      </div>
                    ) : null}
                    {gaps.partial > 0 ? (
                      <div>
                        {t(
                          "有 {n} 列只读到一部分，那几格和合计是下限。",
                          { n: gaps.partial },
                        )}
                      </div>
                    ) : null}
                  </>
                ) : undefined
              }
            >
              {view && view.rows.length > 0 ? (
                <HeatGrid
                  cols={view.cols.length}
                  labels={labels}
                  lines={lines}
                  corner={filter.cat == null ? t("品类") : t("二级品类")}
                  totalHead={t("合计")}
                  ariaLabel={
                    filter.cat == null
                      ? t("品类 × 时间")
                      : t("{cat}的二级品类 × 时间", {
                          cat: catName(filter.cat),
                        })
                  }
                />
              ) : (
                <PanelEmpty>
                  {gaps && gaps.before === view?.cols.length
                    ? t("本站还没有这一样的记录，格子是空的。")
                    : t("这一段时间里没有读数。")}
                </PanelEmpty>
              )}
            </Panel>
          </>
        ) : null}
      </main>
    </>
  );
}

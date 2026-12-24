"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  FollowRow,
  OppMarket,
  OppPreset,
  OpportunitiesBoard,
  SmartBuyingRow,
  SmartVsOutsideRow,
  TailYieldRow,
} from "../../lib/opportunities";
import { siteFilterEntries, type FilterDim } from "../../lib/siteFilterRules";
import { FilterBar } from "../filters/FilterBar";
import { useSiteFilter } from "../filters/siteFilterStore";
import { centsChange, count, DASH, priceCents, usdShort } from "../format";
import { useLang } from "../i18n";
import { agoText, Dash, num, untilText } from "../markets/marketColumns";
import { DataTable, type DataColumn } from "../table/DataTable";
import type { SortState } from "../table/tableModel";
import {
  CaveatChip,
  catLabelFineT,
  LoadError,
  PageHead,
  RefreshControl,
  Segmented,
  Tag,
} from "../ui";
import { buildQueryString, replaceUrlQuery } from "../urlQuery";
import { useWatchlist } from "../watchlist";
import { SaveScreen } from "./SaveScreen";
import { pctText } from "../yield/yieldView";
import {
  filterOpp,
  oppCategoryOptions,
  parsePreset,
  presetCounts,
  presetEntries,
  type OppListed,
  type OppScope,
} from "./opportunitiesView";

// 机会榜(Y23 / T13,2026-12-17):一页回答「今天看什么」。四个预设各一张表,数全部来自本地
// (/api/opportunities → lib/opportunities.ts,零上游)。顶上的全局筛选条读品类、最小金额和
// 「只看自选」,都在浏览器里筛;最小金额只管前两个预设的金额。只展示,不发告警、不进战绩。

const REFRESH_MS = 60_000;
const DIMS: readonly FilterDim[] = ["cat", "min", "watch"];

const DEFAULT_SORT: Record<OppPreset, SortState> = {
  smartBuying: { key: "net", dir: "desc" },
  smartVsOutside: { key: "smartNet", dir: "desc" },
  tailYield: { key: "apr", dir: "desc" },
  follow: { key: "follow", dir: "desc" },
};

export default function OpportunitiesPage() {
  const { t, lang } = useLang();
  const locale = lang === "en" ? "en-US" : "zh-CN";
  const [board, setBoard] = useState<OpportunitiesBoard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [auto, setAuto] = useState(true);
  const [preset, setPreset] = useState<OppPreset>("smartBuying");
  const [sorts, setSorts] =
    useState<Record<OppPreset, SortState>>(DEFAULT_SORT);
  const [hydrated, setHydrated] = useState(false);
  const {
    ready,
    filter,
    patch: patchFilter,
    clear: clearFilter,
  } = useSiteFilter(DIMS);
  const watch = useWatchlist();
  const seq = useRef(0);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    setLoading(true);
    try {
      const res = await fetch("/api/opportunities");
      const j = (await res.json()) as OpportunitiesBoard & { error?: string };
      if (!res.ok || j.error) throw new Error(j.error ?? `HTTP ${res.status}`);
      if (mine !== seq.current) return;
      setBoard(j);
      setError(null);
      setUpdatedAt(new Date().toLocaleTimeString(locale, { hour12: false }));
    } catch (e) {
      if (mine !== seq.current) return;
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, [locale]);

  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    if (!auto) return;
    const id = setInterval(() => {
      if (!document.hidden) void load();
    }, REFRESH_MS);
    return () => clearInterval(id);
  }, [auto, load]);

  useEffect(() => {
    setPreset(parsePreset(window.location.search));
    setHydrated(true);
  }, []);
  useEffect(() => {
    if (!hydrated || !ready) return;
    replaceUrlQuery(
      buildQueryString([
        ...presetEntries(preset),
        ...siteFilterEntries(filter, DIMS),
      ]),
    );
  }, [preset, filter, hydrated, ready]);

  const nowSec = board?.nowSec ?? Math.floor(Date.now() / 1000);
  const watchSet = useMemo(() => new Set(watch.list), [watch.list]);
  const scope = useMemo<OppScope>(
    () => ({
      cat: filter.cat,
      min: filter.min,
      watch: filter.watch ? watchSet : null,
    }),
    [filter.cat, filter.min, filter.watch, watchSet],
  );
  const cats = useMemo(
    () => (board ? oppCategoryOptions(board) : null),
    [board],
  );
  const counts = useMemo(
    () => (board ? presetCounts(board, scope) : null),
    [board, scope],
  );

  const marketCol = useMemo<DataColumn<OppListed<OppMarket>>>(
    () => ({
      key: "title",
      label: t("市场"),
      locked: true,
      card: "head",
      wrap: true,
      minWidth: 260,
      firstDir: "asc",
      sortValue: (r) => r.title,
      csv: [
        { label: t("市场"), value: (r) => r.title },
        { label: "conditionId", value: (r) => r.conditionId },
        { label: t("品类"), value: (r) => r.category },
        { label: t("同场另有"), value: (r) => r.more },
      ],
      render: (r) => (
        <div className="mk-cell__body">
          <a
            href={`/market/${r.conditionId}`}
            target="_blank"
            rel="noreferrer"
            title={t("新标签打开市场卡")}
          >
            {r.title ?? r.conditionId.slice(0, 10)}
          </a>
          <div className="mk-cell__sub">
            <span>{catLabelFineT(t, r.category, r.subcategory)}</span>
            {r.eventTitle && r.eventTitle !== r.title ? (
              <>
                {" "}
                <span>{r.eventTitle}</span>
              </>
            ) : null}
            {r.more > 0 && r.eventSlug ? (
              <>
                {" "}
                <a
                  href={`/event/${encodeURIComponent(r.eventSlug)}`}
                  target="_blank"
                  rel="noreferrer"
                  title={t(
                    "同一场比赛、同一个事件只列最靠前的一个市场。点开看这个事件的全部市场。",
                  )}
                >
                  {t("同场还有 {n} 个", { n: count(r.more) })}
                </a>
              </>
            ) : null}
          </div>
        </div>
      ),
    }),
    [t],
  );

  // 阶梯倒挂（Y12 / T35）：这个市场是某条阈值阶梯倒挂的一腿时，扣费后每股最大的差额；点开是事件页的隐含分布。
  const ladderCol = useMemo<DataColumn<OppListed<OppMarket>>>(
    () => ({
      key: "ladder",
      label: t("阶梯倒挂"),
      tip: t(
        "这个市场是一条门槛阶梯里盘口倒挂的一腿：更该贵的那格卖一低于更该便宜的那格买一，扣过两边手续费每股还剩多少。细节在 /yield 的阶梯倒挂表和事件页。",
      ),
      align: "right",
      minor: true,
      sortValue: (r) => r.ladder?.edge ?? null,
      csv: [{ label: t("阶梯倒挂"), value: (r) => r.ladder?.edge ?? null }],
      render: (r) =>
        r.ladder ? (
          <a
            href={`/event/${encodeURIComponent(r.ladder.eventSlug)}`}
            target="_blank"
            rel="noreferrer"
          >
            +{priceCents(r.ladder.edge)}
          </a>
        ) : (
          <Dash />
        ),
    }),
    [t],
  );

  const sideText = (r: OppMarket, side: 0 | 1): string =>
    (side === 0 ? r.outcome0 : r.outcome1) ?? (side === 0 ? "Yes" : "No");

  const buyingCols = useMemo<DataColumn<OppListed<SmartBuyingRow>>[]>(
    () => [
      marketCol as DataColumn<OppListed<SmartBuyingRow>>,
      {
        key: "net",
        label: t("聪明钱 24h 净买入"),
        tip: t(
          "最近 24 个读全了的整点小时，池内钱包单笔 ≥ $2,000 的主动成交：流向这一边（买它、或卖另一边）减去流向另一边。",
        ),
        align: "right",
        sortValue: (r) => r.netUsd,
        bar: { kind: "amount", value: (r) => r.netUsd },
        render: (r) => (
          <span className="cell-stack">
            <span>
              {t("押 {o} {usd}", {
                o: sideText(r, r.side),
                usd: usdShort(r.netUsd),
              })}
            </span>
            <span className="cell-sub">
              {t("{n} 笔", { n: count(r.fills) })}
            </span>
          </span>
        ),
      },
      {
        key: "price",
        label: t("现价"),
        tip: t("这一边的现价（行情快照最新一轮）。"),
        align: "right",
        sortValue: (r) => r.sidePrice,
        render: (r) => priceCents(r.sidePrice),
      },
      {
        key: "avg",
        label: t("聪明钱均价"),
        tip: t(
          "聪明钱持仓快照里这一边的均价：成本合计 ÷ 股数合计（按股数加权）。",
        ),
        align: "right",
        sortValue: (r) => r.avgPrice,
        render: (r) => priceCents(r.avgPrice),
      },
      {
        key: "gap",
        label: t("离均价"),
        tip: t(
          "现价减聪明钱均价。只列 −10¢ 到 +3¢ 之间的：价格还没走远；负数是现价比它们的均价还便宜，低得更多的多半是这一边快输掉了，不列。",
        ),
        align: "right",
        firstDir: "asc",
        sortValue: (r) => r.gapCents,
        render: (r) => centsChange(r.gapCents / 100),
      },
      {
        key: "held",
        label: t("池内持有"),
        tip: t("聪明钱持仓快照里押这一边的池内钱包数和市值。"),
        align: "right",
        sortValue: (r) => r.valueUsd,
        render: (r) => (
          <span className="cell-stack">
            <span>{usdShort(r.valueUsd)}</span>
            <span className="cell-sub">
              {t("{n} 个钱包", { n: count(r.wallets) })}
            </span>
          </span>
        ),
      },
    ],
    // sideText 只读 t。
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [t, marketCol],
  );

  const vsCols = useMemo<DataColumn<OppListed<SmartVsOutsideRow>>[]>(
    () => [
      marketCol as DataColumn<OppListed<SmartVsOutsideRow>>,
      {
        key: "smartNet",
        label: t("聪明钱净持仓"),
        tip: t(
          "聪明钱持仓快照里两边市值的差：押的那一边减另一边。对冲（两边差不多大）的钱包不算在任何一边。",
        ),
        align: "right",
        sortValue: (r) => r.smartNetUsd,
        bar: { kind: "amount", value: (r) => r.smartNetUsd },
        render: (r) => (
          <span className="cell-stack">
            <span>
              {t("押 {o} {usd}", {
                o: sideText(r, r.smartSide),
                usd: usdShort(r.smartNetUsd),
              })}
            </span>
            <span className="cell-sub">
              {t("{a} 个钱包 vs {b} 个", {
                a: count(r.smartWallets[r.smartSide]),
                b: count(r.smartWallets[r.smartSide === 0 ? 1 : 0]),
              })}
            </span>
          </span>
        ),
      },
      {
        key: "outsideNet",
        label: t("池外持有人净持仓"),
        tip: t(
          "前 100 名持有人里不在聪明钱池子里的钱包，两边市值的差。持有人接口只给前 100 名，所以这是下限。",
        ),
        align: "right",
        sortValue: (r) => r.outsideNetUsd,
        render: (r) => (
          <span className="cell-stack">
            <span>
              {t("押 {o} ≥{usd}", {
                o: sideText(r, r.smartSide === 0 ? 1 : 0),
                usd: usdShort(r.outsideNetUsd),
              })}
            </span>
            <span className="cell-sub">
              {t("{o0} {a}，{o1} {b}", {
                o0: sideText(r, 0),
                a: usdShort(r.outsideUsd[0]),
                o1: sideText(r, 1),
                b: usdShort(r.outsideUsd[1]),
              })}
            </span>
          </span>
        ),
      },
      {
        key: "outsideAt",
        label: t("持有人读于"),
        tip: t(
          "池外那一份是什么时候读的：结算风险分那条循环读退出深度时顺手记下，未平仓量前 500 的市场大约 6 小时读一次。",
        ),
        align: "right",
        minor: true,
        sortValue: (r) => r.outsideAt,
        render: (r) => agoText(r.outsideAt, nowSec, t),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [t, marketCol, nowSec],
  );

  const tailCols = useMemo<DataColumn<OppListed<TailYieldRow>>[]>(
    () => [
      marketCol as DataColumn<OppListed<TailYieldRow>>,
      {
        key: "lead",
        label: t("领先"),
        tip: t("领先的那一边和它的展示价。"),
        align: "right",
        sortValue: (r) => r.lead,
        render: (r) => (
          <span className="cell-stack">
            <span>{priceCents(r.lead)}</span>
            <span className="cell-sub">{r.outcome ?? DASH}</span>
          </span>
        ),
      },
      {
        key: "entry",
        label: t("买进价"),
        tip: t("领先那一边的卖一。"),
        align: "right",
        sortValue: (r) => r.entry,
        render: (r) => priceCents(r.entry),
      },
      {
        key: "ret",
        label: t("到期收益"),
        tip: t("按卖一买进、拿到结算的收益率，扣过吃单手续费。"),
        align: "right",
        sortValue: (r) => r.ret,
        render: (r) => pctText(r.ret),
      },
      {
        key: "apr",
        label: t("年化"),
        tip: t(
          "到期收益按剩下的时间折成单利年化，和尾盘年化页同一个算法。离截止越近，年化越会被放大。",
        ),
        align: "right",
        sortValue: (r) => r.apr,
        render: (r) => pctText(r.apr),
      },
      {
        key: "end",
        label: t("截止"),
        tip: t("离写明的截止时间还有多久。"),
        align: "right",
        firstDir: "asc",
        sortValue: (r) => r.endTs,
        render: (r) => untilText(r.endTs, nowSec, t)?.text ?? DASH,
      },
      ...(board?.riskPublic
        ? [
            {
              key: "risk",
              label: t("结算风险"),
              tip: t(
                "结算风险分：高风险的已经从这张表里去掉，这里只剩低和中；没打过分的写横线。",
              ),
              align: "right" as const,
              sortValue: (r: TailYieldRow) =>
                r.risk === "mid" ? 1 : r.risk === "low" ? 0 : null,
              render: (r: TailYieldRow) =>
                r.risk == null ? (
                  <Dash />
                ) : r.risk === "mid" ? (
                  <Tag variant="warn">{t("中")}</Tag>
                ) : (
                  <Tag>{t("低")}</Tag>
                ),
            },
          ]
        : []),
    ],
    [t, marketCol, nowSec, board?.riskPublic],
  );

  const followCols = useMemo<DataColumn<OppListed<FollowRow>>[]>(
    () => [
      marketCol as DataColumn<OppListed<FollowRow>>,
      {
        key: "follow",
        label: t("可跟"),
        tip: t(
          "过去 24 小时这个市场的大额、聪明钱买入提醒里，跟单结论是「可跟」的条数。",
        ),
        align: "right",
        sortValue: (r) => r.follow,
        bar: { kind: "amount", value: (r) => r.follow },
        render: (r) => count(r.follow),
      },
      {
        key: "total",
        label: t("全部结论"),
        tip: t("同一段里所有结论的条数（含贵了、别追、不评）。"),
        align: "right",
        sortValue: (r) => r.total,
        render: (r) => count(r.total),
      },
      {
        key: "price",
        label: t("现价"),
        tip: t("第一个结果的现价（行情快照最新一轮）；不在快照里的写横线。"),
        align: "right",
        sortValue: (r) => r.price,
        render: (r) => num(priceCents(r.price)),
      },
      {
        key: "last",
        label: t("最近一条"),
        align: "right",
        sortValue: (r) => r.lastAt,
        render: (r) => agoText(r.lastAt, nowSec, t),
      },
    ],
    [t, marketCol, nowSec],
  );

  const buyingColsL = useMemo(
    () => [...buyingCols, ladderCol as DataColumn<OppListed<SmartBuyingRow>>],
    [buyingCols, ladderCol],
  );
  const vsColsL = useMemo(
    () => [...vsCols, ladderCol as DataColumn<OppListed<SmartVsOutsideRow>>],
    [vsCols, ladderCol],
  );
  const tailColsL = useMemo(
    () => [...tailCols, ladderCol as DataColumn<OppListed<TailYieldRow>>],
    [tailCols, ladderCol],
  );
  const followColsL = useMemo(
    () => [...followCols, ladderCol as DataColumn<OppListed<FollowRow>>],
    [followCols, ladderCol],
  );

  const filtersOn = filter.cat != null || filter.watch || filter.min > 2_000;
  const emptyFor = (why: string) =>
    filtersOn ? (
      <>
        <div>{t("没有符合这些条件的市场。")}</div>
        <button
          type="button"
          className="ds-btn ds-btn--sm"
          onClick={() => clearFilter()}
        >
          {t("清除筛选")}
        </button>
      </>
    ) : (
      <div>{why}</div>
    );

  const sort = sorts[preset];
  const onSort = (s: SortState) => setSorts((m) => ({ ...m, [preset]: s }));

  const table = (() => {
    if (!board) return null;
    switch (preset) {
      case "smartBuying":
        return (
          <DataTable<OppListed<SmartBuyingRow>>
            id="opp-smart-buying"
            ariaLabel={t("聪明钱在买，价格还没走远")}
            columns={buyingColsL}
            rows={filterOpp(board.smartBuying, scope, (r) => r.netUsd)}
            rowKey={(r) => r.conditionId}
            sort={sort}
            onSort={onSort}
            cap={100}
            capNarrow={30}
            empty={emptyFor(
              board.smartAt == null
                ? t(
                    "聪明钱持仓快照还没有，或者旧过 3 小时：这一张表要用它的均价。",
                  )
                : board.flowEnd == null
                  ? t("资金流还没有读全的整点小时。")
                  : t("现在没有聪明钱 24 小时净买入、价格又没走远的市场。"),
            )}
          />
        );
      case "smartVsOutside":
        return (
          <DataTable<OppListed<SmartVsOutsideRow>>
            id="opp-smart-vs-outside"
            ariaLabel={t("聪明钱和池外持有人方向相反")}
            columns={vsColsL}
            rows={filterOpp(board.smartVsOutside, scope, (r) => r.smartNetUsd)}
            rowKey={(r) => r.conditionId}
            sort={sort}
            onSort={onSort}
            cap={100}
            capNarrow={30}
            empty={emptyFor(
              board.outside.markets === 0
                ? t(
                    "池外持有人的读数还没有：结算风险分那条循环每 30 分钟读 60 个市场，开起来几个小时后才铺满。",
                  )
                : board.smartAt == null
                  ? t("聪明钱持仓快照还没有，或者旧过 3 小时。")
                  : t(
                      "现在没有聪明钱和池外持有人押反的市场（两边净额都要 ≥ $1,000）。",
                    ),
            )}
          />
        );
      case "tailYield":
        return (
          <DataTable<OppListed<TailYieldRow>>
            id="opp-tail-yield"
            ariaLabel={t("临近结算的高年化")}
            columns={tailColsL}
            rows={filterOpp(board.tailYield, scope, () => null)}
            rowKey={(r) => r.conditionId}
            sort={sort}
            onSort={onSort}
            cap={100}
            capNarrow={30}
            empty={emptyFor(t("现在没有领先一边到 90¢、算得出年化的市场。"))}
          />
        );
      case "follow":
        return (
          <DataTable<OppListed<FollowRow>>
            id="opp-follow"
            ariaLabel={t("可跟的提醒最多")}
            columns={followColsL}
            rows={filterOpp(board.follow, scope, () => null)}
            rowKey={(r) => r.conditionId}
            sort={sort}
            onSort={onSort}
            cap={100}
            capNarrow={30}
            empty={emptyFor(
              t(
                "过去 24 小时没有「可跟」结论、价格又在 5¢ 到 95¢ 之间的市场。追价门槛定下来之前，结论都是不评。",
              ),
            )}
          />
        );
    }
  })();

  const presetLabel: Record<OppPreset, string> = {
    smartBuying: t("聪明钱在买，价格还没走远"),
    smartVsOutside: t("聪明钱和池外持有人方向相反"),
    tailYield: t("临近结算的高年化"),
    follow: t("可跟的提醒最多"),
  };
  const presetDesc: Record<OppPreset, string> = {
    smartBuying: t(
      "聪明钱最近 24 小时在净买入一边，现价比它们的持仓均价高不到 3¢、低不过 10¢。按净买入额排。",
    ),
    smartVsOutside: t(
      "聪明钱的净持仓和前 100 名持有人里池外钱包的净持仓押在相反的两边。按聪明钱净持仓排。池外持有人只算前 100 名，是下限。",
    ),
    tailYield: board?.riskPublic
      ? t(
          "领先一边到了 90¢，按卖一买进拿到结算的年化，从高到低；结算风险为高的已去掉（这一轮去掉 {n} 个）。",
          { n: count(board.riskDropped) },
        )
      : t(
          "领先一边到了 90¢，按卖一买进拿到结算的年化，从高到低。和尾盘年化页同一个算法。",
        ),
    follow: t(
      "过去 24 小时跟单结论里「可跟」最多的市场。结论只是读数：追价多少、钱包跟不跟得上。",
    ),
  };

  return (
    <>
      <FilterBar
        dims={DIMS}
        ready={ready}
        filter={filter}
        onChange={patchFilter}
        onClear={clearFilter}
        cats={cats}
        watchCount={watch.list.length}
        caveat={
          <>
            <li>
              {t(
                "品类：四张表都只列这个品类的市场。品类下拉里的数是四张表里出现过的市场个数（归并到一场之前）。",
              )}
            </li>
            <li>
              {t(
                "最小金额：只管前两张表，聪明钱净买入或净持仓不到这个数的不列；后两张表不看金额。",
              )}
            </li>
            <li>
              {t("时间窗这一页没有：前两张和最后一张表固定看最近 24 小时。")}
            </li>
          </>
        }
      />
      <main className="ds-main ds-main--wide">
        <PageHead
          title={t("机会榜")}
          aside={
            <CaveatChip label={t("研究读数 · 不是信号")}>
              <ul style={{ margin: 0, paddingLeft: "1.2em" }}>
                <li>
                  {t(
                    "四张表都是本站已有读数的组合：资金流小时桶、聪明钱持仓快照、尾盘年化、跟单结论，打开这一页不调上游。",
                  )}
                </li>
                <li>
                  {t(
                    "「池外持有人」是前 100 名持有人里不在聪明钱池子里的钱包，不等于散户；持有人接口只给前 100 名，是下限。",
                  )}
                </li>
                <li>
                  {t(
                    "只列还没有结果的市场：除了临近结算那一张，现价都在 5¢ 到 95¢ 之间。同一场比赛、同一个事件只列最靠前的一行。",
                  )}
                </li>
                <li>{t("这一页不发告警、不进战绩，不是买卖建议。")}</li>
              </ul>
            </CaveatChip>
          }
          desc={t(
            "今天看什么：四个预设，各一张表。点市场名打开市场卡，下单前看一眼那里的读数条。",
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
            staleAt={board ? updatedAt : null}
            autoRetry={auto}
            onRetry={() => void load()}
          />
        ) : null}
        {!board && !error ? (
          <div className="ds-empty">{t("加载中…")}</div>
        ) : null}

        {board && board.asOf == null ? (
          <div className="ds-empty">
            {t(
              "还没有行情快照。引擎启动后大约 5 分钟出第一轮，之后每 5 分钟一轮。",
            )}
          </div>
        ) : null}

        {board && board.asOf != null ? (
          <>
            <div className="opp-toolbar">
              <Segmented<OppPreset>
                className="ds-segmented--wrap"
                ariaLabel={t("预设")}
                value={preset}
                onChange={setPreset}
                options={(
                  [
                    "smartBuying",
                    "smartVsOutside",
                    "tailYield",
                    "follow",
                  ] as const
                ).map((p) => ({
                  value: p,
                  label: counts
                    ? `${presetLabel[p]} · ${count(counts[p])}`
                    : presetLabel[p],
                }))}
              />
              <SaveScreen
                preset={preset}
                presetLabel={presetLabel[preset]}
                filter={filter}
              />
            </div>
            <p className="ds-hint" style={{ margin: "0 0 var(--s-3)" }}>
              {presetDesc[preset]}
            </p>
            {table}
            <div className="note-strip">
              <div>{t("「—」是没有读数，不是 0。")}</div>
              <div>
                {t(
                  "快照 {ago}；聪明钱持仓 {smart}；池外持有人覆盖 {n} 个市场。",
                  {
                    ago: agoText(board.asOf, nowSec, t),
                    smart:
                      board.smartAt == null
                        ? t("没有或旧过 3 小时")
                        : agoText(board.smartAt, nowSec, t),
                    n: count(board.outside.markets),
                  },
                )}
              </div>
            </div>
          </>
        ) : null}
      </main>
    </>
  );
}

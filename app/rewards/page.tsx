"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  REWARDS_MIN_CHOICES,
  type RewardBoardRow,
  type RewardsBoard,
  type RewardsMin,
} from "../../lib/rewardsBoard";
import { siteFilterEntries, type FilterDim } from "../../lib/siteFilterRules";
import { FilterBar } from "../filters/FilterBar";
import { useSiteFilter } from "../filters/siteFilterStore";
import { count, DASH, priceCents, usdShort } from "../format";
import { useLang } from "../i18n";
import { agoText, Dash, num } from "../markets/marketColumns";
import { DataTable, type DataColumn } from "../table/DataTable";
import type { SortState } from "../table/tableModel";
import {
  CaveatChip,
  catLabelFineT,
  LoadError,
  PageHead,
  RefreshControl,
  Segmented,
  StatCard,
  Tag,
} from "../ui";
import { buildQueryString, replaceUrlQuery } from "../urlQuery";
import { useWatchlist } from "../watchlist";
import {
  aprText,
  centsText,
  compText,
  dailyUsd,
  DEFAULT_REWARDS_QUERY,
  DEFAULT_REWARDS_SORT,
  estimateReason,
  inRewardsScope,
  isThinBook,
  parseRewardsQuery,
  rewardsCategoryOptions,
  rewardsQueryEntries,
  rewardsStats,
  shareText,
  type RewardsQuery,
} from "./rewardsView";

// 流动性奖励看板（Z4，2026-12-18）：Polymarket 给在中间价附近挂单的人发流动性奖励。这一页列出每个有奖励的
// 市场每天发多少、怎么才计分（最大价差、最小份数）、上游说竞争有多激烈，以及按这一刻的盘口估算在中间价上下
// 1¢ 各挂 $500 每天大概能分到多少。
//
// 数全部来自本地：/api/rewards（lib/rewardsBoard.ts），引擎每 30 分钟读一轮 CLOB 的奖励列表、读一次奖励前 200
// 的市场的盘口（lib/rewards.ts、lib/rewardsBooks.ts）。顶上的全局筛选条这一页只读品类和「只看自选」，在浏览器
// 里筛，自选的市场 id 不上传；「每日奖励至少」是这一页自己的，换一档重新拉一次。估算有门槛：盘口算出的竞争度
// 和上游的竞争度排名相关不到 0.6，估算两列不显示，页脚写原因。
//
// 只展示：不进告警、战绩、评分或信号总线。

/** 奖励列表 30 分钟一轮，接口缓存一分钟：5 分钟拉一次足够。 */
const REFRESH_MS = 5 * 60_000;
/** 这一页读全局筛选的哪几样。 */
const DIMS: readonly FilterDim[] = ["cat", "watch"];
const EST_KEYS = new Set(["estDaily", "estApr"]);

export default function RewardsPage() {
  const { t, lang } = useLang();
  const locale = lang === "en" ? "en-US" : "zh-CN";
  const [board, setBoard] = useState<RewardsBoard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [auto, setAuto] = useState(true);
  const [query, setQuery] = useState<RewardsQuery>(DEFAULT_REWARDS_QUERY);
  // 地址栏读过一次之后才拉、才往回写，否则挂载时先按默认档白拉一次、回写又把带来的参数抹掉。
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
    if (!hydrated) return;
    const mine = ++seq.current;
    setLoading(true);
    try {
      const res = await fetch(`/api/rewards?min=${query.min}`);
      const j = (await res.json()) as RewardsBoard & { error?: string };
      if (!res.ok || j.error) throw new Error(j.error ?? `HTTP ${res.status}`);
      if (mine !== seq.current) return;
      setBoard(j);
      setError(null);
      setUpdatedAt(new Date().toLocaleTimeString(locale, { hour12: false }));
    } catch (e) {
      if (mine !== seq.current) return;
      // 留着上一份数据，只把错误挂出来（DESIGN.md 的 keep-stale-on-error）。
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, [query.min, locale, hydrated]);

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
    setQuery(parseRewardsQuery(window.location.search));
    setHydrated(true);
  }, []);
  // 这一页自己的参数在前，全局筛选的在后；等于默认的都不写。
  useEffect(() => {
    if (!hydrated || !ready) return;
    replaceUrlQuery(
      buildQueryString([
        ...rewardsQueryEntries(query),
        ...siteFilterEntries(filter, DIMS),
      ]),
    );
  }, [query, filter, hydrated, ready]);

  const patch = useCallback(
    (p: Partial<RewardsQuery>) => setQuery((q) => ({ ...q, ...p })),
    [],
  );

  const nowSec = board?.nowSec ?? Math.floor(Date.now() / 1000);
  const watchSet = useMemo(() => new Set(watch.list), [watch.list]);
  const scope = useMemo(
    () => ({ cat: filter.cat, watch: filter.watch ? watchSet : null }),
    [filter.cat, filter.watch, watchSet],
  );
  const rows = useMemo(
    () => (board ? board.rows.filter((r) => inRewardsScope(r, scope)) : []),
    [board, scope],
  );
  const cats = useMemo(
    () => (board ? rewardsCategoryOptions(board.rows) : null),
    [board],
  );
  const stats = useMemo(() => rewardsStats(rows), [rows]);
  const showEst = board?.estimate === true;

  const thisYear = new Date(nowSec * 1000).getFullYear();
  const dateOnly = (sec: number): string => {
    const d = new Date(sec * 1000);
    return d.toLocaleDateString(locale, {
      ...(d.getFullYear() !== thisYear ? { year: "numeric" } : {}),
      month: "numeric",
      day: "numeric",
    });
  };
  const dateTime = (sec: number): string =>
    new Date(sec * 1000).toLocaleString(locale, {
      month: "numeric",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });

  // 估算两列藏着的时候，地址栏里按估算排的回到默认排序。
  const sort: SortState =
    query.sort && !(EST_KEYS.has(query.sort.key) && !showEst)
      ? query.sort
      : DEFAULT_REWARDS_SORT;

  const columns = useMemo<DataColumn<RewardBoardRow>[]>(() => {
    const cols: DataColumn<RewardBoardRow>[] = [
      {
        key: "market",
        label: t("市场"),
        locked: true,
        card: "head",
        wrap: true,
        minWidth: 280,
        firstDir: "asc",
        sortValue: (r) => r.question,
        csv: [
          { label: t("市场"), value: (r) => r.question },
          { label: "conditionId", value: (r) => r.conditionId },
          { label: t("品类"), value: (r) => r.category },
          { label: t("持仓奖励"), value: (r) => (r.holding ? 1 : 0) },
        ],
        render: (r) => (
          <div className="mk-cell__body">
            <Link href={`/market/${r.conditionId}`}>{r.question}</Link>
            {/* 各项之间的 {" "} 是折行的地方（见 globals.css 的 .mk-cell__sub）。 */}
            <div className="mk-cell__sub">
              <span>
                {r.category ? catLabelFineT(t, r.category, null) : t("其他")}
              </span>{" "}
              {r.holding ? (
                <span
                  title={t(
                    "这个市场也开了持仓奖励：按持仓市值给年化收益（Polymarket 12-09 起是 5%，会调整）。",
                  )}
                >
                  <Tag variant="brand">{t("持仓奖励")}</Tag>
                </span>
              ) : null}
            </div>
          </div>
        ),
      },
      {
        key: "rate",
        label: t("每日奖励"),
        tip: t(
          "这个市场每天发给挂单的人的奖励合计（美元），按每分钟抽样的挂单得分分给所有人。Polymarket 的奖励列表给的。",
        ),
        align: "right",
        sortValue: (r) => r.rate,
        bar: { kind: "amount", value: (r) => r.rate },
        render: (r) => dailyUsd(r.rate),
      },
      {
        key: "maxSpread",
        label: t("最大价差"),
        tip: t(
          "挂单离中间价在这个距离以内才计分（美分），越近分越高：离中间价 s、最大价差 v，一张单的分是 ((v − s) / v)² × 份数。",
        ),
        align: "right",
        firstDir: "asc",
        sortValue: (r) => r.maxSpread,
        render: (r) => centsText(r.maxSpread),
      },
      {
        key: "minSize",
        label: t("最小份数"),
        tip: t("一张挂单至少这么多份才计分。"),
        align: "right",
        firstDir: "asc",
        sortValue: (r) => r.minSize,
        render: (r) => count(r.minSize),
      },
      {
        key: "comp",
        label: t("官方竞争度"),
        tip: t(
          "Polymarket 给的 market_competitiveness，口径没公开：数越大，中间价附近够格的挂单越多，越难分到。0 是上游读到的那一刻没有够格的挂单。",
        ),
        align: "right",
        firstDir: "asc",
        sortValue: (r) => r.competitiveness,
        render: (r) => num(compText(r.competitiveness)),
      },
    ];
    if (showEst) {
      cols.push(
        {
          key: "estDaily",
          label: t("估算日收益"),
          tip: t(
            "在中间价上下 1¢ 各挂 $500（Yes 的买单和 No 的买单，共 $1,000），按这一刻的盘口和官方公式，每天大概分到多少。只算每日奖励前 200 的市场；盘口在变、别人也会进来，实际所得通常更少。",
          ),
          align: "right",
          sortValue: (r) => r.est?.daily ?? null,
          render: (r) =>
            r.est ? (
              <span className="cell-stack">
                <span>{dailyUsd(r.est.daily)}</span>
                <span
                  className="cell-sub"
                  style={{ whiteSpace: "nowrap" }}
                  title={t(
                    "这两张单占盘口上全体计分的比例。过半是盘口薄：够条件的挂单很少，别人一进来，估算会掉很多。",
                  )}
                >
                  {t("占全体 {share}", { share: shareText(r.est.share) })}
                </span>
                {r.est.oneSided ? (
                  <span
                    className="cell-sub"
                    title={t(
                      "$500 只在一边够最小份数：中间价在 10¢–90¢ 之间，官方规则按三分之一算；在这之外一分不得。",
                    )}
                  >
                    {t("只一边计分")}
                  </span>
                ) : null}
              </span>
            ) : (
              <span
                title={t(
                  "没有估算：不在每日奖励前 200（只读这些市场的盘口），或盘口读数旧了、有一边没人挂单。",
                )}
              >
                <Dash />
              </span>
            ),
        },
        {
          key: "estApr",
          label: t("估算年化"),
          tip: t(
            "估算日收益 × 365 ÷ $1,000 本金。只按这一刻的盘口，不是承诺的收益。",
          ),
          align: "right",
          sortValue: (r) => r.est?.apr ?? null,
          render: (r) =>
            r.est ? (
              <span className="cell-stack">
                <span>{aprText(r.est.apr)}</span>
                {isThinBook(r.est.share) ? (
                  <span
                    className="cell-sub"
                    title={t(
                      "两张单会占全体计分的一半以上：够条件的挂单很少，别人一进来，这个年化会掉很多。",
                    )}
                  >
                    {t("盘口薄")}
                  </span>
                ) : null}
              </span>
            ) : (
              <Dash />
            ),
        },
      );
    }
    cols.push(
      {
        key: "spread",
        label: t("当前价差"),
        tip: t("奖励列表那一轮上游给的买一卖一价差。"),
        align: "right",
        minor: true,
        firstDir: "asc",
        sortValue: (r) => r.spread,
        render: (r) =>
          r.spread == null ? <Dash /> : centsText(r.spread * 100),
      },
      {
        key: "price",
        label: t("现价"),
        tip: t(
          "第一个结果的价，奖励列表那一轮上游给的。中间价在 10¢–90¢ 之外，只挂一边不计分。",
        ),
        align: "right",
        minor: true,
        sortValue: (r) => r.price,
        render: (r) =>
          r.price == null ? (
            <Dash />
          ) : (
            <span className="cell-stack">
              <span>{priceCents(r.price)}</span>
              {r.outcome && r.outcome !== "Yes" ? (
                <span className="cell-sub">{r.outcome}</span>
              ) : null}
            </span>
          ),
      },
      {
        key: "vol24",
        label: t("24 小时成交"),
        align: "right",
        minor: true,
        sortValue: (r) => r.vol24,
        render: (r) => num(usdShort(r.vol24)),
      },
      {
        key: "end",
        label: t("截止"),
        tip: t("市场写明的截止日，按你这台设备的时区写。"),
        minor: true,
        firstDir: "asc",
        sortValue: (r) => r.marketEnd,
        render: (r) => (r.marketEnd == null ? <Dash /> : dateOnly(r.marketEnd)),
      },
    );
    return cols;
    // dateOnly 只读 nowSec、locale。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t, showEst, nowSec, locale]);

  const scoped = filter.cat != null || filter.watch;
  const watchEmpty = filter.watch && watch.ready && watch.list.length === 0;
  const minLabel = (m: RewardsMin): string =>
    m === 1 ? t("全部") : t("${n} 以上", { n: m });
  const empty = watchEmpty ? (
    <>
      <div>
        {t(
          "还没有自选市场。先关掉「只看自选」，在总表里点市场名前面的 ☆ 把市场加进来。",
        )}
      </div>
      <button
        type="button"
        className="ds-btn ds-btn--sm"
        onClick={() => patchFilter({ watch: false })}
      >
        {t("看全部市场")}
      </button>
    </>
  ) : board && board.readAt == null ? (
    <div>
      {t(
        "还没读到过奖励列表：引擎启动后半小时内跑第一轮，之后每 30 分钟一轮。",
      )}
    </div>
  ) : scoped ? (
    <>
      <div>{t("筛出来的市场里没有符合这一档每日奖励的。")}</div>
      <button
        type="button"
        className="ds-btn ds-btn--sm"
        onClick={() => patchFilter({ cat: null, watch: false })}
      >
        {t("清除筛选")}
      </button>
    </>
  ) : (
    <div>{t("没有每日奖励在这一档以上的市场。")}</div>
  );

  const reason = board ? estimateReason(board) : null;
  const estimateNote = (): string | null => {
    if (!board || reason == null) return null;
    const c = board.check;
    if (reason === "shown" && c) {
      return t(
        "估算：在中间价上下 1¢ 各挂 $500（共 $1,000），按这一刻的盘口和官方公式算分到的份额，只读每日奖励前 200 的市场的盘口，每 30 分钟一次。用盘口算出的竞争度和 Polymarket 给的竞争度，在前 100 个市场上排名相关 {rho}（{n} 个市场），过了 0.6 的门槛。",
        { rho: (c.rho ?? 0).toFixed(2), n: count(c.n) },
      );
    }
    if (reason === "unread") {
      return t(
        "收益估算没显示：还没读过盘口。引擎每 30 分钟读一次每日奖励前 200 的市场的盘口。",
      );
    }
    if (reason === "few" && c) {
      return t(
        "收益估算没显示：这一轮盘口和官方竞争度都有读数的市场只有 {n} 个，不够 30 个，没法核对估算准不准。",
        { n: count(c.n) },
      );
    }
    if (reason === "low" && c) {
      return t(
        "收益估算没显示：用盘口按官方公式算出的竞争度，和 Polymarket 给的竞争度在前 100 个市场上排名相关只有 {rho}（{n} 个市场），不到 0.6，估算不可信。",
        { rho: (c.rho ?? 0).toFixed(2), n: count(c.n) },
      );
    }
    if (reason === "stale" && c) {
      return t("收益估算没显示：盘口读数停在 {time}，超过 100 分钟没更新。", {
        time: dateTime(c.at),
      });
    }
    return null;
  };

  const readLine = (): string | null => {
    if (!board || board.readAt == null) return null;
    return t(
      "奖励列表 {ago}读的（每 30 分钟一轮）：每天 ≥ $1 的市场 {n} 个，每天合计 {usd}。",
      {
        ago: agoText(board.readAt, nowSec, t),
        n: count(board.markets),
        usd: dailyUsd(board.totalRate),
      },
    );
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
                "品类：表和上面的「筛出来的」几格只算这个品类的（品类是 Polymarket 的，按市场所属的事件）。品类下拉里的数是这一档每日奖励以上的市场。",
              )}
            </li>
            <li>
              {t("「只看自选」：只列你自选里的市场；自选的市场 id 不上传。")}
            </li>
            <li>
              {t(
                "时间窗和最小金额这一页没有：奖励按天发，这一页按每日奖励筛（表上面的那一排按钮）。",
              )}
            </li>
          </>
        }
      />
      <main className="ds-main ds-main--wide">
        <PageHead
          title={t("流动性奖励")}
          aside={
            <CaveatChip label={t("研究读数 · 不是建议")}>
              <ul style={{ margin: 0, paddingLeft: "1.2em" }}>
                <li>
                  {t(
                    "Polymarket 给在中间价附近挂单的人发流动性奖励：每个市场每天一笔，按每分钟抽样的挂单得分分给所有人。每日奖励、最大价差、最小份数、竞争度都来自 Polymarket CLOB 的奖励列表，本站每 30 分钟读一轮，只存每天 ≥ $1 的市场。",
                  )}
                </li>
                <li>
                  {t(
                    "官方竞争度（market_competitiveness）的口径 Polymarket 没公开，只能看个大小：数越大，中间价附近够格的挂单越多。",
                  )}
                </li>
                <li>
                  {t(
                    "估算按官方公式：一张单的分 = ((最大价差 − 离中间价的距离) / 最大价差)² × 份数；中间价在 10¢–90¢ 之间只挂一边按三分之一算，之外两边都要挂。全体的分是把整本盘口当成一个人算的，和真实的分母有出入；只用这一刻的盘口，盘口在变、别人也会进来，实际所得通常更少。两张单占全体一半以上的标「盘口薄」：年化动辄上千，但只要有人挂进来就会掉下去。",
                  )}
                </li>
                <li>
                  {t(
                    "这一页只是读数，不是做市建议：挂单会被成交，价格变动可能让你亏掉比奖励多得多的钱。",
                  )}
                </li>
              </ul>
            </CaveatChip>
          }
          desc={t(
            "哪些市场的流动性奖励多、竞争少，在中间价附近挂 $1,000 大概每天能分到多少。",
          )}
          actions={
            <RefreshControl
              updatedAt={updatedAt}
              loading={loading}
              failed={error != null}
              auto={auto}
              onAutoChange={setAuto}
              intervalLabel={t("每 5 分钟自动刷新")}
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

        {board ? (
          <>
            {board.stale && board.readAt != null ? (
              <div
                className="ds-callout ds-callout--warn"
                style={{ marginBottom: "var(--s-4)" }}
              >
                {t(
                  "奖励列表上一次读到是 {time}（{ago}），超过 100 分钟没更新；下面是那一刻的数。",
                  {
                    time: dateTime(board.readAt),
                    ago: agoText(board.readAt, nowSec, t),
                  },
                )}
              </div>
            ) : null}

            <section
              className="kpi kpi--four"
              style={{ marginBottom: "var(--s-5)" }}
            >
              <StatCard label={t("有奖励的市场")}>
                <div className="kpi-value">{count(board.markets)}</div>
                <div className="kpi-sub">
                  {t("全站每天合计 {usd}", {
                    usd: dailyUsd(board.totalRate),
                  })}
                </div>
              </StatCard>
              <StatCard label={t("筛出来的")}>
                <div className="kpi-value">{count(stats.markets)}</div>
                <div className="kpi-sub">
                  {t("每天合计 {usd}", { usd: dailyUsd(stats.totalRate) })}
                </div>
              </StatCard>
              <StatCard label={t("官方竞争度为 0")}>
                <div className="kpi-value">{count(stats.zeroComp)}</div>
                <div className="kpi-sub">
                  {t("筛出来的里面，每天合计 {usd}", {
                    usd: dailyUsd(stats.zeroCompRate),
                  })}
                </div>
              </StatCard>
              <StatCard label={t("收益估算")}>
                <div className="kpi-value">
                  {reason === "shown" ? t("显示中") : t("没显示")}
                </div>
                <div className="kpi-sub">
                  {reason === "shown" && board.check
                    ? t("排名相关 {rho}，{n} 个市场有估算", {
                        rho: (board.check.rho ?? 0).toFixed(2),
                        n: count(stats.withEst),
                      })
                    : reason === "low" && board.check
                      ? t("排名相关 {rho}，不到 0.6", {
                          rho: (board.check.rho ?? 0).toFixed(2),
                        })
                      : reason === "stale"
                        ? t("盘口读数旧了")
                        : reason === "few"
                          ? t("能核对的市场不够")
                          : t("还没读过盘口")}
                </div>
              </StatCard>
            </section>

            <DataTable<RewardBoardRow>
              id="rewards-markets"
              ariaLabel={t("流动性奖励")}
              columns={columns}
              rows={rows}
              rowKey={(r) => r.conditionId}
              sort={sort}
              onSort={(s) => patch({ sort: s })}
              empty={empty}
              cap={100}
              capNarrow={30}
              csvName="rewards"
              toolbar={
                <Segmented<RewardsMin>
                  ariaLabel={t("每日奖励至少")}
                  options={REWARDS_MIN_CHOICES.map((m) => ({
                    value: m,
                    label: minLabel(m),
                  }))}
                  value={query.min}
                  onChange={(min) => patch({ min })}
                />
              }
              footer={
                <div className="note-strip">
                  <div>{readLine() ?? DASH}</div>
                  {estimateNote() ? <div>{estimateNote()}</div> : null}
                </div>
              }
            />

            <div className="note-strip">
              <div>
                {t(
                  "「—」是没有读数，不是 0。每日奖励、最大价差、最小份数、竞争度、价差、现价、24 小时成交都是奖励列表那一轮 Polymarket 给的数。",
                )}
              </div>
              <div>
                <Link href="/yield">{t("尾盘年化与加总偏离")} →</Link>
              </div>
            </div>
          </>
        ) : null}
      </main>
    </>
  );
}

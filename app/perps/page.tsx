"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PerpsBoard, PerpsBoardRow } from "../../lib/perps/board";
import { PERPS_CATEGORY_LABEL } from "../../lib/perps/categories";
import {
  count,
  DASH,
  pctChange,
  toneOf,
  TONE_COLOR,
  usdShort,
} from "../format";
import { Panel } from "../home/Panel";
import { useLang } from "../i18n";
import { agoText, Dash, num } from "../markets/marketColumns";
import { DataTable, type DataColumn } from "../table/DataTable";
import type { SortState } from "../table/tableModel";
import {
  CaveatChip,
  LoadError,
  PageHead,
  RefreshControl,
  Segmented,
  StatCard,
  Tag,
} from "../ui";
import { buildQueryString, replaceUrlQuery } from "../urlQuery";
import { OpensIn, opensAtText } from "./OpensIn";
import {
  filterPerpsRows,
  fundingAnnualText,
  fundingIntervalKey,
  fundingRateText,
  markGapText,
  parsePerpsCat,
  perpsCatCounts,
  perpsPriceText,
  type PerpsCatFilter,
} from "./perpsView";

// 永续总表（Y6，T27，2026-12-17）：Polymarket 永续合约的全部品种一页看完，点名字进品种页。
//
// 数全部来自本地：/api/perps/board（lib/perps/board.ts），是引擎的永续采集循环（T7）每分钟读的行情、
// 每 5 分钟读的大户仓位和 24 小时统计、每小时读的品种信息（Z2 之前每天一次）和每天读的全站统计。页面每 60 秒拉一次。
//
// 只展示：永续数据这一期不进告警、战绩、带 key 的对外接口和 CSV 导出（表格没有「导出 CSV」）。
//
// Z2：上游先上架、后开盘的品种（品种信息带 opens_at，还没到点）不进总表，单列在表上方「即将开盘」：品种、品类、
// 最高杠杆、开盘时间和倒计时；不计入品种数、未平仓合计和品类计数。过了开盘时间，下一次刷新回到总表。

const REFRESH_MS = 60_000;
const DEFAULT_SORT: SortState = { key: "oi", dir: "desc" };

function Change({ v }: { v: number | null }) {
  if (v == null) return <Dash />;
  return <span style={{ color: TONE_COLOR[toneOf(v)] }}>{pctChange(v)}</span>;
}

export default function PerpsPage() {
  const { t, lang } = useLang();
  const locale = lang === "en" ? "en-US" : "zh-CN";
  const [board, setBoard] = useState<PerpsBoard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [auto, setAuto] = useState(true);
  const [cat, setCat] = useState<PerpsCatFilter>("all");
  const [sort, setSort] = useState<SortState>(DEFAULT_SORT);
  const [hydrated, setHydrated] = useState(false);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    setLoading(true);
    try {
      const res = await fetch("/api/perps/board");
      const j = (await res.json()) as PerpsBoard & { error?: string };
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
    setCat(
      parsePerpsCat(new URLSearchParams(window.location.search).get("cat")),
    );
    setHydrated(true);
  }, []);
  useEffect(() => {
    if (!hydrated) return;
    replaceUrlQuery(buildQueryString(cat === "all" ? [] : [["cat", cat]]));
  }, [cat, hydrated]);

  const nowSec = board?.updatedAt ?? Math.floor(Date.now() / 1000);
  const rows = useMemo(
    () => (board ? filterPerpsRows(board.rows, cat) : []),
    [board, cat],
  );
  const cats = useMemo(
    () => (board ? perpsCatCounts(board.rows) : []),
    [board],
  );
  const catName = (c: PerpsCatFilter) =>
    c === "all" ? t("全部") : t(PERPS_CATEGORY_LABEL[c]);

  const columns = useMemo<DataColumn<PerpsBoardRow>[]>(
    () => [
      {
        key: "symbol",
        label: t("品种"),
        locked: true,
        card: "head",
        minWidth: 150,
        firstDir: "asc",
        sortValue: (r) => r.display,
        render: (r) => (
          <div className="mk-cell__body">
            <Link href={`/perps/${encodeURIComponent(r.slug)}`}>
              {r.display}
            </Link>
            <div className="mk-cell__sub">
              <span>{t(PERPS_CATEGORY_LABEL[r.category])}</span>{" "}
              {r.maxLeverage != null ? (
                <span>{t("最高 {n} 倍", { n: r.maxLeverage })}</span>
              ) : null}{" "}
              {r.closeOnly ? (
                <span
                  title={t(
                    "上游把这个品种设成只能平仓：不能开新仓，已有的仓位可以平。",
                  )}
                >
                  <Tag variant="warn">{t("只能平仓")}</Tag>
                </span>
              ) : null}
            </div>
          </div>
        ),
      },
      {
        key: "price",
        label: t("标记价"),
        tip: t("上游的标记价（算盈亏和清算用的价），每分钟读一次。"),
        align: "right",
        sortValue: (r) => r.markPrice,
        render: (r) => num(perpsPriceText(r.markPrice)),
      },
      {
        key: "ch1h",
        label: t("1h 涨跌"),
        tip: t(
          "现在的标记价对 60 分钟前那一分钟的标记价；那一分钟没读到就往前找最多 5 分钟，再没有是「—」。",
        ),
        align: "right",
        sortValue: (r) => r.change1h,
        render: (r) => <Change v={r.change1h} />,
      },
      {
        key: "ch24h",
        label: t("24h 涨跌"),
        tip: t(
          "现在的标记价对 24 小时前那一分钟的标记价，找法同 1h 涨跌。本站记录不满 24 小时的时候是「—」。",
        ),
        align: "right",
        sortValue: (r) => r.change24h,
        render: (r) => <Change v={r.change24h} />,
      },
      {
        key: "oi",
        label: t("未平仓"),
        tip: t(
          "未平仓合约数 × 标记价，美元。下面一行是和 24 小时前比的变化（找法同 24h 涨跌）。",
        ),
        align: "right",
        sortValue: (r) => r.oiUsd,
        bar: { kind: "amount", value: (r) => r.oiUsd },
        render: (r) => (
          <span className="cell-stack">
            <span>{num(usdShort(r.oiUsd))}</span>
            {r.oiChange24h != null ? (
              <span className="cell-sub">
                <Change v={r.oiChange24h} />
              </span>
            ) : null}
          </span>
        ),
      },
      {
        key: "vol",
        label: t("24h 成交"),
        tip: t(
          "上游统计的这个品种近 24 小时成交额，本站每 5 分钟读一次；15 分钟没读到就是「—」，不显示旧数。",
        ),
        align: "right",
        sortValue: (r) => r.volume24h,
        render: (r) => num(usdShort(r.volume24h)),
      },
      {
        key: "funding",
        label: t("资金费率"),
        tip: t(
          "上游给的当期资金费率，正的是多头付给空头、负的是空头付给多头。下面一行是年化：每期费率 × 一年的期数（每小时一期就是 × 8,760），不算复利。",
        ),
        align: "right",
        sortValue: (r) => r.fundingRate,
        render: (r) => {
          if (r.fundingRate == null) return <Dash />;
          const iv = fundingIntervalKey(r.fundingIntervalSec);
          return (
            <span
              className="cell-stack"
              title={
                r.fundingIntervalAssumed
                  ? t("没读到结算间隔，按每小时一期算年化。")
                  : t("结算间隔：{iv}", {
                      iv: t(iv.key, iv.n != null ? { n: iv.n } : undefined),
                    })
              }
            >
              <span style={{ color: TONE_COLOR[toneOf(r.fundingRate)] }}>
                {fundingRateText(r.fundingRate)}
              </span>
              <span className="cell-sub">
                {t("年化 {v}", { v: fundingAnnualText(r.fundingAnnual) })}
                {r.fundingIntervalAssumed ? "*" : ""}
              </span>
            </span>
          );
        },
      },
      {
        key: "accounts",
        label: t("多空人数"),
        tip: t(
          "上游行情里的持多、持空账户数。上游文档没写这两个数，读不到是「—」。",
        ),
        align: "right",
        minor: true,
        sortValue: (r) =>
          r.longCount == null && r.shortCount == null
            ? null
            : (r.longCount ?? 0) + (r.shortCount ?? 0),
        render: (r) =>
          r.longCount == null && r.shortCount == null ? (
            <Dash />
          ) : (
            <span className="cell-stack">
              <span>
                {count(r.longCount)} / {count(r.shortCount)}
              </span>
              <span className="cell-sub">{t("多 / 空")}</span>
            </span>
          ),
      },
      {
        key: "whales",
        label: t("大户多空"),
        tip: t(
          "最近一轮大户仓位里（本站每 5 分钟读一次上游的大户仓位榜），这个品种多头、空头的名义价值合计。这一轮这个品种没有读到是「—」。",
        ),
        align: "right",
        sortValue: (r) =>
          r.whaleLongUsd == null || r.whaleShortUsd == null
            ? null
            : r.whaleLongUsd - r.whaleShortUsd,
        bar: {
          kind: "split",
          tone: "trade",
          value: (r) =>
            r.whaleLongUsd == null || r.whaleShortUsd == null
              ? null
              : [r.whaleLongUsd, r.whaleShortUsd],
        },
        render: (r) =>
          r.whaleLongUsd == null || r.whaleShortUsd == null ? (
            <Dash />
          ) : (
            <span className="cell-stack">
              <span>
                {usdShort(r.whaleLongUsd)} / {usdShort(r.whaleShortUsd)}
              </span>
              <span className="cell-sub">{t("多 / 空")}</span>
            </span>
          ),
      },
      {
        key: "gap",
        label: t("标记 / 指数偏离"),
        tip: t(
          "标记价相对指数价（多个现货来源的参考价）偏离多少。偏得多说明合约价和现货价拉开了。",
        ),
        align: "right",
        minor: true,
        sortValue: (r) =>
          r.markIndexGap == null ? null : Math.abs(r.markIndexGap),
        render: (r) => num(markGapText(r.markIndexGap)),
      },
    ],
    [t],
  );

  const k = board?.kpis;
  return (
    <main className="ds-main ds-main--wide">
      <PageHead
        title={t("永续总表")}
        aside={
          <CaveatChip label={t("研究读数 · 不是建议")}>
            <ul style={{ margin: 0, paddingLeft: "1.2em" }}>
              <li>
                {t(
                  "数全部来自 Polymarket 永续合约公开的行情接口：本站每分钟读一次行情，每 5 分钟读一次每个品种的大户仓位和 24 小时统计，每小时读一次品种信息，每天读一次全站统计。",
                )}
              </li>
              <li>
                {t(
                  "1h、24h 涨跌和未平仓变化是拿本站自己记下的分钟读数比的，本站开始记录不满 24 小时的品种是「—」。",
                )}
              </li>
              <li>
                {t(
                  "品类用上游给的（加密、美股、商品、指数），未上市公司单列 Pre-IPO；上游没给品类的归「其他」。已下架的品种不列。",
                )}
              </li>
              <li>
                {t(
                  "这一页不发告警、不进战绩，这一页的数也不进数据接口和 CSV 导出（永续数据里只有爆仓进了数据接口）。",
                )}
              </li>
            </ul>
          </CaveatChip>
        }
        desc={t(
          "Polymarket 永续合约的全部品种：价格、涨跌、未平仓、资金费率和大户多空，点品种名看历史曲线和大户仓位。",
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
      {!board && !error ? <div className="ds-empty">{t("加载中…")}</div> : null}

      {board && board.asOf == null ? (
        <div className="ds-empty">
          {t(
            "还没有永续行情。引擎的永续采集循环启动后大约 1 分钟出第一轮，之后每分钟一轮。",
          )}
        </div>
      ) : null}

      {board && board.asOf != null && k ? (
        <>
          {board.stale ? (
            <div
              className="ds-callout ds-callout--warn"
              style={{ marginBottom: "var(--s-4)" }}
            >
              {t(
                "永续行情停在 {ago}，表里是那一刻的数。采集恢复之后这里会自己接上。",
                { ago: agoText(board.asOf, nowSec, t) },
              )}
            </div>
          ) : null}

          <section
            className="kpi kpi--four"
            style={{ marginBottom: "var(--s-5)" }}
          >
            <StatCard label={t("24h 成交")}>
              <div className="kpi-value">{usdShort(k.volume24h)}</div>
              <div className="kpi-sub">{t("各品种合计")}</div>
            </StatCard>
            <StatCard label={t("未平仓合计")}>
              <div className="kpi-value">{usdShort(k.oiUsd)}</div>
              <div className="kpi-sub">
                {t("{n} 个品种", { n: count(board.rows.length) })}
              </div>
            </StatCard>
            <StatCard label={t("一天手续费")}>
              <div className="kpi-value">{usdShort(k.fees)}</div>
              <div className="kpi-sub">
                {k.feesDay
                  ? t("{day}（UTC）全站", { day: k.feesDay })
                  : t("还没读到全站统计")}
              </div>
            </StatCard>
            <StatCard label={t("本周盈亏榜账户")}>
              <div className="kpi-value">{count(k.weekBoardAccounts)}</div>
              <div className="kpi-sub">
                {k.weekBoardDay
                  ? t("上游周榜上的账户数，{day} 读", { day: k.weekBoardDay })
                  : t("每天读一次")}
              </div>
            </StatCard>
          </section>

          {board.upcoming.length > 0 ? (
            <Panel
              className="perps-upcoming-panel"
              title={t("即将开盘")}
              caveat={t(
                "上游已经上架、还没开盘的品种：开盘前不能下单，没有成交和未平仓，标记价只是参考。不计入上面的品种数、未平仓合计和下面的品类计数，过了开盘时间回到总表。",
              )}
            >
              <ul className="perps-upcoming">
                {board.upcoming.map((r) => (
                  <li key={r.instrumentId} className="perps-upcoming__item">
                    <Link href={`/perps/${encodeURIComponent(r.slug)}`}>
                      {r.display}
                    </Link>
                    <span className="muted">
                      {t(PERPS_CATEGORY_LABEL[r.category])}
                      {r.maxLeverage != null
                        ? ` · ${t("最高 {n} 倍", { n: r.maxLeverage })}`
                        : ""}
                    </span>
                    <span>
                      {t("{time} 开盘", {
                        time: opensAtText(r.opensAt!, lang),
                      })}
                    </span>
                    <OpensIn at={r.opensAt!} />
                  </li>
                ))}
              </ul>
            </Panel>
          ) : null}

          <DataTable<PerpsBoardRow>
            id="perps-board"
            ariaLabel={t("永续总表")}
            columns={columns}
            rows={rows}
            rowKey={(r) => String(r.instrumentId)}
            sort={sort}
            onSort={setSort}
            cap={200}
            capNarrow={40}
            exportable={false}
            empty={
              <div className="ds-empty">{t("这个品类现在没有品种。")}</div>
            }
            toolbar={
              <Segmented<PerpsCatFilter>
                ariaLabel={t("品类")}
                options={cats.map((c) => ({
                  value: c.cat,
                  label: `${catName(c.cat)} ${c.n}`,
                }))}
                value={cat}
                onChange={setCat}
              />
            }
          />

          <div className="note-strip">
            <div>
              {t(
                "「—」是没有读数，不是 0。带 * 的年化是没读到结算间隔、按每小时一期算的。",
              )}
            </div>
            <div>
              {t("行情 {ago}；大户仓位 {round}。", {
                ago: agoText(board.asOf, nowSec, t),
                round:
                  board.positionsRound != null
                    ? agoText(board.positionsRound, nowSec, t)
                    : DASH,
              })}
            </div>
          </div>
        </>
      ) : null}
    </main>
  );
}

"use client";

import Link, { SiteA } from "../Link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CategoryStat } from "../../lib/categoryBoard";
import type { CategoryIndex } from "../../lib/categoryMultiples";
import { categoryHref } from "../../lib/categoryRules";
import { subLabel } from "../../lib/categoryLabel";
import { FILTER_CAT_OTHER } from "../../lib/siteFilterRules";
import { count, pctChange, priceCents, usdShort } from "../format";
import { useLang } from "../i18n";
import {
  agoText,
  Dash,
  namedOutcome,
  num,
  Toned,
} from "../markets/marketColumns";
import { DataTable, type DataColumn } from "../table/DataTable";
import type { SortState } from "../table/tableModel";
import {
  CaveatChip,
  catLabelFineT,
  LoadError,
  PageHead,
  RefreshControl,
} from "../ui";
import { CategoryMultiples } from "./CategoryMultiples";
import { changeOf, shareOf, topSubs } from "./categoryView";

// 品类看板的首页(Coinglass 方向第三期 ② G23,2026-11-11):每个品类一行,点进去是那个
// 品类自己的一页(/category/[slug])。
//
// 数全部来自本地:/api/category(lib/categoryBoard.ts)从行情快照、分品类的整点合计、
// 大单小时桶、聪明钱持仓快照现算,零上游。这一页的数都是固定口径(24 小时、单笔
// $2,000 以上),说的是每个品类的全部,所以不放全局筛选条;品类页上跟着筛选条走的那几块
// (异动、热力图、总表)在那一页。表格上方是品类小倍图(图表化 V14,./CategoryMultiples.tsx):
// 一个品类一张小卡,近 30 天的成交和近 7 天的未平仓量,同一个指标一把刻度。
//
// 只展示:这里没有任何一个数会进告警、战绩、评分或信号总线。

const REFRESH_MS = 60_000;
/** 金额的变化不到 0.05% 显示成「0.0%」,颜色也跟着持平。 */
const FLAT_PCT = 0.0005;
const DEFAULT_SORT: SortState = { key: "vol24", dir: "desc" };

export default function CategoryIndexPage() {
  const { t, lang } = useLang();
  const locale = lang === "en" ? "en-US" : "zh-CN";
  const [board, setBoard] = useState<CategoryIndex | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [auto, setAuto] = useState(true);
  const [sort, setSort] = useState<SortState>(DEFAULT_SORT);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    setLoading(true);
    try {
      const res = await fetch("/api/category");
      const j = (await res.json()) as CategoryIndex & { error?: string };
      if (!res.ok || j.error) throw new Error(j.error ?? `HTTP ${res.status}`);
      if (mine !== seq.current) return;
      setBoard(j);
      setError(null);
      setUpdatedAt(new Date().toLocaleTimeString(locale, { hour12: false }));
    } catch (e) {
      if (mine !== seq.current) return;
      // 留着上一份数据,只把错误挂出来(DESIGN.md 的 keep-stale-on-error)。
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, [locale]);

  useEffect(() => {
    void load();
  }, [load]);

  // 快照 5 分钟一轮,接口缓存半分钟:一分钟拉一次足够。标签页在后台时不拉。
  useEffect(() => {
    if (!auto) return;
    const id = setInterval(() => {
      if (!document.hidden) void load();
    }, REFRESH_MS);
    return () => clearInterval(id);
  }, [auto, load]);

  const nowSec = board?.nowSec ?? Math.floor(Date.now() / 1000);
  const total = board?.vol24 ?? null;
  const catName = useCallback(
    (key: string): string =>
      key === FILTER_CAT_OTHER ? t("其他") : catLabelFineT(t, key, null),
    [t],
  );
  const rows = board?.rows;
  const rowKeys = useMemo(() => (rows ?? []).map((r) => r.key), [rows]);

  const columns = useMemo<DataColumn<CategoryStat>[]>(
    () => [
      {
        key: "name",
        label: t("品类"),
        locked: true,
        card: "head",
        wrap: true,
        minWidth: 200,
        firstDir: "asc",
        sortValue: (r) => catName(r.key),
        csv: [
          // 和别的总表一样给 gamma 的品类名(不翻译);「其他」那一桶没有名字,写「其他」。
          {
            label: t("品类"),
            value: (r) => (r.key === FILTER_CAT_OTHER ? t("其他") : r.key),
          },
          { label: t("市场数"), value: (r) => r.markets },
          { label: t("事件数"), value: (r) => r.events },
        ],
        render: (r) => {
          const subs = topSubs(r);
          return (
            <div className="mk-cell__body">
              <Link href={categoryHref(r.key)}>{catName(r.key)}</Link>
              <div className="mk-cell__sub">
                {t("{m} 个市场 · {e} 个事件", {
                  m: count(r.markets),
                  e: count(r.events),
                })}
              </div>
              {/* 成交最大的几个二级品类单起一行:和上一行挤在一起会从中间折开。 */}
              {subs.length > 0 ? (
                <div className="mk-cell__sub">
                  {subs.map((s) => t(subLabel(s))).join(" · ")}
                </div>
              ) : null}
            </div>
          );
        },
      },
      {
        key: "vol24",
        label: t("24h 成交"),
        tip: t(
          "这个品类在这一轮快照里的市场的 24h 成交合计（Polymarket 给的），连总表默认不显示的小市场和短周期盘也在内。",
        ),
        align: "right",
        sortValue: (r) => r.vol24,
        render: (r) => num(usdShort(r.vol24)),
      },
      {
        key: "share",
        label: t("占比"),
        tip: t("这个品类的 24h 成交占这一轮快照全部市场的比例。"),
        align: "right",
        sortValue: (r) => shareOf(r.vol24, total),
        render: (r) => {
          const s = shareOf(r.vol24, total);
          return s == null ? (
            <Dash />
          ) : (
            <span className="cell-stack">
              <span>{`${(s * 100).toFixed(1)}%`}</span>
              <span className="cat-table__bar cat-share" aria-hidden>
                <span
                  style={{ width: `${Math.max(0, Math.min(100, s * 100))}%` }}
                />
              </span>
            </span>
          );
        },
      },
      {
        key: "vol24Ch",
        label: t("较 24h 前"),
        tip: t(
          "这个品类的 24h 成交合计，和 24 小时前那个整点拍下的合计比，变了百分之几。",
        ),
        align: "right",
        sortValue: (r) => changeOf(r.vol24, r.vol24Ref),
        render: (r) => {
          const c = changeOf(r.vol24, r.vol24Ref);
          return <Toned value={c} dead={FLAT_PCT} text={pctChange(c)} />;
        },
      },
      {
        key: "oi",
        label: t("未平仓量"),
        tip: t(
          "这个品类的事件未平仓量之和（Polymarket 给的事件读数），同一个事件只算一次；没有读数的事件不算。",
        ),
        align: "right",
        sortValue: (r) => r.oi,
        render: (r) => num(usdShort(r.oi)),
      },
      {
        key: "oiCh",
        label: t("未平仓量较 24h 前"),
        menuLabel: t("未平仓量较 24h 前"),
        tip: t(
          "这个品类的事件未平仓量之和，和 24 小时前那个整点拍下的同一种合计比。",
        ),
        align: "right",
        sortValue: (r) => changeOf(r.oi, r.oiRef),
        render: (r) => {
          const c = changeOf(r.oi, r.oiRef);
          return <Toned value={c} dead={FLAT_PCT} text={pctChange(c)} />;
        },
      },
      {
        key: "breadth",
        label: t("24h 涨跌"),
        tip: t(
          "默认会显示的市场里，24 小时价格涨的和跌的各几个：±0.5¢ 以内算持平，上游没给变化的不计。",
        ),
        align: "right",
        sortValue: (r) => r.breadth.up - r.breadth.down,
        csv: [
          { label: t("24h 涨的市场"), value: (r) => r.breadth.up },
          { label: t("24h 跌的市场"), value: (r) => r.breadth.down },
          { label: t("24h 持平的市场"), value: (r) => r.breadth.flat },
        ],
        render: (r) =>
          r.breadth.up + r.breadth.down + r.breadth.flat === 0 ? (
            <Dash />
          ) : (
            <span className="cell-stack">
              <span>
                <span className="up">
                  {t("涨 {n}", { n: count(r.breadth.up) })}
                </span>
                {" · "}
                <span className="down">
                  {t("跌 {n}", { n: count(r.breadth.down) })}
                </span>
              </span>
              <span className="cell-sub">
                {t("平 {n}", { n: count(r.breadth.flat) })}
              </span>
            </span>
          ),
      },
      {
        key: "whale",
        label: t("大单 24h"),
        tip: t(
          "这个品类的市场近 24 个整点小时里单笔 $2,000 以上的主动成交：买卖合计和笔数。只加本站读全了的小时，只算还在快照里的市场。",
        ),
        align: "right",
        sortValue: (r) => r.whale?.usd ?? null,
        csv: [
          { label: t("大单 24h"), value: (r) => r.whale?.usd },
          { label: t("大单 24h 笔数"), value: (r) => r.whale?.fills },
        ],
        render: (r) =>
          r.whale == null ? (
            <Dash />
          ) : (
            <span className="cell-stack">
              <span>{usdShort(r.whale.usd)}</span>
              <span className="cell-sub">
                {t("{n} 笔", { n: count(r.whale.fills) })}
              </span>
            </span>
          ),
      },
      {
        key: "smart",
        label: t("聪明钱持仓"),
        tip: t(
          "本站聪明钱池里的钱包在这个品类的市场上的仓位市值（最新一张持仓快照），两边都算；一个钱包在几个市场有仓只算一个人。",
        ),
        align: "right",
        sortValue: (r) => r.smart?.usd ?? null,
        csv: [
          { label: t("聪明钱持仓"), value: (r) => r.smart?.usd },
          { label: t("聪明钱钱包数"), value: (r) => r.smart?.wallets },
        ],
        render: (r) =>
          r.smart == null ? (
            <Dash />
          ) : (
            <span className="cell-stack">
              <span>{usdShort(r.smart.usd)}</span>
              <span className="cell-sub">
                {t("{n} 个钱包", { n: count(r.smart.wallets) })}
              </span>
            </span>
          ),
      },
      {
        key: "top",
        label: t("成交最大的市场"),
        tip: t(
          "这个品类里 24h 成交最大的市场（总表默认会显示的里面），和它的现价。",
        ),
        wrap: true,
        minWidth: 220,
        minor: true,
        sortValue: (r) => r.top?.vol24 ?? null,
        csv: [
          {
            label: t("成交最大的市场"),
            value: (r) => (r.top ? r.top.title || r.top.conditionId : null),
          },
          {
            label: t("那个市场的 conditionId"),
            value: (r) => r.top?.conditionId,
          },
          { label: t("那个市场的价格"), value: (r) => r.top?.price },
          { label: t("那个市场的 24h 成交"), value: (r) => r.top?.vol24 },
        ],
        render: (r) =>
          r.top == null ? (
            <Dash />
          ) : (
            <span className="cell-stack cell-stack--start">
              <SiteA
                href={`/market/${r.top.conditionId}`}
                target="_blank"
                rel="noreferrer"
                title={t("新标签打开市场卡")}
              >
                {r.top.title || r.top.conditionId}
              </SiteA>
              {/* 两段各自不折开,窄的时候只在中间换行。 */}
              <span className="cell-sub cat-top__sub">
                <span className="cat-nowrap">
                  {namedOutcome(r.top.outcome0)
                    ? `${namedOutcome(r.top.outcome0)} ${priceCents(r.top.price)}`
                    : priceCents(r.top.price)}
                  {" ·"}
                </span>{" "}
                <span className="cat-nowrap">
                  {t("24h 成交 {usd}", { usd: usdShort(r.top.vol24) })}
                </span>
              </span>
            </span>
          ),
      },
    ],
    [t, total, catName],
  );

  const clock = (sec: number): string =>
    new Date(sec * 1000).toLocaleTimeString(locale, {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  const refTime =
    board?.refAt != null
      ? new Date(board.refAt * 1000).toLocaleString(locale, {
          month: "numeric",
          day: "numeric",
          hour: "2-digit",
          minute: "2-digit",
          hour12: false,
        })
      : null;

  return (
    <main className="ds-main ds-main--wide">
      <PageHead
        title={t("品类看板")}
        aside={
          <CaveatChip label={t("研究读数 · 不是信号")}>
            <ul style={{ margin: 0, paddingLeft: "1.2em" }}>
              <li>
                {t(
                  "只算这一轮行情快照里的市场：Polymarket 上 24 小时成交最大的 1,000 个，每 5 分钟一轮。更小的市场不在这里，所以每个品类的合计都比 Polymarket 上这个品类的全部小。",
                )}
              </li>
              <li>
                {t(
                  "品类是 Polymarket 给事件打的标签（本站按事件查一次记下来）；没有标签的归在「其他」。",
                )}
              </li>
              <li>
                {t(
                  "这一页的数都是固定口径：24 小时、大单单笔 $2,000 以上，不跟筛选条走。点进一个品类，那一页的异动榜、热力图和总表跟着筛选条的时间窗和最小金额走。",
                )}
              </li>
              <li>{t("这一页不发告警、不进战绩，也不改任何公开数字。")}</li>
            </ul>
          </CaveatChip>
        }
        desc={t(
          "Polymarket 的钱在哪些品类：每个品类的成交、未平仓量、涨跌家数、大单和聪明钱，和 24 小时前比。点品类的名字看它自己的一页。",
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

      {board ? (
        <>
          {board.asOf != null && board.stale ? (
            <div
              className="ds-callout ds-callout--warn"
              style={{ marginBottom: "var(--s-4)" }}
            >
              {t(
                "行情快照停在 {time}（{ago}），下面是那一刻的数。快照恢复之后这里会自己接上。",
                {
                  time: clock(board.asOf),
                  ago: agoText(board.asOf, nowSec, t),
                },
              )}
            </div>
          ) : board.partial ? (
            <div
              className="ds-callout ds-callout--warn"
              style={{ marginBottom: "var(--s-4)" }}
            >
              {t(
                "最近一轮快照没有读完（上游超时或报错），表里可能缺一部分市场，下一轮会补上。",
              )}
            </div>
          ) : null}

          {board.rows.length > 0 ? (
            <CategoryMultiples
              keys={rowKeys}
              multiples={board.multiples ?? null}
              locale={locale}
              catName={catName}
            />
          ) : null}

          <DataTable<CategoryStat>
            id="categories"
            ariaLabel={t("品类看板")}
            columns={columns}
            rows={board.rows}
            rowKey={(r) => r.key}
            sort={sort}
            onSort={setSort}
            toolbar={
              <>
                <h2 className="ov-panel__title">
                  {board.rows.length === 0
                    ? t("全部品类")
                    : t("全部品类 · {n} 个", { n: board.rows.length })}
                </h2>
                <CaveatChip label={t("口径")}>
                  <p>
                    {t(
                      "市场数、24h 成交和未平仓量算的是这一轮快照里这个品类的全部市场，连总表默认不显示的两类（24h 成交不到 $1,000 的、短周期盘）也在内。未平仓量是事件的，同一个事件只算一次。",
                    )}
                  </p>
                  <p>
                    {refTime
                      ? t(
                          "「较 24h 前」和 {time} 那个整点拍下的同一种合计比。那时还没有这个品类、那个整点没拍到、或者最近一轮快照没读完，就是「—」。",
                          { time: refTime },
                        )
                      : t(
                          "「较 24h 前」和 24 小时前那个整点拍下的同一种合计比。那时还没有这个品类、那个整点没拍到、或者最近一轮快照没读完，就是「—」。",
                        )}
                  </p>
                  <p>
                    {t(
                      "涨跌家数只数总表默认会显示的市场。大单是单笔 $2,000 以上的主动成交的买卖合计，不是净流：每个市场的净流朝它自己的第一个结果，几个市场的加在一起说明不了方向。",
                    )}
                  </p>
                  <p>
                    {t(
                      "聪明钱持仓是本站聪明钱池里的钱包，不是全市场的持仓；两边仓位差不多大的对冲钱包不算。市场的品类按事件查，本站从没给它的事件查过品类的不算在任何一个品类里。",
                    )}
                  </p>
                </CaveatChip>
              </>
            }
            empty={
              <div>
                {board.asOf == null
                  ? t(
                      "还没有行情快照。引擎启动后大约 5 分钟出第一轮，之后每 5 分钟一轮。",
                    )
                  : t("这一轮快照里一个品类都没有。")}
              </div>
            }
            footer={
              board.rows.length > 0 ? (
                <div className="note-strip">
                  {t(
                    "这一轮快照一共 {m} 个市场，24h 成交合计 {usd}。「—」是没有读数，不是 0。",
                    {
                      m: count(board.markets),
                      usd: usdShort(board.vol24),
                    },
                  )}
                  {board.flowHours < board.flowWindowHours ? (
                    <>
                      {" "}
                      {t(
                        "大单现在只覆盖近 {h} 个整点小时里的 {n} 个：别的小时本站还没有读全，或者还没有记录。",
                        { h: board.flowWindowHours, n: board.flowHours },
                      )}
                    </>
                  ) : null}
                  {board.smartAt == null ? (
                    <>
                      {" "}
                      {t(
                        "聪明钱持仓这一列现在是空的：持仓快照还没有拍过，或者超过 3 小时没更新。",
                      )}
                    </>
                  ) : null}
                </div>
              ) : undefined
            }
          />
          {board.asOf != null ? (
            <p className="muted" style={{ marginTop: "var(--s-3)" }}>
              {t("快照 {time}（{ago}）。", {
                time: clock(board.asOf),
                ago: agoText(board.asOf, nowSec, t),
              })}
            </p>
          ) : null}
        </>
      ) : null}
    </main>
  );
}

"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import type { BoardRow } from "../../lib/marketsBoard";
import type { Overview } from "../../lib/overview";
import { count } from "../format";
import { useLang } from "../i18n";
import { buildMarketColumns } from "../markets/marketColumns";
import { DataTable, type DataColumn } from "../table/DataTable";
import type { SortState } from "../table/tableModel";
import { useWatchlist } from "../watchlist";

// 全市场总表的预览(G2):24h 成交最大的几十个市场,列和 /markets 是同一套
// (app/markets/marketColumns.tsx),连访客在那边勾的列也一起用(同一个表名)。
// 排序只在这几十行里排,不写进地址栏;筛选、自选筛选和其余的市场在 /markets。

const DEFAULT_SORT: SortState = { key: "vol24", dir: "desc" };
/** 手机上先画几张卡片:一张卡片有小半屏高,几十张全摊开要划十几屏。 */
const PHONE_FIRST_ROWS = 10;

export function TopTable({ o, nowSec }: { o: Overview; nowSec: number }) {
  const { t } = useLang();
  const [sort, setSort] = useState<SortState>(DEFAULT_SORT);
  const { has: isWatched, toggle: toggleWatch } = useWatchlist();
  const sparkTotal = o.sparkSlots + 1;
  const columns = useMemo<DataColumn<BoardRow>[]>(
    () => buildMarketColumns(t, { nowSec, sparkTotal, isWatched, toggleWatch }),
    // nowSec 每次渲染都变:截止列跟着数据刷新重算就够了,不放进依赖。
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [t, isWatched, toggleWatch, sparkTotal, o],
  );

  return (
    <DataTable<BoardRow>
      id="markets"
      ariaLabel={t("全市场总表")}
      columns={columns}
      rows={o.top}
      rowKey={(r) => r.conditionId}
      sort={sort}
      onSort={setSort}
      capNarrow={PHONE_FIRST_ROWS}
      moreNote={t("排序已经算上全部 {n} 行", { n: count(o.top.length) })}
      toolbar={
        <>
          <h2 className="ov-panel__title">
            {t("全市场总表 · 24h 成交最大的 {n} 个", { n: o.top.length })}
          </h2>
          <Link className="ov-more" href="/markets">
            {t("看全部 {n} 个市场", { n: count(o.markets) })} →
          </Link>
        </>
      }
      empty={
        <div>
          {o.asOf == null
            ? t(
                "还没有行情快照。引擎启动后大约 5 分钟出第一轮，之后每 5 分钟一轮。",
              )
            : t("表里现在没有可以排的市场。")}
        </div>
      }
      footer={
        o.top.length > 0 ? (
          <div className="note-strip">
            {t(
              "这里只列 24h 成交最大的 {n} 个市场，排序也只在这 {n} 个里排。品类筛选、搜索、自选和其余的市场在全市场总表里。「—」是没有读数，不是 0。",
              { n: o.top.length },
            )}
          </div>
        ) : undefined
      }
    />
  );
}

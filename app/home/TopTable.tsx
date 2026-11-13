"use client";

import Link from "next/link";
import { useMemo, useState, type ReactNode } from "react";
import type { BoardRow } from "../../lib/marketsBoard";
import type { FilterWindow } from "../../lib/siteFilterRules";
import { SplitKey } from "../charts/Bars";
import { count } from "../format";
import { useLang } from "../i18n";
import { buildMarketColumns } from "../markets/marketColumns";
import { DataTable, type DataColumn } from "../table/DataTable";
import type { SortState } from "../table/tableModel";
import { scopedHref, type DashLists, type PanelScope } from "./overviewView";

// 全市场总表的预览(G2):24h 成交最大的几十个市场,列和 /markets 是同一套
// (app/markets/marketColumns.tsx),连访客在那边勾的列也一起用(同一个表名)。
// 列哪些市场跟着全局筛选的品类和自选走,大单净流看多久、多少钱起跟着时间窗和最小金额走,
// 所选时间窗的那一列涨跌默认显示。
// 排序只在这几十行里排,不写进地址栏;搜索和其余的市场在 /markets(筛选自己跟过去)。

const DEFAULT_SORT: SortState = { key: "vol24", dir: "desc" };
/** 手机上先画几张卡片:一张卡片有小半屏高,几十张全摊开要划十几屏。 */
const PHONE_FIRST_ROWS = 10;

export function TopTable({
  lists: l,
  win,
  scopeLabel,
  empty,
  nowSec,
  isWatched,
  toggleWatch,
  scope,
}: {
  lists: DashLists;
  /** 全局筛选条上现在选的时间窗。 */
  win: FilterWindow;
  /** 筛选之后这张表列的是哪些市场,几个词(「体育」「自选」);没筛是 null。 */
  scopeLabel: string | null;
  /** 一行都没有的时候放什么。 */
  empty: ReactNode;
  nowSec: number;
  isWatched: (conditionId: string) => boolean;
  toggleWatch: (conditionId: string) => void;
  /** 在品类页上:「看全部」带上那个品类(overviewView.ts 的 PanelScope)。 */
  scope?: PanelScope | null;
}) {
  const { t } = useLang();
  const [sort, setSort] = useState<SortState>(DEFAULT_SORT);
  const sparkTotal = l.sparkSlots + 1;
  const { flowWindowHours, flowMinUsd } = l;
  const columns = useMemo<DataColumn<BoardRow>[]>(
    () =>
      buildMarketColumns(t, {
        nowSec,
        sparkTotal,
        isWatched,
        toggleWatch,
        flowWindowHours,
        flowMinUsd,
        win,
      }),
    // nowSec 每次渲染都变:截止列跟着数据刷新重算就够了,不放进依赖。
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      t,
      isWatched,
      toggleWatch,
      sparkTotal,
      flowWindowHours,
      flowMinUsd,
      win,
      l.top,
    ],
  );

  return (
    <DataTable<BoardRow>
      id="markets"
      csvName="home-markets"
      ariaLabel={t("全市场总表")}
      columns={columns}
      rows={l.top}
      rowKey={(r) => r.conditionId}
      sort={sort}
      onSort={setSort}
      capNarrow={PHONE_FIRST_ROWS}
      moreNote={t("排序已经算上全部 {n} 行", { n: count(l.top.length) })}
      toolbar={
        <>
          {/* 一行都没有的时候不写「最大的 0 个」「看全部 0 个市场」:只说这是哪张表。 */}
          <h2 className="ov-panel__title">
            {l.top.length === 0
              ? scopeLabel
                ? t("全市场总表 · {scope}", { scope: scopeLabel })
                : t("全市场总表")
              : scopeLabel
                ? t("全市场总表 · {scope} · 24h 成交最大的 {n} 个", {
                    scope: scopeLabel,
                    n: l.top.length,
                  })
                : t("全市场总表 · 24h 成交最大的 {n} 个", {
                    n: l.top.length,
                  })}
          </h2>
          <Link className="ov-more" href={scopedHref("/markets", scope)}>
            {l.markets === 0
              ? t("全市场总表")
              : t("看全部 {n} 个市场", { n: count(l.markets) })}{" "}
            →
          </Link>
        </>
      }
      empty={empty}
      footer={
        l.top.length > 0 ? (
          <div className="note-strip">
            <div>
              {t(
                "这里只列筛选之后 24h 成交最大的 {n} 个市场，排序也只在这 {n} 个里排。搜索和其余的市场在全市场总表里，筛选会原样跟过去。「—」是没有读数，不是 0。",
                { n: l.top.length },
              )}
              {l.flowHours < l.flowWindowHours ? (
                <>
                  {" "}
                  {t(
                    "大单净流现在只覆盖近 {h} 个整点小时里的 {n} 个：别的小时本站还没有读全，或者还没有记录。",
                    { h: l.flowWindowHours, n: l.flowHours },
                  )}
                </>
              ) : null}
            </div>
            <SplitKey
              label={t("聪明钱下面的条：两边的持仓市值各占多少。")}
              a={t("价格那一列的结果")}
              b={t("另一个结果")}
            />
          </div>
        ) : undefined
      }
    />
  );
}

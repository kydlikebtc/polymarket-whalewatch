"use client";

import Link from "../../Link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  PERPS_BOARD_WINDOWS,
  PERPS_LEADER_TABS,
  PERPS_LEADER_TOP,
  type PerpsLeaderRowView,
  type PerpsLeaderTab,
  type PerpsLeaderView,
  type PerpsLeaderWindow,
  type PerpsWinRowView,
  type PerpsWinsView,
} from "../../../lib/perps/leaderboard";
import {
  count,
  pctChange,
  signedUsdShort,
  toneOf,
  TONE_COLOR,
  usdShort,
} from "../../format";
import { useLang } from "../../i18n";
import { agoText, Dash, num } from "../../markets/marketColumns";
import { DataTable, type DataColumn } from "../../table/DataTable";
import type { SortState } from "../../table/tableModel";
import { CaveatChip, LoadError, PageHead, Segmented } from "../../ui";
import { buildQueryString, replaceUrlQuery } from "../../urlQuery";
import { PerpsAddr } from "../PerpsAddr";

// 永续排行榜（Y10，T32）：Polymarket 永续官方排行榜，日、周、月、全部四个窗口 × 盈亏、回报率、成交、账户价值
// 四种排序，各取前 100。/api/perps/leaderboard 按需读上游、缓存 10 分钟（lib/perps/leaderboard.ts）。周 × 盈亏
// 多一列「7 天前」：本站每天存的周盈亏榜前 500 名里 7 天前那天的名次。点地址进永续钱包页。
// Z2：第五个页签「单笔盈利」（sort=wins）：上游的单笔平仓盈利榜，一行一次平仓，同一个地址可以占好几行，最多 100 行，
// 缓存 5 分钟；列名次 · 地址、品种、方向、盈利、杠杆、平仓时间。

const WINDOW_LABEL: Record<PerpsLeaderWindow, string> = {
  day: "日",
  week: "周",
  month: "月",
  all: "全部",
};
const SORT_LABEL: Record<PerpsLeaderTab, string> = {
  pnl: "盈亏",
  roi: "回报率",
  volume: "成交额",
  value: "账户价值",
  wins: "单笔盈利",
};
const DEFAULT_SORT: SortState = { key: "rank", dir: "asc" };

function RankMove({ now, before }: { now: number; before: number | null }) {
  const { t } = useLang();
  if (before == null) return <span className="cell-sub">{t("新上榜")}</span>;
  const d = before - now;
  return (
    <span className="cell-stack">
      <span>{num(`#${before}`)}</span>
      <span
        className="cell-sub"
        style={{
          color: d === 0 ? undefined : TONE_COLOR[d > 0 ? "up" : "down"],
        }}
      >
        {d === 0 ? t("名次没变") : d > 0 ? `↑${d}` : `↓${-d}`}
      </span>
    </span>
  );
}

export default function PerpsLeaderboardPage() {
  const { t, lang } = useLang();
  const locale = lang === "en" ? "en-US" : "zh-CN";
  const [win, setWin] = useState<PerpsLeaderWindow>("week");
  const [by, setBy] = useState<PerpsLeaderTab>("pnl");
  const [view, setView] = useState<PerpsLeaderView | null>(null);
  const [wins, setWins] = useState<PerpsWinsView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [hydrated, setHydrated] = useState(false);
  const [sort, setSort] = useState<SortState>(DEFAULT_SORT);
  const seq = useRef(0);

  const query = useMemo(
    () =>
      buildQueryString([
        ...(win !== "week" ? ([["window", win]] as [string, string][]) : []),
        ...(by !== "pnl" ? ([["sort", by]] as [string, string][]) : []),
      ]),
    [win, by],
  );

  const load = useCallback(async () => {
    if (!hydrated) return;
    const mine = ++seq.current;
    setLoading(true);
    try {
      const res = await fetch(
        `/api/perps/leaderboard?window=${win}&sort=${by}`,
      );
      const j = (await res.json()) as (PerpsLeaderView | PerpsWinsView) & {
        error?: string;
      };
      if (!res.ok) throw new Error(j.error ?? `HTTP ${res.status}`);
      if (mine !== seq.current) return;
      if (by === "wins") setWins(j as PerpsWinsView);
      else setView(j as PerpsLeaderView);
      setError(null);
      setSort(DEFAULT_SORT);
    } catch (e) {
      if (mine !== seq.current) return;
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, [win, by, hydrated]);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const w = q.get("window");
    if ((PERPS_BOARD_WINDOWS as readonly string[]).includes(w ?? ""))
      setWin(w as PerpsLeaderWindow);
    const s = q.get("sort");
    if ((PERPS_LEADER_TABS as readonly string[]).includes(s ?? ""))
      setBy(s as PerpsLeaderTab);
    setHydrated(true);
  }, []);
  useEffect(() => {
    if (hydrated) replaceUrlQuery(query);
  }, [query, hydrated]);
  useEffect(() => {
    void load();
  }, [load]);

  const weekAgo = view?.weekAgoDay != null;
  const columns = useMemo<DataColumn<PerpsLeaderRowView>[]>(() => {
    const cols: DataColumn<PerpsLeaderRowView>[] = [
      {
        key: "rank",
        label: t("名次 · 地址"),
        locked: true,
        card: "head",
        firstDir: "asc",
        sortValue: (r) => r.rank,
        render: (r) => (
          <span className="cell-stack cell-stack--start">
            <span>
              <span className="num muted">#{r.rank}</span>{" "}
              <PerpsAddr account={r.account} />
            </span>
            {r.inPrediction ? (
              <Link className="cell-sub" href={`/wallet/${r.account}`}>
                {t("预测盘也有这个地址")}
              </Link>
            ) : null}
          </span>
        ),
      },
      {
        key: "pnl",
        label: t("盈亏"),
        align: "right",
        sortValue: (r) => r.pnl,
        render: (r) =>
          r.pnl == null ? (
            <Dash />
          ) : (
            <span style={{ color: TONE_COLOR[toneOf(r.pnl)] }}>
              {signedUsdShort(r.pnl)}
            </span>
          ),
      },
      {
        key: "roi",
        label: t("回报率"),
        tip: t("上游给的这个窗口的回报率。"),
        align: "right",
        sortValue: (r) => r.roi,
        render: (r) =>
          r.roi == null ? (
            <Dash />
          ) : (
            <span style={{ color: TONE_COLOR[toneOf(r.roi)] }}>
              {pctChange(r.roi)}
            </span>
          ),
      },
      {
        key: "volume",
        label: t("成交额"),
        tip: t("上游给的这个窗口的成交名义价值，美元。"),
        align: "right",
        sortValue: (r) => r.notional,
        bar: { kind: "amount", value: (r) => r.notional },
        render: (r) => num(usdShort(r.notional)),
      },
      {
        key: "value",
        label: t("账户价值"),
        align: "right",
        sortValue: (r) => r.accountValue,
        render: (r) => num(usdShort(r.accountValue)),
      },
    ];
    if (weekAgo)
      cols.push({
        key: "weekAgo",
        label: t("7 天前"),
        tip: t(
          "本站每天存一次周盈亏榜前 500 名；这里是 7 天前那天的名次，不在前 500 名写「新上榜」。",
        ),
        align: "right",
        sortValue: (r) => r.rankWeekAgo,
        render: (r) => <RankMove now={r.rank} before={r.rankWeekAgo} />,
      });
    return cols;
  }, [t, weekAgo]);

  const winColumns = useMemo<DataColumn<PerpsWinRowView>[]>(
    () => [
      {
        key: "rank",
        label: t("名次 · 地址"),
        locked: true,
        card: "head",
        firstDir: "asc",
        sortValue: (r) => r.rank,
        render: (r) => (
          <span className="cell-stack cell-stack--start">
            <span>
              <span className="num muted">#{r.rank}</span>{" "}
              <PerpsAddr account={r.account} />
            </span>
            {r.inPrediction ? (
              <Link className="cell-sub" href={`/wallet/${r.account}`}>
                {t("预测盘也有这个地址")}
              </Link>
            ) : null}
          </span>
        ),
      },
      {
        key: "symbol",
        label: t("品种"),
        sortValue: (r) => r.display,
        render: (r) =>
          r.display == null ? (
            <Dash />
          ) : r.slug ? (
            <Link href={`/perps/${encodeURIComponent(r.slug)}`}>
              {r.display}
            </Link>
          ) : (
            r.display
          ),
      },
      {
        key: "side",
        label: t("方向"),
        sortValue: (r) => r.side,
        render: (r) =>
          r.side == null ? (
            <Dash />
          ) : (
            <span
              style={{ color: TONE_COLOR[r.side === "long" ? "up" : "down"] }}
            >
              {t(r.side === "long" ? "多头" : "空头")}
            </span>
          ),
      },
      {
        key: "pnl",
        label: t("盈利"),
        tip: t("这一次平仓实现的盈利，上游给的数。"),
        align: "right",
        sortValue: (r) => r.pnl,
        bar: { kind: "amount", value: (r) => r.pnl },
        render: (r) =>
          r.pnl == null ? (
            <Dash />
          ) : (
            <span style={{ color: TONE_COLOR[toneOf(r.pnl)] }}>
              {signedUsdShort(r.pnl)}
            </span>
          ),
      },
      {
        key: "leverage",
        label: t("杠杆"),
        tip: t(
          "平仓成交那一刻的杠杆，上游 2026-11-19 起才有，之前的单子是「—」。",
        ),
        align: "right",
        sortValue: (r) => r.leverage,
        render: (r) => (r.leverage == null ? <Dash /> : num(`${r.leverage}×`)),
      },
      {
        key: "at",
        label: t("平仓时间"),
        tip: t("上游给的这一笔平仓的时间，按你的本地时间写。"),
        align: "right",
        sortValue: (r) => r.at,
        render: (r) =>
          r.at == null ? (
            <Dash />
          ) : (
            <span className="cell-stack">
              <span>
                {num(
                  new Date(r.at * 1000).toLocaleString(locale, {
                    month: "numeric",
                    day: "numeric",
                    hour: "2-digit",
                    minute: "2-digit",
                    hour12: false,
                  }),
                )}
              </span>
              <span className="cell-sub">
                {agoText(r.at, wins?.updatedAt ?? r.at, t)}
              </span>
            </span>
          ),
      },
    ],
    [t, locale, wins?.updatedAt],
  );

  const nowSec =
    (by === "wins" ? wins?.updatedAt : view?.updatedAt) ??
    Math.floor(Date.now() / 1000);
  const sep = lang === "en" ? " " : "";
  const winsShown = by === "wins" && wins != null && wins.window === win;

  return (
    <main className="ds-main ds-main--wide">
      <PageHead
        title={t("永续排行榜")}
        aside={
          <CaveatChip label={t("研究读数 · 不是建议")}>
            <ul style={{ margin: 0, paddingLeft: "1.2em" }}>
              <li>
                {t(
                  "排名来自 Polymarket 永续官方排行榜，每个窗口和排序各取前 {n} 名，本站缓存 10 分钟。盈亏、回报率、成交额和账户价值都是上游给的数，本站没有重算。",
                  { n: PERPS_LEADER_TOP },
                )}
              </li>
              <li>
                {t(
                  "「7 天前」只在周榜按盈亏排时有：本站每天存一次周盈亏榜前 500 名，拿 7 天前那天的名次比。",
                )}
              </li>
              <li>
                {t(
                  "「单笔盈利」是上游的单笔平仓盈利榜：每一行是一次平仓赚的钱，同一个地址可以占好几行；每个窗口最多前 100 笔，本站缓存 5 分钟。",
                )}
              </li>
              <li>
                {t(
                  "同一个地址在预测盘钱包表里也有时给一个链接；地址一样不等于是同一个人。这一页不发告警、不进战绩，这一页的数也不进数据接口和 CSV 导出。",
                )}
              </li>
            </ul>
          </CaveatChip>
        }
        desc={t(
          "Polymarket 永续的官方排行榜：日、周、月、全部，按盈亏、回报率、成交额或账户价值排，各取前 {n} 名；另有单笔盈利榜（一次平仓赚得最多的前 100 笔）。点地址看这个账户的永续持仓。",
          { n: PERPS_LEADER_TOP },
        )}
      />

      <div className="pl-tools">
        <Segmented<PerpsLeaderWindow>
          ariaLabel={t("时间窗")}
          options={PERPS_BOARD_WINDOWS.map((w) => ({
            value: w,
            label: t(WINDOW_LABEL[w]),
          }))}
          value={win}
          onChange={setWin}
        />
        <Segmented<PerpsLeaderTab>
          ariaLabel={t("排序")}
          options={PERPS_LEADER_TABS.map((s) => ({
            value: s,
            label: t(SORT_LABEL[s]),
          }))}
          value={by}
          onChange={setBy}
        />
      </div>

      {error ? <LoadError error={error} onRetry={() => void load()} /> : null}
      {(by === "wins" ? !winsShown : !view) && !error ? (
        <div className="ds-empty">{t("加载中…")}</div>
      ) : null}
      {(by === "wins" ? winsShown : view) && loading ? (
        <div className="ds-hint">{t("加载中…")}</div>
      ) : null}

      {winsShown ? (
        <>
          {wins.stale ? (
            <div
              className="ds-callout ds-callout--warn"
              style={{ marginBottom: "var(--s-4)" }}
            >
              {t("这次没读到上游的排行榜，表里是 {ago} 读到的。", {
                ago: agoText(wins.readAt ?? nowSec, nowSec, t),
              })}
            </div>
          ) : null}
          {wins.readAt == null && wins.error ? (
            <div
              className="ds-callout ds-callout--warn"
              style={{ marginBottom: "var(--s-4)" }}
            >
              {t("没读到上游的排行榜，稍后再试。")}
              <div className="ds-hint">{wins.error}</div>
            </div>
          ) : null}
          <DataTable<PerpsWinRowView>
            id="perps-wins"
            ariaLabel={t("永续单笔盈利榜")}
            columns={winColumns}
            rows={wins.rows}
            rowKey={(r) => `${r.rank}:${r.account}:${r.at ?? ""}`}
            sort={sort}
            onSort={setSort}
            exportable={false}
            empty={
              <div className="ds-empty">
                {wins.readAt == null
                  ? t("还没有读到这个窗口的单笔盈利榜。")
                  : t("上游这个窗口的单笔盈利榜是空的。")}
              </div>
            }
            footer={
              wins.readAt != null ? (
                <div className="note-strip">
                  {t("{window}榜，单笔盈利前 {n} 笔，读于 {ago}。", {
                    window: t(WINDOW_LABEL[wins.window]),
                    n: count(wins.rows.length),
                    ago: agoText(wins.readAt, nowSec, t),
                  })}
                </div>
              ) : undefined
            }
          />
        </>
      ) : null}

      {by !== "wins" && view ? (
        <>
          {view.stale ? (
            <div
              className="ds-callout ds-callout--warn"
              style={{ marginBottom: "var(--s-4)" }}
            >
              {t("这次没读到上游的排行榜，表里是 {ago} 读到的。", {
                ago: agoText(view.readAt ?? nowSec, nowSec, t),
              })}
            </div>
          ) : null}
          {view.readAt == null && view.error ? (
            <div
              className="ds-callout ds-callout--warn"
              style={{ marginBottom: "var(--s-4)" }}
            >
              {t("没读到上游的排行榜，稍后再试。")}
              <div className="ds-hint">{view.error}</div>
            </div>
          ) : null}
          <DataTable<PerpsLeaderRowView>
            id="perps-leaderboard"
            ariaLabel={t("永续排行榜")}
            columns={columns}
            rows={view.rows}
            rowKey={(r) => r.account}
            sort={sort}
            onSort={setSort}
            exportable={false}
            empty={
              <div className="ds-empty">
                {view.readAt == null
                  ? t("还没有读到这个窗口的排行榜。")
                  : t("上游这个窗口的排行榜是空的。")}
              </div>
            }
            footer={
              view.readAt != null ? (
                <div className="note-strip">
                  {t("{window}榜，按{sort}排，读于 {ago}。", {
                    window: t(WINDOW_LABEL[view.window]),
                    sort: t(SORT_LABEL[view.sort]),
                    ago: agoText(view.readAt, nowSec, t),
                  })}
                  {view.total != null
                    ? `${sep}${t("榜上一共 {n} 个账户。", { n: count(view.total) })}`
                    : ""}
                  {view.short
                    ? `${sep}${t("上游的翻页没给够 {n} 名，表里只有读到的这些。", { n: PERPS_LEADER_TOP })}`
                    : ""}
                  {view.weekAgoDay
                    ? `${sep}${t("「7 天前」用的是 {day} 存的榜。", {
                        day: new Date(
                          `${view.weekAgoDay}T00:00:00Z`,
                        ).toLocaleDateString(locale, {
                          month: "numeric",
                          day: "numeric",
                          timeZone: "UTC",
                        }),
                      })}`
                    : ""}
                </div>
              ) : undefined
            }
          />
        </>
      ) : null}
    </main>
  );
}

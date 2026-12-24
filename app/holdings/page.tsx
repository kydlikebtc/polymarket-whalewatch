"use client";

import {
  Fragment,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  CHEAP_MAX_AVG_PRICE,
  DEFAULT_MIN_WALLETS,
  FRESH_DAYS,
  HEDGE_RATIO,
  HOLD_FILTERS,
  LONG_DAYS,
  MIN_WALLET_CHOICES,
  MOVE_FLOOR_USD,
  MOVES_KEEP_DAYS,
  RANK_CAP_USD,
  ROWS_PER_WALLET,
  SETTLE_FILTERS,
  SETTLE_TOP_MARKETS,
  STALE_AFTER_HOURS,
  WALLET_FLOOR_USD,
  type HoldFilter,
  type SettleFilter,
} from "../../lib/holdingsRules";
import type {
  HoldingMarket,
  HoldingSide,
  HoldingsResponse,
  SideWallet,
} from "../../lib/smartPositions";
import { SplitBar, SplitSwatch } from "../charts/Bars";
import { useLang } from "../i18n";
import { MoreRows } from "../table/MoreRows";
import { useRowPager } from "../table/rowPager";
import {
  CaveatChip,
  CopyButton,
  fmtSignedUsdCompact,
  LoadError,
  MarketSlugActions,
  PageHead,
  Segmented,
  StateBlock,
  Tag,
  WalletLink,
} from "../ui";
import {
  buildQueryString,
  parseChoiceParam,
  replaceUrlQuery,
} from "../urlQuery";
import { CatTrendPanel } from "./CatTrendPanel";
import { HoldingsMap } from "./HoldingsMap";
import MovesSection from "./MovesSection";
import PositionsSection from "./PositionsSection";
import { marketLabel } from "./positionsView";
import { SettlementMark, SettlementNote } from "./SettlementMark";
import { majorSideIndex } from "../../lib/settlementAlign";
import { marketUrl } from "../../lib/polymarketLinks";

// 聪明钱持仓榜(2026-11-03)。共识页从窗口内的成交出发(谁刚买),这里从当前持仓
// 出发(谁押着不放):引擎每小时把白名单钱包的未平仓位拍一次快照(lib/smartPositions),
// 这页只读那张快照,按市场汇总两边。**只展示**:不发信号、不进战绩。
// 「变动」视图(2026-11-04,./MovesSection)列每张快照和上一张比出来的新开、加仓、
// 减仓、清仓(lib/positionMoves)。前列市场标出 UMA 结算进度(2026-11-04,
// ./SettlementMark,lib/holdingsSettlement)。「按仓位」视图(2026-11-11,G21,
// ./PositionsSection,lib/positionsBoard)不加起来,一个仓一行。「按市场」视图最上面是聪明钱
// 仓位地图(图表化 V24,./HoldingsMap,lib/holdingsMap):整张快照的方块树图,不跟筛选走。
// 聪明钱敞口 · 按品类(图表化 V25,./CatTrendPanel,lib/holdingsCatTrend):按天存档按品类的堆叠
// 面积,在地图下面,也不跟筛选走;还没有存档时不画。

type TFn = (zh: string, params?: Record<string, string | number>) => string;

const DAY = 86_400;

// 无符号的紧凑金额($407k):fmtSignedUsdCompact 去掉符号位。
const usd = (n: number): string => fmtSignedUsdCompact(Math.abs(n)).slice(1);
const price = (p: number | null): string => (p == null ? "—" : p.toFixed(3));
const shortWallet = (w: string): string =>
  w.length > 12 ? `${w.slice(0, 6)}…${w.slice(-4)}` : w;

function ago(tsSec: number, t: TFn): string {
  const mins = Math.max(0, Math.round((Date.now() / 1000 - tsSec) / 60));
  if (mins < 60) return t("{n} 分钟前", { n: mins });
  const h = mins / 60;
  if (h < 48) return t("{n} 小时前", { n: Math.round(h) });
  return t("{n} 天前", { n: Math.round(h / 24) });
}

// 持有时长按快照时刻算(与筛选同一个基准):最短 – 最长,按天四舍五入(与展开行
// 「首次建仓 N 天前」同一个取整),不满半天记 <1。
function holdSpan(side: HoldingSide, atSec: number, t: TFn): string {
  if (side.firstEntryMin == null || side.firstEntryMax == null) return "—";
  const d = (sec: number) => {
    const n = Math.round(sec / DAY);
    return n < 1 ? "<1" : String(n);
  };
  const longest = d(atSec - side.firstEntryMin);
  const shortest = d(atSec - side.firstEntryMax);
  return longest === shortest
    ? t("{n} 天", { n: longest })
    : t("{a}–{b} 天", { a: shortest, b: longest });
}

// 一格里两边各一行(人多的一边在上)。行高定死,几列的同一边才能横向对齐;
// 内容包进一个 div:窄屏下 td 是「标签 | 内容」的 flex 行,只能有一个子元素。
function Lines({
  sides,
  render,
}: {
  sides: HoldingSide[];
  render: (s: HoldingSide) => ReactNode;
}) {
  return (
    <div>
      {sides.map((s) => (
        <span
          key={s.outcomeIndex}
          style={{ display: "block", lineHeight: "26px", whiteSpace: "nowrap" }}
        >
          {render(s)}
        </span>
      ))}
    </div>
  );
}

/**
 * 两边的持仓市值,按结果的顺序(第一个结果在前):只有一边有人头的,另一边是 0。表里的
 * 两边对比条(图表化 V4)按它画,颜色跟着结果走(身份色 1、2),和每一边前面的色块一样。
 */
function sideValues(sides: HoldingSide[]): [number, number] {
  const v: [number, number] = [0, 0];
  for (const s of sides) v[s.outcomeIndex] += s.valueUsd;
  return v;
}

/** 两边对比条:市值那一格的两行下面。 */
function SideSplit({ sides }: { sides: HoldingSide[] }) {
  const [a, b] = sideValues(sides);
  return (
    <span className="side-split">
      <SplitBar a={a} b={b} />
    </span>
  );
}

// 窄屏:每边一块,两行 —— 结果 · 人数 · 市值 · 浮盈亏 / 均价 → 现价 · 持有时长。
function MobileSides({
  sides,
  atSec,
  t,
}: {
  sides: HoldingSide[];
  atSec: number;
  t: TFn;
}) {
  return (
    <div>
      {sides.map((s) => (
        <div
          key={s.outcomeIndex}
          style={{ marginTop: "var(--s-2)", fontSize: "var(--t-sm)" }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              flexWrap: "wrap",
              gap: "var(--s-2)",
            }}
          >
            <span>
              <SplitSwatch side={s.outcomeIndex} />
              <Tag>{s.outcome || "—"}</Tag>
            </span>
            <span>{t("{n} 个钱包", { n: s.walletCount })}</span>
            <span className="mono">{usd(s.valueUsd)}</span>
            <span className="mono">
              <Pnl n={s.unrealizedUsd} />
            </span>
          </div>
          <div className="muted mono" style={{ marginTop: 2 }}>
            {price(s.avgPrice)} → {price(s.curPrice)} ·{" "}
            {t("持有 {span}", { span: holdSpan(s, atSec, t) })}
          </div>
        </div>
      ))}
      <div style={{ marginTop: "var(--s-2)", maxWidth: 240 }}>
        <SideSplit sides={sides} />
      </div>
    </div>
  );
}

function Pnl({ n }: { n: number }) {
  return (
    <span className={n >= 0 ? "up" : "down"}>{fmtSignedUsdCompact(n)}</span>
  );
}

function WalletCell({ w, t }: { w: SideWallet; t: TFn }) {
  return (
    <div>
      <span
        style={{
          display: "inline-flex",
          alignItems: "center",
          flexWrap: "wrap",
        }}
      >
        {w.isWhitelist && (
          <span title={t("手动白名单")} style={{ marginRight: 4 }}>
            🏆
          </span>
        )}
        {w.name && <span style={{ marginRight: 6 }}>{w.name}</span>}
        <WalletLink address={w.wallet}>{shortWallet(w.wallet)}</WalletLink>
        <CopyButton text={w.wallet} />
      </span>
      {w.otherSideUsd != null && (
        <span
          className="muted"
          style={{ display: "block", fontSize: "var(--t-sm)" }}
        >
          {t("另一边也有 {usd}", { usd: usd(w.otherSideUsd) })}
        </span>
      )}
    </div>
  );
}

function SideDetail({ side, t }: { side: HoldingSide; t: TFn }) {
  const hidden = side.walletCount - side.wallets.length;
  return (
    <div style={{ marginTop: "var(--s-3)" }}>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          flexWrap: "wrap",
          gap: "var(--s-2)",
          marginBottom: "var(--s-2)",
          fontSize: "var(--t-sm)",
          color: "var(--ww-text-muted)",
        }}
      >
        <Tag>{side.outcome || "—"}</Tag>
        <span>
          {t("{n} 个钱包 · 最大一户占 {pct}%", {
            n: side.walletCount,
            pct: Math.round(side.topShare * 100),
          })}
        </span>
      </div>
      {/* 两边各一张表:列宽按比例写在表头上,上下两张的同一列才对得齐。不用
          <colgroup>:窄屏下行变成块,colgroup 会把整张卡挤进第一列那 34% 里。 */}
      <table className="ds-table--compact">
        <thead>
          <tr>
            <th style={{ width: "34%" }}>{t("钱包")}</th>
            <th className="is-right" style={{ width: "8%" }}>
              {t("评分")}
            </th>
            <th className="is-right" style={{ width: "11%" }}>
              {t("市值")}
            </th>
            <th className="is-right" style={{ width: "11%" }}>
              {t("建仓均价")}
            </th>
            <th className="is-right" style={{ width: "12%" }}>
              {t("浮盈亏")}
            </th>
            <th className="is-right" style={{ width: "12%" }}>
              {t("首次建仓")}
            </th>
            <th className="is-right" style={{ width: "12%" }}>
              {t("最近动作")}
            </th>
          </tr>
        </thead>
        <tbody>
          {side.wallets.map((w) => (
            <tr key={w.wallet}>
              <td style={{ whiteSpace: "normal" }}>
                <WalletCell w={w} t={t} />
              </td>
              <td className="is-right" data-label={t("评分")}>
                {w.score != null ? (
                  Math.round(w.score)
                ) : (
                  <span className="faint">—</span>
                )}
              </td>
              <td className="is-right mono" data-label={t("市值")}>
                {usd(w.valueUsd)}
              </td>
              <td className="is-right mono" data-label={t("建仓均价")}>
                {price(w.avgPrice)}
              </td>
              <td className="is-right mono" data-label={t("浮盈亏")}>
                <Pnl n={w.unrealizedUsd} />
              </td>
              <td className="is-right muted" data-label={t("首次建仓")}>
                {w.firstEntryAt != null ? ago(w.firstEntryAt, t) : "—"}
              </td>
              <td className="is-right muted" data-label={t("最近动作")}>
                {w.lastEventAt != null ? ago(w.lastEventAt, t) : "—"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {hidden > 0 && (
        <div className="ds-hint" style={{ marginTop: "var(--s-1)" }}>
          {t("另有 {n} 个小一些的钱包没列出。", { n: hidden })}
        </div>
      )}
    </div>
  );
}

function MarketDetail({
  m,
  t,
  lang,
}: {
  m: HoldingMarket;
  t: TFn;
  lang: string;
}) {
  // 中文全角冒号后不留空格;英文冒号后要一个。
  const lead = lang === "zh" ? "" : " ";
  return (
    <div>
      {m.sides.map((s) => (
        <SideDetail key={s.outcomeIndex} side={s} t={t} />
      ))}
      {m.hedged.length > 0 && (
        <div className="ds-hint" style={{ marginTop: "var(--s-3)" }}>
          {t("对冲（两边都有仓、差不到 {k} 倍，不算人头）：", {
            k: HEDGE_RATIO,
          })}
          {m.hedged.map((h, i) => (
            <span key={h.wallet} style={{ whiteSpace: "nowrap" }}>
              {i > 0 ? " · " : lead}
              <WalletLink address={h.wallet}>
                {h.name ?? shortWallet(h.wallet)}
              </WalletLink>{" "}
              {usd(h.valueUsd[0])} / {usd(h.valueUsd[1])}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

const HOLD_SET: readonly HoldFilter[] = HOLD_FILTERS;
const MIN_SET: readonly number[] = MIN_WALLET_CHOICES;
const SETTLE_SET: readonly SettleFilter[] = SETTLE_FILTERS;

type HoldingsView = "board" | "positions" | "cheap" | "moves";
const VIEW_SET: readonly HoldingsView[] = [
  "board",
  "positions",
  "cheap",
  "moves",
];

export default function HoldingsPage() {
  const { t, lang } = useLang();
  const [view, setView] = useState<HoldingsView>("board");
  const [hold, setHold] = useState<HoldFilter>("all");
  const [minWallets, setMinWallets] = useState<number>(DEFAULT_MIN_WALLETS);
  const [settle, setSettle] = useState<SettleFilter>("all");
  const [query, setQuery] = useState("");
  // 搜索框打字时不每个字都请求:停 300ms 再拉。
  const [q, setQ] = useState("");
  const [data, setData] = useState<HoldingsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [urlReady, setUrlReady] = useState(false);
  const activeReq = useRef(0);

  // 筛选只在挂载后从 URL 读一次(与共识页同一约定,SSR 与首屏一致)。
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    const qView = parseChoiceParam(p.get("view"), VIEW_SET);
    if (qView != null) setView(qView);
    const qHold = parseChoiceParam(p.get("hold"), HOLD_SET);
    if (qHold != null) setHold(qHold);
    const qMin = parseChoiceParam(p.get("min"), MIN_SET);
    if (qMin != null) setMinWallets(qMin);
    const qSettle = parseChoiceParam(p.get("settle"), SETTLE_SET);
    if (qSettle != null) setSettle(qSettle);
    const qq = (p.get("q") ?? "").slice(0, 80);
    setQuery(qq);
    setQ(qq);
    setUrlReady(true);
  }, []);

  useEffect(() => {
    const id = setTimeout(() => setQ(query.trim()), 300);
    return () => clearTimeout(id);
  }, [query]);

  // 「变动」视图自己写它的参数(MovesSection);切回持仓再按这一页的写一遍。
  useEffect(() => {
    if (!urlReady || view !== "board") return;
    replaceUrlQuery(
      buildQueryString([
        ["hold", hold !== "all" ? hold : null],
        ["min", minWallets !== DEFAULT_MIN_WALLETS ? String(minWallets) : null],
        ["settle", settle !== "all" ? settle : null],
        ["q", q || null],
      ]),
    );
  }, [urlReady, view, hold, minWallets, settle, q]);

  const load = useCallback(async () => {
    const reqId = ++activeReq.current;
    setLoading(true);
    try {
      const qs = new URLSearchParams({ hold, min: String(minWallets) });
      if (settle !== "all") qs.set("settle", settle);
      if (q) qs.set("q", q);
      const res = await fetch(`/api/holdings?${qs.toString()}`, {
        cache: "no-store",
      });
      const json = (await res.json()) as HoldingsResponse;
      if (reqId !== activeReq.current) return;
      if (json.error) {
        setError(json.error);
        return;
      }
      setError(null);
      setData(json);
    } catch (e) {
      if (reqId === activeReq.current) {
        setError(e instanceof Error ? e.message : String(e));
      }
    } finally {
      if (reqId === activeReq.current) setLoading(false);
    }
  }, [hold, minWallets, settle, q]);

  useEffect(() => {
    if (!urlReady || view !== "board") return;
    load();
  }, [urlReady, view, load]);

  function toggle(cid: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(cid)) next.delete(cid);
      else next.add(cid);
      return next;
    });
  }

  const snapshotAt = data?.snapshotAt ?? null;
  const snapTime =
    snapshotAt != null
      ? new Date(snapshotAt * 1000).toLocaleTimeString(
          lang === "en" ? "en-US" : "zh-CN",
          { hour: "2-digit", minute: "2-digit", hour12: false },
        )
      : null;
  const run = data?.run ?? null;
  const markets = data?.markets ?? [];
  const pager = useRowPager(markets.length);

  const viewSwitch = (
    <div className="filter-row">
      <span className="filter-row__label">{t("视图")}</span>
      <Segmented<HoldingsView>
        ariaLabel={t("视图切换")}
        value={view}
        onChange={setView}
        className="ds-segmented--wrap"
        options={[
          { label: t("按市场"), value: "board" },
          { label: t("按仓位"), value: "positions" },
          {
            label: (
              <span
                title={t("池内钱包均价 ≤ {cents}¢ 的仓：押冷门、押小概率", {
                  cents: Math.round(CHEAP_MAX_AVG_PRICE * 100),
                })}
              >
                {t("低价埋伏")}
              </span>
            ),
            value: "cheap",
          },
          { label: t("变动"), value: "moves" },
        ]}
      />
    </div>
  );

  if (view === "positions" || view === "cheap") {
    // key:两个视图各自从地址栏读一次自己的参数,切换时重新挂载。
    return <PositionsSection key={view} viewSwitch={viewSwitch} mode={view} />;
  }

  if (view === "moves") {
    return (
      <main className="ds-main">
        <PageHead
          title={t("聪明钱持仓榜")}
          aside={
            <CaveatChip
              label={t("持仓变动 · 只展示")}
              heading={t("变动怎么算")}
            >
              <p>
                {t(
                  "每张持仓快照（每小时一张）都和这个钱包的上一张比：多出来的仓是新开，股数多了是加仓，少了是减仓，整个没了是清仓。它不是信号，也不进任何战绩。",
                )}
              </p>
              <p>
                {t(
                  "一笔变动按「变动的股数 × 现价」和「成本的变化」各算一遍，取大的，不到 {floor} 的不记；清仓用上一张快照里的现价。成本不含手续费。",
                  { floor: usd(MOVE_FLOOR_USD) },
                )}
              </p>
              <p>
                {t(
                  "这些不算清仓：这一轮没取到的钱包；仓位多到一页装不下、只看得到一部分的钱包；上游标成已结算、等赎回的仓；市场已经关了的（那是结算后赎回）。市场关没关查不到的，这一轮先不记。一个钱包突然读回来一个仓都没有，先不信，下一轮还是空才记。",
                )}
              </p>
              <p>
                {t(
                  "新进池的钱包，第一张快照只当基准，下一张才开始比。记录留 {days} 天。",
                  { days: MOVES_KEEP_DAYS },
                )}
              </p>
            </CaveatChip>
          }
          desc={t(
            "池内钱包刚动了什么：每小时的持仓快照和上一张比，列出新开、加仓、减仓、清仓。持仓页看谁拿着，这里看谁刚动了。",
          )}
        />
        <MovesSection viewSwitch={viewSwitch} />
      </main>
    );
  }

  return (
    <main className="ds-main">
      <PageHead
        title={t("聪明钱持仓榜")}
        aside={
          <CaveatChip
            label={t("持仓快照 · 只展示")}
            heading={t("这张榜怎么读")}
          >
            <p>
              {t(
                "这是白名单钱包此刻拿着的仓，引擎每小时拍一次快照。它不是信号，也不进任何战绩；要不要当信号用，得先像共识那样跑一段验证期。",
              )}
            </p>
            <p>
              {t(
                "一个钱包在一个市场只算一个人头：成本和现值都不到 {floor} 的小仓不算；两边都有仓时，大的一边不到小的一边 {k} 倍算对冲，两边都不算。做市机器人不计。",
                { floor: usd(WALLET_FLOOR_USD), k: HEDGE_RATIO },
              )}
            </p>
            <p>
              {t(
                "均价 = 成本 ÷ 股数，浮盈亏 = 现值 − 成本，两者同一个成本口径（不含手续费）。排序先看人数，再看金额；金额每个钱包最多计 {cap}，一个大户撑不起一个市场。",
                { cap: usd(RANK_CAP_USD) },
              )}
            </p>
            <p>
              {t(
                "排在前 {n} 个的市场标出 UMA 结算进度：挑战期 = 已有人提议结果、还能被质疑；被质疑 = 首个提议被质疑、等重新提议；UMA 投票 = 重新提议又被质疑。提议不是结果，战绩和结算判定都不看它。",
                { n: SETTLE_TOP_MARKETS },
              )}
            </p>
          </CaveatChip>
        }
        desc={t(
          "白名单钱包现在押着什么：按市场汇总两边的人数、市值、建仓均价对比现价和浮盈亏。共识页看谁刚买，这里看谁拿着不放。",
        )}
      />

      <div className="filter-bar filter-bar--groups">
        {viewSwitch}
        <div className="filter-row">
          <span className="filter-row__label">{t("持有时长")}</span>
          <Segmented<HoldFilter>
            ariaLabel={t("持有时长")}
            value={hold}
            onChange={setHold}
            options={[
              { label: t("全部"), value: "all" },
              {
                label: (
                  <span
                    title={t("这一边的钱包都是 {n} 天内首次建仓", {
                      n: FRESH_DAYS,
                    })}
                  >
                    {t("刚建仓")}
                  </span>
                ),
                value: "fresh",
              },
              {
                label: (
                  <span
                    title={t("这一边的钱包都已拿了 {n} 天以上", {
                      n: LONG_DAYS,
                    })}
                  >
                    {t("拿了很久")}
                  </span>
                ),
                value: "long",
              },
            ]}
          />
        </div>
        <div className="filter-row">
          <span className="filter-row__label">{t("最少钱包")}</span>
          <Segmented<number>
            ariaLabel={t("最少钱包数")}
            value={minWallets}
            onChange={setMinWallets}
            options={MIN_WALLET_CHOICES.map((n) => ({
              label: t("≥{n} 个", { n }),
              value: n,
            }))}
          />
        </div>
        <div className="filter-row">
          <span className="filter-row__label">{t("结算进度")}</span>
          <Segmented<SettleFilter>
            ariaLabel={t("结算进度")}
            value={settle}
            onChange={setSettle}
            options={[
              { label: t("全部"), value: "all" },
              {
                label: (
                  <span
                    title={t(
                      "持仓榜前 {n} 个市场里，在挑战期、被质疑或交了 UMA 投票的",
                      { n: SETTLE_TOP_MARKETS },
                    )}
                  >
                    {t("结算中")}
                  </span>
                ),
                value: "active",
              },
            ]}
          />
        </div>
        <span className="filter-bar__right">
          <input
            className="ds-input"
            style={{ width: 240, maxWidth: "100%" }}
            placeholder={t("搜市场…")}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label={t("搜索")}
          />
        </span>
      </div>

      {error ? (
        <div style={{ marginBottom: "var(--s-4)" }}>
          <LoadError
            error={error}
            staleAt={data ? snapTime : null}
            onRetry={() => load()}
          />
        </div>
      ) : null}

      {data?.stale && snapshotAt != null ? (
        <div
          className="ds-callout ds-callout--warn"
          style={{ marginBottom: "var(--s-4)" }}
        >
          {t(
            "最近一次快照在 {ago}，超过 {h} 小时没有新的：引擎或上游可能出了问题，下面是那时候的持仓。",
            { ago: ago(snapshotAt, t), h: STALE_AFTER_HOURS },
          )}
        </div>
      ) : null}

      {data && snapshotAt != null ? <HoldingsMap map={data.map} /> : null}
      {data?.catTrend && data.catTrend.days.length > 0 ? (
        <CatTrendPanel trend={data.catTrend} />
      ) : null}

      {!data ? (
        !error && (
          <div className="ds-empty">
            <div>{t("加载中…")}</div>
          </div>
        )
      ) : snapshotAt == null ? (
        <StateBlock title={t("还没有持仓快照")}>
          {run == null
            ? t("引擎启动后约 3 分钟拍第一张，之后每小时一次。")
            : run.pool === 0
              ? t(
                  "聪明钱白名单还是空的：引擎每天从官方盈利榜播种，播完的下一轮快照就有了。",
                )
              : t("上一轮快照一个钱包的持仓都没取到，10 分钟后自动重试。")}
        </StateBlock>
      ) : data.total === 0 ? (
        settle === "active" ? (
          <div className="ds-empty">
            <div>
              {t("持仓榜前 {n} 个市场里，眼下没有在挑战期或争议中的", {
                n: data.settlement.topMarkets,
              })}
            </div>
            <div className="ds-hint" style={{ marginTop: "var(--s-2)" }}>
              {data.settlement.checkedAt == null
                ? t("结算进度还没查过，引擎启动约 5 分钟后查第一轮。")
                : t("把「结算进度」切回「全部」看整张榜。")}
            </div>
          </div>
        ) : (
          <div className="ds-empty">
            <div>{t("没有符合条件的市场")}</div>
            <div className="ds-hint" style={{ marginTop: "var(--s-2)" }}>
              {t("把最少钱包降到 ≥1 个、换回「全部」，或换个搜索词再看。")}
            </div>
          </div>
        )
      ) : (
        <div
          className="ds-card"
          style={{ overflow: "hidden", opacity: loading ? 0.6 : 1 }}
        >
          <div className="card-bar">
            <span style={{ fontWeight: 600 }}>
              {t("共 {n} 个市场", { n: data.total })}
            </span>
            {data.total > markets.length && (
              <span className="muted">
                {t("按人数排，显示前 {n} 个", { n: markets.length })}
              </span>
            )}
          </div>
          <div
            className="ds-table-wrap"
            style={{ border: 0, borderRadius: 0, boxShadow: "none" }}
          >
            <table className="ds-table">
              <thead>
                <tr>
                  <th style={{ width: 28, padding: "var(--s-2) var(--s-1)" }} />
                  <th>{t("市场")}</th>
                  <th>{t("结果")}</th>
                  <th className="is-right">{t("钱包")}</th>
                  <th className="is-right">{t("市值")}</th>
                  <th
                    className="is-right"
                    title={t(
                      "按股数加权的建仓均价（成本 ÷ 股数，不含手续费）对比快照时的现价。",
                    )}
                  >
                    {t("均价 → 现价")}
                  </th>
                  <th
                    className="is-right"
                    title={t("现值 − 成本，快照时的浮动盈亏。")}
                  >
                    {t("浮盈亏")}
                  </th>
                  <th
                    className="is-right"
                    title={t(
                      "这一边钱包的持有天数：最短 – 最长，从首次建仓算到快照时刻。",
                    )}
                  >
                    {t("持有时长")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {markets.slice(0, pager.limit).map((m) => {
                  const open = expanded.has(m.conditionId);
                  const label = marketLabel(m);
                  return (
                    <Fragment key={m.conditionId}>
                      <tr
                        onClick={() => toggle(m.conditionId)}
                        style={{ cursor: "pointer" }}
                        title={
                          open ? t("点击收起钱包明细") : t("点击展开钱包明细")
                        }
                      >
                        <td
                          className="muted col-expand"
                          style={{
                            padding: "var(--s-3) var(--s-1)",
                            textAlign: "center",
                            userSelect: "none",
                          }}
                        >
                          {open ? "▾" : "▸"}
                        </td>
                        <td className="cell-wrap" style={{ maxWidth: 380 }}>
                          <div>
                            {m.eventSlug ? (
                              <a
                                href={marketUrl(m.eventSlug)}
                                target="_blank"
                                rel="noreferrer"
                                title={label.full ?? undefined}
                                onClick={(e) => e.stopPropagation()}
                              >
                                {label.main}
                              </a>
                            ) : (
                              <span title={label.full ?? undefined}>
                                {label.main}
                              </span>
                            )}
                            <div
                              style={{
                                display: "flex",
                                alignItems: "center",
                                flexWrap: "wrap",
                                gap: "var(--s-2)",
                                marginTop: "var(--s-1)",
                                fontSize: "var(--t-sm)",
                                color: "var(--ww-text-muted)",
                              }}
                            >
                              {label.event ? <span>{label.event}</span> : null}
                              {m.settlement && (
                                <SettlementMark
                                  s={m.settlement}
                                  majorIndex={majorSideIndex(m.sides)}
                                  t={t}
                                  lang={lang}
                                />
                              )}
                              {m.endDate && (
                                <span>
                                  {t("{date} 结束", { date: m.endDate })}
                                </span>
                              )}
                              {m.hedged.length > 0 && (
                                <span
                                  title={t(
                                    "两边都有仓、差不到 {k} 倍的钱包，不算进任何一边。展开看是谁。",
                                    { k: HEDGE_RATIO },
                                  )}
                                >
                                  {t("对冲 {n} 个", { n: m.hedged.length })}
                                </span>
                              )}
                              <span>
                                <MarketSlugActions
                                  slug={m.slug}
                                  eventSlug={m.eventSlug}
                                  conditionId={m.conditionId}
                                />
                              </span>
                            </div>
                          </div>
                        </td>
                        <td className="col-desktop" data-label={t("结果")}>
                          <Lines
                            sides={m.sides}
                            render={(s) => (
                              <>
                                <SplitSwatch side={s.outcomeIndex} />
                                <Tag>{s.outcome || "—"}</Tag>
                              </>
                            )}
                          />
                        </td>
                        <td
                          className="col-desktop is-right mono"
                          data-label={t("钱包")}
                        >
                          <Lines
                            sides={m.sides}
                            render={(s) => s.walletCount}
                          />
                        </td>
                        <td
                          className="col-desktop is-right mono"
                          data-label={t("市值")}
                        >
                          <Lines
                            sides={m.sides}
                            render={(s) => usd(s.valueUsd)}
                          />
                          <SideSplit sides={m.sides} />
                        </td>
                        <td
                          className="col-desktop is-right mono"
                          data-label={t("均价 → 现价")}
                        >
                          <Lines
                            sides={m.sides}
                            render={(s) =>
                              `${price(s.avgPrice)} → ${price(s.curPrice)}`
                            }
                          />
                        </td>
                        <td
                          className="col-desktop is-right mono"
                          data-label={t("浮盈亏")}
                        >
                          <Lines
                            sides={m.sides}
                            render={(s) => <Pnl n={s.unrealizedUsd} />}
                          />
                        </td>
                        <td
                          className="col-desktop is-right"
                          data-label={t("持有时长")}
                        >
                          <Lines
                            sides={m.sides}
                            render={(s) => holdSpan(s, snapshotAt, t)}
                          />
                        </td>
                        <td className="col-mobile">
                          <MobileSides
                            sides={m.sides}
                            atSec={snapshotAt}
                            t={t}
                          />
                        </td>
                      </tr>
                      {open ? (
                        <tr>
                          <td
                            colSpan={8}
                            style={{
                              padding: "0 var(--s-4) var(--s-4)",
                              background: "var(--ww-surface)",
                            }}
                          >
                            <MarketDetail m={m} t={t} lang={lang} />
                          </td>
                        </tr>
                      ) : null}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
          <MoreRows pager={pager} />
          {run && run.failed > 0 ? (
            <div className="note-strip note-strip--warn">
              {t(
                "上一轮快照有 {n} 个钱包没取到，沿用它们最近 3 小时内的持仓。",
                { n: run.failed },
              )}
            </div>
          ) : null}
          <div className="note-strip">
            {run && snapTime
              ? t(
                  "{time} 的快照（每小时一次）· 取到 {ok}/{pool} 个白名单钱包，{n} 个计入人数 · 做市机器人 {mm} 个不计",
                  {
                    time: snapTime,
                    ok: run.ok,
                    pool: run.pool,
                    n: data.walletsInPlay,
                    mm: run.skippedMm,
                  },
                )
              : snapTime
                ? t("{time} 的快照（每小时一次）", { time: snapTime })
                : null}
            {run && run.truncated > 0 ? (
              <div>
                {t(
                  "{n} 个钱包的仓位多于 {rows} 个，只取了市值最大的 {rows} 个，更小的仓可能没算上。",
                  { n: run.truncated, rows: ROWS_PER_WALLET },
                )}
              </div>
            ) : null}
          </div>
          <SettlementNote o={data.settlement} t={t} lang={lang} />
        </div>
      )}
    </main>
  );
}

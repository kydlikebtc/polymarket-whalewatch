"use client";

import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import type {
  ComboFillView,
  ComboLeg,
  ComboMarketView,
  ComboResponse,
  ComboWalletLocal,
  LegStatus,
} from "../../lib/comboFills";
import {
  COMBO_MARKET_MIN_COMBOS,
  COMBO_MIN_CHOICES,
  COMBO_POLL_SEC,
  COMBO_PRODUCT_MAX_LAG_MIN,
  COMBO_REFRESH_HOURS,
  COMBO_STALE_MIN,
  COMBO_STATUS_FILTERS,
  COMBO_VIEW_DAYS,
  type ComboStatusFilter,
} from "../../lib/comboRules";
import { useLang } from "../i18n";
import {
  CaveatChip,
  CopyButton,
  fmtSignedUsdCompact,
  LoadError,
  MarketSlugActions,
  PageHead,
  RefreshControl,
  Segmented,
  SideTag,
  StatCard,
  StateBlock,
  Tag,
  WalletLink,
} from "../ui";
import {
  buildQueryString,
  parseChoiceParam,
  replaceUrlQuery,
} from "../urlQuery";

// 组合单雷达(2026-11-03)。组合单是几条腿捆成的一个仓,全中才赔;主扫描一直
// 跳过它们(没有单一结果)。引擎每分钟把成交流里 ≥ $1,000 的组合单成交收进库、
// 用成交的钱包查一次腿(lib/comboFills.ts),这页只读库。**只展示**:不推送、
// 不进信号和战绩。

type TFn = (zh: string, params?: Record<string, string | number>) => string;

/** 主行里最多列几条腿,多的展开看。 */
const LEGS_IN_ROW = 3;
/** 引擎启动后第一次收录大约在几分钟后(worker/embeddedEngine 的首跑 220 秒)。 */
const FIRST_RUN_MIN = 4;

// 无符号的紧凑金额($1.5k):fmtSignedUsdCompact 去掉符号位。
const usd = (n: number): string => fmtSignedUsdCompact(Math.abs(n)).slice(1);
const price = (p: number | null): string => (p == null ? "—" : p.toFixed(3));
const shortWallet = (w: string): string =>
  w.length > 12 ? `${w.slice(0, 6)}…${w.slice(-4)}` : w;
const minLabel = (n: number): string => `≥$${n / 1000}k`;

function ago(tsSec: number, t: TFn): string {
  const mins = Math.max(0, Math.round((Date.now() / 1000 - tsSec) / 60));
  if (mins < 60) return t("{n} 分钟前", { n: mins });
  const h = mins / 60;
  if (h < 48) return t("{n} 小时前", { n: Math.round(h) });
  return t("{n} 天前", { n: Math.round(h / 24) });
}

// 结束时间:持仓接口只给日期,活动接口给完整时刻(UTC)。
function endLabel(iso: string | null): string {
  if (!iso) return "—";
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

// 腿没查到时,标题按 " AND " 拆开就是各条腿的问题(没有押的结果)。
const titleLegs = (title: string): string[] =>
  title
    .split(" AND ")
    .map((s) => s.trim())
    .filter(Boolean);

function LocalTags({ local, t }: { local: ComboWalletLocal; t: TFn }) {
  // 状态是读数不是按钮:灰标签(与大赢家同一套),做市走琥珀。
  return (
    <>
      {local.status === "whitelist" ? (
        <Tag>{t("🏆 手动白名单")}</Tag>
      ) : local.status === "pool" ? (
        <Tag>{t("在池")}</Tag>
      ) : local.status === "candidate" ? (
        <Tag>{t("候选中")}</Tag>
      ) : null}
      {local.score != null && (
        <span className="muted mono">
          {t("评分 {n}", { n: Math.round(local.score) })}
        </span>
      )}
      {local.isMarketMaker && (
        <span title={t("做市机器人判定：成交市场数 ≥ 1000")}>
          <Tag variant="warn">🤖 {t("做市机器人")}</Tag>
        </span>
      )}
    </>
  );
}

function WalletCell({
  f,
  t,
}: {
  f: ComboFillView & { local: ComboWalletLocal };
  t: TFn;
}) {
  return (
    <div>
      {f.name && <span style={{ display: "block" }}>{f.name}</span>}
      <span style={{ display: "inline-flex", alignItems: "center" }}>
        <WalletLink address={f.wallet}>{shortWallet(f.wallet)}</WalletLink>
        <CopyButton text={f.wallet} />
      </span>
      <span
        style={{
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          gap: "var(--s-2)",
          marginTop: 2,
          fontSize: "var(--t-sm)",
        }}
      >
        <LocalTags local={f.local} t={t} />
      </span>
    </div>
  );
}

function ComboCell({ f, t }: { f: ComboFillView; t: TFn }) {
  const legs = f.legs;
  const lines: { key: string; outcome: string | null; text: string }[] = legs
    ? legs.map((l) => ({
        key: String(l.index),
        outcome: l.outcome || null,
        text: l.question || l.eventTitle || "—",
      }))
    : titleLegs(f.title).map((text, i) => ({
        key: String(i),
        outcome: null,
        text,
      }));
  const rest = lines.length - LEGS_IN_ROW;
  return (
    <div>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          flexWrap: "wrap",
          gap: "var(--s-2)",
        }}
      >
        <Tag>{t("{n} 条腿", { n: lines.length })}</Tag>
        {f.pick === "no" && (
          <span title={t("买的是「不全中」那边：只要有一条腿输就赔。")}>
            <Tag>{t("押不全中")}</Tag>
          </span>
        )}
      </div>
      {lines.slice(0, rest > 0 ? LEGS_IN_ROW - 1 : LEGS_IN_ROW).map((l) => (
        <span
          key={l.key}
          style={{
            display: "block",
            marginTop: "var(--s-1)",
            fontSize: "var(--t-sm)",
          }}
        >
          {l.outcome && (
            <span style={{ fontWeight: 600, marginRight: 6 }}>{l.outcome}</span>
          )}
          <span className="muted">{l.text}</span>
        </span>
      ))}
      {rest > 0 && (
        <span
          className="muted"
          style={{
            display: "block",
            marginTop: "var(--s-1)",
            fontSize: "var(--t-sm)",
          }}
        >
          {t("另有 {n} 条腿，展开看全部", { n: rest + 1 })}
        </span>
      )}
    </div>
  );
}

function PriceCell({ f, t }: { f: ComboFillView; t: TFn }) {
  const p = f.legsProduct;
  const premium = p != null && p > 0 ? (f.price / p - 1) * 100 : null;
  return (
    <div>
      <span className="mono">{price(f.price)}</span>
      {p != null && (
        <span
          className="muted mono"
          style={{ display: "block", fontSize: "var(--t-sm)" }}
          title={t(
            "查腿那一刻各条腿的价格相乘（假设各腿互不相关时的全中概率）；同场比赛的腿往往相关，溢价只是参考，未验证。",
          )}
        >
          {t("腿价乘积 {p}", { p: price(p) })}
          {premium != null && (
            <span style={{ display: "block" }}>
              {t("溢价 {pct}", {
                pct: `${premium >= 0 ? "+" : "−"}${Math.abs(premium).toFixed(1)}%`,
              })}
            </span>
          )}
        </span>
      )}
    </div>
  );
}

function ResultCell({ f, t }: { f: ComboFillView; t: TFn }) {
  if (f.side === "SELL") return <span className="faint">—</span>;
  if (f.legs == null) {
    return (
      <span
        className="muted"
        title={t("引擎还没查到这个组合单的腿，下一轮会再查。")}
      >
        {t("查腿中")}
      </span>
    );
  }
  if (f.pick == null || f.result == null) {
    return (
      <span
        className="muted"
        title={t(
          "持仓接口没给出这笔买的是哪一边（比如钱包已经卖掉了），不判结果。",
        )}
      >
        {t("方向未知")}
      </span>
    );
  }
  if (f.result === "won") return <span>✅ {t("赢")}</span>;
  if (f.result === "lost") return <span>❌ {t("输")}</span>;
  if (f.result === "partial") {
    return (
      <span
        title={t(
          "全部腿已结算，有腿既不是赢也不是输（比如作废），只赔一部分。",
        )}
      >
        ➖ {t("部分赔付")}
      </span>
    );
  }
  const n = f.legs.length;
  const k = f.legsResolved ?? 0;
  return (
    <span className="muted" title={t("已结算 {k} 条腿，共 {n} 条", { k, n })}>
      {t("进行中 {k}/{n}", { k, n })}
    </span>
  );
}

function LegStatusCell({ status, t }: { status: LegStatus; t: TFn }) {
  if (status === "OPEN") return <span className="muted">{t("进行中")}</span>;
  if (status === "RESOLVED_WIN") return <span>✅ {t("中了")}</span>;
  if (status === "RESOLVED_LOSS") return <span>❌ {t("没中")}</span>;
  return <span title={status}>➖ {t("其他结算")}</span>;
}

// 市场名:有真市场 id 就链到本站市场卡,否则链到 Polymarket 的事件页。
function MarketLink({
  question,
  conditionId,
  eventSlug,
  t,
}: {
  question: string;
  conditionId: string | null;
  eventSlug: string;
  t: TFn;
}) {
  const text = question || "—";
  if (conditionId) {
    return (
      <a
        href={`/market/${conditionId}`}
        title={t("打开市场卡")}
        onClick={(e) => e.stopPropagation()}
      >
        {text}
      </a>
    );
  }
  if (eventSlug) {
    return (
      <a
        href={`https://polymarket.com/event/${eventSlug}`}
        target="_blank"
        rel="noreferrer"
        onClick={(e) => e.stopPropagation()}
      >
        {text}
      </a>
    );
  }
  return <span>{text}</span>;
}

function LegsDetail({ f, t }: { f: ComboFillView; t: TFn }) {
  if (!f.legs) {
    return (
      <div className="ds-hint" style={{ marginTop: "var(--s-3)" }}>
        {t("引擎还没查到这个组合单的腿，下一轮会再查。")}
      </div>
    );
  }
  return (
    <div style={{ marginTop: "var(--s-3)" }}>
      <table className="ds-table--compact">
        <thead>
          <tr>
            <th style={{ width: "4%" }}>#</th>
            <th style={{ width: "40%" }}>{t("市场")}</th>
            <th style={{ width: "16%" }}>{t("押的结果")}</th>
            <th className="is-right" style={{ width: "10%" }}>
              {t("腿价")}
            </th>
            <th style={{ width: "12%" }}>{t("状态")}</th>
            <th className="is-right" style={{ width: "18%" }}>
              {t("结束")}
            </th>
          </tr>
        </thead>
        <tbody>
          {f.legs.map((l: ComboLeg) => (
            <tr key={l.index}>
              <td className="muted" data-label="#">
                {l.index + 1}
              </td>
              <td style={{ whiteSpace: "normal" }}>
                <div>
                  <MarketLink
                    question={l.question}
                    conditionId={l.conditionId}
                    eventSlug={l.eventSlug}
                    t={t}
                  />
                  <span
                    style={{
                      display: "flex",
                      alignItems: "center",
                      flexWrap: "wrap",
                      gap: "var(--s-2)",
                      marginTop: 2,
                      fontSize: "var(--t-sm)",
                      color: "var(--ww-text-muted)",
                    }}
                  >
                    {l.eventTitle && <span>{l.eventTitle}</span>}
                    <span>
                      <MarketSlugActions
                        slug={l.slug}
                        eventSlug={l.eventSlug}
                        conditionId={l.conditionId}
                      />
                    </span>
                  </span>
                </div>
              </td>
              <td data-label={t("押的结果")}>
                <Tag>{l.outcome || "—"}</Tag>
              </td>
              <td className="is-right mono" data-label={t("腿价")}>
                {l.status === "OPEN" ? price(l.price) : "—"}
              </td>
              <td data-label={t("状态")}>
                <LegStatusCell status={l.status} t={t} />
              </td>
              <td className="is-right muted" data-label={t("结束")}>
                {endLabel(l.endDate)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div
        className="ds-hint"
        style={{
          display: "flex",
          flexWrap: "wrap",
          gap: "var(--s-3)",
          marginTop: "var(--s-2)",
        }}
      >
        {f.legsAt != null && (
          <span>
            {t("腿的价格和状态读于 {ago}", { ago: ago(f.legsAt, t) })}
          </span>
        )}
        <a
          href={`https://polygonscan.com/tx/${f.txHash}`}
          target="_blank"
          rel="noreferrer"
          onClick={(e) => e.stopPropagation()}
        >
          {t("查看链上交易")}
        </a>
      </div>
    </div>
  );
}

function TopOutcome({ m, t }: { m: ComboMarketView; t: TFn }) {
  const mark =
    m.topStatus === "OPEN"
      ? null
      : m.topStatus === "RESOLVED_WIN"
        ? "✅"
        : m.topStatus === "RESOLVED_LOSS"
          ? "❌"
          : "➖";
  return (
    <div>
      <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
        {mark && <span>{mark}</span>}
        <Tag>{m.topOutcome || "—"}</Tag>
      </span>
      <span
        className="muted"
        style={{ display: "block", fontSize: "var(--t-sm)", marginTop: 2 }}
      >
        {t("{k}/{n} 个组合单", { k: m.topOutcomeCombos, n: m.combos })}
      </span>
    </div>
  );
}

function MarketsCard({
  markets,
  loading,
  t,
}: {
  markets: ComboMarketView[];
  loading: boolean;
  t: TFn;
}) {
  return (
    <div
      className="ds-card"
      style={{
        overflow: "hidden",
        opacity: loading ? 0.6 : 1,
        marginTop: "var(--s-5)",
      }}
    >
      <div className="card-bar">
        <span style={{ fontWeight: 600 }}>{t("最常被组合的市场")}</span>
        <span className="muted">
          {t("近 {d} 天 · 至少 {n} 个组合单押到 · 按个数排", {
            d: COMBO_VIEW_DAYS,
            n: COMBO_MARKET_MIN_COMBOS,
          })}
        </span>
      </div>
      {markets.length === 0 ? (
        <div className="ds-empty">
          <div>
            {t("还没有市场被 {n} 个以上的组合单押到。", {
              n: COMBO_MARKET_MIN_COMBOS,
            })}
          </div>
          <div className="ds-hint" style={{ marginTop: "var(--s-2)" }}>
            {t("腿还没查到的组合单不算；收录多了自然会有。")}
          </div>
        </div>
      ) : (
        <div
          className="ds-table-wrap"
          style={{ border: 0, borderRadius: 0, boxShadow: "none" }}
        >
          <table className="ds-table">
            <thead>
              <tr>
                <th>{t("市场")}</th>
                <th className="is-right" title={t("含这个市场的组合单个数。")}>
                  {t("组合单")}
                </th>
                <th className="is-right" title={t("买过这些组合单的钱包数。")}>
                  {t("钱包")}
                </th>
                <th
                  className="is-right"
                  title={t(
                    "这些组合单成交的金额合计；一笔组合单的金额会算进它的每一条腿。",
                  )}
                >
                  {t("金额")}
                </th>
                <th title={t("被押得最多的结果，和押它的组合单个数。")}>
                  {t("押得最多")}
                </th>
                <th
                  className="is-right"
                  title={t("押得最多那个结果最近一次读到的价格。")}
                >
                  {t("现价")}
                </th>
              </tr>
            </thead>
            <tbody>
              {markets.map((m) => (
                <tr key={m.key}>
                  <td className="cell-wrap" style={{ maxWidth: 420 }}>
                    <div>
                      <MarketLink
                        question={m.question}
                        conditionId={m.conditionId}
                        eventSlug={m.eventSlug}
                        t={t}
                      />
                      <span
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
                        {m.eventTitle && <span>{m.eventTitle}</span>}
                        {m.endDate && (
                          <span>
                            {t("{date} 结束", { date: endLabel(m.endDate) })}
                          </span>
                        )}
                        <span>
                          <MarketSlugActions
                            slug={m.slug}
                            eventSlug={m.eventSlug}
                            conditionId={m.conditionId}
                          />
                        </span>
                      </span>
                    </div>
                  </td>
                  <td className="is-right mono" data-label={t("组合单")}>
                    {m.combos}
                  </td>
                  <td className="is-right mono" data-label={t("钱包")}>
                    {m.wallets}
                  </td>
                  <td className="is-right mono" data-label={t("金额")}>
                    {usd(m.usd)}
                  </td>
                  <td data-label={t("押得最多")}>
                    <TopOutcome m={m} t={t} />
                  </td>
                  <td className="is-right mono" data-label={t("现价")}>
                    {m.topStatus === "OPEN" ? price(m.topPrice) : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="note-strip">
        {t(
          "一个市场在不同组合单里可能押的是不同结果：押得最多、现价都只看被押得最多的那个结果。",
        )}
      </div>
    </div>
  );
}

const MIN_SET: readonly number[] = COMBO_MIN_CHOICES;
const STATUS_SET: readonly ComboStatusFilter[] = COMBO_STATUS_FILTERS;
const DEFAULT_MIN = COMBO_MIN_CHOICES[0];

export default function CombosPage() {
  const { t, lang } = useLang();
  const [minUsd, setMinUsd] = useState<number>(DEFAULT_MIN);
  const [status, setStatus] = useState<ComboStatusFilter>("all");
  const [query, setQuery] = useState("");
  // 搜索框打字时不每个字都请求:停 300ms 再拉。
  const [q, setQ] = useState("");
  const [data, setData] = useState<ComboResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [auto, setAuto] = useState(true);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [urlReady, setUrlReady] = useState(false);
  const activeReq = useRef(0);

  // 筛选只在挂载后从 URL 读一次(与持仓榜同一约定,SSR 与首屏一致)。
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    const qMin = parseChoiceParam(p.get("min"), MIN_SET);
    if (qMin != null) setMinUsd(qMin);
    const qStatus = parseChoiceParam(p.get("status"), STATUS_SET);
    if (qStatus != null) setStatus(qStatus);
    const qq = (p.get("q") ?? "").slice(0, 80);
    setQuery(qq);
    setQ(qq.trim());
    setUrlReady(true);
  }, []);

  useEffect(() => {
    const id = setTimeout(() => setQ(query.trim()), 300);
    return () => clearTimeout(id);
  }, [query]);

  useEffect(() => {
    if (!urlReady) return;
    replaceUrlQuery(
      buildQueryString([
        ["min", minUsd !== DEFAULT_MIN ? String(minUsd) : null],
        ["status", status !== "all" ? status : null],
        ["q", q || null],
      ]),
    );
  }, [urlReady, minUsd, status, q]);

  const load = useCallback(async () => {
    const reqId = ++activeReq.current;
    setLoading(true);
    try {
      const qs = new URLSearchParams({ min: String(minUsd), status });
      if (q) qs.set("q", q);
      const res = await fetch(`/api/combos?${qs.toString()}`, {
        cache: "no-store",
      });
      const json = (await res.json()) as ComboResponse;
      if (reqId !== activeReq.current) return;
      if (json.error) {
        setError(json.error);
        return;
      }
      setError(null);
      setData(json);
      setUpdatedAt(
        new Date().toLocaleTimeString(lang === "en" ? "en-US" : "zh-CN", {
          hour12: false,
        }),
      );
    } catch (e) {
      if (reqId === activeReq.current) {
        setError(e instanceof Error ? e.message : String(e));
      }
    } finally {
      if (reqId === activeReq.current) setLoading(false);
    }
  }, [minUsd, status, q, lang]);

  useEffect(() => {
    if (!urlReady) return;
    load();
  }, [urlReady, load]);

  // 引擎每分钟收一次,页面跟着每分钟拉一次(可关)。
  useEffect(() => {
    if (!urlReady || !auto) return;
    const id = setInterval(load, COMBO_POLL_SEC * 1000);
    return () => clearInterval(id);
  }, [urlReady, auto, load]);

  function toggle(key: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  const run = data?.run ?? null;
  const fills = data?.fills ?? [];
  const day = data?.day ?? null;
  const filtered = minUsd !== DEFAULT_MIN || status !== "all" || q !== "";

  return (
    <main className="ds-main">
      <PageHead
        title={t("组合单雷达")}
        aside={
          <CaveatChip label={t("组合单 · 只展示")} heading={t("这页怎么读")}>
            <p>
              {t(
                "组合单是把几条腿（各是一个普通市场里的一个结果）捆成一个仓，全中才赔。主扫描和告警一直跳过它们（没有单一结果，没法按一个市场结算），这页把它们单独收下来。只展示：不推送，不进信号和战绩。",
              )}
            </p>
            <p>
              {t(
                "收录门槛：一笔成交的金额（股数 × 价格）≥ {min}。引擎每分钟读一次成交流；新出现的组合单用成交的钱包查一次腿，还没结算完的，有腿过了结束时间就每隔 {h} 小时再查一次。",
                { min: usd(DEFAULT_MIN), h: COMBO_REFRESH_HOURS },
              )}
            </p>
            <p>
              {t(
                "「赢了可得」= 股数：这笔押的那边赢了，每股赔 $1（买全中那边就是全中时）。输赢按这笔买的那边算：一条腿输了整单就输；买「不全中」那边的，输赢反过来读。卖出不判输赢。",
              )}
            </p>
            <p>
              {t(
                "「腿价乘积」= 查腿那一刻各条腿的价格相乘，即假设各腿互不相关时的全中概率，只给成交后 {m} 分钟内查到的。同一场比赛的几条腿往往相关，所以它不是公平价；成交价比它高出的「溢价」只是参考，未验证。",
                { m: COMBO_PRODUCT_MAX_LAG_MIN },
              )}
            </p>
          </CaveatChip>
        }
        desc={t(
          "最近的大额组合单成交：每笔押了哪几条腿、各条腿现在的价格和结算进度，以及最常被组合在一起的市场。",
        )}
        actions={
          <RefreshControl
            updatedAt={updatedAt}
            loading={loading}
            failed={Boolean(error)}
            auto={auto}
            onAutoChange={setAuto}
            intervalLabel={t("每分钟自动刷新")}
            onRefresh={() => load()}
          />
        }
      />

      {error ? (
        <div style={{ marginBottom: "var(--s-4)" }}>
          <LoadError
            error={error}
            staleAt={data ? updatedAt : null}
            autoRetry={auto}
            onRetry={() => load()}
          />
        </div>
      ) : null}

      {data?.stale && run ? (
        <div
          className="ds-callout ds-callout--warn"
          style={{ marginBottom: "var(--s-4)" }}
        >
          {run.lastOkAt != null
            ? t(
                "最近一次读到成交流在 {ago}，超过 {m} 分钟没有新的：引擎或上游可能出了问题，下面是那时候收录的。",
                { ago: ago(run.lastOkAt, t), m: COMBO_STALE_MIN },
              )
            : t("引擎还没成功读到过成交流：上游可能出了问题。")}
        </div>
      ) : null}

      {/* 引擎还没跑过就不摆一排 0:下面的空状态会说明。 */}
      {day && run ? (
        <section className="kpi" style={{ marginBottom: "var(--s-5)" }}>
          <StatCard label={t("组合单买入")}>
            <div className="kpi-value">{t("{n} 笔", { n: day.fills })}</div>
            <div className="kpi-sub">
              {t("近 24 小时 · {w} 个钱包", { w: day.wallets })}
            </div>
          </StatCard>
          <StatCard label={t("投入")}>
            <div className="kpi-value">{usd(day.usd)}</div>
            <div className="kpi-sub">{t("近 24 小时合计")}</div>
          </StatCard>
          <StatCard label={t("赢了可得")}>
            <div className="kpi-value">{usd(day.payout)}</div>
            <div className="kpi-sub">{t("押中时的赔付合计")}</div>
          </StatCard>
          <StatCard label={t("最大一笔")}>
            <div className="kpi-value">
              {day.biggest ? usd(day.biggest.usd) : "—"}
            </div>
            <div className="kpi-sub">
              {day.biggest
                ? t("赢了可得 {payout} · {ago}", {
                    payout: usd(day.biggest.size),
                    ago: ago(day.biggest.ts, t),
                  })
                : t("近 24 小时没有")}
            </div>
          </StatCard>
        </section>
      ) : null}

      <div className="filter-bar filter-bar--groups">
        <div className="filter-row">
          <span className="filter-row__label">{t("最小金额")}</span>
          <Segmented<number>
            ariaLabel={t("最小金额")}
            value={minUsd}
            onChange={setMinUsd}
            options={COMBO_MIN_CHOICES.map((n) => ({
              label: minLabel(n),
              value: n,
            }))}
          />
        </div>
        <div className="filter-row">
          <span className="filter-row__label">{t("输赢")}</span>
          <Segmented<ComboStatusFilter>
            ariaLabel={t("输赢")}
            value={status}
            onChange={setStatus}
            options={[
              { label: t("全部"), value: "all" },
              {
                label: <span title={t("还有腿没结算")}>{t("进行中")}</span>,
                value: "open",
              },
              {
                label: <span title={t("赢、输或部分赔付")}>{t("已结算")}</span>,
                value: "settled",
              },
            ]}
          />
        </div>
        <span className="filter-bar__right">
          <input
            className="ds-input"
            style={{ width: 260, maxWidth: "100%" }}
            placeholder={t("搜市场、结果或钱包…")}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label={t("搜索")}
          />
        </span>
      </div>

      {!data ? (
        !error && (
          <div className="ds-empty">
            <div>{t("加载中…")}</div>
          </div>
        )
      ) : run == null && data.total === 0 ? (
        <StateBlock title={t("还没有收录组合单")}>
          {t("引擎启动后约 {m} 分钟开始收录，之后每分钟一次。", {
            m: FIRST_RUN_MIN,
          })}
        </StateBlock>
      ) : data.total === 0 && !filtered ? (
        <StateBlock
          title={t("近 {d} 天还没有收录到组合单成交", { d: COMBO_VIEW_DAYS })}
        >
          {t("收录门槛是单笔 ≥ {min}；组合单比普通成交少得多，空一阵是常态。", {
            min: usd(DEFAULT_MIN),
          })}
        </StateBlock>
      ) : data.total === 0 ? (
        <div className="ds-empty">
          <div>{t("没有符合条件的成交")}</div>
          <div className="ds-hint" style={{ marginTop: "var(--s-2)" }}>
            {t("把最小金额降到 ≥$1k、换回「全部」，或换个搜索词再看。")}
          </div>
        </div>
      ) : (
        <div
          className="ds-card"
          style={{ overflow: "hidden", opacity: loading ? 0.6 : 1 }}
        >
          <div className="card-bar">
            <span style={{ fontWeight: 600 }}>
              {t("近 {d} 天 {n} 笔", { d: COMBO_VIEW_DAYS, n: data.total })}
            </span>
            {data.total > fills.length && (
              <span className="muted">
                {t("显示最新 {n} 笔", { n: fills.length })}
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
                  <th>{t("组合")}</th>
                  <th>{t("钱包")}</th>
                  <th>{t("方向")}</th>
                  <th
                    className="is-right"
                    title={t("每股组合仓的成交价；灰字是腿价乘积和溢价。")}
                  >
                    {t("价格")}
                  </th>
                  <th className="is-right" title={t("股数 × 价格。")}>
                    {t("投入")}
                  </th>
                  <th
                    className="is-right"
                    title={t("股数：这笔押的那边赢了，每股赔 $1。")}
                  >
                    {t("赢了可得")}
                  </th>
                  <th title={t("按这笔买的那边算。")}>{t("输赢")}</th>
                  <th className="is-right">{t("时间")}</th>
                </tr>
              </thead>
              <tbody>
                {fills.map((f) => {
                  const open = expanded.has(f.key);
                  return (
                    <Fragment key={f.key}>
                      <tr
                        onClick={() => toggle(f.key)}
                        style={{ cursor: "pointer" }}
                        title={
                          open ? t("点击收起腿的明细") : t("点击展开腿的明细")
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
                        <td
                          className="cell-wrap"
                          style={{ minWidth: 200, maxWidth: 420 }}
                        >
                          <ComboCell f={f} t={t} />
                        </td>
                        <td
                          style={{ whiteSpace: "normal" }}
                          data-label={t("钱包")}
                        >
                          <WalletCell f={f} t={t} />
                        </td>
                        <td data-label={t("方向")}>
                          <SideTag side={f.side} />
                        </td>
                        <td className="is-right" data-label={t("价格")}>
                          <PriceCell f={f} t={t} />
                        </td>
                        <td className="is-right mono" data-label={t("投入")}>
                          {usd(f.usd)}
                        </td>
                        <td
                          className="is-right mono"
                          data-label={t("赢了可得")}
                        >
                          {f.side === "BUY" ? (
                            usd(f.size)
                          ) : (
                            <span className="faint">—</span>
                          )}
                        </td>
                        <td data-label={t("输赢")}>
                          <ResultCell f={f} t={t} />
                        </td>
                        <td className="is-right muted" data-label={t("时间")}>
                          {ago(f.ts, t)}
                        </td>
                      </tr>
                      {open ? (
                        <tr>
                          <td
                            colSpan={9}
                            style={{
                              padding: "0 var(--s-4) var(--s-4)",
                              background: "var(--ww-surface)",
                            }}
                          >
                            <LegsDetail f={f} t={t} />
                          </td>
                        </tr>
                      ) : null}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
          {run?.gap ? (
            <div className="note-strip note-strip--warn">
              {t("上一轮成交流积压超过能翻的页数，中间可能漏了一段组合单。")}
            </div>
          ) : null}
          <div className="note-strip">
            {t(
              "来源：Polymarket Data API 的成交流（只收主动成交的一方），腿取自成交钱包的组合单持仓和活动记录。",
            )}
            {data.pendingLegs > 0 ? (
              <div>
                {t("{n} 笔的腿还没查到，引擎会在接下来几轮里补上。", {
                  n: data.pendingLegs,
                })}
              </div>
            ) : null}
            <div>
              {t(
                "已结算组合单里赢得最多的几笔，在聪明钱发现的「大赢家」视图里（分类选「组合单」）。",
              )}{" "}
              <a href="/discovery">{t("去聪明钱发现")}</a>
            </div>
          </div>
        </div>
      )}

      {data && data.total > 0 ? (
        <MarketsCard markets={data.markets} loading={loading} t={t} />
      ) : null}
    </main>
  );
}

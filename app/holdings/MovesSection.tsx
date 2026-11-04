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
  DEFAULT_MOVE_MIN_USD,
  DEFAULT_MOVE_WINDOW,
  MOVE_KIND_FILTERS,
  MOVE_MIN_USD_CHOICES,
  MOVE_WINDOW_CHOICES,
  MOVES_KEEP_DAYS,
  STALE_AFTER_HOURS,
  type MoveKind,
  type MoveKindFilter,
} from "../../lib/holdingsRules";
import type { MoveRow, MovesResponse } from "../../lib/positionMoves";
import { useLang } from "../i18n";
import {
  CopyButton,
  fmtSignedUsdCompact,
  LoadError,
  MarketSlugActions,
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

// 持仓变动流(/holdings 的「变动」页,2026-11-04)。每小时的持仓快照和每个钱包
// 上一张比,列出新开、加仓、减仓、清仓(lib/positionMoves.ts)。按快照分组,新的
// 在前。**只展示**:不发信号、不进战绩。筛选写进 URL(view=moves 加下面四个)。

type TFn = (zh: string, params?: Record<string, string | number>) => string;

const usd = (n: number): string => fmtSignedUsdCompact(Math.abs(n)).slice(1);
const price = (p: number | null): string => (p == null ? "—" : p.toFixed(3));
const shortWallet = (w: string): string =>
  w.length > 12 ? `${w.slice(0, 6)}…${w.slice(-4)}` : w;

// 股数的紧凑写法:12.5k / 1.2m;一千以下取整。
function shares(n: number): string {
  const abs = Math.abs(n);
  if (abs >= 1_000_000) return `${(abs / 1_000_000).toFixed(1)}m`;
  if (abs >= 1_000) return `${(abs / 1_000).toFixed(abs >= 10_000 ? 0 : 1)}k`;
  return String(Math.round(abs));
}

function ago(tsSec: number, t: TFn): string {
  const mins = Math.max(0, Math.round((Date.now() / 1000 - tsSec) / 60));
  if (mins < 60) return t("{n} 分钟前", { n: mins });
  const h = mins / 60;
  if (h < 48) return t("{n} 小时前", { n: Math.round(h) });
  return t("{n} 天前", { n: Math.round(h / 24) });
}

// 逐个写成字面量:翻译覆盖率测试只认得 t("…") 字面量。
const kindName = (k: MoveKind, t: TFn): string =>
  k === "open"
    ? t("新开")
    : k === "add"
      ? t("加仓")
      : k === "reduce"
        ? t("减仓")
        : t("清仓");
const isBuy = (k: MoveKind) => k === "open" || k === "add";

const KIND_SET: readonly MoveKindFilter[] = MOVE_KIND_FILTERS;
const HOURS_SET: readonly number[] = MOVE_WINDOW_CHOICES;
const USD_SET: readonly number[] = MOVE_MIN_USD_CHOICES;

function KindCell({ m, t }: { m: MoveRow; t: TFn }) {
  const gapHours = Math.round((m.ts - m.prevTs) / 3600);
  return (
    <div>
      <Tag variant={isBuy(m.kind) ? "up" : "down"}>{kindName(m.kind, t)}</Tag>
      {m.bothSides && (
        <span
          className="muted"
          style={{ display: "block", fontSize: "var(--t-sm)" }}
          title={t(
            "同一小时里，这个钱包在这个市场的另一边也有变动，常见于拆分、合并或换边。",
          )}
        >
          {t("两边都有变动")}
        </span>
      )}
      {gapHours >= 2 && (
        <span
          className="muted"
          style={{ display: "block", fontSize: "var(--t-sm)" }}
          title={t(
            "这个钱包中间有几轮没取到，这一笔是和它上一次取到的那张快照比的。",
          )}
        >
          {t("与 {n} 小时前那张比", { n: gapHours })}
        </span>
      )}
    </div>
  );
}

function WalletCell({ m, t }: { m: MoveRow; t: TFn }) {
  return (
    <div>
      <span
        style={{
          display: "inline-flex",
          alignItems: "center",
          flexWrap: "wrap",
        }}
      >
        {m.isWhitelist && (
          <span title={t("手动白名单")} style={{ marginRight: 4 }}>
            🏆
          </span>
        )}
        {m.name && <span style={{ marginRight: 6 }}>{m.name}</span>}
        <WalletLink address={m.wallet}>{shortWallet(m.wallet)}</WalletLink>
        <CopyButton text={m.wallet} />
      </span>
      {m.score != null && (
        <span
          className="muted mono"
          style={{ display: "block", fontSize: "var(--t-sm)" }}
        >
          {t("评分 {n}", { n: Math.round(m.score) })}
        </span>
      )}
    </div>
  );
}

function PriceCell({ m, t }: { m: MoveRow; t: TFn }) {
  // 新开 / 加仓:主行是加进来那部分的均价;减仓 / 清仓只有现价(清仓是上一张的)。
  const main =
    isBuy(m.kind) && m.tradePrice != null
      ? `@${m.tradePrice.toFixed(3)}`
      : price(m.price);
  const sub =
    isBuy(m.kind) && m.tradePrice != null
      ? m.price != null
        ? t("现价 {p}", { p: price(m.price) })
        : null
      : m.kind === "exit"
        ? t("上一张快照的现价")
        : t("快照时的现价");
  return (
    <div>
      <span style={{ display: "block" }}>{main}</span>
      {sub && (
        <span
          className="muted"
          style={{ display: "block", fontSize: "var(--t-sm)" }}
        >
          {sub}
        </span>
      )}
    </div>
  );
}

function MarketCell({ m, t }: { m: MoveRow; t: TFn }) {
  return (
    <td className="cell-wrap" style={{ maxWidth: 380 }}>
      <div>
        {m.eventSlug ? (
          <a
            href={`https://polymarket.com/event/${m.eventSlug}`}
            target="_blank"
            rel="noreferrer"
          >
            {m.title || m.conditionId}
          </a>
        ) : (
          m.title || m.conditionId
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
          <Tag>{m.outcome || "—"}</Tag>
          {m.endDate && <span>{t("{date} 结束", { date: m.endDate })}</span>}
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
  );
}

export default function MovesSection({
  viewSwitch,
}: {
  viewSwitch: ReactNode;
}) {
  const { t, lang } = useLang();
  const [kind, setKind] = useState<MoveKindFilter>("all");
  const [hours, setHours] = useState<number>(DEFAULT_MOVE_WINDOW);
  const [minUsd, setMinUsd] = useState<number>(DEFAULT_MOVE_MIN_USD);
  const [query, setQuery] = useState("");
  const [q, setQ] = useState("");
  const [data, setData] = useState<MovesResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [urlReady, setUrlReady] = useState(false);
  const activeReq = useRef(0);

  // 筛选只在挂载后从 URL 读一次(与持仓页同一约定)。
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    const qKind = parseChoiceParam(p.get("kind"), KIND_SET);
    if (qKind != null) setKind(qKind);
    const qHours = parseChoiceParam(p.get("hours"), HOURS_SET);
    if (qHours != null) setHours(qHours);
    const qUsd = parseChoiceParam(p.get("usd"), USD_SET);
    if (qUsd != null) setMinUsd(qUsd);
    const qq = (p.get("q") ?? "").slice(0, 80);
    setQuery(qq);
    setQ(qq);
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
        ["view", "moves"],
        ["kind", kind !== "all" ? kind : null],
        ["hours", hours !== DEFAULT_MOVE_WINDOW ? String(hours) : null],
        ["usd", minUsd !== DEFAULT_MOVE_MIN_USD ? String(minUsd) : null],
        ["q", q || null],
      ]),
    );
  }, [urlReady, kind, hours, minUsd, q]);

  const load = useCallback(async () => {
    const reqId = ++activeReq.current;
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        kind,
        hours: String(hours),
        min: String(minUsd),
      });
      if (q) qs.set("q", q);
      const res = await fetch(`/api/holdings/moves?${qs.toString()}`, {
        cache: "no-store",
      });
      const json = (await res.json()) as MovesResponse;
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
  }, [kind, hours, minUsd, q]);

  useEffect(() => {
    if (!urlReady) return;
    load();
  }, [urlReady, load]);

  const fmtTime = (sec: number, withDate: boolean) =>
    new Date(sec * 1000).toLocaleString(lang === "en" ? "en-US" : "zh-CN", {
      ...(withDate ? { month: "2-digit", day: "2-digit" } : {}),
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });

  const summary = data?.summary;
  const count = (k: MoveKindFilter): number =>
    !summary
      ? 0
      : k === "all"
        ? Object.values(summary).reduce((s, x) => s + x.moves, 0)
        : summary[k].moves;
  const kindLabel = (k: MoveKindFilter) =>
    `${k === "all" ? t("全部") : kindName(k, t)}${summary ? ` ${count(k)}` : ""}`;

  const moves = data?.moves ?? [];
  const run = data?.run ?? null;
  const snapshotAt = data?.snapshotAt ?? null;
  const anyNoPrice = moves.some(
    (m) => m.price == null && !(isBuy(m.kind) && m.tradePrice != null),
  );

  return (
    <>
      <div className="filter-bar filter-bar--groups">
        {viewSwitch}
        <div className="filter-row">
          <span className="filter-row__label">{t("动作")}</span>
          <Segmented<MoveKindFilter>
            ariaLabel={t("动作")}
            value={kind}
            onChange={setKind}
            className="ds-segmented--wrap"
            options={MOVE_KIND_FILTERS.map((k) => ({
              label: kindLabel(k),
              value: k,
            }))}
          />
        </div>
        <div className="filter-row">
          <span className="filter-row__label">{t("时间")}</span>
          <Segmented<number>
            ariaLabel={t("时间")}
            value={hours}
            onChange={setHours}
            options={[
              { label: t("24 小时"), value: 24 },
              { label: t("7 天"), value: 168 },
              { label: t("30 天"), value: 720 },
            ]}
          />
        </div>
        <div className="filter-row">
          <span className="filter-row__label">{t("金额")}</span>
          <Segmented<number>
            ariaLabel={t("金额下限")}
            value={minUsd}
            onChange={setMinUsd}
            options={MOVE_MIN_USD_CHOICES.map((n) => ({
              label: `≥${usd(n)}`,
              value: n,
            }))}
          />
        </div>
        <span className="filter-bar__right">
          <input
            className="ds-input"
            style={{ width: 240, maxWidth: "100%" }}
            placeholder={t("搜市场或钱包…")}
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
            staleAt={
              data && snapshotAt != null ? fmtTime(snapshotAt, false) : null
            }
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
            "最近一次快照在 {ago}，超过 {h} 小时没有新的：引擎或上游可能出了问题，下面是那之前的变动。",
            { ago: ago(snapshotAt, t), h: STALE_AFTER_HOURS },
          )}
        </div>
      ) : null}

      {!data ? (
        !error && (
          <div className="ds-empty">
            <div>{t("加载中…")}</div>
          </div>
        )
      ) : data.firstTs == null ? (
        <StateBlock title={t("还没有变动记录")}>
          {run == null
            ? t(
                "引擎启动后约 3 分钟拍第一张持仓快照，一小时后的第二张开始和它比。",
              )
            : t(
                "每张快照都和上一张比，第一次比较在这个功能上线后的下一张快照；之后每小时一次，够门槛的变动才记。",
              )}
        </StateBlock>
      ) : data.total === 0 ? (
        <div className="ds-empty">
          <div>{t("这段时间没有符合条件的变动")}</div>
          <div className="ds-hint" style={{ marginTop: "var(--s-2)" }}>
            {t(
              "把金额降到 ≥$1k、动作换回「全部」、拉长时间，或换个搜索词再看。",
            )}
          </div>
        </div>
      ) : (
        <div
          className="ds-card"
          style={{ overflow: "hidden", opacity: loading ? 0.6 : 1 }}
        >
          <div className="card-bar">
            <span style={{ fontWeight: 600 }}>
              {t("共 {n} 笔", { n: data.total })}
            </span>
            {data.total > moves.length && (
              <span className="muted">
                {t("显示最新的 {n} 笔", { n: moves.length })}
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
                  <th>{t("市场")}</th>
                  <th>{t("钱包")}</th>
                  <th>{t("动作")}</th>
                  <th
                    className="is-right"
                    title={t("变动的股数；下一行是变动前 → 变动后。")}
                  >
                    {t("股数")}
                  </th>
                  <th
                    className="is-right"
                    title={t(
                      "变动的股数 × 现价，与成本的变化，取大的（成本不含手续费）。",
                    )}
                  >
                    {t("金额")}
                  </th>
                  <th
                    className="is-right"
                    title={t(
                      "新开、加仓：加进来那部分的均价（成本变化 ÷ 股数变化，不含手续费），下一行是快照时的现价。减仓、清仓只有现价，清仓用的是上一张快照里的。",
                    )}
                  >
                    {t("价格")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {moves.map((m, i) => {
                  const newGroup = i === 0 || moves[i - 1].ts !== m.ts;
                  const delta = m.sizeAfter - m.sizeBefore;
                  return (
                    <Fragment key={m.key}>
                      {newGroup && (
                        <tr>
                          <td
                            colSpan={6}
                            className="muted"
                            style={{
                              background: "var(--ww-surface)",
                              fontSize: "var(--t-sm)",
                            }}
                          >
                            {t("{time} 的快照（{ago}）", {
                              time: fmtTime(m.ts, true),
                              ago: ago(m.ts, t),
                            })}
                          </td>
                        </tr>
                      )}
                      <tr>
                        <MarketCell m={m} t={t} />
                        <td
                          data-label={t("钱包")}
                          style={{ whiteSpace: "normal" }}
                        >
                          <WalletCell m={m} t={t} />
                        </td>
                        <td data-label={t("动作")}>
                          <KindCell m={m} t={t} />
                        </td>
                        <td className="is-right mono" data-label={t("股数")}>
                          <div>
                            <span
                              className={delta >= 0 ? "up" : "down"}
                              style={{ display: "block" }}
                            >
                              {delta >= 0 ? "+" : "−"}
                              {shares(delta)}
                            </span>
                            <span
                              className="muted"
                              style={{
                                display: "block",
                                fontSize: "var(--t-sm)",
                              }}
                            >
                              {shares(m.sizeBefore)} → {shares(m.sizeAfter)}
                            </span>
                          </div>
                        </td>
                        <td className="is-right mono" data-label={t("金额")}>
                          {usd(m.usd)}
                        </td>
                        <td className="is-right mono" data-label={t("价格")}>
                          <PriceCell m={m} t={t} />
                        </td>
                      </tr>
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
          {run && run.exitsUnconfirmed > 0 ? (
            <div className="note-strip note-strip--warn">
              {t(
                "上一轮有 {n} 笔清仓没能确认市场是否还开着（可能是结算后赎回），这一轮先没记。",
                { n: run.exitsUnconfirmed },
              )}
            </div>
          ) : null}
          {run && run.held > 0 ? (
            <div className="note-strip note-strip--warn">
              {t(
                "上一轮有 {n} 个钱包读回来一个仓都没有，先不当清仓，下一轮还是空才记。",
                { n: run.held },
              )}
            </div>
          ) : null}
          <div className="note-strip">
            {snapshotAt != null
              ? t(
                  "每小时和上一张快照比一次，最近一次在 {time}。记录从 {since} 起，留 {days} 天。",
                  {
                    time: fmtTime(snapshotAt, false),
                    since: fmtTime(data.firstTs, true),
                    days: MOVES_KEEP_DAYS,
                  },
                )
              : null}
            {anyNoPrice ? (
              <div>{t("价格一栏的 — 表示上游这次没给现价。")}</div>
            ) : null}
          </div>
        </div>
      )}
    </>
  );
}

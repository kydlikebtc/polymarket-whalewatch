"use client";

import { useEffect, useState } from "react";
import type {
  NewFaceRow,
  WalletLocal,
  WinnerRow,
  WinnersCategory,
  WinnersPeriod,
  WinnersView,
} from "../../lib/bigWinners";
import { useLang } from "../i18n";
import {
  CopyButton,
  fmtSignedUsdCompact,
  LoadError,
  Tag,
  WalletLink,
} from "../ui";

// 发现页「大赢家」视图(2026-11-03,/v2/biggest-winners + /v2/leaderboard)。
// 两张表:近 24 小时 / 7 天结算的单笔最大赢利;同一时段、同一分类的盈利榜上
// 本站池子还没收录的钱包。每个钱包旁边标本站读数(白名单 / 在池 / 候选 / 未收录、
// 评分、做市)。**只是线索**:不写候选、不进漏斗。数据走单独的
// /api/discovery/winners —— 上游慢或挂只影响这一个视图,漏斗照常出。

type TFn = (zh: string, params?: Record<string, string | number>) => string;

// 无符号的紧凑金额($398k):fmtSignedUsdCompact 去掉符号位。
const usd = (n: number): string => fmtSignedUsdCompact(Math.abs(n)).slice(1);

const shortWallet = (w: string): string =>
  w.length > 12 ? `${w.slice(0, 6)}…${w.slice(-4)}` : w;

function ago(tsSec: number, t: TFn): string {
  const mins = Math.max(0, Math.round((Date.now() / 1000 - tsSec) / 60));
  if (mins < 60) return t("{n} 分钟前", { n: mins });
  const h = mins / 60;
  if (h < 48) return t("{n} 小时前", { n: Math.round(h) });
  return t("{n} 天前", { n: Math.round(h / 24) });
}

// 一格多行都包进一个 div:窄屏下 td 是「标签 | 内容」的 flex 行,内容只能有
// 一个子元素,否则会被摊成并排的几列。
function WalletCell({ wallet, name }: { wallet: string; name: string | null }) {
  return (
    <div>
      {name && <span style={{ display: "block" }}>{name}</span>}
      <span style={{ display: "inline-flex", alignItems: "center" }}>
        <WalletLink address={wallet}>{shortWallet(wallet)}</WalletLink>
        <CopyButton text={wallet} />
      </span>
    </div>
  );
}

function LocalCell({ local, t }: { local: WalletLocal; t: TFn }) {
  // 状态是读数不是按钮:一律灰标签(蓝只给可点的东西),做市走琥珀。
  const status =
    local.status === "whitelist" ? (
      <Tag>{t("🏆 手动白名单")}</Tag>
    ) : local.status === "pool" ? (
      <Tag>{t("在池")}</Tag>
    ) : local.status === "candidate" ? (
      <Tag>{t("候选中")}</Tag>
    ) : (
      <span className="muted">{t("未收录")}</span>
    );
  return (
    <div
      style={{
        display: "inline-flex",
        flexWrap: "wrap",
        justifyContent: "flex-end",
        alignItems: "center",
        gap: "var(--s-2)",
      }}
    >
      {status}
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
    </div>
  );
}

function MarketCell({ w, t }: { w: WinnerRow; t: TFn }) {
  const legs =
    w.kind === "combo"
      ? w.title
          .split(" / ")
          .map((s) => s.trim())
          .filter(Boolean)
      : [];
  return (
    <td className="cell-wrap">
      <div>
        {w.kind === "combo" ? (
          <>
            <span title={t("组合单：几条腿合成的一个仓位，没有单独的市场卡。")}>
              <Tag>{t("组合单 · {n} 条腿", { n: legs.length })}</Tag>
            </span>
            {legs.map((leg, i) => (
              <span
                key={i}
                style={{ display: "block", marginTop: "var(--s-1)" }}
              >
                {leg}
              </span>
            ))}
          </>
        ) : w.conditionId ? (
          <a
            href={`/market/${w.conditionId}`}
            style={{ display: "block" }}
            title={t("打开市场卡")}
          >
            {w.title || w.conditionId}
          </a>
        ) : (
          <span style={{ display: "block" }}>{w.title || "—"}</span>
        )}
        <span
          className="muted"
          style={{
            display: "block",
            marginTop: "var(--s-1)",
            fontSize: "var(--t-sm)",
          }}
        >
          {t("结算于 {ago}", { ago: ago(w.resolvedAt, t) })}
        </span>
      </div>
    </td>
  );
}

function WinnersTable({ rows, t }: { rows: WinnerRow[]; t: TFn }) {
  return (
    <table className="ds-table">
      <thead>
        <tr>
          <th>{t("市场")}</th>
          <th>{t("钱包")}</th>
          <th
            className="is-right"
            title={t(
              "赢利 = 结算时的价值 − 成本，按单个仓位算；下一行是成本 → 结算时的价值。",
            )}
          >
            {t("赢利")}
          </th>
          <th className="is-right" style={{ width: 260 }}>
            {t("在本站")}
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((w) => (
          <tr key={`${w.rank}:${w.wallet}`}>
            <MarketCell w={w} t={t} />
            <td data-label={t("钱包")}>
              <WalletCell wallet={w.wallet} name={w.name} />
            </td>
            <td className="mono is-right" data-label={t("赢利")}>
              <div>
                <span
                  className={w.pnlUsd >= 0 ? "up" : "down"}
                  style={{ display: "block" }}
                >
                  {fmtSignedUsdCompact(w.pnlUsd)}
                </span>
                <span
                  className="muted"
                  style={{ display: "block", fontSize: "var(--t-sm)" }}
                >
                  {usd(w.costUsd)} → {usd(w.payoutUsd)}
                </span>
              </div>
            </td>
            <td className="is-right" data-label={t("在本站")}>
              <LocalCell local={w.local} t={t} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function NewFacesTable({
  rows,
  period,
  t,
}: {
  rows: NewFaceRow[];
  period: WinnersPeriod;
  t: TFn;
}) {
  const pnlHead = period === "day" ? t("24 小时盈亏") : t("7 天盈亏");
  return (
    <table className="ds-table">
      <thead>
        <tr>
          <th style={{ width: 70 }}>{t("名次")}</th>
          <th>{t("钱包")}</th>
          <th
            className="is-right"
            title={t(
              "官方盈利榜口径：时段内的盯市权益变化（已实现 + 浮动，扣除出入金）；分类榜只算该分类。",
            )}
          >
            {pnlHead}
          </th>
          <th className="is-right" style={{ width: 260 }}>
            {t("在本站")}
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.wallet}>
            <td className="mono" data-label={t("名次")}>
              #{r.rank}
            </td>
            <td data-label={t("钱包")}>
              <WalletCell wallet={r.wallet} name={r.name} />
            </td>
            <td className="mono is-right" data-label={pnlHead}>
              <span className={r.pnlUsd >= 0 ? "up" : "down"}>
                {fmtSignedUsdCompact(r.pnlUsd)}
              </span>
            </td>
            <td className="is-right" data-label={t("在本站")}>
              <LocalCell local={r.local} t={t} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Empty({ children }: { children: string }) {
  return (
    <div className="ds-empty" style={{ border: 0, borderRadius: 0 }}>
      <div>{children}</div>
    </div>
  );
}

export default function WinnersSection({
  period,
  category,
}: {
  period: WinnersPeriod;
  category: WinnersCategory;
}) {
  const { t, lang } = useLang();
  const key = `${period}:${category}`;
  const [loaded, setLoaded] = useState<{
    key: string;
    view: WinnersView | null;
    error: string | null;
  } | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    fetch(`/api/discovery/winners?period=${period}&category=${category}`)
      .then((r) => r.json())
      .then((j: WinnersView & { error?: string }) => {
        if (!active) return;
        setLoaded(
          j.error
            ? { key, view: null, error: String(j.error) }
            : { key, view: j, error: null },
        );
      })
      .catch((e) => {
        if (active) setLoaded({ key, view: null, error: String(e) });
      });
    return () => {
      active = false;
    };
  }, [key, period, category, attempt]);

  // 切换时段 / 分类后,旧键的结果不再展示:显示「加载中」直到新键回来。
  const current = loaded?.key === key ? loaded : null;
  const view = current?.view ?? null;
  const fetchedAt = view
    ? new Date(view.fetchedAt * 1000).toLocaleTimeString(
        lang === "en" ? "en-US" : "zh-CN",
        { hour: "2-digit", minute: "2-digit", hour12: false },
      )
    : null;

  return (
    <section style={{ marginBottom: "var(--s-5)" }}>
      {/* 读法声明放在数据前面(与名人堂同一处理):短期的赢面多半是运气。 */}
      <div className="ds-callout" style={{ marginBottom: "var(--s-4)" }}>
        {t(
          "短期的大赢和榜单名次运气成分大：这里只是线索，不写候选、不进漏斗，入池仍走准入闸门。",
        )}
      </div>
      {current?.error ? (
        <LoadError
          error={current.error}
          onRetry={() => setAttempt((n) => n + 1)}
        />
      ) : (
        <>
          <div className="ds-label" style={{ marginBottom: "var(--s-2)" }}>
            {t("大赢家 · 单笔最大赢利")}
          </div>
          <div className="ds-table-wrap" style={{ marginBottom: "var(--s-4)" }}>
            {view && view.droppedStale > 0 && (
              <div
                className="note-strip note-strip--warn"
                style={{
                  borderTop: 0,
                  borderBottom: "1px solid var(--ww-border)",
                }}
              >
                {t(
                  "上游这次混进了 {n} 行时间窗之外的旧记录（CDN 缓存），已剔除。",
                  { n: view.droppedStale },
                )}
              </div>
            )}
            {!view ? (
              <Empty>{t("加载中…")}</Empty>
            ) : view.winners.length === 0 ? (
              <Empty>{t("这个时段、这个分类还没有结算的大赢家。")}</Empty>
            ) : (
              <WinnersTable rows={view.winners} t={t} />
            )}
            <div className="note-strip">
              {fetchedAt
                ? t(
                    "单个仓位结算时的赢利，不是钱包合计。{time} 查询，全站共用 10 分钟缓存。",
                    { time: fetchedAt },
                  )
                : t("单个仓位结算时的赢利，不是钱包合计。")}
            </div>
          </div>

          <div className="ds-label" style={{ marginBottom: "var(--s-2)" }}>
            {t("榜单新面孔 · 同期盈利榜上还没进池的钱包")}
          </div>
          <div className="ds-table-wrap">
            {!view ? (
              <Empty>{t("加载中…")}</Empty>
            ) : !view.board ? (
              <div
                className="note-strip note-strip--warn"
                style={{ borderTop: 0 }}
              >
                {t("盈利榜这次没取到，稍后再试；上面的大赢家不受影响。")}
              </div>
            ) : view.board.size === 0 ? (
              <Empty>{t("这个时段、这个分类的盈利榜是空的。")}</Empty>
            ) : view.board.newFaces.length === 0 ? (
              <Empty>
                {t("榜上前 {n} 名都已在本站池子里。", {
                  n: view.board.size,
                })}
              </Empty>
            ) : (
              <>
                <NewFacesTable
                  rows={view.board.newFaces}
                  period={view.period}
                  t={t}
                />
                <div className="note-strip">
                  {t("盈利榜前 {n} 名里有 {m} 个已在本站池子里，不在此列。", {
                    n: view.board.size,
                    m: view.board.inPool,
                  })}
                </div>
              </>
            )}
          </div>
        </>
      )}
    </section>
  );
}

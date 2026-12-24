"use client";

import { SiteA } from "../Link";
import { useEffect, useState } from "react";
import type {
  NewFaceRow,
  WalletLocal,
  WinnerRow,
  WinnersCategory,
  WinnersPeriod,
  WinnersView,
} from "../../lib/bigWinners";
import type {
  BacktrackSource,
  WinnerBacktrack,
} from "../../lib/winnerBacktrack";
import type { LeadsSummary } from "../../lib/winnerLeads";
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
//
// 2026-11-04(U7):每行大赢家加「本站提前报过吗」(结算前本站自己的告警、共识、
// 持仓榜有没有报过,lib/winnerBacktrack),表下多一行池外大赢家线索的读数
// (lib/winnerLeads)。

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
          <SiteA
            href={`/market/${w.conditionId}`}
            style={{ display: "block" }}
            title={t("打开市场卡")}
          >
            {w.title || w.conditionId}
          </SiteA>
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

// 提前量:不到 1 小时按分钟,不到 2 天按小时,再长按天。
function lead(sec: number, t: TFn): string {
  const mins = Math.max(0, Math.round(sec / 60));
  if (mins < 60) return t("提前 {n} 分钟", { n: mins });
  const h = sec / 3600;
  if (h < 48) return t("提前 {n} 小时", { n: Math.round(h) });
  return t("提前 {n} 天", { n: Math.round(h / 24) });
}

const cents = (p: number): string => `${+(p * 100).toFixed(1)}¢`;

function sourceLabel(s: BacktrackSource, t: TFn): string {
  return s === "alert"
    ? t("告警")
    : s === "consensus"
      ? t("共识")
      : t("持仓榜");
}

function BacktrackCell({ b, t }: { b: WinnerBacktrack | null; t: TFn }) {
  // 读数一律灰:报过用灰标签,没报过 / 待确认用淡字(都不是警示)。
  if (!b) {
    return (
      <span className="muted" title={t("组合单不是一个真市场，不判。")}>
        —
      </span>
    );
  }
  if (b.status === "missed") {
    return (
      <span
        className="muted"
        title={t(
          "结算前，本站没有这个钱包在这个市场赢的那一边的告警或共识，持仓榜上也没有这一边。",
        )}
      >
        {t("没报过")}
      </span>
    );
  }
  if (b.status === "unconfirmed" || !b.first || b.leadSec == null) {
    return (
      <span
        className="muted"
        title={t(
          "本站有这个钱包或这个市场的记录，但还没读到这个市场的结算，不知道记的是不是赢的那一边；读到后自动判。",
        )}
      >
        {t("待确认")}
      </span>
    );
  }
  const via = sourceLabel(b.first.source, t);
  return (
    <div
      title={t(
        "结算前，赢的那一边：告警 {a} 次 · 共识 {c} 次 · 持仓榜 {h} 天。时间按入库或那天最后一张快照算，只会少算。",
        {
          a: b.counts.alert,
          c: b.counts.consensus,
          h: b.counts.holdings,
        },
      )}
    >
      <Tag>{lead(b.leadSec, t)}</Tag>
      <span
        className="muted"
        style={{
          display: "block",
          marginTop: "var(--s-1)",
          fontSize: "var(--t-sm)",
        }}
      >
        {b.first.price != null
          ? t("{via} · 当时 {price}", { via, price: cents(b.first.price) })
          : via}
      </span>
    </div>
  );
}

function LeadsNote({ leads, t }: { leads: LeadsSummary; t: TFn }) {
  if (leads.logged === 0) {
    return (
      <div className="note-strip">
        {t(
          "池外大赢家线索：还没记到。出现在这里、还不在池子里的钱包会记下来，满 {d} 天看有多少自己进了池子。",
          { d: leads.checkDays },
        )}
      </div>
    );
  }
  const since = leads.since
    ? new Date(leads.since * 1000).toISOString().slice(0, 10)
    : "—";
  return (
    <div
      className="note-strip"
      title={t(
        "只是旁观记账：这里不写候选、不进漏斗。「自己进了池子」指它走原来的路（榜单播种，或发现渠道加准入闸）进了池子，每天发现与准入跑完后对一次。已知做市的不记。",
      )}
    >
      {leads.matured === 0
        ? t(
            "池外大赢家线索：{since} 起已记 {n} 个；满 {d} 天才看有多少自己进了池子，还没有满的。",
            { since, n: leads.logged, d: leads.checkDays },
          )
        : t(
            "池外大赢家线索：{since} 起已记 {n} 个；满 {d} 天的 {m} 个里，{k} 个 {d} 天内自己进了池子。",
            {
              since,
              n: leads.logged,
              d: leads.checkDays,
              m: leads.matured,
              k: leads.passed,
            },
          )}
    </div>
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
          <th
            className="is-right"
            style={{ width: 150 }}
            title={t(
              "回头查本站在结算前有没有报过：这个钱包在这个市场赢的那一边的告警或共识，或持仓榜上这个市场赢的那一边。只读本站自己的记录。",
            )}
          >
            {t("本站提前报过吗")}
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
            <td className="is-right" data-label={t("本站提前报过吗")}>
              <BacktrackCell b={w.backtrack ?? null} t={t} />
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
                {t("上游这次混进了 {n} 行时间窗之外的旧记录，已剔除。", {
                  n: view.droppedStale,
                })}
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
            {view && view.winners.length > 0 && (
              <div className="note-strip">
                {view.holdingsArchiveFrom
                  ? t(
                      "「本站提前报过吗」只看本站自己的记录：告警、共识，和持仓榜（存档从 {day} 起，更早结算的这一项没得比）。— 是组合单，不判。",
                      { day: view.holdingsArchiveFrom },
                    )
                  : t(
                      "「本站提前报过吗」只看本站自己的记录：告警、共识，和持仓榜（还没有存档）。— 是组合单，不判。",
                    )}
              </div>
            )}
            {view?.leads && <LeadsNote leads={view.leads} t={t} />}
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

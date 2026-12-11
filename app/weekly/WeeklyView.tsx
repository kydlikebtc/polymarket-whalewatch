"use client";

import Link from "next/link";
import type { WeeklyArchive, WeeklySummary } from "../../lib/weeklyArchive";
import { useLang } from "../i18n";
import { CaveatChip, PageHead, StatCard } from "../ui";

// 周报公开页(下一轮脑暴 W15,lib/weeklyArchive.ts)。服务端读好冻结的存档传进来,这里只排版。

const usd = (n: number) => {
  const a = Math.abs(n);
  const s =
    a >= 1e6
      ? `$${(a / 1e6).toFixed(2)}M`
      : a >= 1e3
        ? `$${(a / 1e3).toFixed(1)}k`
        : `$${a.toFixed(0)}`;
  return n < 0 ? `−${s}` : s;
};
const signedUsd = (n: number) => (n > 0 ? `+${usd(n)}` : usd(n));
const tone = (n: number | null) =>
  n == null || n === 0 ? undefined : n > 0 ? "up" : "down";
const pct = (n: number | null) =>
  n == null ? "—" : `${n >= 0 ? "+" : "−"}${Math.abs(n).toFixed(1)}%`;
const cents = (p: number | null) =>
  p == null ? "—" : `${(p * 100).toFixed(1).replace(/\.0$/, "")}¢`;
const day = (sec: number) => new Date(sec * 1000).toISOString().slice(0, 10);

function Caveat() {
  const { t } = useLang();
  return (
    <CaveatChip label={t("纸面模拟 · 不是投资建议")}>
      <ul style={{ margin: 0, paddingLeft: "1.2em" }}>
        <li>
          {t(
            "这些是本站策略的纸面模拟仓位，没有真实资金；成交价按当时的订单簿和吃单手续费算。",
          )}
        </li>
        <li>
          {t(
            "一周是周一 0 点到下周一 0 点（UTC），按仓位结算的时刻归周。每周一冻结一份，之后不再改。",
          )}
        </li>
        <li>
          {t(
            "胜率不算打平的仓位；ROI 是盈亏除以投入的本金。只列策略中心公开展示的策略。",
          )}
        </li>
      </ul>
    </CaveatChip>
  );
}

export function WeeklyIndexView({ weeks }: { weeks: WeeklySummary[] }) {
  const { t } = useLang();
  return (
    <main className="ds-main">
      <PageHead
        title={t("周报")}
        aside={<Caveat />}
        desc={t(
          "本站纸面策略每一周的成绩单：结算了多少、胜率、盈亏，和这一周盈亏最大的几笔。每周一冻结上一周。",
        )}
      />
      {weeks.length === 0 ? (
        <div className="ds-empty">
          {t(
            "还没有冻结的周报。每周一 01:00（UTC）冻结上一周；有结算的周才有一页。",
          )}
        </div>
      ) : (
        <div className="ds-card ds-table-wrap">
          <table className="ds-table">
            <thead>
              <tr>
                <th>{t("哪一周")}</th>
                <th className="is-right">{t("结算笔数")}</th>
                <th className="is-right">{t("胜率")}</th>
                <th className="is-right">{t("纸面盈亏")}</th>
              </tr>
            </thead>
            <tbody>
              {weeks.map((w) => (
                <tr key={w.weekStart}>
                  <td data-label={t("哪一周")}>
                    <Link href={`/weekly/${day(w.weekStart)}`}>
                      {day(w.weekStart)} · {w.label}
                    </Link>
                  </td>
                  <td className="is-right num" data-label={t("结算笔数")}>
                    {w.settled}
                  </td>
                  <td className="is-right num" data-label={t("胜率")}>
                    {w.winRatePct == null
                      ? "—"
                      : `${Math.round(w.winRatePct)}%`}
                  </td>
                  <td
                    className={`is-right num ${tone(w.pnlUsd) ?? ""}`}
                    data-label={t("纸面盈亏")}
                  >
                    {signedUsd(w.pnlUsd)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </main>
  );
}

export function WeeklyWeekView({
  archive,
  prev,
  next,
}: {
  archive: WeeklyArchive;
  prev: number | null;
  next: number | null;
}) {
  const { t, lang } = useLang();
  const r = archive.report;
  return (
    <main className="ds-main">
      <PageHead
        crumb={<Link href="/weekly">{t("周报")}</Link>}
        title={t("周报 · {label}", { label: r.weekLabel })}
        aside={<Caveat />}
        desc={t("{from} 到 {to}（UTC）结算的纸面仓位。冻结于 {frozen}。", {
          from: day(archive.weekStart),
          to: day(archive.weekEnd - 86_400),
          frozen: day(archive.frozenAt),
        })}
      />
      <section className="kpi" aria-label={t("这一周")}>
        <StatCard label={t("结算笔数")}>
          <div className="kpi-value num">{r.settled}</div>
          <div className="kpi-sub">
            {t("胜 {w} · 负 {l}", { w: r.wins, l: r.losses })}
          </div>
        </StatCard>
        <StatCard label={t("胜率")}>
          <div className="kpi-value num">
            {r.winRatePct == null ? "—" : `${Math.round(r.winRatePct)}%`}
          </div>
          <div className="kpi-sub">{t("打平的不算")}</div>
        </StatCard>
        <StatCard label={t("纸面盈亏")}>
          <div className={`kpi-value num ${tone(r.pnlUsd) ?? ""}`}>
            {signedUsd(r.pnlUsd)}
          </div>
          <div className="kpi-sub">{t("零真实资金")}</div>
        </StatCard>
      </section>

      <div
        className="ds-card ds-table-wrap"
        style={{ marginTop: "var(--s-4)" }}
      >
        <div className="card-bar">
          <span className="ds-label">{t("按策略")}</span>
        </div>
        <table className="ds-table">
          <thead>
            <tr>
              <th>{t("策略")}</th>
              <th className="is-right">{t("结算笔数")}</th>
              <th className="is-right">{t("纸面盈亏")}</th>
              <th className="is-right">ROI</th>
            </tr>
          </thead>
          <tbody>
            {r.rows.map((row) => (
              <tr key={row.name}>
                <td data-label={t("策略")}>
                  {lang === "en" ? row.nameEn : row.name}
                </td>
                <td className="is-right num" data-label={t("结算笔数")}>
                  {row.settled}
                </td>
                <td
                  className={`is-right num ${tone(row.pnlUsd) ?? ""}`}
                  data-label={t("纸面盈亏")}
                >
                  {signedUsd(row.pnlUsd)}
                </td>
                <td
                  className={`is-right num ${tone(row.roiPct) ?? ""}`}
                  data-label="ROI"
                >
                  {pct(row.roiPct)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {archive.positions.length > 0 && (
        <div
          className="ds-card ds-table-wrap"
          style={{ marginTop: "var(--s-4)" }}
        >
          <div className="card-bar">
            <span className="ds-label">{t("盈亏最大的几笔")}</span>
            <span className="ds-hint">
              {t("按盈亏的绝对值排，最多 {n} 笔", {
                n: archive.positions.length,
              })}
            </span>
          </div>
          <table className="ds-table">
            <thead>
              <tr>
                <th>{t("市场")}</th>
                <th>{t("策略")}</th>
                <th className="is-right">{t("进 → 结算")}</th>
                <th className="is-right">{t("本金")}</th>
                <th className="is-right">{t("纸面盈亏")}</th>
              </tr>
            </thead>
            <tbody>
              {archive.positions.map((p, i) => (
                <tr key={`${p.conditionId}-${p.strategy}-${i}`}>
                  <td className="cell-wrap" data-label={t("市场")}>
                    <Link href={`/market/${p.conditionId}`}>
                      {p.title || p.conditionId.slice(0, 10)}
                    </Link>
                    {p.outcome && (
                      <span className="ds-hint"> · {p.outcome}</span>
                    )}
                  </td>
                  <td data-label={t("策略")}>
                    {lang === "en" ? p.strategyEn : p.strategy}
                  </td>
                  <td className="is-right num" data-label={t("进 → 结算")}>
                    {cents(p.entryPrice)} → {cents(p.exitPrice)}
                  </td>
                  <td className="is-right num" data-label={t("本金")}>
                    {usd(p.sizeUsd)}
                  </td>
                  <td
                    className={`is-right num ${tone(p.pnlUsd) ?? ""}`}
                    data-label={t("纸面盈亏")}
                  >
                    {signedUsd(p.pnlUsd)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <nav
        className="filter-bar"
        style={{ marginTop: "var(--s-4)" }}
        aria-label={t("别的周")}
      >
        {prev != null && (
          <Link className="ds-btn ds-btn--sm" href={`/weekly/${day(prev)}`}>
            ← {t("上一周")}
          </Link>
        )}
        {next != null && (
          <Link className="ds-btn ds-btn--sm" href={`/weekly/${day(next)}`}>
            {t("下一周")} →
          </Link>
        )}
        <Link className="ds-btn ds-btn--sm" href="/follow">
          {t("策略中心")} →
        </Link>
        <Link className="ds-btn ds-btn--sm" href="/record">
          {t("公开战绩")} →
        </Link>
      </nav>
    </main>
  );
}

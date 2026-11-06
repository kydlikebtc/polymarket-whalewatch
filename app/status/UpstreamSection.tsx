"use client";

import { useLang } from "../i18n";
import { StatCard, StatusDot, type StatusTone } from "../ui";
import type { Mechanism, UpstreamStatusReport } from "../../lib/upstreamStatus";
import { durText, lagText } from "./format";

// 上游健康度(2026-11-03)—— /status 的第四格 KPI、上游慢时的红条、心跳表下的
// 明细卡。数据来自 /api/upstream:Polymarket Data API 自报的 /v2/status,全站
// 每分钟最多问一次。「页面数据旧了,是上游慢了还是本站停了」—— 这里答前一半,
// 后一半一直是上面的心跳表。
//
// 只认绿 / 红 / 灰,与本页其余部分同一条规矩:落后不超过阈值绿、超过红;快照
// 旧了、没有读数、接口没答上来一律灰。红说的是「上游确实慢了」,灰说的是
// 「这次没量到」—— 没量到既不能亮绿,也不该亮红。

type T = ReturnType<typeof useLang>["t"];

// 三类数据的叫法照文档的描述直译(activity_feed 是 enrichment、custody_balances
// 是 ingestion、pnl 是 PnL engine)。文档没说哪类撑着哪个接口,这里也不替它说。
// 不认识的新名字原样显示。
export function mechText(
  name: string,
  t: T,
): { label: string; desc: string | null } {
  switch (name) {
    case "activity_feed":
      return { label: t("活动流"), desc: t("成交与活动记录的整理") };
    case "custody_balances":
      return { label: t("持仓余额"), desc: t("链上持仓的同步") };
    case "pnl":
      return { label: t("盈亏计算"), desc: t("用户盈亏的计算") };
    default:
      return { label: name, desc: null };
  }
}

/** 快照在本站问它那一刻有多旧(秒)。拿 computed_at 算,不信 age_seconds。 */
function snapshotAge(r: UpstreamStatusReport): number | null {
  const at = r.freshness?.computedAt;
  return at == null ? null : Math.max(0, r.checkedAt - at);
}

export function UpstreamKpi({
  report,
}: {
  report: UpstreamStatusReport | null;
}) {
  const { t } = useLang();
  const v = report?.verdict;
  const measured = v === "ok" || v === "slow";
  const tone: StatusTone = v === "ok" ? "ok" : v === "slow" ? "bad" : "idle";
  // 状态点不单独承载信息:副行开头的那个词(正常 / 上游慢了 / 判不了)才是。
  const sub =
    report == null
      ? t("正在询问 Polymarket…")
      : v === "ok"
        ? t("正常 · Polymarket 自报，超过 {t} 标红", {
            t: durText(report.thresholds.slowLagSec),
          })
        : v === "slow"
          ? t("上游慢了 · 依赖它的数字会跟着晚")
          : v === "stale_snapshot"
            ? t("判不了 · 上游快照停在 {t} 前", {
                t: durText(snapshotAge(report)),
              })
            : v === "unmeasured"
              ? t("判不了 · 上游这次没报延迟")
              : t("判不了 · Polymarket 状态接口没答上来");
  return (
    <StatCard label={t("上游数据延迟")}>
      <div
        className="kpi-value"
        style={v === "slow" ? { color: "var(--ww-down)" } : undefined}
      >
        {report == null ? (
          <span className="faint">—</span>
        ) : (
          <>
            <StatusDot tone={tone} />
            {measured ? (
              lagText(report.freshness?.lagSec)
            ) : (
              <span className="faint">—</span>
            )}
          </>
        )}
      </div>
      <div className="kpi-sub">{sub}</div>
    </StatCard>
  );
}

/**
 * 上游慢时挂在数据前面的红条。本站心跳也正常时把结论说出来 —— 这就是这一格
 * 要回答的问题;心跳也停了就不替它下结论,上面那条停跳红条会点名。
 */
export function UpstreamSlowCallout({
  report,
  engineOk,
}: {
  report: UpstreamStatusReport | null;
  engineOk: boolean;
}) {
  const { t } = useLang();
  const f = report?.freshness;
  if (report?.verdict !== "slow" || !f) return null;
  return (
    <div
      className="ds-callout ds-callout--error"
      style={{ marginBottom: "var(--s-5)" }}
    >
      {t("上游数据落后 {t}，最慢的是「{name}」：页面上依赖它的数字会跟着晚。", {
        t: lagText(f.lagSec),
        name: f.worst ? mechText(f.worst, t).label : "—",
      })}
      {engineOk ? (
        <> {t("本站各循环心跳正常 —— 慢在上游，不在这边。")}</>
      ) : null}
    </div>
  );
}

function MechanismPill({
  m,
  report,
  t,
}: {
  m: Mechanism;
  report: UpstreamStatusReport;
  t: T;
}) {
  // 快照旧了:那一刻的读数照列,但不给它绿/红 —— 它说的不是现在。
  if (report.verdict === "stale_snapshot" || m.ageSec == null) {
    return (
      <span className="status-pill" style={{ gap: "var(--s-1)" }}>
        {m.ageSec == null ? t("未上报") : t("判不了")}
      </span>
    );
  }
  return m.ageSec > report.thresholds.slowLagSec ? (
    <span
      className="status-pill status-pill--down"
      style={{ gap: "var(--s-1)" }}
    >
      {t("慢")}
    </span>
  ) : (
    <span className="status-pill status-pill--up" style={{ gap: "var(--s-1)" }}>
      {t("正常")}
    </span>
  );
}

export function UpstreamCard({
  report,
}: {
  report: UpstreamStatusReport | null;
}) {
  const { t } = useLang();
  const f = report?.freshness ?? null;
  const age = report ? snapshotAge(report) : null;

  // detail:原始报错,收进可展开的「技术细节」(DESIGN.md:原始错误串不进
  // 正文;此前「原因：fetch failed。」直接印在空态里)。
  const empty = (main: string, hint?: string, detail?: string | null) => (
    <div style={{ padding: "var(--s-3) var(--s-4)" }}>
      <div className="ds-empty">
        <div>{main}</div>
        {hint ? (
          <div className="ds-hint" style={{ marginTop: "var(--s-1)" }}>
            {hint}
          </div>
        ) : null}
        {detail ? (
          <details
            className="load-error__details"
            style={{ marginTop: "var(--s-2)", display: "inline-block" }}
          >
            <summary>{t("技术细节")}</summary>
            <code>{detail}</code>
          </details>
        ) : null}
      </div>
    </div>
  );

  return (
    <div className="ds-table-wrap" style={{ marginTop: "var(--s-5)" }}>
      <div className="card-bar" style={{ fontWeight: 600 }}>
        {t("上游数据新鲜度 · Polymarket Data API")}
      </div>

      {report == null ? (
        empty(t("加载中…"))
      ) : f == null ? (
        empty(
          t("Polymarket 的状态接口这次没答上来"),
          t("一分钟后会再问；本站循环的心跳读数不受影响。"),
          report.error,
        )
      ) : f.mechanisms.length === 0 ? (
        empty(t("上游这次没有上报任何一类数据的延迟"))
      ) : (
        <table className="ds-table">
          <thead>
            <tr>
              <th>{t("上游数据")}</th>
              <th style={{ width: 110 }}>{t("状态")}</th>
              <th className="is-right" style={{ width: 120 }}>
                {t("延迟")}
              </th>
              <th className="is-right" style={{ width: 110 }}>
                {t("落后区块")}
              </th>
            </tr>
          </thead>
          <tbody>
            {f.mechanisms.map((m) => {
              const { label, desc } = mechText(m.name, t);
              return (
                <tr key={m.name}>
                  <td className="cell-wrap">
                    <div>{label}</div>
                    {desc ? (
                      <div
                        className="ds-hint"
                        style={{ marginTop: 2, fontSize: "var(--t-sm)" }}
                      >
                        {desc}
                      </div>
                    ) : null}
                  </td>
                  <td data-label={t("状态")}>
                    <MechanismPill m={m} report={report} t={t} />
                  </td>
                  <td
                    className="is-right"
                    data-label={t("延迟")}
                    style={{ whiteSpace: "nowrap" }}
                  >
                    {m.ageSec == null ? (
                      <span className="faint">—</span>
                    ) : (
                      lagText(m.ageSec)
                    )}
                  </td>
                  <td
                    className="is-right"
                    data-label={t("落后区块")}
                    style={{ whiteSpace: "nowrap" }}
                  >
                    {m.blocksBehind == null ? (
                      <span className="faint">—</span>
                    ) : (
                      m.blocksBehind.toLocaleString()
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}

      {/* 卡底口径条:读数从哪来、快照多旧、两条线是谁定的。 */}
      {report != null && (
        <div className="note-strip">
          {f == null
            ? null
            : age == null
              ? t("Polymarket 自报（/v2/status），快照没写生成时间。")
              : t("Polymarket 自报（/v2/status），快照生成于 {t} 前。", {
                  t: durText(age),
                })}
          {f?.maxSyncedBlock != null ? (
            <>
              {" "}
              {t("链上已同步到区块 {b}。", {
                b: f.maxSyncedBlock.toLocaleString(),
              })}
            </>
          ) : null}{" "}
          {t(
            "落后超过 {slow} 标红、快照旧于 {stale} 不作数 —— 两条线是本站定的，Polymarket 没给「多少算正常」。这一格是打开页面时现问的，全站每分钟最多问一次；下面的曲线是引擎另外每分钟问一次记下来的。",
            {
              slow: durText(report.thresholds.slowLagSec),
              stale: durText(report.thresholds.staleSnapshotSec),
            },
          )}
        </div>
      )}
    </div>
  );
}

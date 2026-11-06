"use client";

import { useEffect, useState } from "react";
import type { RadarRow, SettlementRadar } from "../../lib/settlementRadar";
import { Tag } from "../ui";

// 结算雷达(2026-11-03,/v2/resolutions)。已发布、还没结算的信号,市场走到 UMA
// 结算的哪一步。数据走单独的 /api/record/radar:那条要打上游,拆开之后上游慢
// 或挂只影响这一张卡,上面的战绩照常出。只展示,不改战绩。

const when = (sec: number): string =>
  new Date(sec * 1000).toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });

/** 距预计结算还有多久;已过就直说(挑战期过了还没结,通常在超时复核)。 */
function untilText(sec: number, nowSec: number): string {
  const d = sec - nowSec;
  if (d <= 0) return "已过预计时间";
  if (d < 3600) return `约 ${Math.max(1, Math.round(d / 60))} 分钟后`;
  if (d < 48 * 3600) return `约 ${Math.round(d / 3600)} 小时后`;
  return `约 ${Math.round(d / 86_400)} 天后`;
}

function verdictText(r: RadarRow): string {
  if (r.verdictSplit) return "五五开";
  if (r.verdictIndex == null) return "—";
  return r.verdictLabel ?? `第 ${r.verdictIndex + 1} 个结果`;
}

const ALIGN: Record<NonNullable<RadarRow["alignment"]>, string> = {
  with: "与信号同向",
  against: "与信号反向",
  split: "五五开",
  mixed: "各档方向不一",
};

function MarketCell({ r }: { r: RadarRow }) {
  return (
    <td className="cell-wrap">
      <a
        href={`/market/${r.conditionId}`}
        style={{ display: "block" }}
        title="打开市场卡"
      >
        {r.title || r.conditionId}
      </a>
      <span
        style={{
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          gap: "var(--s-2)",
          marginTop: "var(--s-1)",
        }}
      >
        {r.signals.map((g) => (
          <span
            key={g.outcome}
            title={`发过信号的档位：${g.strategies.join("、")}`}
          >
            <Tag>
              {g.outcome}
              {g.strategies.length > 1 ? ` · ${g.strategies.length} 档` : ""}
            </Tag>
          </span>
        ))}
      </span>
    </td>
  );
}

function VerdictCell({ r, label }: { r: RadarRow; label: string }) {
  return (
    <td data-label={label}>
      {/* 一格两行包进一个 div:窄屏下 td 是「标签 | 内容」的 flex 行,
          内容只能有一个子元素,否则两行会被摊成并排的三列。 */}
      <div>
        <span style={{ display: "block" }}>{verdictText(r)}</span>
        {r.alignment && (
          <span
            className="muted"
            style={{ display: "block", fontSize: "var(--t-sm)" }}
          >
            {ALIGN[r.alignment]}
          </span>
        )}
      </div>
    </td>
  );
}

function UpcomingTable({ rows, nowSec }: { rows: RadarRow[]; nowSec: number }) {
  return (
    <table className="ds-table">
      <thead>
        <tr>
          <th>市场 / 信号</th>
          <th title="挑战期内的那份提议;重新提议过的取最新一份。提议不是结果,挑战期内可被质疑">
            提议
          </th>
          <th
            className="is-right"
            title="上游给的预计结算时间(托管提议到期);上游原话:不是保证的截止时间"
          >
            预计结算
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.conditionId}>
            <MarketCell r={r} />
            <VerdictCell r={r} label="提议" />
            <td className="is-right" data-label="预计结算">
              <div>
                {r.expectedAt != null ? (
                  <>
                    <span style={{ display: "block" }}>
                      {when(r.expectedAt)}
                    </span>
                    <span
                      className="muted"
                      style={{ display: "block", fontSize: "var(--t-sm)" }}
                    >
                      {untilText(r.expectedAt, nowSec)}
                    </span>
                  </>
                ) : (
                  <span className="faint">—</span>
                )}
                {(r.extendedReview || r.contested) && (
                  <span
                    style={{
                      display: "flex",
                      justifyContent: "flex-end",
                      flexWrap: "wrap",
                      gap: "var(--s-1)",
                      marginTop: "var(--s-1)",
                    }}
                  >
                    {r.extendedReview && <Tag variant="warn">超时复核中</Tag>}
                    {r.contested && <Tag>重新提议</Tag>}
                  </span>
                )}
              </div>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function ContestedTable({ rows }: { rows: RadarRow[] }) {
  return (
    <table className="ds-table">
      <thead>
        <tr>
          <th>市场 / 信号</th>
          <th title="被质疑:首个提议被质疑,等有人重新提议;UMA 投票:重新提议又被质疑,交给 UMA 投票裁决">
            阶段
          </th>
          <th title="被质疑或交投票的那份提议">提议</th>
          <th
            className="is-right"
            title="这个阶段开始的时间(上游最近一次结算事件)"
          >
            始于
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.conditionId}>
            <MarketCell r={r} />
            <td data-label="阶段">
              <Tag variant="warn">
                {r.phase === "disputed" ? "UMA 投票中" : "被质疑 · 等重新提议"}
              </Tag>
            </td>
            <VerdictCell r={r} label="提议" />
            <td className="is-right muted" data-label="始于">
              {r.updatedAt != null ? when(r.updatedAt) : "—"}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function ListBar({
  title,
  n,
  hint,
  divider = false,
}: {
  title: string;
  n: number;
  hint: string;
  /** 紧跟在表格后面时补一条上边线 —— 表格末行没有下边线。 */
  divider?: boolean;
}) {
  return (
    <div
      className="card-bar"
      style={divider ? { borderTop: "1px solid var(--ww-border)" } : undefined}
    >
      <span className="ds-label">
        {title} · {n}
      </span>
      <span className="ds-hint">{hint}</span>
    </div>
  );
}

function EmptyLine({ children }: { children: string }) {
  return (
    <div
      className="ds-hint"
      style={{
        padding: "var(--s-3) var(--s-4)",
        borderBottom: "1px solid var(--ww-border)",
      }}
    >
      {children}
    </div>
  );
}

export default function SettlementRadarCard() {
  const [radar, setRadar] = useState<SettlementRadar | null>(null);
  const [error, setError] = useState<string | null>(null);
  // 「重试」= 把这个数加一,重跑下面的查询。
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    fetch("/api/record/radar")
      .then((r) => r.json())
      .then((j) => {
        if (!active) return;
        if (j.error) setError(String(j.error));
        else setRadar(j as SettlementRadar);
      })
      .catch((e) => {
        if (active) setError(String(e));
      });
    return () => {
      active = false;
    };
  }, [attempt]);

  const c = radar?.counts;
  const summary: [string, number, string][] = c
    ? [
        ["挑战期", c.proposed, "已有提议,在挑战期内"],
        ["被质疑", c.challenged, "首个提议被质疑,等重新提议"],
        ["UMA 投票", c.disputed, "重新提议又被质疑,交 UMA 投票"],
        ["待提议", c.pending, "还没人提议结果"],
        [
          "上游已结算",
          c.resolved,
          "链上已结算,本站战绩回填会跟上(结算判定仍以 gamma 为准)",
        ],
      ]
    : [];
  return (
    <div className="ds-table-wrap" style={{ marginTop: "var(--s-5)" }}>
      <div className="card-bar">
        <span
          className="ds-label"
          title="Polymarket 官方结算接口(UMA 结算进度),每个市场一次查询,全站共用 2 分钟缓存"
        >
          结算雷达
        </span>
        <span className="ds-hint">
          {radar
            ? `已发布、未结算的信号所在的 ${radar.pendingMarkets} 个市场 · ${when(radar.updatedAt)} 查询`
            : error
              ? "查询失败"
              : "查询中…"}
        </span>
      </div>
      {/* 查不到只影响这一张卡:一句人话 + 「重试」,原始报错收进「技术细节」
          (DESIGN.md:原始错误串不进正文;此前括号里直接印 fetch failed)。 */}
      {error && (
        <div
          className="note-strip note-strip--warn"
          role="alert"
          style={{
            borderTop: 0,
            display: "flex",
            flexWrap: "wrap",
            alignItems: "baseline",
            gap: "var(--s-1) var(--s-3)",
          }}
        >
          <span>结算进度这次没查到 —— 上面的战绩不受影响。</span>
          <details className="load-error__details" style={{ marginTop: 0 }}>
            <summary>技术细节</summary>
            <code>{error}</code>
          </details>
          <button
            type="button"
            className="ds-btn ds-btn--sm"
            style={{ alignSelf: "center", marginLeft: "auto" }}
            onClick={() => {
              setError(null);
              setAttempt((n) => n + 1);
            }}
          >
            重试
          </button>
        </div>
      )}
      {radar && radar.pendingMarkets === 0 && (
        <div className="ds-empty" style={{ border: 0, borderRadius: 0 }}>
          <div>已发布的信号都已结算,雷达上没有待结算的市场。</div>
        </div>
      )}
      {radar && radar.pendingMarkets > 0 && c && (
        <>
          <div className="scan-summary">
            {summary.map(([k, v, tip]) => (
              <span key={k} className="scan-summary__item" title={tip}>
                <span className="scan-summary__k">{k}</span>
                <span className="scan-summary__v">{v}</span>
              </span>
            ))}
          </div>
          {(radar.checkedMarkets < radar.pendingMarkets ||
            c.failed > 0 ||
            c.missing > 0 ||
            c.unknown > 0) && (
            <div
              className={
                c.failed > 0 ? "note-strip note-strip--warn" : "note-strip"
              }
              style={{
                borderTop: 0,
                borderBottom: "1px solid var(--ww-border)",
              }}
            >
              {[
                radar.checkedMarkets < radar.pendingMarkets
                  ? `这次只查了 ${radar.checkedMarkets} 个(已过结束时间、或已有结算动静的优先)`
                  : null,
                c.failed > 0
                  ? `${c.failed} 个市场这次没查到,稍后自动重试`
                  : null,
                c.missing > 0 ? `${c.missing} 个市场上游没有结算记录` : null,
                c.unknown > 0 ? `${c.unknown} 个市场是没见过的结算状态` : null,
              ]
                .filter(Boolean)
                .join(";")}
              。
            </div>
          )}
          <ListBar
            title="即将结算"
            n={radar.upcoming.length}
            hint="已有提议,在挑战期内 · 按预计结算时间排"
          />
          {radar.upcoming.length > 0 ? (
            <UpcomingTable rows={radar.upcoming} nowSec={radar.updatedAt} />
          ) : (
            <EmptyLine>眼下没有在挑战期内的提议。</EmptyLine>
          )}
          <ListBar
            title="争议中"
            n={radar.contested.length}
            hint="提议被质疑,或已交 UMA 投票"
            divider={radar.upcoming.length > 0}
          />
          {radar.contested.length > 0 ? (
            <ContestedTable rows={radar.contested} />
          ) : (
            <EmptyLine>没有被质疑或在投票中的市场。</EmptyLine>
          )}
        </>
      )}
      <div className="note-strip">
        雷达只读 UMA
        结算进度,不改战绩:提议在挑战期内可被质疑,战绩只在结算回填后记账;预计结算时间是上游估计,不是保证。
      </div>
    </div>
  );
}

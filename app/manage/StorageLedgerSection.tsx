"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { StorageReport } from "../../lib/storageLedger";
import { StatCard, Tag } from "../ui";
import { SectionHead } from "./bits";
import { sectionView } from "./sectionGate";
import { authHeaders } from "./shared";
import {
  ageText,
  bytesText,
  diskLow,
  keepText,
  measuredLine,
  perDayBytes,
  rowsText,
  shareText,
  signedBytes,
  signedRows,
  verdictView,
  windowLabel,
} from "./storageLedgerView";

// 「健康度」tab 的存储台账(第二轮 U18,2026-11-06,lib/storageLedger.ts)。
//
// 回答两件事:库里每张表多大、长得多快;有保留期的表(规划点名的三张存档表在前)是不是
// 按期在清。测量由引擎每天做一次,这里只读台账;读数不进告警、信号和战绩。

/** 逐表清单先给最大的这么多张,其余点开看。 */
const TOP_TABLES = 15;

const faint = { color: "var(--ww-text-faint)" } as const;
/** 表名是标识符:列窄了也整个留在一行(cell-wrap 会在任意处断开它)。 */
const nowrap = { whiteSpace: "nowrap" } as const;

export default function StorageLedgerSection({ token }: { token: string }) {
  const [report, setReport] = useState<StorageReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const alive = useRef(true);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/storage", {
        headers: authHeaders(token),
      });
      const body = (await res.json()) as {
        report?: StorageReport;
        error?: string;
      };
      if (!alive.current) return;
      if (!res.ok || !body.report) {
        setError(body.error ?? `HTTP ${res.status}`);
        return;
      }
      setReport(body.report);
      setError(null);
    } catch (e) {
      if (alive.current) setError(e instanceof Error ? e.message : String(e));
    }
  }, [token]);

  useEffect(() => {
    alive.current = true;
    void load();
    return () => {
      alive.current = false;
    };
  }, [load]);

  const view = sectionView(report, error);

  return (
    <section
      id="storage"
      className="ds-card"
      style={{
        padding: "var(--s-5)",
        marginBottom: "var(--s-5)",
        scrollMarginTop: "var(--s-6)",
      }}
    >
      <SectionHead
        title="🗄️ 存储台账"
        hint="每张表的行数和体积（连索引），和 7 天前那次测量比长了多少；有保留期的表，最老一行有多老。引擎每天 UTC 0 点后量一次，这里只读台账，零上游。"
      />
      {view.kind === "loading" && (
        <div className="ds-empty">正在读取存储台账…</div>
      )}
      {view.kind === "error" && (
        <div className="ds-empty">加载失败：{view.message}</div>
      )}
      {view.kind === "ready" && view.data.run == null && (
        <div className="ds-empty">
          还没量过：引擎启动后约 6 分钟量第一次，之后每天 UTC 0 点后量一次。
        </div>
      )}
      {view.kind === "ready" && view.data.run != null && (
        <Ledger
          report={view.data}
          run={view.data.run}
          showAll={showAll}
          onShowAll={() => setShowAll(true)}
        />
      )}
    </section>
  );
}

function Ledger({
  report,
  run,
  showAll,
  onShowAll,
}: {
  report: StorageReport;
  run: NonNullable<StorageReport["run"]>;
  showAll: boolean;
  onShowAll: () => void;
}) {
  const growth = report.growth;
  const win = windowLabel(growth);
  const tables = showAll ? report.tables : report.tables.slice(0, TOP_TABLES);
  const low = diskLow(run);
  return (
    <>
      <p className="ds-hint" style={{ margin: "0 0 var(--s-3)" }}>
        {measuredLine(run, report.nowSec)}
      </p>
      {report.stale && (
        <div
          className="ds-callout ds-callout--warn"
          style={{ marginBottom: "var(--s-3)" }}
        >
          台账超过 36 小时没更新（每天量一次），下面停在 {run.day}{" "}
          的读数上。看一下引擎是不是停了。
        </div>
      )}
      {run.failed > 0 && (
        <div
          className="ds-callout ds-callout--warn"
          style={{ marginBottom: "var(--s-3)", overflowWrap: "anywhere" }}
        >
          这次有 {run.failed} 张表没量到，别的表照常。第一条错误：
          {run.firstError}
        </div>
      )}

      {/* KPI 住在卡里,去掉自己的投影(同健康度那排)。 */}
      <div
        className="kpi"
        style={{ boxShadow: "none", marginBottom: "var(--s-4)" }}
      >
        <StatCard label="数据库">
          <div className="kpi-value">{bytesText(run.dbBytes)}</div>
          <div className="kpi-sub">
            已用 {bytesText(run.usedBytes)} · 空闲页 {bytesText(run.freeBytes)}
          </div>
          <div className="kpi-sub">WAL {bytesText(run.walBytes)}</div>
        </StatCard>
        <StatCard label={`${win}增长`}>
          {growth ? (
            <>
              <div className="kpi-value">{signedBytes(growth.usedBytes)}</div>
              <div className="kpi-sub">
                已用的字节，平均每天 {signedBytes(perDayBytes(growth))}
              </div>
              <div className="kpi-sub">和 {growth.baseDay} 那次比</div>
            </>
          ) : (
            <>
              <div className="kpi-value" style={faint}>
                —
              </div>
              <div className="kpi-sub">台账攒够两天才有增速</div>
            </>
          )}
        </StatCard>
        <StatCard label="每日备份">
          <div className="kpi-value">{run.backupCount} 份</div>
          <div className="kpi-sub">共 {bytesText(run.backupBytes)}</div>
        </StatCard>
        <StatCard label="磁盘剩余">
          {run.diskFreeBytes == null ? (
            <>
              <div className="kpi-value" style={faint}>
                —
              </div>
              <div className="kpi-sub">这台机器上读不到</div>
            </>
          ) : (
            <>
              <div
                className="kpi-value"
                style={low ? { color: "var(--ww-warn)" } : undefined}
              >
                {bytesText(run.diskFreeBytes)}
              </div>
              <div className="kpi-sub">
                共 {bytesText(run.diskTotalBytes)}
                {low ? " · 剩不到两成" : ""}
              </div>
            </>
          )}
        </StatCard>
      </div>

      <div className="ds-table-wrap">
        <table className="ds-table ds-table--compact">
          <thead>
            <tr>
              <th>有保留期的表</th>
              <th className="is-right">保留期</th>
              <th className="is-right">最老一行</th>
              <th>状态</th>
              <th className="is-right">行数</th>
              <th className="is-right">体积</th>
              <th
                className="is-right"
                title="还在攒的表：按开始到现在的平均日增，攒满保留期时大约多大"
              >
                攒满时约
              </th>
            </tr>
          </thead>
          <tbody>
            {report.retention.map((l) => {
              const v = verdictView(l);
              return (
                <tr key={l.table}>
                  {/* 不带 data-label:手机上折成卡片时这一格做卡头。表名不从中间断开。 */}
                  <td className="cell-wrap">
                    <span style={nowrap}>{l.table}</span>
                    {l.archive && (
                      <>
                        {" "}
                        <Tag>存档</Tag>
                      </>
                    )}
                    <div className="ds-hint">{l.what}</div>
                  </td>
                  <td className="is-right" data-label="保留期">
                    {keepText(l.keepDays)}
                  </td>
                  <td className="is-right" data-label="最老一行">
                    {l.ageDays == null ? "—" : `${ageText(l.ageDays)}前`}
                  </td>
                  <td className="cell-wrap" data-label="状态">
                    {/* 标签不换行,只放短的「超期 N 天」;说明那句放下面一行,能折。 */}
                    <div>
                      {v.warn ? <Tag variant="warn">{v.text}</Tag> : v.text}
                      {v.note && <div className="ds-hint">{v.note}</div>}
                    </div>
                  </td>
                  <td className="is-right" data-label="行数">
                    {rowsText(l.rows)}
                  </td>
                  <td className="is-right" data-label="体积">
                    {bytesText(l.bytes)}
                  </td>
                  <td className="is-right" data-label="攒满时约">
                    {l.projectedBytes == null
                      ? "—"
                      : bytesText(l.projectedBytes)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* 有意永久的表(W12):不清,登记在这里才和「忘了登记保留期」分得开。旧接口没有这个字段。 */}
      {(report.permanent ?? []).length > 0 && (
        <div className="ds-table-wrap" style={{ marginTop: "var(--s-4)" }}>
          <table className="ds-table ds-table--compact">
            <thead>
              <tr>
                <th>有意永久保留的表</th>
                <th>为什么不清</th>
                <th className="is-right">行数</th>
                <th className="is-right">体积</th>
                <th className="is-right">{win}体积</th>
                <th
                  className="is-right"
                  title={`按${win}的增速推算，一年大约再长多少；台账不满一天时不推`}
                >
                  一年约长
                </th>
              </tr>
            </thead>
            <tbody>
              {(report.permanent ?? []).map((l) => (
                <tr key={l.table}>
                  <td className="cell-wrap">
                    <span style={nowrap}>{l.table}</span> <Tag>永久</Tag>
                    <div className="ds-hint">{l.what}</div>
                  </td>
                  <td className="cell-wrap" data-label="为什么不清">
                    {l.why}
                  </td>
                  <td className="is-right" data-label="行数">
                    {rowsText(l.rows)}
                  </td>
                  <td className="is-right" data-label="体积">
                    {bytesText(l.bytes)}
                  </td>
                  <td className="is-right" data-label={`${win}体积`}>
                    {signedBytes(l.bytesDelta)}
                  </td>
                  <td className="is-right" data-label="一年约长">
                    {l.yearBytes == null ? "—" : `+${bytesText(l.yearBytes)}`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="ds-table-wrap" style={{ marginTop: "var(--s-4)" }}>
        <table className="ds-table ds-table--compact">
          <thead>
            <tr>
              <th>表（按体积从大到小）</th>
              <th className="is-right">行数</th>
              <th className="is-right">体积（连索引）</th>
              <th className="is-right">其中索引</th>
              <th className="is-right">占比</th>
              <th className="is-right">{win}行数</th>
              <th className="is-right">{win}体积</th>
            </tr>
          </thead>
          <tbody>
            {tables.map((t) => (
              <tr key={t.name}>
                <td className="cell-wrap">
                  <span style={nowrap}>{t.name}</span>
                  {(t.keepDays != null || t.internal || t.permanent) && (
                    <span className="muted">
                      {" "}
                      ·{" "}
                      {t.internal
                        ? "SQLite 自己的"
                        : t.permanent
                          ? "有意永久"
                          : `留 ${keepText(t.keepDays!)}`}
                    </span>
                  )}
                </td>
                <td className="is-right" data-label="行数">
                  {rowsText(t.rows)}
                </td>
                <td className="is-right" data-label="体积（连索引）">
                  {t.bytes == null ? "没量到" : bytesText(t.bytes)}
                </td>
                <td className="is-right" data-label="其中索引">
                  {bytesText(t.indexBytes)}
                </td>
                <td className="is-right" data-label="占比">
                  {shareText(t.share)}
                </td>
                <td className="is-right" data-label={`${win}行数`}>
                  {signedRows(t.rowsDelta)}
                </td>
                <td className="is-right" data-label={`${win}体积`}>
                  {signedBytes(t.bytesDelta)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!showAll && report.tables.length > TOP_TABLES && (
        <div style={{ marginTop: "var(--s-3)" }}>
          <button type="button" className="ds-btn" onClick={onShowAll}>
            显示全部 {report.tables.length} 张表
          </button>
        </div>
      )}
      <div className="note-strip">
        行数是 COUNT(*)；体积是 SQLite 的 dbstat
        量的页大小之和，表本身连同它的索引；占比按各表体积之和算，不含空闲页。空闲页是删掉的行留下、还没还给磁盘的页，VACUUM
        才会缩文件。增速和 7 天前那次测量比，台账不满 7
        天时和最早那次比；那天还没有的表从 0 算起。最老一行超出保留期 3
        天以上才标超期。「攒满时约」按开始到现在的平均日增推算，只是估计。
      </div>
    </>
  );
}

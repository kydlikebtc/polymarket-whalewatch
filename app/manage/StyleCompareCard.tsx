"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type {
  PoolOrderStyle,
  StyleCompareReport,
} from "../../lib/walletFingerprint";
import { WalletLink } from "../ui";
import { SectionHead } from "./bits";
import { shortWallet } from "./gateBView";
import {
  dropText,
  hammerSummary,
  hammerVerdict,
  medianText,
  styleCompareEmptyText,
  styleCompareLedger,
  styleCompareNote,
} from "./orderCompareView";
import { sectionView } from "./sectionGate";
import { authHeaders } from "./shared";

// 「合单校准」分区的「风格标签:按单笔和按合单」卡片(拆单聚合 S25,P23):池内钱包风格表的提醒按
// 战绩页合单层的规则折成合单,「重锤」按单笔、按合单各判一次。列两样:两种口径判得不一样的钱包,
// 合单数比提醒数少得最多的前 20 个钱包。只读;风格标签和 /api/wallet 都不按这里改。

function WalletTable({
  title,
  hint,
  rows,
  last,
}: {
  title: string;
  hint: string;
  rows: readonly PoolOrderStyle[];
  /** 最后一列:判法,或者两种口径各判了什么。 */
  last: { head: string; text: (s: PoolOrderStyle) => string };
}) {
  return (
    <div className="ds-table-wrap" style={{ marginTop: "var(--s-4)" }}>
      <div className="card-bar">
        <span className="ds-label">{title}</span>
        <span className="ds-hint">{hint}</span>
      </div>
      <table className="ds-table ds-table--compact">
        <thead>
          <tr>
            <th>钱包</th>
            <th className="is-right">提醒 → 合单</th>
            <th className="is-right">金额中位数</th>
            <th>{last.head}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((s) => (
            <tr key={s.wallet}>
              <td data-label="钱包">
                <WalletLink address={s.wallet}>
                  {shortWallet(s.wallet)}
                </WalletLink>
              </td>
              <td className="is-right" data-label="提醒 → 合单">
                {dropText(s)}
              </td>
              <td className="is-right" data-label="金额中位数">
                {medianText(s)}
              </td>
              <td data-label={last.head}>{last.text(s)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function StyleCompareCard({ token }: { token: string }) {
  const [report, setReport] = useState<StyleCompareReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const alive = useRef(true);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/style-compare", {
        headers: authHeaders(token),
      });
      const body = (await res.json()) as {
        report?: StyleCompareReport;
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

  const download = async () => {
    setActionMsg(null);
    try {
      const res = await fetch("/api/admin/style-compare?download=1", {
        headers: authHeaders(token),
      });
      if (!res.ok) {
        const body = (await res.json()) as { error?: string };
        setActionMsg(body.error ?? `HTTP ${res.status}`);
        return;
      }
      const blob = await res.blob();
      const name =
        (res.headers.get("content-disposition") ?? "").match(
          /filename="([^"]+)"/,
        )?.[1] ?? "style-compare.json";
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setActionMsg(e instanceof Error ? e.message : String(e));
    }
  };

  const view = sectionView(report, error);
  const ready = view.kind === "ready" ? view.data : null;
  const empty = ready != null && ready.wallets === 0;

  return (
    <section
      className="ds-card"
      style={{ padding: "var(--s-5)", marginBottom: "var(--s-5)" }}
    >
      <SectionHead
        title="风格标签：按单笔和按合单"
        hint="池内钱包风格表的提醒按战绩页合单层的规则折成合单，「重锤」按单笔、按合单各判一次。风格标签照旧按单笔判，钱包页和 /api/wallet 都不变，这里只是并排摆出来。只读本地的提醒和合单，不调上游。"
      />
      <div className="filter-bar">
        <button
          className="ds-btn"
          disabled={report == null}
          title="两张表的全部钱包和口径都在这份 JSON 里"
          onClick={() => void download()}
        >
          ↓ 下载报告 JSON
        </button>
        {ready && <span className="ds-hint">{styleCompareLedger(ready)}</span>}
      </div>
      {actionMsg && (
        <div
          className="ds-callout ds-callout--warn"
          style={{ marginBottom: "var(--s-3)" }}
        >
          {actionMsg}
        </div>
      )}

      {view.kind === "loading" && (
        <div className="ds-empty">正在折风格表的合单…</div>
      )}
      {view.kind === "error" && (
        <div className="ds-empty">加载失败：{view.message}</div>
      )}
      {ready && empty && (
        <div className="ds-empty">{styleCompareEmptyText()}</div>
      )}
      {ready && !empty && (
        <>
          <div className="ds-callout">{hammerSummary(ready)}</div>
          {ready.hammerDiffers.length > 0 && (
            <WalletTable
              title="「重锤」判得不一样的钱包"
              hint={`两个中位数差得最多的在前，最多 20 个（一共 ${ready.differs} 个）`}
              rows={ready.hammerDiffers}
              last={{ head: "判法", text: hammerVerdict }}
            />
          )}
          {ready.topDrops.length > 0 && (
            <WalletTable
              title="合单数比提醒数少得最多的钱包"
              hint="提醒数减合单数最大的在前，最多 20 个"
              rows={ready.topDrops}
              last={{ head: "「重锤」", text: hammerVerdict }}
            />
          )}
          <div className="note-strip">{styleCompareNote(ready)}</div>
        </>
      )}
    </section>
  );
}

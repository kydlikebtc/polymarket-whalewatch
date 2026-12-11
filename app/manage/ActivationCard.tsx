"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ActivationReport } from "../../lib/onboarding";
import { cardNote, cohortLabel, funnelCells } from "./activationView";
import { SectionHead } from "./bits";
import { sectionView } from "./sectionGate";
import { authHeaders } from "./shared";

// 「订阅者」里的「激活率」卡片(下一轮脑暴 W17,lib/onboarding.ts):账户走到了哪一步。
// 激活 = 建了规则、也接通了推送(Telegram、Discord 或浏览器推送)。只读,不调上游。

const day = (sec: number) => new Date(sec * 1000).toISOString().slice(0, 10);

export default function ActivationCard({ token }: { token: string }) {
  const [report, setReport] = useState<ActivationReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/activation", {
        headers: authHeaders(token),
      });
      const body = (await res.json()) as {
        report?: ActivationReport;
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
  const ready = view.kind === "ready" ? view.data : null;
  const rows = ready
    ? [
        ...ready.cohorts.map((c) => ({
          key: String(c.days),
          label: cohortLabel(c.days),
          cells: funnelCells(c),
        })),
        {
          key: "card",
          label: "看到过首页三步引导",
          cells: funnelCells(ready.card),
        },
      ]
    : [];

  return (
    <section
      className="ds-card"
      style={{ padding: "var(--s-5)", marginBottom: "var(--s-5)" }}
    >
      <SectionHead
        title="激活率 · 首访三步走到哪一步"
        hint="激活 = 建了至少一条规则，也接通了推送（Telegram、Discord 或浏览器推送）。只数状态正常的账户；没登录的访客什么都不记。"
      />
      {view.kind === "loading" && <div className="ds-empty">正在读激活率…</div>}
      {view.kind === "error" && (
        <div className="ds-empty">加载失败：{view.message}</div>
      )}
      {ready && (
        <>
          <div className="ds-table-wrap">
            <table className="ds-table ds-table--compact">
              <thead>
                <tr>
                  <th>哪批账户</th>
                  <th className="is-right">账户</th>
                  <th className="is-right">建了规则</th>
                  <th className="is-right">接通推送</th>
                  <th className="is-right">激活</th>
                  <th
                    className="is-right"
                    title="有一条开着的规则勾了 Telegram、Discord 私信或浏览器推送（会员才存得下）"
                  >
                    规则设了外部推送
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.key}>
                    <td data-label="哪批账户">{r.label}</td>
                    <td className="is-right num" data-label="账户">
                      {r.cells.accounts}
                    </td>
                    <td className="is-right num" data-label="建了规则">
                      {r.cells.rule}
                    </td>
                    <td className="is-right num" data-label="接通推送">
                      {r.cells.channel}
                    </td>
                    <td className="is-right num" data-label="激活">
                      {r.cells.activated}
                    </td>
                    <td className="is-right num" data-label="规则设了外部推送">
                      {r.cells.pushing}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="ds-hint" style={{ marginTop: "var(--s-2)" }}>
            {cardNote(ready, day)}
          </div>
          <div className="ds-hint" style={{ marginTop: "var(--s-1)" }}>
            Telegram 登录的账户一登录就算接通（机器人能私信它）；Discord
            登录的同理。
          </div>
        </>
      )}
    </section>
  );
}

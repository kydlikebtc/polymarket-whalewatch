"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { abilityGate } from "../../lib/abilityGate";
import type { AbilityReport } from "../../lib/abilityList";
import { Tag } from "../ui";
import {
  abilityLedger,
  abilityRuleNote,
  sideRow,
  walletRow,
} from "./abilityListView";
import { SectionHead } from "./bits";
import { sectionView } from "./sectionGate";
import { authHeaders } from "./shared";

// 「阈值重推 → 信号健康度」的「能力名单」卡（R6，2026-12-24）：按「成绩明显好于运气」选聪明钱，和现在
// 的池子并排跑。开关默认关，只影响聪明钱提醒认谁，不动共识、策略信号和评分。

export default function AbilityListCard({ token }: { token: string }) {
  const [report, setReport] = useState<AbilityReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const alive = useRef(true);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/ability-list", {
        headers: authHeaders(token),
      });
      const body = (await res.json()) as {
        report?: AbilityReport;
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

  const flip = async (live: boolean) => {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/admin/ability-list", {
        method: "POST",
        headers: { ...authHeaders(token), "content-type": "application/json" },
        body: JSON.stringify({ live }),
      });
      const body = (await res.json()) as { live?: boolean; error?: string };
      if (!res.ok || body.live == null)
        throw new Error(body.error ?? `HTTP ${res.status}`);
      if (!alive.current) return;
      setMsg(body.live ? "已打开" : "已关掉");
      await load();
    } catch (e) {
      if (alive.current)
        setMsg(`提交失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      if (alive.current) setBusy(false);
    }
  };

  const view = sectionView(report, error);
  const r = view.kind === "ready" ? view.data : null;
  const gate = r ? abilityGate(r.compare) : null;

  return (
    <section
      id="ability-list"
      className="ds-card"
      style={{ padding: "var(--s-5)", marginBottom: "var(--s-5)" }}
    >
      <SectionHead
        title="能力名单"
        hint="现在的聪明钱池按赚了多少选，这里按「成绩明显好于运气」选，两份名单并排跑。满 30 天、新名单赢得更多而且超过运气能解释的范围，再打开开关。"
      />
      {view.kind === "loading" && <div className="ds-empty">正在读…</div>}
      {view.kind === "error" && (
        <div className="ds-empty">加载失败：{view.message}</div>
      )}
      {r && gate && (
        <>
          <div className="manage-switch-grid">
            <div className="manage-switch" data-on={r.live}>
              <div className="manage-switch__head">
                <span className="ds-label">聪明钱提醒按能力名单认</span>
                <Tag variant={r.live ? "up" : "default"}>
                  {r.live ? "开" : "关"}
                </Tag>
              </div>
              <div className="manage-switch__state">{gate.text}</div>
              <div className="ds-hint">
                默认关。打开后「聪明钱」提醒只认名单上的钱包（白名单照常认）；共识、策略信号和评分不变。名单不足{" "}
                {r.rules.liveMinWallets} 个钱包、或者 48
                小时没更新时，自动按现在的池子认。
              </div>
              <div className="manage-switch__actions">
                <button
                  className="ds-btn"
                  disabled={busy}
                  onClick={() => flip(!r.live)}
                >
                  {busy ? "提交中…" : r.live ? "关掉" : "打开"}
                </button>
                {msg && <span className="ds-hint">{msg}</span>}
              </div>
            </div>
          </div>
          <div className="filter-bar">
            <span className="ds-hint">{abilityLedger(r)}</span>
          </div>
          <div className="ds-table-wrap">
            <table className="ds-table ds-table--compact">
              <thead>
                <tr>
                  <th>并排成绩</th>
                  <th className="is-right">记下的买入</th>
                  <th className="is-right">已结算事件</th>
                  <th className="is-right">赢了 / 按价该赢</th>
                  <th className="is-right">每注多赢</th>
                  <th className="is-right">95% 区间</th>
                </tr>
              </thead>
              <tbody>
                {[
                  sideRow("ability", "能力名单", r.compare.ability),
                  sideRow("pool", "现在的池子", r.compare.pool),
                ].map((s) => (
                  <tr key={s.key}>
                    <td data-label="并排成绩">{s.label}</td>
                    <td className="is-right mono" data-label="记下的买入">
                      {s.bets}
                    </td>
                    <td className="is-right mono" data-label="已结算事件">
                      {s.events}
                    </td>
                    <td className="is-right mono" data-label="赢了 / 按价该赢">
                      {s.won}
                    </td>
                    <td className="is-right mono" data-label="每注多赢">
                      {s.excess}
                    </td>
                    <td className="is-right mono" data-label="95% 区间">
                      {s.range}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {r.rows.length > 0 && (
            <div className="ds-table-wrap" style={{ marginTop: "var(--s-4)" }}>
              <table className="ds-table ds-table--compact">
                <thead>
                  <tr>
                    <th>名单上的钱包</th>
                    <th>现在的池子</th>
                    <th className="is-right">事件</th>
                    <th className="is-right">近一年盈亏</th>
                    <th className="is-right">占成本</th>
                    <th className="is-right">靠运气的机会</th>
                  </tr>
                </thead>
                <tbody>
                  {r.rows.map(walletRow).map((w) => (
                    <tr key={w.wallet}>
                      <td className="mono" data-label="名单上的钱包">
                        <a href={`/wallet/${w.wallet}`}>{w.text}</a>
                      </td>
                      <td data-label="现在的池子">{w.pool}</td>
                      <td className="is-right mono" data-label="事件">
                        {w.events}
                      </td>
                      <td className="is-right mono" data-label="近一年盈亏">
                        {w.pnl}
                      </td>
                      <td className="is-right mono" data-label="占成本">
                        {w.roi}
                      </td>
                      <td className="is-right mono" data-label="靠运气的机会">
                        {w.p}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="ds-hint" style={{ marginTop: "var(--s-3)" }}>
            {abilityRuleNote(r)}
          </div>
        </>
      )}
    </section>
  );
}

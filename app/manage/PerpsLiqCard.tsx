"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { PerpsLiqAdminView } from "../api/admin/perps-liq/route";
import { Tag } from "../ui";
import { SectionHead } from "./bits";
import { authHeaders } from "./shared";

// 「阈值重推 → 信号健康度」里的「永续爆仓提醒」卡（Z7，lib/perps/liqAlerts.ts、liqChannel.ts）：站点开关（config
// perps_liq_alerts，默认关）、两个门槛、开着提醒的用户、上一轮的结果、频道最近记下的提醒，以及按现在的门槛
// 试算近 7 天会发几条。关口：生产上攒满 7 天成交流水、看过试算再开。

type Body = { open?: boolean; burstUsd?: number; windowUsd?: number };

const time = (sec: number) =>
  new Date(sec * 1000).toLocaleString("zh-CN", { hour12: false });
const shortTime = (sec: number) =>
  new Date(sec * 1000).toLocaleString("zh-CN", {
    hour12: false,
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
const hm = (sec: number) => new Date(sec * 1000).toISOString().slice(11, 16);
const usd = (n: number | null) =>
  n == null ? "—" : `$${Math.round(n).toLocaleString("en-US")}`;
const side = (s: string) => (s === "short" ? "空头" : "多头");
/** 成交时刻（UTC，带日期）：「12-16 23:00–23:03 UTC」。 */
const tradeSpan = (from: number, to: number) =>
  `${new Date(from * 1000).toISOString().slice(5, 10)} ${
    hm(from) === hm(to) ? hm(from) : `${hm(from)}–${hm(to)}`
  } UTC`;

export default function PerpsLiqCard({ token }: { token: string }) {
  const [data, setData] = useState<PerpsLiqAdminView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [burst, setBurst] = useState("");
  const [windowUsd, setWindowUsd] = useState("");
  const alive = useRef(true);

  const call = useCallback(
    async (body?: Body) => {
      setBusy(true);
      setMsg(null);
      try {
        const res = await fetch("/api/admin/perps-liq", {
          method: body ? "POST" : "GET",
          headers: body
            ? { ...authHeaders(token), "content-type": "application/json" }
            : authHeaders(token),
          body: body ? JSON.stringify(body) : undefined,
        });
        const j = (await res.json()) as PerpsLiqAdminView & {
          error?: string;
        };
        if (!alive.current) return;
        if (!res.ok || j.open == null)
          throw new Error(j.error ?? `HTTP ${res.status}`);
        setData(j);
        setBurst(String(j.thresholds.burstUsd));
        setWindowUsd(String(j.thresholds.windowUsd));
        setError(null);
        if (body)
          setMsg(
            body.open != null ? (j.open ? "已打开" : "已关掉") : "门槛已保存",
          );
      } catch (e) {
        if (alive.current) {
          const text = e instanceof Error ? e.message : String(e);
          if (body) setMsg(`提交失败：${text}`);
          else setError(text);
        }
      } finally {
        if (alive.current) setBusy(false);
      }
    },
    [token],
  );

  useEffect(() => {
    alive.current = true;
    void call();
    return () => {
      alive.current = false;
    };
  }, [call]);

  const run = data?.lastRun;
  const dry = data?.dryRun;
  const lim = data?.limits;
  const b = Number(burst);
  const w = Number(windowUsd);
  const valid =
    lim != null &&
    Number.isFinite(b) &&
    b >= lim.burst.min &&
    b <= lim.burst.max &&
    Number.isFinite(w) &&
    w >= lim.window.min &&
    w <= lim.window.max;
  const changed =
    data != null &&
    (b !== data.thresholds.burstUsd || w !== data.thresholds.windowUsd);
  const runText = !run
    ? "还没跑过。"
    : `上一轮 ${time(run.at)}：${
        run.skipped === "switch_off"
          ? "开关关着，只把游标挪到最新"
          : run.skipped === "first"
            ? "第一次跑，只记下游标"
            : run.skipped === "no_fresh"
              ? "没有新爆仓"
              : `新爆仓 ${run.fresh} 笔（${run.groups} 个品种方向），频道记下 ${run.channelFires} 条${run.channelCapped ? `（超过一轮 10 条丢掉 ${run.channelCapped}）` : ""}，Telegram ${run.channelFires ? (run.telegram === "sent" ? "已发" : run.telegram === "failed" ? "发送失败" : "没有目标") : "不用发"}；${run.rules} 条个人规则命中 ${run.matched}（超过一人一轮 10 条丢掉 ${run.capped}），发出 ${run.notices} 条`
      }。`;
  return (
    <section
      id="perps-liq"
      className="ds-card"
      style={{ padding: "var(--s-5)", marginBottom: "var(--s-5)" }}
    >
      <SectionHead
        title="永续爆仓提醒"
        hint="上游在永续成交流水里标出的爆仓（只有保险基金接管的那部分，是下限），同一品种同一方向相隔 60 秒以内的连成一串。一串合计达到第一个金额、或 5 分钟内合计达到第二个金额就记一条，同一品种同一方向 15 分钟冷却。推给三处：勾了「永续爆仓」的 Telegram 目标（每轮合成一条）、建了这一类路由的 Discord 频道、个人页「监控规则」里开了提醒的付费用户（按各自的金额和品种）。"
      />
      {!data && !error && <div className="ds-empty">正在读取…</div>}
      {!data && error && <div className="ds-empty">加载失败：{error}</div>}
      {data && dry && lim && (
        <div className="manage-switch-grid">
          <div className="manage-switch" data-on={data.open}>
            <div className="manage-switch__head">
              <span className="ds-label">开放永续爆仓提醒</span>
              <Tag variant={data.open ? "up" : "default"}>
                {data.open ? "开" : "关"}
              </Tag>
            </div>
            <div className="manage-switch__state">
              开着提醒的 {data.users} 人（{data.rules} 条规则）。
              {data.onAt ? `最近一次打开于 ${time(data.onAt)}。` : ""}
            </div>
            <div className="ds-hint">
              {runText}
              默认关。关着时不发任何爆仓提醒，打开后也不补发之前成交的爆仓；关掉以后已经排队的也不再发。
            </div>
            <div className="manage-switch__actions">
              <button
                className="ds-btn"
                disabled={busy}
                onClick={() => void call({ open: !data.open })}
              >
                {busy ? "提交中…" : data.open ? "关掉" : "打开"}
              </button>
              <button
                className="ds-btn"
                disabled={busy}
                onClick={() => void call()}
              >
                重新读取
              </button>
              {msg && <span className="ds-hint">{msg}</span>}
            </div>
          </div>
          <div className="manage-switch" data-on={data.data.days >= 7}>
            <div className="manage-switch__head">
              <span className="ds-label">门槛和试算</span>
              <Tag variant={data.data.days >= 7 ? "up" : "default"}>
                {data.data.since == null
                  ? "还没有数据"
                  : data.data.days >= 7
                    ? "数据够 7 天"
                    : `数据 ${data.data.days} 天`}
              </Tag>
            </div>
            <div className="manage-switch__state">
              按现在的门槛，近 {dry.days} 天爆仓 {dry.liqs} 笔 {usd(dry.usd)}
              ，会发 {dry.alerts} 条（一串 {dry.burst}、5 分钟 {dry.window}）。
            </div>
            <div className="ds-hint">
              {data.data.since == null
                ? "成交流水还没开始读（跟着永续采集开关）。"
                : `成交流水从 ${time(data.data.since)} 读起。`}
              试算把近 7
              天的爆仓按门槛从头认一遍，冷却从窗口起点算，头上几条可能比真跑多一点。改门槛立即生效，记进开关记录。
            </div>
            <div className="manage-switch__actions">
              <label className="ds-hint">
                一串合计 ≥ ${" "}
                <input
                  className="ds-input"
                  type="number"
                  min={lim.burst.min}
                  max={lim.burst.max}
                  step={50_000}
                  value={burst}
                  onChange={(e) => setBurst(e.target.value)}
                  style={{ width: "9em" }}
                />
              </label>
              <label className="ds-hint">
                5 分钟合计 ≥ ${" "}
                <input
                  className="ds-input"
                  type="number"
                  min={lim.window.min}
                  max={lim.window.max}
                  step={100_000}
                  value={windowUsd}
                  onChange={(e) => setWindowUsd(e.target.value)}
                  style={{ width: "9em" }}
                />
              </label>
              <button
                className="ds-btn"
                disabled={busy || !valid || !changed}
                onClick={() => void call({ burstUsd: b, windowUsd: w })}
              >
                保存门槛
              </button>
            </div>
            {!valid && (
              <div className="ds-hint">
                一串 {usd(lim.burst.min)}–{usd(lim.burst.max)}，5 分钟{" "}
                {usd(lim.window.min)}–{usd(lim.window.max)}。
              </div>
            )}
            {dry.top.length > 0 && (
              <table className="ds-table ds-table--compact">
                <thead>
                  <tr>
                    <th>品种</th>
                    <th>合计</th>
                    <th>笔数</th>
                    <th>成交时刻</th>
                  </tr>
                </thead>
                <tbody>
                  {dry.top.map((e) => (
                    <tr key={`${e.instrumentId}-${e.side}-${e.tradeId}`}>
                      <td>
                        {e.display} {side(e.side)}
                      </td>
                      <td>{usd(e.stringUsd)}</td>
                      <td>{e.stringCount}</td>
                      <td>{tradeSpan(e.from, e.to)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
          {data.recent.length > 0 && (
            <div className="manage-switch" style={{ gridColumn: "1 / -1" }}>
              <div className="manage-switch__head">
                <span className="ds-label">频道最近记下的提醒</span>
              </div>
              <table className="ds-table ds-table--compact">
                <thead>
                  <tr>
                    <th>认出时刻</th>
                    <th>品种</th>
                    <th>合计</th>
                    <th>笔数</th>
                    <th>成交时刻</th>
                    <th>规则</th>
                  </tr>
                </thead>
                <tbody>
                  {data.recent.map((e) => (
                    <tr key={e.id}>
                      <td>{shortTime(e.createdAt)}</td>
                      <td>
                        {e.display} {side(e.side)}
                      </td>
                      <td>{usd(e.stringUsd)}</td>
                      <td>{e.stringCount}</td>
                      <td>{tradeSpan(e.from, e.to)}</td>
                      <td>{e.rule === "window" ? "5 分钟" : "一串"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

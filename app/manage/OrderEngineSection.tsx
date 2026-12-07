"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Segmented, Tag } from "../ui";
import { Dot, Foldable, SectionHead } from "./bits";
import { count } from "./orderCalibrationView";
import {
  dayCoverageLines,
  dayLabel,
  engineHeadline,
  engineHint,
  engineTitle,
  formFromConfig,
  gateBasis,
  gateReading,
  lagIsSlow,
  lagOverText,
  lagText,
  lastRoundText,
  parseEngineForm,
  pushConfirmText,
  pushFailures,
  pushIdle,
  pushStateText,
  pushStatsLines,
  smallOnlyConfirmText,
  smallOnlyStateText,
  eventMergeConfirmText,
  eventMergeStateText,
  mainBasisConfirmText,
  mainBasisStateText,
  buildAccumConfirmText,
  buildAccumStateText,
  type EngineForm,
  type OrderEnginePayload,
} from "./orderEngineView";
import type { GateBReport } from "../../lib/orders/recordLayers";
import type { AccumEvalReport } from "../../lib/orders/accumEval";
import { accumConclusion } from "./accumEvalView";
import { verdictLabel, verdictTone } from "./orderGapView";
import { sectionView } from "./sectionGate";
import { authHeaders } from "./shared";

// 「管线」页签的合单引擎（拆单聚合 S10），住在 TG 触发条件旁边：开关、间隔、最长时长、抓取下限，
// 和状态卡（活跃的链、今天的合单、影子期每天的读数、闸门 A 第 2 条、抓取延迟）。数据面是
// /api/admin/order-engine；读数只读，设置改的是 config 的 order_engine，引擎每轮热读。
//
// 合单推送（S12）单独一个按钮，不跟「保存设置」走：翻动前弹确认框，打开时写明闸门 A 第 1、2 条
// 当前的读数；确认了才只提交 push 这一项，表单里没保存的改动原样留着。状态卡多一行近 24 小时的
// 投递计数（首发、回复、编辑、失败）。全小单推送（S17）同样单独一个按钮，确认框写明闸门 A 第 3 条
// 的读数，只提交 smallOnlyPush 这一项。

const ON_OFF = [
  { value: 1, label: "开" },
  { value: 0, label: "关" },
] as const;

const dash = <span className="faint">—</span>;

function Stack({
  lines,
  start = false,
  plain = false,
}: {
  lines: readonly string[];
  /** 左对齐的列（文字列）用；数字列靠右。 */
  start?: boolean;
  /** 几行一样重要（投递计数）：都用正文的颜色，不把第 2 行起画成说明。 */
  plain?: boolean;
}) {
  return (
    <span className={start ? "cell-stack cell-stack--start" : "cell-stack"}>
      {lines.map((line, i) => (
        <span key={i} className={i > 0 && !plain ? "ds-hint" : undefined}>
          {line}
        </span>
      ))}
    </span>
  );
}

/** 一个推送开关：名字和当前状态、一句现在的效果、按钮、说明。管理页上四个排成格子（2026-12-06）。 */
function SwitchBox({
  title,
  badge,
  on,
  state,
  hint,
  button,
  busy,
  onClick,
  msg,
}: {
  title: string;
  badge: string;
  on: boolean;
  state: string;
  hint: string;
  button: string;
  busy: boolean;
  onClick: () => void;
  msg: string | null;
}) {
  return (
    <div className="manage-switch" data-on={on}>
      <div className="manage-switch__head">
        <span className="ds-label">{title}</span>
        <Tag variant={on ? "up" : "default"}>{badge}</Tag>
      </div>
      <div className="manage-switch__state">{state}</div>
      <div className="ds-hint">{hint}</div>
      <div className="manage-switch__actions">
        <button className="ds-btn" disabled={busy} onClick={onClick}>
          {busy ? "提交中…" : button}
        </button>
        {msg && <span className="ds-hint">{msg}</span>}
      </div>
    </div>
  );
}

export default function OrderEngineSection({ token }: { token: string }) {
  const [data, setData] = useState<OrderEnginePayload | null>(null);
  const [form, setForm] = useState<EngineForm | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [flipping, setFlipping] = useState(false);
  const [pushMsg, setPushMsg] = useState<string | null>(null);
  const [smallMsg, setSmallMsg] = useState<string | null>(null);
  const [mergeMsg, setMergeMsg] = useState<string | null>(null);
  const [basisMsg, setBasisMsg] = useState<string | null>(null);
  const [buildMsg, setBuildMsg] = useState<string | null>(null);
  const alive = useRef(true);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/order-engine", {
        headers: authHeaders(token),
      });
      const body = (await res.json()) as Partial<OrderEnginePayload> & {
        error?: string;
      };
      if (!alive.current) return;
      if (!res.ok || !body.status || !body.config) {
        setError(body.error ?? `HTTP ${res.status}`);
        return;
      }
      setData(body as OrderEnginePayload);
      setForm(formFromConfig(body.config));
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

  const save = async () => {
    if (!form || !data) return;
    const parsed = parseEngineForm(form, data.limits);
    if (!parsed.ok) {
      setMsg(parsed.error);
      return;
    }
    setSaving(true);
    setMsg(null);
    try {
      const res = await fetch("/api/admin/order-engine", {
        method: "POST",
        headers: { "content-type": "application/json", ...authHeaders(token) },
        body: JSON.stringify(parsed.body),
      });
      const body = (await res.json()) as Partial<OrderEnginePayload> & {
        error?: string;
      };
      if (!res.ok || !body.status || !body.config) {
        setMsg(`保存失败：${body.error ?? `HTTP ${res.status}`}`);
        return;
      }
      setData(body as OrderEnginePayload);
      setForm(formFromConfig(body.config));
      setMsg("已保存，引擎下一轮（4 秒内）生效");
    } catch (e) {
      setMsg(`保存失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setSaving(false);
    }
  };

  // 只提交 push 这一项；表单（用户可能改了还没保存）不跟着重置。
  const flipPush = async () => {
    if (!data) return;
    const to = data.config.push === "on" ? "off" : "on";
    if (!window.confirm(pushConfirmText(data, to))) return;
    setFlipping(true);
    setPushMsg(null);
    try {
      const res = await fetch("/api/admin/order-engine", {
        method: "POST",
        headers: { "content-type": "application/json", ...authHeaders(token) },
        body: JSON.stringify({ push: to }),
      });
      const body = (await res.json()) as Partial<OrderEnginePayload> & {
        error?: string;
      };
      if (!res.ok || !body.status || !body.config) {
        setPushMsg(`没改成：${body.error ?? `HTTP ${res.status}`}`);
        return;
      }
      setData(body as OrderEnginePayload);
      setPushMsg(
        to === "on"
          ? "已打开，下一轮（4 秒内）起合单推送接手"
          : "已关掉，下一轮（4 秒内）起回到逐笔推送",
      );
    } catch (e) {
      setPushMsg(`没改成：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setFlipping(false);
    }
  };

  // 只提交 eventMerge 这一项（S30）；和别的推送按钮共用「提交中」的状态。
  const flipEventMerge = async () => {
    if (!data) return;
    const to = !data.config.eventMerge;
    if (!window.confirm(eventMergeConfirmText(to))) return;
    setFlipping(true);
    setMergeMsg(null);
    try {
      const res = await fetch("/api/admin/order-engine", {
        method: "POST",
        headers: { "content-type": "application/json", ...authHeaders(token) },
        body: JSON.stringify({ eventMerge: to }),
      });
      const body = (await res.json()) as Partial<OrderEnginePayload> & {
        error?: string;
      };
      if (!res.ok || !body.status || !body.config) {
        setMergeMsg(`没改成：${body.error ?? `HTTP ${res.status}`}`);
        return;
      }
      setData(body as OrderEnginePayload);
      setMergeMsg(
        to
          ? "已打开，下一轮（4 秒内）起同一事件相邻盘口的首发合成一条"
          : "已关掉，下一轮（4 秒内）起每张首发各发一条",
      );
    } catch (e) {
      setMergeMsg(`没改成：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setFlipping(false);
    }
  };

  // 只提交 buildAccum 这一项（建仓层并进拆单累计）。确认框写明拆单累计评估的结论：打开之前现读
  // 一次 /api/admin/accum-eval，读不到也照样能翻（确认框写明读不到）。
  const flipBuildAccum = async () => {
    if (!data) return;
    const to = !data.config.buildAccum;
    setFlipping(true);
    setBuildMsg(null);
    try {
      let conclusion: string | null = null;
      if (to) {
        try {
          const r = await fetch("/api/admin/accum-eval", {
            headers: authHeaders(token),
          });
          const b = (await r.json()) as { report?: AccumEvalReport };
          conclusion = r.ok && b.report ? accumConclusion(b.report) : null;
        } catch {
          conclusion = null;
        }
      }
      if (!window.confirm(buildAccumConfirmText(to, conclusion))) return;
      const res = await fetch("/api/admin/order-engine", {
        method: "POST",
        headers: { "content-type": "application/json", ...authHeaders(token) },
        body: JSON.stringify({ buildAccum: to }),
      });
      const body = (await res.json()) as Partial<OrderEnginePayload> & {
        error?: string;
      };
      if (!res.ok || !body.status || !body.config) {
        setBuildMsg(`没改成：${body.error ?? `HTTP ${res.status}`}`);
        return;
      }
      setData(body as OrderEnginePayload);
      setBuildMsg(
        to
          ? "已打开，下一轮（5 分钟内）起拆单累计也看跨天建仓"
          : "已关掉，下一轮（5 分钟内）起拆单累计只看近 6 小时窗口",
      );
    } catch (e) {
      setBuildMsg(`没改成：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setFlipping(false);
    }
  };

  // 只提交 mainBasis 这一项（闸门 B 之后）。确认框写明闸门 B 当前的读数：翻之前现读一次
  // /api/admin/orders/gate-b，读不到也照样能翻（确认框写明读不到）。
  const flipMainBasis = async () => {
    if (!data) return;
    const to = data.config.mainBasis === "order" ? "fill" : "order";
    setFlipping(true);
    setBasisMsg(null);
    try {
      let gateB: GateBReport | null = null;
      if (to === "order") {
        try {
          const r = await fetch("/api/admin/orders/gate-b", {
            headers: authHeaders(token),
          });
          const b = (await r.json()) as { report?: GateBReport };
          gateB = r.ok ? (b.report ?? null) : null;
        } catch {
          gateB = null;
        }
      }
      if (!window.confirm(mainBasisConfirmText(to, gateB))) return;
      const res = await fetch("/api/admin/order-engine", {
        method: "POST",
        headers: { "content-type": "application/json", ...authHeaders(token) },
        body: JSON.stringify({ mainBasis: to }),
      });
      const body = (await res.json()) as Partial<OrderEnginePayload> & {
        error?: string;
      };
      if (!res.ok || !body.status || !body.config) {
        setBasisMsg(`没改成：${body.error ?? `HTTP ${res.status}`}`);
        return;
      }
      setData(body as OrderEnginePayload);
      setBasisMsg(
        to === "order"
          ? "已切到合单，下一条推送起生效"
          : "已切回逐笔，下一条推送起生效",
      );
    } catch (e) {
      setBasisMsg(`没改成：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setFlipping(false);
    }
  };

  // 只提交 smallOnlyPush 这一项（S17）；和合单推送的按钮共用「提交中」的状态，两个不同时翻。
  const flipSmallOnly = async () => {
    if (!data) return;
    const to = !data.config.smallOnlyPush;
    if (!window.confirm(smallOnlyConfirmText(data, to))) return;
    setFlipping(true);
    setSmallMsg(null);
    try {
      const res = await fetch("/api/admin/order-engine", {
        method: "POST",
        headers: { "content-type": "application/json", ...authHeaders(token) },
        body: JSON.stringify({ smallOnlyPush: to }),
      });
      const body = (await res.json()) as Partial<OrderEnginePayload> & {
        error?: string;
      };
      if (!res.ok || !body.status || !body.config) {
        setSmallMsg(`没改成：${body.error ?? `HTTP ${res.status}`}`);
        return;
      }
      setData(body as OrderEnginePayload);
      setSmallMsg(
        to
          ? "已打开，下一轮（4 秒内）起新触发的全小单合单按合单推送发出"
          : "已关掉，下一轮（4 秒内）起新触发的全小单合单首发压着",
      );
    } catch (e) {
      setSmallMsg(`没改成：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setFlipping(false);
    }
  };

  const upd = (patch: Partial<EngineForm>) =>
    setForm((f) => (f ? { ...f, ...patch } : f));

  const view = sectionView(data, error);
  const ready = view.kind === "ready" ? view.data : null;
  const s = ready?.status ?? null;
  const today = s ? s.days[s.days.length - 1].day : "";

  const numField = (
    label: string,
    key: "gapSec" | "maxSpanSec" | "floorUsd",
    hint: string,
  ) => (
    <div>
      <div className="ds-label" style={{ marginBottom: "var(--s-1)" }}>
        {label}
      </div>
      <input
        className="ds-input ds-input--mono"
        style={{ width: "100%" }}
        inputMode="numeric"
        value={form?.[key] ?? ""}
        onChange={(e) => upd({ [key]: e.target.value })}
      />
      <div className="ds-hint" style={{ marginTop: "var(--s-1)" }}>
        {hint}
      </div>
    </div>
  );

  return (
    <>
      <section
        id="order-engine"
        className="ds-card"
        style={{
          padding: "var(--s-5)",
          marginBottom: "var(--s-5)",
          scrollMarginTop: "var(--s-6)",
        }}
      >
        <SectionHead title={engineTitle(s)} hint={engineHint(s)} />
        {view.kind === "loading" && (
          <div className="ds-empty">正在读合单引擎的设置和读数…</div>
        )}
        {view.kind === "error" && (
          <>
            <div
              className="ds-callout ds-callout--error"
              style={{ marginBottom: "var(--s-3)" }}
            >
              加载失败：{view.message}
            </div>
            <div className="ds-empty">读不到合单引擎的设置。</div>
          </>
        )}
        {ready && s && form && (
          <>
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fill, minmax(190px, 1fr))",
                gap: "var(--s-4)",
                marginBottom: "var(--s-4)",
              }}
            >
              <div>
                <div
                  className="ds-label"
                  style={{ marginBottom: "var(--s-1)" }}
                >
                  引擎开关
                </div>
                <Segmented
                  ariaLabel="合单引擎开关"
                  options={ON_OFF}
                  value={form.enabled ? 1 : 0}
                  onChange={(v) => upd({ enabled: v === 1 })}
                />
                <div className="ds-hint" style={{ marginTop: "var(--s-1)" }}>
                  关掉后抓取下限回到原样
                </div>
              </div>
              {numField(
                "间隔 秒",
                "gapSec",
                `相邻两笔不超过它算同一张，默认 ${ready.defaults.gapSec}`,
              )}
              {numField(
                "最长时长 秒",
                "maxSpanSec",
                `从首笔起满它强制收单，默认 ${ready.defaults.maxSpanSec}`,
              )}
              {numField(
                "抓取下限 $",
                "floorUsd",
                `每轮抓这么大以上的成交，默认 ${count(ready.defaults.floorUsd)}`,
              )}
            </div>
            <div className="filter-row">
              <button className="ds-btn" disabled={saving} onClick={save}>
                {saving ? "保存中…" : "保存设置"}
              </button>
              {msg && <span className="ds-hint">{msg}</span>}
            </div>

            <div
              style={{
                marginTop: "var(--s-4)",
                paddingTop: "var(--s-4)",
                borderTop: "1px solid var(--ww-border)",
              }}
            >
              <div className="manage-switch-grid">
                <SwitchBox
                  title="合单推送"
                  badge={ready.config.push === "on" ? "开" : "关"}
                  on={ready.config.push === "on"}
                  state={pushStateText(s)}
                  hint="打开后 Telegram 和 Discord 的大额提醒由合单发，先发后改，加码、撤退、反手发成回复；翻动前会弹出确认框，写明闸门 A 第 1、2 条当前的读数"
                  button={
                    ready.config.push === "on" ? "关掉合单推送" : "打开合单推送"
                  }
                  busy={flipping}
                  onClick={flipPush}
                  msg={pushMsg}
                />
                <SwitchBox
                  title="全小单推送"
                  badge={ready.config.smallOnlyPush ? "开" : "关"}
                  on={ready.config.smallOnlyPush}
                  state={smallOnlyStateText(s)}
                  hint="每笔都低于门槛、合计过了门槛的合单推不推，默认关；打开后按合单推送发出，标题行用 🧩，要合单推送也开着才生效。战绩单独记在「合单校准 · 推送效果」的全小单战绩卡片里。翻动前会弹出确认框，写明闸门 A 第 3 条当前的读数"
                  button={
                    ready.config.smallOnlyPush
                      ? "关掉全小单推送"
                      : "打开全小单推送"
                  }
                  busy={flipping}
                  onClick={flipSmallOnly}
                  msg={smallMsg}
                />
                <SwitchBox
                  title="同事件合并"
                  badge={ready.config.eventMerge ? "开" : "关"}
                  on={ready.config.eventMerge}
                  state={eventMergeStateText(s)}
                  hint="同一钱包 10 秒内在同一事件（不是多结果互斥的事件）里买入的几张首发，Telegram 上合成一条，每个盘口一行，最多 3 张；默认关，要合单推送也开着才生效。翻动前会弹出确认框"
                  button={
                    ready.config.eventMerge
                      ? "关掉同事件合并"
                      : "打开同事件合并"
                  }
                  busy={flipping}
                  onClick={flipEventMerge}
                  msg={mergeMsg}
                />
                <SwitchBox
                  title="主口径"
                  badge={ready.config.mainBasis === "order" ? "合单" : "逐笔"}
                  on={ready.config.mainBasis === "order"}
                  state={mainBasisStateText(s)}
                  hint="已发布的战绩用哪种口径：推送里的钱包战绩行，和三层表里哪一行标主口径。默认逐笔，闸门 B 三条都过再切，随时能切回；对外接口不变。翻动前会弹出确认框，写明闸门 B 当前的读数"
                  button={
                    ready.config.mainBasis === "order" ? "切回逐笔" : "切到合单"
                  }
                  busy={flipping}
                  onClick={flipMainBasis}
                  msg={basisMsg}
                />
                <SwitchBox
                  title="建仓层并进拆单累计"
                  badge={ready.config.buildAccum ? "开" : "关"}
                  on={ready.config.buildAccum}
                  state={buildAccumStateText(s)}
                  hint="拆单累计要不要也看跨小时、跨天的建仓（钱包页「按建仓」那一层）。默认关，等「合单 · 推送效果」的拆单累计评估说有超额再开；并进来的单独标「跨天建仓」，不算进评估，随时能关。翻动前会弹出确认框，写明评估的结论"
                  button={
                    ready.config.buildAccum
                      ? "关掉建仓层并进"
                      : "打开建仓层并进"
                  }
                  busy={flipping}
                  onClick={flipBuildAccum}
                  msg={buildMsg}
                />
              </div>
            </div>

            <p
              style={{
                margin: "var(--s-4) 0 var(--s-3)",
                lineHeight: "var(--lh-snug)",
              }}
            >
              <b>{engineHeadline(s)}</b>
            </p>
            <div className="ds-table-wrap">
              <table className="ds-table ds-table--compact">
                <thead>
                  <tr>
                    <th>看什么</th>
                    <th>读数</th>
                    <th>判定</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>
                      <Stack
                        start
                        lines={[
                          "闸门 A 第 2 条",
                          "影子期的通知覆盖率不低于 90%",
                        ]}
                      />
                    </td>
                    <td data-label="读数">
                      <Stack
                        start
                        lines={[
                          gateReading(s.gate),
                          gateBasis(s.gate, s.rules.gateDays),
                        ]}
                      />
                    </td>
                    <td data-label="判定">
                      <Dot tone={verdictTone(s.gate.verdict)}>
                        {verdictLabel(s.gate.verdict)}
                      </Dot>
                    </td>
                  </tr>
                  <tr>
                    <td>
                      <Stack
                        start
                        lines={["抓取延迟", "近 24 小时进了合单的成交"]}
                      />
                    </td>
                    <td data-label="读数">
                      {lagText(s.lag24h) == null ? (
                        dash
                      ) : (
                        <Stack
                          start
                          lines={[lagText(s.lag24h)!, lagOverText(s.lag24h)!]}
                        />
                      )}
                    </td>
                    <td data-label="判定">
                      {s.lag24h.n === 0 ? (
                        dash
                      ) : lagIsSlow(s.lag24h) ? (
                        <Dot tone="warn">慢，考虑加大宽限</Dot>
                      ) : (
                        <Dot tone="up">宽限够用</Dot>
                      )}
                    </td>
                  </tr>
                  <tr>
                    <td>
                      <Stack
                        start
                        lines={["合单推送", "近 24 小时，按事件的时刻"]}
                      />
                    </td>
                    <td data-label="读数">
                      <Stack start plain lines={pushStatsLines(s.push)} />
                    </td>
                    <td data-label="判定">
                      {pushIdle(s.push) ? (
                        dash
                      ) : pushFailures(s.push) > 0 ? (
                        <Dot tone="warn">
                          失败 {count(pushFailures(s.push))} 条
                        </Dot>
                      ) : (
                        <Dot tone="up">没有失败</Dot>
                      )}
                    </td>
                  </tr>
                  <tr>
                    <td>
                      <Stack
                        start
                        lines={["引擎上一轮", "每 4 秒一轮，骑在提醒循环上"]}
                      />
                    </td>
                    <td data-label="读数">{lastRoundText(s)}</td>
                    <td data-label="判定">{dash}</td>
                  </tr>
                </tbody>
              </table>
            </div>

            <div className="ds-table-wrap" style={{ marginTop: "var(--s-4)" }}>
              <table className="ds-table ds-table--compact">
                <thead>
                  <tr>
                    <th>日期（UTC）</th>
                    <th className="is-right">合单</th>
                    <th className="is-right">新开的链</th>
                    <th className="is-right">全小单</th>
                    <th className="is-right">大额提醒</th>
                    <th className="is-right">通知覆盖率</th>
                    <th className="is-right">抓取延迟</th>
                  </tr>
                </thead>
                <tbody>
                  {[...s.days].reverse().map((d) => {
                    const cov = dayCoverageLines(d);
                    const lag = lagText(d.lag);
                    return (
                      <tr key={d.day}>
                        <td>{dayLabel(d, today)}</td>
                        <td className="is-right" data-label="合单">
                          {count(d.orders)} 张
                        </td>
                        <td className="is-right" data-label="新开的链">
                          {count(d.opens)} 条
                        </td>
                        <td className="is-right" data-label="全小单">
                          {count(d.smallOnly)} 张
                        </td>
                        <td className="is-right" data-label="大额提醒">
                          {d.inPeriod ? `${count(d.ledgerRows)} 行` : dash}
                        </td>
                        <td className="is-right" data-label="通知覆盖率">
                          {cov ? <Stack lines={cov} /> : dash}
                        </td>
                        <td className="is-right" data-label="抓取延迟">
                          {lag ? (
                            <Stack lines={[lag, lagOverText(d.lag)!]} />
                          ) : (
                            dash
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="note-strip">
              合单按触发的那一轮计在那一天；大额提醒、通知覆盖率按成交时间计，只算影子期里的；抓取延迟按成交时间计。「—」是没有读数，不是
              0。
            </div>
          </>
        )}
      </section>

      {s && (
        <section
          className="ds-card"
          style={{ overflow: "hidden", marginBottom: "var(--s-5)" }}
        >
          <Foldable
            storageKey="manageOrderEngineRules"
            title="合单引擎读数的口径（事先定好，不按结果改）"
            summary="影子期怎么算、通知覆盖率的分子分母、闸门 A 第 2 条、抓取延迟"
            flush
          >
            <ol
              style={{
                margin: 0,
                padding: "var(--s-4) var(--s-4) var(--s-4) 2.4em",
                lineHeight: "var(--lh-note)",
              }}
            >
              {s.declarations.map((d) => (
                <li key={d} style={{ marginBottom: "var(--s-2)" }}>
                  {d}
                </li>
              ))}
            </ol>
          </Foldable>
        </section>
      )}
    </>
  );
}

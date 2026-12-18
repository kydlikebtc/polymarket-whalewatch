"use client";

import { useCallback, useEffect, useState } from "react";
import type { LadderChannel } from "../../lib/ladderAlerts";
import type { LadderAlertMeView } from "../api/me/ladder-alerts/route";
import { useLang } from "../i18n";

// 个人页「监控规则」里的「阶梯倒挂提醒」（Y12 / T35，lib/ladderAlerts.ts）：门槛阶梯里出现盘口倒挂、扣掉两边吃单
// 手续费后每股差额超过设的值就通知，同一条阶梯 3 小时内一次。一人一条，付费档可用，站点开关（/manage）默认关。
// 规则存在自己的表里，不进「我的监控规则」列表。

async function call(body?: unknown): Promise<LadderAlertMeView> {
  const r = await fetch(
    "/api/me/ladder-alerts",
    body
      ? {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }
      : { cache: "no-store" },
  );
  const j = await r.json();
  if (!r.ok) {
    throw new Error(typeof j.error === "string" ? j.error : `HTTP ${r.status}`);
  }
  return j as LadderAlertMeView;
}

export function LadderAlertPanel() {
  const { lang } = useLang();
  const zh = lang === "zh";
  const text = (a: string, b: string) => (zh ? a : b);
  const [data, setData] = useState<LadderAlertMeView | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [cents, setCents] = useState(1);
  const [channels, setChannels] = useState<LadderChannel[]>(["inbox"]);

  const apply = (j: LadderAlertMeView) => {
    setData(j);
    if (j.rule) {
      setCents(j.rule.cents);
      setChannels(j.rule.channels);
    } else setCents(j.cents.default);
  };
  const load = useCallback(async () => {
    try {
      apply(await call());
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const act = async (body: unknown, done: string) => {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      apply(await call(body));
      setMessage(done);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  if (!data) return error ? <p className="ds-callout">{error}</p> : null;
  const toggle = <T,>(list: T[], v: T) =>
    list.includes(v) ? list.filter((x) => x !== v) : [...list, v];
  const save = (active: boolean) =>
    void act(
      { action: "save", rule: { cents, channels, active } },
      active
        ? text("提醒已打开", "Alert switched on")
        : text("提醒已关掉", "Alert switched off"),
    );

  return (
    <div className="ds-card service-form" id="ladder-alerts">
      <h3>{text("阶梯倒挂提醒", "Ladder inversion alert")}</h3>
      <p className="ds-hint">
        {text(
          `同一个问题问了几个门槛的事件（「会不会涨到 X」）里，按逻辑更该贵的那格卖一反而低于更该便宜的那格买一，扣掉两边吃单手续费后每股还剩不少于你设的钱，就通知你。每 10 分钟判一次，同一条阶梯 ${data.cooldownSec / 3600} 小时内只通知一次。只看最优价，挂了多少不管；这是行情读数，不是信号，不进战绩。`,
          `In events that ask one question at several thresholds ("will it reach X"), get notified when the rung that should cost more has a best ask below the best bid of a rung that should cost less, and the gap after both taker fees is at least your amount per share. Checked every 10 minutes; at most one alert per ladder every ${data.cooldownSec / 3600} hours. Best prices only, not depth. It is a market reading, not a signal, and does not count toward the record.`,
        )}{" "}
        <a href="/yield#yield-ladders">
          {text("阶梯倒挂表", "Ladder inversions")} →
        </a>
      </p>
      {!data.open ? (
        <p className="ds-callout">
          {text("这项提醒还没开放。", "This alert is not open yet.")}
        </p>
      ) : !data.paid ? (
        <p className="ds-callout">
          {text(
            "阶梯倒挂提醒需要有效会员。",
            "Ladder inversion alerts need an active membership.",
          )}{" "}
          <a href="/me?tab=membership">
            {text("开通会员", "Get membership")} →
          </a>
        </p>
      ) : null}
      <div className="service-grid">
        <label>
          {text("扣费后每股至少（¢）", "At least, per share after fees (¢)")}
          <input
            className="ds-input"
            type="number"
            min={data.cents.min}
            max={data.cents.max}
            step={0.1}
            value={cents}
            onChange={(e) => setCents(Number(e.target.value))}
          />
        </label>
      </div>
      <fieldset>
        <legend>{text("发到哪里", "Send to")}</legend>
        <div className="service-checks">
          {(["inbox", "telegram", "discord"] as const).map((c) => (
            <label key={c}>
              <input
                type="checkbox"
                checked={channels.includes(c)}
                onChange={() => setChannels((l) => toggle(l, c))}
              />{" "}
              {c === "inbox"
                ? text("站内通知", "Inbox")
                : c === "telegram"
                  ? "Telegram"
                  : "Discord"}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="service-links">
        <button
          type="button"
          className="ds-btn ds-btn--primary"
          disabled={busy || !data.open || !data.paid || !channels.length}
          onClick={() => save(true)}
        >
          {data.rule?.active
            ? text("保存设置", "Save")
            : text("打开提醒", "Switch on")}
        </button>
        {data.rule?.active ? (
          <button
            type="button"
            className="ds-btn"
            disabled={busy}
            onClick={() => save(false)}
          >
            {text("关掉提醒", "Switch off")}
          </button>
        ) : null}
        <span className="ds-hint">
          {data.rule?.active
            ? text(
                `开着：扣费后每股 ${data.rule.cents}¢ 以上提醒`,
                `On: alerts at ${data.rule.cents}¢ a share or more after fees`,
              )
            : text("关着", "Off")}
        </span>
      </div>
      {message ? <p className="ds-hint">{message}</p> : null}
      {error ? <p className="ds-callout">{error}</p> : null}
    </div>
  );
}

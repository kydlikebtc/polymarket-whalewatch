"use client";

import { useCallback, useEffect, useState } from "react";
import type { NewMarketChannel } from "../../lib/newMarketAlerts";
import type { NewMarketAlertMeView } from "../api/me/new-market-alerts/route";
import { useLang } from "../i18n";

// 个人页「监控规则」里的「新盘首批大单」提醒（Y13 / T36，lib/newMarketAlerts.ts）：新盘上线 24 小时内出现够门槛的
// 大单就通知，同一个新盘一次。一人一条，付费档可用，站点开关（/manage）默认关。规则存在自己的表里，不进「我的监控规则」列表。

async function call(body?: unknown): Promise<NewMarketAlertMeView> {
  const r = await fetch(
    "/api/me/new-market-alerts",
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
  return j as NewMarketAlertMeView;
}

export function NewMarketAlertPanel() {
  const { lang } = useLang();
  const zh = lang === "zh";
  const text = (a: string, b: string) => (zh ? a : b);
  const [data, setData] = useState<NewMarketAlertMeView | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [minUsd, setMinUsd] = useState(10_000);
  const [channels, setChannels] = useState<NewMarketChannel[]>(["inbox"]);

  const apply = (j: NewMarketAlertMeView) => {
    setData(j);
    if (j.rule) {
      setMinUsd(j.rule.minUsd);
      setChannels(j.rule.channels);
    } else setMinUsd(j.minUsd.default);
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
      { action: "save", rule: { minUsd, channels, active } },
      active
        ? text("提醒已打开", "Alert switched on")
        : text("提醒已关掉", "Alert switched off"),
    );

  return (
    <div className="ds-card service-form" id="new-market-alerts">
      <h3>{text("新盘首批大单提醒", "First big trades on new markets")}</h3>
      <p className="ds-hint">
        {text(
          "新盘上线后 24 小时内，有人打出金额不低于你设的值的大单（本站告警门槛以上的成交），就通知你是哪个新盘、上线多久、谁买了什么。每 5 分钟看一次，同一个新盘只通知一次。新盘来自 Polymarket 的实时推送；这是研究读数，不是信号，不进战绩。",
          "Get notified when someone places a big trade of at least your amount (above this site's alert floor) within 24 hours of a new market going live: which market, how long after launch, who bought what. Checked every 5 minutes; one alert per new market. New markets come from Polymarket's live feed. It is a research reading, not a signal, and does not count toward the record.",
        )}{" "}
        <a href="/new">{text("新盘雷达", "New markets")} →</a>
      </p>
      {!data.open ? (
        <p className="ds-callout">
          {text("这项提醒还没开放。", "This alert is not open yet.")}
        </p>
      ) : !data.paid ? (
        <p className="ds-callout">
          {text(
            "新盘首批大单提醒需要有效会员。",
            "New-market alerts need an active membership.",
          )}{" "}
          <a href="/me?tab=membership">
            {text("开通会员", "Get membership")} →
          </a>
        </p>
      ) : null}
      <div className="service-grid">
        <label>
          {text("单笔至少（美元）", "At least, per trade (USD)")}
          <input
            className="ds-input"
            type="number"
            min={data.minUsd.min}
            max={data.minUsd.max}
            step={1000}
            value={minUsd}
            onChange={(e) => setMinUsd(Number(e.target.value))}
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
                `开着：单笔 $${data.rule.minUsd.toLocaleString("en-US")} 以上提醒`,
                `On: alerts at $${data.rule.minUsd.toLocaleString("en-US")} a trade or more`,
              )
            : text("关着", "Off")}
        </span>
      </div>
      {message ? <p className="ds-hint">{message}</p> : null}
      {error ? <p className="ds-callout">{error}</p> : null}
    </div>
  );
}

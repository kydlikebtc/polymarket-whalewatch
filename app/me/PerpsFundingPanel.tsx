"use client";

import { useCallback, useEffect, useState } from "react";
import type { FundingChannel } from "../../lib/perps/funding";
import type { PerpsFundingMeView } from "../api/me/perps-funding/route";
import { useLang } from "../i18n";

// 个人页「监控规则」里的「永续资金费率提醒」（Y7 / T28，lib/perps/funding.ts）：某个永续品种的
// 每期（每小时）资金费率绝对值过了门槛就通知，同一品种 6 小时内一次。一人一条，付费档可用，
// 站点开关（/manage）默认关。规则存在自己的表里，不进「我的监控规则」列表。

async function call(body?: unknown): Promise<PerpsFundingMeView> {
  const r = await fetch(
    "/api/me/perps-funding",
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
  return j as PerpsFundingMeView;
}

export function PerpsFundingPanel() {
  const { lang } = useLang();
  const zh = lang === "zh";
  const text = (a: string, b: string) => (zh ? a : b);
  const [data, setData] = useState<PerpsFundingMeView | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [pct, setPct] = useState(0.05);
  const [instruments, setInstruments] = useState<string[]>([]);
  const [channels, setChannels] = useState<FundingChannel[]>(["inbox"]);

  const apply = (j: PerpsFundingMeView) => {
    setData(j);
    if (j.rule) {
      setPct(j.rule.pct);
      setInstruments(j.rule.instruments);
      setChannels(j.rule.channels);
    } else setPct(j.pct.default);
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
      { action: "save", rule: { pct, instruments, channels, active } },
      active
        ? text("提醒已打开", "Alert switched on")
        : text("提醒已关掉", "Alert switched off"),
    );
  const tooMany = instruments.length > data.instrumentsMax;

  return (
    <div className="ds-card service-form" id="perps-funding">
      <h3>{text("永续资金费率提醒", "Perps funding-rate alert")}</h3>
      <p className="ds-hint">
        {text(
          `Polymarket 永续合约某个品种的每期资金费率（每小时一期）绝对值过了门槛就通知你：正的是多头付给空头，负的是空头付给多头。每小时整点后判一次，同一个品种 ${data.cooldownSec / 3600} 小时内只通知一次。不选品种就是全部品种，最多选 ${data.instrumentsMax} 个。这是行情读数，不是信号，不进战绩。`,
          `Get notified when a Polymarket perpetual's funding rate per period (one period an hour) passes your threshold either way: positive means longs pay shorts, negative means shorts pay longs. Checked once an hour after the hour; at most one alert per instrument every ${data.cooldownSec / 3600} hours. Leave instruments empty for all of them, or pick up to ${data.instrumentsMax}. It is a market reading, not a signal, and does not count toward the record.`,
        )}{" "}
        <a href="/perps/funding">{text("资金费率看板", "Funding board")} →</a>
      </p>
      {!data.open ? (
        <p className="ds-callout">
          {text("这项提醒还没开放。", "This alert is not open yet.")}
        </p>
      ) : !data.paid ? (
        <p className="ds-callout">
          {text(
            "资金费率提醒需要有效会员。",
            "Funding-rate alerts need an active membership.",
          )}{" "}
          <a href="/me?tab=membership">
            {text("开通会员", "Get membership")} →
          </a>
        </p>
      ) : null}
      <div className="service-grid">
        <label>
          {text(
            "每小时费率超过（%，正负都算）",
            "Hourly rate beyond (%, either sign)",
          )}
          <input
            className="ds-input"
            type="number"
            min={data.pct.min}
            max={data.pct.max}
            step={0.01}
            value={pct}
            onChange={(e) => setPct(Number(e.target.value))}
          />
        </label>
      </div>
      <fieldset>
        <legend>
          {text(
            `品种（已选 ${instruments.length}，不选 = 全部）`,
            `Instruments (${instruments.length} picked, none = all)`,
          )}
        </legend>
        {data.instruments.length === 0 ? (
          <p className="ds-hint">
            {text("还没有永续行情。", "No perpetuals data yet.")}
          </p>
        ) : (
          <div className="service-checks pf-me-instruments">
            {data.instruments.map((i) => (
              <label key={i.slug}>
                <input
                  type="checkbox"
                  checked={instruments.includes(i.slug)}
                  onChange={() => setInstruments((l) => toggle(l, i.slug))}
                />{" "}
                {i.display}
              </label>
            ))}
          </div>
        )}
        {tooMany ? (
          <p className="ds-callout">
            {text(
              `最多选 ${data.instrumentsMax} 个品种。`,
              `Pick at most ${data.instrumentsMax} instruments.`,
            )}
          </p>
        ) : null}
      </fieldset>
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
          disabled={
            busy || !data.open || !data.paid || !channels.length || tooMany
          }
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
                `开着：每小时超过 ±${data.rule.pct}% 提醒`,
                `On: alerts beyond ±${data.rule.pct}% an hour`,
              )
            : text("关着", "Off")}
        </span>
      </div>
      {message ? <p className="ds-hint">{message}</p> : null}
      {error ? <p className="ds-callout">{error}</p> : null}
    </div>
  );
}

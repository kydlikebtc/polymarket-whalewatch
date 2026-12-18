"use client";

import { useCallback, useEffect, useState } from "react";
import type { PerpsEventType } from "../../lib/perps/events";
import type { WhaleChannel } from "../../lib/perps/whaleAlerts";
import type { PerpsWhaleMeView } from "../api/me/perps-whale/route";
import { useLang } from "../i18n";

// 个人页「监控规则」里的「永续大户动作提醒」（Y8 / T30，lib/perps/whaleAlerts.ts）：永续大户开仓、加仓、
// 减仓、平仓、反手时通知，可以设最低名义价值、品种、方向、动作。一人一条，付费档可用，站点开关（/manage）
// 默认关。规则存在自己的表里，不进「我的监控规则」列表。

const TYPES: { id: PerpsEventType; zh: string; en: string }[] = [
  { id: "open", zh: "开仓", en: "Open" },
  { id: "add", zh: "加仓", en: "Add" },
  { id: "reduce", zh: "减仓", en: "Trim" },
  { id: "close", zh: "平仓", en: "Close" },
  { id: "flip", zh: "反手", en: "Flip" },
];

async function call(body?: unknown): Promise<PerpsWhaleMeView> {
  const r = await fetch(
    "/api/me/perps-whale",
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
  return j as PerpsWhaleMeView;
}

export function PerpsWhalePanel() {
  const { lang } = useLang();
  const zh = lang === "zh";
  const text = (a: string, b: string) => (zh ? a : b);
  const [data, setData] = useState<PerpsWhaleMeView | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [minUsd, setMinUsd] = useState(250_000);
  const [instruments, setInstruments] = useState<string[]>([]);
  const [sides, setSides] = useState<("long" | "short")[]>([]);
  const [types, setTypes] = useState<PerpsEventType[]>(TYPES.map((t) => t.id));
  const [channels, setChannels] = useState<WhaleChannel[]>(["inbox"]);

  const apply = (j: PerpsWhaleMeView) => {
    setData(j);
    if (j.rule) {
      setMinUsd(j.rule.minUsd);
      setInstruments(j.rule.instruments);
      setSides(j.rule.sides);
      setTypes(j.rule.types);
      setChannels(j.rule.channels);
    } else setMinUsd(j.usd.default);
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
      {
        action: "save",
        rule: { minUsd, instruments, sides, types, channels, active },
      },
      active
        ? text("提醒已打开", "Alert switched on")
        : text("提醒已关掉", "Alert switched off"),
    );
  const tooMany = instruments.length > data.instrumentsMax;
  const usdText = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;

  return (
    <div className="ds-card service-form" id="perps-whale">
      <h3>{text("永续大户动作提醒", "Perps whale-move alert")}</h3>
      <p className="ds-hint">
        {text(
          `Polymarket 永续合约的大户开仓、加仓、减仓、平仓、反手时通知你。动作是本站每 5 分钟比两轮大户仓位（每个品种前 1,000 仓）比出来的；榜没读全时开仓、平仓只认 ${usdText(data.usd.min)} 以上、离榜尾够远的。每 5 分钟最多 ${data.perPass} 条，名义价值大的先。不选品种就是全部品种，最多选 ${data.instrumentsMax} 个。这是行情读数，不是信号，不进战绩。`,
          `Get notified when a big Polymarket perpetuals account opens, adds to, trims, closes or flips a position. Moves come from comparing two rounds of the top positions (the top 1,000 per instrument) every 5 minutes; while a list is cut off, opens and closes count only from ${usdText(data.usd.min)} and clear of its tail. At most ${data.perPass} alerts every 5 minutes, largest first. Leave instruments empty for all of them, or pick up to ${data.instrumentsMax}. It is a market reading, not a signal, and does not count toward the record.`,
        )}{" "}
        <a href="/perps/flow">{text("大户开平仓流", "Whale flow")} →</a>
      </p>
      {!data.open ? (
        <p className="ds-callout">
          {text("这项提醒还没开放。", "This alert is not open yet.")}
        </p>
      ) : !data.paid ? (
        <p className="ds-callout">
          {text(
            "永续大户动作提醒需要有效会员。",
            "Perps whale-move alerts need an active membership.",
          )}{" "}
          <a href="/me?tab=membership">
            {text("开通会员", "Get membership")} →
          </a>
        </p>
      ) : null}
      <div className="service-grid">
        <label>
          {text("名义价值至少（美元）", "Notional at least (USD)")}
          <input
            className="ds-input"
            type="number"
            min={data.usd.min}
            max={data.usd.max}
            step={50_000}
            value={minUsd}
            onChange={(e) => setMinUsd(Number(e.target.value))}
          />
        </label>
      </div>
      <fieldset>
        <legend>{text("动作", "Moves")}</legend>
        <div className="service-checks">
          {TYPES.map((t) => (
            <label key={t.id}>
              <input
                type="checkbox"
                checked={types.includes(t.id)}
                onChange={() => setTypes((l) => toggle(l, t.id))}
              />{" "}
              {zh ? t.zh : t.en}
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend>{text("方向（不选 = 多空都要）", "Side (none = both)")}</legend>
        <div className="service-checks">
          {(["long", "short"] as const).map((s) => (
            <label key={s}>
              <input
                type="checkbox"
                checked={sides.includes(s)}
                onChange={() => setSides((l) => toggle(l, s))}
              />{" "}
              {s === "long" ? text("多头", "Long") : text("空头", "Short")}
            </label>
          ))}
        </div>
      </fieldset>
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
            busy ||
            !data.open ||
            !data.paid ||
            !channels.length ||
            !types.length ||
            tooMany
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
                `开着：名义价值 ${usdText(data.rule.minUsd)} 以上提醒`,
                `On: alerts from ${usdText(data.rule.minUsd)} notional`,
              )
            : text("关着", "Off")}
        </span>
      </div>
      {message ? <p className="ds-hint">{message}</p> : null}
      {error ? <p className="ds-callout">{error}</p> : null}
    </div>
  );
}

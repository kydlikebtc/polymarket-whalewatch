"use client";

import { useCallback, useEffect, useState } from "react";
import type { LiqChannel } from "../../lib/perps/liqAlerts";
import type { PerpsLiqMeView } from "../api/me/perps-liq/route";
import { useLang } from "../i18n";

// 个人页「监控规则」里的「永续爆仓提醒」（Z7，lib/perps/liqAlerts.ts）：上游标出的爆仓连成一串、合计达到自己设的
// 金额时通知，可以选品种、被强平的一方、渠道。一人一条，付费档可用，站点开关（/manage）默认关。规则存在自己的
// 表里，不进「我的监控规则」列表。

async function call(body?: unknown): Promise<PerpsLiqMeView> {
  const r = await fetch(
    "/api/me/perps-liq",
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
  return j as PerpsLiqMeView;
}

export function PerpsLiqPanel() {
  const { lang } = useLang();
  const zh = lang === "zh";
  const text = (a: string, b: string) => (zh ? a : b);
  const [data, setData] = useState<PerpsLiqMeView | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [minUsd, setMinUsd] = useState(250_000);
  const [instruments, setInstruments] = useState<string[]>([]);
  const [sides, setSides] = useState<("long" | "short")[]>([]);
  const [channels, setChannels] = useState<LiqChannel[]>(["inbox"]);

  const apply = (j: PerpsLiqMeView) => {
    setData(j);
    if (j.rule) {
      setMinUsd(j.rule.minUsd);
      setInstruments(j.rule.instruments);
      setSides(j.rule.sides);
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
        rule: { minUsd, instruments, sides, channels, active },
      },
      active
        ? text("提醒已打开", "Alert switched on")
        : text("提醒已关掉", "Alert switched off"),
    );
  const tooMany = instruments.length > data.instrumentsMax;
  const usdText = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;

  return (
    <div className="ds-card service-form" id="perps-liq">
      <h3>{text("永续爆仓提醒", "Perps liquidation alert")}</h3>
      <p className="ds-hint">
        {text(
          `Polymarket 永续合约有人被强平时通知你。数来自公开成交流水里上游标出的爆仓（只有保险基金接管的那部分，是下限）：同一品种、同一方向前后相隔 60 秒以内的连成一串，一串合计达到你设的金额就提醒，同一品种同一方向 15 分钟最多一条。成交额最大的几个品种每 2 分钟读一次，其余每 10 分钟，提醒里写成交时刻。每轮最多 ${data.perPass} 条，合计大的先。不选品种就是全部品种，最多选 ${data.instrumentsMax} 个。这是行情读数，不是信号，不进战绩。`,
          `Get notified when positions on Polymarket perpetuals are liquidated. It counts the liquidations Polymarket flags on its public trade tape (only the part the insurance fund takes over, so a lower bound): liquidations on one instrument and side less than 60 seconds apart form one run, and you are alerted when a run adds up to your amount, at most once every 15 minutes per instrument and side. The busiest instruments are read every 2 minutes and the rest every 10; each alert gives the trade times. At most ${data.perPass} alerts per round, largest first. Leave instruments empty for all of them, or pick up to ${data.instrumentsMax}. It is a market reading, not a signal, and does not count toward the record.`,
        )}{" "}
        <a href="/perps/liquidations">
          {text("永续爆仓", "Perps liquidations")} →
        </a>
      </p>
      {!data.open ? (
        <p className="ds-callout">
          {text("这项提醒还没开放。", "This alert is not open yet.")}
        </p>
      ) : !data.paid ? (
        <p className="ds-callout">
          {text(
            "永续爆仓提醒需要有效会员。",
            "Perps liquidation alerts need an active membership.",
          )}{" "}
          <a href="/me?tab=membership">
            {text("开通会员", "Get membership")} →
          </a>
        </p>
      ) : null}
      <div className="service-grid">
        <label>
          {text("一串合计至少（美元）", "Run total at least (USD)")}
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
        <legend>
          {text(
            "被强平的一方（不选 = 多空都要）",
            "Side liquidated (none = both)",
          )}
        </legend>
        <div className="service-checks">
          {(["long", "short"] as const).map((s) => (
            <label key={s}>
              <input
                type="checkbox"
                checked={sides.includes(s)}
                onChange={() => setSides((l) => toggle(l, s))}
              />{" "}
              {s === "long" ? text("多头", "Longs") : text("空头", "Shorts")}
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
                `开着：一串 ${usdText(data.rule.minUsd)} 以上提醒`,
                `On: alerts from ${usdText(data.rule.minUsd)} per run`,
              )
            : text("关着", "Off")}
        </span>
      </div>
      {message ? <p className="ds-hint">{message}</p> : null}
      {error ? <p className="ds-callout">{error}</p> : null}
    </div>
  );
}

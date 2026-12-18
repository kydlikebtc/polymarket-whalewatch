"use client";

import { useCallback, useEffect, useState } from "react";
import type { HolderCommentChannel } from "../../lib/holderCommentAlerts";
import type { HolderCommentAlertMeView } from "../api/me/holder-comment-alerts/route";
import { useLang } from "../i18n";

// 个人页「监控规则」里的「持仓者发言」提醒（Y15 / T37，lib/holderCommentAlerts.ts）：本站从 Polymarket 评论区读到的
// 发言里，作者持仓够门槛（或只看聪明钱）就通知。一人一条，付费档可用，站点开关（/manage）默认关。规则存在自己的表里，
// 不进「我的监控规则」列表。

async function call(body?: unknown): Promise<HolderCommentAlertMeView> {
  const r = await fetch(
    "/api/me/holder-comment-alerts",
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
  return j as HolderCommentAlertMeView;
}

export function HolderCommentAlertPanel() {
  const { lang } = useLang();
  const zh = lang === "zh";
  const text = (a: string, b: string) => (zh ? a : b);
  const [data, setData] = useState<HolderCommentAlertMeView | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [minUsd, setMinUsd] = useState(10_000);
  const [smartOnly, setSmartOnly] = useState(false);
  const [channels, setChannels] = useState<HolderCommentChannel[]>(["inbox"]);

  const apply = (j: HolderCommentAlertMeView) => {
    setData(j);
    if (j.rule) {
      setMinUsd(j.rule.minUsd);
      setSmartOnly(j.rule.smartOnly);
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
      { action: "save", rule: { minUsd, smartOnly, channels, active } },
      active
        ? text("提醒已打开", "Alert switched on")
        : text("提醒已关掉", "Alert switched off"),
    );

  return (
    <div className="ds-card service-form" id="holder-comment-alerts">
      <h3>{text("持仓者发言提醒", "Holder comment alerts")}</h3>
      <p className="ds-hint">
        {text(
          "本站每小时读一次热门市场的 Polymarket 评论区。作者在那个市场的持仓不低于你设的值（或者你选了只看聪明钱、作者在聪明钱池里），就把这条发言转给你，引用原文（纯文本，去掉链接）。每 10 分钟看一次新存下的。评论是第三方写的，不代表本站观点；这是研究读数，不是信号，不进战绩。",
          "This site reads the Polymarket comment section of the busiest markets every hour. When the author holds at least your amount in that market (or, if you pick smart money only, is in the smart-money pool), the comment is forwarded to you, quoted as plain text with links removed. New comments are checked every 10 minutes. Comments are written by third parties and are not this site's views. It is a research reading, not a signal, and does not count toward the record.",
        )}{" "}
        <a href="/voices">{text("持仓者发言", "Holder comments")} →</a>
      </p>
      {!data.open ? (
        <p className="ds-callout">
          {text("这项提醒还没开放。", "This alert is not open yet.")}
        </p>
      ) : !data.paid ? (
        <p className="ds-callout">
          {text(
            "持仓者发言提醒需要有效会员。",
            "Holder comment alerts need an active membership.",
          )}{" "}
          <a href="/me?tab=membership">
            {text("开通会员", "Get membership")} →
          </a>
        </p>
      ) : null}
      <div className="service-grid">
        <label>
          {text("作者持仓至少（美元）", "Author holds at least (USD)")}
          <input
            className="ds-input"
            type="number"
            min={data.minUsd.min}
            max={data.minUsd.max}
            step={1000}
            value={minUsd}
            disabled={smartOnly}
            onChange={(e) => setMinUsd(Number(e.target.value))}
          />
        </label>
        <label>
          <input
            type="checkbox"
            checked={smartOnly}
            onChange={(e) => setSmartOnly(e.target.checked)}
          />{" "}
          {text("只看聪明钱（不看持仓）", "Smart money only (any position)")}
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
            ? data.rule.smartOnly
              ? text("开着：只看聪明钱", "On: smart money only")
              : text(
                  `开着：作者持仓 $${data.rule.minUsd.toLocaleString("en-US")} 以上提醒`,
                  `On: authors holding $${data.rule.minUsd.toLocaleString("en-US")} or more`,
                )
            : text("关着", "Off")}
        </span>
      </div>
      {message ? <p className="ds-hint">{message}</p> : null}
      {error ? <p className="ds-callout">{error}</p> : null}
    </div>
  );
}

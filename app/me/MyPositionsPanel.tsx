"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import type {
  ExitChannel,
  PositionExitRule,
  WalletCheck,
} from "../../lib/myPositions";
import { usdShort } from "../format";
import { useLang } from "../i18n";
import {
  costCell,
  endsCell,
  flowCell,
  holdCell,
  mySideCell,
  riskCell,
  smartCell,
  walletError,
} from "./myPositionsView";

// 个人页「我的持仓」(Y16 / T15):贴上钱包地址(每人 3 个),每个持仓旁边列出现在的读数;下面是「聪明钱减仓」
// 提醒的设置。只读公开数据,不要求签名;只陈述读数,不写「该卖了」。

interface ExitView {
  open: boolean;
  paid: boolean;
  rule: PositionExitRule | null;
  queue: { address: string; position: number; queued: boolean }[];
  cap: number;
  pct: { default: number; min: number; max: number };
  floorUsd: number;
}
interface Payload {
  wallets: WalletCheck[];
  limit: number;
  exit: ExitView;
}

async function call<T>(body?: unknown): Promise<T> {
  const r = await fetch(
    "/api/me/positions",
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
  return j as T;
}

const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

export function MyPositionsPanel() {
  const { lang } = useLang();
  const zh = lang === "zh";
  const L = zh ? "zh" : "en";
  const text = (a: string, b: string) => (zh ? a : b);
  const [data, setData] = useState<Payload | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [address, setAddress] = useState("");
  const [label, setLabel] = useState("");
  const [pct, setPct] = useState(30);
  const [channels, setChannels] = useState<ExitChannel[]>(["inbox"]);

  const load = useCallback(async () => {
    try {
      const j = await call<Payload>();
      setData(j);
      setError("");
      if (j.exit.rule) {
        setPct(j.exit.rule.pct);
        setChannels(j.exit.rule.channels);
      } else setPct(j.exit.pct.default);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const act = async (fn: () => Promise<unknown>, done?: string) => {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await fn();
      await load();
      if (done) setMessage(done);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const addWallet = (e: FormEvent) => {
    e.preventDefault();
    void act(
      async () => {
        await call({ action: "addWallet", address, label });
        setAddress("");
        setLabel("");
      },
      text("钱包已加上", "Wallet added"),
    );
  };
  const toggleChannel = (c: ExitChannel) =>
    setChannels((cs) =>
      cs.includes(c) ? cs.filter((x) => x !== c) : [...cs, c],
    );
  const saveExit = (active: boolean) =>
    void act(
      () => call({ action: "saveExit", rule: { pct, channels, active } }),
      active
        ? text("提醒已打开", "Alert switched on")
        : text("提醒已关掉", "Alert switched off"),
    );

  const exit = data?.exit;
  const full = !!data && data.wallets.length >= data.limit;

  return (
    <section
      style={{
        display: "grid",
        gridTemplateColumns: "minmax(0, 1fr)",
        gap: "var(--s-4)",
      }}
      aria-label={text("我的持仓", "My positions")}
    >
      {error ? (
        <div className="ds-callout ds-callout--warn" role="alert">
          {error}
        </div>
      ) : null}
      {message ? (
        <div className="ds-callout" role="status">
          {message}
        </div>
      ) : null}
      <div className="ds-callout">
        {text(
          "任何人都能查看任何地址的公开持仓。这里只读 Polymarket 的公开数据，不要求签名，也不能替你下单。每个持仓旁边只陈述读数，不是买卖建议。",
          "Anyone can look up the public positions of any address. This page reads only Polymarket's public data, asks for no signature and cannot trade for you. The readings beside each position are statements, not advice.",
        )}
      </div>

      <form className="ds-card service-form" onSubmit={addWallet}>
        <h3>
          {text(
            `我的钱包（${data?.wallets.length ?? 0} / ${data?.limit ?? 3}）`,
            `My wallets (${data?.wallets.length ?? 0} / ${data?.limit ?? 3})`,
          )}
        </h3>
        <div className="service-grid">
          <label>
            {text("钱包地址", "Wallet address")}
            <input
              className="ds-input ds-input--mono"
              required
              placeholder="0x…"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              autoComplete="off"
              spellCheck={false}
            />
          </label>
          <label>
            {text("备注（可留空）", "Label (optional)")}
            <input
              className="ds-input"
              maxLength={30}
              value={label}
              onChange={(e) => setLabel(e.target.value)}
            />
          </label>
        </div>
        <div className="service-links">
          <button
            className="ds-btn ds-btn--primary"
            disabled={busy || full || !address.trim()}
          >
            {text("加上", "Add")}
          </button>
          {full ? (
            <span className="ds-hint">
              {text(
                "已经 3 个了，先删掉一个。",
                "Three already; remove one first.",
              )}
            </span>
          ) : null}
        </div>
      </form>

      {!data && !error ? (
        <div className="ds-empty">
          {text("正在读取持仓…", "Reading positions…")}
        </div>
      ) : null}
      {data && !data.wallets.length ? (
        <div className="ds-empty">
          {text(
            "还没有钱包。贴上你在 Polymarket 用的地址，就能看到每个持仓现在的处境。",
            "No wallets yet. Paste the address you use on Polymarket to see where each position stands.",
          )}
        </div>
      ) : null}

      {data?.wallets.map((w) => {
        const err = walletError(w.error, L);
        const q = exit?.queue.find((x) => x.address === w.address);
        return (
          <div
            className="ds-card"
            style={{ padding: "var(--s-4)" }}
            key={w.address}
          >
            <div
              className="service-row"
              style={{ borderTop: 0, paddingTop: 0 }}
            >
              <div style={{ minWidth: 0 }}>
                <strong>{w.label ?? short(w.address)}</strong>{" "}
                <a className="ds-hint" href={`/wallet/${w.address}`}>
                  {short(w.address)}
                </a>
                <p className="ds-hint">
                  {w.fetchedAt
                    ? text(
                        `持仓读于 ${new Date(w.fetchedAt * 1000).toLocaleTimeString("zh-CN", { hour12: false })}，10 分钟内不重读`,
                        `Positions read at ${new Date(w.fetchedAt * 1000).toLocaleTimeString("en-US", { hour12: false })}; cached for 10 minutes`,
                      )
                    : ""}
                  {w.truncated
                    ? text(
                        "；只列了市值最大的 200 个",
                        "; only the 200 largest are listed",
                      )
                    : ""}
                  {q?.queued
                    ? text(
                        `；减仓提醒排在第 ${q.position} 个，每小时只读前 ${exit?.cap} 个，在排队`,
                        `; for alerts this wallet is number ${q.position} in line and only the first ${exit?.cap} are read each hour`,
                      )
                    : ""}
                </p>
              </div>
              <div className="service-links">
                <button
                  type="button"
                  className="ds-btn ds-btn--sm"
                  disabled={busy}
                  onClick={() =>
                    void act(() =>
                      call({ action: "removeWallet", address: w.address }),
                    )
                  }
                >
                  {text("删除", "Remove")}
                </button>
              </div>
            </div>
            {err ? <p className="ds-callout ds-callout--warn">{err}</p> : null}
            {!err && !w.positions.length ? (
              <p className="ds-empty">
                {text(
                  "这个钱包现在没有未结算的持仓。",
                  "This wallet holds no open positions right now.",
                )}
              </p>
            ) : null}
            {w.positions.length ? (
              <div className="ds-table-wrap">
                <table className="ds-table ds-table--compact my-positions-table">
                  <thead>
                    <tr>
                      <th>{text("市场", "Market")}</th>
                      <th className="is-right">{text("市值", "Value")}</th>
                      <th>{text("聪明钱押哪边", "Smart money")}</th>
                      <th>{text("你这边的聪明钱", "Smart on your side")}</th>
                      <th>{text("7 天大单净流向", "7d large-fill net")}</th>
                      <th>{text("持有人成本", "Holder cost")}</th>
                      <th>{text("结算风险", "Settlement risk")}</th>
                      <th>{text("离结束", "Ends in")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {w.positions.map((p) => (
                      <tr key={`${p.conditionId}:${p.outcome}`}>
                        <td>
                          {p.conditionId ? (
                            <a href={`/market/${p.conditionId}`}>{p.title}</a>
                          ) : (
                            p.title
                          )}
                          <div className="ds-hint">{holdCell(p, L)}</div>
                        </td>
                        <td
                          className="is-right num"
                          data-label={text("市值", "Value")}
                        >
                          {usdShort(p.valueUsd)}
                          <div className="ds-hint">
                            {p.cashPnl >= 0 ? "+" : ""}
                            {usdShort(p.cashPnl)}
                          </div>
                        </td>
                        <td data-label={text("聪明钱押哪边", "Smart money")}>
                          {smartCell(p, L)}
                        </td>
                        <td
                          data-label={text(
                            "你这边的聪明钱",
                            "Smart on your side",
                          )}
                        >
                          {mySideCell(p, L)}
                        </td>
                        <td
                          data-label={text(
                            "7 天大单净流向",
                            "7d large-fill net",
                          )}
                        >
                          {flowCell(p, L)}
                        </td>
                        <td data-label={text("持有人成本", "Holder cost")}>
                          {costCell(p, L)}
                        </td>
                        <td data-label={text("结算风险", "Settlement risk")}>
                          {riskCell(p, L)}
                        </td>
                        <td data-label={text("离结束", "Ends in")}>
                          {endsCell(p, L)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
          </div>
        );
      })}

      {data?.wallets.some((w) => w.positions.length) ? (
        <p className="ds-hint">
          {text(
            "「你这边的聪明钱」是聪明钱池子在你持有那一边的份额 24 小时的变化，24 小时前按记下的 ≥ $1k 变动倒推；「7 天大单净流向」是单笔 ≥ $10k 的主动成交里押你这一边的减去押另一边的；「持有人成本」只给市值最大的 5 个持仓读 Polymarket 的前 100 名持有人；结算风险分公开以后才有。「—」是没有读数，不是 0。",
            "“Smart on your side” is the 24h change in the smart-money pool's shares on the side you hold, with the earlier figure rebuilt from recorded moves of $1k or more. “7d large-fill net” is taker fills of $10k or more toward your side minus toward the other. “Holder cost” reads Polymarket's top 100 holders for your five largest positions only. Settlement risk appears once it is public. “—” means no reading, not zero.",
          )}
        </p>
      ) : null}

      {exit ? (
        <div className="ds-card service-form">
          <h3>{text("聪明钱减仓提醒", "Smart-money exit alert")}</h3>
          <p className="ds-hint">
            {text(
              `你持有的市场里，聪明钱在你那一边的持仓 24 小时少了超过设定比例就通知你（那一边 24 小时前至少 $${exit.floorUsd.toLocaleString("en-US")}）。开了以后你的钱包每小时读一次持仓；全站每小时最多读 ${exit.cap} 个钱包，超出的按开提醒的先后排队。同一个市场的同一边一天最多提醒一次。`,
              `Get notified when smart money's position on the side you hold drops by more than your threshold within 24 hours (that side must have held at least $${exit.floorUsd.toLocaleString("en-US")} a day earlier). Once on, your wallets are read every hour; the site reads at most ${exit.cap} wallets an hour, and the rest wait in the order alerts were switched on. At most one alert per market side per day.`,
            )}
          </p>
          {!exit.open ? (
            <p className="ds-callout">
              {text("这项提醒还没开放。", "This alert is not open yet.")}
            </p>
          ) : !exit.paid ? (
            <p className="ds-callout">
              {text(
                "聪明钱减仓提醒需要有效会员。",
                "Smart-money exit alerts need an active membership.",
              )}{" "}
              <a href="/me?tab=membership">
                {text("开通会员", "Get membership")} →
              </a>
            </p>
          ) : null}
          <div className="service-grid">
            <label>
              {text("少了多少才提醒（%）", "Drop that triggers an alert (%)")}
              <input
                className="ds-input"
                type="number"
                min={exit.pct.min}
                max={exit.pct.max}
                step={5}
                value={pct}
                onChange={(e) => setPct(Number(e.target.value))}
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
                    onChange={() => toggleChannel(c)}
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
                !exit.open ||
                !exit.paid ||
                !channels.length ||
                !data?.wallets.length
              }
              onClick={() => saveExit(true)}
            >
              {exit.rule?.active
                ? text("保存设置", "Save")
                : text("打开提醒", "Switch on")}
            </button>
            {exit.rule?.active ? (
              <button
                type="button"
                className="ds-btn"
                disabled={busy}
                onClick={() => saveExit(false)}
              >
                {text("关掉提醒", "Switch off")}
              </button>
            ) : null}
            <span className="ds-hint">
              {exit.rule?.active
                ? text(
                    `开着：少了 ${exit.rule.pct}% 提醒`,
                    `On: alerts at a ${exit.rule.pct}% drop`,
                  )
                : text("关着", "Off")}
            </span>
          </div>
        </div>
      ) : null}
    </section>
  );
}

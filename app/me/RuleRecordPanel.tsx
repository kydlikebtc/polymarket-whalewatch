"use client";

import { useEffect, useState } from "react";
import type {
  RecordCell,
  RuleRecord,
  RuleRecordRow,
} from "../../lib/ruleRecord";
import { centsChange, signedUsdShort, usdShort } from "../format";
import { useLang } from "../i18n";

// 个人页「监控规则」里的「我的提醒战绩（近 30 天）」（Z9，lib/ruleRecord.ts）：每条规则一行，推了多少条、
// 推后 1 小时 / 24 小时价格往提醒方向走了多少、已结算的胜率、按规则里的单注跟到结算的盈亏。一条规则都没有时
// 整块不出。

export function RuleRecordPanel() {
  const { lang } = useLang();
  const zh = lang === "zh";
  const text = (a: string, b: string) => (zh ? a : b);
  const [data, setData] = useState<RuleRecord | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const r = await fetch("/api/me/rule-record", { cache: "no-store" });
        const j = await r.json();
        if (!r.ok)
          throw new Error(
            typeof j.error === "string" ? j.error : `HTTP ${r.status}`,
          );
        if (live) setData(j as RuleRecord);
      } catch (e) {
        if (live) setError(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      live = false;
    };
  }, []);

  if (error) return <p className="ds-callout">{error}</p>;
  if (!data || !data.rows.length) return null;

  const day = (sec: number) =>
    new Date(sec * 1000).toLocaleDateString(zh ? "zh-CN" : "en-US", {
      month: "short",
      day: "numeric",
    });
  const windowStart = data.asOf - data.days * 86_400;
  const thin = (c: RecordCell) => (
    <span className="muted">
      {text(`样本不足（${c.n} 条）`, `Too few (${c.n})`)}
    </span>
  );
  const move = (c: RecordCell) =>
    c.value == null ? (
      thin(c)
    ) : (
      <span className="cell-stack">
        <span className={c.value > 0 ? "up" : c.value < 0 ? "down" : ""}>
          {centsChange(c.value / 100)}
        </span>
        <span className="ds-hint">{text(`${c.n} 条`, `n = ${c.n}`)}</span>
      </span>
    );
  const win = (c: RecordCell) =>
    c.value == null ? (
      thin(c)
    ) : (
      <span className="cell-stack">
        <span>{`${Math.round(c.value * 100)}%`}</span>
        <span className="ds-hint">{text(`${c.n} 条`, `n = ${c.n}`)}</span>
      </span>
    );
  const follow = (r: RuleRecordRow) =>
    r.follow == null || r.stakeUsd == null ? (
      <span className="muted">{text("没设单注", "No stake set")}</span>
    ) : r.follow.value == null ? (
      thin(r.follow)
    ) : (
      <span className="cell-stack">
        <span
          className={
            r.follow.value > 0 ? "up" : r.follow.value < 0 ? "down" : ""
          }
        >
          {signedUsdShort(r.follow.value)}
        </span>
        <span className="ds-hint">
          {text(
            `单注 ${usdShort(r.stakeUsd)} · ${r.follow.n} 条`,
            `${usdShort(r.stakeUsd)} stake · n = ${r.follow.n}`,
          )}
        </span>
      </span>
    );
  const L = {
    pushes: text("推送", "Pushed"),
    h1: text("推后 1 小时", "1h later"),
    h24: text("推后 24 小时", "24h later"),
    win: text("已结算胜率", "Settled win rate"),
    follow: text("按单注跟单", "Following at your stake"),
    prices: text("价格读数", "Price readings"),
  };

  return (
    <div className="ds-card service-form" id="rule-record">
      <h3>
        {text(
          `我的提醒战绩（近 ${data.days} 天）`,
          `My alert record (last ${data.days} days)`,
        )}
      </h3>
      <p className="ds-hint">
        {text(
          `按你现在的每条规则，把收件箱里近 ${data.days} 天的通知重新对一遍（通知不记是哪条规则命中的；规则一保存就从那一刻重新算）。推送条数每一类都算；价格读数只有大额成交、聪明钱共识、同批新钱包三类有：推后 1 小时、24 小时价格往提醒方向走了多少（买入是涨、卖出是跌，美分，取中位数），已结算的赢了几成（平局不算），以及按规则里填的单注在提醒价跟进、拿到结算的盈亏（不算手续费和滑点）。按合单的一条链只算一次，共识升档重推只算最早那条。每一格少于 ${data.minN} 条不给读数。这是你自己规则的回看，不是信号战绩。`,
          `Each of your current rules is matched again against the last ${data.days} days of your inbox (a notification does not record which rule matched it, and saving a rule restarts its count). Pushes count every kind; price readings exist only for large trades, smart consensus and new wallet cohorts: how far the price moved in the alert's direction 1 hour and 24 hours later (up for a buy, down for a sell, in cents, median), the share of settled alerts that won (draws left out), and the P&L of following each alert at its price with the stake set on the rule, held to settlement (fees and slippage left out). An order chain counts once and a consensus that grows counts its first alert only. A cell with fewer than ${data.minN} samples shows no reading. This looks back at your own rules; it is not the signal record.`,
        )}{" "}
        <a href="/record">{text("信号战绩", "Signal record")} →</a>
      </p>
      {data.capped ? (
        <p className="ds-hint">
          {text(
            "通知太多，只看了最近的 5,000 条。",
            "Too many notifications: only the latest 5,000 were read.",
          )}
        </p>
      ) : null}
      <div className="ds-table-wrap">
        <table className="ds-table ds-table--compact rule-record-table">
          <thead>
            <tr>
              <th>{text("规则", "Rule")}</th>
              <th className="is-right">{L.pushes}</th>
              <th className="is-right">{L.h1}</th>
              <th className="is-right">{L.h24}</th>
              <th className="is-right">{L.win}</th>
              <th className="is-right">{L.follow}</th>
            </tr>
          </thead>
          <tbody>
            {data.rows.map((r) => (
              <tr key={r.id}>
                <td>
                  <strong>{r.name}</strong>
                  <div className="ds-hint">
                    {[
                      r.from > windowStart
                        ? text(
                            `自 ${day(r.from)} 保存起`,
                            `since saved ${day(r.from)}`,
                          )
                        : null,
                      r.active ? null : text("已停用", "paused"),
                    ]
                      .filter(Boolean)
                      .join(" · ") ||
                      text(`近 ${data.days} 天`, `last ${data.days} days`)}
                  </div>
                </td>
                <td className="is-right num" data-label={L.pushes}>
                  {r.pushes.toLocaleString("en-US")}
                </td>
                {r.graded ? (
                  <>
                    <td className="is-right num" data-label={L.h1}>
                      {move(r.move1h)}
                    </td>
                    <td className="is-right num" data-label={L.h24}>
                      {move(r.move24h)}
                    </td>
                    <td className="is-right num" data-label={L.win}>
                      {win(r.win)}
                    </td>
                    <td className="is-right num" data-label={L.follow}>
                      {follow(r)}
                    </td>
                  </>
                ) : (
                  <td className="is-right" colSpan={4} data-label={L.prices}>
                    <span className="muted">
                      {text(
                        "这类提醒没有价格读数",
                        "No price readings for these kinds",
                      )}
                    </span>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

"use client";

// /record 的「提醒延迟」（Y25，T8）：最近 7 天从成交到提醒发出的中位数和 90 分位，按名单外大额、聪明钱、
// 合单三类分开；有意延后的 Discord 频道单独一行，不混进实时出口。自己单独取数（/api/record/latency），失败
// 只影响这一块。数从 lib/alertLatency.ts 来。

import { useEffect, useState } from "react";
import type { LatencyLine, LatencyReport } from "../../lib/alertLatency";
import { useLang } from "../i18n";
import { CaveatChip } from "../ui";

type Data = Omit<LatencyReport, "byOutlet">;

const LABEL: Record<LatencyLine["key"], string> = {
  large: "名单外大额",
  smart: "聪明钱",
  order: "合单",
  delayed: "延迟档（Discord 有意延后的频道）",
};

export function fmtSec(
  sec: number | null,
  t: (s: string, v?: Record<string, string | number>) => string,
): string {
  if (sec == null) return "—";
  if (sec < 60) return t("{n} 秒", { n: sec });
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  if (m < 60) return s ? t("{m} 分 {s} 秒", { m, s }) : t("{m} 分", { m });
  return t("{h} 小时 {m} 分", { h: Math.floor(m / 60), m: m % 60 });
}

export default function LatencyPanel() {
  const { t } = useLang();
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    fetch("/api/record/latency")
      .then(async (res) => {
        const body = (await res.json()) as Data & { error?: string };
        if (!alive) return;
        if (!res.ok || body.error) setError(body.error ?? `HTTP ${res.status}`);
        else setData(body);
      })
      .catch((e) => {
        if (alive) setError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      alive = false;
    };
  }, []);

  if (!error && data == null) return null;

  return (
    <section
      id="record-latency"
      className="ds-table-wrap"
      style={{ marginTop: "var(--s-5)", marginBottom: "var(--s-5)" }}
    >
      <div className="card-bar">
        <span className="ds-label">{t("提醒延迟 · 近 7 天")}</span>
        <CaveatChip
          label={t("成交时间只精确到秒 · 误差 1 秒左右")}
          heading={t("这块数字怎么读")}
        >
          <ol style={{ margin: 0, paddingLeft: "1.2em" }}>
            <li>
              {t(
                "从成交到提醒发出用了多久：每条发出去的提醒记一笔，取中位数和 90 分位（十条里最慢的那一条左右）。",
              )}
            </li>
            <li>
              {t(
                "拆成两段：成交到本站读到（上游和轮询），读到到发出（核对钱包、限速、排队）。",
              )}
            </li>
            <li>
              {t(
                "一组成交合成一条提醒时，成交时间取这一组最后一笔，和消息里「成交于」同一个口径。",
              )}
            </li>
            <li>
              {t("有意延后发的 Discord 频道单独一行，不拉高实时出口的读数。")}
            </li>
          </ol>
        </CaveatChip>
      </div>
      {error ? (
        <div className="ds-empty" style={{ border: 0, borderRadius: 0 }}>
          {t("提醒延迟这次没读到，刷新页面再试。")}
        </div>
      ) : data ? (
        <table className="ds-table ds-table--compact">
          <thead>
            <tr>
              <th style={{ width: "28%" }}>{t("类别")}</th>
              <th className="is-right" style={{ width: "10%" }}>
                {t("条数")}
              </th>
              <th className="is-right" style={{ width: "14%" }}>
                {t("中位数")}
              </th>
              <th className="is-right" style={{ width: "14%" }}>
                {t("90 分位")}
              </th>
              <th className="is-right" style={{ width: "16%" }}>
                {t("近 24 小时中位数")}
              </th>
              <th className="is-right" style={{ width: "18%" }}>
                {t("成交→读到 · 读到→发出")}
              </th>
            </tr>
          </thead>
          <tbody>
            {data.lines.map((l) => (
              <tr key={l.key}>
                <td data-label={t("类别")}>{t(LABEL[l.key])}</td>
                {l.n === 0 ? (
                  <td colSpan={5} className="ds-hint" data-label={t("条数")}>
                    {t("还没有样本")}
                  </td>
                ) : (
                  <>
                    <td className="is-right num" data-label={t("条数")}>
                      {l.n.toLocaleString("en-US")}
                    </td>
                    <td className="is-right num" data-label={t("中位数")}>
                      {fmtSec(l.totalP50, t)}
                    </td>
                    <td className="is-right num" data-label={t("90 分位")}>
                      {fmtSec(l.totalP90, t)}
                    </td>
                    <td
                      className="is-right num"
                      data-label={t("近 24 小时中位数")}
                    >
                      {fmtSec(l.day?.totalP50 ?? null, t)}
                    </td>
                    <td
                      className="is-right num"
                      data-label={t("成交→读到 · 读到→发出")}
                    >
                      {fmtSec(l.readP50, t)} · {fmtSec(l.sendP50, t)}
                    </td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </section>
  );
}

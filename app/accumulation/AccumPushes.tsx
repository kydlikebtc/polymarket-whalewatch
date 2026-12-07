"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { AccumPushesResponse } from "../api/accumulation/pushes/route";
import { useLang } from "../i18n";
import { WalletLink } from "../ui";
import { AccumTimeline } from "./AccumTimeline";

// 「引擎推过的过档」(第二轮 U12,2026-11-05):拆单榜下面一张卡,列引擎近 7 天记下的拆单
// 累计过档(lib/accumAlerts.ts)。上面的榜是此刻按筛选现算的,这里是引擎当时看到、记下、
// 推出去的那几条 —— 两样东西,所以各占一张卡。研究读数,不是信号,不进战绩。

type TFn = (zh: string, params?: Record<string, string | number>) => string;

const usd = (n: number): string =>
  `$${Math.round(n).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
const usdTier = (n: number): string =>
  n >= 1_000_000 ? `$${n / 1_000_000}M` : `$${Math.round(n / 1_000)}k`;
const cents = (p: number): string => `${+(p * 100).toFixed(1)}¢`;
const shortWallet = (w: string): string =>
  w.length > 12 ? `${w.slice(0, 6)}…${w.slice(-4)}` : w;

function ago(tsSec: number, t: TFn): string {
  const mins = Math.max(0, Math.round((Date.now() / 1000 - tsSec) / 60));
  if (mins < 60) return t("{n} 分钟前", { n: mins });
  const h = mins / 60;
  if (h < 48) return t("{n} 小时前", { n: Math.round(h) });
  return t("{n} 天前", { n: Math.round(h / 24) });
}

const STATUS_LABEL: Record<string, string> = {
  whitelist: "白名单",
  pool: "池内",
  candidate: "候选",
};

export default function AccumPushes() {
  const { t } = useLang();
  const [data, setData] = useState<AccumPushesResponse | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    fetch("/api/accumulation/pushes", { cache: "no-store" })
      .then((r) => r.json() as Promise<AccumPushesResponse>)
      .then((j) => {
        if (!alive) return;
        setData(j);
        setFailed(Boolean(j.error));
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, []);

  const rules = data?.rules;
  // 卡片上面的气泡时间轴(图表化 V27):同样 7 天里全部的过档;没有就不画(下面的卡片说明为什么空)。
  const timeline =
    data && !failed && (data.timeline?.length ?? 0) > 0 ? (
      <AccumTimeline
        points={data.timeline}
        nowSec={data.updatedAt}
        days={data.days}
        truncated={data.timelineTruncated}
      />
    ) : null;
  return (
    <>
      {timeline}
      <section
        className="ds-card"
        style={{ overflow: "hidden", marginTop: "var(--s-4)" }}
      >
        <div className="card-bar" style={{ flexWrap: "wrap" }}>
          <span style={{ fontWeight: 600 }}>{t("引擎推过的过档")}</span>
          {data && !failed ? (
            <span className="muted">
              {t("· 近 {d} 天 {n} 条", { d: data.days, n: data.total })}
            </span>
          ) : null}
          <span className="ds-tag ds-tag--sm">{t("研究读数，不是信号")}</span>
        </div>
        {failed ? (
          <div className="ds-empty">
            {t("推送记录这次没取到，刷新页面再试。")}
          </div>
        ) : !data ? (
          <div className="ds-empty">{t("正在读推送记录…")}</div>
        ) : data.pushes.length === 0 ? (
          <div className="ds-empty">
            <div>
              {t("近 {d} 天引擎没有记下过档的拆单累计", { d: data.days })}
            </div>
          </div>
        ) : (
          <div
            className="ds-table-wrap"
            style={{
              border: 0,
              borderRadius: 0,
              boxShadow: "none",
              background: "transparent",
            }}
          >
            <table className="ds-table">
              <thead>
                <tr>
                  <th>{t("记下时间")}</th>
                  <th>{t("钱包")}</th>
                  <th>{t("市场 · 结果")}</th>
                  <th className="is-right">{t("过档")}</th>
                  <th
                    className="is-right"
                    title={t("即上面榜里的「净买入」：留存净股数 × 买入均价")}
                  >
                    {t("留存成本")}
                  </th>
                  <th className="is-right">{t("买入笔数")}</th>
                  <th
                    className="is-right"
                    title={t("买入均价 → 记下那一刻窗口里最后一笔的价格")}
                  >
                    {t("均价 → 当时价")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.pushes.map((p) => (
                  <tr key={p.id}>
                    <td data-label={t("记下时间")}>
                      <span
                        className="muted"
                        title={new Date(p.createdAt * 1000).toLocaleString()}
                      >
                        {ago(p.createdAt, t)}
                      </span>
                    </td>
                    <td data-label={t("钱包")}>
                      <span
                        style={{
                          display: "inline-flex",
                          flexWrap: "wrap",
                          alignItems: "center",
                          gap: "var(--s-1)",
                        }}
                      >
                        <WalletLink address={p.wallet}>
                          {shortWallet(p.wallet)}
                        </WalletLink>
                        {STATUS_LABEL[p.walletStatus] ? (
                          <span className="ds-tag ds-tag--sm">
                            {t(STATUS_LABEL[p.walletStatus])}
                          </span>
                        ) : null}
                      </span>
                    </td>
                    <td
                      className="cell-wrap"
                      style={{ maxWidth: 360 }}
                      data-label={t("市场 · 结果")}
                    >
                      <Link href={`/market/${p.conditionId}`}>
                        {p.title || p.conditionId}
                      </Link>
                      {/* 结果名不许被拆成两行(手机卡片里会拆成「Ye / s」)。 */}
                      <span className="muted" style={{ whiteSpace: "nowrap" }}>
                        {" "}
                        · {p.outcome}
                      </span>
                      {p.source === "build" ? (
                        <>
                          {" "}
                          <span className="ds-tag ds-tag--sm">
                            {t("跨天建仓")}
                          </span>
                        </>
                      ) : null}
                    </td>
                    <td className="is-right num" data-label={t("过档")}>
                      {usdTier(p.tierUsd)}
                    </td>
                    <td className="is-right num" data-label={t("留存成本")}>
                      {usd(p.exposureUsd)}
                    </td>
                    <td className="is-right num" data-label={t("买入笔数")}>
                      {p.source === "build"
                        ? t("{n} 张合单", { n: p.buyCount })
                        : p.buyCount}
                    </td>
                    <td
                      className="is-right num"
                      data-label={t("均价 → 当时价")}
                    >
                      {cents(p.avgBuyPrice)}
                      {p.priceAt != null ? ` → ${cents(p.priceAt)}` : ""}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {rules ? (
          <div className="note-strip">
            {t(
              "引擎每 5 分钟看一遍近 6 小时、单笔 ≥$2k 的成交：同一钱包在同一市场同一结果上至少 {b} 笔买入、每笔都不到 {c}，留存成本过了 {tiers} 其中一档，就记一条，推给开了「拆单累计」的 Telegram 目标和订了它的个人规则。同一钱包、市场、结果 {h} 小时内只在升档时再记；对冲嫌疑、做市嫌疑和交易过 ≥1000 个市场的钱包不记。一轮最多逐条推 {cap} 条，其余合成一条。",
              {
                b: rules.minBuyCount,
                c: usd(rules.splitCeilingUsd),
                tiers: rules.tiers.map(usdTier).join(" / "),
                h: rules.rearmHours,
                cap: rules.pushCap,
              },
            )}{" "}
            {t(
              "这是研究读数，不是信号：不进战绩，攒满 30 天前向记录再决定进不进 /record。上面的榜按你的筛选现算，这里是引擎当时记下的，两边数字不一定一样。",
            )}
            {data?.pushes.some((p) => p.source === "build") ? (
              <>
                {" "}
                {t(
                  "标「跨天建仓」的是建仓层并进来的：同一钱包同一结果的合单前后相隔不超过 48 小时串成一次，最长 14 天，卖出过半断开；买入笔数那一格是合单张数。",
                )}
              </>
            ) : null}
          </div>
        ) : null}
      </section>
    </>
  );
}

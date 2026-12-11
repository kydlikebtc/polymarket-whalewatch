"use client";

// 钱包档案「本工具历史命中」里的「跟得上」(下一轮脑暴 W7):看到这个钱包的大额买入晚 1、5、15 分钟
// (和合单推送那一刻)再跟进去,扣掉吃单手续费,近 90 天平均每 1 美元赚多少,外加一句结论。自己单独
// 取数(/api/wallet/{address}/follow),失败只影响这一块。读法在 lib/walletFollow.ts,每一格写什么
// 在 ../../walletFollowView.ts。

import { useEffect, useState } from "react";
import type { WalletFollowResponse } from "../../api/wallet/[address]/follow/route";
import { useLang } from "../../i18n";
import { agoText, Toned } from "../../markets/marketColumns";
import { Tag } from "../../ui";
import {
  basisLabel,
  LEG_ORDER,
  legLabel,
  legShown,
  retText,
  verdictLabel,
  verdictTag,
  verdictTip,
} from "../../walletFollowView";

const pctPlain = (x: number | null): string =>
  x == null ? "—" : `${Math.round(x * 100)}%`;

export default function WalletFollowBlock({ address }: { address: string }) {
  const { t } = useLang();
  const [data, setData] = useState<WalletFollowResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setData(null);
    setError(null);
    fetch(`/api/wallet/${address}/follow`)
      .then(async (res) => {
        const body = (await res.json()) as WalletFollowResponse & {
          error?: string;
        };
        if (!alive) return;
        if (!res.ok || body.error) {
          setError(body.error ?? `HTTP ${res.status}`);
          return;
        }
        setData(body);
      })
      .catch((e) => {
        if (alive) setError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      alive = false;
    };
  }, [address]);

  // 还在读、或者近 90 天这个钱包没有一条进得了任何一档的买入提醒:不占位置(和三层战绩一样)。
  if (!error && (data == null || data.score == null)) return null;

  const nowSec = Math.floor(Date.now() / 1000);
  const s = data?.score ?? null;
  const tag = s ? verdictTag(s.verdict) : null;
  const basisLeg = s ? s.legs[s.basis] : null;

  return (
    <div
      id="wallet-follow"
      className="ds-table-wrap"
      style={{ marginBottom: "var(--s-4)" }}
    >
      <div className="card-bar">
        {t("跟得上吗 · 近 {d} 天", { d: data?.rules.windowDays ?? 90 })}
      </div>
      {error ? (
        <div className="ds-empty" style={{ border: 0, borderRadius: 0 }}>
          {t("「跟得上」这次没读到，刷新页面再试。")}
        </div>
      ) : s == null || data == null ? null : (
        <>
          <div
            style={{
              padding: "var(--s-3) var(--s-4)",
              display: "flex",
              gap: "var(--s-2)",
              alignItems: "baseline",
              flexWrap: "wrap",
            }}
            title={verdictTip(s.verdict, t)}
          >
            {tag ? (
              <Tag variant={tag}>{verdictLabel(s.verdict, t)}</Tag>
            ) : (
              <span className="faint">{verdictLabel(s.verdict, t)}</span>
            )}
            <span>{verdictTip(s.verdict, t)}</span>
            {s.verdict !== "thin" && basisLeg ? (
              <span className="faint">
                {t("（按{basis}：扣费后每 1 美元 {ret}）", {
                  basis: basisLabel(s.basis, t),
                  ret: retText(basisLeg.followRet),
                })}
              </span>
            ) : null}
          </div>
          <table className="ds-table">
            <thead>
              <tr>
                <th>{t("什么时候跟进去")}</th>
                <th className="is-right">{t("条数")}</th>
                <th className="is-right">{t("市场数")}</th>
                <th
                  className="is-right"
                  title={t(
                    "同一批提醒按它自己的成交价买入，每 1 美元平均回报，不扣费。",
                  )}
                >
                  {t("它自己")}
                </th>
                <th
                  className="is-right"
                  title={t(
                    "按这一刻的价买入、扣掉吃单手续费后，每 1 美元平均回报。",
                  )}
                >
                  {t("跟进去（扣费后）")}
                </th>
                <th
                  className="is-right"
                  title={t(
                    "跟进去还剩它自己那份赔率的几成（中位数，不扣费）：100% 是一点没跑，50% 是赔率少了一半。",
                  )}
                >
                  {t("回报保留")}
                </th>
              </tr>
            </thead>
            <tbody>
              {LEG_ORDER.map((key) => {
                const leg = s.legs[key];
                if (!legShown(leg)) return null;
                const isBasis = key === s.basis;
                return (
                  <tr key={key}>
                    <td data-label={t("什么时候跟进去")}>
                      {legLabel(key, t)}
                      {isBasis ? (
                        <span className="faint"> {t("· 结论按这一档")}</span>
                      ) : null}
                    </td>
                    <td className="is-right" data-label={t("条数")}>
                      {leg.n}
                    </td>
                    <td className="is-right" data-label={t("市场数")}>
                      {leg.markets}
                    </td>
                    <td className="is-right" data-label={t("它自己")}>
                      <Toned
                        value={leg.whaleRet}
                        dead={0}
                        text={retText(leg.whaleRet)}
                      />
                    </td>
                    <td className="is-right" data-label={t("跟进去（扣费后）")}>
                      <Toned
                        value={leg.followRet}
                        dead={0}
                        text={retText(leg.followRet)}
                      />
                    </td>
                    <td className="is-right" data-label={t("回报保留")}>
                      {pctPlain(leg.medianRetention)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <div className="note-strip">
            <div>
              {t(
                "本站对这个钱包的大额和聪明钱买入提醒，近 {d} 天、已经结算、记到了成交后 1、5、15 分钟的价的那些：按那一刻的价买入，赢了每 1 美元拿回 1 ÷ 价，再扣吃单手续费。合单推送打开以后另有「推送那一刻」读到的卖一价，够 {rows} 条、{mkts} 个市场就按它下结论，不够按晚 5 分钟。",
                {
                  d: data.rules.windowDays,
                  rows: data.rules.minRows,
                  mkts: data.rules.minMarkets,
                },
              )}
            </div>
            <div>
              {t(
                "平均回报对冷门结果很敏感：1¢ 买中一次就是 +9,900%，样本少的时候读数抖得厉害，看条数和市场数再看结论。只是参考，不改评分、信号和战绩；个人规则可以选「只推跟得上的钱包」。",
              )}
            </div>
            {s.feeUnknown > 0 ? (
              <div>
                {t("没算进去：市场收手续费但费率不知道的 {n} 条。", {
                  n: s.feeUnknown,
                })}
              </div>
            ) : null}
            {s.afterClose > 0 ? (
              <div>
                {t(
                  "没算进晚 5、15 分钟：到那一刻市场已经停止交易、跟不了的 {n} 条。",
                  { n: s.afterClose },
                )}
              </div>
            ) : null}
            {data.computedAt != null ? (
              <div>
                {data.stale ? (
                  <>
                    <Tag variant="warn">{t("没按时重算")}</Tag>{" "}
                  </>
                ) : null}
                {t("算于 {ago}，每 6 小时一次。", {
                  ago: agoText(data.computedAt, nowSec, t),
                })}
              </div>
            ) : null}
          </div>
        </>
      )}
    </div>
  );
}

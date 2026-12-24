"use client";

// /record 的「看到消息时跟单」（拆单聚合 S26，P24）：合单推送每条首发都读一次盘口，按当时的卖一价买入、
// 拿到结算，命中率和每 1 美元的回报怎样；同一批按鲸鱼均价买入的读数和两者之差（跟单成本）；按回报保留率
// 的四组；读数覆盖率单独一块。自己单独取数（/api/record/follow，只有汇总），失败只影响这一块。合单推送
// 还没开过时只写「合单推送打开之后才有读数」。每一格写什么在 ./followLiveView.ts。

import { useEffect, useState, type ReactNode } from "react";
import type { AlertFollowReport } from "../../lib/alertFollow";
import type { FollowLiveSummary } from "../../lib/orders/followLive";
import { useLang } from "../i18n";
import { Dash } from "../markets/marketColumns";
import { orderRuleLabel } from "../orderRowView";
import { CaveatChip, Tag } from "../ui";
import {
  alertFollowRows,
  count,
  coverageLines,
  hasAlertFollow,
  hitCell,
  isEmptyFollowLive,
  pct,
  priceRows,
  retCell,
  retentionLabel,
  windowText,
} from "./followLiveView";

/** 一格里上下几行：手机上折成卡片时整块靠在标签右边。 */
function Stack({ main, lines }: { main: ReactNode; lines: string[] }) {
  return (
    <span className="cell-stack">
      <span>{main}</span>
      {lines.map((l, i) => (
        <span key={i} className="ds-hint">
          {l}
        </span>
      ))}
    </span>
  );
}

function HitMain({ main, small }: { main: string; small: boolean }) {
  return small ? <Tag variant="warn">{main}</Tag> : <>{main}</>;
}

export default function FollowLivePanel() {
  const { t } = useLang();
  const [data, setData] = useState<
    (FollowLiveSummary & { alerts?: AlertFollowReport }) | null
  >(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    fetch("/api/record/follow")
      .then(async (res) => {
        const body = (await res.json()) as FollowLiveSummary & {
          alerts?: AlertFollowReport;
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
  }, []);

  // 还在读：不占位置（这一块不是这页的主体）。
  if (!error && data == null) return null;

  const empty = data != null && isEmptyFollowLive(data);
  const min = data?.rules.minSample ?? 30;
  const cover = data && !empty ? coverageLines(data, t) : null;
  const span = data ? windowText(data, t) : null;
  const alerts = data?.alerts;
  const perFill = hasAlertFollow(alerts);

  return (
    <section
      id="record-follow-live"
      className="ds-table-wrap"
      style={{ marginTop: "var(--s-5)", marginBottom: "var(--s-5)" }}
    >
      <div className="card-bar">
        <span className="ds-label">{t("看到消息时跟单")}</span>
        <CaveatChip
          label={t("按消息发出时的卖一价 · 不算手续费和滑点")}
          heading={t("这块数字怎么读")}
        >
          <ol style={{ margin: 0, paddingLeft: "1.2em" }}>
            <li>
              {t(
                "每条大额、聪明钱买入提醒发出后马上读一次盘口，记下卖一价。逐笔那张表按卖一价和按鲸鱼的成交价各算一遍，近 30 天，差就是跟单成本。",
              )}
            </li>
            <li>
              {t(
                "合单推送每条首发都读一次盘口，记下卖一价，就是读者看到消息时去买要付的价。按这个价买入、拿到结算，算命中率和每 1 美元的回报。",
              )}
            </li>
            <li>
              {t(
                "同一批首发按鲸鱼的均价（消息里写的均价）再算一遍，两者之差就是跟单成本。",
              )}
            </li>
            <li>
              {t(
                "不算手续费和滑点：卖一价只是盘口第一档，跟大额要吃到更贵的档。",
              )}
            </li>
            <li>
              {t(
                "一条链只算首发一次，只算买入链；读不到卖一价的首发不进命中率，只算进读数覆盖率。",
              )}
            </li>
          </ol>
        </CaveatChip>
      </div>

      {error ? (
        <div className="ds-empty" style={{ border: 0, borderRadius: 0 }}>
          {t("看到消息时跟单这次没读到，刷新页面再试。")}
        </div>
      ) : null}

      {alerts && perFill ? (
        <table className="ds-table ds-table--compact">
          <thead>
            <tr>
              <th style={{ width: "28%" }}>{t("逐笔提醒 · 近 30 天")}</th>
              <th className="is-right" style={{ width: "12%" }}>
                {t("读到盘口")}
              </th>
              <th className="is-right" style={{ width: "22%" }}>
                {t("命中率")}
              </th>
              <th className="is-right" style={{ width: "13%" }}>
                {t("按卖一价每 $1 回报")}
              </th>
              <th className="is-right" style={{ width: "13%" }}>
                {t("按鲸鱼价每 $1 回报")}
              </th>
              <th className="is-right" style={{ width: "12%" }}>
                {t("跟单成本")}
              </th>
            </tr>
          </thead>
          <tbody>
            {alertFollowRows(alerts, t).map((r) => (
              <tr key={r.key}>
                <td>
                  <span className="cell-stack cell-stack--start">
                    <b>{r.name}</b>
                    {r.hint ? <span className="ds-hint">{r.hint}</span> : null}
                  </span>
                </td>
                <td className="is-right" data-label={t("读到盘口")}>
                  <Stack main={r.read} lines={r.readHint ? [r.readHint] : []} />
                </td>
                <td className="is-right" data-label={t("命中率")}>
                  <Stack
                    main={<HitMain main={r.hit.main} small={r.hit.small} />}
                    lines={r.hit.lines}
                  />
                </td>
                <td className="is-right" data-label={t("按卖一价每 $1 回报")}>
                  {r.atAsk ?? <Dash />}
                </td>
                <td className="is-right" data-label={t("按鲸鱼价每 $1 回报")}>
                  {r.atWhale ?? <Dash />}
                </td>
                <td className="is-right" data-label={t("跟单成本")}>
                  {r.cost ?? <Dash />}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}

      {error ? null : empty ? (
        <div className="ds-empty" style={{ border: 0, borderRadius: 0 }}>
          {perFill
            ? t("合单首发的读数要等合单推送打开之后才有。")
            : t("合单推送打开之后才有读数。")}
        </div>
      ) : data ? (
        <>
          <table className="ds-table ds-table--compact">
            <thead>
              <tr>
                <th style={{ width: "40%" }}>{t("买入价")}</th>
                <th className="is-right" style={{ width: "14%" }}>
                  {t("首发数")}
                </th>
                <th className="is-right" style={{ width: "26%" }}>
                  {t("命中率")}
                </th>
                <th className="is-right" style={{ width: "20%" }}>
                  {t("每 $1 回报")}
                </th>
              </tr>
            </thead>
            <tbody>
              {priceRows(data, t).map((r) => (
                <tr key={r.key}>
                  <td>
                    <span className="cell-stack cell-stack--start">
                      <b>{r.name}</b>
                      <span className="ds-hint">{r.hint}</span>
                    </span>
                  </td>
                  <td className="is-right" data-label={t("首发数")}>
                    {r.rows ?? <Dash />}
                  </td>
                  <td className="is-right" data-label={t("命中率")}>
                    {r.hit ? (
                      <Stack
                        main={<HitMain main={r.hit.main} small={r.hit.small} />}
                        lines={r.hit.lines}
                      />
                    ) : (
                      (r.hitDiff ?? <Dash />)
                    )}
                  </td>
                  <td className="is-right" data-label={t("每 $1 回报")}>
                    {r.ret ?? <Dash />}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          <div
            className="ds-hint"
            style={{
              padding: "var(--s-2) var(--s-4)",
              borderTop: "1px solid var(--ww-border)",
              fontWeight: 600,
              color: "var(--ww-text)",
            }}
          >
            {t("按回报保留率分组（按卖一价买入）")}
          </div>
          <table className="ds-table ds-table--compact">
            <thead>
              <tr>
                <th style={{ width: "28%" }}>{t("回报保留率")}</th>
                <th className="is-right" style={{ width: "12%" }}>
                  {t("首发数")}
                </th>
                <th className="is-right" style={{ width: "14%" }}>
                  {t("占比")}
                </th>
                <th className="is-right" style={{ width: "26%" }}>
                  {t("命中率")}
                </th>
                <th className="is-right" style={{ width: "20%" }}>
                  {t("每 $1 回报")}
                </th>
              </tr>
            </thead>
            <tbody>
              {data.retention.map((g) => {
                const hit = hitCell(g.atAsk, min, t);
                return (
                  <tr key={g.key}>
                    <td>
                      <b>{retentionLabel(g.key, t)}</b>
                    </td>
                    <td className="is-right" data-label={t("首发数")}>
                      {count(g.rows)}
                    </td>
                    <td className="is-right" data-label={t("占比")}>
                      {pct(g.share) ?? <Dash />}
                    </td>
                    <td className="is-right" data-label={t("命中率")}>
                      {g.rows === 0 ? (
                        <Dash />
                      ) : (
                        <Stack
                          main={<HitMain main={hit.main} small={hit.small} />}
                          lines={hit.lines}
                        />
                      )}
                    </td>
                    <td className="is-right" data-label={t("每 $1 回报")}>
                      {retCell(g.atAsk) ?? <Dash />}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {data.noRetention > 0 ? (
            <div
              className="ds-hint"
              style={{ padding: "var(--s-2) var(--s-4)" }}
            >
              {t("另有 {n} 条首发没有保留率，不进分组。", {
                n: count(data.noRetention),
              })}
            </div>
          ) : null}

          {cover ? (
            <div
              style={{
                padding: "var(--s-3) var(--s-4)",
                borderTop: "1px solid var(--ww-border)",
                display: "flex",
                flexWrap: "wrap",
                gap: "var(--s-1) var(--s-3)",
                alignItems: "baseline",
              }}
            >
              <span style={{ fontWeight: 600 }}>
                {t("读数覆盖率")} {cover.rate ?? "—"}
              </span>
              {cover.lines.map((l, i) => (
                <span key={i} className="ds-hint">
                  {l}
                </span>
              ))}
            </div>
          ) : null}
        </>
      ) : null}

      <div className="note-strip">
        <div>
          {t(
            "按消息发出时的卖一价买入，不算手续费和滑点；合单只算推送打开以后的首发。",
          )}
        </div>
        {span ? <div>{span}</div> : null}
        {data ? <div>{orderRuleLabel(data.rules.gapSec, t)}</div> : null}
      </div>
    </section>
  );
}

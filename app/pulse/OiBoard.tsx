"use client";

// /pulse 第 06 个标签页:未平仓量异动(2026-11-03)。数据层在
// lib/oiSnapshot.ts:引擎每天 UTC 0 点后给近几天有成交的市场各读一次未平仓量,
// 这里拿相邻两天的读数相减,再和当天的成交量比。单独成文件:boards.tsx 已经
// 过了 800 行。
//
// 只展示:不进信号、策略和战绩。负风险盘的读数跟着价格动,不排,只在卡底计数。

import { useState } from "react";
import type { OiBoardReport, OiRow } from "../../lib/oiSnapshot";
import {
  OI_FLAT_PCT,
  OI_MIN_CHANGE_USD,
  OI_MIN_VOLUME_USD,
  OI_NEW_MONEY_RATIO,
  OI_ROW_TREND_DAYS,
  OI_SET_DAYS,
  OI_TURNOVER_RATIO,
  type OiReading,
} from "../../lib/oiRules";
import type { OiTrendSummary } from "../../lib/oiTrend";
import { useLang } from "../i18n";
import { Segmented } from "../ui";
import {
  BoardBar,
  BoardTable,
  MarketCell,
  Methodology,
  ROWS_COLLAPSED,
  RowsToggle,
  usd,
} from "./boards";
import type { Membership } from "./membership";

type OiView = "rising" | "busiest";

const signedUsd = (n: number): string =>
  `${n > 0 ? "+" : n < 0 ? "−" : ""}${usd(Math.abs(n))}`;
const signedPct = (r: number): string =>
  `${r > 0 ? "+" : r < 0 ? "−" : ""}${Math.round(Math.abs(r) * 100)}%`;
const pctOf = (r: number): string => `${Math.round(r * 100)}%`;
// 「11-03 00:41」:读数时刻按 UTC 写,和快照的日子同一个时区。
const utcStamp = (sec: number): string =>
  new Date(sec * 1000).toISOString().slice(5, 16).replace("T", " ");

// 读法是本站的分类,不是涨跌,所以不上色(绿 / 红留给买卖和盈亏);也不发
// 灰底名牌(那是给结果名、品类这种实体名的)。四个分支各写一次直接调用,
// coverage 闸才扫得到。
function ReadingText({ reading }: { reading: OiReading | null }) {
  const { t } = useLang();
  if (reading == null) return <span className="ds-hint">—</span>;
  return (
    <span>
      {reading === "new_money"
        ? t("新钱进场")
        : reading === "turnover"
          ? t("只是换手")
          : reading === "outflow"
            ? t("资金撤出")
            : t("两者都有")}
    </span>
  );
}

// 近 7 天(第二轮 U5):钱是持续进来,还是只有这一天。主数是首尾两次读数之差,
// 灰字是连涨 / 连跌几天(不连续时写涨跌各几天)。数字不上色,与这张表其余几列
// 同一个写法:涨跌的方向已经写在正负号里。
function TrendCell({ trend }: { trend: OiTrendSummary | null }) {
  const { t } = useLang();
  if (trend == null || trend.change == null) {
    return <span className="ds-hint">—</span>;
  }
  return (
    <div>
      {signedUsd(trend.change)}
      <div className="ds-hint">
        {trend.streak >= 2
          ? trend.streakDir === "up"
            ? t("连涨 {n} 天", { n: trend.streak })
            : t("连跌 {n} 天", { n: trend.streak })
          : t("涨 {u} 天 · 跌 {d} 天", {
              u: trend.upDays,
              d: trend.downDays,
            })}
      </div>
    </div>
  );
}

function OiTable({
  rows,
  membership,
}: {
  rows: OiRow[];
  membership: Membership;
}) {
  const { t } = useLang();
  return (
    <BoardTable>
      <thead>
        <tr>
          <th>{t("市场")}</th>
          <th
            className="is-right"
            title={t("次日 UTC 0 点后读到的未平仓量；灰字是前一天的读数。")}
          >
            {t("未平仓量")}
          </th>
          <th
            className="is-right"
            title={t("两次读数之差；灰字是相对前一天的比例。")}
          >
            {t("一天增减")}
          </th>
          <th
            className="is-right"
            title={t(
              "截至这一天的近 {n} 天：首尾两次读数之差（读数不满 {n} 天按有的算）；灰字是连涨或连跌几天，不连续时写涨跌各几天。一天的增减不到 {usd}、也不到前一天读数的 {pct} 记平。",
              {
                n: OI_ROW_TREND_DAYS,
                usd: usd(OI_MIN_CHANGE_USD),
                pct: `${Math.round(OI_FLAT_PCT * 100)}%`,
              },
            )}
          >
            {t("近 {n} 天", { n: OI_ROW_TREND_DAYS })}
          </th>
          <th
            className="is-right"
            title={t("当天单笔 ≥$2k 的成交合计，与本页其余几个榜同一个口径。")}
          >
            {t("当天成交")}
          </th>
          <th
            className="is-right"
            title={t(
              "成交只算单笔 ≥$2k 的，而且撮合新开一份仓时只按吃单那边的价格记一笔，所以比值可以超过 100%。",
            )}
          >
            {t("增减 ÷ 成交")}
          </th>
          <th>{t("读法")}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.conditionId}>
            <td className="cell-wrap">
              <MarketCell
                title={r.title}
                conditionId={r.conditionId}
                slug={r.slug}
                eventSlug={r.eventSlug}
                category={r.category}
                subcategory={r.subcategory}
                boardTags={membership.get(r.conditionId) ?? []}
              />
            </td>
            {/* 一格两行包进一个 div:窄屏下 td 是「标签 | 内容」的 flex 行,
                内容只能有一个子元素,否则两行会被摊成并排的三列。 */}
            <td className="is-right num mono" data-label={t("未平仓量")}>
              <div>
                {usd(r.oiEnd)}
                <div className="ds-hint">
                  {t("前一天 {v}", { v: usd(r.oiStart) })}
                </div>
              </div>
            </td>
            <td className="is-right num mono" data-label={t("一天增减")}>
              <div>
                {signedUsd(r.change)}
                {r.changePct != null && (
                  <div className="ds-hint">{signedPct(r.changePct)}</div>
                )}
              </div>
            </td>
            <td
              className="is-right num mono"
              data-label={t("近 {n} 天", { n: OI_ROW_TREND_DAYS })}
            >
              <TrendCell trend={r.trend} />
            </td>
            <td className="is-right num mono" data-label={t("当天成交")}>
              {r.volumeUsd == null ? "—" : usd(r.volumeUsd)}
            </td>
            <td className="is-right num mono" data-label={t("增减 ÷ 成交")}>
              {r.ratio == null ? "—" : signedPct(r.ratio)}
            </td>
            <td data-label={t("读法")}>
              <ReadingText reading={r.reading} />
            </td>
          </tr>
        ))}
      </tbody>
    </BoardTable>
  );
}

export function OiBoard({
  data,
  membership,
  expanded,
  onToggle,
}: {
  data: OiBoardReport;
  membership: Membership;
  expanded: boolean;
  onToggle: () => void;
}) {
  const { t, lang } = useLang();
  const [view, setView] = useState<OiView>("rising");
  const all = view === "rising" ? data.rising : data.busiest;
  const rows = expanded ? all : all.slice(0, ROWS_COLLAPSED);
  const callout = (text: string) => (
    <div
      className="ds-callout ds-callout--warn"
      style={{ margin: "var(--s-3) var(--s-4) 0" }}
    >
      {text}
    </div>
  );

  return (
    <section>
      <BoardBar
        title={`06 ${t("未平仓量 · 钱有没有留在市场里")}`}
        sub={t(
          "一天里未平仓量的增减，和当天的成交量比：新钱进场，还是只是换手",
        )}
      />

      {data.status === "none" && (
        <div className="ds-empty" style={{ border: 0, borderRadius: 0 }}>
          <div>{t("还没有未平仓量快照")}</div>
          <div className="ds-hint" style={{ marginTop: "var(--s-2)" }}>
            {t(
              "引擎每天 UTC 0 点后（前一天的成交聚合出来之后）给近 {d} 天有成交的市场各读一次未平仓量；有了相邻两天的读数，这里才有增减。",
              { d: OI_SET_DAYS },
            )}
          </div>
        </div>
      )}

      {data.status === "waiting" && (
        <>
          {data.stale &&
            data.latestSnapDay != null &&
            callout(
              t("最近一次快照是 {d}，之后没再拍：引擎可能停过。", {
                d: data.latestSnapDay,
              }),
            )}
          <div className="ds-empty" style={{ border: 0, borderRadius: 0 }}>
            <div>
              {t("已经拍了 {d}（UTC）的快照", { d: data.latestSnapDay ?? "—" })}
            </div>
            <div className="ds-hint" style={{ marginTop: "var(--s-2)" }}>
              {t(
                "相邻两天都有读数才算得出增减：下一次快照在 UTC 0 点后，之后这里就有了。",
              )}
            </div>
          </div>
        </>
      )}

      {data.status === "ok" && (
        <>
          {data.stale &&
            callout(
              t(
                "下面是 {d}（UTC）的增减，比预期旧：之后的快照缺了一天，引擎可能停过。",
                { d: data.day ?? "—" },
              ),
            )}
          {data.windowOff &&
            data.windowHours != null &&
            callout(
              t(
                "这两次读数隔了 {h} 小时，不是一天：增减覆盖的时间比一天长或短。",
                { h: data.windowHours.toFixed(1) },
              ),
            )}
          {data.volumeMissing &&
            callout(
              t(
                "{d} 的成交聚合还没有出来：成交量、比值、读法和「成交最大」暂缺。",
                {
                  d: data.day ?? "—",
                },
              ),
            )}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              flexWrap: "wrap",
              gap: "var(--s-3)",
              padding: "var(--s-3) var(--s-4)",
            }}
          >
            <Segmented<OiView>
              ariaLabel={t("未平仓量的两种排法")}
              value={view}
              onChange={setView}
              options={[
                { label: t("涨得最多"), value: "rising" },
                { label: t("成交最大"), value: "busiest" },
              ]}
            />
            <span className="ds-hint">
              {t(
                "{d}（UTC）· {n} 个二元市场两头都有读数 · 合计 {net}（增 {inflow}，减 {outflow}）",
                {
                  d: data.day ?? "—",
                  n: data.covered,
                  net: signedUsd(data.netChange),
                  inflow: usd(data.inflow),
                  outflow: usd(Math.abs(data.outflow)),
                },
              )}
            </span>
          </div>
          {all.length === 0 ? (
            <div className="ds-empty" style={{ border: 0, borderRadius: 0 }}>
              {view === "rising"
                ? t("这一天没有二元市场的未平仓量增加 {v} 以上。", {
                    v: usd(OI_MIN_CHANGE_USD),
                  })
                : t("这一天没有成交 {v} 以上、两头都有读数的二元市场。", {
                    v: usd(OI_MIN_VOLUME_USD),
                  })}
            </div>
          ) : (
            <OiTable rows={rows} membership={membership} />
          )}
          <RowsToggle
            total={all.length}
            expanded={expanded}
            onToggle={onToggle}
          />
        </>
      )}

      {/* 卡底只留「不读就会读错」的:读数时刻与来源、读法的线是本站定的、
          哪些市场没排。列的定义在表头 title 里。 */}
      <Methodology>
        {data.status === "ok" &&
        data.startReadAt != null &&
        data.endReadAt != null
          ? t(
              "未平仓量取自 Polymarket Data API，这次读于 {a} 和 {b}（UTC）；做市商用抵押金拆出来的库存也算在里面，所以它说的是钱有没有留下，不是有没有人押方向。",
              { a: utcStamp(data.startReadAt), b: utcStamp(data.endReadAt) },
            )
          : t(
              "未平仓量取自 Polymarket Data API；做市商用抵押金拆出来的库存也算在里面，所以它说的是钱有没有留下，不是有没有人押方向。",
            )}
      </Methodology>
      <Methodology>
        {t(
          "增减 ÷ 成交 ≥ {hi} 记新钱进场，在 ±{lo} 以内记只是换手，≤ −{hi} 记资金撤出，其余记两者都有；成交不到 {v} 的，增减至少 {c} 才按方向记。这几条线是本站定的。",
          {
            hi: pctOf(OI_NEW_MONEY_RATIO),
            lo: pctOf(OI_TURNOVER_RATIO),
            v: usd(OI_MIN_VOLUME_USD),
            c: usd(OI_MIN_CHANGE_USD),
          },
        )}
      </Methodology>
      {data.status === "ok" &&
        (data.skippedNegRisk > 0 ||
          data.skippedUnknown > 0 ||
          data.noBaseline > 0) && (
          <Methodology>
            {[
              data.skippedNegRisk > 0
                ? t(
                    "{n} 个有动静的负风险市场没排：一个事件下几个互斥结果的盘，未平仓量会跟着价格动，增减不全是资金进出。",
                    { n: data.skippedNegRisk },
                  )
                : null,
              data.skippedUnknown > 0
                ? t("{n} 个有动静的市场还没查到是不是负风险盘，先不排。", {
                    n: data.skippedUnknown,
                  })
                : null,
              data.noBaseline > 0
                ? t(
                    "{n} 个当天成交够大的市场前一天还没有读数（刚进快照），算不出增减。",
                    {
                      n: data.noBaseline,
                    },
                  )
                : null,
            ]
              .filter((x): x is string => x != null)
              // 中文句号后不留空格，英文句子之间留一个。
              .join(lang === "zh" ? "" : " ")}
          </Methodology>
        )}
    </section>
  );
}

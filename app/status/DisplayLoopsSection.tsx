"use client";

import Link from "next/link";
import type {
  DisplayLoopStatus,
  DisplayLoopsReport,
} from "../../lib/displayLoops";
import { useLang } from "../i18n";
import { DISPLAY_LOOP_META } from "../loopMeta";
import { durText } from "./format";

// 展示页的数据(第二轮 U11,2026-11-04)—— 心跳表下面单列的一块。数据来自
// /api/display-loops:持仓快照、组合单、未平仓量、重仓市场结算进度、行情快照这几条循环刻意
// 不打心跳,停了不让 /api/health 变红、不改页头的整体状态,所以它们在心跳表里没有行。这里照实说它们的
// 上一轮和数据时刻;过期线就是各页面自己标「数据旧了」的那条(lib/displayLoops.ts)。
//
// 颜色与本页其余部分同一条规矩:只认绿 / 红 / 灰。绿 = 数据在过期线以内;红 = 过了
// (或者一直没成功过);灰 = 还判不了(引擎刚起来、还在宽限里,或从没在这个库上跑过)。
// 上一轮有失败但数据还没过期,照样是绿 —— 失败数单列一格,不替它升级成红。

type T = ReturnType<typeof useLang>["t"];

/** 判定 → 徽章。 */
function Pill({ l, t }: { l: DisplayLoopStatus; t: T }) {
  if (l.stale) {
    return (
      <span
        className="status-pill status-pill--down"
        style={{ gap: "var(--s-1)" }}
      >
        {l.lastOkAt == null ? t("从未成功") : t("过期")}
      </span>
    );
  }
  if (l.lastOkAt == null) {
    // 没有过一次成功就不亮绿(DESIGN.md:绿要有成功的记录背书)。
    return l.dueBy == null ? (
      <span
        className="status-pill"
        style={{ gap: "var(--s-1)" }}
        title={t("引擎还没在这个库上跑过，判不了。")}
      >
        {t("无记录")}
      </span>
    ) : (
      <span
        className="status-pill"
        style={{ gap: "var(--s-1)" }}
        title={t(
          "引擎这次启动后，这条循环还没成功过一次；过了宽限仍没有就改判「从未成功」。",
        )}
      >
        {t("等待首轮")}
      </span>
    );
  }
  return (
    <span className="status-pill status-pill--up" style={{ gap: "var(--s-1)" }}>
      {t("正常")}
    </span>
  );
}

/** 上一轮失败的那一格:单位因循环而异。 */
function failedText(l: DisplayLoopStatus, t: T): string | null {
  const r = l.run;
  if (r == null) return null;
  if (l.loop === "combos") {
    const lookups =
      r.failed > 0
        ? t("查腿 {f} / {n} 次", {
            f: r.failed.toLocaleString(),
            n: r.total.toLocaleString(),
          })
        : null;
    if (r.wholeFailed) {
      return lookups ? `${t("成交流没读到")} · ${lookups}` : t("成交流没读到");
    }
    return lookups ?? "0";
  }
  if (l.loop === "oi_snapshot" && r.wholeFailed) {
    return t("这一天一个市场都没存下");
  }
  if (l.loop === "market_snapshot" && r.wholeFailed) {
    return t("这一轮一个市场都没存下");
  }
  if (r.failed === 0) return "0";
  return l.loop === "smart_positions"
    ? t("{f} / {n} 个钱包", {
        f: r.failed.toLocaleString(),
        n: r.total.toLocaleString(),
      })
    : t("{f} / {n} 个市场", {
        f: r.failed.toLocaleString(),
        n: r.total.toLocaleString(),
      });
}

const clock = (sec: number) =>
  new Date(sec * 1000).toLocaleString([], {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

export function DisplayLoopsCard({
  report,
}: {
  report: DisplayLoopsReport | null;
}) {
  const { t } = useLang();
  const now = report?.nowSec ?? 0;
  return (
    <div className="ds-table-wrap" style={{ marginTop: "var(--s-5)" }}>
      <div className="card-bar" style={{ fontWeight: 600 }}>
        {t("展示页的数据 · 不计入整体状态")}
      </div>
      <table className="ds-table">
        <thead>
          {/* 列宽与心跳表同一套比例:名字自适应,其余定宽。 */}
          <tr>
            <th>{t("循环")}</th>
            <th style={{ width: 110 }}>{t("状态")}</th>
            <th className="is-right" style={{ width: 120 }}>
              {t("数据更新")}
            </th>
            <th className="is-right" style={{ width: 110 }}>
              {t("上一轮")}
            </th>
            <th className="is-right" style={{ width: 150 }}>
              {t("上一轮失败")}
            </th>
          </tr>
        </thead>
        <tbody>
          {report == null ? (
            <tr>
              <td colSpan={5} style={{ padding: "var(--s-3) var(--s-4)" }}>
                <div className="ds-empty">
                  <div>{t("加载中…")}</div>
                </div>
              </td>
            </tr>
          ) : (
            report.loops.map((l) => {
              const meta = DISPLAY_LOOP_META[l.loop] ?? {
                label: l.loop,
                cadence: "—",
                impact: "—",
                href: "/status",
              };
              const failed = failedText(l, t);
              return (
                <tr key={l.loop}>
                  <td className="cell-wrap">
                    <div>{t(meta.label)}</div>
                    <div
                      className="ds-hint"
                      style={{ marginTop: 2, fontSize: "var(--t-sm)" }}
                    >
                      {t(meta.cadence)} ·{" "}
                      <Link href={meta.href}>{meta.href}</Link>
                    </div>
                  </td>
                  {/* col-block:过期时这格有徽章 + 影响说明两个子元素,窄屏堆叠卡
                      里整块左对齐(与心跳表同一个理由)。 */}
                  <td className="col-block" data-label={t("状态")}>
                    <Pill l={l} t={t} />
                    {l.stale && (
                      <div
                        className="ds-hint cell-wrap"
                        style={{ marginTop: 4, fontSize: "var(--t-sm)" }}
                      >
                        {t(meta.impact)}
                      </div>
                    )}
                  </td>
                  <td
                    className="is-right"
                    data-label={t("数据更新")}
                    title={
                      l.dueBy != null
                        ? t("{t} 以后还没有新数据就算过期", {
                            t: clock(l.dueBy),
                          })
                        : undefined
                    }
                    style={{ whiteSpace: "nowrap" }}
                  >
                    {l.lastOkAt == null || l.ageSec == null ? (
                      <span className="faint">—</span>
                    ) : (
                      // 包一层 span,窄屏堆叠卡里「数据多旧 / 允许多旧」才不被拆开。
                      <span>
                        {durText(l.ageSec)}{" "}
                        {l.dueBy != null && (
                          <span
                            className="ds-hint"
                            style={{ fontSize: "var(--t-sm)" }}
                          >
                            / {durText(l.dueBy - l.lastOkAt)}
                          </span>
                        )}
                      </span>
                    )}
                  </td>
                  <td
                    className="is-right"
                    data-label={t("上一轮")}
                    title={l.run ? clock(l.run.finishedAt) : undefined}
                    style={{ whiteSpace: "nowrap" }}
                  >
                    {l.run == null ? (
                      <span className="faint">—</span>
                    ) : (
                      durText(Math.max(0, now - l.run.finishedAt))
                    )}
                  </td>
                  <td
                    className="is-right"
                    data-label={t("上一轮失败")}
                    style={{ whiteSpace: "nowrap" }}
                  >
                    {failed == null ? <span className="faint">—</span> : failed}
                  </td>
                </tr>
              );
            })
          )}
        </tbody>
      </table>
      {/* 卡底说明条:为什么单列、过期线是谁的、表里的数怎么读、— 是什么。 */}
      <div className="note-strip">
        {t(
          "这几条循环只喂展示页，刻意不打心跳：停了不让 /api/health 变红，告警、信号和投递照常。",
        )}{" "}
        {t(
          "过期线就是各页面自己标「数据旧了」的那条；「数据更新」是数据多旧 / 允许多旧。",
        )}{" "}
        {t("表内的 — 是「判不了」不是零：还没有这一轮或这份数据。")}
      </div>
    </div>
  );
}

/** 页头下方的红条:哪几个展示页的数据过期了(与心跳停跳的红条分开说)。 */
export function DisplayLoopsCallout({
  report,
}: {
  report: DisplayLoopsReport | null;
}) {
  const { t } = useLang();
  const stale = report?.loops.filter((l) => l.stale) ?? [];
  if (stale.length === 0) return null;
  return (
    <div
      className="ds-callout ds-callout--error"
      style={{ marginBottom: "var(--s-5)" }}
    >
      {t(
        "展示页数据过期：{list}。这几条循环只喂展示页，不计入上面的整体状态。",
        {
          list: stale
            .map((l) => t(DISPLAY_LOOP_META[l.loop]?.label ?? l.loop))
            .join(" · "),
        },
      )}
    </div>
  );
}

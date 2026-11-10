"use client";

import { useCallback, useEffect, useState } from "react";
import type { DisplayLoopsReport } from "../../lib/displayLoops";
import type { UpstreamLagHistory } from "../../lib/upstreamLag";
import type { UpstreamStatusReport } from "../../lib/upstreamStatus";
import { useLang } from "../i18n";
import { loopMeta } from "../loopMeta";
import {
  CopyButton,
  LoadError,
  PageHead,
  RefreshControl,
  StatCard,
  StatusDot,
} from "../ui";
import { DisplayLoopsCallout, DisplayLoopsCard } from "./DisplayLoopsSection";
import { durText } from "./format";
import { UpstreamLagCard } from "./UpstreamLagCard";
import {
  UpstreamCard,
  UpstreamKpi,
  UpstreamSlowCallout,
} from "./UpstreamSection";

// /status —— 公开状态页(参考 status.claude.com 的信息层次:整体横幅 →
// 逐组件状态 → 事实脚注)。
//
// 为什么它是公开的,而 /manage 现在整页要令牌:这两类信息的受众根本不同。
// 「引擎还活着吗」是**每一个订阅方都有权随时知道**的事实 —— 信号 feed 的
// healthy 位、TG 频道的沉默、webhook 的停投,全都指向这一个问题;把它藏在
// 运营令牌后面,等于让订阅方只能靠猜。而「哪些档位放开了推送、TG 连败几次、
// 有几个 key、存证链到哪一天」是运营内部事,不该对外。
//
// 数据源是既有的公开 /api/health(docker healthcheck 与外部 uptime 探针也
// 用它)。
//
// 历史连续性(60 天条带 + 30 天起算时钟,/api/continuity):数据来自共识
// 循环逐轮落库的实测时间戳(cycle_metrics,每 5 分钟真实一行)—— 每一格
// 都有原始行背书,不是推测式 uptime。heartbeats 仍只存当日计数,所以逐
// 循环的 uptime 曲线依旧不提供:状态页一旦有一个编的数字,它剩下的每个
// 数字都不值钱了 —— 只画有真序列背书的那一条。
//
// 上游健康度(2026-11-03,/api/upstream):Polymarket Data API 自报的数据延迟。
// 页面数据看起来旧时,心跳表答「本站的循环停没停」,这一格答「上游慢没慢」——
// 两个问题分开摆,读者不用猜是哪一边。读数和判断见 ./UpstreamSection.tsx。
//
// 展示页的数据与 24 小时延迟曲线(第二轮 U11,2026-11-04):持仓快照、组合单、
// 未平仓量、重仓市场结算进度、行情快照这几条循环刻意不打心跳,心跳表里没有它们;/api/display-loops 把它们的上一轮
// 和数据时刻单列一块(./DisplayLoopsSection.tsx),**不进** /api/health、不改徽章的
// 颜色 —— 过期时页头那句话不再说「全部」正常,另起一条红条点名是哪几页。引擎每分钟
// 记一行上游延迟,/api/upstream/history 读近 24 小时画成曲线(./UpstreamLagCard.tsx)。

const REFRESH_MS = 30_000;

interface LoopStatus {
  loop: string;
  lastTs: number | null;
  ageSec: number | null;
  staleAfterSec: number;
  stale: boolean;
  missing?: boolean;
  cycles?: number;
  maxGapSec?: number;
}

interface HealthReport {
  ok: boolean;
  nowSec: number;
  loops?: LoopStatus[];
  staleLoops?: string[];
  reason?: string;
  startedAt?: number | null;
  error?: string;
}

interface ContinuityDay {
  day: string;
  status: "covered" | "gap" | "partial" | "pre" | "pending";
  cycles: number;
  maxGapSec: number;
}

interface ContinuityReport {
  gateDays: number;
  tolSec: number;
  recordStartDay: string | null;
  days: ContinuityDay[];
  streakDays: number;
  streakStartDay: string | null;
  streakClipped: boolean;
  todayCoveredSoFar: boolean;
  gateReached: boolean;
}

export default function StatusPage() {
  const { t, lang } = useLang();
  const [health, setHealth] = useState<HealthReport | null>(null);
  const [cont, setCont] = useState<ContinuityReport | null>(null);
  const [upstream, setUpstream] = useState<UpstreamStatusReport | null>(null);
  const [display, setDisplay] = useState<DisplayLoopsReport | null>(null);
  const [lag, setLag] = useState<UpstreamLagHistory | null>(null);
  // 网络失败与「引擎停跳」是两件事:前者是本页自己没拿到数据,后者是被
  // 监控的东西死了。混成一个红条会让读者以为服务挂了,而其实只是他断网。
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [refreshedAt, setRefreshedAt] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  // 嵌入代码要绝对地址,而 SSR 阶段没有 window —— 挂载后再补,避免水合错位。
  const [origin, setOrigin] = useState("");
  useEffect(() => setOrigin(window.location.origin), []);

  const load = useCallback(async () => {
    setLoading(true);
    // 上游读数单独走、不挡刷新指示:冷缓存时它要等上游答复(超时最长十几秒),
    // 而刷新指示说的是本站自己的读数。拿不到就保留上一次的读数 ——
    // /api/upstream 自己总是答 200(上游没答上来也写在读数里),到这里的失败
    // 只会是本页断网,那由下面的 /api/health 报。
    void (async () => {
      try {
        const res = await fetch("/api/upstream");
        if (res.ok) setUpstream((await res.json()) as UpstreamStatusReport);
      } catch {
        /* 见上 */
      }
    })();
    // 延迟曲线一分钟才多一行,接口允许浏览器缓存 60 秒;同样单独走、拿不到保留旧的。
    void (async () => {
      try {
        const res = await fetch("/api/upstream/history");
        if (res.ok) setLag((await res.json()) as UpstreamLagHistory);
      } catch {
        /* 见上 */
      }
    })();
    try {
      // /api/health 在停跳时返回 503 —— 那是**有效响应**,照常解析。
      const res = await fetch("/api/health");
      const body = (await res.json()) as HealthReport;
      setHealth(body);
      setFetchError(null);
      setRefreshedAt(Math.floor(Date.now() / 1000));
    } catch (e) {
      setFetchError(e instanceof Error ? e.message : String(e));
    }
    try {
      // 连续性区独立取数:失败时保留上一次成功结果,不打扰主状态横幅。
      const res = await fetch("/api/continuity");
      if (res.ok) setCont((await res.json()) as ContinuityReport);
    } catch {
      /* 见上 —— 拿不到就先不渲染/保留旧值 */
    }
    try {
      // 展示型循环同理:失败保留旧值,网络问题由上面的 /api/health 报。
      const res = await fetch("/api/display-loops");
      if (res.ok) setDisplay((await res.json()) as DisplayLoopsReport);
    } catch {
      /* 见上 */
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [load]);

  const loops = health?.loops ?? [];
  // 异常组件列表 —— 页头徽章的计数与红条里的点名共用同一份,不会出现
  // 「说 2 个异常却只列出 1 个」这种自相矛盾。
  const degraded = loops.filter((l) => l.stale);
  // 展示页的数据过期不改徽章颜色(它不进 /api/health),但页头不能再说「全部」正常。
  const displayStale = display?.loops.filter((l) => l.stale).length ?? 0;
  const uptimeDays =
    health?.startedAt != null
      ? Math.max(0, (Math.floor(Date.now() / 1000) - health.startedAt) / 86_400)
      : null;

  const tone = health == null ? "muted" : health.ok ? "up" : "down";
  // 状态页只认绿 / 红 / 灰三态 —— 多一档颜色就多一次「这个黄的到底算不算
  // 事」的犹豫。三态用状态点表达(2026-10-30 起不再用 ✅ / ❌ / ⏳:徽章本身
  // 已经是绿 / 红,emoji 只是把同一个意思再说一遍)。
  const toneDot = tone === "up" ? "ok" : tone === "down" ? "bad" : "idle";
  // 24 小时制,与顶栏时钟和其余各页的「HH:MM:SS 更新」一致。不传 locale
  // 会跟着浏览器走,英文系统上成了「9:36:31 AM」,顶栏却是「09:36:31」。
  const refreshedLabel =
    refreshedAt != null
      ? new Date(refreshedAt * 1000).toLocaleTimeString(
          lang === "en" ? "en-US" : "zh-CN",
          { hour12: false },
        )
      : null;
  // 徽章只有绿 / 红两类。tone === "muted"（还没取到数据）不走徽章,见页头。
  const tonePill =
    tone === "down"
      ? "status-pill status-pill--down"
      : "status-pill status-pill--up";
  const headline =
    health == null
      ? t("正在获取状态…")
      : health.ok
        ? displayStale > 0
          ? t("核心循环正常 · {n} 个展示页数据过期", { n: displayStale })
          : t("全部系统正常运行")
        : degraded.length > 0
          ? t("{n} 个组件异常", { n: degraded.length })
          : t("引擎未在运行");

  return (
    <main className="ds-main status-page">
      {/* 页头 —— 标题旁是整体状态徽章(这页要回答的那一个问题),动作位是
          全站统一的刷新控件(状态页轮询不可关,只显示间隔)。旧皮那条整幅
          彩色横幅在这套皮里没有位置:层级只来自 1px 分格线,不来自大色块。 */}
      <PageHead
        title={t("系统状态")}
        aside={
          tone === "muted" ? (
            // 「还没取到数据」不摆徽章:徽章只有绿/红/琥珀/蓝/灰底五类语义,
            // 没有「还不知道」这一档;裸 .status-pill 会变成第六种药丸。
            // 降成 13px 提示文字 + 灰色状态点。
            <span className="ds-hint">
              <StatusDot tone="idle" />
              {headline}
            </span>
          ) : (
            <span
              className={tonePill}
              style={{
                height: 28,
                padding: "0 var(--s-3)",
                borderRadius: 8,
                fontSize: "var(--t-base)",
              }}
            >
              <StatusDot tone={toneDot} />
              {headline}
            </span>
          )
        }
        desc={t(
          "监控引擎各循环的实时心跳。信号 feed 的 healthy 位与本页同源。",
        )}
        actions={
          <RefreshControl
            updatedAt={refreshedLabel}
            loading={loading}
            failed={fetchError != null}
            intervalLabel={t("每 30 秒自动刷新")}
            onRefresh={() => void load()}
          />
        }
      />

      {/* 口径与异常声明放在数据「前面」，不放脚注。
          网络失败（琥珀）与引擎停跳（红）永远是两条，不合并成一个红条。 */}
      {fetchError && (
        <div style={{ marginBottom: "var(--s-5)" }}>
          <LoadError
            tone="warn"
            error={fetchError}
            staleAt={refreshedLabel}
            autoRetry
            onRetry={() => void load()}
          />
        </div>
      )}

      {health != null && !health.ok && (
        <div
          className="ds-callout ds-callout--error"
          style={{ marginBottom: "var(--s-5)" }}
        >
          {degraded.length > 0
            ? t("停跳组件：{list}", {
                list: degraded
                  .map((l) => t(loopMeta(l.loop).label))
                  .join(" · "),
              })
            : (health.reason ?? health.error ?? t("引擎未在运行"))}
        </div>
      )}

      <DisplayLoopsCallout report={display} />

      <UpstreamSlowCallout report={upstream} engineOk={health?.ok === true} />

      {/* 四格 KPI（状态页页型）—— 运行时长 / 数据连续性 / 今日断档 /
          上游数据延迟。值 18px 常规字重、与正文同字体，不加粗、不放大、
          不用等宽。窄屏两两一行，四格正好排满。 */}
      <section className="kpi" style={{ marginBottom: "var(--s-5)" }}>
        <StatCard label={t("运行时长")}>
          <div className="kpi-value">
            <StatusDot tone={toneDot} />
            {uptimeDays != null ? (
              t("{d} 天", { d: uptimeDays.toFixed(1) })
            ) : (
              <span className="faint">—</span>
            )}
          </div>
          <div className="kpi-sub">{t("本次进程连续运行")}</div>
        </StatCard>

        <StatCard label={t("数据连续性")}>
          <div
            className="kpi-value"
            style={
              cont
                ? {
                    color: cont.gateReached ? "var(--ww-up)" : "var(--ww-link)",
                  }
                : undefined
            }
          >
            {cont ? (
              t("{n} / {g} 天", {
                n: `${cont.streakClipped ? "≥" : ""}${cont.streakDays}`,
                g: cont.gateDays,
              })
            ) : (
              <span className="faint">—</span>
            )}
          </div>
          {/* 副行只说「还差几天」；起算日进 title —— 它不改变这个数怎么读，
              而条带上第一格绿色就是它。 */}
          <div
            className="kpi-sub"
            title={
              cont != null && !cont.gateReached && cont.streakDays > 0
                ? t("连续覆盖起算日 {d}（UTC）", {
                    d: cont.streakStartDay ?? "—",
                  })
                : undefined
            }
          >
            {cont == null
              ? t("连续性数据未就绪")
              : cont.gateReached
                ? t("已达标 · 自 {d} 起连续覆盖", {
                    d: cont.streakStartDay ?? "—",
                  })
                : cont.streakDays > 0
                  ? t("还差 {n} 天可重推阈值", {
                      n: cont.gateDays - cont.streakDays,
                    })
                  : t("连续覆盖尚未形成 —— 从下一个完整 UTC 日重新起算")}
          </div>
        </StatCard>

        <StatCard label={t("今日断档")}>
          <div
            className="kpi-value"
            style={
              cont != null && !cont.todayCoveredSoFar
                ? { color: "var(--ww-down)" }
                : undefined
            }
          >
            {cont == null ? (
              <span className="faint">—</span>
            ) : cont.todayCoveredSoFar ? (
              t("0 次")
            ) : (
              t("已出现断档")
            )}
          </div>
          <div className="kpi-sub">
            {cont == null
              ? t("连续性数据未就绪")
              : t("相邻两轮间隔超过 {t} 即记断档", { t: durText(cont.tolSec) })}
          </div>
        </StatCard>

        <UpstreamKpi report={upstream} />
      </section>

      {/* 30 天起算时钟 —— 卡内标题条 → 格子条 → 图例 → 卡底口径条。
          条带每一格背后都是 cycle_metrics 的原始行，不是推测式 uptime。
          overflow:hidden 是必需的：标题条的下边线与卡底说明条的灰底都要被
          12px 圆角裁住，否则卡片四角会被方角的条子顶掉。 */}
      <section
        className="ds-card"
        style={{ marginBottom: "var(--s-5)", overflow: "hidden" }}
      >
        <div className="card-bar" style={{ fontWeight: 600 }}>
          {t("30 天起算时钟 · 按 UTC 日历日")}
        </div>

        {/* 三种缺数据的成因分开说：还没取到 / 取到了但库里没有循环记录 /
            有记录。空态永远给内容和出路，不整块消失 —— 卡片凭空出现或
            消失会让页面在数据到达时整屏跳动。 */}
        {cont == null ? (
          <div style={{ padding: "18px var(--s-4)" }}>
            <div className="ds-empty">
              <div>{t("连续性数据尚未就绪")}</div>
            </div>
          </div>
        ) : (
          <>
            {cont.recordStartDay == null ? (
              <div style={{ padding: "18px var(--s-4)" }}>
                <div className="ds-empty">
                  <div>
                    {t(
                      "尚无循环记录 —— 引擎从未在这个库上跑过共识循环；落下第一轮时间戳后这里会出现第一格。",
                    )}
                  </div>
                </div>
              </div>
            ) : (
              <>
                <div style={{ padding: "18px var(--s-4)" }}>
                  <div className="cont-strip">
                    {cont.days.map((d) => (
                      <span
                        key={d.day}
                        className={`cont-cell cont-cell--${d.status}`}
                        title={
                          d.status === "covered"
                            ? t("{d} · 覆盖 · {n} 轮", {
                                d: d.day,
                                n: d.cycles,
                              })
                            : d.status === "gap"
                              ? t("{d} · 断档 · 最长停顿 {t}", {
                                  d: d.day,
                                  t: durText(d.maxGapSec),
                                })
                              : d.status === "partial"
                                ? t("{d} · 记录起点日（从中途开始，不计入）", {
                                    d: d.day,
                                  })
                                : d.status === "pre"
                                  ? t("{d} · 早于记录起点", { d: d.day })
                                  : t("{d} · 今天 · 进行中", { d: d.day })
                        }
                      />
                    ))}
                  </div>
                  <div className="cont-legend">
                    <span>
                      <span className="cont-cell cont-cell--covered" />{" "}
                      {t("覆盖")}
                    </span>
                    <span>
                      <span className="cont-cell cont-cell--gap" /> {t("断档")}
                    </span>
                    <span>
                      <span className="cont-cell cont-cell--partial" />{" "}
                      {t("起点日")}
                    </span>
                    <span>
                      <span className="cont-cell cont-cell--pre" />{" "}
                      {t("无记录")}
                    </span>
                    <span>
                      <span className="cont-cell cont-cell--pending" />{" "}
                      {t("今天")}
                    </span>
                  </div>
                  {origin && (
                    <details style={{ marginTop: "var(--s-4)" }}>
                      <summary
                        className="ds-hint"
                        style={{ cursor: "pointer" }}
                      >
                        {t("嵌入此徽章")}
                      </summary>
                      <div className="embed-snippet">
                        <code>{`<iframe src="${origin}/embed/status" width="360" height="96" style="border:0" loading="lazy" title="WhaleWatch status"></iframe>`}</code>
                        <CopyButton
                          text={`<iframe src="${origin}/embed/status" width="360" height="96" style="border:0" loading="lazy" title="WhaleWatch status"></iframe>`}
                        />
                      </div>
                      <div className="ds-hint">
                        {t(
                          "嵌入卡 60 秒缓存、无脚本、自带署名回链；加 ?theme=dark 得深色版。",
                        )}
                      </div>
                    </details>
                  )}
                </div>

                {/* 卡底一行。断档判据（相邻两轮间隔 > tol）已在上方「今日
                    断档」KPI 副行说过、「按 UTC 日历日」已在本卡标题条说过，
                    这里只留读条带时缺不了的两条：起点在哪、跨午夜怎么算，
                    外加 30 天闸门攒够之后会发生什么。 */}
                <div className="note-strip">
                  {t(
                    "记录始于 {d}；跨午夜的断档两天都不计入。攒满 {n} 个不间断 UTC 日后重推所有策略阈值。",
                    { d: cont.recordStartDay, n: cont.gateDays },
                  )}
                </div>
              </>
            )}
          </>
        )}
      </section>

      {/* 心跳表 —— 行没有任何行级强调（无左边线、无字号跳档、无整行染色），
          轻重全靠状态徽章的颜色。 */}
      <div className="ds-table-wrap">
        <table className="ds-table">
          <thead>
            {/* 列宽照设计稿 15：循环名自适应（1fr）· 状态 110 · 最近心跳 120
                · 今日轮次 110 · 今日最长停顿 110。不给宽度时 auto layout 会让
                停跳那格的「影响说明」把状态列撑到 400px、循环名列反被挤扁 ——
                与设计稿的比例正好相反。表头永远 nowrap（全局 .ds-table th 已给），
                所以 width 只是分配倾向，长译文不会被截断。 */}
            <tr>
              <th>{t("循环")}</th>
              <th style={{ width: 110 }}>{t("状态")}</th>
              <th className="is-right" style={{ width: 120 }}>
                {t("最近心跳")}
              </th>
              <th className="is-right" style={{ width: 110 }}>
                {t("今日轮次")}
              </th>
              <th className="is-right" style={{ width: 110 }}>
                {t("今日最长停顿")}
              </th>
            </tr>
          </thead>
          <tbody>
            {loops.length === 0 ? (
              <tr>
                <td colSpan={5} style={{ padding: "var(--s-3) var(--s-4)" }}>
                  {/* 加载态只说「加载中…」—— 副行再写一遍「正在读取
                      /api/health」是同一句话说两遍。空态的副行留着，它给的是
                      出路（等一个循环周期）而不是复述。 */}
                  <div className="ds-empty">
                    <div>
                      {health == null ? t("加载中…") : t("无循环心跳记录")}
                    </div>
                    {health != null && (
                      <div
                        className="ds-hint"
                        style={{ marginTop: "var(--s-1)" }}
                      >
                        {t(
                          "引擎还没写过心跳 —— 若它刚重启，等一个循环周期再看。",
                        )}
                      </div>
                    )}
                  </div>
                </td>
              </tr>
            ) : (
              loops.map((l) => {
                const meta = loopMeta(l.loop);
                return (
                  <tr key={l.loop}>
                    {/* 循环名 + 节奏副行。副行是 12px（表内副行统一档），
                        不是 13px —— 它跟主行是同一件事的两半，不该看起来
                        像另一句说明。循环名走 .cell-wrap：名字永不截断。 */}
                    <td className="cell-wrap">
                      <div>{t(meta.label)}</div>
                      <div
                        className="ds-hint"
                        style={{ marginTop: 2, fontSize: "var(--t-sm)" }}
                      >
                        {t(meta.cadence)}
                      </div>
                    </td>
                    {/* col-block：停跳时这格有两个子元素（徽章 + 影响说明），
                        ≤640 的堆叠卡默认把 td 摊成 [标签][内容] 一行右对齐，
                        影响说明会被挤到徽章右侧只剩两百来像素。改成整块左对齐，
                        标签独占一行、说明落回徽章下方。 */}
                    <td className="col-block" data-label={t("状态")}>
                      {l.stale ? (
                        <>
                          <span
                            className="status-pill status-pill--down"
                            style={{ gap: "var(--s-1)" }}
                          >
                            {l.missing ? t("从未启动") : t("停跳")}
                          </span>
                          {/* 停顿时说清楚「你会少看到什么」——「outcome_backfill
                              stale」对读者毫无意义,「战绩会停在旧数字」才有。 */}
                          <div
                            className="ds-hint cell-wrap"
                            style={{ marginTop: 4, fontSize: "var(--t-sm)" }}
                          >
                            {t(meta.impact)}
                          </div>
                        </>
                      ) : l.missing ? (
                        // 刚启动、还在宽限期内没跑完第一轮:没有心跳就不亮绿
                        // (2026-10-30,与告警页推送通道「未验证」同一条规矩)。
                        <span
                          className="status-pill"
                          style={{ gap: "var(--s-1)" }}
                          title={t(
                            "引擎刚启动，这个循环还没跑完第一轮；超过阈值仍没有心跳会改判「从未启动」。",
                          )}
                        >
                          {t("等待首轮")}
                        </span>
                      ) : (
                        <span
                          className="status-pill status-pill--up"
                          style={{ gap: "var(--s-1)" }}
                        >
                          {t("正常")}
                        </span>
                      )}
                    </td>
                    <td
                      className="is-right"
                      data-label={t("最近心跳")}
                      title={t("阈值 {n}", { n: durText(l.staleAfterSec) })}
                      style={{ whiteSpace: "nowrap" }}
                    >
                      {l.missing ? (
                        <span className="faint">—</span>
                      ) : (
                        // 包一层 span:窄屏堆叠卡把 td 排成 flex 两端对齐,不包
                        // 「0s」和「/ 5m」会被当成两项拆到一左一右。
                        <span>
                          {durText(l.ageSec)}{" "}
                          <span
                            className="ds-hint"
                            style={{ fontSize: "var(--t-sm)" }}
                          >
                            / {durText(l.staleAfterSec)}
                          </span>
                        </span>
                      )}
                    </td>
                    <td
                      className="is-right"
                      data-label={t("今日轮次")}
                      style={{ whiteSpace: "nowrap" }}
                    >
                      {l.cycles == null || l.missing ? (
                        <span className="faint">—</span>
                      ) : (
                        l.cycles.toLocaleString()
                      )}
                    </td>
                    <td
                      className="is-right"
                      data-label={t("今日最长停顿")}
                      style={{ whiteSpace: "nowrap" }}
                    >
                      {l.maxGapSec == null || l.missing ? (
                        <span className="faint">—</span>
                      ) : (
                        durText(l.maxGapSec)
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>

        {/* 卡底说明条 —— 灰底 13px/1.6，压到一行。三句都必须留：为什么
            「今日轮次」每天归零、这些数是实测还是推测、表内的 — 怎么读。
            整条只有一处 600 字重，那句是本页的立论。 */}
        <div className="note-strip">
          {t("心跳表只留当日计数，跨日历史由上方连续性区重建。")}{" "}
          <strong style={{ fontWeight: 600, color: "var(--ww-text)" }}>
            {t("每一格都有原始行背书，不做推测式 uptime。")}
          </strong>{" "}
          {t("表内的 — 是「判不了」不是零：当日无可用计数。")}
        </div>
      </div>

      <DisplayLoopsCard report={display} />

      <UpstreamCard report={upstream} />

      <UpstreamLagCard history={lag} />
    </main>
  );
}

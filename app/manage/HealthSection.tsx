"use client";

import { fmtLatency, LATENCY_LABEL } from "../../lib/alertLatency";
import Link from "next/link";
import type { AdminSignalOverview } from "../../lib/adminOverview";
import {
  attentionRoutes,
  routeLine,
  UPSTREAM_ROUTES,
} from "../../lib/upstreamRoutes";
import { loopMeta } from "../loopMeta";
import { StatCard, Tag } from "../ui";
import { Dot, SectionHead } from "./bits";
import { lagIsSlow, lagOverText, lagText } from "./orderEngineView";
import { reconcileCardView } from "./reconcileView";
import { upstreamAlarmLines } from "./upstreamAlarmView";
import { agoText } from "./shared";

// 区块:健康度。引擎循环心跳(/api/health,页面统一拉取后传入 —— 与状态条
// 共用同一次请求)+ TG 发送健康/投递通道积压/存证链/备份日(运营概览 ops,
// 以 kpi-card 网格呈现,与站内 KPI 词汇一致)。

interface LoopStatus {
  loop: string;
  lastTs: number | null;
  ageSec: number | null;
  staleAfterSec: number;
  stale: boolean;
  missing?: boolean;
}

export interface HealthReport {
  ok: boolean;
  loops?: LoopStatus[];
  staleLoops?: string[];
  reason?: string;
  error?: string;
}

// 循环名走共享的 app/loopMeta —— 这里和公开状态页 /status 各维护一份时,
// 引擎新加的循环(delivery 就是后加的)总有一处会漏改成裸 key。
const CH_LABEL: Record<string, string> = {
  tg_paid: "付费频道(实时)",
  tg_public: "公开频道(延迟)",
};

// 速率:低于 10 给一位小数(0.3 次/分与 0 次/分是两种状态),高于 10 取整。
const upstreamRate = (n: number): string =>
  n >= 10 ? Math.round(n).toLocaleString("en-US") : n.toFixed(1);

// 均耗:没有调用就没有均值 —— 「—」不是 0ms。
const avgMs = (c: { calls: number; ms: number }): string =>
  c.calls > 0 ? `${Math.round(c.ms / c.calls)}ms` : "—";

export default function HealthSection({
  health,
  ops,
}: {
  health: HealthReport | null;
  ops: AdminSignalOverview["ops"] | null;
}) {
  // 结算对账卡的色/句由纯函数决定(./reconcileView,有测试);这里只负责摆。
  const reconcile = ops ? reconcileCardView(ops.settlementReconcile) : null;
  // 上游停用登记(W10):要人看的路由各一行(纯数据,不读接口)。
  const routeAlerts = attentionRoutes().map((r) =>
    routeLine(r, Math.floor(Date.now() / 1000)),
  );
  // 上游故障告警(W9):出事的调用点各一行,卡的数值染红。
  const alarmLines = ops
    ? upstreamAlarmLines(ops.upstreamAlarms, Math.floor(Date.now() / 1000))
    : [];
  return (
    <section
      id="health"
      className="ds-card"
      style={{
        marginBottom: "var(--s-5)",
        padding: "var(--s-5)",
        scrollMarginTop: "var(--s-6)",
      }}
    >
      <SectionHead
        title="🩺 健康度"
        hint={
          // 「心跳/停跳阈值是什么」已写在下方两个列头的 title 里(设计系统的
          // (?) 提示那套做法),这里只留读数来源与那条公开出口。
          <>
            {"这份读数与订阅方看到的是同一份(同一次 /api/health) —— "}
            <Link href="/status">公开状态页 →</Link>
          </>
        }
        aside={
          health &&
          (health.ok ? (
            <Tag variant="up">✅ 全部循环正常</Tag>
          ) : health.staleLoops?.length ? (
            // 徽章是 22px 定高 + nowrap 的,只装得下状态词:停跳的是哪几个循环
            // 由下方表格的「状态」列逐行说,这里只报个数。此前这里塞的是
            // staleLoops.join() / reason / error —— 后两者是 61 字符的英文长句
            // 与 SQLite 报错原文,会把徽章横向撑出卡片。
            <Tag variant="down">{health.staleLoops.length} 个循环停跳</Tag>
          ) : (
            <Tag variant="down">异常</Tag>
          ))
        }
      />
      {/* 服务端的原话(reason / error)是长文,归说明位不归徽章 —— 红色说明条
          能换行,也能完整显示 SQLite 的报错。 */}
      {health && !health.ok && (health.reason || health.error) && (
        <div
          className="ds-callout ds-callout--error"
          style={{ marginBottom: "var(--s-4)", overflowWrap: "anywhere" }}
        >
          {health.reason ?? health.error}
        </div>
      )}
      {!health ? (
        <div className="ds-empty">
          {"还没拿到 /api/health 的回应。"}
          <div style={{ marginTop: "var(--s-2)" }}>
            {"持续空白通常是引擎进程没起来 —— "}
            <Link href="/status">公开状态页 →</Link>
          </div>
        </div>
      ) : !health.loops || health.loops.length === 0 ? (
        // 「引擎从没跑过」正是最该说清的一屏 —— 此前这里整块求值成 false,
        // 表格区域什么都不渲染,只剩区块头那枚红徽章。
        <div className="ds-empty" style={{ marginBottom: "var(--s-4)" }}>
          {"这份回应里没有任何循环心跳。"}
          <div style={{ marginTop: "var(--s-2)" }}>
            {
              "引擎每轮成功跑完才写心跳 —— 一条都没有,通常是进程没起来,或它跑的不是这个库。"
            }
            <Link href="/status">公开状态页 →</Link>
          </div>
        </div>
      ) : (
        <div style={{ marginBottom: "var(--s-4)", overflowX: "auto" }}>
          <table className="ds-table">
            {/* 有口径的列头把口径写进 title —— 设计系统里那枚 (?) 提示的
                文字部分,鼠标停住即读,不占列宽。 */}
            <thead>
              <tr>
                <th>循环</th>
                <th title="引擎上一次给这个循环写心跳的时刻">最近心跳</th>
                <th
                  className="is-right"
                  title="超过这个时长还没写心跳,该循环判停跳"
                >
                  停跳阈值
                </th>
                <th>状态</th>
              </tr>
            </thead>
            <tbody>
              {health.loops.map((l) => (
                <tr key={l.loop}>
                  <td style={{ whiteSpace: "nowrap" }}>
                    {loopMeta(l.loop).label}
                    <span className="muted"> · {loopMeta(l.loop).cadence}</span>
                  </td>
                  {/* data-label 是窄屏堆叠卡的行首标签(表头此时只留给读屏)。
                      首列循环名不带 label —— 它在堆叠态是卡头。 */}
                  <td data-label="最近心跳">
                    {l.missing ? (
                      // 「从未心跳」是判不了,不是 0 分钟前 —— 用 faint 与
                      // 真实读数分家。
                      <span className="faint">从未心跳</span>
                    ) : (
                      agoText(l.lastTs)
                    )}
                  </td>
                  {/* 阈值是参数不是读数 —— 压到 muted,让「最近心跳」与
                      状态徽章占住注意力。 */}
                  <td className="is-right" data-label="停跳阈值">
                    <span className="muted">
                      {Math.round(l.staleAfterSec / 60)} 分钟
                    </span>
                  </td>
                  {/* 行没有任何行级强调:停跳的行不整行染红,只换徽章。 */}
                  <td data-label="状态">
                    {l.stale ? (
                      <Tag variant="down">停跳</Tag>
                    ) : (
                      <Tag variant="up">正常</Tag>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {ops ? (
        // KPI 分格卡此处住在一张卡里,去掉它自己的投影 —— 卡中卡会让这排
        // 读数看起来像另一块内容,而它是本区块的下半截。1px 边框与分格线
        // 已经够分层了。
        <div className="kpi" style={{ boxShadow: "none" }}>
          <StatCard label="Telegram 发送">
            {ops.tg == null ? (
              <>
                <div
                  className="kpi-value"
                  style={{ color: "var(--ww-text-faint)" }}
                >
                  —
                </div>
                <div className="kpi-sub">状态未知(无发送记录)</div>
              </>
            ) : ops.tg.failing ? (
              <>
                <div className="kpi-value" style={{ color: "var(--ww-down)" }}>
                  连败 {ops.tg.consecutiveSendFailures}
                </div>
                <div
                  className="kpi-sub"
                  title={ops.tg.lastErrorMessage ?? ""}
                  style={{ overflowWrap: "anywhere" }}
                >
                  {ops.tg.lastErrorMessage ?? ""}({agoText(ops.tg.lastErrorAt)})
                </div>
              </>
            ) : (
              <>
                <div className="kpi-value" style={{ color: "var(--ww-up)" }}>
                  正常
                </div>
                <div className="kpi-sub">
                  最近成功 {agoText(ops.tg.lastOkAt)}
                </div>
              </>
            )}
          </StatCard>
          <StatCard label="投递通道 · 积压">
            {ops.channels.length === 0 ? (
              <>
                <div
                  className="kpi-value"
                  style={{ color: "var(--ww-text-faint)" }}
                >
                  —
                </div>
                {/* 成因(env 未设频道且无活跃 webhook)写在下方那条琥珀条里,
                    KPI 副行只报事实。 */}
                <div className="kpi-sub">无已配置通道</div>
              </>
            ) : (
              <div style={{ marginTop: "var(--s-2)" }}>
                {ops.channels.map((c) => (
                  // 通道名是有意义的文本,不截断也不 nowrap —— 只有钱包地址与
                  // 交易哈希做首尾省略。这一格(当年还带 20px 图标位时)只剩 ≈134px,
                  // 而「● 公开频道(延迟) +30min · 积压 12」要 ≈225px:nowrap
                  // 会把它推进相邻 KPI 格里。
                  <div
                    key={c.key}
                    style={{ overflowWrap: "anywhere", lineHeight: 1.7 }}
                  >
                    <Dot tone={c.pendingEntries > 0 ? "warn" : "up"}>
                      {CH_LABEL[c.key] ?? c.key}
                      {c.minEmitAgeSec > 0 &&
                        ` +${Math.round(c.minEmitAgeSec / 60)}min`}
                      <span className="muted"> · 积压 </span>
                      {c.pendingEntries}
                    </Dot>
                  </div>
                ))}
              </div>
            )}
          </StatCard>
          {reconcile && (
            <StatCard label="结算对账 · 漏网">
              {/* 对账补齐次数(sigReconciled)只活在 worker stdout;这里是能直接
                  查库的读数:仓位已结算而台账未回填的行数。非零即高亮,并直接
                  给出排查入口 —— 不让运营者再去猜该 grep 哪段日志。 */}
              {/* 主 KPI 是漏网数,只按自己着色:红=漏网 · 琥珀=时间戳偏差 ·
                  正常态中性(0 是个计数,不是一场胜利,不标绿)。结算滞留另起
                  一行自己标红 —— 否则滞留非零会把一个「0」染红,像是漏网数出了
                  问题。说明句(sub)仍由 reconcileView 那个有测试的纯函数决定。 */}
              <div
                className="kpi-value"
                style={
                  ops.settlementReconcile.stray > 0
                    ? { color: "var(--ww-down)" }
                    : ops.settlementReconcile.tsMismatch7d > 0
                      ? { color: "var(--ww-warn)" }
                      : undefined
                }
              >
                {ops.settlementReconcile.stray}
              </div>
              <div className="kpi-sub">{reconcile.sub}</div>
              <div
                className="kpi-sub"
                style={
                  ops.settlementReconcile.tsMismatch7d > 0
                    ? { color: "var(--ww-warn)" }
                    : undefined
                }
              >
                近 7d 时间戳偏差 {ops.settlementReconcile.tsMismatch7d} 行
              </div>
              {/* 结算滞留:市场已终局(缓存 closed 且未争议)仓位却仍 open。
                  应恒为 0;非零 = 那一行结算不了,日志「结算滞留」行 /
                  scripts/settle-audit.ts 能直接给出仓 id 与原因。 */}
              <div
                className="kpi-sub"
                style={
                  ops.settlementReconcile.stuckOpen > 0
                    ? { color: "var(--ww-down)" }
                    : undefined
                }
              >
                结算滞留(市场已终局仍 open) {ops.settlementReconcile.stuckOpen}{" "}
                仓
              </div>
            </StatCard>
          )}
          <StatCard label="存证链(每日 digest)">
            {ops.digest.day ? (
              <>
                <div className="kpi-value">{ops.digest.day}</div>
                <div className="kpi-sub">
                  链尾 {ops.digest.tail?.slice(0, 12)}…
                </div>
              </>
            ) : (
              <>
                <div
                  className="kpi-value"
                  style={{ color: "var(--ww-text-faint)" }}
                >
                  —
                </div>
                <div className="kpi-sub">尚未生成(需已发布信号 + 公开频道)</div>
              </>
            )}
          </StatCard>
          <StatCard label="技能池(技能共识计票)">
            {ops.skillPool ? (
              <>
                <div className="kpi-value">
                  {ops.skillPool.eligible} / {ops.skillPool.candidates}
                </div>
                <div className="kpi-sub">
                  达标 / 候选钱包 · {ops.skillPool.day} 快照 ·{" "}
                  {agoText(ops.skillPool.computedAt)}
                </div>
                {ops.skillPool.stale && (
                  <Tag variant="down">已超 48h,技能共识停开</Tag>
                )}
                {!ops.skillPool.stale && ops.skillPool.eligible < 10 && (
                  <div className="kpi-sub">
                    达标不足 10 个,技能共识几乎开不出仓
                  </div>
                )}
              </>
            ) : (
              <>
                <div
                  className="kpi-value"
                  style={{ color: "var(--ww-text-faint)" }}
                >
                  尚未计算
                </div>
                <div className="kpi-sub">
                  每个 UTC 日 00:30 后首轮共识循环计算
                </div>
              </>
            )}
          </StatCard>
          <StatCard label="SQLite 每日快照">
            {ops.backupDay ? (
              <div className="kpi-value">{ops.backupDay}</div>
            ) : (
              <>
                <div
                  className="kpi-value"
                  style={{ color: "var(--ww-text-faint)" }}
                >
                  —
                </div>
                <div className="kpi-sub">尚未生成</div>
              </>
            )}
          </StatCard>
          {/* 上游预算:全站最稀缺资源的第一块仪表(限流层保护的单位就是它)。
              「—」= 引擎没落过计量行,与 0 次调用不是一回事。 */}
          <StatCard label="上游调用 · 近 1 小时">
            {ops.upstream.latestBucket == null ? (
              <>
                <div
                  className="kpi-value"
                  style={{ color: "var(--ww-text-faint)" }}
                >
                  —
                </div>
                <div className="kpi-sub">尚无计量行(引擎未落盘)</div>
              </>
            ) : (
              <>
                {/* 429 有值就染红:被限流意味着已经在花别人的配额。有调用点判为出事
                    (请求大半答 4xx,W9)也染红。 */}
                <div
                  className="kpi-value"
                  style={
                    ops.upstream.window.rateLimited > 0 || alarmLines.length > 0
                      ? { color: "var(--ww-down)" }
                      : undefined
                  }
                >
                  {upstreamRate(ops.upstream.callsPerMin)}
                  <span className="muted" style={{ fontSize: "0.72em" }}>
                    {" 次/分"}
                  </span>
                </div>
                <div className="kpi-sub">
                  {`合计 ${ops.upstream.window.calls.toLocaleString("en-US")} · 429 ${ops.upstream.window.rateLimited} · 4xx ${ops.upstream.window.clientErrors ?? 0} · 重试 ${ops.upstream.window.transient} · 出错 ${ops.upstream.window.errors}`}
                </div>
                {alarmLines.map((line) => (
                  <div
                    key={line}
                    className="kpi-sub"
                    style={{
                      color: "var(--ww-down)",
                      overflowWrap: "anywhere",
                    }}
                  >
                    {`⚠ ${line}`}
                  </div>
                ))}
                <div className="kpi-sub">
                  {`近 24h ${ops.upstream.day.calls.toLocaleString("en-US")} 次 · 均耗 ${avgMs(ops.upstream.day)}`}
                </div>
                {ops.upstream.topLabels.length > 0 && (
                  <div
                    className="kpi-sub"
                    style={{ overflowWrap: "anywhere", lineHeight: 1.7 }}
                  >
                    {ops.upstream.topLabels
                      .map((l) => `${l.label} ${l.calls}`)
                      .join(" · ")}
                  </div>
                )}
              </>
            )}
          </StatCard>
          {/* 上游停用登记(W10,lib/upstreamRoutes.ts):公告了停用、本站还没完全迁走的路由。
              登记是代码里的一张表,金丝雀每天拿实际碰到的路由和弃用响应头核对它。 */}
          <StatCard label="上游停用登记">
            <div
              className="kpi-value"
              style={
                routeAlerts.length > 0 ? { color: "var(--ww-warn)" } : undefined
              }
            >
              {routeAlerts.length}
              <span className="muted" style={{ fontSize: "0.72em" }}>
                {" 条要看"}
              </span>
            </div>
            {routeAlerts.map((line) => (
              <div
                key={line}
                className="kpi-sub"
                style={{ overflowWrap: "anywhere" }}
              >
                {line}
              </div>
            ))}
            <div className="kpi-sub">
              {`共登记 ${UPSTREAM_ROUTES.length} 条，金丝雀每天核对`}
            </div>
          </StatCard>
          {/* 链上大额成交对账(Y4,lib/chainFills.ts):链上吃单 ≥ $10k 的,本站成交流有没有漏。
              按金额算的漏掉比例过 1% 是「成交流漏大宗」(链上补读并入 T44),否则「没有发现漏」。旧版接口没有这一块。 */}
          {ops.chainFills && (
            <StatCard label="链上大额成交对账 · 近 7 天">
              {ops.chainFills.hours === 0 ? (
                <>
                  <div
                    className="kpi-value"
                    style={{ color: "var(--ww-text-faint)" }}
                  >
                    —
                  </div>
                  <div className="kpi-sub">还没有读数(引擎每小时读一次上一个整点小时)</div>
                </>
              ) : (
                <>
                  <div
                    className="kpi-value"
                    style={
                      ops.chainFills.verdict === "missing"
                        ? { color: "var(--ww-down)" }
                        : ops.chainFills.verdict === "thin"
                          ? { color: "var(--ww-text-faint)" }
                          : undefined
                    }
                  >
                    {ops.chainFills.missRate == null
                      ? "—"
                      : `${(ops.chainFills.missRate * 100).toFixed(2)}%`}
                    <span className="muted" style={{ fontSize: "0.72em" }}>
                      {ops.chainFills.verdict === "missing"
                        ? " 成交流漏大宗"
                        : ops.chainFills.verdict === "clean"
                          ? " 没有发现漏"
                          : " 样本不足"}
                    </span>
                  </div>
                  <div className="kpi-sub">
                    {`链上 ≥ $10k ${ops.chainFills.chainCount} 笔 · 本地对上 ${ops.chainFills.matched} · 接口才有 ${ops.chainFills.apiOnly} · 漏 ${ops.chainFills.missing} · 没查 ${ops.chainFills.unchecked}`}
                  </div>
                  <div className="kpi-sub">
                    {`${ops.chainFills.hours} 个小时:整小时 ${ops.chainFills.okHours} · 只扫了一段 ${ops.chainFills.partialHours} · 节点没读到 ${ops.chainFills.naHours}`}
                    {ops.chainFills.undecoded > 0 &&
                      ` · 认不出金额 ${ops.chainFills.undecoded} 条`}
                  </div>
                  {ops.chainFills.sample.slice(0, 2).map((tx) => (
                    <div
                      key={tx}
                      className="kpi-sub"
                      style={{ overflowWrap: "anywhere" }}
                    >
                      <a
                        href={`https://polygonscan.com/tx/${tx}`}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {`漏掉的:${tx.slice(0, 14)}…`}
                      </a>
                    </div>
                  ))}
                </>
              )}
            </StatCard>
          )}
          {/* 提醒延迟(Y25,lib/alertLatency.ts):从成交到提醒发出,按出口、类别、实时/延迟档拆开,近 7 天。
              /record 只给三类加延迟档一行;这里按出口看哪一路慢。旧版接口没有这一块。 */}
          {ops.alertLatency && (
            <StatCard label="提醒延迟 · 近 7 天(成交 → 发出)">
              {ops.alertLatency.byOutlet.length === 0 ? (
                <>
                  <div
                    className="kpi-value"
                    style={{ color: "var(--ww-text-faint)" }}
                  >
                    —
                  </div>
                  <div className="kpi-sub">还没有样本(每发出一条提醒记一笔)</div>
                </>
              ) : (
                ops.alertLatency.byOutlet.map((o) => (
                  <div key={`${o.outlet}-${o.kind}-${o.delayed}`} className="kpi-sub">
                    {`${o.outlet === "telegram" ? "Telegram" : "Discord"} · ${LATENCY_LABEL[o.kind]}${o.delayed ? " · 延迟档" : ""}:${o.n} 条,中位 ${fmtLatency(o.totalP50)},90 分位 ${fmtLatency(o.totalP90)}(读到 ${fmtLatency(o.readP50)} · 发出 ${fmtLatency(o.sendP50)})`}
                  </div>
                ))
              )}
            </StatCard>
          )}
          {/* 持仓行 metadata(Y3,lib/positionMeta.ts):上游 12-15 起每行带 module,本站认组合单仍靠推断。
              只读不用,两种判断不一致的比例在这里看;稳定后另起任务切换。旧版接口没有这一块。 */}
          {ops.positionMeta && (
            <StatCard label="持仓元数据比对 · 近 7 天">
              {ops.positionMeta.withModule === 0 ? (
                <>
                  <div
                    className="kpi-value"
                    style={{ color: "var(--ww-text-faint)" }}
                  >
                    —
                  </div>
                  <div className="kpi-sub">
                    {ops.positionMeta.rows > 0
                      ? `读了 ${ops.positionMeta.rows.toLocaleString("en-US")} 行持仓，都没带 module`
                      : "还没有落盘的读数"}
                  </div>
                </>
              ) : (
                <>
                  <div
                    className="kpi-value"
                    style={
                      ops.positionMeta.mismatch > 0
                        ? { color: "var(--ww-warn)" }
                        : undefined
                    }
                  >
                    {`${((ops.positionMeta.mismatchRate ?? 0) * 100).toFixed(2)}%`}
                    <span className="muted" style={{ fontSize: "0.72em" }}>
                      {" 不一致"}
                    </span>
                  </div>
                  <div className="kpi-sub">
                    {`带 module ${ops.positionMeta.withModule.toLocaleString("en-US")} / ${ops.positionMeta.rows.toLocaleString("en-US")} 行 · 不一致 ${ops.positionMeta.mismatch} · 组合单 metadata ${ops.positionMeta.comboByMeta} / 推断 ${ops.positionMeta.comboInferred}`}
                  </div>
                  <div className="kpi-sub" style={{ overflowWrap: "anywhere" }}>
                    {Object.entries(ops.positionMeta.modules)
                      .sort((a, b) => b[1] - a[1])
                      .map(([k, n]) => `${k} ${n.toLocaleString("en-US")}`)
                      .join(" · ")}
                    {ops.positionMeta.withInstrument > 0 &&
                      ` · 带 instrument ${ops.positionMeta.withInstrument}`}
                  </div>
                  {ops.positionMeta.samples.slice(0, 2).map((x) => (
                    <div
                      key={`${x.conditionId}-${x.module}`}
                      className="kpi-sub"
                      style={{ overflowWrap: "anywhere" }}
                    >
                      {`例：${x.conditionId.slice(0, 10)}… module ${x.module}，outcome_index ${String(x.outcomeIndex)}`}
                    </div>
                  ))}
                </>
              )}
            </StatCard>
          )}
          {/* 合单引擎的抓取延迟(拆单聚合 S10):收单只在间隔之外等 15 秒,超过它的
              成交多了就该加大宽限。「—」= 近 24 小时没有成交进合单,不是 0 秒。 */}
          <StatCard label="合单 · 抓取延迟(近 24 小时)">
            {ops.orderLag.n === 0 || ops.orderLag.p90 == null ? (
              <>
                <div
                  className="kpi-value"
                  style={{ color: "var(--ww-text-faint)" }}
                >
                  —
                </div>
                <div className="kpi-sub">近 24 小时没有成交进合单</div>
              </>
            ) : (
              <>
                {/* 超过 15 秒的占比过一成就染琥珀:宽限可能不够。 */}
                <div
                  className="kpi-value"
                  style={
                    lagIsSlow(ops.orderLag)
                      ? { color: "var(--ww-warn)" }
                      : undefined
                  }
                >
                  {ops.orderLag.p90}
                  <span className="muted" style={{ fontSize: "0.72em" }}>
                    {" 秒(九成)"}
                  </span>
                </div>
                <div className="kpi-sub">{lagText(ops.orderLag)}</div>
                <div className="kpi-sub">{lagOverText(ops.orderLag)}</div>
              </>
            )}
          </StatCard>
        </div>
      ) : (
        <div className="ds-empty">
          {"TG 发送 / 通道积压 / 存证 / 备份这四项来自运营概览,需要管理令牌。"}
          <div style={{ marginTop: "var(--s-2)" }}>
            {"上方的循环心跳表不需要令牌 —— "}
            <Link href="/status">公开状态页 →</Link>
          </div>
        </div>
      )}
      {/* 降级态口径写在数据下方的琥珀条里(readme §1.2)—— 三种成因必须能
          在同一张卡里区分,否则「—」会被读成 0。 */}
      <div
        className="ds-callout ds-callout--warn"
        style={{ marginTop: "var(--s-4)" }}
      >
        {
          "「—」是判不了不是零,三者都不是故障:无发送记录 = 这套 bot 还没发过;无已配置通道 = env 没设频道且无活跃 webhook;尚未生成 = 条件还没满足。"
        }
      </div>
    </section>
  );
}

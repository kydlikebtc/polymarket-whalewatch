"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { SeriesStatus } from "../../lib/seriesStatus";
import { StatCard, StatusDot, type StatusTone } from "../ui";
import { SectionHead } from "./bits";
import { clipError, sectionView } from "./sectionGate";
import { authHeaders } from "./shared";
import {
  agoText,
  boardsLine,
  clarifyLine,
  mmLine,
  flowLine,
  gateView,
  kalshiLine,
  perpsLine,
  perpsTradesLine,
  rewardsBooksLine,
  rewardsLine,
  oiLine,
  ratioText,
  sweepLine,
  upstreamLine,
  usdCompact,
  utcStamp,
  windowLine,
  windowName,
  wipeoutLine,
  yieldLine,
} from "./seriesView";

// 「健康度」tab 的行情快照卡(Coinglass 方向第一期,2026-11-10,lib/marketSnapshot.ts)。
//
// 回答三件事:快照还在不在按时跑、每一轮完整不完整;全站读数最近一次是什么时候;方案里
// 的第一道关卡(连续记录满 3 天、完整的轮次不少于 99%)过了没有。第一期 ② 起多两行:
// 逐小时未平仓量这一小时读了多少个市场,大单资金流最近定稿到哪个小时。第一期 ③ 再多
// 一行:结算清零记录近 24 小时记了几个市场、多少成本。第三期 ④ 又多一行:/yield 那条
// 循环最近一轮读了多少个负风险事件、多少个盘口。第五期 G18 再多一行:/compare 那条循环
// 最近一轮 Kalshi 的目录翻到哪、配上几个事件、读了几个事件的报价。只读本地记录,零上游;这些读数不进
// 告警、信号和战绩。
//
// 这个文件跑在浏览器里,从 lib/seriesStatus 只引类型:关卡的两条线随读数一起传过来。

const faint = { color: "var(--ww-text-faint)" } as const;
const REFRESH_MS = 60_000;

const GATE_TONE: Record<ReturnType<typeof gateView>["tone"], StatusTone> = {
  ok: "ok",
  wait: "idle",
  warn: "warn",
  idle: "idle",
};

export default function SeriesSection({ token }: { token: string }) {
  const [status, setStatus] = useState<SeriesStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/series", {
        headers: authHeaders(token),
      });
      const body = (await res.json()) as {
        status?: SeriesStatus;
        error?: string;
      };
      if (!alive.current) return;
      if (!res.ok || !body.status) {
        setError(body.error ?? `HTTP ${res.status}`);
        return;
      }
      setStatus(body.status);
      setError(null);
    } catch (e) {
      if (alive.current) setError(e instanceof Error ? e.message : String(e));
    }
  }, [token]);

  useEffect(() => {
    alive.current = true;
    void load();
    const timer = setInterval(() => void load(), REFRESH_MS);
    return () => {
      alive.current = false;
      clearInterval(timer);
    };
  }, [load]);

  const view = sectionView(status, error);

  return (
    <section
      id="series"
      className="ds-card"
      style={{
        padding: "var(--s-5)",
        marginBottom: "var(--s-5)",
        scrollMarginTop: "var(--s-6)",
      }}
    >
      <SectionHead
        title="📈 行情快照"
        hint="每 5 分钟把 Polymarket 上按 24h 成交排前 1,000 的开着的市场存一轮，每 10 分钟存一行全站未平仓量和 PUSD 总量，过完的小时卷成小时线和日线；每小时给前 500 名的市场各读一次未平仓量，把单笔 $2,000 以上的成交按小时汇总成资金流；每 10 分钟给新结算的市场记一行输的一侧清零了多少建仓成本。这里只读本地记录，零上游。研究读数，不进信号和战绩。"
      />
      {view.kind === "loading" && (
        <div className="ds-empty">正在读取行情快照的记录…</div>
      )}
      {view.kind === "error" && (
        <div className="ds-empty">加载失败：{view.message}</div>
      )}
      {view.kind === "ready" && view.data.firstSweepAt == null && (
        <div className="ds-empty">
          还没跑过：引擎启动后约 70 秒读第一轮，之后每 5 分钟一轮。
        </div>
      )}
      {view.kind === "ready" && view.data.firstSweepAt != null && (
        <Snapshot status={view.data} />
      )}
    </section>
  );
}

function Snapshot({ status }: { status: SeriesStatus }) {
  const last = status.lastSweep;
  const needDays = status.gateA.needDays;
  const gate = gateView(status.gateA, needDays);
  const [day, gateWindow] = status.windows;
  const g = status.global;
  return (
    <>
      {status.stale && (
        <div
          className="ds-callout ds-callout--warn"
          style={{ marginBottom: "var(--s-3)" }}
        >
          超过 20 分钟没有完整的一轮了
          {status.lastCompleteAt != null
            ? `（上一轮完整的是 ${utcStamp(status.lastCompleteAt)} UTC）`
            : "（还没有过完整的一轮）"}
          。看一下引擎是不是停了，或者上游是不是一直没答上来。
        </div>
      )}
      {last && !last.complete && (
        <div
          className="ds-callout ds-callout--warn"
          style={{ marginBottom: "var(--s-3)", overflowWrap: "anywhere" }}
          title={last.error ?? undefined}
        >
          最近一轮（{utcStamp(last.ts)} UTC）没读完整：
          {clipError(last.error) || "没有记下原因"}
          。读到的 {last.listed.toLocaleString("en-US")} 个市场照常存了。
        </div>
      )}
      {status.globalStale && g && (
        <div
          className="ds-callout ds-callout--warn"
          style={{ marginBottom: "var(--s-3)" }}
        >
          全站读数超过 40 分钟没更新（每 10 分钟一行），下面停在{" "}
          {utcStamp(g.ts)} UTC 的读数上。
        </div>
      )}

      {status.oiStale && (
        <div
          className="ds-callout ds-callout--warn"
          style={{ marginBottom: "var(--s-3)" }}
        >
          逐小时未平仓量超过 90
          分钟没有新读数，而快照在照常跑。看一下上面「上游调用」里 hourlyOi
          这个标签是不是一直在出错。
        </div>
      )}
      {status.flowStale && status.flow.lastRunAt != null && (
        <div
          className="ds-callout ds-callout--warn"
          style={{ marginBottom: "var(--s-3)" }}
        >
          大单资金流超过 30 分钟没有重算（平时跟着共识检测每 5
          分钟一次），上一次是 {utcStamp(status.flow.lastRunAt)}{" "}
          UTC。看一下引擎日志里有没有 flow buckets
          error，或者成交窗口是不是一直缺一边。
        </div>
      )}
      {status.wipeoutStale && status.wipeout.lastRunAt != null && (
        <div
          className="ds-callout ds-callout--warn"
          style={{ marginBottom: "var(--s-3)" }}
        >
          结算清零记录超过 40 分钟没有跑成一轮（平时每 10 分钟一轮），上一次是{" "}
          {utcStamp(status.wipeout.lastRunAt)} UTC。看一下引擎日志里有没有
          settlement wipe-out failed，或者上面「上游调用」里 wipeoutList
          这个标签是不是一直在出错。
        </div>
      )}
      {status.yieldStale && status.yieldRun?.lastOkAt != null && (
        <div
          className="ds-callout ds-callout--warn"
          style={{ marginBottom: "var(--s-3)" }}
        >
          尾盘年化与加总偏离那条循环超过 40 分钟没有跑成一轮（平时每 10
          分钟一轮），上一次是 {utcStamp(status.yieldRun.lastOkAt)}{" "}
          UTC。看一下引擎日志里的 [yield] 行，或者上面「上游调用」里
          negRiskSums、tailBooks 这两个标签是不是一直在出错。/yield
          上的加总和盘口读数超过 30 分钟就不再显示。
        </div>
      )}
      {status.boardsStale && status.boardsRun?.lastOkAt != null && (
        <div
          className="ds-callout ds-callout--warn"
          style={{ marginBottom: "var(--s-3)" }}
        >
          官方盈利榜超过 40 分钟没有读到一张（平时每 10 分钟一轮），上一次是{" "}
          {utcStamp(status.boardsRun.lastOkAt)} UTC。看一下引擎日志里的 [boards]
          行，或者上面「上游调用」里 officialBoards
          这个标签是不是一直在出错。/whales 的官方榜会一直标着旧。
        </div>
      )}
      {status.clarifyStale && status.clarifyRun?.lastOkAt != null && (
        <div
          className="ds-callout ds-callout--warn"
          style={{ marginBottom: "var(--s-3)" }}
        >
          结算说明超过 40 分钟没有读到一页（平时每 10 分钟一轮），上一次是{" "}
          {utcStamp(status.clarifyRun.lastOkAt)} UTC。看一下引擎日志里的
          [clarifications] 行，或者上面「上游调用」里 clarifications
          这个标签是不是一直在出错。这段时间贴的说明下一轮读到时补上，个人规则照推。
        </div>
      )}
      {status.mmStale && status.mmRun?.lastOkAt != null && (
        <div
          className="ds-callout ds-callout--warn"
          style={{ marginBottom: "var(--s-3)" }}
        >
          做市商库存超过 2 小时没有存下一行（平时每小时读一次），上一次是{" "}
          {utcStamp(status.mmRun.lastOkAt)} UTC。看一下引擎日志里的
          [mmInventory] 行，或者上面「上游调用」里 mmInventory
          这个标签是不是一直在出错。市场卡的「做市商库存」超过 3 小时就不显示。
        </div>
      )}
      {status.kalshiStale && status.kalshiRun?.lastOkAt != null && (
        <div
          className="ds-callout ds-callout--warn"
          style={{ marginBottom: "var(--s-3)" }}
        >
          跨平台价差那条循环超过 40 分钟没有读到 Kalshi 的报价（平时每 10
          分钟一轮），上一次是 {utcStamp(status.kalshiRun.lastOkAt)}{" "}
          UTC。看一下引擎日志里的 [kalshi] 行，或者上面「上游调用」里 kalshi
          这个标签是不是一直在出错、被限流。/compare 上 30
          分钟以前的报价不再显示。
        </div>
      )}
      {status.rewardsStale && status.rewardsRun?.lastOkAt != null && (
        <div
          className="ds-callout ds-callout--warn"
          style={{ marginBottom: "var(--s-3)" }}
        >
          流动性奖励那条循环超过 100 分钟没有读到奖励列表（平时每 30
          分钟一轮），上一次是 {utcStamp(status.rewardsRun.lastOkAt)}{" "}
          UTC。看一下引擎日志里的 [rewards] 行，或者上面「上游调用」里 rewards
          这个标签是不是一直在出错。页面上的奖励是上一次读到的。
        </div>
      )}
      {status.wipeoutEmpty && (
        <div
          className="ds-callout ds-callout--warn"
          style={{ marginBottom: "var(--s-3)" }}
        >
          近 24
          小时记下的结算市场，输的一侧名单上全都没有人。这不像真的：上游可能不再给已结算市场输的一侧的持有人了。看一下上游巡检里
          holders-resolved 这一项；这段时间记下的清零成本不能当数。
        </div>
      )}

      {/* KPI 住在卡里,去掉自己的投影(同健康度那排)。 */}
      <div
        className="kpi"
        style={{ boxShadow: "none", marginBottom: "var(--s-4)" }}
      >
        <StatCard label="最近一轮">
          {last ? (
            <>
              <div className="kpi-value">{utcStamp(last.ts)} UTC</div>
              <div className="kpi-sub">{sweepLine(last)}</div>
              <div className="kpi-sub">
                <StatusDot tone={last.complete ? "ok" : "warn"} />{" "}
                {last.complete ? "完整" : "没读完"} ·{" "}
                {agoText(Math.max(0, status.nowSec - last.ts))}
              </div>
            </>
          ) : (
            <div className="kpi-value" style={faint}>
              —
            </div>
          )}
        </StatCard>
        <StatCard label={`${windowName(day.hours)}完整率`}>
          <div
            className="kpi-value"
            style={day.ratio == null ? faint : undefined}
          >
            {ratioText(day.ratio)}
          </div>
          <div className="kpi-sub">{windowLine(day)}</div>
          {day.avgMs != null && (
            <div className="kpi-sub">
              平均 {(day.avgMs / 1000).toFixed(1)} 秒一轮，最长{" "}
              {((day.maxMs ?? day.avgMs) / 1000).toFixed(1)} 秒
            </div>
          )}
        </StatCard>
        <StatCard label="全站未平仓量">
          <div className="kpi-value" style={g?.oi == null ? faint : undefined}>
            {usdCompact(g?.oi)}
          </div>
          <div className="kpi-sub">
            {g ? `${utcStamp(g.ts)} UTC 的读数` : "还没读到"}
          </div>
        </StatCard>
        <StatCard label="PUSD 总量">
          <div
            className="kpi-value"
            style={g?.pusd == null ? faint : undefined}
          >
            {usdCompact(g?.pusd)}
          </div>
          <div className="kpi-sub">
            {g?.pusd != null ? "链上 totalSupply" : "这一次没读到（公共 RPC）"}
          </div>
        </StatCard>
      </div>

      <p style={{ margin: "0 0 var(--s-2)" }}>
        <StatusDot tone={GATE_TONE[gate.tone]} />{" "}
        <strong>
          第一道关卡（连续记录满 {needDays} 天，完整的轮次不少于 99%）：
          {gate.label}
        </strong>
        。{gate.text}
        {gateWindow.expected > 0 && (
          <span style={faint}>
            {" "}
            {windowName(gateWindow.hours)}：{windowLine(gateWindow)}。
          </span>
        )}
      </p>
      <p className="ds-hint" style={{ margin: "0 0 var(--s-2)" }}>
        存储涨了多少看下面的存储台账，上游有没有被限流看上面的「上游调用」；这一关还要这两项也正常才算过。
      </p>
      <p className="ds-hint" style={{ margin: "0 0 var(--s-2)" }}>
        总表里最近两轮见到 {status.latest.markets.toLocaleString("en-US")}{" "}
        个市场
        {status.latest.shortWindow > 0
          ? `，其中 ${status.latest.shortWindow.toLocaleString("en-US")} 个是 2 小时内到期的短周期盘（只进总表，不存历史）`
          : ""}
        {status.latest.uncategorized > 0
          ? `；还有 ${status.latest.uncategorized.toLocaleString("en-US")} 个没有分类（每轮最多补查 40 个事件）`
          : ""}
        。存过历史的市场累计 {status.dictionary.toLocaleString("en-US")} 个。
      </p>
      <p className="ds-hint" style={{ margin: "0 0 var(--s-2)" }}>
        {status.rolledHour != null
          ? `小时线卷到 ${utcStamp(status.rolledHour)} UTC 开始的那一小时` +
            (status.firstHour != null
              ? `，第一根是 ${utcStamp(status.firstHour)} UTC。`
              : "。")
          : "小时线还没卷过：过完第一个整点小时之后开始。"}
        {" 5 分钟读数留 14 天，小时线留 400 天，日线一直留。"}
      </p>
      <p className="ds-hint" style={{ margin: "0 0 var(--s-2)" }}>
        {oiLine(status.oi, status.nowSec)}
      </p>
      <p className="ds-hint" style={{ margin: "0 0 var(--s-2)" }}>
        {flowLine(status.flow)}
      </p>
      <p className="ds-hint" style={{ margin: "0 0 var(--s-2)" }}>
        {wipeoutLine(status.wipeout, status.nowSec)}
      </p>
      <p className="ds-hint" style={{ margin: "0 0 var(--s-2)" }}>
        {yieldLine(status.yieldRun, status.nowSec)}
      </p>
      <p className="ds-hint" style={{ margin: "0 0 var(--s-2)" }}>
        {boardsLine(status.boardsRun, status.nowSec)}
      </p>
      <p className="ds-hint" style={{ margin: "0 0 var(--s-2)" }}>
        {clarifyLine(status.clarifyRun, status.nowSec)}
      </p>
      <p className="ds-hint" style={{ margin: "0 0 var(--s-2)" }}>
        {mmLine(status.mmRun, status.nowSec)}
      </p>
      <p className="ds-hint" style={{ margin: "0 0 var(--s-2)" }}>
        {kalshiLine(status.kalshiRun, status.nowSec)}
      </p>
      <p className="ds-hint" style={{ margin: "0 0 var(--s-2)" }}>
        {rewardsLine(status.rewardsRun, status.nowSec)}
      </p>
      <p className="ds-hint" style={{ margin: "0 0 var(--s-2)" }}>
        {rewardsBooksLine(status.rewardsBooks, status.nowSec)}
      </p>
      <p
        className="ds-hint"
        style={{
          margin: "0 0 var(--s-2)",
          ...(status.perpsStale ? { color: "var(--ww-down)" } : {}),
        }}
      >
        {perpsLine(
          status.perpsRun,
          status.perpsStale,
          status.nowSec,
          status.perpsUncategorized,
        )}
      </p>
      <p
        className="ds-hint"
        style={{
          margin: "0 0 var(--s-2)",
          ...(status.perpsTradesStale ? { color: "var(--ww-down)" } : {}),
        }}
      >
        {perpsTradesLine(
          status.perpsTrades,
          status.perpsTradesStale,
          status.nowSec,
        )}
      </p>
      <p className="ds-hint" style={{ margin: 0 }}>
        {upstreamLine(status.upstream)}
      </p>
    </>
  );
}

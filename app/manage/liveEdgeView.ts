import type { LiveEdgeReport, LiveEdgeStats } from "../../lib/liveEdge";
import type { SportsScoresStatus } from "../../lib/sportsScores";

// /manage「信号健康度」里「赛中快手」回看卡的文字（Y14 / T39）。纯函数，有测试。

const pct = (f: number | null): string =>
  f == null ? "—" : `${Math.round(f * 100)}%`;
const range = (i: { lo: number; hi: number } | null): string =>
  i == null ? "" : `（${pct(i.lo)}–${pct(i.hi)}）`;
const pp = (f: number | null): string =>
  f == null
    ? "—"
    : `${f >= 0 ? "+" : "−"}${Math.abs(f * 100).toFixed(1)} 个百分点`;

export interface LiveEdgeCells {
  trades: { main: string; sub: string };
  win: { main: string; sub: string };
  implied: string;
  edge: string;
  verdict: string;
}

export function liveEdgeCells(s: LiveEdgeStats): LiveEdgeCells {
  return {
    trades: { main: `${s.trades} 笔`, sub: `${s.markets} 个市场` },
    win:
      s.resolved === 0
        ? { main: "—", sub: "还没有结算的" }
        : {
            main: pct(s.winRate),
            sub: `${s.won} / ${s.resolved}${range(s.winInterval)}`,
          },
    implied: s.implied == null ? "—" : pct(s.implied),
    edge: pp(s.edge),
    verdict: s.enough ? "" : "样本不足",
  };
}

/** 卡顶那一句。 */
export function liveEdgeHeadline(r: LiveEdgeReport): string {
  if (r.games === 0) {
    return `最近 ${r.days} 天还没录到比分变化（比分流没连上，或者没有对得上本站事件的比赛）。`;
  }
  const t = r.tagged;
  const share = r.bigTrades > 0 ? pct(t.trades / r.bigTrades) : "—";
  const base = `最近 ${r.days} 天录到 ${r.games} 场比赛的 ${r.changes} 次比分变化；这些比赛里本站记下的大单 ${r.bigTrades} 笔，比分变化后 ${r.rules.windowSec} 秒内的 ${t.trades} 笔（${share}）。`;
  if (r.fastWallets === 0) {
    return `${base}还没有哪个钱包这类大单到 ${r.rules.minTrades} 笔。`;
  }
  const f = r.fast;
  const verdict = !f.enough
    ? `合起来押过的市场还不到 ${r.rules.minMarkets} 个，先只看个数，别下结论。`
    : f.edge != null
      ? `合起来押中率 ${pct(f.winRate)}，比市场当时给的胜率${f.edge >= 0 ? "高" : "低"} ${Math.abs(f.edge * 100).toFixed(1)} 个百分点${range(f.winInterval)}。`
      : "合起来还没有结算的。";
  return `${base}这类大单不少于 ${r.rules.minTrades} 笔的钱包 ${r.fastWallets} 个，${verdict}`;
}

/** 比分流的连接状态一句话。 */
export function sportsStatusLine(
  s: SportsScoresStatus | null,
  nowSec: number,
): string {
  if (!s) return "比分流还没有状态（引擎没跑，或者 SPORTS_SCORES=0）。";
  const age = Math.max(0, nowSec - s.at);
  const stale = age > 180 ? `（状态是 ${Math.round(age / 60)} 分钟前的）` : "";
  return `比分流${s.connected ? "已连上" : "没连上"}${stale}：收到 ${s.msgs} 条，对上本站事件 ${s.matched} 条、对不上 ${s.unmatched} 条，写了 ${s.written} 行变化，认得的事件 ${s.known} 个，重连 ${s.reconnects} 次。`;
}

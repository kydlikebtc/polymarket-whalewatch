import { describe, expect, it } from "vitest";
import type { LiveEdgeReport, LiveEdgeStats } from "../../lib/liveEdge";
import {
  liveEdgeCells,
  liveEdgeHeadline,
  sportsStatusLine,
} from "./liveEdgeView";

const stats = (o: Partial<LiveEdgeStats> = {}): LiveEdgeStats => ({
  trades: 0,
  markets: 0,
  usd: 0,
  resolved: 0,
  won: 0,
  winRate: null,
  winInterval: null,
  winMarkets: 0,
  implied: null,
  edge: null,
  enough: false,
  ...o,
});

const report = (o: Partial<LiveEdgeReport> = {}): LiveEdgeReport => ({
  since: 0,
  days: 30,
  rules: { windowSec: 30, minTrades: 10, minMarkets: 20 },
  games: 0,
  changes: 0,
  bigTrades: 0,
  tagged: stats(),
  fast: stats(),
  wallets: [],
  fastWallets: 0,
  status: null,
  caveat: "",
  ...o,
});

describe("liveEdgeView", () => {
  it("一行的格子：不到 20 个市场写样本不足", () => {
    const c = liveEdgeCells(
      stats({
        trades: 12,
        markets: 12,
        resolved: 12,
        won: 9,
        winRate: 0.75,
        winInterval: { lo: 0.5, hi: 0.9 },
        implied: 0.6,
        edge: 0.15,
      }),
    );
    expect(c.trades).toEqual({ main: "12 笔", sub: "12 个市场" });
    expect(c.win).toEqual({ main: "75%", sub: "9 / 12（50%–90%）" });
    expect(c.implied).toBe("60%");
    expect(c.edge).toBe("+15.0 个百分点");
    expect(c.verdict).toBe("样本不足");
    expect(liveEdgeCells(stats({ enough: true })).verdict).toBe("");
    expect(liveEdgeCells(stats({ edge: -0.05 })).edge).toBe("−5.0 个百分点");
  });

  it("卡顶一句：没比分 / 没快手 / 样本不足 / 有结论", () => {
    expect(liveEdgeHeadline(report())).toContain("还没录到比分变化");
    const base = {
      games: 3,
      changes: 9,
      bigTrades: 20,
      tagged: stats({ trades: 5 }),
    };
    expect(liveEdgeHeadline(report(base))).toContain("还没有哪个钱包");
    expect(liveEdgeHeadline(report(base))).toContain("（25%）");
    expect(
      liveEdgeHeadline(
        report({ ...base, fastWallets: 1, fast: stats({ trades: 12 }) }),
      ),
    ).toContain("别下结论");
    expect(
      liveEdgeHeadline(
        report({
          ...base,
          fastWallets: 2,
          fast: stats({
            enough: true,
            winRate: 0.7,
            edge: 0.1,
            winInterval: { lo: 0.6, hi: 0.8 },
          }),
        }),
      ),
    ).toContain("高 10.0 个百分点（60%–80%）");
  });

  it("比分流状态一句", () => {
    expect(sportsStatusLine(null, 0)).toContain("SPORTS_SCORES=0");
    const s = {
      connected: true,
      startedAtMs: 0,
      reconnects: 1,
      errors: 0,
      pongs: 3,
      msgs: 10,
      pings: 3,
      parsed: 10,
      unparsed: 0,
      matched: 6,
      unmatched: 4,
      written: 5,
      games: 2,
      unmatchedSample: [],
      lastWriteMs: null,
      known: 40,
      at: 1000,
    } as unknown as Parameters<typeof sportsStatusLine>[0];
    expect(sportsStatusLine(s, 1010)).toBe(
      "比分流已连上：收到 10 条，对上本站事件 6 条、对不上 4 条，写了 5 行变化，认得的事件 40 个，重连 1 次。",
    );
    expect(sportsStatusLine(s, 1000 + 600)).toContain("（状态是 10 分钟前的）");
  });
});

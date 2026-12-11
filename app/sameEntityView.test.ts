import { describe, expect, it } from "vitest";
import { interpolate } from "../lib/i18n/core";
import type { EntityCluster } from "../lib/sameEntity";
import {
  compareHref,
  evidenceText,
  groupKind,
  shortAddr,
  totalsText,
} from "./sameEntityView";

const t = (s: string, v?: Record<string, string | number>) => interpolate(s, v);
const W = (n: number) => `0x${n.toString(16).padStart(40, "0")}`;
const F = "0x" + "f1".repeat(20);

const cluster: EntityCluster = {
  wallets: [W(1), W(2), W(3), W(4)],
  strong: true,
  evidence: [
    {
      kind: "address",
      address: F,
      sent: 4,
      wallets: [
        { wallet: W(1), usd: 5_000, firstTs: 1_765_324_800 },
        { wallet: W(2), usd: null, firstTs: null },
      ],
    },
    { kind: "sync", wallets: [W(2), W(3)], syncs: 5, markets: 3, usd: 42_000 },
  ],
  totals: {
    realizedPnl: 12_000,
    pnl30d: -3_000,
    marketsTraded: 50,
    alertBuyUsd30d: 80_000,
    alertBuys30d: 4,
    withStats: 2,
  },
};

describe("sameEntityView", () => {
  it("线索写成一句;当前钱包写「这个钱包」", () => {
    expect(groupKind(cluster, t)).toBe("同一个入金地址");
    expect(groupKind({ ...cluster, strong: false }, t)).toBe("只有同步出手");
    expect(evidenceText(cluster.evidence[0], t, W(1))).toEqual({
      head: `第一笔入金来自同一个普通地址 ${shortAddr(F)}（发过 4 笔交易）`,
      lines: [
        "这个钱包：第一笔入金 $5K（2025-12-10 前后）",
        `${shortAddr(W(2))}：第一笔入金来自它`,
      ],
    });
    expect(
      evidenceText({ ...cluster.evidence[0], sent: null } as never, t).head,
    ).toBe(`第一笔入金来自同一个普通地址 ${shortAddr(F)}`);
    expect(evidenceText(cluster.evidence[1], t)).toEqual({
      head: `同步出手：${shortAddr(W(2))} 和 ${shortAddr(W(3))}`,
      lines: [
        "近 30 天 5 次几乎同时（2 秒内）、同量、同方向，3 个市场，合计 $42K",
      ],
    });
  });

  it("合计一句;没档案的写明;对比链接当前钱包在前、最多 3 个", () => {
    expect(totalsText(cluster.totals, 4, t)).toBe(
      "4 个钱包合计（2 个钱包有档案）：已结算盈亏 +$12K · 近 30 天 −$3K · 近 30 天本站记下的大额买入 4 笔、$80K",
    );
    expect(
      totalsText(
        {
          ...cluster.totals,
          realizedPnl: null,
          pnl30d: null,
          alertBuys30d: 0,
          withStats: 4,
        },
        4,
        t,
      ),
    ).toBe("4 个钱包合计：近 30 天本站没记下大额买入");
    expect(compareHref(cluster, W(3))).toBe(
      `/wallet/compare?w=${W(3)},${W(1)},${W(2)}`,
    );
  });
});

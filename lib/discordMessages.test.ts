import { describe, expect, it } from "vitest";
import { composeDiscordAlert, composeDiscordPulse, composeDiscordScorecard, composeDiscordStrategy, composeDiscordWeekly } from "./discordMessages";
const ctx = { emittedAt: 1791676800, publicUrl: "https://example.com", url: "https://example.com/market/c" };

describe("Discord presentation boundaries", () => {
  it("keeps untrusted market text from injecting mentions, headings or extra links", () => {
    const copy = composeDiscordAlert({ title: "@everyone\n# [Claim](https://evil.example) <@123456789012345678> **free**", outcome: "[Yes]", side: "BUY", price: 0.5 }, { kind: "large", smart: true, usd: 15000, walletCount: 1, wallets: [] }, ctx);
    expect(copy).not.toContain("@everyone");
    expect(copy).not.toContain("<@123456789012345678>");
    expect(copy).not.toContain("https://evil.example");
    expect(copy).not.toContain("\n#");
    expect(copy.match(/\]\(<https:/g)).toHaveLength(1);
    expect(copy).toContain("聪明钱");
  });

  it("retains reporting scope and complete links under the transport length budget", () => {
    const report = { day: "2026-10-10", publicUrl: ctx.publicUrl, top: Array.from({ length: 5 }, (_, i) => ({ conditionId: `c${i}` + "a".repeat(250), title: "*very long title*".repeat(50), score: 72, volumeUsd: 250000, volRatio: 2.4, oneSidedPct: 84 })), divergences: [{ conditionId: "div", title: "Divergence", smallTopOutcome: "Yes", smallNetUsd: 5000, whaleTopOutcome: "No", whaleNetUsd: 50000 }] };
    const copy = composeDiscordPulse(report, { ...ctx, url: "https://example.com/pulse" });
    expect(copy.length).toBeLessThanOrEqual(1800);
    expect(copy).toContain("UTC 日汇总");
    expect(copy).toContain("非交易信号");
    expect(copy).toContain("鲸鱼 ≥$50K");
    expect(copy).toContain("[完整榜单](<https://example.com/pulse>)");
    expect(copy.endsWith("研究用途模拟信号 · 非投资建议 · 只读非托管")).toBe(true);
    expect(copy.match(/\]\(</g)?.length).toBe(copy.match(/>\)/g)?.length);
  });

  it("preserves the weekly denominator with draws and signed losing rows", () => {
    const copy = composeDiscordWeekly({ weekLabel: "Oct 4–Oct 11", settled: 5, wins: 3, losses: 1, winRatePct: 75, pnlUsd: 294, rows: [{ name: "A", settled: 4, pnlUsd: 794, roiPct: 39.7 }, { name: "B", settled: 1, pnlUsd: -500, roiPct: -100 }], publicUrl: ctx.publicUrl }, { ...ctx, url: "https://example.com/follow" });
    expect(copy).toContain("75%");
    expect(copy).toContain("5 笔结算 · 3 盈 / 1 亏 / 1 平");
    expect(copy).toContain("+$294");
    expect(copy).toContain("-$500");
    expect(copy).toContain("ROI -100.0%");
    expect(copy).toContain("胜率剔除平局");
    expect(copy).toContain("含协议 taker 费与订单簿滑点建模");
  });

  it("keeps both winning and losing scorecard examples and does not invent missing prices", () => {
    const copy = composeDiscordScorecard({ day: "2026-10-10", settled: 4, wins: 2, rows: [{ title: "Win", won: true, entryPrice: null }, { title: "Loss", won: false, entryPrice: 0.4 }] }, ctx);
    expect(copy).toContain("2/4 · 50%");
    expect(copy).toContain("✅ Win\n");
    expect(copy).toContain("❌ Loss · 告警价 40¢");
    expect(copy).not.toContain("告警价 0¢");
  });

  it.each(["聪明钱共识", "同批新钱包", "巨鲸成交"])("keeps simulated stake distinct from the source amount for %s", strategy => {
    const copy = composeDiscordStrategy({ title: "Market", strategy_name: strategy, outcome: "Yes", entry_price: 0.5, reference_price: 0.4, size_usd: 500, total_net_usd: 85000, wallet_count: 4, formation_ts: ctx.emittedAt - 180, emitted_at: ctx.emittedAt }, false, ctx);
    expect(copy).toContain("模拟本金 **$500**");
    expect(copy).toContain("触发金额 $85K");
    expect(copy).toContain("参考价 40¢ · 入场价差 +10¢");
    expect(copy).toContain("信号延迟 3 分钟");
    expect(copy).not.toMatch(/聪明钱净买|聪明钱成本/);
    expect(copy).not.toContain("最新价");
  });
});

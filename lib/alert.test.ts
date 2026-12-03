import { describe, it, expect } from "vitest";
import { formatAddAlert, formatLargeTradeAlert, formatSmartTag } from "./alert";
const t = {
  proxyWallet: "0x1234567890abcdef",
  side: "BUY",
  asset: "9",
  conditionId: "0xc",
  size: 100000,
  price: 0.5,
  timestamp: 1700000000,
  title: "Trump & <Biden>",
  slug: "s",
  eventSlug: "e",
  outcome: "Yes",
  outcomeIndex: 0,
  transactionHash: "0xhash",
} as any;
it("escapes HTML and includes notional + links", () => {
  const html = formatLargeTradeAlert(t);
  expect(html).toContain("Trump &amp; &lt;Biden&gt;");
  expect(html).toContain("$50,000");
  expect(html).toContain("polygonscan.com/tx/0xhash");
  expect(html).toContain("polymarket.com/event/e");
});

it("URL-encodes special-character slugs/wallets so an href can never be truncated", () => {
  const html = formatLargeTradeAlert({
    ...t,
    eventSlug: 'weird "slug"?&x',
    proxyWallet: "0xAB CD",
  });
  // The quote/space/ampersand live only percent-encoded inside the URL —
  // a raw `"` here truncates the attribute and 400s the whole message.
  expect(html).toContain(
    'href="https://polymarket.com/event/weird%20%22slug%22%3F%26x"',
  );
  expect(html).toContain('href="https://polymarket.com/profile/0xAB%20CD"');
  // Every href value stays quote-free between its delimiters.
  for (const m of html.matchAll(/href="([^"]*)"/g)) {
    expect(m[1]).not.toContain(" ");
    expect(m[1]).not.toContain('"');
  }
});

describe("🐳/💰 tier by NOTIONAL, not configuration", () => {
  it("a $50k fill leads with 🐳 (fixed cutoff, no tier param to misuse)", () => {
    expect(formatLargeTradeAlert(t).startsWith("🐳 ")).toBe(true);
  });
  it("a $12k fill leads with 💰 even though it cleared the alert threshold", () => {
    const html = formatLargeTradeAlert({ ...t, size: 24000, price: 0.5 });
    expect(html.startsWith("💰 ")).toBe(true);
    expect(html).not.toContain("🐳");
  });
});

describe("headline = decision head (TG 锁屏通知只显示第一行)", () => {
  it("BUY 首行 = tier + 方向 + 加粗金额 + 结果 @ ¢，标题退居第二行", () => {
    // 50,000 shares at 53.2¢ → $26,600
    const html = formatLargeTradeAlert({ ...t, size: 50000, price: 0.532 });
    expect(html.split("\n")[0]).toBe("💰 🟢买入 <b>$26,600</b> · Yes @ 53.2¢");
    expect(html.split("\n")[1]).toBe("<b>Trump &amp; &lt;Biden&gt;</b>");
  });
  it("SELL renders 🔴卖出 and trims a whole-cent price to 50¢", () => {
    const html = formatLargeTradeAlert({ ...t, side: "SELL" });
    expect(html.split("\n")[0]).toBe("🐳 🔴卖出 <b>$50,000</b> · Yes @ 50¢");
  });
});

describe("publicUrl → 推送带站内链接（🎯 信号卡 + 👤 钱包档案）", () => {
  it("链接行含 /market/<cid> 与 /wallet/<addr>；未配置回退 polymarket profile", () => {
    const withUrl = formatLargeTradeAlert(t, null, null, {
      publicUrl: "https://whalewatch.wired.fund",
    });
    expect(withUrl).toContain(
      'href="https://whalewatch.wired.fund/market/0xc"',
    );
    expect(withUrl).toContain(
      'href="https://whalewatch.wired.fund/wallet/0x1234567890abcdef"',
    );
    expect(withUrl).toContain("🎯");
    const noUrl = formatLargeTradeAlert(t);
    expect(noUrl).not.toContain("🎯");
    expect(noUrl).toContain("polymarket.com/profile/0x1234567890abcdef");
  });
});

describe("分区版式（与 bot 卡片同原则:空行隔段,一行一事实）", () => {
  it("聪明钱凭据与 📐 战绩行同区,上下文独立区,链接行 🔗 收尾", () => {
    const html = formatLargeTradeAlert(
      t,
      { score: 72, winRate: 0.68, netPnl: 1_200_000 },
      {
        impact24h: 0.42,
        liquidity: 88000,
        hoursToEnd: 26,
        liquidityShare: null,
        volume24hr: null,
        category: null,
      },
      {
        publicUrl: "https://whalewatch.wired.fund",
        recordLine: "📐 该钱包 30d 信号:12/18 中 · 剔除运气后至少 44%",
      },
    );
    const blocks = html.split("\n\n");
    expect(blocks.length).toBeGreaterThanOrEqual(4);
    // 块1:决策头+标题;块2:凭据+战绩;块3:上下文;末块:🔗 链接。
    expect(blocks[0]).toContain("🟢买入");
    expect(blocks[1]).toContain("🏆 聪明钱");
    expect(blocks[1]).toContain("📐 该钱包 30d");
    expect(blocks[2]).toContain("占24h量");
    expect(blocks[blocks.length - 1]).toContain("🔗");
  });
  it("burstNote 归入上下文区（不悬在链接后）", () => {
    const html = formatLargeTradeAlert(t, null, null, {
      burstNote: "⏳ 该钱包本轮在此市场另有 2 笔，冷却 30 分钟内仅入库",
    });
    const blocks = html.split("\n\n");
    const linkIdx = blocks.findIndex((b) => b.includes("🔗"));
    const burstIdx = blocks.findIndex((b) => b.includes("⏳"));
    expect(burstIdx).toBeGreaterThanOrEqual(0);
    expect(burstIdx).toBeLessThan(linkIdx);
  });
});

describe("体育相位行(U13)", () => {
  const ctx = {
    impact24h: 0.42,
    liquidity: 88000,
    hoursToEnd: 26,
    liquidityShare: null,
    volume24hr: null,
    category: null,
  };
  it("按成交时刻判,单独一行排在市场数字前,与它们同区", () => {
    // t.timestamp = 1700000000;开赛在 2.5 小时之后。
    const html = formatLargeTradeAlert(t, null, {
      ...ctx,
      gamePhase: { phase: "pregame", startTs: 1700000000 + 9000 },
    });
    const blocks = html.split("\n\n");
    const context = blocks.find((b) => b.includes("占24h量"))!;
    expect(context.split("\n")[0]).toBe(
      "🏟 赛前 2.5 小时 · 开赛 11-15 00:43 UTC",
    );
  });
  it("赛中写开赛多久", () => {
    const html = formatLargeTradeAlert(t, null, {
      ...ctx,
      gamePhase: { phase: "inplay", startTs: 1700000000 - 40 * 60 },
    });
    expect(html).toContain("🏟 赛中 40 分钟 · 开赛");
  });
  it("没有相位(非体育、老告警)就没有这一行", () => {
    expect(formatLargeTradeAlert(t, null, ctx)).not.toContain("🏟");
    expect(
      formatLargeTradeAlert(t, null, { ...ctx, gamePhase: null }),
    ).not.toContain("🏟");
  });
});

describe("formatSmartTag（独立凭据行）", () => {
  it("renders score · win rate · realized pnl when all present", () => {
    expect(
      formatSmartTag({ score: 72, winRate: 0.68, netPnl: 1_200_000 }),
    ).toBe("🏆 聪明钱 72分 · 胜率68% · 盈$1.2M");
  });
  it("omits null segments individually", () => {
    expect(formatSmartTag({ score: null, winRate: 0.68, netPnl: null })).toBe(
      "🏆 聪明钱 胜率68%",
    );
    expect(formatSmartTag({ score: 82 })).toBe("🏆 聪明钱 82分");
  });
  it("degrades to the bare label when every segment is null", () => {
    expect(formatSmartTag({ score: null, winRate: null, netPnl: null })).toBe(
      "🏆 聪明钱",
    );
  });
  it("a negative realized pnl reads 亏, not 盈", () => {
    expect(formatSmartTag({ score: null, netPnl: -250_000 })).toBe(
      "🏆 聪明钱 亏$250K",
    );
  });
  it("no tag at all renders nothing", () => {
    expect(formatSmartTag(undefined)).toBe("");
    expect(formatSmartTag(null)).toBe("");
  });
  it("聪明钱：首行带 🏆 标记，凭据独立成行（首行不再拥挤）", () => {
    const html = formatLargeTradeAlert(t, {
      score: 72,
      winRate: 0.68,
      netPnl: 1_200_000,
    });
    const lines = html.split("\n");
    expect(lines[0]).toBe("🐳 🏆 🟢买入 <b>$50,000</b> · Yes @ 50¢");
    expect(lines[1]).toBe("<b>Trump &amp; &lt;Biden&gt;</b>");
    // 凭据在第二个分区（头块后隔一个空行）。
    const blocks = html.split("\n\n");
    expect(blocks[1]).toBe("🏆 聪明钱 72分 · 胜率68% · 盈$1.2M");
  });
});

describe("S1 同轮合计的标题行", () => {
  it("两笔以上：合计金额、均价（合计金额 ÷ 合计份额）和笔数，图标按合计", () => {
    const html = formatLargeTradeAlert(
      { ...t, size: 40000, price: 0.6 },
      null,
      null,
      {
        group: { fills: 3, usd: 61_000, shares: 110_000 },
      },
    );
    const lines = html.split("\n");
    expect(lines[0]).toBe("🐳 🟢买入 <b>$61,000</b> · Yes 均价 55.5¢ · 3 笔");
    expect(lines[1]).toBe("<b>Trump &amp; &lt;Biden&gt;</b>");
    // tx 链接仍是传进来的那一笔（引擎传组的首笔）。
    expect(html).toContain("polygonscan.com/tx/0xhash");
  });
  it("卖出的组同样写合计、均价和笔数", () => {
    const html = formatLargeTradeAlert({ ...t, side: "SELL" }, null, null, {
      group: { fills: 2, usd: 30_000, shares: 60_000 },
    });
    expect(html.split("\n")[0]).toBe(
      "💰 🔴卖出 <b>$30,000</b> · Yes 均价 50¢ · 2 笔",
    );
  });
  it("只有一笔的组和不传组完全一样", () => {
    expect(
      formatLargeTradeAlert(t, null, null, {
        group: { fills: 1, usd: 50_000, shares: 100_000 },
      }),
    ).toBe(formatLargeTradeAlert(t));
  });
});

describe("S2 冷却期内的加码", () => {
  const add = {
    t: { ...t, title: "Kings vs. Suns", outcome: "Suns" },
    addUsd: 143_640,
    cumUsd: 202_140,
    cumShares: 267_000,
    sincePrevSec: 26 * 60,
    windowHours: 6,
    smart: true,
  };
  it("买入：🟢加码，加号后面是本轮的合计，累计、均价和图标按累计", () => {
    expect(formatAddAlert(add, { publicUrl: "https://ww.example" })).toBe(
      "🐳 🏆 🟢加码 <b>+$143,640</b> · 近 6 小时累计 $202,140\n" +
        "<b>Kings vs. Suns</b> · Suns 均价 75.7¢\n" +
        "距上一笔 26 分钟\n\n" +
        '🔗 <a href="https://ww.example/market/0xc">🎯 信号卡</a> · ' +
        '<a href="https://ww.example/wallet/0x1234567890abcdef">0x1234…cdef</a> · ' +
        '<a href="https://polymarket.com/event/e">市场</a> · ' +
        '<a href="https://polygonscan.com/tx/0xhash">tx</a>',
    );
  });
  it("卖出：🔴继续卖出；累计不到 5 万用 💰；不是聪明钱就没有 🏆", () => {
    const html = formatAddAlert({
      ...add,
      t: { ...add.t, side: "SELL" },
      addUsd: 31_200,
      cumUsd: 46_500,
      cumShares: 93_000,
      smart: false,
    });
    expect(html.split("\n")[0]).toBe(
      "💰 🔴继续卖出 <b>+$31,200</b> · 近 6 小时累计 $46,500",
    );
    expect(html).toContain("polymarket.com/profile/0x1234567890abcdef");
    expect(html).not.toContain("🎯");
  });
  it("市场标题和结果名照样转义；超过一小时的间隔写小时", () => {
    const html = formatAddAlert({
      ...add,
      t: { ...t, outcome: "<Yes>" },
      sincePrevSec: 2.5 * 3600,
    });
    expect(html.split("\n")[1]).toBe(
      "<b>Trump &amp; &lt;Biden&gt;</b> · &lt;Yes&gt; 均价 75.7¢",
    );
    expect(html.split("\n")[2]).toBe("距上一笔 2.5 小时");
  });
});

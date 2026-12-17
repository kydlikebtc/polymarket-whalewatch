import { readdirSync, readFileSync, statSync } from "fs";
import { join } from "path";
import { afterEach, describe, expect, it } from "vitest";
import { formatLargeTradeAlert, linksLine } from "./alert";
import { digestPreimage } from "./digestPreimage";
import { composeDiscordAlert } from "./discordMessages";
import {
  cleanPairs,
  getReferralParams,
  marketUrl,
  NO_REFERRAL,
  parseReferralLink,
  perpsUrl,
  profileUrl,
  REFERRAL_MAX_PAIRS,
  setReferralParams,
} from "./polymarketLinks";

afterEach(() => setReferralParams(NO_REFERRAL));

const trade = {
  proxyWallet: "0x1234567890abcdef",
  side: "BUY",
  asset: "9",
  conditionId: "0xc",
  size: 100000,
  price: 0.5,
  timestamp: 1700000000,
  title: "T",
  slug: "s",
  eventSlug: "e",
  outcome: "Yes",
  outcomeIndex: 0,
  transactionHash: "0xhash",
} as any;

describe("没填推荐参数：和以前手拼的链接逐字节相同", () => {
  it("市场、主页、永续", () => {
    for (const slug of ["e", "nba-game", 'weird "slug"?&x', "中文"]) {
      expect(marketUrl(slug)).toBe(
        `https://polymarket.com/event/${encodeURIComponent(slug)}`,
      );
    }
    for (const a of ["0xAbC", "0xAB CD"]) {
      expect(profileUrl(a)).toBe(
        `https://polymarket.com/profile/${encodeURIComponent(a)}`,
      );
    }
    expect(perpsUrl()).toBe("https://polymarket.com/perps");
    expect(perpsUrl("BTC-USD")).toBe("https://polymarket.com/perps/BTC-USD");
  });
  it("Telegram 链接行和以前一样", () => {
    expect(linksLine(trade)).toBe(
      '🔗 <a href="https://polymarket.com/profile/0x1234567890abcdef">0x1234…cdef</a> · ' +
        '<a href="https://polymarket.com/event/e">市场</a> · ' +
        '<a href="https://polygonscan.com/tx/0xhash">tx</a>',
    );
  });
});

describe("填了推荐参数", () => {
  it("预测盘链接带预测盘那组，永续链接带永续那组", () => {
    setReferralParams({
      prediction: [
        ["ref", "abc"],
        ["via", "ww-1"],
      ],
      perps: [["r", "p_9"]],
    });
    expect(marketUrl("e")).toBe(
      "https://polymarket.com/event/e?ref=abc&via=ww-1",
    );
    expect(profileUrl("0xa")).toBe(
      "https://polymarket.com/profile/0xa?ref=abc&via=ww-1",
    );
    expect(perpsUrl("ETH")).toBe("https://polymarket.com/perps/ETH?r=p_9");
  });
  it("Telegram 消息里的 & 转义成 &amp;，链接带参数，站内链接不带", () => {
    setReferralParams({
      prediction: [
        ["ref", "abc"],
        ["x", "1"],
      ],
      perps: [],
    });
    const html = formatLargeTradeAlert(trade);
    expect(html).toContain(
      'href="https://polymarket.com/event/e?ref=abc&amp;x=1"',
    );
    expect(html).toContain(
      'href="https://polymarket.com/profile/0x1234567890abcdef?ref=abc&amp;x=1"',
    );
    expect(html).toContain('href="https://polygonscan.com/tx/0xhash"');
    const site = linksLine(trade, "https://ww.example");
    expect(site).toContain(
      'href="https://ww.example/wallet/0x1234567890abcdef"',
    );
    expect(site).toContain('href="https://ww.example/market/0xc"');
  });
  it("Discord 没有站点地址时的钱包链接带参数，没填时和以前一样", () => {
    const ctx = { emittedAt: 1700000000, publicUrl: "", url: null };
    const call = () =>
      composeDiscordAlert(
        { title: "T", outcome: "Yes", side: "BUY", price: 0.5 },
        {
          kind: "large",
          smart: false,
          usd: 15000,
          walletCount: 1,
          wallets: ["0x1234567890abcdef"],
        },
        ctx,
      );
    expect(call()).toContain(
      "(<https://polymarket.com/profile/0x1234567890abcdef>)",
    );
    setReferralParams({ prediction: [["ref", "abc"]], perps: [] });
    expect(call()).toContain(
      "(<https://polymarket.com/profile/0x1234567890abcdef?ref=abc>)",
    );
  });
  it("坏参数进不了链接（setReferralParams 再清洗一遍）", () => {
    setReferralParams({
      prediction: [
        ["ok", "1"],
        ["bad key", "x"],
        ["v", "<script>"],
        ["ok", "dup"],
      ] as any,
      perps: "nope" as any,
    });
    expect(getReferralParams().prediction).toEqual([["ok", "1"]]);
    expect(getReferralParams().perps).toEqual([]);
    expect(marketUrl("e")).toBe("https://polymarket.com/event/e?ok=1");
  });
  it("最多 8 个参数", () => {
    const many = Array.from({ length: 12 }, (_, i) => [`k${i}`, "v"]);
    expect(cleanPairs(many)).toHaveLength(REFERRAL_MAX_PAIRS);
  });
  it("存证链原文不含链接：开关前后同一行的原文一样", () => {
    const row = {
      id: 7,
      strategyName: "s",
      conditionId: "0xc",
      outcome: "Yes",
      emittedAt: 1700000000,
      entryPrice: 0.42,
    };
    const before = digestPreimage("genesis", row);
    setReferralParams({ prediction: [["ref", "abc"]], perps: [["r", "1"]] });
    const after = digestPreimage("genesis", row);
    expect(after).toBe(before);
    expect(after).not.toContain("polymarket.com");
    expect(after).not.toContain("ref=");
  });
});

describe("parseReferralLink", () => {
  it("只取查询参数", () => {
    const r = parseReferralLink(
      "  https://polymarket.com/event/foo?ref=abc&utm_source=share  ",
    );
    expect(r).toEqual({
      ok: true,
      pairs: [
        ["ref", "abc"],
        ["utm_source", "share"],
      ],
      dropped: [],
    });
  });
  it("子域名可以；不合规的单个丢弃并列出名字", () => {
    const r = parseReferralLink(
      "https://www.polymarket.com/?ref=abc&bad=a%20b&x=%3Cscript%3E&" +
        "long=" +
        "a".repeat(65),
    );
    expect(r).toEqual({
      ok: true,
      pairs: [["ref", "abc"]],
      dropped: ["bad", "x", "long"],
    });
  });
  it("拒绝：带脚本或奇怪字符、别的网站、http、端口、账号、没有参数、太长", () => {
    const bad = [
      "",
      'https://polymarket.com/?ref=a"><script>alert(1)</script>',
      "https://polymarket.com/?ref=a b",
      "javascript:alert(1)//polymarket.com?ref=a",
      "https://evil.com/?ref=abc",
      "https://polymarket.com.evil.com/?ref=abc",
      "https://notpolymarket.com/?ref=abc",
      "http://polymarket.com/?ref=abc",
      "https://polymarket.com:8443/?ref=abc",
      "https://u:p@polymarket.com/?ref=abc",
      "https://polymarket.com/event/foo",
      "https://polymarket.com/?x=%3Cscript%3E",
      "polymarket.com/?ref=abc",
      "https://polymarket.com/?ref=" + "a".repeat(2100),
    ];
    for (const s of bad) {
      const r = parseReferralLink(s);
      expect(r.ok, s).toBe(false);
      if (!r.ok) expect(r.error.length).toBeGreaterThan(0);
    }
  });
});

// 守卫：除了 lib/polymarketLinks.ts，lib/ 和 app/ 里不许再手拼去 Polymarket 的市场、主页、永续链接。
// 说明文字里的「polymarket.com/event/…」不算（后面没有插值或拼接）；上游接口的子域名不算。
describe("守卫：不许手拼 Polymarket 链接", () => {
  const ROOT = join(__dirname, "..");
  const HAND_BUILT =
    /(?<![\w.-])polymarket\.com\/(?:event|profile|perps|market)\/?(?:\$\{|["'`]\s*\+)/;
  const ALLOWED = new Set(["lib/polymarketLinks.ts"]);
  const walk = (dir: string, out: string[]) => {
    for (const name of readdirSync(join(ROOT, dir))) {
      const rel = `${dir}/${name}`;
      if (name === "node_modules" || name.startsWith(".")) continue;
      if (statSync(join(ROOT, rel)).isDirectory()) walk(rel, out);
      else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name))
        out.push(rel);
    }
    return out;
  };
  it("lib/、app/、worker/ 里没有手拼的链接", () => {
    const hits: string[] = [];
    for (const rel of [
      ...walk("lib", []),
      ...walk("app", []),
      ...walk("worker", []),
    ]) {
      if (ALLOWED.has(rel)) continue;
      readFileSync(join(ROOT, rel), "utf8")
        .split("\n")
        .forEach((line, i) => {
          if (HAND_BUILT.test(line)) hits.push(`${rel}:${i + 1}`);
        });
    }
    expect(hits).toEqual([]);
  });
  it("守卫的正则认得出手拼的写法，不误伤说明文字和上游接口", () => {
    expect(HAND_BUILT.test("`https://polymarket.com/event/${s}`")).toBe(true);
    expect(HAND_BUILT.test('"https://polymarket.com/profile/" + a')).toBe(true);
    expect(HAND_BUILT.test("polymarket.com/event/…")).toBe(false);
    expect(
      HAND_BUILT.test("`https://gamma-api.polymarket.com/events/${s}`"),
    ).toBe(false);
  });
});

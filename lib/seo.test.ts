import { describe, it, expect, vi, afterEach } from "vitest";
import { openDb, type DB } from "./db";
import {
  siteBase,
  isValidWalletAddress,
  isValidConditionId,
  buildWalletSeoSummary,
  buildMarketSeoSummary,
  bothLanguages,
  sitemapEventPages,
  sitemapMarketPages,
  sitemapWalletPages,
  llmsTxt,
} from "./seo";

const NOW = Math.floor(Date.UTC(2026, 7, 17, 12) / 1000);
const ADDR = "0x" + "ab".repeat(20);
const CID = "0x" + "cd".repeat(32);

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("siteBase / validators", () => {
  it("defaults to the local dev server and strips trailing slashes from PUBLIC_URL", () => {
    vi.stubEnv("PUBLIC_URL", "");
    expect(siteBase()).toBe("http://localhost:3000");
    vi.stubEnv("PUBLIC_URL", "http://my.host:3000/");
    expect(siteBase()).toBe("http://my.host:3000");
  });
  it("address/conditionId 严格校验 —— 无限 URL 空间不可交给爬虫", () => {
    expect(isValidWalletAddress(ADDR)).toBe(true);
    expect(isValidWalletAddress(ADDR.toUpperCase().replace("0X", "0x"))).toBe(
      true,
    );
    expect(isValidWalletAddress("0x123")).toBe(false);
    expect(isValidWalletAddress(ADDR + "ff")).toBe(false);
    expect(isValidConditionId(CID)).toBe(true);
    expect(isValidConditionId(ADDR)).toBe(false);
  });
});

function insertAlert(
  db: DB,
  key: string,
  payload: unknown,
  ts: number,
  type = "large",
) {
  db.prepare(
    "INSERT INTO alerts (type, dedup_key, payload, created_at) VALUES (?,?,?,?)",
  ).run(type, key, JSON.stringify(payload), ts);
}

describe("buildWalletSeoSummary", () => {
  it("merges wallet_stats / smart_wallets / wallet_age / 30d alerts, hasData=true", () => {
    const db = openDb(":memory:");
    db.prepare(
      "INSERT INTO wallet_stats (wallet, win_rate, realized_pnl, roi, settled_count, fetched_at) VALUES (?, 0.62, 48000, 0.12, 34, ?)",
    ).run(ADDR, NOW);
    db.prepare(
      "INSERT INTO smart_wallets (address, score, is_whitelist, source, updated_at) VALUES (?, 88.5, 1, 'leaderboard:all', ?)",
    ).run(ADDR, NOW);
    db.prepare(
      "INSERT INTO wallet_age (wallet, first_ts, fetched_at) VALUES (?, ?, ?)",
    ).run(ADDR, NOW - 90 * 86400, NOW);
    insertAlert(
      db,
      "a1",
      { proxyWallet: ADDR, conditionId: CID, title: "M" },
      NOW - 86400,
    );
    insertAlert(
      db,
      "a2",
      { proxyWallet: ADDR, conditionId: CID, title: "M" },
      NOW - 40 * 86400,
    ); // 窗口外
    const s = buildWalletSeoSummary(
      db,
      ADDR.toUpperCase().replace("0X", "0x"),
      NOW,
    );
    expect(s.hasData).toBe(true);
    expect(s.address).toBe(ADDR); // 归一小写
    expect(s.winRatePct).toBeCloseTo(62, 6);
    expect(s.realizedPnlUsd).toBe(48000);
    expect(s.settledCount).toBe(34);
    expect(s.isWhitelist).toBe(true);
    expect(s.score).toBeCloseTo(88.5, 6);
    expect(s.alerts30d).toBe(1);
    expect(s.firstSeenTs).toBe(NOW - 90 * 86400);
  });
  it("unknown wallet → hasData=false（页面 noindex 门）", () => {
    const db = openDb(":memory:");
    const s = buildWalletSeoSummary(db, ADDR, NOW);
    expect(s.hasData).toBe(false);
    expect(s.alerts30d).toBe(0);
  });
});

describe("buildMarketSeoSummary", () => {
  it("merges market_meta / token_map title / 30d alert aggregate / consensus_state", () => {
    const db = openDb(":memory:");
    db.prepare(
      "INSERT INTO market_meta (condition_id, meta_json, fetched_at) VALUES (?,?,?)",
    ).run(
      CID,
      JSON.stringify({
        conditionId: CID,
        volume24hr: 500000,
        liquidity: 229000,
        endDate: new Date((NOW + 5 * 3600) * 1000).toISOString(),
        closed: false,
        category: "Sports",
        outcomes: ["Yes", "No"],
        outcomePrices: [0.61, 0.39],
      }),
      NOW,
    );
    db.prepare(
      "INSERT INTO token_map (token_id, condition_id, question, outcome, slug, event_slug, updated_at) VALUES ('t1', ?, 'Chiefs win Super Bowl LX?', 'Yes', 'chiefs-sb', 'sb-lx', ?)",
    ).run(CID, NOW);
    insertAlert(
      db,
      "m1",
      {
        proxyWallet: ADDR,
        conditionId: CID,
        title: "Chiefs win Super Bowl LX?",
        size: 100000,
        price: 0.6,
      },
      NOW - 3600,
    );
    insertAlert(
      db,
      "m2",
      {
        conditionId: CID,
        title: "Chiefs win Super Bowl LX?",
        outcome: "Yes",
        walletCount: 3,
        totalNetUsd: 92000,
      },
      NOW - 7200,
      "consensus",
    );
    db.prepare(
      "INSERT INTO consensus_state (condition_id, outcome, wallet_count, total_usd, last_alert_ts) VALUES (?, 'Yes', 3, 92000, ?)",
    ).run(CID, NOW - 7200);
    const s = buildMarketSeoSummary(db, CID, NOW);
    expect(s.hasData).toBe(true);
    expect(s.title).toBe("Chiefs win Super Bowl LX?");
    expect(s.category).toBe("Sports");
    expect(s.outcomes).toEqual(["Yes", "No"]);
    expect(s.alerts30d).toBe(2);
    expect(s.alertUsd30d).toBeCloseTo(100000 * 0.6 + 92000, 6);
    expect(s.consensus).toEqual([
      { outcome: "Yes", walletCount: 3, totalUsd: 92000 },
    ]);
  });
  it("title falls back to the latest alert payload when token_map is empty", () => {
    const db = openDb(":memory:");
    insertAlert(
      db,
      "m1",
      {
        conditionId: CID,
        title: "Fallback title",
        size: 1000,
        price: 0.5,
        proxyWallet: ADDR,
      },
      NOW - 100,
    );
    const s = buildMarketSeoSummary(db, CID, NOW);
    expect(s.title).toBe("Fallback title");
    expect(s.hasData).toBe(true);
  });
  it("unknown market → hasData=false", () => {
    expect(buildMarketSeoSummary(openDb(":memory:"), CID, NOW).hasData).toBe(
      false,
    );
  });
});

describe("sitemap pages", () => {
  /** 一个钱包在一个市场上的几条提醒。 */
  const alerts = (
    db: DB,
    n: number,
    p: { conditionId?: string; proxyWallet?: string },
    ts = NOW - 100,
  ) => {
    for (let i = 0; i < n; i++) {
      insertAlert(
        db,
        `${p.conditionId}-${p.proxyWallet}-${ts}-${i}`,
        { conditionId: CID, title: "A", proxyWallet: ADDR, ...p },
        ts - i,
      );
    }
  };
  const w = (i: number) => "0x" + i.toString(16).padStart(40, "0");

  it("钱包:白名单的都列;不在白名单的要已结算仓够、提醒也够", () => {
    const db = openDb(":memory:");
    const smart = db.prepare(
      "INSERT INTO smart_wallets (address, score, is_whitelist, updated_at) VALUES (?, 90, ?, ?)",
    );
    smart.run(ADDR, 1, NOW);
    smart.run("not-an-address", 1, NOW);
    smart.run(w(1), 0, NOW); // 池里的候选,没进白名单
    const stats = db.prepare(
      "INSERT INTO wallet_stats (wallet, settled_count, fetched_at) VALUES (?, ?, ?)",
    );
    stats.run(ADDR, 50, NOW); // 重复,只列一次
    stats.run(w(2), 20, NOW - 5);
    stats.run(w(3), 19, NOW); // 仓位不够
    stats.run(w(4), 80, NOW); // 提醒不够
    alerts(db, 3, { proxyWallet: w(2) });
    alerts(db, 3, { proxyWallet: w(3) });
    alerts(db, 2, { proxyWallet: w(4) });
    alerts(db, 5, { proxyWallet: w(4) }, NOW - 200 * 86_400); // 窗口外
    expect(sitemapWalletPages(db, NOW)).toMatchObject([
      { path: `/wallet/${w(2)}`, lastModified: new Date((NOW - 5) * 1000) },
      { path: `/wallet/${ADDR}` },
    ]);
  });

  it("市场:近 180 天至少三条提醒,最近报过的在前", () => {
    const db = openDb(":memory:");
    const cid2 = "0x" + "ef".repeat(32);
    alerts(db, 3, { conditionId: CID }, NOW - 500);
    alerts(db, 3, { conditionId: cid2.toUpperCase().replace("0X", "0x") });
    alerts(db, 2, { conditionId: "0x" + "12".repeat(32) });
    alerts(db, 4, { conditionId: "bad" });
    expect(sitemapMarketPages(db, NOW).map((p) => p.path)).toEqual([
      `/market/${cid2}`,
      `/market/${CID}`,
    ]);
  });

  it("事件:快照里至少两个市场的,按事件成交排;短线涨跌盘不列", () => {
    const db = openDb(":memory:");
    const put = db.prepare(
      "INSERT INTO market_latest (condition_id, rank, seen_at, event_slug, event_vol24, short_window) VALUES (?, 1, ?, ?, ?, ?)",
    );
    put.run("a1", NOW, "small", 10, 0);
    put.run("a2", NOW, "small", 10, 0);
    put.run("b1", NOW, "big", 90, 0);
    put.run("b2", NOW, "big", 90, 0);
    put.run("c1", NOW, "single", 500, 0);
    put.run("d1", NOW, "btc-updown", 900, 1);
    put.run("d2", NOW, "btc-updown", 900, 1);
    put.run("e1", NOW - 3 * 86_400, "old", 900, 0);
    put.run("e2", NOW - 3 * 86_400, "old", 900, 0);
    expect(sitemapEventPages(db).map((p) => p.path)).toEqual([
      "/event/big",
      "/event/small",
    ]);
  });

  it("一页列成中英两个网址,各自写明对方;没有英文网址的不列", () => {
    const [zh, en, ...rest] = bothLanguages("https://x.example", [
      { path: "/markets", priority: 0.8 },
      { path: "/me" },
    ]);
    expect(rest).toEqual([]);
    expect([zh.url, en.url]).toEqual([
      "https://x.example/markets",
      "https://x.example/en/markets",
    ]);
    expect(zh.priority).toBe(0.8);
    expect(zh.alternates).toEqual(en.alternates);
    expect(en.alternates.languages).toEqual({
      zh: "https://x.example/markets",
      en: "https://x.example/en/markets",
      "x-default": "https://x.example/en/markets",
    });
    expect(bothLanguages("https://x.example", [{ path: "/" }])[0].url).toBe(
      "https://x.example",
    );
  });
});

describe("llmsTxt", () => {
  it("emits spec-shaped markdown with live counts and key links", () => {
    const db = openDb(":memory:");
    db.prepare(
      "INSERT INTO smart_wallets (address, score, updated_at) VALUES (?, 90, ?)",
    ).run(ADDR, NOW);
    insertAlert(
      db,
      "a",
      { conditionId: CID, title: "A", proxyWallet: ADDR },
      NOW - 100,
    );
    const txt = llmsTxt(db, "https://x.example");
    expect(txt.startsWith("# WhaleWatch")).toBe(true);
    expect(txt).toContain("> ");
    expect(txt).toContain("https://x.example/en/follow");
    expect(txt).toContain("https://x.example/en/glossary");
    expect(txt).toContain("https://x.example/api-docs/openapi.json");
    expect(txt).toContain("https://x.example/en/indices");
    expect(txt).toContain("https://x.example/en/recap");
    expect(txt).toContain("1 tracked smart-money wallets");
    expect(txt).toContain("Not financial advice");
  });
});

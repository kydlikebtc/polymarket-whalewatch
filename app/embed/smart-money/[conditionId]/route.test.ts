import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { resetRateLimiter } from "../../../../lib/apiGuard";
import { issueApiKey } from "../../../../lib/apiKeys";
import { openDb, type DB } from "../../../../lib/db";
import { EMBED_PALETTE } from "../../../../lib/embedCards";
import { savePartner } from "../../../../lib/partners";
import { setReferralParams } from "../../../../lib/polymarketLinks";
import { writeReferral } from "../../../../lib/referral";
import { readSmartMoneyWidget } from "../../../../lib/smartMoneyWidget";
import { ensureDevUser } from "../../../../lib/users";
import { GET } from "./route";

// /embed/smart-money/{cid}(T25 合作方小组件):聪明钱两边和最近大单;下单按钮用合作方的参数,合作方
// 编号不对就用本站的推荐参数;两个合作方互不串;深浅两色;零上游。

const CID = `0x${"ab".repeat(32)}`;
const OTHER = `0x${"cd".repeat(32)}`;
const NOW = Math.floor(Date.now() / 1000);
const dir = mkdtempSync(join(tmpdir(), "embed-smart-money-"));
const file = join(dir, "test.sqlite");
const saved = { dashDb: process.env.DASH_DB };

let partnerA = 0;
let partnerB = 0;

function withDb<T>(f: (db: DB) => T): T {
  const db = openDb(file);
  try {
    return f(db);
  } finally {
    db.close();
  }
}

beforeAll(() => {
  process.env.DASH_DB = file;
  withDb((db) => {
    db.prepare(
      "INSERT INTO market_latest (condition_id, rank, seen_at, title, event_slug) VALUES (?, 1, ?, 'Fed cuts in January?', 'fed-january')",
    ).run(CID, NOW - 60);
    const insertPos = db.prepare(
      `INSERT INTO smart_positions (wallet, condition_id, outcome_index, outcome, size, cur_price, value_usd, cost_usd, fetched_at, title, event_slug)
       VALUES (?, ?, ?, ?, 100, 0.5, ?, 50, ?, 'Fed cuts in January?', 'fed-january')`,
    );
    insertPos.run(`0x${"1".repeat(40)}`, CID, 0, "Yes", 30_000, NOW - 600);
    insertPos.run(`0x${"2".repeat(40)}`, CID, 0, "Yes", 10_000, NOW - 600);
    insertPos.run(`0x${"3".repeat(40)}`, CID, 1, "No", 10_000, NOW - 600);
    const alert = db.prepare(
      "INSERT INTO alerts (type, dedup_key, payload, created_at) VALUES (?, ?, ?, ?)",
    );
    const p = (side: string, size: number, price: number) =>
      JSON.stringify({
        conditionId: CID,
        side,
        size,
        price,
        outcome: "Yes",
        title: "Fed cuts in January?",
        eventSlug: "fed-january",
      });
    alert.run("large", "t1", p("BUY", 100_000, 0.5), NOW - 3600);
    // 同一笔既是大单又是聪明钱成交:只算一次,标聪明钱。
    alert.run("smart", "t1", p("BUY", 100_000, 0.5), NOW - 3600);
    alert.run("large", "t2", p("SELL", 40_000, 0.6), NOW - 7200);
    alert.run("large", "old", p("BUY", 100_000, 0.5), NOW - 9 * 86_400);
    const key = (label: string) =>
      issueApiKey(db, {
        label,
        tier: "realtime",
        ownerUserId: ensureDevUser(db, label, 1000).id,
      }).id;
    const a = savePartner(db, {
      keyId: key("a"),
      name: "Bot A",
      link: "https://polymarket.com/?via=bot-a",
    });
    const b = savePartner(db, {
      keyId: key("b"),
      name: "Terminal B",
      link: "https://polymarket.com/?ref=term-b",
    });
    if (!a.ok || !b.ok) throw new Error("seed");
    partnerA = a.partner.id;
    partnerB = b.partner.id;
    writeReferral(db, "prediction", [["site", "ww"]], null);
  });
});
afterAll(() => {
  process.env.DASH_DB = saved.dashDb;
  setReferralParams(null);
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(() => resetRateLimiter());

const get = async (cid: string, q = "") => {
  const res = await GET(
    new Request(`http://localhost/embed/smart-money/${cid}${q}`),
    { params: Promise.resolve({ conditionId: cid }) },
  );
  return { res, html: await res.text() };
};
const tradeHref = (html: string) =>
  /class="sm-btn" href="([^"]+)"/.exec(html)?.[1]?.replace(/&amp;/g, "&") ??
  null;

describe("readSmartMoneyWidget", () => {
  it("聪明钱两边、近 7 天的大单(去重)、市场名和事件 slug", () => {
    const w = withDb((db) => readSmartMoneyWidget(db, CID, NOW));
    expect(w).toMatchObject({
      title: "Fed cuts in January?",
      eventSlug: "fed-january",
      empty: false,
    });
    expect(w.smartMoney?.sides.map((s) => [s.wallets, s.valueUsd])).toEqual([
      [2, 40_000],
      [1, 10_000],
    ]);
    expect(w.trades.map((t) => [t.side, t.usd, t.smart])).toEqual([
      ["BUY", 50_000, true],
      ["SELL", 24_000, false],
    ]);
  });

  it("本站什么都没有的市场:empty", () => {
    const w = withDb((db) => readSmartMoneyWidget(db, OTHER, NOW));
    expect(w).toMatchObject({ empty: true, smartMoney: null, trades: [] });
  });
});

describe("GET /embed/smart-money/{cid}", () => {
  it("合作方的下单按钮用它自己的参数;两个合作方互不串;卡上署名", async () => {
    const a = await get(CID, `?partner=${partnerA}`);
    const b = await get(CID, `?partner=${partnerB}`);
    expect(a.res.status).toBe(200);
    expect(tradeHref(a.html)).toBe(
      "https://polymarket.com/event/fed-january?via=bot-a",
    );
    expect(tradeHref(b.html)).toBe(
      "https://polymarket.com/event/fed-january?ref=term-b",
    );
    expect(a.html).toContain("Data from WhaleWatch · for Bot A");
    expect(b.html).toContain("for Terminal B");
    expect(a.html).toContain("2 wallets");
    expect(a.html).toContain("80%");
  });

  it("没给合作方、编号不对或不存在:用本站的推荐参数,不报错", async () => {
    for (const q of ["", "?partner=abc", "?partner=0", "?partner=999"]) {
      const r = await get(CID, q);
      expect(r.res.status, q).toBe(200);
      expect(tradeHref(r.html), q).toBe(
        "https://polymarket.com/event/fed-january?site=ww",
      );
      expect(r.html, q).toContain("Data from WhaleWatch ·");
      expect(r.html, q).not.toContain(" for ");
    }
  });

  it("深色版换底色;conditionId 不对 400;没读数的市场给说明卡", async () => {
    const dark = await get(CID, `?theme=dark&partner=${partnerA}`);
    expect(dark.html).toContain(`background:${EMBED_PALETTE.dark.bg}`);
    expect(dark.res.headers.get("x-robots-tag")).toBe("noindex");
    expect((await get("0x123")).res.status).toBe(400);
    const none = await get(OTHER);
    expect(none.res.status).toBe(200);
    expect(none.html).toContain("no readings for this market");
    expect(tradeHref(none.html)).toBeNull();
  });
});

import { describe, expect, it } from "vitest";
import { ADMIT_EVIDENCE_WINDOW_SEC } from "./admission";
import { openDb, type DB } from "./db";
import { LATEST_FRESH_SEC } from "./marketSnapshot";
import {
  SEARCH_EVENT_HITS,
  SEARCH_MARKET_HITS,
  SEARCH_WALLET_HITS,
} from "./searchRules";
import { buildSearchIndex, searchIndex } from "./siteSearch";

// 2026-11-10 12:20:00 UTC;最近一轮快照的行是 12:15:20 写下的。
const NOW = Date.UTC(2026, 10, 10, 12, 20, 0) / 1000;
const SEEN = NOW - 280;

const cid = (n: number): string => "0x" + n.toString(16).padStart(64, "0");
const wallet = (n: number): string => "0x" + n.toString(16).padStart(40, "0");

interface Over {
  rank?: number;
  seenAt?: number;
  slug?: string | null;
  title?: string | null;
  event?: string | null;
  eventTitle?: string | null;
  category?: string | null;
  subcategory?: string | null;
  outcome0?: string | null;
  price?: number | null;
  vol24?: number | null;
  shortWindow?: boolean;
}

function market(db: DB, n: number, over: Over = {}): void {
  const pick = <T>(v: T | undefined, d: T): T => (v === undefined ? d : v);
  db.prepare(
    `INSERT INTO market_latest
       (condition_id, market_id, rank, seen_at, slug, title, event_slug, event_title, category,
        subcategory, outcome0, outcome1, price, vol24, short_window)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'No', ?, ?, ?)`,
  ).run(
    cid(n),
    over.shortWindow ? null : n,
    over.rank ?? n,
    over.seenAt ?? SEEN,
    pick(over.slug, `m-${n}`),
    pick(over.title, `Market ${n}?`),
    pick(over.event, `event-${n}`),
    pick(over.eventTitle, null),
    pick(over.category, "Politics"),
    pick(over.subcategory, null),
    pick(over.outcome0, "Yes"),
    pick(over.price, 0.5),
    pick(over.vol24, 100_000),
    over.shortWindow ? 1 : 0,
  );
}

function pool(db: DB, n: number, score: number, whitelist = false): void {
  db.prepare(
    "INSERT INTO smart_wallets (address, score, is_whitelist, updated_at) VALUES (?, ?, ?, ?)",
  ).run(wallet(n), score, whitelist ? 1 : 0, NOW);
}

function candidate(db: DB, address: string, evidenceTs: number, k = 1): void {
  db.prepare(
    `INSERT INTO wallet_candidates (address, channel, condition_id, evidence_ts, created_at)
     VALUES (?, 'early_winner', ?, ?, ?)`,
  ).run(address, cid(9000 + k), evidenceTs, evidenceTs);
}

const fresh = (): DB => openDb(":memory:");

describe("buildSearchIndex", () => {
  it("新库:没有快照,什么都没有", () => {
    const db = fresh();
    expect(buildSearchIndex(db, NOW)).toEqual({
      asOf: null,
      markets: [],
      events: [],
      wallets: [],
    });
  });

  it("只读最新一轮的行,按排名排;名字缺了退到 slug,再退到 conditionId", () => {
    const db = fresh();
    market(db, 2, { rank: 2, title: null, slug: "no-title-here" });
    market(db, 1, { rank: 1, title: "Will BTC hit $100k?" });
    market(db, 3, { rank: 3, title: null, slug: null });
    // 上一轮剩下的行:不在这一轮里,不读。
    market(db, 4, { rank: 4, seenAt: SEEN - LATEST_FRESH_SEC - 1 });
    const index = buildSearchIndex(db, NOW);
    expect(index.asOf).toBe(SEEN);
    expect(index.markets.map((m) => [m.conditionId, m.title])).toEqual([
      [cid(1), "Will BTC hit $100k?"],
      [cid(2), "no-title-here"],
      [cid(3), cid(3)],
    ]);
  });

  it("价格留 4 位小数,成交额留到整数美元(浮点尾数不往外传);没有读数还是 null", () => {
    const db = fresh();
    market(db, 1, { rank: 1, price: 0.36000000000000004, vol24: 382077.2819 });
    market(db, 2, { rank: 2, price: 0.99949, vol24: 0.4 });
    market(db, 3, { rank: 3, price: null, vol24: null });
    expect(
      buildSearchIndex(db, NOW).markets.map((m) => [m.price, m.vol24]),
    ).toEqual([
      [0.36, 382077],
      [0.9995, 0],
      [null, null],
    ]);
  });

  it("同一个事件的市场归成一行:数个数、24h 成交加起来;短周期盘不算", () => {
    const db = fresh();
    market(db, 1, {
      event: "fed-december",
      eventTitle: "Fed decision in December?",
      category: "Economy",
      subcategory: "Fed",
      vol24: 300_000,
    });
    market(db, 2, { event: "fed-december", vol24: null });
    market(db, 3, { event: "fed-december", vol24: 50_000 });
    market(db, 4, { event: "btc-up-or-down-5m", shortWindow: true });
    market(db, 5, { event: null });
    market(db, 6, { event: "lonely-event", vol24: null });
    const { events } = buildSearchIndex(db, NOW);
    expect(
      events.map((e) => ({
        slug: e.slug,
        title: e.title,
        category: e.category,
        subcategory: e.subcategory,
        markets: e.markets,
        vol24: e.vol24,
      })),
    ).toEqual([
      {
        slug: "fed-december",
        title: "Fed decision in December?",
        category: "Economy",
        subcategory: "Fed",
        markets: 3,
        vol24: 350_000,
      },
      {
        // 事件没有名字:用它的 slug;一个读数都没有:成交是 null,不是 0。
        slug: "lonely-event",
        title: "lonely-event",
        category: "Politics",
        subcategory: null,
        markets: 1,
        vol24: null,
      },
    ]);
  });

  it("钱包:池内按评分在前,30 天内有证据的候选在后,地址一律小写,不重复", () => {
    const db = fresh();
    pool(db, 0xa1, 61.5);
    pool(db, 0xa2, 88, true);
    db.prepare(
      "INSERT INTO smart_wallets (address, score, is_whitelist) VALUES (?, 70, 0)",
    ).run("0x" + "AB".repeat(20));
    // 候选:一个新的、一个过了 30 天的、一个已经在池里的、同一个钱包两条证据。
    candidate(db, wallet(0xc1), NOW - 86_400, 1);
    candidate(db, wallet(0xc1), NOW - 2 * 86_400, 2);
    candidate(db, wallet(0xc2), NOW - ADMIT_EVIDENCE_WINDOW_SEC - 1);
    candidate(db, wallet(0xa1), NOW - 86_400);
    candidate(db, "0x" + "CD".repeat(20), NOW - 3600);
    expect(buildSearchIndex(db, NOW).wallets).toEqual([
      { address: wallet(0xa2), status: "whitelist", score: 88 },
      { address: "0x" + "ab".repeat(20), status: "pool", score: 70 },
      { address: wallet(0xa1), status: "pool", score: 61.5 },
      { address: wallet(0xc1), status: "candidate", score: null },
      { address: "0x" + "cd".repeat(20), status: "candidate", score: null },
    ]);
  });
});

describe("searchIndex", () => {
  function seeded(): DB {
    const db = fresh();
    market(db, 1, {
      title: "Will Bitcoin reach $100k by December?",
      slug: "bitcoin-100k-december",
      event: "bitcoin-price-december",
      eventTitle: "What price will Bitcoin hit in December?",
      category: "Crypto",
      vol24: 900_000,
      price: 0.31,
    });
    market(db, 2, {
      title: "Will Bitcoin reach $120k by December?",
      slug: "bitcoin-120k-december",
      event: "bitcoin-price-december",
      eventTitle: "What price will Bitcoin hit in December?",
      category: "Crypto",
      vol24: 400_000,
    });
    market(db, 3, {
      title: "Bitcoin Up or Down - 12:15PM ET",
      slug: "btc-updown-5m-1",
      event: "btc-updown-5m-1",
      category: "Crypto",
      vol24: 2_000_000,
      shortWindow: true,
    });
    market(db, 4, {
      title: "Fed decreases rates by 50 bps?",
      slug: "fed-cuts-50-bps",
      event: "fed-decision-in-december",
      eventTitle: "Fed decision in December?",
      category: "Economy",
      vol24: 700_000,
    });
    market(db, 5, {
      title: "No change in Fed rates?",
      slug: "fed-no-change",
      event: "fed-decision-in-december",
      eventTitle: "Fed decision in December?",
      category: "Economy",
      vol24: null,
    });
    market(db, 6, {
      title: "Lakers vs. Celtics",
      slug: "nba-lal-bos-2026-11-10",
      event: "nba-lal-bos-2026-11-10",
      eventTitle: "Lakers vs. Celtics",
      category: "Sports",
      subcategory: "NBA",
      outcome0: "Lakers",
      vol24: 150_000,
    });
    return db;
  }

  it("不到两个字符不找;在多少个市场里找照样说", () => {
    const index = buildSearchIndex(seeded(), NOW);
    for (const q of ["", " ", "b", " b "]) {
      expect(searchIndex(index, q)).toEqual({
        q: q.trim(),
        asOf: SEEN,
        scope: 6,
        markets: [],
        marketsTotal: 0,
        events: [],
        wallets: [],
      });
    }
  });

  it("每个词都要出现,不分大小写,标题、事件标题、两个 slug 都算", () => {
    const index = buildSearchIndex(seeded(), NOW);
    const ids = (q: string): string[] =>
      searchIndex(index, q).markets.map((m) => m.conditionId);
    // 标题里的词。
    expect(ids("LAKERS celtics")).toEqual([cid(6)]);
    // 一个词在标题里、一个只在事件标题里。
    expect(ids("change decision")).toEqual([cid(5)]);
    // 只在 slug 里。
    expect(ids("lal-bos")).toEqual([cid(6)]);
    // 只在事件的 slug 里。
    expect(ids("price-december")).toEqual([cid(1), cid(2)]);
    // 有一个词哪儿都没有。
    expect(ids("bitcoin lakers")).toEqual([]);
  });

  it("排在前面的:不是短周期盘的、标题里整句出现的、24h 成交大的", () => {
    const index = buildSearchIndex(seeded(), NOW);
    const hit = searchIndex(index, "bitcoin");
    // 短周期盘成交最大,还是排在最后。
    expect(hit.markets.map((m) => m.conditionId)).toEqual([
      cid(1),
      cid(2),
      cid(3),
    ]);
    expect(hit.marketsTotal).toBe(3);
    // 「fed decision」整句只在事件标题里;「fed rates」整句只在第 5 个市场的标题里,
    // 所以它排到成交更大的第 4 个前面。
    expect(
      searchIndex(index, "fed rates").markets.map((m) => m.conditionId),
    ).toEqual([cid(5), cid(4)]);
    expect(
      searchIndex(index, "fed december").markets.map((m) => m.conditionId),
    ).toEqual([cid(4), cid(5)]);
  });

  it("给出去的一行只有面板要的字段", () => {
    const index = buildSearchIndex(seeded(), NOW);
    const hit = searchIndex(index, "  bitcoin   100k ");
    expect(hit.q).toBe("bitcoin 100k");
    expect(hit.markets).toEqual([
      {
        conditionId: cid(1),
        title: "Will Bitcoin reach $100k by December?",
        eventSlug: "bitcoin-price-december",
        eventTitle: "What price will Bitcoin hit in December?",
        category: "Crypto",
        subcategory: null,
        outcome0: "Yes",
        price: 0.31,
        vol24: 900_000,
        shortWindow: false,
      },
    ]);
  });

  it("市场只给头几个,一共几个另外说", () => {
    const db = fresh();
    for (let n = 1; n <= SEARCH_MARKET_HITS + 5; n++) {
      market(db, n, { title: `Election question ${n}`, vol24: 1000 * n });
    }
    const hit = searchIndex(buildSearchIndex(db, NOW), "election");
    expect(hit.markets).toHaveLength(SEARCH_MARKET_HITS);
    expect(hit.marketsTotal).toBe(SEARCH_MARKET_HITS + 5);
    // 成交大的在前。
    expect(hit.markets[0].conditionId).toBe(cid(SEARCH_MARKET_HITS + 5));
  });

  it("事件:自己的名字配得上、表里有它两个以上的市场才单列", () => {
    const index = buildSearchIndex(seeded(), NOW);
    expect(searchIndex(index, "fed december").events).toEqual([
      {
        slug: "fed-decision-in-december",
        title: "Fed decision in December?",
        category: "Economy",
        subcategory: null,
        markets: 2,
        vol24: 700_000,
      },
    ]);
    // 只有一个市场的事件不单列:那一行市场已经是它了。
    expect(searchIndex(index, "lakers").events).toEqual([]);
    // 词只在市场的标题里、不在事件的名字里:事件不列。
    expect(searchIndex(index, "bps").events).toEqual([]);
    expect(searchIndex(index, "bps").markets).toHaveLength(1);
    // 两个事件都配得上:成交大的在前。
    expect(searchIndex(index, "december").events.map((e) => e.slug)).toEqual([
      "bitcoin-price-december",
      "fed-decision-in-december",
    ]);
  });

  it("事件最多给几个", () => {
    const db = fresh();
    let n = 1;
    for (let e = 1; e <= SEARCH_EVENT_HITS + 2; e++) {
      for (let k = 0; k < 2; k++) {
        market(db, n++, {
          event: `senate-race-${e}`,
          eventTitle: `Senate race ${e}`,
          vol24: e * 1000,
        });
      }
    }
    const hit = searchIndex(buildSearchIndex(db, NOW), "senate race");
    expect(hit.events).toHaveLength(SEARCH_EVENT_HITS);
    expect(hit.events[0].slug).toBe(`senate-race-${SEARCH_EVENT_HITS + 2}`);
  });

  it("0x 开头的半截:按 conditionId 的开头找市场,按地址的开头找钱包", () => {
    const db = seeded();
    db.prepare(
      "UPDATE market_latest SET condition_id = ? WHERE condition_id = ?",
    ).run("0xabcd" + "1".repeat(60), cid(6));
    pool(db, 0xa1, 50);
    db.prepare(
      "INSERT INTO smart_wallets (address, score, is_whitelist) VALUES (?, 90, 1)",
    ).run("0xabcd" + "2".repeat(36));
    for (let k = 0; k < SEARCH_WALLET_HITS + 2; k++) {
      candidate(db, "0xabcd" + k.toString(16).padStart(36, "3"), NOW - 3600, k);
    }
    const index = buildSearchIndex(db, NOW);
    const hit = searchIndex(index, "0xABCD");
    expect(hit.markets.map((m) => m.conditionId)).toEqual([
      "0xabcd" + "1".repeat(60),
    ]);
    expect(hit.wallets).toHaveLength(SEARCH_WALLET_HITS);
    // 池内的在候选前面。
    expect(hit.wallets[0]).toEqual({
      address: "0xabcd" + "2".repeat(36),
      status: "whitelist",
      score: 90,
    });
    expect(hit.wallets.slice(1).every((w) => w.status === "candidate")).toBe(
      true,
    );
    // 0x 后面不到 4 位:太短,不按开头找。
    expect(searchIndex(index, "0xab").wallets).toEqual([]);
    // 不是 0x 开头的十六进制串就是普通的词。
    expect(searchIndex(index, "abcd").wallets).toEqual([]);
  });
});

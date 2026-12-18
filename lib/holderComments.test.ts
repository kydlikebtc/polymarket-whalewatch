import { beforeEach, describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import {
  HC_FIRST_LOOKBACK_SEC,
  HC_KEEP_DAYS,
  HC_MAX_CHARS,
  bestPosition,
  bodyHash,
  charLength,
  cleanBody,
  commentsUrl,
  hasLink,
  holderCommentScope,
  parseComment,
  parsePositionSize,
  parseVoicesQuery,
  readHolderCommentsRun,
  readMarketComments,
  readVoices,
  resetHolderCommentsState,
  runHolderCommentsPass,
  screenComment,
  stripLinks,
  truncateChars,
  type RawComment,
  type TokenInfo,
} from "./holderComments";

const W1 = "0x" + "a1".repeat(20);
const W2 = "0x" + "b2".repeat(20);
const SMART = "0x" + "c3".repeat(20);
const cid = (n: number) => "0x" + n.toString(16).padStart(64, "0");
const NOW = 1_800_000_000 - (1_800_000_000 % 3600) + 600;
const iso = (sec: number) => new Date(sec * 1000).toISOString();

function market(
  db: DB,
  c: string,
  slug: string,
  oi: number,
  tokens: [string, string],
  price = 0.4,
) {
  db.prepare(
    `INSERT INTO market_latest (condition_id, rank, seen_at, title, event_slug, event_title, outcome0, outcome1, price, price1,
       short_window, oi, token0, token1)
     VALUES (?, 1, ?, ?, ?, ?, 'Yes', 'No', ?, ?, 0, ?, ?, ?)`,
  ).run(
    c,
    NOW - 60,
    `Market ${slug}`,
    slug,
    `Event ${slug}`,
    price,
    1 - price,
    oi,
    tokens[0],
    tokens[1],
  );
}

const raw = (
  o: Partial<{
    id: string;
    body: string;
    at: number;
    wallet: string | null;
    name: string;
    pub: boolean;
    positions: { tokenId: string; positionSize: string }[];
    reports: number;
    parent: string;
  }> = {},
) => ({
  id: o.id ?? "1",
  body: o.body ?? "I think this resolves yes because of the polls.",
  parentEntityType: "Event",
  parentEntityID: 7,
  ...(o.parent ? { parentCommentID: o.parent } : {}),
  userAddress: "0x" + "ee".repeat(20),
  createdAt: iso(o.at ?? NOW - 600),
  reportCount: o.reports ?? 0,
  reactionCount: 2,
  profile: {
    name: o.name ?? "alice",
    pseudonym: "Grateful-Ore",
    displayUsernamePublic: o.pub ?? true,
    ...(o.wallet === null ? {} : { proxyWallet: o.wallet ?? W1 }),
    positions: o.positions ?? [{ tokenId: "t0", positionSize: "5000000000" }],
  },
});

const parsed = (o: Parameters<typeof raw>[0] = {}): RawComment =>
  parseComment(raw(o))!;

const TOKENS = new Map<string, TokenInfo>([
  ["t0", { conditionId: cid(1), outcome: "Yes", price: 0.4 }],
  ["t1", { conditionId: cid(1), outcome: "No", price: 0.6 }],
  ["u0", { conditionId: cid(2), outcome: "Yes", price: 0.1 }],
]);

beforeEach(() => resetHolderCommentsState());

describe("正文", () => {
  it("去控制字符、合并空白，换行最多空一行", () => {
    expect(cleanBody("  a\u0000b\t\tc \r\n\r\n\r\n\nd\u200b ")).toBe(
      "a b c\n\nd",
    );
  });
  it("认得 http(s)、www. 和常见域名", () => {
    expect(hasLink("see https://x.y/z")).toBe(true);
    expect(hasLink("go to www.example.org now")).toBe(true);
    expect(hasLink("join polymarket-alpha.io today")).toBe(true);
    expect(hasLink("t.me/somegroup")).toBe(true);
    expect(hasLink("No link here, just 3.5 odds and U.S. politics")).toBe(
      false,
    );
    expect(stripLinks("buy at https://evil.example/x now")).toBe("buy at now");
  });
  it("按字符数长度、截断", () => {
    expect(charLength("中文 评论")).toBe(4);
    expect(charLength("😀😀")).toBe(2);
    const long = "字".repeat(HC_MAX_CHARS + 20);
    const cut = truncateChars(long);
    expect(Array.from(cut).length).toBe(HC_MAX_CHARS + 1);
    expect(cut.endsWith("…")).toBe(true);
    expect(truncateChars("short")).toBe("short");
  });
  it("去重摘要不分大小写和空白", () => {
    expect(bodyHash("Hello  World")).toBe(bodyHash("hello\nworld"));
    expect(bodyHash("hello world")).not.toBe(bodyHash("hello worlds"));
  });
});

describe("parseComment", () => {
  it("读出交易钱包、公开名字、股数（6 位小数）", () => {
    const c = parsed({
      positions: [{ tokenId: "t0", positionSize: "7457921579" }],
    });
    expect(c.wallet).toBe(W1);
    expect(c.author).toBe("alice");
    expect(c.positions).toEqual([{ tokenId: "t0", shares: 7457.921579 }]);
    expect(c.createdAt).toBe(NOW - 600);
    expect(c.isReply).toBe(false);
    expect(c.reactionCount).toBe(2);
  });
  it("没公开名字时不显示名字；回复标出来", () => {
    expect(parsed({ pub: false }).author).toBeNull();
    expect(parsed({ parent: "99" }).isReply).toBe(true);
  });
  it("认不出的行是 null；positionSize 不是整数字符串不数", () => {
    expect(parseComment({ id: "1" })).toBeNull();
    expect(parseComment("x")).toBeNull();
    expect(parsePositionSize("12.5")).toBeNull();
    expect(parsePositionSize("1000000")).toBe(1);
  });
});

describe("bestPosition", () => {
  it("同一个市场两边加在一起，取最大的市场；不认得的 token 不数", () => {
    const b = bestPosition(
      [
        { tokenId: "t0", shares: 1000 },
        { tokenId: "t1", shares: 1000 },
        { tokenId: "u0", shares: 5000 },
        { tokenId: "zz", shares: 1e9 },
      ],
      TOKENS,
    );
    expect(b).toEqual({ conditionId: cid(1), outcome: "No", usd: 1000 });
    expect(bestPosition([{ tokenId: "zz", shares: 10 }], TOKENS)).toBeNull();
  });
});

describe("screenComment（留哪些）", () => {
  const ctx = (o: Partial<{ smart: boolean; seen: Set<string> }> = {}) => ({
    tokens: TOKENS,
    smart: o.smart ?? false,
    seenHashes: o.seen ?? new Set<string>(),
  });

  it("持仓 ≥ $1,000 的留，挂在最大的市场上", () => {
    const r = screenComment(parsed(), ctx()); // 5,000 股 × 0.4 = $2,000
    expect(r.keep).toBe(true);
    if (r.keep) {
      expect(r.best).toEqual({
        conditionId: cid(1),
        outcome: "Yes",
        usd: 2000,
      });
      expect(r.smart).toBe(false);
    }
  });
  it("持仓不到 $1,000 不留；在聪明钱池里就留", () => {
    const small = parsed({
      positions: [{ tokenId: "t0", positionSize: "2000000000" }],
    }); // $800
    expect(screenComment(small, ctx())).toEqual({
      keep: false,
      reason: "not_holder",
    });
    expect(screenComment(small, ctx({ smart: true })).keep).toBe(true);
    const none = parsed({ positions: [] });
    expect(screenComment(none, ctx()).keep).toBe(false);
    expect(screenComment(none, ctx({ smart: true })).keep).toBe(true);
  });
  it("太短的不留", () => {
    expect(
      screenComment(parsed({ body: "  lol  yes  " }), ctx({ smart: true })),
    ).toEqual({
      keep: false,
      reason: "short",
    });
  });
  it("带链接的不留", () => {
    expect(
      screenComment(
        parsed({ body: "Free signals here https://t.co/abc join now" }),
        ctx({ smart: true }),
      ),
    ).toEqual({ keep: false, reason: "link" });
  });
  it("重复的不留（不分大小写、空白）", () => {
    const seen = new Set([
      bodyHash("I think this resolves YES because of the polls."),
    ]);
    expect(screenComment(parsed(), ctx({ seen }))).toEqual({
      keep: false,
      reason: "dup",
    });
  });
  it("被举报 3 次以上不留；没有交易钱包不留", () => {
    expect(screenComment(parsed({ reports: 3 }), ctx())).toEqual({
      keep: false,
      reason: "reported",
    });
    expect(screenComment(parsed({ wallet: null }), ctx())).toEqual({
      keep: false,
      reason: "no_wallet",
    });
  });
  it("正文截到 500 字", () => {
    const r = screenComment(parsed({ body: "长".repeat(800) }), ctx());
    expect(r.keep && Array.from(r.body).length).toBe(HC_MAX_CHARS + 1);
  });
  it("含脚本标签的正文原样留成纯文本（显示时由 React 转义）", () => {
    const r = screenComment(
      parsed({ body: '<script>alert("x")</script> buying more yes here' }),
      ctx(),
    );
    expect(r.keep && r.body).toBe(
      '<script>alert("x")</script> buying more yes here',
    );
  });
});

describe("commentsUrl", () => {
  it("按事件、带持仓、只要持有人、新的在前", () => {
    expect(commentsUrl(79987)).toBe(
      "https://gamma-api.polymarket.com/comments?parent_entity_type=Event&parent_entity_id=79987&get_positions=true&holders_only=true&order=createdAt&ascending=false&limit=50",
    );
  });
});

// ------------------------------------------------------------------ 一轮

function json(body: unknown, status = 200) {
  return Promise.resolve(
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    }),
  );
}

function gammaFake(ids: Record<string, number>) {
  const calls: string[] = [];
  const f = (url: string) => {
    calls.push(url);
    const u = new URL(url);
    const slugs = u.searchParams.getAll("slug");
    const rows = slugs
      .filter((s) => s in ids)
      .map((s) => ({ id: String(ids[s]), slug: s }));
    return json(
      u.pathname.endsWith("/keyset")
        ? { events: rows, next_cursor: null }
        : rows,
    );
  };
  return { f, calls };
}

function seed(db: DB) {
  market(db, cid(1), "ev-a", 5_000_000, ["t0", "t1"]);
  market(db, cid(2), "ev-a", 1_000_000, ["u0", "u1"], 0.1);
  market(db, cid(3), "ev-b", 3_000_000, ["v0", "v1"]);
  db.prepare("INSERT INTO smart_wallets (address, score) VALUES (?, 1)").run(
    SMART,
  );
}

describe("holderCommentScope", () => {
  it("按未平仓量取市场再归到事件", () => {
    const db = openDb(":memory:");
    seed(db);
    expect(holderCommentScope(db, NOW).map((s) => s.slug)).toEqual([
      "ev-a",
      "ev-b",
    ]);
  });
});

describe("runHolderCommentsPass", () => {
  it("问事件 id、读评论、筛、存；同一小时不再读；下一小时只看新的", async () => {
    const db = openDb(":memory:");
    seed(db);
    const g = gammaFake({ "ev-a": 11, "ev-b": 22 });
    const asked: string[] = [];
    let bodyA: unknown[] = [
      raw({ id: "a1", at: NOW - 3000 }),
      raw({
        id: "a2",
        at: NOW - 2000,
        body: "i think THIS resolves yes because of the polls.",
      }), // 重复
      raw({
        id: "a3",
        at: NOW - 1000,
        wallet: SMART,
        positions: [],
        body: "Smart money says no on this one.",
      }),
      raw({
        id: "a4",
        at: NOW - 900,
        wallet: W2,
        body: "Small holder chiming in on this.",
        positions: [{ tokenId: "t0", positionSize: "100000000" }],
      }), // $40
      raw({
        id: "a5",
        at: NOW - HC_FIRST_LOOKBACK_SEC - 10,
        body: "Very old comment on this market.",
      }),
    ];
    const fetcher = (url: string) => {
      asked.push(url);
      const id = new URL(url).searchParams.get("parent_entity_id");
      return json(id === "11" ? bodyA : []);
    };
    const r = await runHolderCommentsPass(db, {
      nowSec: () => NOW,
      nowMs: () => NOW * 1000,
      fetcher,
      gammaFetcher: g.f,
    });
    expect(r).toMatchObject({
      scope: 2,
      due: 2,
      idLookups: 2,
      asked: 2,
      failed: 0,
      seen: 4,
      stored: 2,
    });
    expect(r.dropped).toMatchObject({ dup: 1, not_holder: 1 });
    expect(readHolderCommentsRun(db)?.stored).toBe(2);
    const card = readMarketComments(db, cid(1), NOW);
    expect(card.total).toBe(1);
    expect(card.comments[0]).toMatchObject({
      wallet: W1,
      author: "alice",
      positionUsd: 2000,
      outcome: "Yes",
      smart: false,
      marketTitle: "Market ev-a",
      eventSlug: "ev-a",
    });
    const v = readVoices(db, NOW, { days: 7, smartOnly: true, minUsd: 0 });
    expect(v.comments.map((c) => c.body)).toEqual([
      "Smart money says no on this one.",
    ]);
    expect(v.comments[0].conditionId).toBeNull();

    // 同一小时：不再读
    const again = await runHolderCommentsPass(db, {
      nowSec: () => NOW + 600,
      nowMs: () => (NOW + 600) * 1000,
      fetcher,
      gammaFetcher: g.f,
    });
    expect(again).toMatchObject({ due: 0, asked: 0 });

    // 下一小时：id 不再问，只看上次之后的评论
    const gammaCalls = g.calls.length;
    bodyA = [
      raw({
        id: "a6",
        at: NOW + 3000,
        body: "New info: the candidate dropped out today.",
      }),
      ...bodyA,
    ];
    db.prepare("UPDATE market_latest SET seen_at = ?").run(NOW + 3500);
    const next = await runHolderCommentsPass(db, {
      nowSec: () => NOW + 3600,
      nowMs: () => (NOW + 3600) * 1000,
      fetcher,
      gammaFetcher: g.f,
    });
    expect(g.calls.length).toBe(gammaCalls);
    expect(next).toMatchObject({ idLookups: 0, seen: 1, stored: 1 });
  });

  it("gamma 不认得的事件一天内不再问；评论读失败记下来", async () => {
    const db = openDb(":memory:");
    seed(db);
    const g = gammaFake({ "ev-a": 11 });
    const r = await runHolderCommentsPass(db, {
      nowSec: () => NOW,
      nowMs: () => NOW * 1000,
      fetcher: () => json({ error: "x" }, 500),
      gammaFetcher: g.f,
    });
    expect(r).toMatchObject({ asked: 1, failed: 1, stored: 0 });
    expect(r.error).toBe("comments 500");
    const row = db
      .prepare(
        "SELECT event_id FROM holder_comment_events WHERE event_slug = 'ev-b'",
      )
      .get() as { event_id: number | null };
    expect(row.event_id).toBeNull();
    db.prepare("UPDATE market_latest SET seen_at = ?").run(NOW + 3500);
    const r2 = await runHolderCommentsPass(db, {
      nowSec: () => NOW + 3600,
      nowMs: () => (NOW + 3600) * 1000,
      fetcher: () => json([]),
      gammaFetcher: g.f,
    });
    expect(r2.idLookups).toBe(0);
    expect(r2.asked).toBe(1);
  });

  it("过了 90 天的删掉", async () => {
    const db = openDb(":memory:");
    db.prepare(
      `INSERT INTO holder_comments(comment_id, event_slug, wallet, body, body_hash, created_at, read_at)
       VALUES('old', 'x', ?, 'b', 'h', ?, ?)`,
    ).run(W1, NOW - HC_KEEP_DAYS * 86_400 - 1, NOW);
    const r = await runHolderCommentsPass(db, {
      nowSec: () => NOW,
      nowMs: () => NOW * 1000,
      fetcher: () => json([]),
      gammaFetcher: gammaFake({}).f,
    });
    expect(r.pruned).toBe(1);
  });
});

describe("读", () => {
  it("展示前再去一次链接", () => {
    const db = openDb(":memory:");
    db.prepare(
      `INSERT INTO holder_comments(comment_id, event_slug, condition_id, wallet, body, body_hash, created_at, read_at)
       VALUES('1', 'x', ?, ?, 'look www.spam.example.com ok', 'h', ?, ?)`,
    ).run(cid(1), W1, NOW - 10, NOW);
    expect(readMarketComments(db, cid(1), NOW).comments[0].body).toBe(
      "look ok",
    );
  });
  it("筛选参数只认固定的几档", () => {
    expect(
      parseVoicesQuery(new URLSearchParams("days=1&smart=1&min=10000")),
    ).toEqual({
      days: 1,
      smartOnly: true,
      minUsd: 10_000,
    });
    expect(parseVoicesQuery(new URLSearchParams("days=3&min=5"))).toEqual({
      days: 7,
      smartOnly: false,
      minUsd: 0,
    });
  });
});

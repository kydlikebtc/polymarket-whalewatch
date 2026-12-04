import Database from "better-sqlite3";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "../db";
import { listDiscordEvents } from "../discordEvents";
import { MARKET_META_VERSION } from "../gamma";
import { runNotificationsCycle } from "../notificationDelivery";
import {
  listNotifications,
  listWatchRules,
  matchWatchRule,
  saveWatchRule,
  WatchRuleInput,
  type NotificationEvent,
  type WatchRule,
} from "../notifications";
import { grantPlan, upsertUserByTgChat } from "../users";
import type { Book } from "../orderBook";
import { CASE_EXPECTED, CASE_TAKER_FEED } from "./fixtures/cases";
import { fakeWallet } from "./fixtures/dec03";
import {
  ORDER_EVENTS_END,
  ORDER_EVENTS_FEED,
  ORDER_EVENTS_T,
} from "./fixtures/orderEvents";
import {
  dumpPersonal,
  runGolden,
  runPersonal,
  type PersonalSent,
} from "./fixtures/personalRun";
import {
  chaseAllows,
  NoticePrices,
  priceLine,
  stakeLine,
  withNoticeLines,
} from "./personal";
import { OrderQuoteReader } from "./quotes";

// 个人规则按合单（拆单聚合 S22，阶段 2 规格「P20 · S22」）的六条验收，加上几样纯函数的边界。
// 场景是 lib/orders/fixtures/personalRun.ts：逐笔规则和合单引擎按 4 秒一轮跑一段成交流（和 worker 一样
// 走 runAlertRound），通知循环每 32 秒一轮，假 Telegram 收下私信。

const GOLDEN = "lib/orders/fixtures/personal-golden.json";

let db: DB;
beforeEach(() => {
  db = openDb(":memory:");
  // 和 personal-golden.json 生成时的环境一样。
  vi.stubEnv("TELEGRAM_BOT_TOKEN", "golden-token");
  vi.stubEnv("DISCORD_BOT_TOKEN", "");
  vi.stubEnv("PUBLIC_URL", "https://example.com");
});
afterEach(() => {
  db.close();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const caseFeed = (wallet: number) =>
  CASE_TAKER_FEED.filter((t) => t.proxyWallet === fakeWallet(wallet));
const A_FEED = caseFeed(5);
const A0 = A_FEED[0].timestamp;
// 案例 D（W04 的两个代币，1796262067 起）；W04 也是案例 B（1796263801 起），这里只要 D。
const D_FEED = caseFeed(4).filter((t) => t.timestamp < 1_796_263_000);
const D0 = D_FEED[0].timestamp;
const C_FEED = caseFeed(3);
const C0 = C_FEED[0].timestamp;

/** 一个用户和他的规则（规则在 at 建好，起算在成交流之前）。 */
function user(
  chatId: string,
  rules: Record<string, unknown>[],
  o: { paid?: boolean; at: number },
): number {
  const u = upsertUserByTgChat(db, { chatId }, o.at);
  if (o.paid !== false)
    grantPlan(db, { id: u.id, plan: "paid", days: 30 }, o.at);
  for (const r of rules) saveWatchRule(db, u.id, r, o.at);
  return u.id;
}

interface Row {
  owner_user_id: number;
  event_key: string;
  emitted_at: number;
  available_at: number;
  render_due: number | null;
  event: NotificationEvent;
}

function rows(userId: number): Row[] {
  return (
    db
      .prepare(
        "SELECT owner_user_id, event_key, emitted_at, available_at, render_due, event_json FROM user_notifications WHERE owner_user_id = ? ORDER BY id",
      )
      .all(userId) as (Omit<Row, "event"> & { event_json: string })[]
  ).map(({ event_json, ...r }) => ({ ...r, event: JSON.parse(event_json) }));
}

const rootOf = (asset: string): number =>
  (
    db
      .prepare(
        "SELECT id FROM orders WHERE role = 'root' AND asset = ? ORDER BY id LIMIT 1",
      )
      .get(asset) as { id: number }
  ).id;

/** 一个假盘口：每个代币一个卖一价（买一低 4¢），fail 里的代币读出错。记下读了几次。 */
function fakeBooks(asks: Record<string, number>, fail: string[] = []) {
  const reads: string[] = [];
  const reader = new OrderQuoteReader(async (asset): Promise<Book> => {
    reads.push(asset);
    if (fail.includes(asset)) throw new Error("book down");
    const ask = asks[asset];
    return ask == null
      ? { asks: [], bids: [] }
      : {
          asks: [{ price: ask, size: 100_000 }],
          bids: [{ price: ask - 0.04, size: 100_000 }],
        };
  });
  return { reads, prices: new NoticePrices(reader) };
}

const cycleWith =
  (prices: NoticePrices) => (nowSec: number, fetchFn: typeof fetch) =>
    runNotificationsCycle(db, { nowSec, fetchFn, healthy: true, prices });

describe("验收 1 · 老规则读出来三个字段都是默认值，收到的通知和改动前逐字节相同", () => {
  it("老规则没有这三项：按成交、不限追价、没有单注", () => {
    const u = upsertUserByTgChat(db, { chatId: "101" }, 1000);
    db.prepare(
      "INSERT INTO watch_rules(owner_user_id,definition,active,created_at,starts_at) VALUES(?,?,1,1000,1000)",
    ).run(
      u.id,
      JSON.stringify({
        name: "Old",
        kinds: ["large"],
        minUsd: 50_000,
        channels: ["inbox"],
      }),
    );
    expect(listWatchRules(db, u.id)[0]).toMatchObject({
      matchOn: "fill",
      maxChaseCents: null,
      stakeUsd: null,
      minUsd: 50_000,
    });
  });

  it("合单推送关着：存下的通知、投递和 Telegram 私信和改动前的代码跑出来的逐字节相同", async () => {
    const got = await runGolden(db, "off");
    expect(`${JSON.stringify(got, null, 1)}\n`).toBe(
      readFileSync(GOLDEN, "utf8"),
    );
  });

  it("合单推送开着：老规则也只收逐笔事件，和推送关着时改动前的逐字节相同（不收合单事件）", async () => {
    const got = await runGolden(db, "on");
    // 这一份成交流在推送开着时确实出了合单事件（老代码会把它们给老规则）。
    expect(
      (
        db
          .prepare(
            "SELECT COUNT(*) AS n FROM order_events WHERE mode = 'live' AND kind = 'open'",
          )
          .get() as { n: number }
      ).n,
    ).toBeGreaterThan(0);
    expect(`${JSON.stringify(got, null, 1)}\n`).toBe(
      readFileSync(GOLDEN, "utf8"),
    );
  });
});

describe("验收 2 · 按合单、最小金额 5 万", () => {
  it("推送开着：案例 D 的两张（$40,515、$24,203）不通知，案例 A 首发 $147,933 就通知", async () => {
    const id = user(
      "201",
      [
        {
          name: "按合单 5 万",
          kinds: ["large"],
          matchOn: "order",
          minUsd: 50_000,
          channels: ["inbox", "telegram"],
        },
      ],
      { at: D0 - 100 },
    );
    const sent = await runPersonal(db, {
      feed: [...D_FEED, ...A_FEED],
      start: D0 - 10,
      until: A0 + 400,
      push: "on",
    });
    const got = rows(id);
    const a = rootOf(A_FEED[0].asset);
    // 案例 A：首发一条完整的，之后过 $250,000 那一档的加码一行。
    expect(got.map((r) => r.event_key)).toEqual([
      `order:${a}:open:0`,
      `order:${a}:add:0`,
    ]);
    const root = db
      .prepare("SELECT fired_at FROM orders WHERE id = ?")
      .get(rootOf(A_FEED[0].asset)) as { fired_at: number };
    // 首发那一刻就是通知的事件时刻（不等合单收单）。
    expect(got[0].emitted_at).toBe(root.fired_at);
    expect(got[0].event.content).toContain(
      `累计 $${CASE_EXPECTED.A.firstUsd.toLocaleString("en-US")} · 2 笔 · 同一秒`,
    );
    expect(got[0].event.content.split("\n")[0]).toBe(
      "**大额合单** · " + A_FEED[0].title,
    );
    // 案例 D 两张合单都在库里，只是不到 5 万。
    const d = db
      .prepare(
        "SELECT asset, ROUND(usd) AS usd FROM order_chains WHERE wallet = ? ORDER BY asset",
      )
      .all(fakeWallet(4)) as { asset: string; usd: number }[];
    expect(Object.fromEntries(d.map((r) => [r.asset, r.usd]))).toEqual(
      CASE_EXPECTED.D.orders,
    );
    expect(got[1].event.content.split("\n").slice(0, 2)).toEqual([
      `**合单跟进** · ${A_FEED[0].title}`,
      "加码到 $259,307，4 笔",
    ]);
    expect(sent.map((s) => s.text)).toEqual(got.map((r) => r.event.content));
  });

  it("推送关着：没有合单事件，按合单的规则按成交匹配（逐笔事件，单笔 5 万以上的才有）", async () => {
    const id = user(
      "201",
      [
        {
          name: "按合单 5 万",
          kinds: ["large"],
          matchOn: "order",
          minUsd: 50_000,
          channels: ["inbox"],
        },
      ],
      { at: D0 - 100 },
    );
    await runPersonal(db, {
      feed: [...D_FEED, ...A_FEED],
      start: D0 - 10,
      until: A0 + 400,
      push: "off",
    });
    const keys = rows(id).map((r) => r.event_key);
    expect(keys.length).toBeGreaterThan(0);
    expect(keys.every((k) => k.startsWith("large:"))).toBe(true);
    expect(rows(id).every((r) => (r.event.usd ?? 0) >= 50_000)).toBe(true);
  });
});

describe("验收 3 · 最大追价 3¢", () => {
  const rule = {
    name: "按合单追价 3¢",
    kinds: ["large"],
    matchOn: "order",
    maxChaseCents: 3,
    channels: ["inbox"],
  };

  async function runA(asks: Record<string, number>, fail: string[] = []) {
    const id = user("301", [rule], { at: A0 - 100 });
    const books = fakeBooks(asks, fail);
    await runPersonal(db, {
      feed: A_FEED,
      start: A0 - 10,
      until: A0 + 400,
      push: "on",
      cycle: cycleWith(books.prices),
    });
    return { got: rows(id), reads: books.reads };
  }

  it("现价比均价贵 2¢：通知，完整通知带现价那一行，简短跟进行尾带现价", async () => {
    const { got, reads } = await runA({ [A_FEED[0].asset]: 0.59 });
    expect(got).toHaveLength(2);
    expect(got[0].event.content).toContain(
      "\n现价 59¢ · 比其均价贵 2¢ · 回报保留 92%\n",
    );
    expect(got[1].event.content).toContain(
      "\n加码到 $259,307，4 笔 · 现价 59¢\n",
    );
    // 每个事件只读一次（重叠窗口里重列的沿用第一次的读数）：两个事件相隔 32 秒，读了两次。
    expect(reads).toEqual([A_FEED[0].asset, A_FEED[0].asset]);
  });

  it("现价比均价贵 5¢：不通知", async () => {
    const { got, reads } = await runA({ [A_FEED[0].asset]: 0.62 });
    expect(got).toHaveLength(0);
    expect(reads).toEqual([A_FEED[0].asset, A_FEED[0].asset]);
  });

  it("盘口读不到：照常通知，写「现价未读到」", async () => {
    const { got } = await runA({}, [A_FEED[0].asset]);
    expect(got).toHaveLength(2);
    expect(got[0].event.content).toContain("\n现价未读到\n");
    expect(got[1].event.content).toContain(
      "\n加码到 $259,307，4 笔 · 现价未读到\n",
    );
  });

  it("这条链 60 秒内的盘口读数（order_quotes）先用，不读上游；正好贵 3¢ 照常通知", async () => {
    const id = user("302", [rule], { at: A0 - 100 });
    const books = fakeBooks({ [A_FEED[0].asset]: 0.9 });
    await runPersonal(db, {
      feed: A_FEED,
      start: A0 - 10,
      until: A0 + 400,
      push: "on",
      cycle: async (now, fetchFn) => {
        const root = db
          .prepare("SELECT id, last_ts FROM orders WHERE role = 'root'")
          .get() as { id: number; last_ts: number } | undefined;
        if (root) {
          db.prepare(
            `INSERT INTO order_quotes (root_id, order_id, event_id, kind, status, at, last_fill_ts, vwap, best_ask, best_bid)
             VALUES (?, ?, 1, 'post', 'ok', ?, ?, 0.57, 0.6, 0.56)
             ON CONFLICT(event_id, kind) DO UPDATE SET at = excluded.at`,
          ).run(root.id, root.id, now, root.last_ts);
        }
        return runNotificationsCycle(db, {
          nowSec: now,
          fetchFn,
          healthy: true,
          prices: books.prices,
        });
      },
    });
    const got = rows(id);
    expect(got).toHaveLength(2);
    expect(got[0].event.content).toContain("\n现价 60¢ · 比其均价贵 3¢ · ");
    expect(got[1].event.content).toContain(" · 现价 60¢\n");
    expect(books.reads).toEqual([]);
  });

  it("没有规则设最大追价时不读盘口；按成交的规则同样按成交价判", async () => {
    const plain = user(
      "303",
      [
        {
          name: "按合单",
          kinds: ["large"],
          matchOn: "order",
          channels: ["inbox"],
        },
      ],
      { at: A0 - 100 },
    );
    const books = fakeBooks({ [A_FEED[0].asset]: 0.62 });
    await runPersonal(db, {
      feed: A_FEED,
      start: A0 - 10,
      until: A0 + 400,
      push: "on",
      cycle: cycleWith(books.prices),
    });
    expect(rows(plain)).toHaveLength(2);
    expect(rows(plain).some((r) => r.event.content.includes("现价"))).toBe(
      false,
    );
    expect(books.reads).toEqual([]);

    db.close();
    db = openDb(":memory:");
    const fill = user(
      "304",
      [
        {
          name: "按成交追价 3¢",
          kinds: ["large"],
          maxChaseCents: 3,
          channels: ["inbox"],
        },
      ],
      { at: A0 - 100 },
    );
    const near = fakeBooks({ [A_FEED[0].asset]: 0.59 });
    await runPersonal(db, {
      feed: A_FEED,
      start: A0 - 10,
      until: A0 + 400,
      push: "on",
      cycle: cycleWith(near.prices),
    });
    const got = rows(fill);
    // 案例 A 的四笔大额成交都通知，现价行插在「事件时间」前面；同一个代币 30 秒内复用一次读数。
    expect(got.map((r) => r.event_key.startsWith("large:"))).toEqual([
      true,
      true,
      true,
      true,
    ]);
    for (const r of got) {
      const lines = r.event.content.split("\n");
      expect(lines[lines.findIndex((l) => l.startsWith("事件时间 ")) - 1]).toBe(
        "现价 59¢ · 比其均价贵 2¢ · 回报保留 92%",
      );
    }
    expect(near.reads.length).toBeLessThan(got.length);
  });
});

describe("验收 4 · 单注 $50", () => {
  const rule = {
    name: "按合单单注",
    kinds: ["large"],
    matchOn: "order",
    stakeUsd: 50,
    channels: ["inbox"],
  };

  it("没读到现价：按其均价换算，费率取不到时加「未计手续费」", async () => {
    const id = user("401", [rule], { at: A0 - 100 });
    await runPersonal(db, {
      feed: A_FEED,
      start: A0 - 10,
      until: A0 + 400,
      push: "on",
    });
    const got = rows(id);
    expect(got).toHaveLength(2);
    // 50 / 0.57 = 87.72 份，若中净赚 $37.72。简短跟进只有一行，不写单注。
    expect(got[0].event.content).toContain(
      "\n按你的单注 $50 → 若中净赚 $38 · 按其均价 · 未计手续费\n",
    );
    expect(got[1].event.content).not.toContain("单注");
  });

  it("读到了现价按现价换算；市场资料在缓存里（不收手续费）时不写「未计手续费」", async () => {
    const id = user("402", [rule], { at: A0 - 100 });
    db.prepare(
      "INSERT INTO market_meta (condition_id, meta_json, fetched_at) VALUES (?, ?, ?)",
    ).run(
      A_FEED[0].conditionId,
      JSON.stringify({
        v: MARKET_META_VERSION,
        feesEnabled: false,
        feeSchedule: null,
      }),
      A0,
    );
    await runPersonal(db, {
      feed: A_FEED,
      start: A0 - 10,
      until: A0 + 400,
      push: "on",
      cycle: async (now, fetchFn) => {
        const root = db
          .prepare("SELECT id, last_ts FROM orders WHERE role = 'root'")
          .get() as { id: number; last_ts: number } | undefined;
        if (root) {
          db.prepare(
            `INSERT INTO order_quotes (root_id, order_id, event_id, kind, status, at, last_fill_ts, vwap, best_ask, best_bid)
             VALUES (?, ?, 1, 'post', 'ok', ?, ?, 0.57, 0.59, 0.55)
             ON CONFLICT(event_id, kind) DO UPDATE SET at = excluded.at`,
          ).run(root.id, root.id, now, root.last_ts);
        }
        return runNotificationsCycle(db, {
          nowSec: now,
          fetchFn,
          healthy: true,
        });
      },
    });
    const got = rows(id);
    expect(got).toHaveLength(2);
    // 50 / 0.59 = 84.75 份，若中净赚 $34.75；现价行在单注行前面。
    expect(got[0].event.content).toContain(
      "\n现价 59¢ · 比其均价贵 2¢ · 回报保留 92%\n按你的单注 $50 → 若中净赚 $35\n",
    );
  });

  it("卖出不写；按成交的规则在逐笔通知里同样多一行", async () => {
    const sells = user("403", [rule], { at: ORDER_EVENTS_T - 100 });
    const fill = user(
      "404",
      [{ ...rule, name: "按成交单注", matchOn: "fill" }],
      { at: ORDER_EVENTS_T - 100 },
    );
    await runPersonal(db, {
      feed: ORDER_EVENTS_FEED,
      start: ORDER_EVENTS_T - 10,
      until: ORDER_EVENTS_END,
      push: "on",
    });
    const m2 = rows(sells).find((r) =>
      r.event.content.includes("Order market 2"),
    )!;
    expect(m2.event.content).toContain("卖出 Yes");
    expect(m2.event.content).not.toContain("单注");
    const perFill = rows(fill);
    expect(perFill.every((r) => r.event_key.startsWith("large:"))).toBe(true);
    for (const r of perFill) {
      const buy = r.event.content.includes("\n买入 ");
      expect(
        r.event.content.includes(
          "按你的单注 $50 → 若中净赚 $50 · 按其均价 · 未计手续费",
        ),
      ).toBe(buy);
    }
  });
});

describe("验收 5 · 免费档一条链一条，延迟到点后按链那时的样子渲染", () => {
  it("案例 C（一条链三张合单）和案例 D（两条链）：每条链只有一条，到点之前看不到，到点后写累计、加码和是否已收单", async () => {
    const id = user(
      "501",
      [
        {
          name: "按合单",
          kinds: ["large"],
          matchOn: "order",
          channels: ["inbox"],
        },
      ],
      {
        at: C0 - 100,
        paid: false,
      },
    );
    const visible: { at: number; keys: string[] }[] = [];
    await runPersonal(db, {
      feed: [...C_FEED, ...D_FEED],
      start: C0 - 10,
      until: D0 + 1900,
      push: "on",
      onCycle: (now) => {
        visible.push({
          at: now,
          keys: listNotifications(db, id, now).map((n) => n.eventKey),
        });
      },
    });
    const c = rootOf(C_FEED[0].asset);
    const got = rows(id);
    expect(got.map((r) => r.event_key).sort()).toEqual(
      [
        `order:${c}`,
        `order:${rootOf("10660804")}`,
        `order:${rootOf("95540969")}`,
      ].sort(),
    );
    const chainC = got.find((r) => r.event_key === `order:${c}`)!;
    // 事件时刻是这条链第一次匹配到的事件（开链），到点是它加 30 分钟。
    const open = db
      .prepare(
        "SELECT created_at FROM order_events WHERE root_id = ? AND kind = 'open'",
      )
      .get(c) as {
      created_at: number;
    };
    expect(chainC.emitted_at).toBe(open.created_at);
    expect(chainC.available_at).toBe(open.created_at + 1800);
    expect(chainC.render_due).toBeNull();
    const before = visible.filter((v) => v.at < chainC.available_at);
    const after = visible.filter((v) => v.at >= chainC.available_at);
    expect(before.every((v) => !v.keys.includes(`order:${c}`))).toBe(true);
    expect(after.every((v) => v.keys.includes(`order:${c}`))).toBe(true);
    const lines = chainC.event.content.split("\n");
    expect(lines[0]).toBe(`**大额合单** · ${C_FEED[0].title}`);
    expect(lines[1]).toBe("买入 Suns · 均价 75.7¢");
    expect(lines[2]).toMatch(
      /^累计 \$211,140 · 3 次出手 · \d+ 笔 · .+ · 已收单$/,
    );
    expect(lines[3]).toBe("加码 1 次");
    expect(lines.some((l) => /^截至 \d{4}-\d{2}-\d{2}T/.test(l))).toBe(true);
    expect(chainC.event.usd).toBeCloseTo(CASE_EXPECTED.C.chainUsd, 0);
  });

  it("最大追价在到点时判：超出的那条删掉（一直没露出来），没超出的照常露出来", async () => {
    const id = user(
      "502",
      [
        {
          name: "按合单追价 3¢",
          kinds: ["large"],
          matchOn: "order",
          maxChaseCents: 3,
          channels: ["inbox"],
        },
      ],
      {
        at: D0 - 100,
        paid: false,
      },
    );
    // 10660804 均价 42¢，现价 47¢（贵 5¢）；95540969 均价 46¢，现价 48¢（贵 2¢）。
    const books = fakeBooks({ "10660804": 0.47, "95540969": 0.48 });
    const seen = new Set<string>();
    await runPersonal(db, {
      feed: D_FEED,
      start: D0 - 10,
      until: D0 + 1900,
      push: "on",
      cycle: cycleWith(books.prices),
      onCycle: (now) => {
        for (const n of listNotifications(db, id, now)) seen.add(n.eventKey);
      },
    });
    expect(rows(id).map((r) => r.event_key)).toEqual([
      `order:${rootOf("95540969")}`,
    ]);
    expect([...seen]).toEqual([`order:${rootOf("95540969")}`]);
    expect(rows(id)[0].event.content).toContain("现价 48¢ · 比其均价贵 2¢");
    // 入队时不读（到点再判），到点时每条链读一次。
    expect(books.reads.sort()).toEqual(["10660804", "95540969"]);
  });

  it("有延迟的付费档：每小时条数上限照旧，两条同时到点只发一条，另一条顺延", async () => {
    db.prepare(
      "INSERT INTO config(key,value) VALUES('notification_limits',?)",
    ).run(JSON.stringify({ paid: { delaySec: 1800, hourlyMessages: 1 } }));
    const id = user(
      "503",
      [
        {
          name: "按合单",
          kinds: ["large"],
          matchOn: "order",
          channels: ["inbox", "telegram"],
        },
      ],
      {
        at: D0 - 100,
      },
    );
    const sent: PersonalSent[] = await runPersonal(db, {
      feed: D_FEED,
      start: D0 - 10,
      until: D0 + 2400,
      push: "on",
    });
    expect(rows(id)).toHaveLength(2);
    expect(sent).toHaveLength(1);
    expect(sent[0].at).toBeGreaterThanOrEqual(D0 + 1800);
    const jobs = dumpPersonal(db).jobs as { status: string; due_at: number }[];
    expect(jobs.map((j) => j.status).sort()).toEqual(["pending", "sent"]);
    const pending = jobs.find((j) => j.status === "pending")!;
    expect(pending.due_at).toBeGreaterThan(sent[0].at);
  });
});

describe("验收 6 · 推送开着时两路分开，同一用户在同一条链上只有第一条是完整通知", () => {
  it("按成交的规则收到每一条逐笔事件、不收合单事件；按合单的两条规则（一条 10 万）在一条链上只有开链那条是完整的", async () => {
    const at = ORDER_EVENTS_T - 100;
    const fill = user(
      "601",
      [{ name: "按成交", kinds: ["large"], channels: ["inbox"] }],
      { at },
    );
    const order = user(
      "602",
      [
        {
          name: "按合单",
          kinds: ["large"],
          matchOn: "order",
          channels: ["inbox", "telegram"],
        },
        {
          name: "按合单 10 万",
          kinds: ["large"],
          matchOn: "order",
          minUsd: 100_000,
          stakeUsd: 50,
          channels: ["inbox"],
        },
      ],
      { at },
    );
    const sent = await runPersonal(db, {
      feed: ORDER_EVENTS_FEED,
      start: ORDER_EVENTS_T - 10,
      until: ORDER_EVENTS_END,
      push: "on",
    });
    // 按成交：这段成交流里 1 万美元以上的每一笔（买入和卖出），一条不少，没有合单事件。
    const bigFills = ORDER_EVENTS_FEED.filter(
      (t) => t.size * t.price >= 10_000,
    ).length;
    expect(rows(fill).map((r) => r.event_key.split(":")[0])).toEqual(
      Array(bigFills).fill("large"),
    );
    // 按合单：市场 1 开链完整，加码、撤退、反手各一行；市场 2（卖出链）、市场 3 开链完整；全小单压着不出。
    const got = rows(order);
    expect(got.map((r) => r.event_key.replace(/\d+/, "R"))).toEqual([
      "order:R:open:0",
      "order:R:add:0",
      "order:R:exit:0",
      "order:R:flip:0",
      "order:R:open:0",
      "order:R:open:0",
    ]);
    const body = (r: Row) => r.event.content.split("\n事件时间 ")[0];
    expect(body(got[0])).toBe(
      [
        "**大额合单** · Order market 1",
        "买入 Yes · 成交价 50.0¢",
        "累计 $50,000 · 1 笔",
        `钱包 ${fakeWallet(61)}`,
      ].join("\n"),
    );
    // 加码过了 10 万，第二条规则也匹配上，但这个用户已经收到过这条链：只有一行，不写单注。
    expect(body(got[1])).toBe(
      "**合单跟进** · Order market 1\n加码到 $140,000，第 2 次出手",
    );
    expect(body(got[2])).toBe(
      "**合单跟进** · Order market 1\n撤退：已卖出 53%",
    );
    // 反手链是新的一条链，看旧链：收到过，所以也是一行。
    expect(body(got[3])).toBe(
      "**合单跟进** · Order market 1\n反手到 No，买入 $40,000",
    );
    expect(body(got[4])).toBe(
      [
        "**大额合单** · Order market 2",
        "卖出 Yes · 成交价 50.0¢",
        "累计 $30,000 · 1 笔",
        `钱包 ${fakeWallet(61)}`,
      ].join("\n"),
    );
    expect(body(got[5]).split("\n")[0]).toBe("**大额合单** · Order market 3");
    // 完整通知和简短跟进都算条数，都走 Telegram。
    expect(sent.map((s) => s.text)).toEqual(got.map((r) => r.event.content));
  });

  it("一条链的第一条匹配在加码时（开链时还不到门槛）：那一条是完整通知", async () => {
    const id = user(
      "603",
      [
        {
          name: "按合单 10 万",
          kinds: ["large"],
          matchOn: "order",
          minUsd: 100_000,
          channels: ["inbox"],
        },
      ],
      {
        at: ORDER_EVENTS_T - 100,
      },
    );
    await runPersonal(db, {
      feed: ORDER_EVENTS_FEED,
      start: ORDER_EVENTS_T - 10,
      until: ORDER_EVENTS_END,
      push: "on",
    });
    const got = rows(id);
    expect(got[0].event_key).toMatch(/^order:\d+:add:0$/);
    expect(got[0].event.content.split("\n").slice(0, 3)).toEqual([
      "**大额合单** · Order market 1",
      "买入 Yes · 均价 50.0¢",
      "累计 $140,000 · 2 次出手 · 3 笔 · 6 分 40 秒",
    ]);
    // 之后的撤退、反手（反手链 $40,000 不到 10 万，按事件时刻的链累计比，不匹配）。
    expect(got.slice(1).map((r) => r.event_key.replace(/\d+/, "R"))).toEqual([
      "order:R:exit:0",
    ]);
  });
});

describe("两个事件流和规则字段", () => {
  const base: WatchRule = {
    ...WatchRuleInput.parse({
      name: "r",
      kinds: ["large"],
      channels: ["inbox"],
    }),
    id: 1,
    ownerUserId: 1,
    createdAt: 0,
    startsAt: 0,
  };
  const ev = (stream?: "fill" | "order"): NotificationEvent => ({
    eventKey: "k",
    kind: "large",
    emittedAt: 10,
    title: "t",
    content: "c",
    url: null,
    conditionId: null,
    wallets: [],
    category: null,
    usd: 20_000,
    walletCount: 1,
    strategyId: null,
    ...(stream ? { stream } : {}),
  });

  it("标了 fill 的只给按成交的规则，标了 order 的只给按合单的规则，没标的两边都给；别的种类不看", () => {
    const fill = base;
    const order = { ...base, matchOn: "order" as const };
    expect([matchWatchRule(fill, ev()), matchWatchRule(order, ev())]).toEqual([
      true,
      true,
    ]);
    expect([
      matchWatchRule(fill, ev("fill")),
      matchWatchRule(order, ev("fill")),
    ]).toEqual([true, false]);
    expect([
      matchWatchRule(fill, ev("order")),
      matchWatchRule(order, ev("order")),
    ]).toEqual([false, true]);
    const consensus = { ...ev("order"), kind: "consensus" as const };
    expect(matchWatchRule({ ...order, kinds: ["consensus"] }, consensus)).toBe(
      true,
    );
  });

  it("最大追价是 1 到 99 的整数，单注 1 到 1,000,000；不认识的字段解析时丢掉（回退到之前的代码就是这样）", () => {
    const parse = (x: Record<string, unknown>) =>
      WatchRuleInput.safeParse({
        name: "r",
        kinds: ["large"],
        channels: ["inbox"],
        ...x,
      }).success;
    expect([
      parse({ maxChaseCents: 1 }),
      parse({ maxChaseCents: 99 }),
      parse({ maxChaseCents: 0 }),
      parse({ maxChaseCents: 100 }),
      parse({ maxChaseCents: 2.5 }),
    ]).toEqual([true, true, false, false, false]);
    expect([
      parse({ stakeUsd: 1 }),
      parse({ stakeUsd: 1_000_000 }),
      parse({ stakeUsd: 0.5 }),
      parse({ stakeUsd: 1_000_001 }),
    ]).toEqual([true, true, false, false]);
    expect(parse({ matchOn: "chain" })).toBe(false);
    const r = WatchRuleInput.parse({
      name: "r",
      kinds: ["large"],
      channels: ["inbox"],
      matchOn: "order",
      futureField: 1,
    });
    expect(r).not.toHaveProperty("futureField");
    expect(r.matchOn).toBe("order");
  });

  it("listDiscordEvents 不带 fillStream 和改动前一样；带上时推送开着那些轮的逐笔行标 fill，合单事件标 order", async () => {
    await runPersonal(db, {
      feed: A_FEED,
      start: A0 - 10,
      until: A0 + 400,
      push: "on",
    });
    const plain = listDiscordEvents(db, A0 - 10, A0 + 400);
    const both = listDiscordEvents(db, A0 - 10, A0 + 400, { fillStream: true });
    expect(plain.every((e) => !("stream" in e) && !("trade" in e))).toBe(true);
    const a = rootOf(A_FEED[0].asset);
    expect(plain.map((e) => e.eventKey)).toEqual([
      `order:${a}:open:0`,
      `order:${a}:add:0`,
    ]);
    expect(
      both.filter((e) => e.stream === "order").map((e) => e.eventKey),
    ).toEqual(plain.map((e) => e.eventKey));
    const fills = both.filter((e) => e.stream === "fill");
    expect(fills).toHaveLength(4);
    expect(fills[0].trade).toEqual({
      side: "BUY",
      price: 0.57,
      asset: A_FEED[0].asset,
    });
  });

  it("render_due 列只加一次；另一个连接拿着写锁时打开库不报错", () => {
    const dir = mkdtempSync(join(tmpdir(), "personal-schema-"));
    try {
      const path = join(dir, "t.sqlite");
      openDb(path).close();
      const holder = new Database(path);
      holder.exec("BEGIN IMMEDIATE");
      try {
        const again = openDb(path);
        const cols = again
          .prepare("PRAGMA table_info(user_notifications)")
          .all() as { name: string }[];
        expect(cols.filter((c) => c.name === "render_due")).toHaveLength(1);
        again.close();
      } finally {
        holder.exec("ROLLBACK");
        holder.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 15_000);
});

describe("几样纯函数的边界", () => {
  const buy = {
    side: "BUY" as const,
    price: 0.57,
    asset: "a",
    conditionId: null,
    rootId: null,
  };
  const at = (ask: number | null) => ({
    ok: true as const,
    ask,
    bid: null,
    at: 0,
  });

  it("最大追价：按显示的精度比，正好贵到上限照常通知；卖出、没读到、卖盘空的都放行", () => {
    expect(chaseAllows(3, buy, at(0.6))).toBe(true);
    expect(chaseAllows(3, buy, at(0.601))).toBe(false);
    expect(chaseAllows(3, buy, at(0.6004))).toBe(true);
    expect(chaseAllows(3, { ...buy, side: "SELL" }, at(0.9))).toBe(true);
    expect(chaseAllows(3, buy, { ok: false })).toBe(true);
    expect(chaseAllows(3, buy, undefined)).toBe(true);
    expect(chaseAllows(3, buy, at(null))).toBe(true);
    expect(chaseAllows(null, buy, at(0.99))).toBe(true);
  });

  it("单注那一行", () => {
    expect(stakeLine(50, 0.57, true, null)).toBe(
      "按你的单注 $50 → 若中净赚 $38 · 按其均价 · 未计手续费",
    );
    expect(
      stakeLine(50, 0.59, false, { feesEnabled: false, feeSchedule: null }),
    ).toBe("按你的单注 $50 → 若中净赚 $35");
    expect(
      stakeLine(50, 0.99, false, {
        feesEnabled: true,
        feeSchedule: { exponent: 1, rate: 0.5 },
      } as never),
    ).toBe("按你的单注 $50 → 若中净赚 $0");
    expect(stakeLine(50, 0, false, null)).toBeNull();
  });

  it("现价那一行", () => {
    const o = { wantRead: true, staleRetention: 0.5 };
    expect(priceLine({ ok: false }, 0.57, o)).toBe("现价未读到");
    expect(priceLine(undefined, 0.57, { ...o, wantRead: false })).toBeNull();
    expect(priceLine(at(null), 0.57, o)).toBe("现在没有卖单");
    expect(priceLine(at(0.55), 0.57, o)).toBe("现价 55¢ · 比其均价便宜 2¢");
    expect(priceLine(at(0.8), 0.57, o)).toBe(
      "现价 80¢ · 比其均价贵 23¢ · 回报保留 33% · 已跑远",
    );
    expect(priceLine(at(0.6), null, o)).toBe("现价 60¢");
  });

  it("逐笔通知多写的几行插在「事件时间」前面，Discord 私信那份插在结尾那一段前面", () => {
    const e = {
      eventKey: "k",
      kind: "large" as const,
      emittedAt: 0,
      title: "t",
      content:
        "**大额成交** · t\n金额 $1\n事件时间 1970-01-01T00:00:00.000Z\nhttps://x\n免责",
      discordContent:
        "💰 **买入**\nt\n\n钱包 x\n\n[查看市场](https://x) · 记录\n免责",
      url: null,
      conditionId: null,
      wallets: [],
      category: null,
      usd: 1,
      walletCount: 1,
      strategyId: null,
    };
    const out = withNoticeLines(e, [
      "现价 59¢",
      "按你的单注 $50 → 若中净赚 $35",
    ]);
    expect(out.content).toBe(
      "**大额成交** · t\n金额 $1\n现价 59¢\n按你的单注 $50 → 若中净赚 $35\n事件时间 1970-01-01T00:00:00.000Z\nhttps://x\n免责",
    );
    expect(out.discordContent).toBe(
      "💰 **买入**\nt\n\n钱包 x\n\n现价 59¢\n按你的单注 $50 → 若中净赚 $35\n\n[查看市场](https://x) · 记录\n免责",
    );
    expect(withNoticeLines(e, [])).toBe(e);
  });
});

describe("验收第一轮", () => {
  it("F1 有延迟的档位：逐笔通知的现价行和单注行写明是当时读的（露出来时已经过了延迟）", async () => {
    const rule = {
      name: "免费按合单",
      kinds: ["large"],
      matchOn: "order",
      maxChaseCents: 3,
      stakeUsd: 50,
      channels: ["inbox"],
    };
    const free = user("601", [rule], { paid: false, at: A0 - 100 });
    const paid = user("602", [rule], { at: A0 - 100 });
    const books = fakeBooks({ [A_FEED[0].asset]: 0.59 });
    // 推送关着：按合单的规则按成交匹配，案例 A 的四笔大额成交各一条。
    await runPersonal(db, {
      feed: A_FEED,
      start: A0 - 10,
      until: A0 + 400,
      push: "off",
      cycle: cycleWith(books.prices),
    });
    const tail = (r: Row) => {
      const lines = r.event.content.split("\n");
      const at = lines.findIndex((l) => l.startsWith("事件时间 "));
      return lines.slice(at - 2, at);
    };
    expect(rows(free)).toHaveLength(4);
    for (const r of rows(free)) {
      expect(r.available_at).toBe(r.emitted_at + 1800);
      expect(tail(r)).toEqual([
        "当时现价 59¢ · 比其均价贵 2¢ · 回报保留 92%",
        "按你的单注 $50 → 若中净赚 $35 · 按当时现价 · 未计手续费",
      ]);
    }
    // 没有延迟的照旧写「现价」。
    expect(rows(paid)).toHaveLength(4);
    for (const r of rows(paid)) {
      expect(tail(r)).toEqual([
        "现价 59¢ · 比其均价贵 2¢ · 回报保留 92%",
        "按你的单注 $50 → 若中净赚 $35 · 未计手续费",
      ]);
    }
    // 两个用户读的是同一份（按事件记下的），没有多读。
    expect(books.reads.length).toBeLessThan(4);
  });

  it("F1 纯函数：当时的写法（卖盘空的写「当时没有卖单」，没读到还是「现价未读到」）", () => {
    const o = { wantRead: true, staleRetention: 0.5, then: true };
    const read = (ask: number | null) => ({
      ok: true as const,
      ask,
      bid: null,
      at: 0,
    });
    expect(priceLine(read(0.59), 0.57, o)).toBe(
      "当时现价 59¢ · 比其均价贵 2¢ · 回报保留 92%",
    );
    expect(priceLine(read(null), 0.57, o)).toBe("当时没有卖单");
    expect(priceLine(read(0.6), null, o)).toBe("当时现价 60¢");
    expect(priceLine({ ok: false }, 0.57, o)).toBe("现价未读到");
    expect(stakeLine(50, 0.59, false, null, true)).toBe(
      "按你的单注 $50 → 若中净赚 $35 · 按当时现价 · 未计手续费",
    );
    // 按均价算的不是读数，不写「当时」。
    expect(stakeLine(50, 0.57, true, null, true)).toBe(
      "按你的单注 $50 → 若中净赚 $38 · 按其均价 · 未计手续费",
    );
  });

  // 第一次匹配在链的半路上：规则在那之前刚建好（onCycle 里建），之前的事件都不算。
  async function firstMatchAt(chatId: string, afterSec: number) {
    let id = 0;
    await runPersonal(db, {
      feed: ORDER_EVENTS_FEED,
      start: ORDER_EVENTS_T - 10,
      until: ORDER_EVENTS_END,
      push: "on",
      onCycle: (now) => {
        if (id === 0 && now >= ORDER_EVENTS_T + afterSec) {
          id = user(
            chatId,
            [
              {
                name: "按合单",
                kinds: ["large"],
                matchOn: "order",
                channels: ["inbox"],
              },
            ],
            { at: now },
          );
        }
      },
    });
    return rows(id).filter((r) => r.event.content.includes("Order market 1"));
  }
  const body = (r: Row) => r.event.content.split("\n事件时间 ")[0];

  it("F2 第一次匹配在撤退上：完整通知，写累计、出手次数和「撤退：已卖出 53%」", async () => {
    const got = await firstMatchAt("611", 600);
    expect(got.map((r) => r.event_key.replace(/\d+/, "R"))).toEqual([
      "order:R:exit:0",
      "order:R:flip:0",
    ]);
    expect(body(got[0])).toBe(
      [
        "**大额合单** · Order market 1",
        "买入 Yes · 均价 50.0¢",
        "累计 $140,000 · 2 次出手 · 3 笔 · 6 分 40 秒",
        "撤退：已卖出 53%",
        `钱包 ${fakeWallet(61)}`,
      ].join("\n"),
    );
    // 反手看旧链：收到过撤退那条，所以是一行。
    expect(body(got[1])).toBe(
      "**合单跟进** · Order market 1\n反手到 No，买入 $40,000",
    );
  });

  it("F2 第一次匹配在反手上：完整通知，写「反手买入」和此前那条链", async () => {
    const got = await firstMatchAt("612", 1000);
    expect(got.map((r) => r.event_key.replace(/\d+/, "R"))).toEqual([
      "order:R:flip:0",
    ]);
    expect(body(got[0])).toBe(
      [
        "**大额合单** · Order market 1",
        "反手买入 No · 成交价 50.0¢",
        "累计 $40,000 · 1 笔",
        "此前买入 Yes $140,000，已卖出 53%",
        `钱包 ${fakeWallet(61)}`,
      ].join("\n"),
    );
  });

  it("F2 卖出过九成：简短跟进写「清仓：已卖出 95%」", async () => {
    const T = ORDER_EVENTS_T;
    const w = fakeWallet(62);
    const fill = (
      n: number,
      ts: number,
      usd: number,
      price: number,
      side: "BUY" | "SELL",
    ) => ({
      proxyWallet: w,
      side,
      asset: "81",
      conditionId: "0xc81",
      size: usd / price,
      price,
      timestamp: ts,
      title: "Close market",
      slug: "cm",
      eventSlug: "ce",
      outcome: "Yes",
      outcomeIndex: 0,
      transactionHash: `0x${(8100 + n).toString(16).padStart(64, "0")}`,
    });
    const id = user(
      "613",
      [
        {
          name: "按合单",
          kinds: ["large"],
          matchOn: "order",
          channels: ["inbox"],
        },
      ],
      { at: T - 100 },
    );
    await runPersonal(db, {
      feed: [
        fill(1, T, 50_000, 0.5, "BUY"),
        fill(2, T + 600, 57_000, 0.6, "SELL"),
      ],
      start: T - 10,
      until: T + 900,
      push: "on",
    });
    const got = rows(id);
    expect(got.map((r) => r.event_key.replace(/\d+/, "R"))).toEqual([
      "order:R:open:0",
      "order:R:exit:0",
    ]);
    expect(body(got[1])).toBe("**合单跟进** · Close market\n清仓：已卖出 95%");
  });
});

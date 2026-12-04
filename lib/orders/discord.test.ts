import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_CONDITIONS } from "../alertConditions";
import { runAlertCycle } from "../alertEngine";
import { openDb, type DB } from "../db";
import {
  setDiscordSettings,
  upsertDiscordRoute,
  upsertDiscordTarget,
} from "../discordConfig";
import { listDiscordEvents } from "../discordEvents";
import {
  enqueueDiscordEvents,
  processDiscordDeliveries,
  runDiscordCycle,
} from "../discordDelivery";
import { initializeDiscordSchema } from "../discordSchema";
import { beat } from "../heartbeat";
import type { Trade } from "../types";
import { runAlertRound } from "./alertRound";
import {
  DEFAULT_ORDER_ENGINE,
  getOrderEngineConfig,
  markPushAlertIds,
  setOrderEngineConfig,
  type OrderEngineConfig,
} from "./config";
import { OrderEngine } from "./engine";
import { OrderQuoteReader } from "./quotes";
import { CASE_EXPECTED, CASE_TAKER_FEED } from "./fixtures/cases";
import { formatLagLine } from "../alert";
import { DEC03_FEED, fakeTxHash, fakeWallet } from "./fixtures/dec03";
import type { OrderChainView } from "./format";

// 合单消息在 Discord 频道路由里（拆单聚合 S11）：验收 7（同一条链在同一个频道里更新同一条消息；
// 有延迟的路由拿到的是投递时的数字）和验收 8 的 Discord 一半（推送关着时逐笔事件和改动前一样）。
// 上游是假的：Discord 接口按路径记下请求，发消息回递增的编号。

const GUILD = "123456789012345678";
const CHANNEL = "223456789012345678";
const APP = "323456789012345678";
const ROLE = "423456789012345678";

const W05 = fakeWallet(5);
const A_FEED = CASE_TAKER_FEED.filter((t) => t.proxyWallet === W05);
const A0 = A_FEED[0].timestamp;
const SINCE = A0 - 1000;

let db: DB;
beforeEach(() => {
  db = openDb(":memory:");
  initializeDiscordSchema(db);
  vi.stubEnv("DISCORD_APPLICATION_ID", APP);
  vi.stubEnv("DISCORD_GUILD_ID", GUILD);
  vi.stubEnv("DISCORD_BOT_TOKEN", "never-print-this-token");
  vi.stubEnv("PUBLIC_URL", "https://example.com");
});
afterEach(() => {
  db.close();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

function target(delaySec = 0, minUsd = 1000, createdAt = SINCE): number {
  setDiscordSettings(db, { enabled: true, memberRoleId: ROLE });
  const id = upsertDiscordTarget(
    db,
    {
      label: "Signals",
      guildId: GUILD,
      channelId: CHANNEL,
      audience: "member",
    },
    createdAt,
  );
  upsertDiscordRoute(
    db,
    { targetId: id, kind: "large", delaySec, minUsd },
    createdAt,
  );
  return id;
}

interface Req {
  method: string;
  path: string;
  body: Record<string, unknown> | null;
}

function discordApi(opts: { patchStatus?: number } = {}) {
  const reqs: Req[] = [];
  let next = 923456789012345000n;
  const fetchFn = (async (url: string | URL | Request, init?: RequestInit) => {
    const path = String(url).replace("https://discord.com/api/v10", "");
    const method = init?.method ?? "GET";
    if (method === "GET" && path === `/channels/${CHANNEL}`) {
      return Response.json({
        id: CHANNEL,
        guild_id: GUILD,
        type: 0,
        permission_overwrites: [
          { id: GUILD, type: 0, deny: "1024", allow: "0" },
          { id: ROLE, type: 0, allow: "1024", deny: "0" },
        ],
      });
    }
    reqs.push({
      method,
      path,
      body: init?.body ? JSON.parse(String(init.body)) : null,
    });
    if (method === "PATCH" && opts.patchStatus) {
      return Response.json({ message: "nope" }, { status: opts.patchStatus });
    }
    return Response.json({ id: String(next++) });
  }) as typeof fetch;
  return {
    reqs,
    fetchFn,
    posts: () => reqs.filter((r) => r.method === "POST"),
    patches: () => reqs.filter((r) => r.method === "PATCH"),
  };
}

/**
 * 逐笔规则和引擎按 4 秒一轮跑（成交流晚 5 秒），和 worker 一样走 runAlertRound：逐笔规则开跑之前
 * 记下这一轮推不推（markPushAlertIds）。没给 config 时每轮从库里现读（看开关翻动）。
 */
function engineRunner(
  config?: Partial<OrderEngineConfig>,
  feed: readonly Trade[] = A_FEED,
  start = A0 - 10,
) {
  const engine = new OrderEngine({ db });
  engine.start(start, DEFAULT_ORDER_ENGINE.maxSpanSec, start);
  let at = start;
  return async (until: number) => {
    for (; at <= until; at += 4) {
      const now = at;
      const trades: Trade[] = feed
        .filter((t) => t.timestamp + 5 <= now)
        .sort((a, b) => b.timestamp - a.timestamp);
      const round = await runAlertRound({
        engine,
        conditions: DEFAULT_CONDITIONS,
        orderConfig: config
          ? { ...DEFAULT_ORDER_ENGINE, ...config }
          : getOrderEngineConfig(db),
        baseFloorUsd: DEFAULT_CONDITIONS.minUsd,
        fetchTrades: async () => [...trades],
        runAlert: ({ fetchTrades, onMatched }) =>
          runAlertCycle({
            db,
            fetchTrades,
            conditions: DEFAULT_CONDITIONS,
            getAges: async () => ({}),
            minTimestamp: start,
            nowSec: now,
            onMatched,
          }),
        notePushMode: (live) => markPushAlertIds(db, live, now),
        nowSec: now,
        startAt: () => ({ startTs: start, lookbackSec: 0 }),
      });
      if (!round.alert.ok) throw round.alert.error;
      if (round.orders.status === "error") throw round.orders.error;
    }
  };
}

const pushOn = (at: number) =>
  setOrderEngineConfig(db, { ...DEFAULT_ORDER_ENGINE, push: "on" }, at);

async function cycle(
  api: ReturnType<typeof discordApi>,
  nowSec: number,
  quotes?: OrderQuoteReader,
) {
  beat(db, "alert", nowSec);
  return runDiscordCycle(db, { nowSec, fetchFn: api.fetchFn, quotes });
}

const content = (r: Req) => String(r.body?.content ?? "");

describe("验收 7 · 同一条链在同一个频道里更新同一条消息", () => {
  it("推送开着：发一条合单消息，之后原地改到已收单，中间一条加码回复在它下面；逐笔事件不再出", async () => {
    target();
    pushOn(A0 - 100);
    const run = engineRunner({ push: "on" });
    const api = discordApi();

    await run(A0 + 6);
    await cycle(api, A0 + 7);
    const posts = api.posts();
    expect(posts).toHaveLength(1);
    expect(posts[0].path).toBe(`/channels/${CHANNEL}/messages`);
    // Discord 大额提醒的样子：金额用 K/M，「@ 成交价」换成「均价」，标题下是状态行。
    expect(content(posts[0]).split("\n").slice(0, 3)).toEqual([
      "🐳 **买入 $147.9K · Knicks 均价 57¢**",
      "**Knicks vs. Bucks**",
      "2 笔 · 同一秒 · 进行中",
    ]);

    await run(A0 + 38);
    await cycle(api, A0 + 39);
    await run(A0 + 400);
    await cycle(api, A0 + 401);
    const patches = api.patches();
    expect(patches.length).toBeGreaterThanOrEqual(2);
    const id = db.prepare("SELECT message_id FROM discord_jobs").get() as {
      message_id: string;
    };
    for (const p of patches) {
      expect(p.path).toBe(`/channels/${CHANNEL}/messages/${id.message_id}`);
      expect(p.body?.allowed_mentions).toEqual({ parse: [] });
    }
    expect(content(patches[0])).toContain("3 笔 · 30 秒 · 进行中");
    const last = content(patches[patches.length - 1]);
    expect(last).toContain("🐳 **买入 $259.3K · Knicks 均价 57¢**");
    expect(last).toContain("4 笔 · 42 秒 · 已收单");
    expect(last).not.toContain("成交于");
    expect(last).not.toContain("若中净赚");
    // 第 4 笔把累计带过下一档（A0 + 50 那一轮）：一条加码，回复在根消息下面，之后不改。
    const after = api.posts();
    expect(after).toHaveLength(2);
    expect(after[1].body?.message_reference).toEqual({
      message_id: id.message_id,
      fail_if_not_exists: false,
    });
    expect(content(after[1]).split("\n").slice(0, 3)).toEqual([
      "🐳 **加码 +$111.4K · 累计 $259.3K**",
      "**Knicks vs. Bucks**",
      "Knicks 均价 57¢ · 4 笔 · 距首次提醒 43 秒",
    ]);

    // 列出来的只有合单事件：推送开着的那些轮里记下的大额逐笔行不出事件。
    const keys = listDiscordEvents(db, SINCE, A0 + 401).map((e) => e.eventKey);
    expect(keys).toEqual([
      expect.stringMatching(/^order:\d+:open:0$/),
      expect.stringMatching(/^order:\d+:add:0$/),
    ]);
    const msg = db
      .prepare(
        "SELECT outlet, target_key, role, state FROM order_messages ORDER BY id",
      )
      .all();
    expect(msg).toEqual(
      ["root", "reply"].map((role) => ({
        outlet: "discord",
        target_key: expect.stringMatching(/^discord:\d+$/),
        role,
        state: "live",
      })),
    );
  });

  // S16 之后有延迟的路由只收定稿（下面「P14」那一组）；这一条是起算之前的样子：这一版的投递循环第一次跑
  // 之前写的合单事件照旧进有延迟的路由，之前触发的合单也不再补卡片。
  it("起算之前的合单事件：有延迟的路由照旧收，投递时按链此刻的样子渲染，之后不再改", async () => {
    target(60);
    pushOn(A0 - 100);
    const run = engineRunner({ push: "on" });
    const api = discordApi();
    await run(A0 + 66);
    await cycle(api, A0 + 67);
    const posts = api.posts();
    expect(posts).toHaveLength(1);
    // 事件发生时链上是 $147,933；投递时四笔都到了。
    expect(content(posts[0])).toContain(
      "🐳 **买入 $259.3K · Knicks 均价 57¢**",
    );
    expect(content(posts[0])).toContain("4 笔 · 42 秒 · 进行中");
    await run(A0 + 400);
    await cycle(api, A0 + 401);
    expect(api.patches()).toHaveLength(0);
    // 加码在 A0 + 50 判的，根消息 A0 + 67 才发出去、上面已经是 $259.3K：这条加码不再发。
    expect(api.posts()).toHaveLength(1);
    const jobs = db
      .prepare(
        "SELECT event_key, status, last_error FROM discord_jobs ORDER BY id",
      )
      .all() as {
      event_key: string;
      status: string;
      last_error: string | null;
    }[];
    expect(jobs.map((j) => [j.event_key.split(":")[2], j.status])).toEqual([
      ["open", "sent"],
      ["add", "cancelled"],
    ]);
    expect(jobs[1].last_error).toBe("Superseded by the chain's root message");
    // 起算是第一次跑投递循环的那一刻（A0 + 67），根合单在那之前触发：不再补一张卡片。
    expect(
      listDiscordEvents(db, SINCE, A0 + 401, { delayedCards: true }).map(
        (e) => e.eventKey.split(":")[2],
      ),
    ).toEqual(["open", "add"]);
  });

  it("消息不在了（404）：登记行标 dead，之后不再改", async () => {
    target();
    pushOn(A0 - 100);
    const run = engineRunner({ push: "on" });
    const api = discordApi({ patchStatus: 404 });
    await run(A0 + 6);
    await cycle(api, A0 + 7);
    await run(A0 + 38);
    await cycle(api, A0 + 39);
    expect(api.patches()).toHaveLength(1);
    await run(A0 + 400);
    await cycle(api, A0 + 401);
    expect(api.patches()).toHaveLength(1);
    expect(
      (
        db.prepare("SELECT state FROM order_messages").get() as {
          state: string;
        }
      ).state,
    ).toBe("dead");
  });

  it("路由的最小金额按事件发生时的链累计比：首发没过、加码过了，这个频道第一次见到这条链，发全貌", async () => {
    target(0, 200_000);
    pushOn(A0 - 100);
    const run = engineRunner({ push: "on" });
    const api = discordApi();
    await run(A0 + 46);
    await cycle(api, A0 + 47);
    // 首发那一刻链上 $147,933，低于这条路由的 $200,000。
    expect(api.posts()).toHaveLength(0);
    // 加码那一刻 $259,307：发链此刻的全貌（不是回复），登记成根消息，之后照常改。
    await run(A0 + 400);
    await cycle(api, A0 + 401);
    const posts = api.posts();
    expect(posts).toHaveLength(1);
    expect(posts[0].body?.message_reference).toBeUndefined();
    expect(content(posts[0]).split("\n").slice(0, 3)).toEqual([
      "🐳 **买入 $259.3K · Knicks 均价 57¢**",
      "**Knicks vs. Bucks**",
      "4 笔 · 42 秒 · 已收单",
    ]);
    expect(db.prepare("SELECT role FROM order_messages").all()).toEqual([
      { role: "root" },
    ]);
  });
});

// 有延迟的路由只收定稿（拆单聚合 S16）：一张合单收单后最多一张卡片，到期时间取「触发时刻加延迟」和
// 「收单时刻」里较晚的一个；渲染之前读盘口，卡片带现价段；不登记、不编辑、不回复。
describe("P14 · 有延迟的路由只收定稿", () => {
  const W03 = fakeWallet(3);
  const C_FEED = CASE_TAKER_FEED.filter((t) => t.proxyWallet === W03);
  const C0 = C_FEED[0].timestamp;

  // 假的 CLOB 盘口：卖一价、买一价各一档，深度够吃 100 美元。
  const book = (ask: number, bid: number) =>
    new OrderQuoteReader(async () => ({
      asks: [{ price: ask, size: 50_000 }],
      bids: [{ price: bid, size: 50_000 }],
    }));

  const jobs = () =>
    db
      .prepare(
        "SELECT event_key, status, due_at, delivered_at, last_error FROM discord_jobs ORDER BY id",
      )
      .all() as {
      event_key: string;
      status: string;
      due_at: number;
      delivered_at: number | null;
      last_error: string | null;
    }[];
  const orderRows = () =>
    db
      .prepare(
        "SELECT id, seq, fired_at, closed_at, usd FROM orders ORDER BY id",
      )
      .all() as {
      id: number;
      seq: number;
      fired_at: number;
      closed_at: number;
      usd: number;
    }[];
  const blocks = (r: Req) => content(r).split("\n\n");

  it("验收 1 · 延迟 30 分钟：案例 A 只收到一张卡片，$259,307，不早于触发后 30 分钟，带现价段", async () => {
    target(1800);
    pushOn(A0 - 100);
    const api = discordApi();
    const quotes = book(0.59, 0.56);
    // 这一版的投递循环先跑一次（起算），之后合单才触发。
    await cycle(api, A0 - 20, quotes);
    await engineRunner({ push: "on" })(A0 + 400);
    const [root] = orderRows();
    expect(Math.round(root.usd)).toBe(CASE_EXPECTED.A.usd);
    for (const at of [A0 + 7, A0 + 60, A0 + 300, root.fired_at + 1799]) {
      await cycle(api, at, quotes);
    }
    expect(api.posts()).toHaveLength(0);
    // 收单早就过了，到期时间是触发时刻加 30 分钟。
    expect(jobs().map((j) => [j.event_key.split(":")[2], j.due_at])).toEqual([
      ["final", root.fired_at + 1800],
    ]);
    await cycle(api, root.fired_at + 1800, quotes);
    await cycle(api, root.fired_at + 4000, quotes);
    const posts = api.posts();
    expect(posts).toHaveLength(1);
    const b = blocks(posts[0]);
    expect(b[0].split("\n")).toEqual([
      "🐳 **买入 $259.3K · Knicks 均价 57¢**",
      "**Knicks vs. Bucks**",
      "4 笔 · 42 秒 · 已收单",
    ]);
    // 现价段：「成交于 N 前」在最前面，之后是价格行（金额用 K/M 的写法）。
    const lines = b[1].split("\n");
    expect(lines[0]).toBe(
      formatLagLine(root.fired_at + 1800 - (A0 + CASE_EXPECTED.A.durationSec)),
    );
    expect(lines[1]).toMatch(/^现价 59¢ · 比其均价贵 2¢ · 回报保留 \d+%$/);
    expect(lines[2]).toMatch(/^现在跟 \$100 → 若中净赚 \$\d+/);
    const [job] = jobs();
    expect(job.status).toBe("sent");
    expect(job.delivered_at).toBeGreaterThanOrEqual(root.fired_at + 1800);
    // 不登记、不编辑、不回复。
    expect(
      db.prepare("SELECT COUNT(*) AS n FROM order_messages").get(),
    ).toEqual({ n: 0 });
    expect(api.patches()).toHaveLength(0);
    expect(posts[0].body?.message_reference).toBeUndefined();
    // 读数记一行 delayed。
    expect(
      db
        .prepare(
          "SELECT kind, status, best_ask, best_bid, last_fill_ts FROM order_quotes",
        )
        .all(),
    ).toEqual([
      {
        kind: "delayed",
        status: "ok",
        best_ask: 0.59,
        best_bid: 0.56,
        last_fill_ts: A0 + CASE_EXPECTED.A.durationSec,
      },
    ]);
  });

  it("验收 2 · 延迟 1 分钟：触发后 1 分钟合单还开着，不发；收单之后才发定稿", async () => {
    target(60);
    pushOn(A0 - 100);
    const api = discordApi();
    await cycle(api, A0 - 20);
    await engineRunner({ push: "on" })(A0 + 400);
    const [root] = orderRows();
    // 触发加 1 分钟早就到了，合单还没收单。
    expect(root.fired_at + 60).toBeLessThan(root.closed_at);
    for (const at of [
      root.fired_at + 60,
      root.fired_at + 100,
      root.closed_at - 1,
    ]) {
      await cycle(api, at);
    }
    expect(api.posts()).toHaveLength(0);
    await cycle(api, root.closed_at);
    const posts = api.posts();
    expect(posts).toHaveLength(1);
    expect(blocks(posts[0])[0].split("\n")).toEqual([
      "🐳 **买入 $259.3K · Knicks 均价 57¢**",
      "**Knicks vs. Bucks**",
      "4 笔 · 42 秒 · 已收单",
    ]);
    const [job] = jobs();
    expect(job.due_at).toBe(root.closed_at);
    expect(job.delivered_at).toBeGreaterThanOrEqual(root.closed_at);
    // 没给盘口读取：现价段只有「成交于」那一行。
    expect(blocks(posts[0])[1]).toBe(
      formatLagLine(root.closed_at - (A0 + CASE_EXPECTED.A.durationSec)),
    );
  });

  it("验收 3 · 案例 C：两张卡片，根合单的定稿和第三次出手的加码；9,000 美元那一次不发", async () => {
    target(1800, 1000, C0 - 1000);
    pushOn(C0 - 100);
    const api = discordApi();
    const quotes = book(0.78, 0.74);
    await cycle(api, C0 - 20, quotes);
    await engineRunner({ push: "on" }, C_FEED, C0 - 10)(C0 + 1800);
    const orders = orderRows();
    expect(orders.map((o) => Math.round(o.usd))).toEqual([
      ...CASE_EXPECTED.C.orders,
    ]);
    for (let at = C0; at <= orders[2].fired_at + 1900; at += 300) {
      await cycle(api, at, quotes);
    }
    await cycle(api, orders[2].fired_at + 1800, quotes);
    const posts = api.posts();
    expect(posts).toHaveLength(2);
    // 根合单（单笔）：和这一笔的大额提醒一样的样子，多一段现价。
    expect(blocks(posts[0])[0].split("\n")[0]).toMatch(
      /^🐳 \*\*买入 \$58\.5K · .+ @ 75¢\*\*$/,
    );
    expect(blocks(posts[0])[1].split("\n")[1]).toMatch(
      /^现价 78¢ · 比其均价贵 3¢/,
    );
    // 第三次出手：加码的样子，金额带累计，加号后面比的是上一张卡片（根合单）的累计。
    const add = blocks(posts[1]);
    expect(add[0].split("\n")[0]).toBe("🐳 **加码 +$152.6K · 累计 $211.1K**");
    expect(add[0].split("\n")[2]).toMatch(
      / 均价 75\.7¢ · 第 3 次出手 · 距首次提醒 26 分钟$/,
    );
    expect(add[1].split("\n")[1]).toMatch(/^现价 78¢ · 比其均价贵 2\.3¢/);
    // 9,000 美元那一次（第 2 次出手）没有加码事件：没有卡片。
    expect(
      jobs().map((j) => [j.event_key.split(":").slice(2).join(":"), j.status]),
    ).toEqual([
      ["final:0", "sent"],
      ["final:2", "sent"],
    ]);
    const delivered = jobs().map((j) => j.delivered_at!);
    expect(delivered[0]).toBeGreaterThanOrEqual(orders[0].fired_at + 1800);
    expect(delivered[1]).toBeGreaterThanOrEqual(orders[2].fired_at + 1800);
  });

  it("路由的最小金额比卡片上的链累计：$100,000 的路由不收 $58,500 的根合单，收累计 $211,140 的加码", async () => {
    target(1800, 100_000, C0 - 1000);
    pushOn(C0 - 100);
    const api = discordApi();
    await cycle(api, C0 - 20);
    await engineRunner({ push: "on" }, C_FEED, C0 - 10)(C0 + 1800);
    const orders = orderRows();
    for (let at = C0; at <= orders[2].fired_at + 1900; at += 300) {
      await cycle(api, at);
    }
    await cycle(api, orders[2].fired_at + 1800);
    const posts = api.posts();
    expect(posts).toHaveLength(1);
    expect(content(posts[0]).split("\n")[0]).toBe(
      "🐳 **加码 +$152.6K · 累计 $211.1K**",
    );
  });

  it("这一轮的读数预算用完：卡片等下一轮，到期 5 分钟后照发、只带「成交于」那一行", async () => {
    target(60);
    pushOn(A0 - 100);
    const api = discordApi();
    const quotes = new OrderQuoteReader(
      async () => ({ asks: [{ price: 0.59, size: 50_000 }], bids: [] }),
      { readsPerRound: 0 },
    );
    await cycle(api, A0 - 20, quotes);
    await engineRunner({ push: "on" })(A0 + 400);
    const [root] = orderRows();
    await cycle(api, root.closed_at, quotes);
    await cycle(api, root.closed_at + 299, quotes);
    expect(api.posts()).toHaveLength(0);
    expect(jobs()[0]).toMatchObject({
      status: "pending",
      last_error: "Waiting for this round's book read budget",
    });
    await cycle(api, root.closed_at + 300, quotes);
    const posts = api.posts();
    expect(posts).toHaveLength(1);
    expect(blocks(posts[0])[1]).toBe(
      formatLagLine(root.closed_at + 300 - (A0 + CASE_EXPECTED.A.durationSec)),
    );
    expect(db.prepare("SELECT COUNT(*) AS n FROM order_quotes").get()).toEqual({
      n: 0,
    });
  });

  it("没有延迟的路由照旧收过程事件，不收卡片；站内通知和个人规则用的列表里没有卡片", async () => {
    target(0);
    pushOn(A0 - 100);
    const api = discordApi();
    await cycle(api, A0 - 20);
    await engineRunner({ push: "on" })(A0 + 400);
    await cycle(api, A0 + 7);
    await cycle(api, A0 + 401);
    await cycle(api, A0 + 4000);
    expect(jobs().map((j) => j.event_key.split(":")[2])).toEqual([
      "open",
      "add",
    ]);
    expect(
      listDiscordEvents(db, SINCE, A0 + 401).map(
        (e) => e.eventKey.split(":")[2],
      ),
    ).toEqual(["open", "add"]);
    expect(
      listDiscordEvents(db, SINCE, A0 + 401, { delayedCards: true }).map(
        (e) => [e.eventKey.split(":")[2], e.routes],
      ),
    ).toEqual([
      ["open", "live"],
      ["add", "live"],
      ["final", "delayed"],
    ]);
  });

  it("上线那一刻跨着的链（验收 F1）：根合单在起算之前触发，起算之后才判出加码，加码照老办法进有延迟的路由", async () => {
    target(30);
    pushOn(A0 - 100);
    const api = discordApi();
    const run = engineRunner({ push: "on" });
    // 根合单 A0 + 6 触发，投递循环 A0 + 7 第一次跑（起算）。
    await run(A0 + 6);
    await cycle(api, A0 + 7);
    // 首发到期（A0 + 36）发出，这时链上三笔；第四笔 A0 + 47 进来，加码在起算之后判出。
    await run(A0 + 40);
    await cycle(api, A0 + 41);
    await run(A0 + 400);
    for (const at of [A0 + 120, A0 + 401, A0 + 2000]) await cycle(api, at);
    const posts = api.posts();
    expect(posts).toHaveLength(2);
    expect(content(posts[1]).split("\n")[0]).toMatch(/^🐳 \*\*加码 \+\$/);
    expect(posts[1].body?.message_reference).toEqual(
      expect.objectContaining({ message_id: expect.any(String) }),
    );
    expect(jobs().map((j) => [j.event_key.split(":")[2], j.status])).toEqual([
      ["open", "sent"],
      ["add", "sent"],
    ]);
  });

  it("上线那一刻跨着的链（验收 F1）：全小单链的根合单在起算之前触发、首条压着，起算之后放出来：整条照老办法，不再多一张卡片", async () => {
    const T0 = 1796270000;
    const synth = (n: number, at: number, size: number): Trade => ({
      ...DEC03_FEED[0],
      proxyWallet: fakeWallet(90),
      size,
      price: 0.4,
      timestamp: at,
      transactionHash: fakeTxHash(900 + n),
    });
    target(60, 1000, T0 - 1000);
    pushOn(T0 - 100);
    const api = discordApi();
    const run = engineRunner(
      { push: "on" },
      [
        synth(1, T0, 10_000),
        synth(2, T0 + 20, 10_000),
        synth(3, T0 + 40, 10_000),
        synth(4, T0 + 400, 50_000),
      ],
      T0 - 10,
    );
    // 根合单 T0 + 46 触发（全小单，首条压着），投递循环 T0 + 51 第一次跑（起算）。
    await run(T0 + 50);
    await cycle(api, T0 + 51);
    await run(T0 + 1200);
    for (let at = T0 + 60; at <= T0 + 1300; at += 60) await cycle(api, at);
    // 放出来的首发照老办法进这个频道（投递时渲染全貌）；放出来的那张合单不再多一张卡片。
    expect(api.posts()).toHaveLength(1);
    expect(jobs().map((j) => j.event_key.split(":")[2])).toEqual(["open"]);
  });

  it("全小单链压着：根合单的定稿没有卡片；放出来的那张合单收单后发一张开口卡片，金额是链到它为止的合计", async () => {
    // 假钱包 W90 在 dec03 第一行的市场上：三笔 4,000 美元（合单 12,000 美元触发，全小单，首条压着），
    // 根合单收单之后一笔 2 万美元（逐笔规则认可，锚点），链放出来。
    const T0 = 1796270000;
    const synth = (n: number, at: number, size: number): Trade => ({
      ...DEC03_FEED[0],
      proxyWallet: fakeWallet(90),
      size,
      price: 0.4,
      timestamp: at,
      transactionHash: fakeTxHash(900 + n),
    });
    target(60, 1000, T0 - 1000);
    pushOn(T0 - 100);
    const api = discordApi();
    await cycle(api, T0 - 20);
    await engineRunner(
      { push: "on" },
      [
        synth(1, T0, 10_000),
        synth(2, T0 + 20, 10_000),
        synth(3, T0 + 40, 10_000),
        synth(4, T0 + 400, 50_000),
      ],
      T0 - 10,
    )(T0 + 1200);
    const orders = orderRows();
    expect(orders.map((o) => [o.seq, Math.round(o.usd)])).toEqual([
      [0, 12_000],
      [1, 20_000],
    ]);
    for (let at = T0; at <= T0 + 1300; at += 60) await cycle(api, at);
    const posts = api.posts();
    expect(posts).toHaveLength(1);
    // 读者从这张合单开始知道这条链：开口卡片的样子，数字是链到它为止的（前面压着的 12,000 美元也在里面）。
    expect(blocks(posts[0])[0].split("\n")).toEqual([
      "💰 **买入 $32K · Under 均价 40¢**",
      "**Raptors vs. Spurs: O/U 214.5**",
      "2 次出手 · 4 笔 · 6 分 40 秒 · 已收单",
    ]);
    expect(
      jobs().map((j) => j.event_key.split(":").slice(2).join(":")),
    ).toEqual(["final:1"]);
  });

  it("推送开着时关掉引擎（阶段 1 验收 F1）：还开着的合单当轮收单，有延迟的路由到点收到定稿卡片；之后的成交照逐笔走", async () => {
    target(90);
    pushOn(A0 - 100);
    const api = discordApi();
    await cycle(api, A0 - 20);
    const run = engineRunner();
    // 案例 A 前三笔进来了（A0 两笔、A0+30 一笔），合单还开着。
    await run(A0 + 38);
    let [root] = orderRows();
    expect(root.closed_at).toBeNull();
    setOrderEngineConfig(
      db,
      { ...getOrderEngineConfig(db), enabled: false },
      A0 + 40,
    );
    // A0+42 那一笔在关掉之后才进来：不进合单，按逐笔规则入账、出逐笔事件。
    await run(A0 + 50);
    [root] = orderRows();
    expect(root.closed_at).toBe(A0 + 42);
    expect(orderRows()).toHaveLength(1);
    for (const at of [A0 + 51, root.fired_at + 89]) await cycle(api, at);
    expect(api.posts()).toHaveLength(0);
    const due = Object.fromEntries(
      jobs().map((j) => [
        j.event_key.startsWith("order:")
          ? j.event_key.split(":")[2]
          : j.event_key.split(":")[0],
        j.due_at,
      ]),
    );
    // 逐笔事件照旧按成交时刻加延迟到期。
    expect(due).toEqual({ final: root.fired_at + 90, large: A0 + 42 + 90 });
    await cycle(api, root.fired_at + 90);
    const posts = api.posts();
    expect(posts).toHaveLength(1);
    expect(blocks(posts[0])[0].split("\n")[2]).toBe("3 笔 · 30 秒 · 已收单");
    await cycle(api, A0 + 42 + 90);
    expect(api.posts()).toHaveLength(2);
  });

  it("推送关着：有延迟的路由和改动前一样收逐笔事件，没有卡片", async () => {
    target(60);
    const api = discordApi();
    await cycle(api, A0 - 20);
    await engineRunner({ push: "off" })(A0 + 400);
    await cycle(api, A0 + 401);
    expect(jobs().map((j) => j.event_key.split(":")[0])).toEqual([
      "large",
      "large",
      "large",
      "large",
    ]);
  });
});

describe("开关翻动那几秒：Discord 和 Telegram 按同一个判断分（那一轮逐笔推没推）", () => {
  // 案例 A 的头两笔在 A0 成交，A0 + 5 才进成交流；开关在 A0 + 3 翻动，它们是翻动之后那一轮记下的。
  it("开之前成交、开之后才记下：Telegram 这一轮没逐笔推，Discord 也不出逐笔事件，只出合单事件", async () => {
    target();
    const run = engineRunner();
    await run(A0 + 2);
    pushOn(A0 + 3);
    await run(A0 + 400);
    const keys = listDiscordEvents(db, SINCE, A0 + 401).map((e) => e.eventKey);
    expect(keys).toEqual([
      expect.stringMatching(/^order:\d+:open:0$/),
      expect.stringMatching(/^order:\d+:add:0$/),
    ]);
  });

  it("关之前成交、关之后才记下：Telegram 这一轮逐笔推了，Discord 也出逐笔事件", async () => {
    target();
    pushOn(A0 - 100);
    const run = engineRunner();
    await run(A0 + 2);
    setOrderEngineConfig(db, { ...DEFAULT_ORDER_ENGINE, push: "off" }, A0 + 3);
    await run(A0 + 400);
    const keys = listDiscordEvents(db, SINCE, A0 + 401).map((e) => e.eventKey);
    expect(keys.map((k) => k.split(":")[0])).toEqual([
      "large",
      "large",
      "large",
      "large",
    ]);
  });
});

describe("验收 8 · 推送关着时 Discord 的逐笔事件和改动前一样", () => {
  async function eventsWith(config: Partial<OrderEngineConfig> | null) {
    if (config) await engineRunner(config)(A0 + 400);
    else {
      // 没有引擎：只跑逐笔规则。
      for (let at = A0 - 10; at <= A0 + 400; at += 4) {
        const trades = A_FEED.filter((t) => t.timestamp + 5 <= at);
        await runAlertCycle({
          db,
          fetchTrades: async () => [...trades],
          conditions: DEFAULT_CONDITIONS,
          getAges: async () => ({}),
          minTimestamp: A0 - 10,
          nowSec: at,
        });
      }
    }
    return listDiscordEvents(db, SINCE, A0 + 401).map((e) => ({
      key: e.eventKey,
      usd: e.usd,
      content: e.content,
      discord: e.discordContent,
    }));
  }

  it("引擎影子运行和没有引擎时，列出的事件逐字相同", async () => {
    const shadow = await eventsWith({ push: "off" });
    db.close();
    db = openDb(":memory:");
    initializeDiscordSchema(db);
    const none = await eventsWith(null);
    expect(shadow).toEqual(none);
    expect(shadow.map((e) => e.key.split(":")[0])).toEqual([
      "large",
      "large",
      "large",
      "large",
    ]);
  });

  it("推送打开之前已经入队的逐笔事件照常发完", async () => {
    target();
    await engineRunner({ push: "off" })(A0 + 6);
    beat(db, "alert", A0 + 7);
    const queued = enqueueDiscordEvents(
      db,
      listDiscordEvents(db, SINCE, A0 + 7),
      A0 + 7,
    );
    expect(queued).toBe(2);
    // 现在打开推送：这两笔的成交时刻落进推送时段之前，入队的照发。
    pushOn(A0 + 8);
    const api = discordApi();
    beat(db, "alert", A0 + 9);
    expect(
      await processDiscordDeliveries(db, {
        nowSec: A0 + 9,
        fetchFn: api.fetchFn,
      }),
    ).toBe(2);
    expect(api.posts()).toHaveLength(2);
  });
});

describe("Discord 客户端：回复引用和原地编辑", () => {
  it("回复带 message_reference，原消息没了照发；编辑走 PATCH，不开提及", async () => {
    const { editDiscordMessage, sendDiscordMessage } =
      await import("../discordClient");
    const api = discordApi();
    await sendDiscordMessage(CHANNEL, "加码", {
      fetchFn: api.fetchFn,
      replyTo: "923456789012345111",
    });
    await editDiscordMessage(CHANNEL, "923456789012345111", "@everyone 改了", {
      fetchFn: api.fetchFn,
    });
    expect(api.reqs[0].body).toMatchObject({
      content: "加码",
      message_reference: {
        message_id: "923456789012345111",
        fail_if_not_exists: false,
      },
    });
    expect(api.reqs[1]).toMatchObject({
      method: "PATCH",
      path: `/channels/${CHANNEL}/messages/923456789012345111`,
      body: { content: "@everyone 改了", allowed_mentions: { parse: [] } },
    });
    await expect(
      editDiscordMessage(CHANNEL, "not-a-snowflake", "x", {
        fetchFn: api.fetchFn,
      }),
    ).rejects.toThrow();
  });

  it("合单消息不超过 2,000 字符（长标题、全部资质和语境都在时）", async () => {
    const { composeDiscordOrder } = await import("../discordMessages");
    const fills = [
      { size: 18_090.09, price: 0.57 },
      { size: 241_441.19, price: 0.57 },
    ];
    const text = composeDiscordOrder(
      {
        rootId: 1,
        rev: 1,
        wallet: W05,
        asset: "1",
        side: "BUY",
        conditionId: "0xc",
        outcome: "Knicks *bold* [x](y)",
        outcomeIndex: 0,
        title: "长".repeat(500),
        slug: "s",
        eventSlug: "e",
        orders: 1,
        fills: 2,
        usd: 147_932.83,
        shares: 259_531.28,
        firstTs: A0,
        lastTs: A0,
        first: { ts: A0, size: fills[0].size, price: 0.57, tx: "0x1" },
        open: true,
        smallOnly: false,
        fillList: fills,
        exitUsd: 0,
        exitShares: 0,
        flip: null,
      },
      {
        smart: { score: 72, winRate: 0.68, netPnl: 1_200_000 },
        recordLine: "📐 该钱包 30d 信号:9/12 中",
        walletAgeDays: 3,
        lagSec: 400,
        ret: { costUsd: 147_932.83, netUsd: 111_598.45, feeCounted: true },
        ctx: {
          impact24h: 0.18,
          liquidityShare: null,
          liquidity: 229_073,
          volume24hr: null,
          hoursToEnd: 5,
          category: null,
        },
        minUsd: 10_000,
      },
      { emittedAt: A0 + 6, publicUrl: "https://example.com", url: null },
    );
    expect(text.length).toBeLessThanOrEqual(2_000);
    const lines = text.split("\n");
    // 聪明钱和大额提醒一样：🏆 打头，前面写「聪明钱 · 」。
    expect(lines[0]).toBe(
      "🏆 **聪明钱 · 买入 $147.9K · Knicks \\*bold\\* \\[x\\]\\(y\\) 均价 57¢**",
    );
    expect(lines[1]).toBe(`**${"长".repeat(159)}…**`);
    expect(lines[2]).toBe("2 笔 · 同一秒 · 进行中");
    expect(text).toContain("占 24h 量 18% · 流动性 $229.1K · 距结算 5h");
    expect(text).toContain("钱包 [0xfa4e…0005]");
    // Discord 的大额提醒没有回报行、资质段和「成交于」，合单也不写。
    for (const absent of ["若中净赚", "成交于", "🆕", "📐", "胜率"]) {
      expect(text).not.toContain(absent);
    }
  });

  it("全小单：🧩、「拆单买入」，门槛用 K/M", async () => {
    const { composeDiscordOrder } = await import("../discordMessages");
    const fills = [
      { size: 8_000, price: 0.5 },
      { size: 8_000, price: 0.5 },
      { size: 8_000, price: 0.5 },
    ];
    const text = composeDiscordOrder(
      {
        rootId: 1,
        rev: 3,
        wallet: W05,
        asset: "1",
        side: "BUY",
        conditionId: "0xc",
        outcome: "Yes",
        outcomeIndex: 0,
        title: "Market",
        slug: "s",
        eventSlug: "e",
        orders: 1,
        fills: 3,
        usd: 12_000,
        shares: 24_000,
        firstTs: A0,
        lastTs: A0 + 185,
        first: { ts: A0, size: 8_000, price: 0.5, tx: "0x1" },
        open: false,
        smallOnly: true,
        fillList: fills,
        exitUsd: 0,
        exitShares: 0,
        flip: null,
      },
      { minUsd: 10_000 },
      { emittedAt: A0 + 6, publicUrl: "https://example.com", url: null },
    );
    expect(text.split("\n").slice(0, 3)).toEqual([
      "🧩 **拆单买入 $12K · Yes 均价 50¢**",
      "**Market**",
      "3 笔 · 3 分 5 秒 · 已收单 · 每笔都低于 $10K",
    ]);
  });

  it("点名补读的挂单成交（S15）：状态行之后、「已卖出」之前一行；单笔的在标题下面", async () => {
    const { composeDiscordOrder } = await import("../discordMessages");
    const fills = [
      { size: 18_090.09, price: 0.57 },
      { size: 241_441.19, price: 0.57 },
    ];
    const multi: OrderChainView = {
      rootId: 1,
      rev: 4,
      wallet: W05,
      asset: "1",
      side: "BUY",
      conditionId: "0xc",
      outcome: "Knicks",
      outcomeIndex: 0,
      title: "Market",
      slug: "s",
      eventSlug: "e",
      orders: 1,
      fills: 2,
      usd: 147_932.83,
      shares: 259_531.28,
      firstTs: A0,
      lastTs: A0,
      first: { ts: A0, size: fills[0].size, price: 0.57, tx: "0x1" },
      open: false,
      smallOnly: false,
      fillList: fills,
      exitUsd: 80_000,
      exitShares: 129_765.64,
      flip: null,
      makerUsd: 1_840.44,
    };
    const ctx = {
      emittedAt: A0 + 6,
      publicUrl: "https://example.com",
      url: null,
    };
    expect(
      composeDiscordOrder(multi, { minUsd: 10_000 }, ctx)
        .split("\n")
        .slice(2, 5),
    ).toEqual([
      "2 笔 · 同一秒 · 已收单",
      "另有挂单成交 $1.8K，未计入",
      "已卖出 50%",
    ]);
    const single: OrderChainView = {
      ...multi,
      fills: 1,
      usd: 50_000,
      shares: 100_000,
      first: { ts: A0, size: 100_000, price: 0.5, tx: "0x1" },
      fillList: [{ size: 100_000, price: 0.5 }],
      exitUsd: 34_200,
      exitShares: 57_000,
    };
    const text = composeDiscordOrder(single, { minUsd: 10_000 }, ctx);
    expect(text.split("\n").slice(0, 4)).toEqual([
      "🐳 **买入 $50K · Knicks @ 50¢**",
      "**Market**",
      "另有挂单成交 $1.8K，未计入",
      "已卖出 57%",
    ]);
    // 不到 $1 不写，和没有补读到时逐字相同。
    expect(
      composeDiscordOrder(
        { ...single, makerUsd: 0.4 },
        { minUsd: 10_000 },
        ctx,
      ),
    ).toBe(text.replace("\n另有挂单成交 $1.8K，未计入", ""));
  });

  it("只有一笔成交：和这一笔在逐笔路径上的 Discord 大额提醒逐字相同，之后不改", async () => {
    const feed = [A_FEED[0]];
    async function posted(push: "on" | "off") {
      db.close();
      db = openDb(":memory:");
      initializeDiscordSchema(db);
      target();
      if (push === "on") pushOn(A0 - 100);
      const run = engineRunner({ push }, feed);
      const api = discordApi();
      await run(A0 + 6);
      await cycle(api, A0 + 7);
      await run(A0 + 400);
      await cycle(api, A0 + 401);
      return api;
    }
    const perFill = await posted("off");
    const order = await posted("on");
    expect(perFill.posts()).toHaveLength(1);
    expect(order.posts()).toHaveLength(1);
    const text = content(order.posts()[0]);
    expect(text).toBe(content(perFill.posts()[0]));
    expect(text.split("\n")[0]).toBe("💰 **买入 $10.3K · Knicks @ 57¢**");
    expect(order.patches()).toHaveLength(0);
  });
});

describe("跟进（S12）在 Discord 里", () => {
  const W = 71;
  const wallet = fakeWallet(W);
  const T = A0 + 100;
  const fill = (o: {
    n: number;
    ts: number;
    usd: number;
    price: number;
    side?: "BUY" | "SELL";
    other?: boolean;
  }): Trade => ({
    proxyWallet: wallet,
    side: o.side ?? "BUY",
    asset: o.other ? "8071" : "9071",
    conditionId: "0xc971",
    size: o.usd / o.price,
    price: o.price,
    timestamp: o.ts,
    title: "Market 71",
    slug: "m-71",
    eventSlug: "e-71",
    outcome: o.other ? "No" : "Yes",
    outcomeIndex: o.other ? 1 : 0,
    transactionHash: `0x${String(8800 + o.n).padStart(64, "0")}`,
  });
  const feed = [
    fill({ n: 1, ts: T, usd: 50_000, price: 0.5 }),
    // 100,000 份里卖出 57,000 份。
    fill({ n: 2, ts: T + 60, usd: 34_200, price: 0.6, side: "SELL" }),
    fill({ n: 3, ts: T + 120, usd: 40_000, price: 0.4, other: true }),
  ];

  it("单笔的买入链卖出过半：根消息改成多一行「已卖出 57%」，其余和首发逐字相同", async () => {
    target();
    pushOn(A0 - 100);
    const run = engineRunner({ push: "on" }, feed.slice(0, 2));
    const api = discordApi();
    await run(T + 6);
    await cycle(api, T + 7);
    const first = content(api.posts()[0]);
    await run(T + 66);
    await cycle(api, T + 67);
    await cycle(api, T + 90);
    expect(api.posts()).toHaveLength(2);
    expect(api.patches()).toHaveLength(1);
    const edited = content(api.patches()[0]);
    expect(edited.split("\n").slice(0, 3)).toEqual([
      "🐳 **买入 $50K · Yes @ 50¢**",
      "**Market 71**",
      "已卖出 57%",
    ]);
    expect(edited.replace("\n已卖出 57%", "")).toBe(first);
  });

  it("同一轮里先买后卖：根消息发出去时就是全貌（已卖出 60%），撤退不另发；不管哪个任务先轮到", async () => {
    target();
    pushOn(A0 - 100);
    const run = engineRunner({ push: "on" }, [
      fill({ n: 11, ts: T, usd: 40_000, price: 0.5 }),
      // 80,000 份里卖出 48,000 份，1 秒之后，同一轮抓到。
      fill({ n: 12, ts: T + 1, usd: 26_400, price: 0.55, side: "SELL" }),
    ]);
    const api = discordApi();
    await run(T + 6);
    await cycle(api, T + 7);
    await cycle(api, T + 30);
    expect(api.posts()).toHaveLength(1);
    expect(content(api.posts()[0]).split("\n").slice(0, 3)).toEqual([
      "💰 **买入 $40K · Yes @ 50¢**",
      "**Market 71**",
      "已卖出 60%",
    ]);
    const root = (
      db.prepare("SELECT id FROM orders WHERE role = 'root'").get() as {
        id: number;
      }
    ).id;
    expect(
      db
        .prepare(
          "SELECT event_key, status, last_error FROM discord_jobs ORDER BY event_key",
        )
        .all(),
    ).toEqual([
      {
        event_key: `order:${root}:exit:0`,
        status: "cancelled",
        last_error: "Superseded by the chain's root message",
      },
      { event_key: `order:${root}:open:0`, status: "sent", last_error: null },
    ]);
    // 根消息登记在开头的事件下面。
    expect(
      db
        .prepare(
          "SELECT m.role, e.kind FROM order_messages m JOIN order_events e ON e.id = m.event_id WHERE m.outlet = 'discord'",
        )
        .all(),
    ).toEqual([{ role: "root", kind: "open" }]);
  });

  it("撤退回复在根消息下面；反手链的根消息回复在旧链的根消息下面，之后各自编辑", async () => {
    target();
    pushOn(A0 - 100);
    const run = engineRunner({ push: "on" }, feed);
    const api = discordApi();
    await run(T + 6);
    await cycle(api, T + 7);
    const root = api.posts()[0];
    const rootId = (
      db.prepare("SELECT message_id FROM discord_jobs").get() as {
        message_id: string;
      }
    ).message_id;
    // 单笔：和逐笔路径的 Discord 大额提醒一样。
    expect(content(root).split("\n")[0]).toBe("🐳 **买入 $50K · Yes @ 50¢**");

    await run(T + 66);
    await cycle(api, T + 67);
    const exit = api.posts()[1];
    expect(exit.body?.message_reference).toEqual({
      message_id: rootId,
      fail_if_not_exists: false,
    });
    expect(content(exit).split("\n").slice(0, 3)).toEqual([
      "🔴 **撤退 · 已卖出 $34.2K，约占买入份额的 57%**",
      "**Market 71**",
      "Yes 卖出均价 60¢，买入均价 50¢ · 距首次提醒 59 秒",
    ]);

    await run(T + 126);
    await cycle(api, T + 127);
    const flip = api.posts()[2];
    expect(flip.body?.message_reference).toEqual({
      message_id: rootId,
      fail_if_not_exists: false,
    });
    expect(content(flip).split("\n").slice(0, 3)).toEqual([
      "💰 **反手买入 $40K · No @ 40¢**",
      "**Market 71**",
      "此前买入 Yes $50K，已卖出 57%",
    ]);
    expect(
      db
        .prepare(
          "SELECT m.role, o.asset FROM order_messages m JOIN orders o ON o.id = m.root_id ORDER BY m.id",
        )
        .all(),
    ).toEqual([
      { role: "root", asset: "9071" },
      { role: "reply", asset: "9071" },
      { role: "root", asset: "8071" },
    ]);
  });
});

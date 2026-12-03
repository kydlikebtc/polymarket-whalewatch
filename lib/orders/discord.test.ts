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
import {
  DEFAULT_ORDER_ENGINE,
  setOrderEngineConfig,
  type OrderEngineConfig,
} from "./config";
import { OrderEngine } from "./engine";
import { CASE_TAKER_FEED } from "./fixtures/cases";
import { fakeWallet } from "./fixtures/dec03";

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

function target(delaySec = 0, minUsd = 1000): number {
  setDiscordSettings(db, { enabled: true, memberRoleId: ROLE });
  const id = upsertDiscordTarget(
    db,
    {
      label: "Signals",
      guildId: GUILD,
      channelId: CHANNEL,
      audience: "member",
    },
    SINCE,
  );
  upsertDiscordRoute(
    db,
    { targetId: id, kind: "large", delaySec, minUsd },
    SINCE,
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

/** 逐笔规则和引擎按 4 秒一轮跑（成交流晚 5 秒）。 */
function engineRunner(config: Partial<OrderEngineConfig>) {
  const engine = new OrderEngine({ db });
  engine.start(A0 - 10, DEFAULT_ORDER_ENGINE.maxSpanSec, A0 - 10);
  const cfg = { ...DEFAULT_ORDER_ENGINE, ...config };
  let at = A0 - 10;
  return async (until: number) => {
    for (; at <= until; at += 4) {
      const trades: Trade[] = A_FEED.filter((t) => t.timestamp + 5 <= at).sort(
        (a, b) => b.timestamp - a.timestamp,
      );
      await runAlertCycle({
        db,
        fetchTrades: async () => [...trades],
        conditions: DEFAULT_CONDITIONS,
        getAges: async () => ({}),
        minTimestamp: A0 - 10,
        nowSec: at,
        onMatched: engine.noteMatched,
      });
      await engine.runRound({
        trades,
        conditions: DEFAULT_CONDITIONS,
        config: cfg,
        nowSec: at,
      });
    }
  };
}

const pushOn = (at: number) =>
  setOrderEngineConfig(db, { ...DEFAULT_ORDER_ENGINE, push: "on" }, at);

async function cycle(api: ReturnType<typeof discordApi>, nowSec: number) {
  beat(db, "alert", nowSec);
  return runDiscordCycle(db, { nowSec, fetchFn: api.fetchFn });
}

const content = (r: Req) => String(r.body?.content ?? "");

describe("验收 7 · 同一条链在同一个频道里更新同一条消息", () => {
  it("推送开着：发一条合单消息，之后原地改到已收单；逐笔事件不再出", async () => {
    target();
    pushOn(A0 - 100);
    const run = engineRunner({ push: "on" });
    const api = discordApi();

    await run(A0 + 6);
    await cycle(api, A0 + 7);
    const posts = api.posts();
    expect(posts).toHaveLength(1);
    expect(posts[0].path).toBe(`/channels/${CHANNEL}/messages`);
    expect(content(posts[0])).toContain("**$147,933**");
    expect(content(posts[0])).toContain("2 笔 · 同一秒 · 进行中");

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
    expect(last).toContain("**$259,307**");
    expect(last).toContain("4 笔 · 42 秒 · 已收单");
    expect(last).not.toContain("成交于");
    expect(api.posts()).toHaveLength(1);

    // 列出来的只有合单事件：推送开着的时段里，大额的逐笔行不出事件。
    const keys = listDiscordEvents(db, SINCE, A0 + 401).map((e) => e.eventKey);
    expect(keys).toEqual([expect.stringMatching(/^order:\d+:open:0$/)]);
    const msg = db
      .prepare("SELECT outlet, target_key, role, state FROM order_messages")
      .all();
    expect(msg).toEqual([
      {
        outlet: "discord",
        target_key: expect.stringMatching(/^discord:\d+$/),
        role: "root",
        state: "live",
      },
    ]);
  });

  it("有延迟的路由：投递时按链此刻的样子渲染，之后不再改", async () => {
    target(60);
    pushOn(A0 - 100);
    const run = engineRunner({ push: "on" });
    const api = discordApi();
    await run(A0 + 66);
    await cycle(api, A0 + 67);
    const posts = api.posts();
    expect(posts).toHaveLength(1);
    // 事件发生时链上是 $147,933；投递时四笔都到了。
    expect(content(posts[0])).toContain("**$259,307**");
    expect(content(posts[0])).toContain("4 笔 · 42 秒 · 进行中");
    await run(A0 + 400);
    await cycle(api, A0 + 401);
    expect(api.patches()).toHaveLength(0);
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

  it("路由的最小金额按事件发生时的链累计比", async () => {
    target(0, 200_000);
    pushOn(A0 - 100);
    const run = engineRunner({ push: "on" });
    const api = discordApi();
    await run(A0 + 400);
    await cycle(api, A0 + 401);
    // 首发那一刻链上 $147,933，低于这条路由的 $200,000。
    expect(api.posts()).toHaveLength(0);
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
    expect(lines[0]).toBe(
      "🐳 🏆 🟢买入 **$147,933** · Knicks \\*bold\\* \\[x\\]\\(y\\) 均价 57¢",
    );
    expect(lines[2]).toBe("2 笔 · 同一秒 · 进行中");
    expect(lines[3]).toBe("投入 $147,933 → 若中净赚 $111,598（+75%）");
    expect(text).toContain("成交于 7 分钟前");
    expect(text).toContain("🆕 新钱包 · 首笔成交 3 天前");
  });
});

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
import { CASE_TAKER_FEED } from "./fixtures/cases";
import { fakeWallet } from "./fixtures/dec03";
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

/**
 * 逐笔规则和引擎按 4 秒一轮跑（成交流晚 5 秒），和 worker 一样走 runAlertRound：逐笔规则开跑之前
 * 记下这一轮推不推（markPushAlertIds）。没给 config 时每轮从库里现读（看开关翻动）。
 */
function engineRunner(
  config?: Partial<OrderEngineConfig>,
  feed: readonly Trade[] = A_FEED,
) {
  const engine = new OrderEngine({ db });
  engine.start(A0 - 10, DEFAULT_ORDER_ENGINE.maxSpanSec, A0 - 10);
  let at = A0 - 10;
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
            minTimestamp: A0 - 10,
            nowSec: now,
            onMatched,
          }),
        notePushMode: (live) => markPushAlertIds(db, live, now),
        nowSec: now,
        startAt: () => ({ startTs: A0 - 10, lookbackSec: 0 }),
      });
      if (!round.alert.ok) throw round.alert.error;
      if (round.orders.status === "error") throw round.orders.error;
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

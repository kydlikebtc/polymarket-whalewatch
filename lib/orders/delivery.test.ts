import { describe, expect, it } from "vitest";
import { DEFAULT_CONDITIONS } from "../alertConditions";
import { runAlertCycle } from "../alertEngine";
import { openDb, type DB } from "../db";
import type { MarketMeta } from "../gamma";
import { TelegramPermanentError, type TgEditOutcome } from "../telegram";
import {
  addTarget,
  makeOrderSender,
  setPaused,
  updateTarget,
} from "../tgTargets";
import type { Trade } from "../types";
import { DEFAULT_ORDER_ENGINE, type OrderEngineConfig } from "./config";
import { OrderDelivery, type OrderDeliveryResult } from "./delivery";
import { OrderEngine } from "./engine";
import { CASE_EXPECTED, CASE_TAKER_FEED } from "./fixtures/cases";
import { fakeTxHash, fakeWallet } from "./fixtures/dec03";

// 合单推送的 Telegram 投递（拆单聚合 S11）的验收，跑在假 Telegram 上：发送返回递增的消息编号，
// 编辑按队列给结果；时钟是假的，只在限速器等待时往前走，每一轮开始时对齐到这一轮的时刻。
// 逐笔规则照常写 alerts（推送开着时它本来就不推），引擎按正式模式写事件，之后投递跑一轮。

const LAG = 5;
const STEP = 4;
const GAP_MS = 3200;

interface Call {
  at: number;
  kind: "send" | "edit";
  chatId: string;
  text: string;
  messageId?: number;
}

const visible = (feed: readonly Trade[], nowSec: number): Trade[] =>
  feed
    .filter((t) => t.timestamp + LAG <= nowSec && t.timestamp >= nowSec - 3600)
    .sort((a, b) => b.timestamp - a.timestamp);

const trade = (o: {
  n: number;
  wallet: number;
  ts: number;
  usd: number;
  price?: number;
}): Trade => {
  const price = o.price ?? 0.5;
  return {
    proxyWallet: fakeWallet(o.wallet),
    side: "BUY",
    asset: `9${o.wallet}`,
    conditionId: `0xc9${o.wallet}`,
    size: o.usd / price,
    price,
    timestamp: o.ts,
    title: `Market ${o.wallet}`,
    slug: `m-${o.wallet}`,
    eventSlug: `e-${o.wallet}`,
    outcome: "Yes",
    outcomeIndex: 0,
    transactionHash: fakeTxHash(9000 + o.n),
  };
};

interface HarnessOpts {
  config?: Partial<OrderEngineConfig>;
  getSmart?: (ws: string[]) => Record<string, { score: number }>;
  getMarketMeta?: (ids: string[]) => Promise<Record<string, MarketMeta>>;
  getAges?: (ws: string[]) => Promise<Record<string, number | null>>;
  publicUrl?: string;
}

function harness(startTs: number, opts: HarnessOpts = {}) {
  const db = openDb(":memory:");
  const targetId = addTarget(db, {
    label: "频道",
    botToken: "bot:test",
    chatId: "@whales",
    kinds: { large: true },
    nowSec: 1,
  });
  const clock = { ms: 0 };
  const calls: Call[] = [];
  let nextId = 500;
  const tg = {
    /** 下几次发送依次抛出的错误（空了就成功）。 */
    sendErrors: [] as unknown[],
    /** 下几次编辑依次给的结果（空了是 ok）。 */
    editOutcomes: [] as (TgEditOutcome | Error)[],
  };
  const fake = {
    sender: async (
      creds: { chatId: string },
      html: string,
    ): Promise<number | null> => {
      calls.push({
        at: clock.ms,
        kind: "send",
        chatId: creds.chatId,
        text: html,
      });
      const err = tg.sendErrors.shift();
      if (err) throw err;
      return nextId++;
    },
    editor: async (
      creds: { chatId: string },
      messageId: number,
      html: string,
    ): Promise<TgEditOutcome> => {
      calls.push({
        at: clock.ms,
        kind: "edit",
        chatId: creds.chatId,
        text: html,
        messageId,
      });
      const o = tg.editOutcomes.shift() ?? "ok";
      if (o instanceof Error) throw o;
      return o;
    },
    nowSec: () => Math.floor(clock.ms / 1000),
  };
  const engine = new OrderEngine({ db, getSmart: opts.getSmart });
  engine.start(startTs, DEFAULT_ORDER_ENGINE.maxSpanSec, startTs);
  const delivery = new OrderDelivery({
    db,
    sender: () => makeOrderSender(db, fake),
    minGapMs: GAP_MS,
    sleep: async (ms) => {
      clock.ms += ms;
    },
    clockMs: () => clock.ms,
    getSmart: opts.getSmart,
    getMarketMeta: opts.getMarketMeta,
    getAges: opts.getAges ?? (async () => ({})),
    publicUrl: opts.publicUrl,
  });
  let config: OrderEngineConfig = {
    ...DEFAULT_ORDER_ENGINE,
    push: "on",
    ...opts.config,
  };
  const results: OrderDeliveryResult[] = [];
  async function round(feed: readonly Trade[], now: number) {
    clock.ms = Math.max(clock.ms, now * 1000);
    const trades = visible(feed, now);
    await runAlertCycle({
      db,
      fetchTrades: async () => [...trades],
      conditions: DEFAULT_CONDITIONS,
      getAges: opts.getAges ?? (async () => ({})),
      getSmart: opts.getSmart,
      getMarketMeta: opts.getMarketMeta,
      minTimestamp: startTs,
      nowSec: now,
      onMatched: engine.noteMatched,
    });
    await engine.runRound({
      trades,
      conditions: DEFAULT_CONDITIONS,
      config,
      nowSec: now,
    });
    const r = await delivery.runRound({
      nowSec: now,
      minUsd: DEFAULT_CONDITIONS.minUsd,
      editMinGapSec: config.editMinGapSec,
    });
    results.push(r);
    return r;
  }
  async function run(feed: readonly Trade[], from: number, to: number) {
    for (let now = from; now <= to; now += STEP) await round(feed, now);
  }
  return {
    db,
    targetId,
    calls,
    tg,
    clock,
    results,
    round,
    run,
    setConfig: (c: Partial<OrderEngineConfig>) => {
      config = { ...config, ...c };
    },
    sends: () => calls.filter((c) => c.kind === "send"),
    edits: () => calls.filter((c) => c.kind === "edit"),
  };
}

const pushStates = (db: DB, kind: string) =>
  (
    db
      .prepare("SELECT push_state FROM order_events WHERE kind = ? ORDER BY id")
      .all(kind) as { push_state: string }[]
  ).map((r) => r.push_state);

const minGap = (calls: readonly Call[]) => {
  let min = Infinity;
  for (let i = 1; i < calls.length; i++) {
    min = Math.min(min, calls[i].at - calls[i - 1].at);
  }
  return min;
};

const W05 = fakeWallet(5);
const A_FEED = CASE_TAKER_FEED.filter((t) => t.proxyWallet === W05);
const A0 = A_FEED[0].timestamp;

describe("验收 1 · 案例 A：一条首发，之后原地编辑到定稿", () => {
  it("首发 $147,933（2 笔，进行中），编辑三次，定稿 $259,307 · 4 笔 · 42 秒 · 已收单", async () => {
    const h = harness(A0 - 10);
    await h.run(A_FEED, A0 - 10, A0 + 400);
    const sends = h.sends();
    expect(sends).toHaveLength(1);
    expect(sends[0].text).toContain(
      `<b>$${CASE_EXPECTED.A.firstUsd.toLocaleString("en-US")}</b>`,
    );
    expect(sends[0].text.split("\n")[2]).toBe("2 笔 · 同一秒 · 进行中");

    const edits = h.edits();
    expect(edits.map((e) => e.text.split("\n")[2])).toEqual([
      "3 笔 · 30 秒 · 进行中",
      "4 笔 · 42 秒 · 进行中",
      "4 笔 · 42 秒 · 已收单",
    ]);
    const last = edits[edits.length - 1].text;
    expect(last.split("\n")[0]).toContain("<b>$259,307</b>");
    expect(last).not.toContain("成交于");
    // 都改的是首发那一条；读者只在首发时收到一次提醒（编辑不提醒）。
    expect(new Set(edits.map((e) => e.messageId))).toEqual(new Set([500]));

    expect(pushStates(h.db, "open")).toEqual(["sent"]);
    expect(pushStates(h.db, "final")).toEqual(["sent"]);
    const msg = h.db
      .prepare(
        "SELECT m.rendered_rev AS r, c.rev AS rev, m.state FROM order_messages m JOIN order_chains c ON c.root_id = m.root_id",
      )
      .get() as { r: number; rev: number; state: string };
    expect(msg).toEqual({ r: msg.rev, rev: msg.rev, state: "live" });
    const known = h.db.prepare("SELECT known_usd FROM order_chains").get() as {
      known_usd: number;
    };
    expect(Math.round(known.known_usd)).toBe(CASE_EXPECTED.A.firstUsd);
    // 验收 6：任意两次调用不少于 3.2 秒。
    expect(minGap(h.calls)).toBeGreaterThanOrEqual(GAP_MS);
  });
});

describe("验收 2 · 单笔合单", () => {
  const W = 11;
  const T = 1_800_300_000;
  const t = trade({ n: 1, wallet: W, ts: T, usd: 30_000, price: 0.6 });
  const wallet = fakeWallet(W);
  const meta: MarketMeta = {
    conditionId: t.conditionId,
    volume24hr: 600_000,
    liquidity: 80_000,
    endDate: new Date((T + 7 * 3600) * 1000).toISOString(),
    closed: false,
    category: null,
    outcomes: ["Yes", "No"],
    outcomePrices: [0.6, 0.4],
    clobTokenIds: [],
    feesEnabled: false,
    feeType: null,
    feeSchedule: null,
    umaDisputed: null,
    gameStartTime: null,
    eventStartTime: null,
  };
  const opts: HarnessOpts = {
    getSmart: (ws) => (ws.includes(wallet) ? { [wallet]: { score: 81 } } : {}),
    getMarketMeta: async (ids) =>
      ids.includes(t.conditionId) ? { [t.conditionId]: meta } : {},
    getAges: async (ws) => (ws.includes(wallet) ? { [wallet]: 3 } : {}),
    publicUrl: "https://ww.example",
  };
  const seedStats = (db: DB) =>
    db
      .prepare(
        "INSERT INTO wallet_stats (wallet, win_rate, settled_count, truncated, markets_traded, fetched_at) VALUES (?, 0.64, 36, 0, 40, 1)",
      )
      .run(wallet);

  it("一次发送、零次编辑，文案和逐笔路径的大额提醒逐字相同", async () => {
    const h = harness(T - 10, opts);
    seedStats(h.db);
    await h.run([t], T - 10, T + 400);
    expect(h.sends()).toHaveLength(1);
    expect(h.edits()).toHaveLength(0);
    expect(pushStates(h.db, "final")).toEqual(["sent"]);

    // 同一笔成交走逐笔路径（推送关着时的样子），发出去的那条。
    const db2 = openDb(":memory:");
    seedStats(db2);
    const perFill: string[] = [];
    await runAlertCycle({
      db: db2,
      fetchTrades: async () => visible([t], T + 6),
      conditions: DEFAULT_CONDITIONS,
      getAges: opts.getAges!,
      getSmart: opts.getSmart,
      getMarketMeta: opts.getMarketMeta,
      send: async (html) => {
        perFill.push(html);
      },
      minTimestamp: T - 10,
      nowSec: T + 6,
      publicUrl: opts.publicUrl,
      sendMinGapMs: 0,
    });
    expect(perFill).toHaveLength(1);
    expect(h.sends()[0].text).toBe(perFill[0]);
    expect(perFill[0]).toContain("🆕 新钱包 · 首笔成交 3 天前");
    expect(perFill[0]).toContain("胜率64%（36 场）");
  });
});

describe("验收 3 · 编辑的结果", () => {
  it("「内容没变」不算失败，之后照常编辑；「消息不存在」后这条不再编辑", async () => {
    const h = harness(A0 - 10);
    h.tg.editOutcomes.push("unchanged");
    await h.run(A_FEED, A0 - 10, A0 + 40);
    expect(h.edits()).toHaveLength(1);
    const row = () =>
      h.db
        .prepare(
          "SELECT m.state, m.rendered_rev AS r, c.rev FROM order_messages m JOIN order_chains c ON c.root_id = m.root_id",
        )
        .get() as { state: string; r: number; rev: number };
    expect(row()).toMatchObject({ state: "live" });
    expect(row().r).toBe(row().rev);

    h.tg.editOutcomes.push("gone");
    await h.run(A_FEED, A0 + 44, A0 + 400);
    // 第 4 笔进来时那次编辑回了 gone，之后定稿也不再碰它。
    expect(h.edits()).toHaveLength(2);
    expect(row().state).toBe("dead");
    expect(pushStates(h.db, "final")).toEqual(["sent"]);
  });

  it("编辑瞬时失败不算定稿完成，下一轮按最新状态再编辑", async () => {
    const h = harness(A0 - 10);
    await h.run(A_FEED, A0 - 10, A0 + 174);
    const before = h.edits().length;
    h.tg.editOutcomes.push(
      new Error("telegram editMessageText failed (status 502)"),
    );
    await h.round(A_FEED, A0 + 178);
    expect(pushStates(h.db, "final")).toEqual([""]);
    await h.round(A_FEED, A0 + 182);
    expect(pushStates(h.db, "final")).toEqual(["sent"]);
    const edits = h.edits().slice(before);
    expect(edits).toHaveLength(2);
    expect(edits[1].text.split("\n")[2]).toBe("4 笔 · 42 秒 · 已收单");
  });
});

describe("验收 4 · 首发失败", () => {
  it("瞬时失败：抢占改回去，下一轮重发成功，只发出一条", async () => {
    const h = harness(A0 - 10);
    h.tg.sendErrors.push(new Error("telegram sendMessage failed (status 502)"));
    await h.round(A_FEED, A0 + 6);
    expect(pushStates(h.db, "open")).toEqual([""]);
    expect(h.results[0].error).toBeInstanceOf(Error);
    await h.round(A_FEED, A0 + 10);
    expect(pushStates(h.db, "open")).toEqual(["sent"]);
    // 两次尝试，第二次成功；登记的消息只有一条。
    expect(h.sends()).toHaveLength(2);
    expect(
      (
        h.db.prepare("SELECT COUNT(*) AS n FROM order_messages").get() as {
          n: number;
        }
      ).n,
    ).toBe(1);
    expect(minGap(h.calls)).toBeGreaterThanOrEqual(GAP_MS);
  });

  it("永久失败：记 failed，不重试，合单留档；定稿也不再找它", async () => {
    const h = harness(A0 - 10);
    h.tg.sendErrors.push(
      new TelegramPermanentError(
        "telegram send failed even after plain-text downgrade",
      ),
    );
    await h.run(A_FEED, A0 - 10, A0 + 400);
    expect(h.sends()).toHaveLength(1);
    expect(h.edits()).toHaveLength(0);
    expect(pushStates(h.db, "open")).toEqual(["failed"]);
    expect(pushStates(h.db, "final")).toEqual(["sent"]);
    const o = h.db.prepare("SELECT fills, state FROM orders").get() as {
      fills: number;
      state: string;
    };
    expect(o).toEqual({ fills: 4, state: "closed" });
  });

  it("链上末笔成交已经过去 30 分钟的首发不再发", async () => {
    const h = harness(A0 - 10);
    h.tg.sendErrors.push(new Error("network down"));
    await h.round(A_FEED, A0 + 6);
    // 之后半个多小时 Telegram 都没调到（这里直接跳过去）。
    await h.round(A_FEED, A0 + 6 + 31 * 60);
    expect(pushStates(h.db, "open")).toEqual(["failed"]);
    expect(h.sends()).toHaveLength(1);
    expect(h.results[1].expired).toBeGreaterThanOrEqual(1);
  });
});

describe("验收 5 · 每轮预算", () => {
  it("一轮 20 张新合单：15 条首发加一条折叠汇总，被折叠的记 folded", async () => {
    const T = 1_800_400_000;
    const feed = Array.from({ length: 20 }, (_, i) =>
      trade({ n: i, wallet: 100 + i, ts: T, usd: 20_000 + i * 1_000 }),
    );
    const h = harness(T - 10);
    const r = await h.round(feed, T + 6);
    expect(r).toMatchObject({ sent: 15, folded: 5 });
    const sends = h.sends();
    expect(sends).toHaveLength(16);
    expect(sends[15].text).toBe(
      "📦 本轮另有 5 张合单 ≥$10,000，最大 $39,000（Market 119），明细已全部入库",
    );
    const states = pushStates(h.db, "open");
    expect(states.filter((s) => s === "sent")).toHaveLength(15);
    expect(states.filter((s) => s === "folded")).toHaveLength(5);
    expect(minGap(h.calls)).toBeGreaterThanOrEqual(GAP_MS);

    // 被折叠的合单不再发、也不编辑。
    await h.run(feed, T + 10, T + 400);
    expect(h.sends()).toHaveLength(16);
    expect(h.edits()).toHaveLength(0);
  });

  it("进行中的编辑每轮最多 5 条，同一条消息两次编辑至少隔 editMinGapSec", async () => {
    const T = 1_800_500_000;
    // 7 个钱包各开一张，之后每 4 秒每张进一笔。
    const feed: Trade[] = [];
    let n = 0;
    for (let w = 0; w < 7; w++) {
      for (let k = 0; k < 6; k++) {
        feed.push(
          trade({ n: n++, wallet: 200 + w, ts: T + k * 4, usd: 12_000 }),
        );
      }
    }
    const h = harness(T - 10);
    await h.round(feed, T + 6);
    expect(h.sends()).toHaveLength(7);
    const perRound: number[] = [];
    for (let now = T + 10; now <= T + 30; now += STEP) {
      const before = h.edits().length;
      await h.round(feed, now);
      perRound.push(h.edits().length - before);
    }
    // 发出后 10 秒内不改；第一次轮到时 7 条都落后，只改 5 条，剩下 2 条下一轮改。
    expect(perRound).toEqual([0, 0, 5, 2, 0, 5]);
    // 同一条消息相邻两次编辑的时刻（按轮）至少隔 10 秒。
    const byMsg = new Map<number, number[]>();
    for (const e of h.edits()) {
      const list = byMsg.get(e.messageId!) ?? [];
      list.push(Math.floor(e.at / 1000));
      byMsg.set(e.messageId!, list);
    }
    for (const list of byMsg.values()) {
      for (let i = 1; i < list.length; i++) {
        expect(list[i] - list[i - 1]).toBeGreaterThanOrEqual(10);
      }
    }
    expect(minGap(h.calls)).toBeGreaterThanOrEqual(GAP_MS);
  });
});

describe("验收 6 · 限速跨轮", () => {
  it("上一轮刚调过，下一轮的第一次调用等到 3.2 秒以后", async () => {
    const T = 1_800_600_000;
    const feed = [
      trade({ n: 1, wallet: 31, ts: T, usd: 15_000 }),
      trade({ n: 2, wallet: 32, ts: T + 2, usd: 15_000 }),
    ];
    const h = harness(T - 10);
    await h.round(feed, T + 6);
    const first = h.sends()[0].at;
    // 下一轮的时刻只比上一次调用晚 1 秒。
    await h.round(feed, T + 7);
    const sends = h.sends();
    expect(sends).toHaveLength(2);
    expect(sends[1].at - first).toBeGreaterThanOrEqual(GAP_MS);
  });
});

describe("全小单和推送开关", () => {
  it("全小单推送关着：全小单的首发压着不发，进来一笔过门槛的成交后当作首发发出", async () => {
    const T = 1_800_700_000;
    const feed = [
      trade({ n: 1, wallet: 41, ts: T, usd: 4_000 }),
      trade({ n: 2, wallet: 41, ts: T + 20, usd: 4_000 }),
      trade({ n: 3, wallet: 41, ts: T + 40, usd: 4_000 }),
      trade({ n: 4, wallet: 41, ts: T + 60, usd: 15_000 }),
    ];
    const h = harness(T - 10);
    await h.run(feed, T - 10, T + 58);
    expect(pushStates(h.db, "open")).toEqual(["held"]);
    expect(h.sends()).toHaveLength(0);
    await h.run(feed, T + 62, T + 70);
    expect(pushStates(h.db, "open")).toEqual(["sent"]);
    const lines = h.sends()[0].text.split("\n");
    expect(lines[0]).toBe("💰 🟢买入 <b>$27,000</b> · Yes 均价 50¢");
    expect(lines[2]).toBe("4 笔 · 1 分 · 进行中");
  });

  it("推送关着（影子运行）：投递什么都不调", async () => {
    const h = harness(A0 - 10, { config: { push: "off" } });
    await h.run(A_FEED, A0 - 10, A0 + 400);
    expect(h.calls).toHaveLength(0);
    expect(pushStates(h.db, "open")).toEqual([""]);
  });

  it("推送从开到关：正式链结束，已发出的消息改成已收单", async () => {
    const h = harness(A0 - 10);
    await h.run(A_FEED, A0 - 10, A0 + 34);
    expect(h.sends()).toHaveLength(1);
    h.setConfig({ push: "off" });
    await h.round(A_FEED, A0 + 38);
    const o = h.db.prepare("SELECT state, close_reason FROM orders").get() as {
      state: string;
      close_reason: string;
    };
    expect(o).toEqual({ state: "closed", close_reason: "switch" });
    const last = h.edits().at(-1)!;
    expect(last.text.split("\n")[2]).toBe("2 笔 · 同一秒 · 已收单");
    expect(pushStates(h.db, "final")).toEqual(["sent"]);
  });

  it("目标不再订阅大额：发不出去，也不编辑它的旧消息，也不进限速器", async () => {
    const h = harness(A0 - 10);
    await h.run(A_FEED, A0 - 10, A0 + 34);
    expect(h.sends()).toHaveLength(1);
    updateTarget(h.db, h.targetId, { kinds: { large: false } });
    const before = h.results.length;
    await h.run(A_FEED, A0 + 38, A0 + 400);
    expect(h.edits()).toHaveLength(0);
    expect(h.results.slice(before).every((r) => r.calls === 0)).toBe(true);
    // 一个收合单推送的目标都没有：定稿留着，等有了目标再说（收单 30 分钟后放弃）。
    expect(pushStates(h.db, "final")).toEqual([""]);
  });

  it("一个目标暂停：投递不再为它调用、不占限速；另一个照改；恢复后改到链此刻的样子", async () => {
    const h = harness(A0 - 10);
    const second = addTarget(h.db, {
      label: "第二个频道",
      botToken: "bot:test",
      chatId: "@second",
      kinds: { large: true },
      nowSec: 1,
    });
    await h.run(A_FEED, A0 - 10, A0 + 34);
    expect(h.sends().map((c) => c.chatId)).toEqual(["@whales", "@second"]);
    setPaused(h.db, second, true);
    await h.run(A_FEED, A0 + 38, A0 + 400);
    // 收单之后链还在跟进期里，暂停的目标上那条消息一直落后：再跑几轮，投递一次都不调。
    const before = h.results.length;
    await h.run(A_FEED, A0 + 404, A0 + 480);
    expect(h.results.slice(before).map((r) => r.calls)).toEqual(
      Array(h.results.length - before).fill(0),
    );
    const edits = h.edits();
    expect(edits.every((c) => c.chatId === "@whales")).toBe(true);
    expect(edits.at(-1)!.text.split("\n")[2]).toBe("4 笔 · 42 秒 · 已收单");
    expect(pushStates(h.db, "final")).toEqual(["sent"]);

    // 恢复：跟进期里落后的那条改一次，改到链此刻的样子。
    setPaused(h.db, second, false);
    await h.run(A_FEED, A0 + 484, A0 + 520);
    const resumed = h.edits().filter((c) => c.chatId === "@second");
    expect(resumed).toHaveLength(1);
    expect(resumed[0].text.split("\n")[2]).toBe("4 笔 · 42 秒 · 已收单");
  });

  it("没有收合单推送的目标：什么都不调，事件留着；有了目标之后，30 分钟内的首发照发", async () => {
    const h = harness(A0 - 10);
    updateTarget(h.db, h.targetId, { kinds: { large: false } });
    await h.run(A_FEED, A0 - 10, A0 + 400);
    expect(h.calls).toHaveLength(0);
    expect(pushStates(h.db, "open")).toEqual([""]);
    expect(pushStates(h.db, "final")).toEqual([""]);
    updateTarget(h.db, h.targetId, { kinds: { large: true } });
    await h.round(A_FEED, A0 + 404);
    // 链上末笔在 A0 + 42，还没过 30 分钟：首发照发，就是链此刻的样子；定稿没有要改的。
    const sends = h.sends();
    expect(sends).toHaveLength(1);
    expect(sends[0].text.split("\n")[2]).toBe("4 笔 · 42 秒 · 已收单");
    expect(h.edits()).toHaveLength(0);
    expect(pushStates(h.db, "open")).toEqual(["sent"]);
    expect(pushStates(h.db, "final")).toEqual(["sent"]);
  });
});

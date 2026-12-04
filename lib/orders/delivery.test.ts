import { describe, expect, it, vi } from "vitest";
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
import {
  DEFAULT_ORDER_ENGINE,
  orderPushLive,
  type OrderEngineConfig,
} from "./config";
import { OrderDelivery, type OrderDeliveryResult } from "./delivery";
import { OrderEngine } from "./engine";
import {
  CASE_EXPECTED,
  CASE_TAKER_FEED,
  DEC03_ENGINE_FEED,
} from "./fixtures/cases";
import { fakeTxHash, fakeWallet } from "./fixtures/dec03";
import type { Book } from "../orderBook";
import type { BookReader } from "./quotes";
import type { WalletLookup, WalletLookupQueueOptions } from "./walletLookups";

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
  /** 发送：回复的是哪条消息。 */
  replyTo?: number;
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
  side?: "BUY" | "SELL";
  /** 同一市场的对立结果（另一个代币，No）。 */
  other?: boolean;
}): Trade => {
  const price = o.price ?? 0.5;
  return {
    proxyWallet: fakeWallet(o.wallet),
    side: o.side ?? "BUY",
    asset: `${o.other ? 8 : 9}${o.wallet}`,
    conditionId: `0xc9${o.wallet}`,
    size: o.usd / price,
    price,
    timestamp: o.ts,
    title: `Market ${o.wallet}`,
    slug: `m-${o.wallet}`,
    eventSlug: `e-${o.wallet}`,
    outcome: o.other ? "No" : "Yes",
    outcomeIndex: o.other ? 1 : 0,
    transactionHash: fakeTxHash(9000 + o.n),
  };
};

interface HarnessOpts {
  config?: Partial<OrderEngineConfig>;
  getSmart?: (ws: string[]) => Record<string, { score: number }>;
  getMarketMeta?: (ids: string[]) => Promise<Record<string, MarketMeta>>;
  getAges?: (ws: string[]) => Promise<Record<string, number | null>>;
  publicUrl?: string;
  /** 现价段（S13）的盘口；没给就不读。 */
  getBook?: BookReader;
  quoteWaitMs?: number;
  quoteReads?: number;
  /** 名单外钱包的后台查询（S14）；没给就不查。 */
  lookupWalletStats?: WalletLookup;
  lookupOptions?: WalletLookupQueueOptions;
  budgets?: { opens?: number; finals?: number; edits?: number };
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
    /** 每次发送时调一下（P12：模拟发送期间别处把战绩写进 wallet_stats）。 */
    onSend: null as ((html: string) => void) | null,
  };
  const fake = {
    sender: async (
      creds: { chatId: string },
      html: string,
      o: { replyTo?: number },
    ): Promise<number | null> => {
      calls.push({
        at: clock.ms,
        kind: "send",
        chatId: creds.chatId,
        text: html,
        ...(o.replyTo != null ? { replyTo: o.replyTo } : {}),
      });
      tg.onSend?.(html);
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
    getBook: opts.getBook,
    quoteWaitMs: opts.quoteWaitMs,
    quoteReads: opts.quoteReads,
    lookupWalletStats: opts.lookupWalletStats,
    lookupOptions: opts.lookupOptions,
    budgets: opts.budgets,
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
    // 和 lib/orders/alertRound.ts 一样：配置里关掉引擎的那一轮停下、收掉正式链。
    if (config.enabled) {
      await engine.runRound({
        trades,
        conditions: DEFAULT_CONDITIONS,
        config,
        nowSec: now,
      });
    } else {
      engine.disable(now);
    }
    const r = await delivery.runRound({
      nowSec: now,
      walletLookups: orderPushLive(config),
      minUsd: DEFAULT_CONDITIONS.minUsd,
      editMinGapSec: config.editMinGapSec,
      quoteAfterSec: config.quoteAfterSec,
      staleRetention: config.staleRetention,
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

describe("验收 1 · 案例 A：一条首发，原地编辑到定稿，中间一条加码", () => {
  it("首发 $147,933（2 笔，进行中）；第 4 笔把累计带过下一档时回复一条加码；定稿 $259,307 · 4 笔 · 42 秒 · 已收单", async () => {
    const h = harness(A0 - 10);
    await h.run(A_FEED, A0 - 10, A0 + 400);
    const sends = h.sends();
    // P10 验收 2：4 秒一轮，首发之后只有一条加码，没有第三条通知。
    expect(sends).toHaveLength(2);
    expect(sends[0].text).toContain(
      `<b>$${CASE_EXPECTED.A.firstUsd.toLocaleString("en-US")}</b>`,
    );
    expect(sends[0].text.split("\n")[2]).toBe("2 笔 · 同一秒 · 进行中");
    expect(sends[0].replyTo).toBeUndefined();
    // 第 3 笔（$160,986）还不到再说一次的程度，只编辑；第 4 笔进来时（A0 + 50 那一轮）回复。
    expect(sends[1].replyTo).toBe(500);
    expect(sends[1].text.split("\n").slice(0, 4)).toEqual([
      "🐳 🟢加码 <b>+$111,374</b> · 累计 $259,307",
      "<b>Knicks vs. Bucks</b> · Knicks 均价 57¢",
      "4 笔 · 距首次提醒 44 秒",
      "投入 $259,307 → 若中净赚 $195,617（+75%）· 未计手续费",
    ]);
    // 回复的链接段不带 tx（那一刻有好几笔）。
    expect(sends[1].text).not.toContain(">tx<");

    const edits = h.edits();
    expect(edits.map((e) => e.text.split("\n")[2])).toEqual([
      "3 笔 · 30 秒 · 进行中",
      "4 笔 · 42 秒 · 进行中",
      "4 笔 · 42 秒 · 已收单",
    ]);
    const last = edits[edits.length - 1].text;
    expect(last.split("\n")[0]).toContain("<b>$259,307</b>");
    expect(last).not.toContain("成交于");
    // 改的都是首发那一条（回复发出后不改）。
    expect(new Set(edits.map((e) => e.messageId))).toEqual(new Set([500]));

    expect(pushStates(h.db, "open")).toEqual(["sent"]);
    expect(pushStates(h.db, "add")).toEqual(["sent"]);
    expect(pushStates(h.db, "final")).toEqual(["sent"]);
    const msgs = h.db
      .prepare(
        "SELECT m.role, m.message_id, m.rendered_rev AS r, c.rev AS rev, m.state FROM order_messages m JOIN order_chains c ON c.root_id = m.root_id ORDER BY m.id",
      )
      .all() as {
      role: string;
      message_id: string;
      r: number;
      rev: number;
      state: string;
    }[];
    expect(msgs.map((m) => [m.role, m.message_id, m.state])).toEqual([
      ["root", "500", "live"],
      ["reply", "501", "live"],
    ]);
    expect(msgs[0].r).toBe(msgs[0].rev);
    // 读者已知的金额：首发记 $147,933，加码把它带到 $259,307。
    const known = h.db.prepare("SELECT known_usd FROM order_chains").get() as {
      known_usd: number;
    };
    expect(Math.round(known.known_usd)).toBe(CASE_EXPECTED.A.usd);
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

  it("推送开着时关掉引擎（阶段 1 验收 F1）：正式链结束，已发出的消息改成已收单", async () => {
    const h = harness(A0 - 10);
    await h.run(A_FEED, A0 - 10, A0 + 34);
    expect(h.sends()).toHaveLength(1);
    h.setConfig({ enabled: false });
    await h.round(A_FEED, A0 + 38);
    const o = h.db.prepare("SELECT state, close_reason FROM orders").get() as {
      state: string;
      close_reason: string;
    };
    expect(o).toEqual({ state: "closed", close_reason: "switch" });
    const last = h.edits().at(-1)!;
    expect(last.text.split("\n")[2]).toBe("2 笔 · 同一秒 · 已收单");
    expect(pushStates(h.db, "final")).toEqual(["sent"]);
    // 之后关着的轮次：不再编辑。
    const calls = h.calls.length;
    await h.run(A_FEED, A0 + 42, A0 + 400);
    expect(h.calls).toHaveLength(calls);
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

// 跟进回复（拆单聚合 S12，开发文档 P10 的验收）。
const head3 = (text: string) => text.split("\n").slice(0, 3);
const chainRow = (db: DB, rootId: number) =>
  db
    .prepare(
      "SELECT known_usd, pending_add, exit_level, ended_reason, flip_root_id, flip_asset FROM order_chains WHERE root_id = ?",
    )
    .get(rootId) as {
    known_usd: number | null;
    pending_add: number;
    exit_level: number;
    ended_reason: string | null;
    flip_root_id: number | null;
    flip_asset: string | null;
  };

describe("P10 验收 1 · 案例 C：9,000 美元那一笔只编辑，26 分钟后回复加码", () => {
  it("首发 $58,500；第 3 次出手后回复「加码 +$152,640 · 累计 $211,140」，写明第 3 次出手", async () => {
    const W03 = fakeWallet(3);
    const feed = CASE_TAKER_FEED.filter((t) => t.proxyWallet === W03);
    const C0 = feed[0].timestamp;
    const h = harness(C0 - 10);
    await h.run(feed, C0 - 10, C0 + 1_700);
    const sends = h.sends();
    expect(sends).toHaveLength(2);
    expect(sends[0].text.split("\n")[0]).toContain("<b>$58,500</b>");
    // 9,000 美元那一笔（第 2 次出手）只改了根消息，没有通知。
    const edited = h.edits().map((e) => e.text.split("\n")[0]);
    expect(edited.some((l) => l.includes("<b>$67,500</b>"))).toBe(true);
    expect(sends[1].replyTo).toBe(500);
    const reply = head3(sends[1].text);
    expect(reply[0]).toBe("🐳 🟢加码 <b>+$152,640</b> · 累计 $211,140");
    expect(reply[1]).toMatch(/ 均价 75\.7¢$/);
    expect(reply[2]).toBe("第 3 次出手 · 距首次提醒 26 分钟");
    expect(pushStates(h.db, "add")).toEqual(["sent"]);
  });
});

describe("P10 验收 3 · 60 秒内连续三次跨档", () => {
  it("只发两条跟进：第一条立刻发，后两次跨档压到间隔到点，金额是那一刻的累计", async () => {
    const T = 1_800_800_000;
    const feed = [
      trade({ n: 1, wallet: 51, ts: T, usd: 20_000 }),
      trade({ n: 2, wallet: 51, ts: T + 10, usd: 10_000 }),
      trade({ n: 3, wallet: 51, ts: T + 20, usd: 35_000 }),
      trade({ n: 4, wallet: 51, ts: T + 30, usd: 60_000 }),
    ];
    const h = harness(T - 10);
    await h.run(feed, T - 10, T + 400);
    const sends = h.sends();
    expect(sends.map((c) => c.text.split("\n")[0])).toEqual([
      "💰 🟢买入 <b>$20,000</b> · Yes @ 50¢",
      "💰 🟢加码 <b>+$10,000</b> · 累计 $30,000",
      "🐳 🟢加码 <b>+$95,000</b> · 累计 $125,000",
    ]);
    expect(sends.slice(1).map((c) => c.replyTo)).toEqual([500, 500]);
    // 第一条加码在 T + 18 那一轮，第二条等满 60 秒（followMinGapSec），在 T + 78 那一轮。
    expect(sends.slice(1).map((c) => Math.floor(c.at / 1000) - T)).toEqual([
      18, 78,
    ]);
    expect(pushStates(h.db, "add")).toEqual(["sent", "sent"]);
  });
});

describe("P10 验收 4 · 撤退和清仓", () => {
  it("卖出 57% 回复撤退，到 90% 以上回复清仓、链结束；之后再买是新的首发", async () => {
    const T = 1_800_900_000;
    const W = 52;
    const feed = [
      // 同一秒的两笔：首发就是 $50,000 · 2 笔（多笔的根消息之后会改）。
      trade({ n: 1, wallet: W, ts: T, usd: 30_000 }),
      trade({ n: 2, wallet: W, ts: T, usd: 20_000 }),
      // 100,000 份里卖出 57,000 份（$34,200），之后再卖 34,000 份（$18,700），合计 91%。
      trade({
        n: 3,
        wallet: W,
        ts: T + 60,
        usd: 34_200,
        price: 0.6,
        side: "SELL",
      }),
      trade({
        n: 4,
        wallet: W,
        ts: T + 120,
        usd: 18_700,
        price: 0.55,
        side: "SELL",
      }),
      trade({ n: 5, wallet: W, ts: T + 300, usd: 25_000 }),
    ];
    const h = harness(T - 10);
    await h.run(feed, T - 10, T + 110);
    const sends = h.sends();
    expect(sends).toHaveLength(2);
    expect(sends[1].replyTo).toBe(500);
    expect(head3(sends[1].text)).toEqual([
      "🔴撤退 · 已卖出 <b>$34,200</b>，约占买入份额的 57%",
      "<b>Market 52</b> · Yes 卖出均价 60¢，买入均价 50¢",
      "距首次提醒 1 分钟",
    ]);
    // 根消息（多笔）改成带「已卖出 57%」的样子；买入的金额、笔数不变。
    const lastEdit = h.edits().at(-1)!.text;
    expect(lastEdit.split("\n")[0]).toContain("<b>$50,000</b>");
    expect(lastEdit).toContain("\n已卖出 57%");
    const root = (
      h.db.prepare("SELECT MIN(root_id) AS r FROM order_chains").get() as {
        r: number;
      }
    ).r;
    expect(chainRow(h.db, root)).toMatchObject({
      exit_level: 50,
      ended_reason: null,
    });

    await h.run(feed, T + 114, T + 200);
    const after = h.sends();
    expect(after).toHaveLength(3);
    expect(after[2].replyTo).toBe(500);
    expect(after[2].text.split("\n")[0]).toBe(
      "🔴清仓 · 已卖出 <b>$52,900</b>，约占买入份额的 91%",
    );
    expect(chainRow(h.db, root)).toMatchObject({
      exit_level: 90,
      ended_reason: "closed_out",
    });
    expect(
      h.db.prepare("SELECT DISTINCT state, close_reason FROM orders").all(),
    ).toEqual([{ state: "closed", close_reason: "closed_out" }]);
    // 根消息改成「已收单」。
    expect(h.edits().at(-1)!.text.split("\n")[2]).toMatch(/已收单$/);

    // 同一钱包再买：新的一条链，新的首发（不是回复）。
    await h.run(feed, T + 304, T + 320);
    const last = h.sends().at(-1)!;
    expect(h.sends()).toHaveLength(4);
    expect(last.replyTo).toBeUndefined();
    expect(last.text.split("\n")[0]).toBe(
      "💰 🟢买入 <b>$25,000</b> · Yes @ 50¢",
    );
    expect(pushStates(h.db, "open")).toEqual(["sent", "sent"]);
    expect(pushStates(h.db, "exit")).toEqual(["sent", "sent"]);
  });
});

describe("P10 验收 4 · 单笔的买入链", () => {
  it("卖出过半、到九成时根消息同样改，多一行「已卖出 N%」，其余和首发一样；没卖之前不改", async () => {
    const T = 1_800_950_000;
    const W = 54;
    const feed = [
      trade({ n: 11, wallet: W, ts: T, usd: 50_000 }),
      trade({
        n: 12,
        wallet: W,
        ts: T + 60,
        usd: 34_200,
        price: 0.6,
        side: "SELL",
      }),
      trade({
        n: 13,
        wallet: W,
        ts: T + 120,
        usd: 18_700,
        price: 0.55,
        side: "SELL",
      }),
    ];
    const h = harness(T - 10);
    await h.run(feed, T - 10, T + 50);
    expect(h.sends()).toHaveLength(1);
    const first = h.sends()[0].text;
    expect(first.split("\n")[0]).toBe("🐳 🟢买入 <b>$50,000</b> · Yes @ 50¢");
    // 单笔、没有卖出：和大额提醒逐字相同，收了单也不改。
    expect(h.edits()).toHaveLength(0);

    await h.run(feed, T + 54, T + 110);
    expect(h.sends().map((s) => s.replyTo)).toEqual([undefined, 500]);
    expect(h.edits()).toHaveLength(1);
    const e1 = h.edits()[0];
    expect(e1.messageId).toBe(500);
    expect(e1.text).toContain("\n已卖出 57%\n\n🔗");
    expect(e1.text.replace(/\n+已卖出 57%/, "")).toBe(first);

    await h.run(feed, T + 114, T + 200);
    expect(h.sends().map((s) => s.replyTo)).toEqual([undefined, 500, 500]);
    expect(h.edits()).toHaveLength(2);
    const e2 = h.edits()[1];
    expect(e2.messageId).toBe(500);
    expect(e2.text.replace(/\n+已卖出 91%/, "")).toBe(first);
    expect(chainRow(h.db, 1)).toMatchObject({ ended_reason: "closed_out" });
  });
});

describe("P10 验收 5 · 反手", () => {
  it("买入链活跃时在对立结果上触发新合单：新根消息回复在旧根消息下面，两条链互相指向", async () => {
    const T = 1_801_000_000;
    const W = 53;
    const feed = [
      trade({ n: 1, wallet: W, ts: T, usd: 50_000 }),
      trade({
        n: 2,
        wallet: W,
        ts: T + 60,
        usd: 40_000,
        price: 0.4,
        other: true,
      }),
    ];
    const h = harness(T - 10);
    await h.run(feed, T - 10, T + 120);
    const sends = h.sends();
    expect(sends).toHaveLength(2);
    expect(sends[1].replyTo).toBe(500);
    const lines = sends[1].text.split("\n");
    expect(lines.slice(0, 3)).toEqual([
      "💰 🟢反手买入 <b>$40,000</b> · No @ 40¢",
      "<b>Market 53</b>",
      "此前买入 Yes $50,000",
    ]);
    const roots = h.db
      .prepare("SELECT id, asset, flip_of FROM orders ORDER BY id")
      .all() as { id: number; asset: string; flip_of: number | null }[];
    expect(roots).toHaveLength(2);
    const [oldRoot, newRoot] = roots;
    expect(newRoot.flip_of).toBe(oldRoot.id);
    expect(chainRow(h.db, oldRoot.id)).toMatchObject({
      flip_root_id: newRoot.id,
      flip_asset: newRoot.asset,
    });
    expect(chainRow(h.db, newRoot.id)).toMatchObject({
      flip_asset: oldRoot.asset,
    });
    expect(pushStates(h.db, "flip")).toEqual(["sent"]);
    // 新链的根消息登记在新链名下，之后照常编辑。
    expect(
      h.db
        .prepare(
          "SELECT root_id, role, message_id FROM order_messages ORDER BY id",
        )
        .all(),
    ).toEqual([
      { root_id: oldRoot.id, role: "root", message_id: "500" },
      { root_id: newRoot.id, role: "root", message_id: "501" },
    ]);
  });
});

describe("P10 验收 7 · 回复瞬时失败", () => {
  it("读者已知的金额回到旧值，下一轮重新判定，只发出一条加码", async () => {
    const h = harness(A0 - 10);
    await h.run(A_FEED, A0 - 10, A0 + 46);
    expect(h.sends()).toHaveLength(1);
    const root = (
      h.db.prepare("SELECT root_id FROM order_chains").get() as {
        root_id: number;
      }
    ).root_id;
    // 第 4 笔进来的那一轮：加码判了、发送瞬时失败。
    h.tg.sendErrors.push(new Error("telegram sendMessage failed (status 502)"));
    await h.round(A_FEED, A0 + 50);
    expect(h.results.at(-1)!.error).toBeInstanceOf(Error);
    expect(pushStates(h.db, "add")).toEqual([""]);
    const reverted = chainRow(h.db, root);
    expect(Math.round(reverted.known_usd!)).toBe(CASE_EXPECTED.A.firstUsd);
    expect(reverted.pending_add).toBe(1);

    // 下一轮引擎重新判定：还是那一条事件（累计没变，照原样），这一次发出去。
    await h.round(A_FEED, A0 + 54);
    expect(pushStates(h.db, "add")).toEqual(["sent"]);
    const ev = h.db
      .prepare(
        "SELECT created_at, known_before FROM order_events WHERE kind = 'add'",
      )
      .get() as { created_at: number; known_before: number };
    expect(ev.created_at).toBe(A0 + 50);
    expect(Math.round(ev.known_before)).toBe(CASE_EXPECTED.A.firstUsd);
    const replies = h.sends().filter((c) => c.text.includes("加码"));
    // 两次尝试（第一次失败），读者只收到一条。
    expect(replies).toHaveLength(2);
    expect(replies[1].text.split("\n")[0]).toBe(
      "🐳 🟢加码 <b>+$111,374</b> · 累计 $259,307",
    );
    expect(
      (
        h.db
          .prepare(
            "SELECT COUNT(*) AS n FROM order_messages WHERE role = 'reply'",
          )
          .get() as { n: number }
      ).n,
    ).toBe(1);
    const after = chainRow(h.db, root);
    expect(Math.round(after.known_usd!)).toBe(CASE_EXPECTED.A.usd);
    expect(after.pending_add).toBe(0);
    await h.run(A_FEED, A0 + 58, A0 + 400);
    expect(h.sends().filter((c) => c.text.includes("加码"))).toHaveLength(2);
  });

  it("首发晚发（判定之后才发出去）：根消息上已经是那之后的累计，加码不再单发", async () => {
    const h = harness(A0 - 10);
    // 首发一直发不出去，直到第 4 笔进来、加码判过之后。
    for (let i = 0; i < 12; i++) {
      h.tg.sendErrors.push(new Error("network down"));
    }
    await h.run(A_FEED, A0 - 10, A0 + 50);
    expect(pushStates(h.db, "open")).toEqual([""]);
    expect(pushStates(h.db, "add")).toEqual([""]);
    await h.run(A_FEED, A0 + 54, A0 + 400);
    expect(pushStates(h.db, "open")).toEqual(["sent"]);
    expect(pushStates(h.db, "add")).toEqual(["folded"]);
    const delivered = h
      .sends()
      .filter((c, i, all) => all.findIndex((x) => x.text === c.text) === i);
    expect(delivered.at(-1)!.text.split("\n")[0]).toContain("<b>$259,307</b>");
    expect(h.sends().some((c) => c.text.includes("加码"))).toBe(false);
  });
});

describe("P10 验收 8 · 整份夹具，推送开着、真的投递", () => {
  it("读者收到的通知（发出去的首发和加码）写到的金额覆盖账本的 95.8%，和影子期的读数、P4 的回放一致", async () => {
    const first = DEC03_ENGINE_FEED[0].timestamp;
    const last = DEC03_ENGINE_FEED[DEC03_ENGINE_FEED.length - 1].timestamp;
    const h = harness(first - 10);
    await h.run(DEC03_ENGINE_FEED, first - 10, last + 300);
    const told = h.db
      .prepare(
        `SELECT SUM(m) AS usd FROM (
           SELECT MAX(anchored_usd) AS m FROM order_events
            WHERE kind IN ('open', 'flip', 'add') AND push_state = 'sent' GROUP BY root_id)`,
      )
      .get() as { usd: number };
    const ledger = h.db
      .prepare(
        `SELECT SUM(json_extract(payload, '$.size') * json_extract(payload, '$.price')) AS usd
           FROM alerts WHERE type IN ('large', 'smart')`,
      )
      .get() as { usd: number };
    expect(told.usd / ledger.usd).toBeCloseTo(0.958, 3);
    expect(pushStates(h.db, "open").every((s) => s === "sent")).toBe(true);
    expect(pushStates(h.db, "add").every((s) => s === "sent")).toBe(true);
    // 发出去的条数：每条首发一条，每条加码一条（回复在根消息下面）。
    const replies = h.sends().filter((c) => c.replyTo != null);
    expect(replies).toHaveLength(pushStates(h.db, "add").length);
    expect(h.sends()).toHaveLength(
      pushStates(h.db, "open").length + replies.length,
    );
    expect(minGap(h.calls)).toBeGreaterThanOrEqual(GAP_MS);
  });
});

// 现价段（拆单聚合 S13）：假盘口按代币给簿，记下每次读取（代币、假时钟的时刻）。
interface BookCall {
  asset: string;
  atMs: number;
}

function fakeBooks(
  clock: { ms: number } | null,
  books: Record<string, Book | "hang"> = {},
  fallback: Book = {
    asks: [{ price: 0.52, size: 100_000 }],
    bids: [{ price: 0.49, size: 100_000 }],
  },
) {
  const calls: BookCall[] = [];
  const holder = { clock };
  const getBook: BookReader = async (asset) => {
    calls.push({ asset, atMs: holder.clock?.ms ?? 0 });
    const b = books[asset] ?? fallback;
    if (b === "hang") return new Promise<Book | null>(() => {});
    return b;
  };
  return { calls, getBook, holder };
}

const quoteRows = (db: DB) =>
  db
    .prepare(
      `SELECT root_id, event_id, kind, status, at, last_fill_ts, vwap, best_ask, best_bid, ask_100,
              retention, stale
         FROM order_quotes ORDER BY id`,
    )
    .all() as {
    root_id: number;
    event_id: number;
    kind: string;
    status: string;
    at: number;
    last_fill_ts: number;
    vwap: number | null;
    best_ask: number | null;
    best_bid: number | null;
    ask_100: number | null;
    retention: number | null;
    stale: number;
  }[];

const eventId = (db: DB, kind: string, rootId?: number) =>
  (
    db
      .prepare(
        `SELECT id FROM order_events WHERE kind = ? ${rootId == null ? "" : "AND root_id = ?"} ORDER BY id LIMIT 1`,
      )
      .get(...(rootId == null ? [kind] : [kind, rootId])) as { id: number }
  ).id;

const Q0 = 1_801_200_000;
const eventIds = (db: DB, kind: string) =>
  (
    db
      .prepare("SELECT id FROM order_events WHERE kind = ? ORDER BY id")
      .all(kind) as { id: number }[]
  ).map((r) => r.id);

describe("P11 验收 2 · 首发离成交不超过 60 秒", () => {
  it("消息没有现价段；发完之后在后台读一次，order_quotes 多一行 post 读数", async () => {
    const books = fakeBooks(null);
    const h = harness(Q0 - 10, { getBook: books.getBook });
    books.holder.clock = h.clock;
    const feed = [trade({ n: 1, wallet: 60, ts: Q0, usd: 50_000 })];
    await h.run(feed, Q0 - 10, Q0 + 30);
    const sends = h.sends();
    expect(sends).toHaveLength(1);
    expect(sends[0].text).not.toContain("现价");
    expect(sends[0].text).not.toContain("成交于");
    // 后台那一次在发完之后（同一轮的最后）。
    expect(books.calls).toEqual([{ asset: "960", atMs: expect.any(Number) }]);
    expect(books.calls[0].atMs).toBeGreaterThanOrEqual(sends[0].at);
    expect(quoteRows(h.db)).toEqual([
      {
        root_id: 1,
        event_id: eventId(h.db, "open"),
        kind: "post",
        status: "ok",
        at: Q0 + 6,
        last_fill_ts: Q0,
        vwap: 0.5,
        best_ask: 0.52,
        best_bid: 0.49,
        ask_100: 0.52,
        retention: expect.closeTo(0.48 / 0.52 / 1, 9),
        stale: 0,
      },
    ]);
    expect(h.results.reduce((n, r) => n + r.quotes, 0)).toBe(1);
  });

  it("没给盘口读取：不读、不记，消息和改动前一样", async () => {
    const h = harness(Q0 - 10);
    const feed = [trade({ n: 2, wallet: 61, ts: Q0, usd: 50_000 })];
    await h.round(feed, Q0 + 70);
    expect(h.sends()[0].text).toContain("成交于 1 分钟前");
    expect(h.sends()[0].text).not.toContain("现价");
    expect(quoteRows(h.db)).toEqual([]);
  });
});

describe("P11 验收 3 · 盘口 1.5 秒内没有返回", () => {
  it("消息照发，不带价格行（「成交于」照旧）；读数行的价格列是空值", async () => {
    const books = fakeBooks(null, { "962": "hang" });
    const h = harness(Q0 - 10, { getBook: books.getBook });
    const feed = [trade({ n: 3, wallet: 62, ts: Q0, usd: 50_000 })];
    const started = Date.now();
    await h.round(feed, Q0 + 70);
    const waited = Date.now() - started;
    expect(waited).toBeGreaterThanOrEqual(1_400);
    expect(waited).toBeLessThan(4_000);
    const sends = h.sends();
    expect(sends).toHaveLength(1);
    expect(sends[0].text).toContain("成交于 1 分钟前");
    expect(sends[0].text).not.toContain("现价");
    expect(books.calls).toHaveLength(1);
    expect(quoteRows(h.db)).toEqual([
      expect.objectContaining({
        kind: "post",
        status: "timeout",
        best_ask: null,
        best_bid: null,
        ask_100: null,
        retention: null,
        stale: 0,
      }),
    ]);
  });
});

describe("P11 验收 4 · 一轮最多读 8 次，同一代币 30 秒内只读一次", () => {
  it("10 条晚到的首发：前 8 条发之前读，后 2 条照发不带价格行、排着；下一轮在后台补读", async () => {
    const books = fakeBooks(null);
    const h = harness(Q0 - 10, { getBook: books.getBook });
    books.holder.clock = h.clock;
    const feed = Array.from({ length: 10 }, (_, i) =>
      trade({ n: 10 + i, wallet: 63 + i, ts: Q0 + i, usd: 50_000 }),
    );
    await h.round(feed, Q0 + 75);
    const sends = h.sends();
    expect(sends).toHaveLength(10);
    expect(sends.filter((c) => c.text.includes("现价 52¢"))).toHaveLength(8);
    expect(sends.every((c) => /成交于 \d 分钟前/.test(c.text))).toBe(true);
    expect(books.calls).toHaveLength(8);
    expect(h.results[0].quotes).toBe(8);
    const after1 = quoteRows(h.db);
    expect(after1.map((r) => r.status)).toEqual([
      ...Array(8).fill("ok"),
      "pending",
      "pending",
    ]);
    await h.round(feed, Q0 + 79);
    expect(books.calls).toHaveLength(10);
    expect(h.results[1].quotes).toBe(2);
    expect(quoteRows(h.db).every((r) => r.status === "ok")).toBe(true);
  });

  it("两个钱包买同一个代币、同一轮晚到：只读一次，两行 post 是同一次读数", async () => {
    const books = fakeBooks(null);
    const h = harness(Q0 - 10, { getBook: books.getBook });
    const same = (n: number, wallet: number): Trade => ({
      ...trade({ n, wallet, ts: Q0, usd: 50_000 }),
      asset: "777",
    });
    await h.round([same(30, 80), same(31, 81)], Q0 + 70);
    expect(h.sends()).toHaveLength(2);
    expect(h.sends().every((c) => c.text.includes("现价 52¢"))).toBe(true);
    expect(books.calls.map((c) => c.asset)).toEqual(["777"]);
    const rows = quoteRows(h.db);
    expect(rows).toHaveLength(2);
    expect(rows[1].at).toBe(rows[0].at);
  });
});

describe("P11 验收 5 · 保留率低于 0.5", () => {
  it("消息带「已跑远」，合单照常入库，逐笔规则照常记账", async () => {
    const books = fakeBooks(null, {
      "982": {
        asks: [{ price: 0.8, size: 100_000 }],
        bids: [{ price: 0.78, size: 100_000 }],
      },
    });
    const h = harness(Q0 - 10, { getBook: books.getBook });
    const feed = [trade({ n: 40, wallet: 82, ts: Q0, usd: 50_000 })];
    await h.round(feed, Q0 + 70);
    const text = h.sends()[0].text;
    expect(text.split("\n\n")[1].split("\n")).toEqual([
      "成交于 1 分钟前",
      "现价 80¢ · 比其均价贵 30¢ · 回报保留 25% · 已跑远",
      "现在跟 $100 → 若中净赚 $25 · 未计手续费",
    ]);
    expect(
      h.db
        .prepare("SELECT role, usd, fills FROM orders WHERE wallet = ?")
        .all(fakeWallet(82)),
    ).toEqual([{ role: "root", usd: 50_000, fills: 1 }]);
    expect(
      (h.db.prepare("SELECT COUNT(*) AS n FROM alerts").get() as { n: number })
        .n,
    ).toBe(1);
    expect(quoteRows(h.db)[0]).toMatchObject({
      kind: "post",
      status: "ok",
      best_ask: 0.8,
      retention: expect.closeTo(0.25, 9),
      stale: 1,
    });
  });
});

describe("P11 · 定稿和回复", () => {
  it("案例 A：首发、加码回复不读；收单时定稿编辑之前读一次，带价格行（编辑不带「成交于」）", async () => {
    const books = fakeBooks(null, {
      [A_FEED[0].asset]: {
        asks: [{ price: 0.59, size: 100_000 }],
        bids: [{ price: 0.56, size: 100_000 }],
      },
    });
    const h = harness(A0 - 10, { getBook: books.getBook });
    await h.run(A_FEED, A0 - 10, A0 + 400);
    const sends = h.sends();
    expect(sends).toHaveLength(2);
    expect(sends.some((c) => c.text.includes("现价"))).toBe(false);
    const edits = h.edits();
    const last = edits[edits.length - 1].text;
    expect(last.split("\n")[2]).toBe("4 笔 · 42 秒 · 已收单");
    expect(last).not.toContain("成交于");
    expect(last).toContain(
      "现价 59¢ · 比其均价贵 2¢ · 回报保留 92%\n现在跟 $100 → 若中净赚 $69 · 未计手续费",
    );
    // 进行中的编辑离末笔成交都不到 60 秒，不带价格行。
    expect(edits.slice(0, -1).some((e) => e.text.includes("现价"))).toBe(false);
    // 读了两次：首发之后的后台读数和定稿之前那一次。
    expect(books.calls).toHaveLength(2);
    expect(quoteRows(h.db).map((r) => [r.kind, r.status])).toEqual([
      ["post", "ok"],
      ["final", "ok"],
    ]);
    const final = quoteRows(h.db)[1];
    expect(final.event_id).toBe(eventId(h.db, "final"));
    expect(final.last_fill_ts).toBe(A0 + 42);
    expect(final.vwap).toBeCloseTo(0.57, 9);
  });

  const W = 84;
  const buyThenSell = (sellTs: number) => [
    trade({ n: 50, wallet: W, ts: Q0, usd: 50_000 }),
    trade({
      n: 51,
      wallet: W,
      ts: sellTs,
      usd: 34_200,
      price: 0.6,
      side: "SELL",
    }),
  ];

  it("撤退回复离那笔卖出超过 60 秒：发之前读，按卖出均价比买一价；根消息的编辑用上这次读数", async () => {
    const books = fakeBooks(null, {
      [`9${W}`]: {
        asks: [{ price: 0.57, size: 100_000 }],
        bids: [{ price: 0.55, size: 100_000 }],
      },
    });
    const h = harness(Q0 - 10, { getBook: books.getBook });
    const feed = buyThenSell(Q0 + 300);
    // 卖出那一笔晚到：+370 秒那一轮才看得到。
    await h.run(feed.slice(0, 1), Q0 - 10, Q0 + 366);
    await h.round(feed, Q0 + 370);
    const reply = h.sends().find((c) => c.replyTo != null)!;
    expect(reply.text.split("\n")[0]).toBe(
      "🔴撤退 · 已卖出 <b>$34,200</b>，约占买入份额的 57%",
    );
    expect(reply.text.split("\n\n")[1].split("\n")).toEqual([
      "成交于 1 分钟前",
      "现价 55¢ · 比其卖出均价低 5¢",
    ]);
    const rootEdit = h.edits()[h.edits().length - 1].text;
    expect(rootEdit).toContain("已卖出 57%");
    expect(rootEdit).toContain("现价 57¢ · 比其均价贵 7¢ · 回报保留 75%");
    expect(rootEdit).not.toContain("成交于");
    // 首发之后后台一次，回复之前一次；根消息的编辑复用回复那一次。
    expect(books.calls).toHaveLength(2);
    const follow = quoteRows(h.db)[1];
    expect(follow).toMatchObject({
      kind: "follow",
      status: "ok",
      event_id: eventId(h.db, "exit"),
      last_fill_ts: Q0 + 300,
      best_bid: 0.55,
      retention: null,
      stale: 0,
    });
    expect(follow.vwap).toBeCloseTo(0.6, 9);
  });

  it("回复离成交不到 60 秒不读；进行中的编辑也不读，没有 30 秒内的读数就不带价格行", async () => {
    const books = fakeBooks(null);
    const h = harness(Q0 - 10, { getBook: books.getBook });
    await h.run(buyThenSell(Q0 + 300), Q0 - 10, Q0 + 320);
    const reply = h.sends().find((c) => c.replyTo != null)!;
    expect(reply.text).not.toContain("现价");
    const rootEdit = h.edits()[h.edits().length - 1].text;
    expect(rootEdit).toContain("已卖出 57%");
    expect(rootEdit).not.toContain("现价");
    expect(books.calls).toHaveLength(1);
    expect(quoteRows(h.db).map((r) => r.kind)).toEqual(["post"]);
  });

  it("后台读数一直轮不到（预算是 0）：5 分钟后放弃，记 expired；消息不受影响", async () => {
    const books = fakeBooks(null);
    const h = harness(Q0 - 10, { getBook: books.getBook, quoteReads: 0 });
    const feed = [trade({ n: 60, wallet: 85, ts: Q0, usd: 50_000 })];
    await h.run(feed, Q0 - 10, Q0 + 200);
    expect(quoteRows(h.db).map((r) => r.status)).toEqual(["pending"]);
    await h.run(feed, Q0 + 204, Q0 + 320);
    expect(quoteRows(h.db).map((r) => r.status)).toEqual(["expired"]);
    expect(books.calls).toHaveLength(0);
    expect(h.sends()).toHaveLength(1);
  });
});

// 第一次读给这本簿，之后一直不回（读数超时）。
function bookThenHang(book: Book) {
  const calls: string[] = [];
  const getBook: BookReader = async (asset) => {
    calls.push(asset);
    if (calls.length === 1) return book;
    return new Promise<Book | null>(() => {});
  };
  return { calls, getBook };
}

describe("P11 验收第一轮", () => {
  it("F2 · 一轮里先发了几条（约 20 秒），之后的定稿编辑按读的那一刻记读数时刻", async () => {
    const books = fakeBooks(null);
    const h = harness(Q0 - 10, { getBook: books.getBook });
    books.holder.clock = h.clock;
    // 一张两笔的合单（Q0、Q0+5），4 秒一轮跑着；收单（末笔之后 120 秒加 15 秒的余量）那一轮，另有
    // 7 条晚到的首发先发。
    const chain = [
      trade({ n: 70, wallet: 90, ts: Q0, usd: 20_000 }),
      trade({ n: 71, wallet: 90, ts: Q0 + 5, usd: 20_000 }),
    ];
    await h.run(chain, Q0 - 10, Q0 + 138);
    expect(eventIds(h.db, "final")).toEqual([]);
    const late = Array.from({ length: 7 }, (_, i) =>
      trade({ n: 80 + i, wallet: 91 + i, ts: Q0 + 60, usd: 50_000 }),
    );
    const R = Q0 + 142;
    await h.round([...chain, ...late], R);
    const sendsInR = h.sends().filter((c) => c.at >= R * 1000);
    expect(sendsInR).toHaveLength(7);
    expect(sendsInR.every((c) => c.text.includes("现价 52¢"))).toBe(true);
    const final = quoteRows(h.db).find((r) => r.kind === "final")!;
    expect(final).toMatchObject({ root_id: 1, status: "ok" });
    const lastRead = books.calls[books.calls.length - 1];
    expect(lastRead.asset).toBe("990");
    // 读的那一刻在 7 条发送之后，比这一轮开始晚了将近 20 秒。
    expect(lastRead.atMs).toBeGreaterThan((R + 18) * 1000);
    expect(final.at).toBe(Math.floor(lastRead.atMs / 1000));
    const lastEdit = h.edits()[h.edits().length - 1];
    expect(lastEdit.text).toContain("已收单");
    expect(lastEdit.text).toContain("现价 52¢ · 比其均价贵 2¢ · 回报保留 92%");
  });

  it("F3 · 后台读数也最多等 1.5 秒：盘口一直不回，这一轮在 1.5 秒左右结束，post 行记 timeout", async () => {
    const books = fakeBooks(null, { "999": "hang" });
    const h = harness(Q0 - 10, { getBook: books.getBook });
    const feed = [trade({ n: 90, wallet: 99, ts: Q0, usd: 50_000 })];
    const started = Date.now();
    await h.round(feed, Q0 + 6);
    const waited = Date.now() - started;
    expect(h.sends()).toHaveLength(1);
    expect(h.sends()[0].text).not.toContain("现价");
    expect(books.calls).toHaveLength(1);
    expect(waited).toBeGreaterThanOrEqual(1_400);
    expect(waited).toBeLessThan(3_000);
    expect(quoteRows(h.db)).toEqual([
      expect.objectContaining({
        kind: "post",
        status: "timeout",
        best_ask: null,
        best_bid: null,
        retention: null,
      }),
    ]);
  }, 15_000);

  it("F4 · 撤退回复读盘口超时：照发，不带现价段（也没有「成交于」）；follow 行记 timeout，价格列空着", async () => {
    const W = 98;
    const books = bookThenHang({
      asks: [{ price: 0.57, size: 100_000 }],
      bids: [{ price: 0.55, size: 100_000 }],
    });
    const h = harness(Q0 - 10, { getBook: books.getBook });
    const feed = [
      trade({ n: 100, wallet: W, ts: Q0, usd: 50_000 }),
      trade({
        n: 101,
        wallet: W,
        ts: Q0 + 300,
        usd: 34_200,
        price: 0.6,
        side: "SELL",
      }),
    ];
    await h.run(feed.slice(0, 1), Q0 - 10, Q0 + 366);
    await h.round(feed, Q0 + 370);
    const reply = h.sends().find((c) => c.replyTo != null)!;
    expect(reply.text.split("\n")[0]).toBe(
      "🔴撤退 · 已卖出 <b>$34,200</b>，约占买入份额的 57%",
    );
    expect(reply.text).not.toContain("现价");
    expect(reply.text).not.toContain("成交于");
    expect(books.calls).toEqual([`9${W}`, `9${W}`]);
    expect(quoteRows(h.db).map((r) => [r.kind, r.status])).toEqual([
      ["post", "ok"],
      ["follow", "timeout"],
    ]);
    expect(quoteRows(h.db)[1]).toMatchObject({
      best_ask: null,
      best_bid: null,
      ask_100: null,
      retention: null,
      stale: 0,
    });
  }, 15_000);

  it("F4 · 定稿编辑读盘口超时：照常改到已收单，不带价格行；final 行记 timeout，价格列空着", async () => {
    const books = bookThenHang({
      asks: [{ price: 0.59, size: 100_000 }],
      bids: [{ price: 0.56, size: 100_000 }],
    });
    const h = harness(A0 - 10, { getBook: books.getBook });
    await h.run(A_FEED, A0 - 10, A0 + 400);
    const edits = h.edits();
    const last = edits[edits.length - 1].text;
    expect(last.split("\n")[2]).toBe("4 笔 · 42 秒 · 已收单");
    expect(last).not.toContain("现价");
    expect(books.calls).toHaveLength(2);
    expect(quoteRows(h.db).map((r) => [r.kind, r.status])).toEqual([
      ["post", "ok"],
      ["final", "timeout"],
    ]);
    expect(quoteRows(h.db)[1]).toMatchObject({
      best_ask: null,
      best_bid: null,
      ask_100: null,
      retention: null,
    });
  }, 15_000);
});

// 名单外钱包的后台查询（S14）的假 getWalletStats：查到就往 wallet_stats 写一行（同 getWalletStats），
// 记下每次查的钱包和那一刻的时钟。"hold" 的先挂着，release 之后才写、才回来。
type StatsAnswer =
  | {
      win_rate: number | null;
      settled_count: number;
      truncated?: number;
      markets_traded?: number | null;
      realized_pnl?: number | null;
    }
  | "none"
  | "throw"
  | "hold";

function fakeStats(answers: Record<string, StatsAnswer>) {
  const box: { db?: DB; clock?: { ms: number } } = {};
  const calls: { wallet: string; atMs: number }[] = [];
  const held = new Map<string, () => void>();
  const write = (w: string, a: Exclude<StatsAnswer, string>) =>
    box
      .db!.prepare(
        "INSERT OR REPLACE INTO wallet_stats (wallet, win_rate, settled_count, truncated, markets_traded, realized_pnl, fetched_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      )
      .run(
        w,
        a.win_rate,
        a.settled_count,
        a.truncated ?? 0,
        a.markets_traded ?? null,
        a.realized_pnl ?? null,
        Math.floor((box.clock?.ms ?? 0) / 1000),
      );
  const lookup: WalletLookup = async (w) => {
    calls.push({ wallet: w, atMs: box.clock?.ms ?? 0 });
    const a = answers[w] ?? "none";
    if (a === "throw") throw new Error("data-api 503");
    if (a === "none") return false;
    if (a === "hold") {
      return new Promise<boolean>((resolve) => {
        held.set(w, () => {
          const later = answers[`${w}:later`];
          if (later && typeof later === "object") {
            write(w, later);
            resolve(true);
          } else resolve(false);
        });
      });
    }
    write(w, a);
    return true;
  };
  return {
    box,
    calls,
    lookup,
    release: (w: string) => held.get(w)?.(),
  };
}

const SPEC_ROW = {
  win_rate: 0.64,
  settled_count: 36,
  markets_traded: 40,
  realized_pnl: 32_700,
};
const SPEC_LINE = "钱包战绩 · 胜率 64%（36 场）· 盈 $32.7K";

describe("P12 验收（S14 名单外钱包的质量行）", () => {
  const P0 = 1_801_500_000;

  it("验收 1：库里已有战绩的名单外钱包，首发就带这一行，不去查", async () => {
    const w = fakeWallet(41);
    const stats = fakeStats({});
    const h = harness(P0 - 10, { lookupWalletStats: stats.lookup });
    stats.box.db = h.db;
    stats.box.clock = h.clock;
    h.db
      .prepare(
        "INSERT INTO wallet_stats (wallet, win_rate, settled_count, truncated, markets_traded, realized_pnl, fetched_at) VALUES (?, 0.64, 36, 0, 40, 32700, ?)",
      )
      .run(w.toLowerCase(), P0 - 3600);
    await h.run(
      [trade({ n: 1, wallet: 41, ts: P0, usd: 30_000 })],
      P0 - 10,
      P0 + 200,
    );
    expect(h.sends()).toHaveLength(1);
    expect(h.sends()[0].text.split("\n\n")[1]).toBe(SPEC_LINE);
    expect(stats.calls).toEqual([]);
    expect(h.edits()).toHaveLength(0);
  });

  it("验收 2：库里没有（单笔）：首发不带；发完后在后台查，查到后补一次静默编辑，之后不再改", async () => {
    const w = fakeWallet(42).toLowerCase();
    const stats = fakeStats({ [w]: SPEC_ROW });
    const h = harness(P0 - 10, { lookupWalletStats: stats.lookup });
    stats.box.db = h.db;
    stats.box.clock = h.clock;
    await h.run(
      [trade({ n: 2, wallet: 42, ts: P0, usd: 30_000 })],
      P0 - 10,
      P0 + 400,
    );
    const [open] = h.sends();
    expect(h.sends()).toHaveLength(1);
    expect(open.text).not.toContain("钱包战绩");
    // 首发那一轮的最后开始查（发送之后），只查一次。
    expect(stats.calls).toEqual([{ wallet: w, atMs: open.at }]);
    const edits = h.edits();
    expect(edits).toHaveLength(1);
    // 下一轮补上：资质段多了这一行，其余和首发逐字相同（单笔照样是逐笔提醒的排版）。
    expect(edits[0].at).toBe((P0 + 10) * 1000);
    const blocks = edits[0].text.split("\n\n");
    expect(blocks[1]).toBe(SPEC_LINE);
    expect([blocks[0], ...blocks.slice(2)].join("\n\n")).toBe(open.text);
    expect(h.results.map((r) => r.refreshed).reduce((a, b) => a + b)).toBe(1);
    expect(h.results.map((r) => r.lookups).reduce((a, b) => a + b)).toBe(1);
  });

  it("验收 2：库里没有（多笔、进行中）：查到后链的版本号加一，下一次编辑带上，定稿也带", async () => {
    const stats = fakeStats({ [W05.toLowerCase()]: SPEC_ROW });
    const h = harness(A0 - 10, { lookupWalletStats: stats.lookup });
    stats.box.db = h.db;
    stats.box.clock = h.clock;
    await h.run(A_FEED, A0 - 10, A0 + 400);
    const sends = h.sends();
    expect(sends[0].text).not.toContain("钱包战绩");
    expect(stats.calls).toHaveLength(1);
    const edits = h.edits();
    // 查到之后的每一次编辑都带这一行，最后一次是定稿。
    expect(edits.length).toBeGreaterThan(0);
    for (const e of edits) expect(e.text).toContain(SPEC_LINE);
    expect(edits[edits.length - 1].text.split("\n")[2]).toBe(
      "4 笔 · 42 秒 · 已收单",
    );
    // 第一次编辑就是版本号加一带来的那一次：首发之后隔够 editMinGapSec 的第一轮。
    expect(edits[0].at).toBe((A0 + 18) * 1000);
    expect(edits[0].text.split("\n")[2]).toBe("2 笔 · 同一秒 · 进行中");
    // 进行中的合单不补静默编辑。
    expect(h.results.every((r) => r.refreshed === 0)).toBe(true);
  });

  it("验收 2：已经收单的多笔合单：查到后补一次静默编辑，占用定稿编辑的预算", async () => {
    const W = W05.toLowerCase();
    const stats = fakeStats({ [W]: "hold", [`${W}:later`]: SPEC_ROW });
    const h = harness(A0 - 10, { lookupWalletStats: stats.lookup });
    stats.box.db = h.db;
    stats.box.clock = h.clock;
    await h.run(A_FEED, A0 - 10, A0 + 400);
    expect(pushStates(h.db, "final")).toEqual(["sent"]);
    const before = h.edits();
    expect(before[before.length - 1].text).not.toContain("钱包战绩");
    stats.release(W);
    await Promise.resolve();
    await h.run(A_FEED, A0 + 404, A0 + 440);
    const after = h.edits().slice(before.length);
    expect(after).toHaveLength(1);
    expect(after[0].text).toContain(SPEC_LINE);
    expect(after[0].text.split("\n")[2]).toBe("4 笔 · 42 秒 · 已收单");
    // 除了多出这一段（资质段原来是空的），和定稿逐字相同。
    expect(after[0].text.replace(`\n\n${SPEC_LINE}`, "")).toBe(
      before[before.length - 1].text,
    );
  });

  it.each([
    [1, "同一轮里定稿先改，静默编辑留到下一轮"],
    [5, "预算够的时候同一轮里都改"],
  ])("静默编辑和定稿共用每轮的定稿预算（%s 条）：%s", async (finals) => {
    const X = fakeWallet(43).toLowerCase();
    const stats = fakeStats({ [X]: "hold", [`${X}:later`]: SPEC_ROW });
    const h = harness(A0 - 10, {
      lookupWalletStats: stats.lookup,
      // 案例 A 的钱包在名单里（不查），另一个名单外的单笔钱包要查。
      getSmart: (ws) =>
        ws.includes(W05.toLowerCase())
          ? { [W05.toLowerCase()]: { score: 70 } }
          : {},
      budgets: { finals },
    });
    stats.box.db = h.db;
    stats.box.clock = h.clock;
    const feed = [...A_FEED, trade({ n: 3, wallet: 43, ts: A0, usd: 30_000 })];
    await h.run(feed, A0 - 10, A0 + 174);
    // 单笔的那张早就收单了（定型的根消息，定稿不改）；案例 A 还没收单。
    expect(pushStates(h.db, "final")).toEqual(["sent"]);
    stats.release(X);
    await Promise.resolve();
    await h.round(feed, A0 + 178);
    // 这一轮案例 A 收单，定稿先改。
    expect(pushStates(h.db, "final")).toEqual(["sent", "sent"]);
    const inRound = h.edits().filter((e) => e.at >= (A0 + 178) * 1000);
    expect(inRound[0].text.split("\n")[2]).toBe("4 笔 · 42 秒 · 已收单");
    if (finals === 1) {
      expect(inRound).toHaveLength(1);
      await h.round(feed, A0 + 182);
      const next = h.edits().filter((e) => e.at >= (A0 + 182) * 1000);
      expect(next).toHaveLength(1);
      expect(next[0].text).toContain(SPEC_LINE);
    } else {
      expect(inRound).toHaveLength(2);
      expect(inRound[1].text).toContain(SPEC_LINE);
    }
  });

  it("晚发的单笔首发（带现价段）：静默编辑和定稿一样先读盘口（30 秒内的复用），不带「成交于」，不记 order_quotes", async () => {
    const w = fakeWallet(50).toLowerCase();
    const stats = fakeStats({ [w]: SPEC_ROW });
    const books = fakeBooks(null);
    const h = harness(P0 - 10, {
      lookupWalletStats: stats.lookup,
      getBook: books.getBook,
    });
    books.holder.clock = h.clock;
    stats.box.db = h.db;
    stats.box.clock = h.clock;
    // 成交 90 秒后才进成交流：首发发之前读了盘口。
    const feed = [trade({ n: 10, wallet: 50, ts: P0, usd: 30_000 })];
    await h.run(feed, P0 + 90, P0 + 110);
    const [open] = h.sends();
    expect(open.text).toContain("成交于 2 分钟前\n现价 52¢ · 比其均价贵 2¢");
    expect(open.text).not.toContain("钱包战绩");
    const [edit] = h.edits();
    expect(h.edits()).toHaveLength(1);
    // 补的那一次：资质段多了这一行，现价段照旧（复用 30 秒内的读数），「成交于」去掉（编辑不带）。
    expect(edit.text).toBe(
      open.text.replace("\n\n成交于 2 分钟前\n", `\n\n${SPEC_LINE}\n\n`),
    );
    expect(books.calls).toHaveLength(1);
    expect(quoteRows(h.db).map((r) => r.kind)).toEqual(["post"]);
  });

  it("验收 3：同一时刻只查一个钱包：前一个没回来，后一个排着", async () => {
    const a = fakeWallet(44).toLowerCase();
    const b = fakeWallet(45).toLowerCase();
    const stats = fakeStats({
      [a]: "hold",
      [`${a}:later`]: SPEC_ROW,
      [b]: SPEC_ROW,
    });
    const h = harness(P0 - 10, { lookupWalletStats: stats.lookup });
    stats.box.db = h.db;
    stats.box.clock = h.clock;
    const feed = [
      trade({ n: 4, wallet: 44, ts: P0, usd: 30_000 }),
      trade({ n: 5, wallet: 45, ts: P0, usd: 30_000 }),
    ];
    await h.run(feed, P0 - 10, P0 + 30);
    expect(h.sends()).toHaveLength(2);
    expect(stats.calls.map((c) => c.wallet)).toEqual([a]);
    stats.release(a);
    await Promise.resolve();
    await h.run(feed, P0 + 34, P0 + 60);
    expect(stats.calls.map((c) => c.wallet)).toEqual([a, b]);
    // 两条单笔首发各补一次静默编辑。
    const edits = h.edits();
    expect(edits).toHaveLength(2);
    for (const e of edits) expect(e.text).toContain(SPEC_LINE);
  });

  it("验收 4：名单内的钱包不出现这一行、不查；做过 1,240 个市场的钱包出现做市嫌疑行", async () => {
    const listed = fakeWallet(46).toLowerCase();
    const mm = fakeWallet(47).toLowerCase();
    const stats = fakeStats({
      [mm]: {
        win_rate: null,
        settled_count: 0,
        markets_traded: 1240,
        realized_pnl: 1_234_567,
      },
    });
    const h = harness(P0 - 10, {
      lookupWalletStats: stats.lookup,
      getSmart: (ws) =>
        ws.includes(listed) ? { [listed]: { score: 75 } } : {},
    });
    stats.box.db = h.db;
    stats.box.clock = h.clock;
    h.db
      .prepare(
        "INSERT INTO wallet_stats (wallet, win_rate, settled_count, truncated, markets_traded, realized_pnl, fetched_at) VALUES (?, 0.64, 36, 0, 40, 32700, ?)",
      )
      .run(listed, P0);
    await h.run(
      [
        trade({ n: 6, wallet: 46, ts: P0, usd: 30_000 }),
        trade({ n: 7, wallet: 47, ts: P0, usd: 30_000 }),
      ],
      P0 - 10,
      P0 + 200,
    );
    const [listedSend, mmSend] = h.sends();
    expect(listedSend.text.split("\n\n")[1]).toBe(
      "🏆 聪明钱 75分 · 胜率64%（36 场）",
    );
    expect(listedSend.text).not.toContain("钱包战绩");
    expect(stats.calls.map((c) => c.wallet)).toEqual([mm]);
    const mmEdit = h.edits().find((e) => e.messageId === 501)!;
    expect(mmSend.text).not.toContain("疑似做市");
    expect(mmEdit.text.split("\n\n")[1]).toBe(
      "钱包战绩 · 盈 $1.2M\n做过 1,240 个市场，疑似做市",
    );
  });

  it("首发渲染以后、排队之前别处刚把这一行写上：不再查，下一轮补一次静默编辑", async () => {
    const w = fakeWallet(53).toLowerCase();
    const stats = fakeStats({ [w]: SPEC_ROW });
    const h = harness(P0 - 10, { lookupWalletStats: stats.lookup });
    stats.box.db = h.db;
    stats.box.clock = h.clock;
    // 首发已经排好版、正在发：钱包页这时查完，写进了 wallet_stats。
    h.tg.onSend = () => {
      h.db
        .prepare(
          "INSERT OR REPLACE INTO wallet_stats (wallet, win_rate, settled_count, truncated, markets_traded, realized_pnl, fetched_at) VALUES (?, 0.64, 36, 0, 40, 32700, ?)",
        )
        .run(w, Math.floor(h.clock.ms / 1000));
      h.tg.onSend = null;
    };
    await h.run(
      [trade({ n: 13, wallet: 53, ts: P0, usd: 30_000 })],
      P0 - 10,
      P0 + 200,
    );
    const [open] = h.sends();
    expect(open.text).not.toContain("钱包战绩");
    expect(stats.calls).toEqual([]);
    const edits = h.edits();
    expect(edits).toHaveLength(1);
    expect(edits[0].text.split("\n\n")[1]).toBe(SPEC_LINE);
    expect(h.results.map((r) => r.refreshed).reduce((a, b) => a + b)).toBe(1);
  });

  it("那一行过了 24 小时：首发照样带上；后台刷新缓存，不改消息", async () => {
    const w = fakeWallet(54).toLowerCase();
    const stats = fakeStats({
      [w]: {
        win_rate: 0.7,
        settled_count: 40,
        markets_traded: 45,
        realized_pnl: 40_100,
      },
    });
    const h = harness(P0 - 10, { lookupWalletStats: stats.lookup });
    stats.box.db = h.db;
    stats.box.clock = h.clock;
    h.db
      .prepare(
        "INSERT INTO wallet_stats (wallet, win_rate, settled_count, truncated, markets_traded, realized_pnl, fetched_at) VALUES (?, 0.64, 36, 0, 40, 32700, ?)",
      )
      .run(w, P0 - 90_000);
    await h.run(
      [trade({ n: 14, wallet: 54, ts: P0, usd: 30_000 })],
      P0 - 10,
      P0 + 200,
    );
    const [open] = h.sends();
    expect(open.text.split("\n\n")[1]).toBe(SPEC_LINE);
    expect(stats.calls.map((c) => c.wallet)).toEqual([w]);
    expect(h.edits()).toHaveLength(0);
    expect(h.results.map((r) => r.refreshed).reduce((a, b) => a + b)).toBe(0);
    // 缓存刷新了：之后的消息用新的这一行。
    const row = h.db
      .prepare(
        "SELECT win_rate, settled_count, fetched_at FROM wallet_stats WHERE wallet = ?",
      )
      .get(w) as {
      win_rate: number;
      settled_count: number;
      fetched_at: number;
    };
    expect(row).toMatchObject({ win_rate: 0.7, settled_count: 40 });
    expect(row.fetched_at).toBeGreaterThanOrEqual(P0);
  });

  it("那一行过了 24 小时、却写不出战绩行（做市钱包，不知道盈亏）：刷新以后写得出，补一次静默编辑", async () => {
    const w = fakeWallet(59).toLowerCase();
    const stats = fakeStats({
      [w]: {
        win_rate: null,
        settled_count: 0,
        markets_traded: 1_240,
        realized_pnl: 1_200_000,
      },
    });
    const h = harness(P0 - 10, { lookupWalletStats: stats.lookup });
    stats.box.db = h.db;
    stats.box.clock = h.clock;
    h.db
      .prepare(
        "INSERT INTO wallet_stats (wallet, win_rate, settled_count, truncated, markets_traded, realized_pnl, fetched_at) VALUES (?, NULL, 0, 0, 1240, NULL, ?)",
      )
      .run(w, P0 - 90_000);
    await h.run(
      [trade({ n: 19, wallet: 59, ts: P0, usd: 30_000 })],
      P0 - 10,
      P0 + 200,
    );
    const [open] = h.sends();
    expect(open.text.split("\n\n")[1]).toBe("做过 1,240 个市场，疑似做市");
    expect(stats.calls.map((c) => c.wallet)).toEqual([w]);
    const edits = h.edits();
    expect(edits).toHaveLength(1);
    expect(edits[0].text.split("\n\n")[1]).toBe(
      "钱包战绩 · 盈 $1.2M\n做过 1,240 个市场，疑似做市",
    );
    expect(h.results.map((r) => r.refreshed).reduce((a, b) => a + b)).toBe(1);
  });

  it("查到了却写不出这一行（截断、没有场数、不知道盈亏）：重新排版和消息上的一样，不改", async () => {
    const w = fakeWallet(55).toLowerCase();
    const stats = fakeStats({
      [w]: {
        win_rate: null,
        settled_count: 0,
        truncated: 1,
        markets_traded: 40,
        realized_pnl: null,
      },
    });
    const h = harness(P0 - 10, { lookupWalletStats: stats.lookup });
    stats.box.db = h.db;
    stats.box.clock = h.clock;
    // 晚 90 秒的单笔：首发带「成交于」，补编辑的话会把这一行去掉，所以看得出改没改。
    await h.run(
      [trade({ n: 15, wallet: 55, ts: P0, usd: 30_000 })],
      P0 + 90,
      P0 + 300,
    );
    expect(stats.calls.map((c) => c.wallet)).toEqual([w]);
    const [open] = h.sends();
    expect(open.text).toContain("成交于 2 分钟前");
    expect(h.edits()).toHaveLength(0);
    expect(h.results.map((r) => r.refreshed).reduce((a, b) => a + b)).toBe(0);
  });

  it("一轮发得多时，查询不等这一轮发完：每次等限速的时候看一次队列，前一个查完就开始下一个", async () => {
    const ws = [73, 74, 75, 76, 77, 78];
    const stats = fakeStats(
      Object.fromEntries(
        ws.map((n) => [fakeWallet(n).toLowerCase(), SPEC_ROW]),
      ),
    );
    const h = harness(P0 - 10, { lookupWalletStats: stats.lookup });
    stats.box.db = h.db;
    stats.box.clock = h.clock;
    await h.run(
      ws.map((n, i) => trade({ n: 23 + i, wallet: n, ts: P0, usd: 30_000 })),
      P0 - 10,
      P0 + 6,
    );
    const sends = h.sends();
    expect(sends).toHaveLength(6);
    // 六条首发隔 3.2 秒，发完要 16 秒。每条发出去就排上，等下一条的限速时开始查（假上游马上回来），最后
    // 一条在这一轮的最后：六个都在这一轮里开始，不是一轮一个。
    expect(new Set(stats.calls.map((c) => c.wallet))).toEqual(
      new Set(ws.map((n) => fakeWallet(n).toLowerCase())),
    );
    expect(stats.calls.map((c) => c.atMs)).toEqual(sends.map((s) => s.at));
    expect(h.results.map((r) => r.lookups)).toEqual([0, 0, 0, 0, 6]);
  });

  it("额度的窗口按查询真正开始的时刻算：查询在一轮的后半段才开始，窗口从那一刻起算，不从这一轮的走表算", async () => {
    const ws = [56, 57, 58, 68, 69];
    // 先发的两个钱包库里有新鲜的一行（首发带上，不查），要查的五个是这一轮的第 3 到第 7 条首发。
    const known = [66, 67];
    const stats = fakeStats(
      Object.fromEntries(
        ws.map((n) => [fakeWallet(n).toLowerCase(), SPEC_ROW]),
      ),
    );
    const h = harness(P0 - 10, {
      lookupWalletStats: stats.lookup,
      lookupOptions: { perWindow: 2, windowSec: 60 },
    });
    stats.box.db = h.db;
    stats.box.clock = h.clock;
    for (const n of known) {
      h.db
        .prepare(
          "INSERT INTO wallet_stats (wallet, win_rate, settled_count, truncated, markets_traded, realized_pnl, fetched_at) VALUES (?, 0.64, 36, 0, 40, 32700, ?)",
        )
        .run(fakeWallet(n).toLowerCase(), P0 - 3600);
    }
    await h.run(
      [
        ...known.map((n, i) =>
          trade({ n: 14 + i, wallet: n, ts: P0 - 1, usd: 30_000 }),
        ),
        ...ws.map((n, i) =>
          trade({ n: 16 + i, wallet: n, ts: P0, usd: 30_000 }),
        ),
      ],
      P0 - 10,
      P0 + 200,
    );
    const sends = h.sends();
    expect(sends).toHaveLength(7);
    for (const s of sends.slice(0, 2)) expect(s.text).toContain(SPEC_LINE);
    const at = stats.calls.map((c) => c.atMs);
    expect(at).toHaveLength(5);
    // 前两个在首发那一轮里、等限速的时候开始：比这一轮的走表晚 6.4 秒、9.6 秒。
    expect(at.slice(0, 2)).toEqual([sends[2].at, sends[3].at]);
    expect(at[0] - (P0 + 6) * 1000).toBe(6_400);
    // 每 60 秒最多开始两个，按真正开始的时刻算：隔一个的两次查询至少隔 60 秒（按这一轮的走表算，第三个
    // 会早 6.4 秒开始）。
    for (let i = 0; i + 2 < at.length; i++) {
      expect(at[i + 2] - at[i]).toBeGreaterThanOrEqual(60_000);
    }
  });

  it("关掉合单推送：排着的不再查，查着的回来以后不补编辑；再打开推送也不补", async () => {
    const wa = fakeWallet(71).toLowerCase();
    const wb = fakeWallet(72).toLowerCase();
    const stats = fakeStats({
      [wa]: "hold",
      [`${wa}:later`]: SPEC_ROW,
      [wb]: SPEC_ROW,
    });
    const h = harness(P0 - 10, { lookupWalletStats: stats.lookup });
    stats.box.db = h.db;
    stats.box.clock = h.clock;
    const feed = [
      trade({ n: 21, wallet: 71, ts: P0, usd: 30_000 }),
      trade({ n: 22, wallet: 72, ts: P0, usd: 30_000 }),
    ];
    await h.run(feed, P0 - 10, P0 + 22);
    expect(h.sends()).toHaveLength(2);
    // 第一个查着（挂起），第二个排着。
    expect(stats.calls.map((c) => c.wallet)).toEqual([wa]);
    h.setConfig({ push: "off" });
    await h.run(feed, P0 + 26, P0 + 62);
    stats.release(wa);
    await h.run(feed, P0 + 66, P0 + 122);
    h.setConfig({ push: "on" });
    await h.run(feed, P0 + 126, P0 + 400);
    expect(stats.calls.map((c) => c.wallet)).toEqual([wa]);
    expect(h.edits().filter((e) => e.text.includes("钱包战绩"))).toEqual([]);
    expect(h.results.map((r) => r.refreshed).reduce((a, b) => a + b)).toBe(0);
  });

  it("验收 5：查询失败不影响推送，也不写「未知」；之后不再重试", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const a = fakeWallet(48).toLowerCase();
    const b = fakeWallet(49).toLowerCase();
    const stats = fakeStats({ [a]: "throw", [b]: "none" });
    const h = harness(P0 - 10, { lookupWalletStats: stats.lookup });
    stats.box.db = h.db;
    stats.box.clock = h.clock;
    const feed = [
      trade({ n: 8, wallet: 48, ts: P0, usd: 30_000 }),
      trade({ n: 9, wallet: 49, ts: P0 + 20, usd: 30_000 }),
    ];
    await h.run(feed, P0 - 10, P0 + 400);
    warn.mockRestore();
    expect(h.sends()).toHaveLength(2);
    expect(stats.calls.map((c) => c.wallet)).toEqual([a, b]);
    expect(h.edits()).toHaveLength(0);
    for (const c of h.calls) {
      expect(c.text).not.toContain("未知");
      expect(c.text).not.toContain("钱包战绩");
    }
    expect(pushStates(h.db, "open")).toEqual(["sent", "sent"]);
  });
});

describe("P15 验收（S17 全小单合单开推送）", () => {
  const T = 1_800_710_000;
  // 钱包 43：三笔 4,000 美元，合计 1.2 万美元，全小单触发。
  const small = [
    trade({ n: 1, wallet: 43, ts: T, usd: 4_000 }),
    trade({ n: 2, wallet: 43, ts: T + 20, usd: 4_000 }),
    trade({ n: 3, wallet: 43, ts: T + 40, usd: 4_000 }),
  ];
  const rows = (db: DB) =>
    db
      .prepare(
        "SELECT o.id, o.small_only, o.state, x.order_id AS outcome FROM orders o LEFT JOIN order_outcomes x ON x.order_id = o.id ORDER BY o.id",
      )
      .all() as {
      id: number;
      small_only: number;
      state: string;
      outcome: number | null;
    }[];

  it("验收 1 · 开关关：全小单合单落库，首发压着，一条都不发；收单后记进 order_outcomes", async () => {
    const h = harness(T - 10);
    await h.run(small, T - 10, T + 400);
    expect(h.calls).toHaveLength(0);
    expect(pushStates(h.db, "open")).toEqual(["held"]);
    const [o] = rows(h.db);
    expect(o).toMatchObject({ small_only: 1, state: "closed", outcome: o.id });
  });

  it("验收 1 · 开关开：按合单推送发出，标题行是 🧩，状态行末尾是「每笔都低于 $10,000」，定稿也是", async () => {
    const h = harness(T - 10, { config: { smallOnlyPush: true } });
    await h.run(small, T - 10, T + 400);
    const sends = h.sends();
    expect(sends).toHaveLength(1);
    const lines = sends[0].text.split("\n");
    expect(lines[0]).toBe("🧩 🟢拆单买入 <b>$12,000</b> · Yes 均价 50¢");
    expect(lines[2]).toBe("3 笔 · 40 秒 · 进行中 · 每笔都低于 $10,000");
    const last = h.edits().at(-1)!.text.split("\n");
    expect(last[0]).toBe("🧩 🟢拆单买入 <b>$12,000</b> · Yes 均价 50¢");
    expect(last[2]).toBe("3 笔 · 40 秒 · 已收单 · 每笔都低于 $10,000");
    expect(pushStates(h.db, "open")).toEqual(["sent"]);
    expect(pushStates(h.db, "final")).toEqual(["sent"]);
    const [o] = rows(h.db);
    expect(o).toMatchObject({ small_only: 1, state: "closed", outcome: o.id });
  });

  it("验收 2 · 中途并进一笔过门槛的成交：原地改成 💰，状态行末尾那句去掉；收单时 small_only 是 0，order_outcomes 不收", async () => {
    const feed = [
      ...small,
      trade({ n: 4, wallet: 43, ts: T + 60, usd: 15_000 }),
    ];
    const h = harness(T - 10, { config: { smallOnlyPush: true } });
    await h.run(feed, T - 10, T + 58);
    expect(h.sends()).toHaveLength(1);
    expect(h.sends()[0].text.split("\n")[0]).toBe(
      "🧩 🟢拆单买入 <b>$12,000</b> · Yes 均价 50¢",
    );
    await h.run(feed, T + 62, T + 400);
    const root = h.edits().filter((e) => e.messageId === 500);
    const after = root.map((e) => e.text.split("\n"));
    // 锚点进来以后的每一次编辑都是 💰，状态行不再带门槛那句。
    expect(after.length).toBeGreaterThan(0);
    for (const lines of after) {
      expect(lines[0]).toBe("💰 🟢买入 <b>$27,000</b> · Yes 均价 50¢");
      expect(lines[2]).not.toContain("每笔都低于");
    }
    expect(after.at(-1)![2]).toBe("4 笔 · 1 分 · 已收单");
    const [o] = rows(h.db);
    expect(o).toMatchObject({ small_only: 0, state: "closed", outcome: null });
    expect(
      h.db.prepare("SELECT COUNT(*) AS n FROM order_outcomes").get(),
    ).toEqual({ n: 0 });
  });
});

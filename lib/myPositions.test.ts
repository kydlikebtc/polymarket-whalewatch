import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import type { HoldingsSummary } from "./holdings";
import type { RawHolderGroup } from "./marketHolders";
import {
  addUserWallet,
  clearMyPositionsCache,
  EXIT_WALLET_CAP,
  exitQueue,
  exitQueueFor,
  exitTriggered,
  getPositionExitRule,
  holderCostPosition,
  listUserWallets,
  readMyPositions,
  removeUserWallet,
  runPositionExitPass,
  savePositionExitRule,
  setMyPositionExit,
  smartSideChange,
} from "./myPositions";
import {
  drainNotificationJobs,
  listNotifications,
  listWatchRules,
  NOTIFICATION_KINDS,
  saveWatchRule,
  WatchRuleInput,
} from "./notifications";
import { grantPlan, upsertUserByTgChat } from "./users";

// 我的持仓体检(Y16 / T15)。

const NOW = 1_797_500_000;
const CID = `0x${"a".repeat(64)}`;
const W1 = `0x${"1".repeat(40)}`;
const W2 = `0x${"2".repeat(40)}`;
let db: DB;
beforeEach(() => {
  db = openDb(":memory:");
  clearMyPositionsCache();
});
afterEach(() => db.close());

function paidUser(chat = "101") {
  const u = upsertUserByTgChat(db, { chatId: chat }, NOW - 10);
  grantPlan(db, { id: u.id, plan: "paid", days: 30 }, NOW - 10);
  return u.id;
}

function smart(
  wallet: string,
  oi: 0 | 1,
  size: number,
  value: number,
  at = NOW - 600,
) {
  db.prepare(
    `INSERT INTO smart_positions(wallet, condition_id, outcome_index, outcome, title, slug, event_slug, end_date, name, size, cost_usd, cur_price, value_usd, first_entry_at, last_event_at, mergeable, fetched_at)
     VALUES(?, ?, ?, ?, 'Market A', 'market-a', 'event-a', NULL, NULL, ?, ?, ?, ?, NULL, NULL, 0, ?)`,
  ).run(
    wallet,
    CID,
    oi,
    oi === 0 ? "Yes" : "No",
    size,
    value,
    value / size,
    value,
    at,
  );
}

function move(
  wallet: string,
  oi: 0 | 1,
  before: number,
  after: number,
  ts: number,
  kind = "reduce",
  confirmed: number | null = null,
) {
  db.prepare(
    `INSERT INTO smart_position_moves(ts, prev_ts, wallet, condition_id, outcome_index, kind, size_before, size_after, cost_before, cost_after, price, usd, confirmed_at)
     VALUES(?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0.5, 0, ?)`,
  ).run(ts, ts - 3600, wallet, CID, oi, kind, before, after, confirmed);
}

const book = (
  rows: Partial<HoldingsSummary["holdings"][number]>[],
): HoldingsSummary => {
  const holdings = rows.map((r) => ({
    title: "Market A",
    conditionId: CID,
    slug: "market-a",
    eventSlug: "event-a",
    outcome: "Yes",
    outcomeIndex: 0,
    size: 1000,
    avgPrice: 0.4,
    curPrice: 0.5,
    currentValue: 500,
    cashPnl: 100,
    percentPnl: 25,
    endDate: new Date((NOW + 86_400) * 1000).toISOString(),
    ...r,
  }));
  return {
    holdings,
    totalValue: 0,
    totalCashPnl: 0,
    count: holdings.length,
    truncated: false,
  };
};

describe("wallets", () => {
  it("rejects bad addresses, lowercases, refuses duplicates and a fourth wallet", () => {
    const u = paidUser();
    expect(() => addUserWallet(db, u, "0x123", null, NOW)).toThrow(
      "0x 开头的 40 位十六进制",
    );
    expect(() => addUserWallet(db, u, 42, null, NOW)).toThrow();
    const w = addUserWallet(db, u, ` 0x${"A".repeat(40)} `, " 主号 ", NOW);
    expect(w).toEqual({
      address: `0x${"a".repeat(40)}`,
      label: "主号",
      addedAt: NOW,
      checkedAt: null,
    });
    expect(() =>
      addUserWallet(db, u, `0x${"a".repeat(40)}`, null, NOW),
    ).toThrow("已经加过了");
    addUserWallet(db, u, W1, null, NOW + 1);
    addUserWallet(db, u, W2, null, NOW + 2);
    expect(() =>
      addUserWallet(db, u, `0x${"3".repeat(40)}`, null, NOW),
    ).toThrow("最多加 3 个钱包");
    expect(removeUserWallet(db, u, W1.toUpperCase().replace("0X", "0x"))).toBe(
      true,
    );
    expect(listUserWallets(db, u).map((x) => x.address)).toEqual([
      `0x${"a".repeat(40)}`,
      W2,
    ]);
  });

  it("go away with the account", () => {
    const u = paidUser();
    addUserWallet(db, u, W1, null, NOW);
    setMyPositionExit(db, true);
    savePositionExitRule(db, u, { channels: ["inbox"] }, NOW);
    db.prepare("DELETE FROM users WHERE id=?").run(u);
    expect(db.prepare("SELECT COUNT(*) AS n FROM user_wallets").get()).toEqual({
      n: 0,
    });
    expect(
      db.prepare("SELECT COUNT(*) AS n FROM position_exit_rules").get(),
    ).toEqual({ n: 0 });
  });
});

describe("exit rule", () => {
  it("needs the site switch, a paid tier and bound channels to switch on; off is always allowed", () => {
    const free = upsertUserByTgChat(db, { chatId: "201" }, NOW).id;
    expect(() =>
      savePositionExitRule(db, free, { channels: ["inbox"] }, NOW),
    ).toThrow("还没开放");
    setMyPositionExit(db, true);
    expect(() =>
      savePositionExitRule(db, free, { channels: ["inbox"] }, NOW),
    ).toThrow("需要有效会员");
    expect(
      savePositionExitRule(
        db,
        free,
        { channels: ["inbox"], active: false },
        NOW,
      ).active,
    ).toBe(false);
    const u = paidUser();
    expect(() =>
      savePositionExitRule(db, u, { channels: ["discord"] }, NOW),
    ).toThrow("绑定 Discord");
    expect(() =>
      savePositionExitRule(db, u, { pct: 5, channels: ["inbox"] }, NOW),
    ).toThrow();
    const r = savePositionExitRule(
      db,
      u,
      { channels: ["inbox", "telegram"] },
      NOW,
    );
    expect(r).toEqual({
      pct: 30,
      channels: ["inbox", "telegram"],
      active: true,
      createdAt: NOW,
      startsAt: NOW,
    });
    // 再存:created_at 不变(排队先后),starts_at 重置
    expect(
      savePositionExitRule(db, u, { pct: 50, channels: ["inbox"] }, NOW + 50),
    ).toMatchObject({ pct: 50, createdAt: NOW, startsAt: NOW + 50 });
  });

  it("queues wallets past the cap in the order rules were switched on, eligible users only", () => {
    setMyPositionExit(db, true);
    const a = paidUser("301");
    const b = paidUser("302");
    const free = upsertUserByTgChat(db, { chatId: "303" }, NOW).id;
    addUserWallet(db, a, W1, null, NOW);
    addUserWallet(db, b, W1, null, NOW);
    addUserWallet(db, b, W2, null, NOW);
    addUserWallet(db, free, `0x${"9".repeat(40)}`, null, NOW);
    savePositionExitRule(db, b, { channels: ["inbox"] }, NOW);
    savePositionExitRule(db, a, { channels: ["inbox"] }, NOW + 1);
    db.prepare(
      "INSERT INTO position_exit_rules(user_id,pct,channels,active,created_at,starts_at) VALUES(?,30,'[\"inbox\"]',1,?,?)",
    ).run(free, NOW, NOW);
    expect(exitQueue(db, NOW)).toEqual([
      { address: W1, userIds: [b, a] },
      { address: W2, userIds: [b] },
    ]);
    expect(exitQueueFor(db, a, NOW)).toEqual([
      { address: W1, position: 1, queued: false },
    ]);
    expect(EXIT_WALLET_CAP).toBe(200);
  });
});

describe("readings", () => {
  it("smart side change subtracts the last 24 hours of recorded moves, confirmed exits only", () => {
    smart("0xs1", 0, 600, 480);
    smart("0xs2", 1, 100, 50);
    move("0xs1", 0, 1000, 600, NOW - 3600);
    move("0xs3", 0, 400, 0, NOW - 1800, "exit", NOW - 60);
    move("0xs4", 0, 300, 0, NOW - 1800, "exit", null); // 还没确认的清仓不算
    move("0xs1", 0, 900, 1000, NOW - 2 * 86_400); // 24 小时以前的不算
    const ch = smartSideChange(db, CID, 0, NOW)!;
    expect(ch).toMatchObject({
      outcomeIndex: 0,
      nowSize: 600,
      nowValueUsd: 480,
      prevSize: 1400,
      stale: false,
    });
    expect(ch.prevValueUsd).toBeCloseTo(1120);
    expect(ch.changePct).toBeCloseTo(-800 / 1400);
    expect(exitTriggered(30, ch)).toBe(true);
    expect(exitTriggered(60, ch)).toBe(false);
    expect(exitTriggered(30, { ...ch, prevValueUsd: 999 })).toBe(false);
    expect(exitTriggered(30, { ...ch, stale: true })).toBe(false);
    expect(exitTriggered(30, null)).toBe(false);
    expect(smartSideChange(openDb(":memory:"), CID, 0, NOW)).toBeNull();
  });

  it("places the user's average among other holders' costs on the same side", () => {
    const groups: RawHolderGroup[] = [
      {
        tokenId: "t0",
        served: 100,
        holders: [
          {
            wallet: W1,
            name: null,
            shares: 1000,
            outcomeIndex: 0,
            entryCostUsd: 400,
            valueUsd: 500,
            unrealizedPnlUsd: 100,
          },
          {
            wallet: "0xb",
            name: null,
            shares: 300,
            outcomeIndex: 0,
            entryCostUsd: 180,
            valueUsd: 150,
            unrealizedPnlUsd: -30,
          },
          {
            wallet: "0xc",
            name: null,
            shares: 100,
            outcomeIndex: 0,
            entryCostUsd: 20,
            valueUsd: 50,
            unrealizedPnlUsd: 30,
          },
          {
            wallet: "0xd",
            name: null,
            shares: 100,
            outcomeIndex: 0,
            entryCostUsd: null,
            valueUsd: 50,
            unrealizedPnlUsd: null,
          },
        ],
      },
      {
        tokenId: "t1",
        served: 3,
        holders: [
          {
            wallet: "0xe",
            name: null,
            shares: 500,
            outcomeIndex: 1,
            entryCostUsd: 450,
            valueUsd: 250,
            unrealizedPnlUsd: -200,
          },
        ],
      },
    ];
    expect(holderCostPosition(groups, 0, 0.4, W1)).toEqual({
      holders: 2,
      dearerShare: 0.75,
      capped: true,
    });
    expect(holderCostPosition(groups, 1, 0.4, W1)).toEqual({
      holders: 1,
      dearerShare: 1,
      capped: false,
    });
    expect(holderCostPosition([], 0, 0.4, W1)).toBeNull();
  });

  it("reads each wallet once per 10 minutes, holders for the five biggest positions, and says when it could not read", async () => {
    const u = paidUser();
    expect(await readMyPositions(db, u, { nowSec: NOW })).toEqual([]); // 没加钱包:空状态
    addUserWallet(db, u, W1, "主号", NOW);
    smart("0xs1", 0, 1500, 1200);
    let reads = 0;
    let holderReads = 0;
    const fetchHoldings = async () => {
      reads++;
      return book(
        Array.from({ length: 7 }, (_, i) => ({
          conditionId: i ? `0x${String(i).repeat(64)}` : CID,
          currentValue: 700 - i,
        })),
      );
    };
    const fetchHolders = async () => {
      holderReads++;
      return [] as RawHolderGroup[];
    };
    const [w] = await readMyPositions(db, u, {
      nowSec: NOW,
      fetchHoldings,
      fetchHolders,
    });
    expect(w).toMatchObject({
      address: W1,
      label: "主号",
      fetchedAt: NOW,
      error: null,
      truncated: false,
    });
    expect(w.positions).toHaveLength(7);
    expect(holderReads).toBe(5);
    expect(w.positions[5].holderCost).toBeUndefined();
    const p = w.positions[0];
    expect(p).toMatchObject({
      conditionId: CID,
      outcomeIndex: 0,
      endsInSec: 86_400,
      settleRisk: null,
      whaleFlow: null,
      holderCost: null,
    });
    expect(p.smart?.sides[0]).toMatchObject({
      outcomeIndex: 0,
      valueUsd: 1200,
      wallets: 1,
    });
    expect(p.smart?.mySide).toMatchObject({
      nowSize: 1500,
      prevSize: 1500,
      changePct: 0,
    });
    await readMyPositions(db, u, {
      nowSec: NOW + 599,
      fetchHoldings,
      fetchHolders,
    });
    expect(reads).toBe(1);
    await readMyPositions(db, u, {
      nowSec: NOW + 600,
      fetchHoldings,
      fetchHolders,
    });
    expect(reads).toBe(2);
    // 被限流:缓存过期的钱包不读,写明原因
    const [limited] = await readMyPositions(db, u, {
      nowSec: NOW + 2000,
      fetchHoldings,
      fetchHolders,
      allowUpstream: false,
    });
    expect(limited).toMatchObject({ error: "rate_limited", positions: [] });
    const [failed] = await readMyPositions(db, u, {
      nowSec: NOW + 3000,
      fetchHoldings: async () => {
        throw new Error("boom");
      },
    });
    expect(failed).toMatchObject({ error: "upstream_failed", positions: [] });
  });
});

describe("hourly exit pass", () => {
  function setup() {
    const u = paidUser();
    addUserWallet(db, u, W1, null, NOW - 100);
    smart("0xs1", 0, 600, 300);
    move("0xs1", 0, 2000, 600, NOW - 3600);
    return u;
  }

  it("does nothing while the site switch is off", async () => {
    setup();
    let reads = 0;
    const r = await runPositionExitPass(db, {
      nowSec: NOW,
      fetchHoldings: async () => (reads++, book([{}])),
    });
    expect(r.skipped).toBe("switch_off");
    expect(reads).toBe(0);
  });

  it("notifies once a day per market side, after the rule starts, with jobs for chosen channels", async () => {
    const u = setup();
    setMyPositionExit(db, true);
    savePositionExitRule(db, u, { channels: ["inbox", "telegram"] }, NOW - 50);
    const fetchHoldings = async () =>
      book([{}, { conditionId: CID, outcomeIndex: 1, outcome: "No" }]);
    const r = await runPositionExitPass(db, { nowSec: NOW, fetchHoldings });
    expect(r).toEqual({
      skipped: null,
      wallets: 1,
      read: 1,
      failed: 0,
      queued: 0,
      notices: 1,
    });
    const [n] = listNotifications(db, u, NOW);
    expect(n.kind).toBe("my_position_exit");
    expect(n.title).toBe("聪明钱减仓：Market A");
    expect(n.content).toContain("24 小时少了 70%");
    expect(n.content).toContain("不是卖出建议");
    expect(db.prepare("SELECT channel FROM notification_jobs").all()).toEqual([
      { channel: "telegram" },
    ]);
    expect(listUserWallets(db, u)[0].checkedAt).toBe(NOW);
    expect(
      (await runPositionExitPass(db, { nowSec: NOW + 3600, fetchHoldings }))
        .notices,
    ).toBe(0);
    // 下单到期的投递:规则开着、选了 telegram → 发;关掉以后 → 取消
    const sent: string[] = [];
    await drainNotificationJobs(
      db,
      async (channel, id) => void sent.push(`${channel}:${id}`),
      NOW + 1,
    );
    expect(sent).toEqual(["telegram:101"]);
  });

  it("cancels a queued delivery once the rule is switched off", async () => {
    const u = setup();
    setMyPositionExit(db, true);
    savePositionExitRule(db, u, { channels: ["inbox", "telegram"] }, NOW - 50);
    await runPositionExitPass(db, {
      nowSec: NOW,
      fetchHoldings: async () => book([{}]),
    });
    savePositionExitRule(
      db,
      u,
      { channels: ["inbox", "telegram"], active: false },
      NOW,
    );
    const sent: string[] = [];
    await drainNotificationJobs(
      db,
      async (channel) => void sent.push(channel),
      NOW + 1,
    );
    expect(sent).toEqual([]);
    expect(db.prepare("SELECT status FROM notification_jobs").get()).toEqual({
      status: "cancelled",
    });
  });

  it("counts failed reads and leaves rules that started after the change quiet", async () => {
    const u = setup();
    setMyPositionExit(db, true);
    savePositionExitRule(db, u, { channels: ["inbox"] }, NOW);
    const r = await runPositionExitPass(db, {
      nowSec: NOW,
      fetchHoldings: async () => book([{}]),
    });
    expect(r.notices).toBe(0);
    const f = await runPositionExitPass(db, {
      nowSec: NOW + 10,
      fetchHoldings: async () => {
        throw new Error("down");
      },
    });
    expect(f).toMatchObject({ read: 0, failed: 1 });
  });
});

describe("rollback safety", () => {
  // T15 之前的规则种类表。my_position_exit 不进这张表:旧代码按它解析 watch_rules,认不出的种类会让整条规则读不出来。
  const PRE_T15_KINDS = [
    "large",
    "consensus",
    "cohort",
    "discovery",
    "strategy_entry",
    "strategy_settle",
    "pulse",
    "scorecard",
    "weekly",
    "moves",
    "overview",
    "holding_move",
    "settlement",
    "combo",
    "big_winner",
    "accumulation",
    "clarification",
    "price_cross",
    "price_move",
    "volume_surge",
    "oi_change",
  ];

  it("keeps the watch-rule kinds unchanged, so old code still parses every rule", () => {
    expect([...NOTIFICATION_KINDS]).toEqual(PRE_T15_KINDS);
    expect(
      WatchRuleInput.safeParse({
        name: "x",
        kinds: ["my_position_exit"],
        channels: ["inbox"],
      }).success,
    ).toBe(false);
  });

  it("stores the exit rule beside watch_rules: other rules keep working and the new one is invisible to them", () => {
    const u = paidUser();
    saveWatchRule(
      db,
      u,
      { name: "大额", kinds: ["large"], channels: ["inbox"] },
      NOW,
    );
    setMyPositionExit(db, true);
    savePositionExitRule(db, u, { channels: ["inbox"] }, NOW);
    const rows = db.prepare("SELECT definition FROM watch_rules").all() as {
      definition: string;
    }[];
    expect(rows).toHaveLength(1);
    // 旧代码怎么读:每一行用同一个解析;一条都不报错
    for (const r of rows)
      expect(WatchRuleInput.safeParse(JSON.parse(r.definition)).success).toBe(
        true,
      );
    expect(listWatchRules(db, u).map((r) => r.kinds)).toEqual([["large"]]);
    expect(getPositionExitRule(db, u)?.active).toBe(true);
  });

  it("drops a queued exit notice when the exit rule table is gone (code from before T15 never sends it)", async () => {
    const u = paidUser();
    addUserWallet(db, u, W1, null, NOW - 100);
    smart("0xs1", 0, 600, 300);
    move("0xs1", 0, 2000, 600, NOW - 3600);
    setMyPositionExit(db, true);
    savePositionExitRule(db, u, { channels: ["inbox", "telegram"] }, NOW - 50);
    await runPositionExitPass(db, {
      nowSec: NOW,
      fetchHoldings: async () => book([{}]),
    });
    db.exec(
      "DROP TRIGGER trg_user_wallets_user_gone; DROP TABLE position_exit_rules",
    );
    const sent: string[] = [];
    await drainNotificationJobs(
      db,
      async (channel) => void sent.push(channel),
      NOW + 1,
    );
    expect(sent).toEqual([]);
    expect(db.prepare("SELECT status FROM notification_jobs").get()).toEqual({
      status: "cancelled",
    });
  });
});

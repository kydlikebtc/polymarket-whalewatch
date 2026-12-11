import { afterEach, describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import {
  enqueueNotifications,
  initializeNotificationsSchema,
  matchWatchRule,
  saveWatchRule,
  type NotificationEvent,
} from "./notifications";
import { fakeWallet } from "./orders/fixtures/dec03";
import { upsertUserByTgChat } from "./users";
import {
  annotateFollowable,
  maybeRunWalletFollowPass,
  netReturn,
  readFeeRates,
  readFollowableWallets,
  readWalletFollow,
  readWalletFollowCells,
  readWalletFollowRows,
  readWalletFollowRun,
  runWalletFollowPass,
  scoreWallets,
  verdictOf,
  WALLET_FOLLOW_EVERY_SEC,
  WALLET_FOLLOW_MIN_MARKETS,
  WALLET_FOLLOW_MIN_ROWS,
  WALLET_FOLLOW_WINDOW_DAYS,
  type FollowLeg,
  type WalletFollowRow,
  type WalletPushRow,
} from "./walletFollow";

// 钱包「跟得上」评分(下一轮脑暴 W7)。纯函数用表格式用例;读库的用例用临时内存库,钱包是假的。

const NOW = 1_796_300_000;
const W1 = fakeWallet(1);
const W2 = fakeWallet(2);
const dbs: DB[] = [];
afterEach(() => dbs.splice(0).forEach((db) => db.close()));
const memDb = (): DB => {
  const db = openDb(":memory:");
  dbs.push(db);
  return db;
};

const leg = (over: Partial<FollowLeg> = {}): FollowLeg => ({
  n: WALLET_FOLLOW_MIN_ROWS,
  markets: WALLET_FOLLOW_MIN_MARKETS,
  whaleRet: 0.2,
  followRet: 0.1,
  medianRetention: 0.9,
  ...over,
});

const row = (
  over: Partial<Omit<WalletFollowRow, "marks">> & {
    marks?: Partial<WalletFollowRow["marks"]>;
  } = {},
): WalletFollowRow => ({
  wallet: W1,
  conditionId: "0xc1",
  price: 0.5,
  createdAt: NOW - 86_400,
  resolved: true,
  resolutionPrice: 1,
  closeTs: null,
  feeRate: 0,
  ...over,
  marks: {
    "1m": 0.5,
    "5m": 0.5,
    "10m": null,
    "15m": 0.5,
    "1h": null,
    "24h": null,
    ...over.marks,
  },
});

describe("每 1 美元的回报和结论(纯函数)", () => {
  it("扣吃单费:费 = rate × (1 − 价);不收费是 0", () => {
    expect(netReturn(0.5, 1, 0)).toBeCloseTo(1, 10);
    expect(netReturn(0.5, 1, 0.04)).toBeCloseTo(1 - 0.02, 10);
    expect(netReturn(0.5, 0, 0.04)).toBeCloseTo(-1 - 0.02, 10);
    expect(netReturn(0.2, 0, 0.04)).toBeCloseTo(-1 - 0.032, 10);
  });

  it("四种结论:跟进去扣费后赚是跟得上;它自己赚、跟进去不赚是跟不上;它自己也不赚是本身不赚;样本不够不下结论", () => {
    expect(verdictOf(leg())).toBe("followable");
    expect(verdictOf(leg({ followRet: 0 }))).toBe("runsAway");
    expect(verdictOf(leg({ followRet: -0.1, whaleRet: 0 }))).toBe(
      "unprofitable",
    );
    expect(verdictOf(leg({ n: WALLET_FOLLOW_MIN_ROWS - 1 }))).toBe("thin");
    expect(verdictOf(leg({ markets: WALLET_FOLLOW_MIN_MARKETS - 1 }))).toBe(
      "thin",
    );
    expect(verdictOf(leg({ followRet: null }))).toBe("thin");
  });
});

describe("scoreWallets", () => {
  /** n 条行,轮流落在 m 个市场上。 */
  const many = (
    n: number,
    m: number,
    over: Parameters<typeof row>[0] = {},
  ): WalletFollowRow[] =>
    Array.from({ length: n }, (_, i) =>
      row({ conditionId: `0xc${i % m}`, ...over }),
    );

  it("按钱包分;每档平均回报、市场数、保留率中位数;没到推送的钱包按晚 5 分钟下结论", () => {
    const rows = [
      // W1:鲸鱼 50¢ 买,5 分钟后 60¢,一半赢:它自己 0,跟进去为负 → 本身不赚。
      ...many(5, 5, { resolutionPrice: 1, marks: { "5m": 0.6 } }),
      ...many(5, 5, { resolutionPrice: 0, marks: { "5m": 0.6 } }),
      // W2:20¢ 买,5 分钟后 25¢,全赢 → 跟得上。
      ...many(10, 5, {
        wallet: W2,
        price: 0.2,
        marks: { "1m": 0.21, "5m": 0.25, "15m": 0.3 },
      }),
    ];
    const out = scoreWallets(rows, [], NOW);
    expect(out.map((s) => s.wallet)).toEqual([W1, W2].sort());
    const w1 = out.find((s) => s.wallet === W1)!;
    expect(w1.basis).toBe("5m");
    expect(w1.legs["5m"].n).toBe(10);
    expect(w1.legs["5m"].markets).toBe(5);
    expect(w1.legs["5m"].whaleRet).toBeCloseTo(0, 10);
    expect(w1.legs["5m"].followRet).toBeCloseTo((1 / 0.6 - 1 - 1) / 2, 10);
    expect(w1.verdict).toBe("unprofitable");
    expect(w1.legs.push.n).toBe(0);
    expect(w1.legs.push.followRet).toBeNull();
    const w2 = out.find((s) => s.wallet === W2)!;
    expect(w2.verdict).toBe("followable");
    expect(w2.legs["5m"].followRet).toBeCloseTo(3, 10);
    expect(w2.legs["1m"].followRet).toBeCloseTo(1 / 0.21 - 1, 10);
    // 保留率:((1 − 0.25)/0.25) ÷ ((1 − 0.2)/0.2) = 0.75
    expect(w2.legs["5m"].medianRetention).toBeCloseTo(0.75, 10);
  });

  it("它自己赚、晚 5 分钟扣费就不赚:跟不上", () => {
    // 鲸鱼 50¢,5 分钟后 95¢,赢了 6 次输了 4 次:它自己 +20%,跟进去 −36.8% 再扣费。
    const rows = [
      ...many(6, 5, { marks: { "5m": 0.95 }, feeRate: 0.02 }),
      ...many(4, 5, {
        marks: { "5m": 0.95 },
        resolutionPrice: 0,
        feeRate: 0.02,
      }),
    ];
    const [s] = scoreWallets(rows, [], NOW);
    expect(s.legs["5m"].whaleRet).toBeCloseTo(0.2, 10);
    expect(s.legs["5m"].followRet!).toBeLessThan(0);
    expect(s.verdict).toBe("runsAway");
  });

  it("费率不知道的行不算,单独计数;卖出价外、没结算的行不读;市场在那一刻前收盘的那一档不算", () => {
    const rows = [
      row({ feeRate: null }),
      row({ price: 1 }), // 价在 (0, 1) 外
      row({ resolved: false }),
      row({ resolutionPrice: null }),
      // 成交后 3 分钟收盘:1 分钟那一档还算,5、15 分钟不算,计一条「跟不了」。
      row({ closeTs: NOW - 86_400 + 180 }),
    ];
    const [s] = scoreWallets(rows, [], NOW);
    expect(s.feeUnknown).toBe(1);
    expect(s.afterClose).toBe(1);
    expect(s.legs["1m"].n).toBe(1);
    expect(s.legs["5m"].n).toBe(0);
    expect(s.legs["15m"].n).toBe(0);
    expect(s.verdict).toBe("thin");
  });

  it("推送那一刻的行够了就按它下结论(就算晚 5 分钟那一档说的不一样)", () => {
    const rows = many(10, 5, { marks: { "5m": 0.6 }, resolutionPrice: 0 });
    const push: WalletPushRow[] = Array.from({ length: 10 }, (_, i) => ({
      wallet: W1,
      conditionId: `0xc${i % 5}`,
      whale: 0.5,
      ask: 0.52,
      resolution: 1,
      feeRate: 0,
    }));
    const [s] = scoreWallets(rows, push, NOW);
    expect(s.basis).toBe("push");
    expect(s.legs.push.n).toBe(10);
    expect(s.verdict).toBe("followable");
    // 推送那一刻不够 10 条:还是按晚 5 分钟。
    const [t] = scoreWallets(rows, push.slice(0, 9), NOW);
    expect(t.basis).toBe("5m");
    expect(t.verdict).toBe("unprofitable");
  });
});

describe("读库和重算", () => {
  let seq = 0;
  const insert = (
    db: DB,
    opts: {
      wallet?: string;
      conditionId?: string;
      price?: number;
      side?: string;
      type?: string;
      createdAt?: number;
      outcome?: Record<string, number | null> | null;
    } = {},
  ): number => {
    const createdAt = opts.createdAt ?? NOW - 3_600;
    const id = Number(
      db
        .prepare(
          "INSERT INTO alerts (type, dedup_key, payload, created_at) VALUES (?, ?, ?, ?)",
        )
        .run(
          opts.type ?? "large",
          `wf${seq++}`,
          JSON.stringify({
            proxyWallet: opts.wallet ?? W1,
            asset: "tok1",
            conditionId: opts.conditionId ?? "0xc1",
            price: opts.price ?? 0.5,
            size: 20_000,
            timestamp: createdAt - 5,
            side: opts.side ?? "BUY",
            outcomeIndex: 0,
            slug: "some-market",
            eventSlug: "some-event",
          }),
          createdAt,
        ).lastInsertRowid,
    );
    const outcome =
      opts.outcome === undefined
        ? {
            price_1m: 0.51,
            price_5m: 0.52,
            price_15m: 0.53,
            resolved: 1,
            resolution_price: 1,
          }
        : opts.outcome;
    if (outcome) {
      const cols = Object.keys(outcome);
      db.prepare(
        `INSERT INTO alert_outcomes (alert_id, ${cols.join(", ")}) VALUES (?, ${cols.map(() => "?").join(", ")})`,
      ).run(id, ...Object.values(outcome));
    }
    return id;
  };
  const meta = (db: DB, cid: string, m: Record<string, unknown>): void => {
    db.prepare(
      "INSERT OR REPLACE INTO market_meta (condition_id, meta_json, fetched_at) VALUES (?, ?, ?)",
    ).run(cid, JSON.stringify(m), NOW);
  };
  const SCHEDULE = { exponent: 1, rate: 0.04, takerOnly: true };

  it("费率:不收费是 0,收费按 feeSchedule,收费但没有费率、没缓存、坏 JSON 是不知道", () => {
    const db = memDb();
    meta(db, "0xfree", { feesEnabled: false });
    meta(db, "0xfee", { feesEnabled: true, feeSchedule: SCHEDULE });
    meta(db, "0xnosched", { feesEnabled: true });
    meta(db, "0xnoflag", { title: "x" });
    db.prepare(
      "INSERT INTO market_meta (condition_id, meta_json, fetched_at) VALUES ('0xbad', '{oops', 0)",
    ).run();
    const fees = readFeeRates(db, [
      "0xfree",
      "0xfee",
      "0xnosched",
      "0xnoflag",
      "0xbad",
      "0xmissing",
    ]);
    expect(fees.get("0xfree")).toBe(0);
    expect(fees.get("0xfee")).toBeCloseTo(0.04, 10);
    expect(fees.get("0xnosched")).toBeNull();
    expect(fees.has("0xnoflag")).toBe(false);
    expect(fees.has("0xbad")).toBe(false);
    expect(fees.has("0xmissing")).toBe(false);
  });

  it("读窗口里买入的大额、聪明钱提醒,只要已结算、至少一档有分钟价的;卖出、别的类型、窗口外的不读", () => {
    const db = memDb();
    meta(db, "0xc1", { feesEnabled: false });
    insert(db);
    insert(db, { type: "smart", wallet: W2.toUpperCase().replace("0X", "0x") });
    insert(db, { side: "SELL" });
    insert(db, { type: "consensus" });
    insert(db, { outcome: null });
    insert(db, {
      outcome: { price_5m: 0.5, resolved: 0, resolution_price: null },
    });
    insert(db, {
      outcome: {
        price_1m: null,
        price_5m: null,
        price_15m: null,
        resolved: 1,
        resolution_price: 1,
      },
    });
    insert(db, { createdAt: NOW - WALLET_FOLLOW_WINDOW_DAYS * 86_400 - 1 });
    const rows = readWalletFollowRows(db, NOW);
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.wallet).sort()).toEqual([W1, W2].sort());
    expect(rows[0]).toMatchObject({
      conditionId: "0xc1",
      price: 0.5,
      resolved: true,
      resolutionPrice: 1,
      feeRate: 0,
      marks: { "1m": 0.51, "5m": 0.52, "15m": 0.53 },
    });
  });

  it("重算:整张表替换、记一次运行;钱包页和 /whales 读同一份;6 小时内不重算", () => {
    const db = memDb();
    for (let i = 0; i < 12; i++) {
      const cid = `0xc${i % 6}`;
      meta(db, cid, { feesEnabled: true, feeSchedule: SCHEDULE });
      insert(db, { conditionId: cid, price: 0.3 });
      insert(db, { conditionId: cid, wallet: W2 }); // W2 的市场没缓存费率(下面删掉)
    }
    // W2 买的是 0xd* 市场:没有 market_meta → 费率不知道。
    db.prepare(
      "UPDATE alerts SET payload = json_set(payload, '$.conditionId', '0xd' || id) WHERE json_extract(payload, '$.proxyWallet') = ?",
    ).run(W2);
    const run = runWalletFollowPass(db, NOW);
    expect(run).toMatchObject({
      at: NOW,
      rows: 24,
      pushRows: 0,
      wallets: 2,
      verdicts: { followable: 1, runsAway: 0, unprofitable: 0, thin: 1 },
    });
    expect(readWalletFollowRun(db)).toEqual(run);
    const w1 = readWalletFollow(db, W1.toUpperCase().replace("0X", "0x"))!;
    expect(w1.verdict).toBe("followable");
    expect(w1.legs["5m"].n).toBe(12);
    expect(w1.legs["5m"].markets).toBe(6);
    // 30¢ 买、52¢ 跟进去、全赢:1/0.52 − 1 − 0.04 × 0.48
    expect(w1.legs["5m"].followRet).toBeCloseTo(1 / 0.52 - 1 - 0.04 * 0.48, 10);
    const w2 = readWalletFollow(db, W2)!;
    expect(w2.verdict).toBe("thin");
    expect(w2.feeUnknown).toBe(12);
    const cells = readWalletFollowCells(db);
    expect(cells.get(W1)).toMatchObject({
      verdict: "followable",
      basis: "5m",
      n: 12,
      markets: 6,
    });
    expect([...readFollowableWallets(db)]).toEqual([W1]);
    // 6 小时内(差 5 分钟算到点)不重算;到点了重算,整张表替换。
    expect(maybeRunWalletFollowPass(db, NOW + 3_600)).toBeNull();
    db.prepare(
      "DELETE FROM alerts WHERE json_extract(payload, '$.proxyWallet') = ?",
    ).run(W1);
    const again = maybeRunWalletFollowPass(db, NOW + WALLET_FOLLOW_EVERY_SEC);
    expect(again?.wallets).toBe(1);
    expect(readWalletFollow(db, W1)).toBeNull();
    expect(readFollowableWallets(db).size).toBe(0);
  });

  it("没有数据:一遍也照样记,读数是空的", () => {
    const db = memDb();
    const run = runWalletFollowPass(db, NOW);
    expect(run.wallets).toBe(0);
    expect(readWalletFollowCells(db).size).toBe(0);
    expect(readWalletFollow(db, W1)).toBeNull();
  });
});

describe("个人规则「只推跟得上的钱包」", () => {
  const large = (wallet: string, key = "large:1"): NotificationEvent => ({
    eventKey: key,
    kind: "large",
    emittedAt: NOW + 1,
    title: "Market A",
    content: "Bought Yes",
    url: null,
    conditionId: "0xc1",
    wallets: [wallet],
    category: "politics",
    usd: 50_000,
    walletCount: 1,
    strategyId: null,
  });
  const fixture = () => {
    const db = memDb();
    initializeNotificationsSchema(db);
    const user = upsertUserByTgChat(db, { chatId: "101" }, NOW);
    db.prepare(
      "INSERT INTO wallet_follow_scores (wallet, verdict, basis, legs_json, fee_unknown, after_close, computed_at) VALUES (?, 'followable', '5m', '{}', 0, 0, ?), (?, 'runsAway', '5m', '{}', 0, 0, ?)",
    ).run(W1, NOW, W2, NOW);
    return { db, user };
  };

  it("老规则没有这一项按不限读;开了以后只放行标了跟得上的大额,别的类不受影响", () => {
    const { db, user } = fixture();
    const plain = saveWatchRule(
      db,
      user.id,
      { name: "All", kinds: ["large"], channels: ["inbox"] },
      NOW,
    );
    expect(plain.followableOnly).toBe(false);
    const only = saveWatchRule(
      db,
      user.id,
      {
        name: "Followable",
        kinds: ["large", "consensus"],
        channels: ["inbox"],
        followableOnly: true,
      },
      NOW,
    );
    expect(only.followableOnly).toBe(true);
    expect(matchWatchRule(plain, large(W2))).toBe(true);
    expect(matchWatchRule(only, large(W1))).toBe(false); // 没标:当不是
    expect(matchWatchRule(only, { ...large(W1), followable: true })).toBe(true);
    expect(matchWatchRule(only, { ...large(W2), followable: false })).toBe(
      false,
    );
    expect(
      matchWatchRule(only, { ...large(W2), kind: "consensus" as const }),
    ).toBe(true);
  });

  it("有规则开了这一项才标;标记跟着事件存下来", () => {
    const { db, user } = fixture();
    const events = [large(W1, "large:a"), large(W2, "large:b")];
    // 没有规则要它:一条都不标。
    saveWatchRule(
      db,
      user.id,
      { name: "All", kinds: ["large"], channels: ["inbox"] },
      NOW,
    );
    expect(annotateFollowable(db, events, NOW + 1)).toBe(0);
    expect(events.every((e) => e.followable === undefined)).toBe(true);
    saveWatchRule(
      db,
      user.id,
      {
        name: "Followable",
        kinds: ["large"],
        channels: ["inbox"],
        followableOnly: true,
      },
      NOW,
    );
    expect(annotateFollowable(db, events, NOW + 1)).toBe(1);
    expect(events.map((e) => e.followable)).toEqual([true, false]);
    // 两条规则都匹配 W1,只有不限的那条匹配 W2:两条通知都进收件箱,W1 那条带着标记。
    expect(enqueueNotifications(db, events, NOW + 2)).toBe(2);
    const stored = db
      .prepare(
        "SELECT event_key, event_json FROM user_notifications ORDER BY event_key",
      )
      .all() as { event_key: string; event_json: string }[];
    expect(
      stored.map((r) => [
        r.event_key,
        (JSON.parse(r.event_json) as NotificationEvent).followable,
      ]),
    ).toEqual([
      ["large:a", true],
      ["large:b", false],
    ]);
  });
});

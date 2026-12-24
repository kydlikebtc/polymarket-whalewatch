import { beforeEach, describe, expect, it } from "vitest";
import { ABILITY_GATE, abilityGate } from "./abilityGate";
import {
  ABILITY_RULES,
  ABILITY_RUN_KEY,
  ABILITY_SINCE_KEY,
  alertSmartTags,
  compareAbility,
  loadAbilityReport,
  noteAbilityTrades,
  pickAbilityWallets,
  relistAbility,
  runAbilityPass,
  setAbilityLive,
  settleAbilityBets,
} from "./abilityList";
import type { AbilityFetch } from "./abilityPositions";
import { openDb, type DB } from "./db";
import type { MarketMeta } from "./gamma";
import { getSmartTags } from "./smartWallets";
import type { Trade } from "./types";

const NOW = 1_798_000_000;
const DAY = 86_400;
let db: DB;
beforeEach(() => {
  db = openDb(":memory:");
});

const addr = (n: number) => `0x${n.toString(16).padStart(40, "0")}`;
let seq = 0;
const buy = (w: string, o: Partial<Trade> = {}): Trade =>
  ({
    proxyWallet: w,
    side: "BUY",
    asset: "t1",
    conditionId: "0xC1",
    size: 10_000,
    price: 0.5,
    timestamp: NOW - 1_000,
    title: "T",
    slug: "s",
    eventSlug: "ev",
    outcome: "Yes",
    outcomeIndex: 0,
    transactionHash: `0x${seq++}`,
    ...o,
  }) as Trade;
const pool = (w: string, markets = 10) => {
  db.prepare(
    "INSERT INTO smart_wallets (address, score, realized_pnl) VALUES (?, 50, 1)",
  ).run(w);
  db.prepare(
    "INSERT INTO wallet_stats (wallet, markets_traded, fetched_at) VALUES (?, ?, 1)",
  ).run(w, markets);
};
const note = (trades: Trade[], at = NOW) =>
  noteAbilityTrades({
    db,
    trades,
    windowAtSec: at,
    effectiveSinceSec: at - 6 * 3600,
    sideFailed: false,
  });
const wallet = (w: string) =>
  db.prepare("SELECT * FROM ability_wallets WHERE wallet = ?").get(w) as Record<
    string,
    number | string | null
  >;
/** 直接写一行检验结果。 */
const result = (w: string, p: number, o: Record<string, unknown> = {}) =>
  db
    .prepare(
      `INSERT OR REPLACE INTO ability_wallets (wallet, first_seen, last_seen, last_day, fill_days, tested_at, status, events, pnl, cost, p, last_entry_at)
       VALUES (@w, 1, @seen, '2026-12-01', 5, @tested, @status, @events, 100, 1000, @p, @seen)`,
    )
    .run({
      w,
      p,
      seen: NOW - DAY,
      tested: NOW - DAY,
      status: "ok",
      events: 40,
      ...o,
    });

describe("noteAbilityTrades", () => {
  it("$2,000 以上的买入记候选，按天数累计；卖出、小单、窗口外、重复的不算", () => {
    const w = addr(1);
    const t = buy(w);
    const r = note([
      t,
      t,
      buy(w, { side: "SELL" }),
      buy(w, { size: 100 }),
      buy(w, { timestamp: NOW - 100 }),
    ]);
    expect(r).toEqual({ fills: 1, bets: 0, claimedElsewhere: false });
    expect(wallet(w)).toMatchObject({ fill_days: 1, fills: 1, usd: 5_000 });
    note([buy(w, { timestamp: NOW + DAY - 2_000 })], NOW + DAY);
    expect(wallet(w)).toMatchObject({ fill_days: 2, fills: 2 });
  });

  it("名单上的钱包每个结果只记第一笔，带那一刻在哪份名单上", () => {
    pool(addr(1));
    pool(addr(2), 2_000); // 做市商
    result(addr(3), 0.0001);
    relistAbility(db, NOW);
    const r = note([
      buy(addr(1), { price: 0.4, timestamp: NOW - 900 }),
      buy(addr(1), { price: 0.6, timestamp: NOW - 800 }),
      buy(addr(2)),
      buy(addr(3), { asset: "t2", outcomeIndex: 1 }),
      buy(addr(3), { asset: "t3", price: 0.97 }),
      buy(addr(4)),
    ]);
    expect(r.bets).toBe(2);
    expect(
      db
        .prepare(
          "SELECT wallet, asset, condition_id AS c, price, in_pool AS ip, in_ability AS ia FROM ability_bets ORDER BY wallet",
        )
        .all(),
    ).toEqual([
      { wallet: addr(1), asset: "t1", c: "0xc1", price: 0.4, ip: 1, ia: 0 },
      { wallet: addr(3), asset: "t2", c: "0xc1", price: 0.5, ip: 0, ia: 1 },
    ]);
  });

  it("处理过的一段不再算；买卖有一边没抓到的窗口跳过", () => {
    const w = addr(1);
    note([buy(w)]);
    expect(note([buy(w)], NOW + 60).fills).toBe(0);
    expect(
      noteAbilityTrades({
        db,
        trades: [buy(w)],
        windowAtSec: NOW + 9_000,
        effectiveSinceSec: 0,
        sideFailed: true,
      }).fills,
    ).toBe(0);
    expect(wallet(w)).toMatchObject({ fills: 1 });
  });
});

describe("pickAbilityWallets", () => {
  it("没测过的先、池子在前；做市商、出手天数不够的、刚测过的不测", () => {
    pool(addr(1));
    pool(addr(2), 5_000);
    pool(addr(3));
    result(addr(3), 0.5, { tested: NOW - 8 * DAY });
    pool(addr(4));
    result(addr(4), 0.5);
    result(addr(5), 0.5, { tested: null, status: null });
    note([buy(addr(6))]);
    expect(pickAbilityWallets(db, NOW)).toEqual([addr(1), addr(5), addr(3)]);
  });

  it("没读到的 6 小时后再试", () => {
    pool(addr(1));
    result(addr(1), 0.5, { status: "error", tested: NOW - 7 * 3600 });
    expect(pickAbilityWallets(db, NOW)).toEqual([addr(1)]);
    result(addr(1), 0.5, { status: "error", tested: NOW - 3600 });
    expect(pickAbilityWallets(db, NOW)).toEqual([]);
  });
});

describe("relistAbility", () => {
  it("一起过错误率控制；事件太少的、太久没出手的不上；掉线的拿下来", () => {
    result(addr(1), 0.0001);
    result(addr(2), 0.001);
    result(addr(3), 0.4);
    result(addr(4), 0.0001, { events: 10 });
    result(addr(5), 0.0001, { seen: NOW - 40 * DAY });
    expect(relistAbility(db, NOW)).toBe(2);
    expect(wallet(addr(1))).toMatchObject({ listed: 1, listed_at: NOW });
    expect(
      db
        .prepare("SELECT value FROM config WHERE key = ?")
        .get(ABILITY_SINCE_KEY),
    ).toEqual({ value: String(NOW) });
    result(addr(1), 0.6, {});
    db.prepare("UPDATE ability_wallets SET listed = 1 WHERE wallet = ?").run(
      addr(1),
    );
    expect(relistAbility(db, NOW + 60)).toBe(1);
    expect(wallet(addr(1))).toMatchObject({ listed: 0, listed_at: null });
    // 一直在名单上的，上榜时刻不变。
    expect(wallet(addr(2))).toMatchObject({ listed: 1, listed_at: NOW });
  });
});

describe("runAbilityPass", () => {
  const f = (o: Partial<AbilityFetch> = {}): AbilityFetch => ({
    positions: [],
    truncated: false,
    from: NOW - 365 * DAY,
    lastEntryAt: NOW - DAY,
    ...o,
  });
  const wins = (n: number, k: number) =>
    Array.from({ length: n }, (_, i) => ({
      event: `e${i}`,
      shares: 100,
      avg: 0.5,
      pnl: i < k ? 50 : -50,
      held: true,
    }));

  it("写结果、排名单；没读到的只记试过；取不完又只看到两个月的算自动化", async () => {
    for (let i = 1; i <= 4; i++) pool(addr(i));
    const r = await runAbilityPass({
      db,
      nowSec: NOW,
      fetchPositions: async (w) => {
        if (w === addr(1)) return f({ positions: wins(100, 75) });
        if (w === addr(2)) return f({ positions: wins(10, 9) });
        if (w === addr(3))
          return f({
            positions: wins(100, 75),
            truncated: true,
            from: NOW - 60 * DAY,
          });
        throw new Error("boom");
      },
    });
    expect(r).toMatchObject({ tested: 3, failed: 1, listed: 1 });
    expect(wallet(addr(1))).toMatchObject({
      status: "ok",
      events: 100,
      pnl: 2_500,
      listed: 1,
    });
    expect(wallet(addr(2)).status).toBe("thin");
    expect(wallet(addr(3)).status).toBe("busy");
    expect(wallet(addr(4))).toMatchObject({ status: "error", p: null });
    const rep = loadAbilityReport(db, NOW);
    expect(rep).toMatchObject({
      candidates: 4,
      tested: 4,
      listed: 1,
      overlap: 1,
      pool: 4,
      poolTested: 1,
      status: { ok: 1, thin: 1, busy: 1, error: 1 },
    });
    expect(rep.rows[0]).toMatchObject({ wallet: addr(1), inPool: true });
    // 都测过了：下一轮没有要测的。
    expect(
      await runAbilityPass({
        db,
        nowSec: NOW + 60,
        fetchPositions: async () => f(),
      }),
    ).toBeNull();
  });

  it("名单上的钱包这次没读到，结果留着、不下名单", async () => {
    result(addr(1), 0.0001, { tested: NOW - 8 * DAY });
    relistAbility(db, NOW);
    const r = await runAbilityPass({
      db,
      nowSec: NOW,
      fetchPositions: async () => {
        throw new Error("boom");
      },
    });
    expect(r).toMatchObject({ failed: 1, listed: 1 });
    expect(wallet(addr(1))).toMatchObject({ status: "ok", listed: 1 });
  });

  it("清掉很久没出手也没再测的，池子里的不清", async () => {
    const old = { seen: NOW - 200 * DAY, tested: NOW - 200 * DAY };
    result(addr(1), 0.5, old);
    result(addr(2), 0.5, old);
    pool(addr(2));
    await runAbilityPass({
      db,
      nowSec: NOW,
      limit: 0,
      fetchPositions: async () => f(),
    });
    expect(wallet(addr(1))).toBeUndefined();
    expect(wallet(addr(2))).toBeDefined();
  });
});

const meta = (o: Partial<MarketMeta>): MarketMeta =>
  ({
    closed: true,
    umaDisputed: null,
    outcomePrices: [1, 0],
    ...o,
  }) as MarketMeta;

describe("并排成绩", () => {
  const seed = (n: number, abilityWins: number, poolWins: number) => {
    db.prepare("INSERT INTO config (key, value) VALUES (?, ?)").run(
      ABILITY_SINCE_KEY,
      String(NOW - 31 * DAY),
    );
    const ins = db.prepare(
      `INSERT INTO ability_bets (wallet, asset, condition_id, outcome_index, event_slug, ts, price, usd, in_pool, in_ability, resolved, resolution_price)
       VALUES (?, ?, ?, 0, ?, ?, 0.5, 5000, ?, ?, 1, ?)`,
    );
    for (let i = 0; i < n; i++) {
      ins.run(
        "a",
        `a${i}`,
        `ca${i}`,
        `ea${i}`,
        NOW - DAY,
        0,
        1,
        +(i < abilityWins),
      );
      ins.run(
        "p",
        `p${i}`,
        `cp${i}`,
        `ep${i}`,
        NOW - DAY,
        1,
        0,
        +(i < poolWins),
      );
    }
    // 名单出来之前记的不算。
    ins.run("p", "old", "old", "old", NOW - 90 * DAY, 1, 0, 1);
  };

  it("结算按市场写回，没结算的隔一小时再查", async () => {
    pool(addr(1));
    note([
      buy(addr(1)),
      buy(addr(1), { asset: "t2", conditionId: "0xC2", outcomeIndex: 1 }),
      buy(addr(1), { asset: "t3", conditionId: "0xC3" }),
    ]);
    const asked: string[][] = [];
    const getMeta = async (cids: string[]) => {
      asked.push([...cids].sort());
      return {
        "0xC1": meta({}),
        "0xc2": meta({}),
        "0xc3": meta({ closed: false }),
      };
    };
    expect(await settleAbilityBets(db, getMeta, NOW)).toEqual({
      markets: 3,
      settled: 2,
    });
    expect(
      db
        .prepare(
          "SELECT asset, resolution_price AS rp FROM ability_bets WHERE resolved = 1 ORDER BY asset",
        )
        .all(),
    ).toEqual([
      { asset: "t1", rp: 1 },
      { asset: "t2", rp: 0 },
    ]);
    expect((await settleAbilityBets(db, getMeta, NOW + 60)).markets).toBe(0);
    expect((await settleAbilityBets(db, getMeta, NOW + 3_700)).markets).toBe(1);
    expect(asked[1]).toEqual(["0xc3"]);
  });

  it("新名单明显更好：可以开", () => {
    seed(200, 130, 100);
    const c = compareAbility(db, NOW);
    expect(c.days).toBe(31);
    expect(c.ability.excess.ret).toBeCloseTo(0.15);
    expect(c.pool).toMatchObject({ bets: 200, won: 100, expected: 100 });
    expect(c.verdict).toBe("better");
    expect(abilityGate(c)).toMatchObject({ verdict: "ready" });
  });

  it("差距在运气范围内、更差、事件不够、天数不够，都不开", () => {
    seed(200, 104, 100);
    const luck = compareAbility(db, NOW);
    expect(luck.verdict).toBe("luck");
    expect(abilityGate(luck).verdict).toBe("wait");
    const early = compareAbility(db, NOW - 11 * DAY);
    expect(abilityGate(early)).toMatchObject({ verdict: "wait", waitDays: 10 });
    db.exec("DELETE FROM ability_bets; DELETE FROM config");
    seed(200, 70, 100);
    expect(compareAbility(db, NOW).verdict).toBe("worse");
    db.exec("DELETE FROM ability_bets; DELETE FROM config");
    seed(20, 20, 10);
    expect(abilityGate(compareAbility(db, NOW)).verdict).toBe("thin");
    db.exec("DELETE FROM config");
    expect(compareAbility(db, NOW).verdict).toBe("none");
  });

  it("门槛和规则一致", () => {
    expect(ABILITY_GATE).toEqual({
      days: ABILITY_RULES.compareDays,
      events: ABILITY_RULES.compareMinEvents,
    });
  });
});

describe("alertSmartTags", () => {
  const list = (n: number) => {
    for (let i = 0; i < n; i++) result(addr(100 + i), 0.0001);
    relistAbility(db, NOW);
    db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run(
      ABILITY_RUN_KEY,
      JSON.stringify({ at: NOW }),
    );
  };
  const tags = (at = NOW) =>
    Object.keys(
      alertSmartTags(
        db,
        [addr(1), addr(2), addr(100), addr(500)],
        getSmartTags,
        at,
      ),
    ).sort();

  it("开关关着时就是现在的池子；开着时认名单和白名单", () => {
    pool(addr(1));
    pool(addr(2));
    db.prepare(
      "UPDATE smart_wallets SET is_whitelist = 1 WHERE address = ?",
    ).run(addr(2));
    list(20);
    expect(tags()).toEqual([addr(1), addr(2)]);
    setAbilityLive(db, true);
    expect(tags()).toEqual([addr(2), addr(100)]);
    // 48 小时没更新：退回现在的池子。
    expect(tags(NOW + 49 * 3600)).toEqual([addr(1), addr(2)]);
  });

  it("名单不足 20 个时退回现在的池子；改动记进开关记录", () => {
    pool(addr(1));
    list(19);
    setAbilityLive(db, true);
    expect(tags()).toEqual([addr(1)]);
    expect(
      db.prepare("SELECT key, from_value, to_value FROM switch_log").all(),
    ).toEqual([{ key: "ability_list_live", from_value: "关", to_value: "开" }]);
  });
});

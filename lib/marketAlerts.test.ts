import { afterEach, describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import { MARKET_ALERT_COOLDOWN_SEC } from "./marketAlertRules";
import {
  activeMarketRules,
  marketAlertLogLine,
  runMarketAlerts,
  type AlertLookup,
} from "./marketAlerts";
import type { SnapshotRow } from "./marketSnapshot";
import {
  listNotifications,
  matchWatchRule,
  saveWatchRule,
  type NotificationEvent,
} from "./notifications";
import { grantPlan, upsertUserByTgChat } from "./users";

const NOW = 1_791_612_000;
const T0 = NOW + 600;
const C = "0x" + "c".repeat(64);
const D = "0x" + "d".repeat(64);
const E = "0x" + "e".repeat(64);
const dbs: DB[] = [];
afterEach(() => dbs.splice(0).forEach((db) => db.close()));

function fixture(plan: "paid" | "free" = "paid") {
  const db = openDb(":memory:");
  dbs.push(db);
  const user = upsertUserByTgChat(db, { chatId: "101" }, NOW);
  if (plan === "paid")
    grantPlan(db, { id: user.id, plan: "paid", days: 30 }, NOW);
  return { db, user };
}

interface Market {
  cid: string;
  rank?: number;
  title?: string;
  category?: string | null;
  price?: number | null;
  ch1h?: number | null;
  vol24?: number | null;
  vol1w?: number | null;
  volTotal?: number | null;
  shortWindow?: boolean;
}

/** 一轮行情快照:series_sweep 一行,这一轮读到的市场写进 market_latest(seen_at 在这一轮开始之后)。 */
function round(db: DB, ts: number, markets: Market[]) {
  db.prepare(
    "INSERT OR REPLACE INTO series_sweep (ts, started_at, ms, pages, listed, stored, complete, error) VALUES (?, ?, 1000, 10, ?, ?, 1, NULL)",
  ).run(ts, ts + 20, markets.length, markets.length);
  const put = db.prepare(
    `INSERT OR REPLACE INTO market_latest
       (condition_id, rank, seen_at, slug, title, event_slug, category, outcome0, outcome1,
        price, price1, ch1h, vol24, vol1w, vol_total, short_window)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'Yes', 'No', ?, ?, ?, ?, ?, ?, ?)`,
  );
  markets.forEach((m, i) =>
    put.run(
      m.cid,
      m.rank ?? i + 1,
      ts + 30,
      `slug-${m.cid.slice(2, 6)}`,
      m.title ?? `Market ${m.cid.slice(2, 4)}`,
      `event-${m.cid.slice(2, 6)}`,
      m.category === undefined ? "Politics" : m.category,
      m.price === undefined ? 0.5 : m.price,
      m.price == null ? null : 1 - m.price,
      m.ch1h === undefined ? 0 : m.ch1h,
      m.vol24 === undefined ? 50_000 : m.vol24,
      m.vol1w === undefined ? 140_000 : m.vol1w,
      m.volTotal === undefined ? 2_000_000 : m.volTotal,
      m.shortWindow ? 1 : 0,
    ),
  );
}

const run = (db: DB, ts: number, lookup?: AlertLookup) =>
  runMarketAlerts(db, {
    nowSec: () => ts + 60,
    lookup: lookup ?? (async () => []),
  });

const inbox = (db: DB, userId: number, ts: number) =>
  listNotifications(db, userId, ts + 60);

describe("价格穿越", () => {
  it("第一轮只记状态,穿过去推一次,一小时内翻回来不推,过了冷却再推", async () => {
    const { db, user } = fixture();
    const rule = saveWatchRule(
      db,
      user.id,
      {
        name: "C 过 60¢",
        kinds: ["price_cross"],
        conditionId: C.replace(/c/g, "C"),
        crossCents: 60,
        channels: ["inbox"],
      },
      NOW,
    );
    expect(rule.conditionId).toBe(C);
    round(db, T0, [{ cid: C, price: 0.55 }]);
    const first = await run(db, T0);
    expect(first.result).toMatchObject({ primed: 1, messages: 0 });
    round(db, T0 + 300, [{ cid: C, price: 0.58 }]);
    await run(db, T0 + 300);
    expect(inbox(db, user.id, T0 + 300)).toHaveLength(0);

    round(db, T0 + 600, [{ cid: C, price: 0.61, ch1h: 0.031, vol24: 123_456 }]);
    const hit = await run(db, T0 + 600);
    expect(hit.result).toMatchObject({
      primed: 0,
      messages: 1,
      markets: 1,
      queued: 1,
    });
    const [n] = inbox(db, user.id, T0 + 600);
    expect(n.kind).toBe("price_cross");
    expect(n.title).toBe("Market cc");
    expect(n.content).toContain("【价格穿越 · 行情提醒，不是信号】");
    expect(n.content).toContain("Yes 涨破 60¢：现价 61¢（上一轮 58¢）");
    expect(n.content).toContain("24h 成交 $123,456");
    expect(n.content).toContain("规则「C 过 60¢」");
    expect(n.eventKey).toBe(`market_alert:price_cross:${rule.id}:${T0 + 600}`);
    expect(marketAlertLogLine(hit)).toMatch(/推 1 条/);

    // 同一轮再跑一次:评估过了,什么都不做。
    expect((await run(db, T0 + 600)).skipped).toBe("done");

    round(db, T0 + 900, [{ cid: C, price: 0.59 }]);
    await run(db, T0 + 900);
    expect(inbox(db, user.id, T0 + 900)).toHaveLength(1);

    const later = T0 + 600 + MARKET_ALERT_COOLDOWN_SEC;
    round(db, later, [{ cid: C, price: 0.62 }]);
    await run(db, later);
    const both = inbox(db, user.id, later);
    expect(both).toHaveLength(2);
    expect(both[0].content).toContain("涨破 60¢：现价 62¢（上一轮 59¢）");
  });

  it("只要跌破的:涨破不推;看第二个结果的价格", async () => {
    const { db, user } = fixture();
    saveWatchRule(
      db,
      user.id,
      {
        name: "No 跌破 40¢",
        kinds: ["price_cross"],
        conditionId: C,
        crossCents: 40,
        crossOutcome: 1,
        crossDirection: "down",
        channels: ["inbox"],
      },
      NOW,
    );
    round(db, T0, [{ cid: C, price: 0.65 }]); // No 35¢
    await run(db, T0);
    round(db, T0 + 300, [{ cid: C, price: 0.55 }]); // No 45¢:涨破,不推
    await run(db, T0 + 300);
    expect(inbox(db, user.id, T0 + 300)).toHaveLength(0);
    round(db, T0 + 600, [{ cid: C, price: 0.62 }]); // No 38¢:跌破,但离上次翻转不到一小时也照推(上次没推)
    await run(db, T0 + 600);
    const [n] = inbox(db, user.id, T0 + 600);
    expect(n.content).toContain("No 跌破 40¢：现价 38¢（上一轮 45¢）");
  });

  it("不在前 1,000 里的市场按 id 补查;在的就不问;问不到的这一轮不动状态", async () => {
    const { db, user } = fixture();
    saveWatchRule(
      db,
      user.id,
      {
        name: "D",
        kinds: ["price_cross"],
        conditionId: D,
        crossCents: 30,
        channels: ["inbox"],
      },
      NOW,
    );
    const asked: string[][] = [];
    const quote =
      (price: number | null): AlertLookup =>
      async (ids) => {
        asked.push(ids);
        if (price == null) return [];
        return [
          {
            conditionId: D,
            title: "Market D",
            slug: "market-d",
            eventSlug: "event-d",
            outcome0: "Yes",
            outcome1: "No",
            price,
            price1: 1 - price,
            ch1h: 0,
            vol24: 900,
            vol1w: 5_000,
            volTotal: 80_000,
            shortWindow: false,
          } as SnapshotRow,
        ];
      };
    round(db, T0, [{ cid: C }]);
    const first = await run(db, T0, quote(0.35));
    expect(first.lookup).toEqual({ wanted: 1, asked: 1, found: 1 });
    expect(asked).toEqual([[D]]);
    round(db, T0 + 300, [{ cid: C }]);
    await run(db, T0 + 300, quote(null)); // 问不到:读不到,状态不动
    round(db, T0 + 600, [{ cid: C }]);
    await run(db, T0 + 600, quote(0.28));
    const [n] = inbox(db, user.id, T0 + 600);
    expect(n.content).toContain("Yes 跌破 30¢：现价 28¢（上一轮 35¢）");
    expect(n.title).toBe("Market D");

    // 这一轮 D 进了前 1,000:读 market_latest,不再问 gamma。
    round(db, T0 + 900, [{ cid: C }, { cid: D, price: 0.29 }]);
    const inTop = await run(db, T0 + 900, quote(0.99));
    expect(inTop.lookup).toEqual({ wanted: 0, asked: 0, found: 0 });
    expect(asked).toHaveLength(3);

    // 规则删了:补查的读数和状态都不留。
    db.prepare("DELETE FROM watch_rules").run();
    round(db, T0 + 1200, [{ cid: C }]);
    await run(db, T0 + 1200, quote(0.5));
    expect(
      db.prepare("SELECT COUNT(*) AS n FROM market_alert_quotes").get(),
    ).toEqual({ n: 0 });
    expect(
      db.prepare("SELECT COUNT(*) AS n FROM market_alert_state").get(),
    ).toEqual({ n: 0 });
  });

  it("点名的市场多过每轮的补查上限时轮着问,每个都轮得到", async () => {
    const { db, user } = fixture();
    const A = "0x" + "a".repeat(64);
    for (const cid of [E, A, D]) {
      saveWatchRule(
        db,
        user.id,
        {
          name: cid.slice(2, 4),
          kinds: ["price_cross"],
          conditionId: cid,
          crossCents: 50,
          channels: ["inbox"],
        },
        NOW,
      );
    }
    const asked: string[][] = [];
    const lookup: AlertLookup = async (ids) => {
      asked.push(ids);
      return [];
    };
    for (const ts of [T0, T0 + 300, T0 + 600]) {
      round(db, ts, [{ cid: C }]);
      const r = await runMarketAlerts(db, {
        nowSec: () => ts + 60,
        lookup,
        maxLookups: 2,
      });
      expect(r.lookup).toEqual({ wanted: 3, asked: 2, found: 0 });
    }
    expect(asked).toEqual([
      [A, D],
      [E, A],
      [D, E],
    ]);
  });
});

describe("1 小时异动和成交放量", () => {
  it("扫整张总表:一轮一条消息列出新够门槛的,大的在前;$10k 以下、短周期盘不看", async () => {
    const { db, user } = fixture();
    saveWatchRule(
      db,
      user.id,
      { name: "大动", kinds: ["price_move"], movePp: 5, channels: ["inbox"] },
      NOW,
    );
    const A = "0x" + "a".repeat(64);
    const B = "0x" + "b".repeat(64);
    round(db, T0, [
      { cid: A, ch1h: 0.07 },
      { cid: B, ch1h: 0.02 },
      { cid: C, ch1h: 0.09, vol24: 5_000 },
      { cid: D, ch1h: 0.2, shortWindow: true },
    ]);
    await run(db, T0); // A 已经够了:只记状态
    round(db, T0 + 300, [
      { cid: A, ch1h: 0.071 },
      { cid: B, ch1h: -0.06, price: 0.3 },
      { cid: C, ch1h: 0.09, vol24: 5_000 },
      { cid: D, ch1h: 0.25, shortWindow: true },
      { cid: E, ch1h: 0.08, price: 0.62, title: "Market E" },
    ]);
    const r = await run(db, T0 + 300);
    expect(r.result).toMatchObject({ messages: 1, markets: 2 });
    const [n] = inbox(db, user.id, T0 + 300);
    expect(n.kind).toBe("price_move");
    expect(n.title).toBe("2 个市场 1 小时变动 5 个百分点以上");
    const lines = n.content.split("\n");
    const e = lines.findIndex((l) => l.startsWith("· Market E"));
    const b = lines.findIndex((l) => l.startsWith("· Market bb"));
    expect(e).toBeGreaterThan(0);
    expect(b).toBeGreaterThan(e);
    expect(lines[e]).toBe("· Market E：Yes 62¢，1 小时 +8.0 个百分点");
    expect(lines[b]).toBe("· Market bb：Yes 30¢，1 小时 −6.0 个百分点");

    // 还够的不再推;掉下去又回来,冷却之内也不推。
    round(db, T0 + 600, [
      { cid: A, ch1h: 0.07 },
      { cid: B, ch1h: -0.01 },
      { cid: E, ch1h: 0.09 },
    ]);
    await run(db, T0 + 600);
    round(db, T0 + 900, [
      { cid: A, ch1h: 0.07 },
      { cid: B, ch1h: -0.07 },
      { cid: E, ch1h: 0.09 },
    ]);
    await run(db, T0 + 900);
    expect(inbox(db, user.id, T0 + 900)).toHaveLength(1);
  });

  it("只看涨、按品类和 24h 成交筛;点名一个市场的放量规则", async () => {
    const { db, user } = fixture();
    saveWatchRule(
      db,
      user.id,
      {
        name: "体育大涨",
        kinds: ["price_move"],
        movePp: 5,
        moveDirection: "up",
        categories: ["Sports"],
        minUsd: 100_000,
        channels: ["inbox"],
      },
      NOW,
    );
    saveWatchRule(
      db,
      user.id,
      {
        name: "E 放量",
        kinds: ["volume_surge"],
        conditionId: E,
        surgeRatio: 2,
        channels: ["inbox"],
      },
      NOW,
    );
    const S1 = "0x" + "1".repeat(64);
    const S2 = "0x" + "2".repeat(64);
    const S3 = "0x" + "3".repeat(64);
    round(db, T0, [{ cid: E, vol24: 30_000, vol1w: 140_000 }]);
    await run(db, T0);
    round(db, T0 + 300, [
      {
        cid: S1,
        category: "Sports",
        ch1h: 0.06,
        vol24: 200_000,
        vol1w: 1_400_000,
      },
      {
        cid: S2,
        category: "Sports",
        ch1h: -0.09,
        vol24: 200_000,
        vol1w: 1_400_000,
      },
      { cid: S3, category: "Sports", ch1h: 0.08, vol24: 60_000 },
      {
        cid: C,
        category: "Politics",
        ch1h: 0.2,
        vol24: 500_000,
        vol1w: 3_500_000,
      },
      // 50k ÷ (140k / 7) = 2.5 倍。
      { cid: E, vol24: 50_000, vol1w: 140_000, price: 0.41, title: "Market E" },
    ]);
    await run(db, T0 + 300);
    const all = inbox(db, user.id, T0 + 300);
    expect(all.map((n) => n.kind).sort()).toEqual([
      "price_move",
      "volume_surge",
    ]);
    const move = all.find((n) => n.kind === "price_move")!;
    expect(move.title).toBe("Market 11");
    expect(move.content).toContain("Yes 50¢，1 小时 +6.0 个百分点");
    const surge = all.find((n) => n.kind === "volume_surge")!;
    expect(surge.title).toBe("Market E");
    expect(surge.content).toContain(
      "24h 成交 $50,000，7 日日均的 2.5 倍，Yes 41¢",
    );
  });
});

describe("规则的起点和额度", () => {
  it("改规则、暂停再恢复之后重新从第一轮开始;额度以外的规则不算", async () => {
    const { db, user } = fixture();
    const rule = saveWatchRule(
      db,
      user.id,
      {
        name: "C",
        kinds: ["price_cross"],
        conditionId: C,
        crossCents: 60,
        channels: ["inbox"],
      },
      NOW,
    );
    round(db, T0, [{ cid: C, price: 0.55 }]);
    await run(db, T0);
    // 改了线:下一轮只记状态,即使价格已经在新线上面。
    saveWatchRule(db, user.id, { ...rule, crossCents: 50 }, T0 + 100);
    round(db, T0 + 300, [{ cid: C, price: 0.56 }]);
    const edited = await run(db, T0 + 300);
    expect(edited.result).toMatchObject({ primed: 1, messages: 0 });
    round(db, T0 + 600, [{ cid: C, price: 0.45 }]);
    await run(db, T0 + 600);
    expect(inbox(db, user.id, T0 + 600)).toHaveLength(1);

    // 额度改成 1 条:第二条规则不评估,它的状态也不留。
    saveWatchRule(
      db,
      user.id,
      { name: "大动", kinds: ["price_move"], movePp: 5, channels: ["inbox"] },
      T0 + 650,
    );
    db.prepare(
      "INSERT INTO config(key,value) VALUES('notification_limits', ?)",
    ).run(JSON.stringify({ paid: { rules: 1 } }));
    expect(activeMarketRules(db, T0 + 700).map((r) => r.name)).toEqual(["C"]);
    round(db, T0 + 900, [{ cid: C, price: 0.45, ch1h: 0.3 }]);
    await run(db, T0 + 900);
    const states = db
      .prepare("SELECT DISTINCT rule_id AS id FROM market_alert_state")
      .all();
    expect(states).toEqual([{ id: rule.id }]);
  });

  it("消息只对得上算出它的那条规则;付费会员的私信排进投递队列", async () => {
    const { db, user } = fixture();
    const a = saveWatchRule(
      db,
      user.id,
      {
        name: "A",
        kinds: ["price_move"],
        movePp: 5,
        channels: ["inbox", "telegram"],
      },
      NOW,
    );
    const b = saveWatchRule(
      db,
      user.id,
      {
        name: "B",
        kinds: ["price_move", "consensus"],
        movePp: 5,
        channels: ["inbox"],
      },
      NOW,
    );
    round(db, T0, [{ cid: C, ch1h: 0 }]);
    await run(db, T0);
    round(db, T0 + 300, [{ cid: C, ch1h: 0.06 }]);
    await run(db, T0 + 300);
    const rows = db
      .prepare(
        "SELECT event_key, event_json FROM user_notifications ORDER BY event_key",
      )
      .all() as { event_key: string; event_json: string }[];
    expect(rows.map((r) => r.event_key)).toEqual([
      `market_alert:price_move:${a.id}:${T0 + 300}`,
      `market_alert:price_move:${b.id}:${T0 + 300}`,
    ]);
    const event = JSON.parse(rows[0].event_json) as NotificationEvent;
    expect(event.ruleId).toBe(a.id);
    expect(matchWatchRule(a, event)).toBe(true);
    expect(matchWatchRule(b, event)).toBe(false);
    expect(
      db.prepare("SELECT channel, status FROM notification_jobs").all(),
    ).toEqual([{ channel: "telegram", status: "pending" }]);
  });

  it("免费账户只进收件箱,晚 30 分钟", async () => {
    const { db, user } = fixture("free");
    saveWatchRule(
      db,
      user.id,
      {
        name: "C",
        kinds: ["price_cross"],
        conditionId: C,
        crossCents: 60,
        channels: ["inbox"],
      },
      NOW,
    );
    round(db, T0, [{ cid: C, price: 0.55 }]);
    await run(db, T0);
    round(db, T0 + 300, [{ cid: C, price: 0.65 }]);
    await run(db, T0 + 300);
    expect(inbox(db, user.id, T0 + 300)).toHaveLength(0);
    expect(listNotifications(db, user.id, T0 + 360 + 1800)).toHaveLength(1);
  });

  it("还没有行情快照:什么都不做", async () => {
    const { db } = fixture();
    expect((await run(db, T0)).skipped).toBe("no_round");
  });
});

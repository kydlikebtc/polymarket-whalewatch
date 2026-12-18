import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import {
  getLadderAlertRule,
  LADDER_COOLDOWN_SEC,
  LadderAlertError,
  ladderTriggered,
  readLadderAlertStatus,
  runLadderAlertPass,
  saveLadderAlertRule,
  setLadderAlerts,
} from "./ladderAlerts";
import { storeLadderRows } from "./ladderSweep";
import { grantPlan, upsertUserByTgChat } from "./users";

// 阶梯倒挂提醒（T35）：站点开关默认关、付费档、门槛按扣费后每股美分、同一条阶梯 3 小时一次、一个用户一轮一条消息。

const NOW = 1_797_600_000;
const cid = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;
let db: DB;
beforeEach(() => {
  db = openDb(":memory:");
});
afterEach(() => db.close());

const up = (n: number, x: number, bid: number, ask: number) => ({
  conditionId: cid(n),
  groupItemTitle: `↑ ${x.toLocaleString("en-US")}`,
  outcomePrices: JSON.stringify([String(bid), String(1 - bid)]),
  bestBid: bid,
  bestAsk: ask,
  active: true,
  closed: false,
  negRisk: false,
  feesEnabled: false,
});
// btc：95k 的买一 74¢ 高于 90k 的卖一 71¢，差 3¢（手续费 0）。eth：差 0.5¢。
const btc = {
  slug: "btc-hit",
  title: "What price will Bitcoin hit?",
  negRisk: false,
  markets: [
    up(1, 90_000, 0.69, 0.71),
    up(2, 95_000, 0.74, 0.76),
    up(3, 100_000, 0.1, 0.12),
  ],
};
const eth = {
  slug: "eth-hit",
  title: "What price will Ethereum hit?",
  negRisk: false,
  markets: [
    up(11, 3_000, 0.6, 0.61),
    up(12, 3_500, 0.615, 0.63),
    up(13, 4_000, 0.1, 0.12),
  ],
};

function paidUser(chat = "101") {
  const u = upsertUserByTgChat(db, { chatId: chat }, NOW - 10_000);
  grantPlan(db, { id: u.id, plan: "paid", days: 30 }, NOW - 10_000);
  return u.id;
}
const notices = () =>
  db
    .prepare(
      "SELECT kind, event_key, event_json FROM user_notifications ORDER BY id",
    )
    .all() as { kind: string; event_key: string; event_json: string }[];

describe("ladderTriggered", () => {
  it("扣费后每股差额（0–1）和门槛（美分）比，刚好等于也算", () => {
    expect(ladderTriggered(0.01, 1)).toBe(true);
    expect(ladderTriggered(0.0099, 1)).toBe(false);
    expect(ladderTriggered(0.03, 2.5)).toBe(true);
  });
});

describe("saveLadderAlertRule", () => {
  it("开关关着不能开；免费档不能开；付费档能存，关掉随时可以", () => {
    const id = paidUser();
    expect(() =>
      saveLadderAlertRule(db, id, { channels: ["inbox"] }, NOW),
    ).toThrow(LadderAlertError);
    expect(
      saveLadderAlertRule(db, id, { channels: ["inbox"], active: false }, NOW)
        .active,
    ).toBe(false);
    setLadderAlerts(db, true);
    const free = upsertUserByTgChat(db, { chatId: "202" }, NOW).id;
    expect(() =>
      saveLadderAlertRule(db, free, { channels: ["inbox"] }, NOW),
    ).toThrow(/会员/);
    const r = saveLadderAlertRule(
      db,
      id,
      { channels: ["inbox", "telegram"], cents: 2 },
      NOW,
    );
    expect(r).toMatchObject({ cents: 2, active: true, startsAt: NOW });
    expect(getLadderAlertRule(db, id)?.channels).toEqual(["inbox", "telegram"]);
  });
});

describe("runLadderAlertPass", () => {
  it("开关关着不跑", () => {
    expect(runLadderAlertPass(db, NOW).skipped).toBe("switch_off");
  });

  it("按门槛筛，一个用户一轮一条消息；同一条阶梯 3 小时内不再推，过了再推", () => {
    setLadderAlerts(db, true);
    const id = paidUser();
    saveLadderAlertRule(db, id, { channels: ["inbox"], cents: 1 }, NOW - 600);
    storeLadderRows(db, ["btc-hit", "eth-hit"], [btc, eth], NOW - 60);
    const r = runLadderAlertPass(db, NOW);
    expect(r).toMatchObject({
      skipped: null,
      rules: 1,
      ladders: 2,
      over: 1,
      notices: 1,
    });
    const [n] = notices();
    expect(n.kind).toBe("ladder_inversion");
    const ev = JSON.parse(n.event_json) as { title: string; content: string };
    expect(ev.title).toContain("What price will Bitcoin hit?");
    expect(ev.content).toContain(
      "买「↑ 90,000」卖一 71¢，卖「↑ 95,000」买一 74¢",
    );

    // 10 分钟后同一份倒挂：冷却里。
    storeLadderRows(db, ["btc-hit"], [btc], NOW + 540);
    const again = runLadderAlertPass(db, NOW + 600);
    expect(again).toMatchObject({ over: 1, cooled: 1, notices: 0 });

    // 3 小时后：再推一次。
    const later = NOW + LADDER_COOLDOWN_SEC + 60;
    storeLadderRows(db, ["btc-hit"], [btc], later - 60);
    expect(runLadderAlertPass(db, later).notices).toBe(1);
    expect(notices()).toHaveLength(2);
  });

  it("门槛调低到 0.5¢ 时两条阶梯合成一条消息；没有读数时说没读数", () => {
    setLadderAlerts(db, true);
    const id = paidUser();
    expect(runLadderAlertPass(db, NOW).skipped).toBe("no_reading");
    saveLadderAlertRule(db, id, { channels: ["inbox"], cents: 0.5 }, NOW - 600);
    storeLadderRows(db, ["btc-hit", "eth-hit"], [btc, eth], NOW - 60);
    expect(runLadderAlertPass(db, NOW)).toMatchObject({
      over: 2,
      notices: 1,
    });
    const ev = JSON.parse(notices()[0].event_json) as { title: string };
    expect(ev.title).toBe("2 条阶梯盘口倒挂，扣费后每股 0.5¢ 以上");
    expect(readLadderAlertStatus(db, NOW)).toMatchObject({
      open: true,
      rules: 1,
      users: 1,
    });
  });
});

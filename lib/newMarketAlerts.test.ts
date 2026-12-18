import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import {
  NewMarketAlertError,
  getNewMarketAlertRule,
  newMarketAlertGateText,
  readNewMarketAlertStatus,
  runNewMarketAlertPass,
  saveNewMarketAlertRule,
  setNewMarketAlerts,
} from "./newMarketAlerts";
import { recordNewMarket } from "./newMarkets";
import { grantPlan, upsertUserByTgChat } from "./users";

// 新盘首批大单提醒（T36）：站点开关默认关、付费档、门槛按金额、同一个新盘一人一次、一人一轮一条消息、游标只往前走。

const NOW = 1_797_600_000;
const CID = "0x" + "a".repeat(64);
const CID2 = "0x" + "b".repeat(64);
const OLD = "0x" + "c".repeat(64);
let db: DB;
beforeEach(() => {
  db = openDb(":memory:");
});
afterEach(() => db.close());

function paidUser(chat = "101") {
  const u = upsertUserByTgChat(db, { chatId: chat }, NOW - 10_000);
  grantPlan(db, { id: u.id, plan: "paid", days: 30 }, NOW - 10_000);
  return u.id;
}
function newMarket(
  cid: string,
  firstSeen: number,
  q = `Question ${cid.slice(2, 4)}`,
) {
  recordNewMarket(
    db,
    {
      conditionId: cid,
      marketId: "1",
      question: q,
      slug: null,
      eventSlug: null,
      eventTitle: null,
      outcomes: ["Yes", "No"],
      assets: ["1", "2"],
      tags: [],
      tsMs: null,
    },
    firstSeen,
  );
}
function alert(
  type: string,
  cid: string,
  ts: number,
  usd: number,
  wallet = "0xAbCdEf0000000000000000000000000000001234",
) {
  db.prepare(
    "INSERT INTO alerts(type, dedup_key, payload, created_at) VALUES(?, ?, ?, ?)",
  ).run(
    type,
    `${cid}:${ts}:${usd}`,
    JSON.stringify({
      conditionId: cid.toUpperCase().replace("0X", "0x"),
      proxyWallet: wallet,
      size: usd / 0.5,
      price: 0.5,
      side: "BUY",
      outcome: "Yes",
    }),
    ts,
  );
}
const notices = () =>
  db
    .prepare(
      "SELECT kind, event_key, event_json FROM user_notifications ORDER BY id",
    )
    .all() as {
    kind: string;
    event_key: string;
    event_json: string;
  }[];

describe("saveNewMarketAlertRule", () => {
  it("开关关着不能开；免费档不能开；付费档能存（默认 $10,000），关掉随时可以；金额有上下限", () => {
    const id = paidUser();
    expect(() =>
      saveNewMarketAlertRule(db, id, { channels: ["inbox"] }, NOW),
    ).toThrow(NewMarketAlertError);
    expect(
      saveNewMarketAlertRule(
        db,
        id,
        { channels: ["inbox"], active: false },
        NOW,
      ).active,
    ).toBe(false);
    setNewMarketAlerts(db, true);
    const r = saveNewMarketAlertRule(
      db,
      id,
      { channels: ["inbox", "telegram"] },
      NOW,
    );
    expect(r).toMatchObject({
      minUsd: 10_000,
      channels: ["inbox", "telegram"],
      active: true,
    });
    expect(() =>
      saveNewMarketAlertRule(db, id, { channels: ["inbox"], minUsd: 10 }, NOW),
    ).toThrow("设置不对");
    const free = upsertUserByTgChat(db, { chatId: "202" }, NOW).id;
    expect(() =>
      saveNewMarketAlertRule(db, free, { channels: ["inbox"] }, NOW),
    ).toThrow("需要有效会员");
    expect(() =>
      saveNewMarketAlertRule(db, id, { channels: ["discord"] }, NOW),
    ).toThrow("Discord");
    expect(getNewMarketAlertRule(db, id)?.channels).toEqual([
      "inbox",
      "telegram",
    ]);
  });
});

describe("runNewMarketAlertPass", () => {
  it("第一次只挪游标；开关关着只挪游标；开着按门槛、新盘 24 小时内、一人一新盘一次", () => {
    const id = paidUser();
    newMarket(CID, NOW - 3600);
    newMarket(CID2, NOW - 600);
    newMarket(OLD, NOW - 30 * 3600);
    alert("large", CID, NOW - 3000, 50_000); // 开之前：第一次跑只挪游标
    expect(runNewMarketAlertPass(db, NOW).skipped).toBe("first_run");
    alert("large", CID, NOW - 2000, 50_000);
    expect(runNewMarketAlertPass(db, NOW).skipped).toBe("switch_off");
    setNewMarketAlerts(db, true);
    saveNewMarketAlertRule(
      db,
      id,
      { channels: ["inbox"], minUsd: 20_000 },
      NOW - 1500,
    );
    alert("large", CID, NOW - 1000, 25_000);
    alert("smart", CID, NOW - 900, 90_000); // 同一个新盘：只列最早的一笔
    alert("large", CID2, NOW - 500, 5_000); // 不够门槛
    alert("large", OLD, NOW - 400, 90_000); // 上线超过 24 小时
    alert("consensus", CID2, NOW - 300, 90_000); // 不是大单
    alert("large", "0x" + "d".repeat(64), NOW - 200, 90_000); // 不是新盘
    const r = runNewMarketAlertPass(db, NOW);
    expect(r).toMatchObject({ skipped: null, hits: 3, rules: 1, notices: 1 });
    const n = notices();
    expect(n).toHaveLength(1);
    expect(n[0].kind).toBe("new_market_whale");
    const ev = JSON.parse(n[0].event_json);
    expect(ev.title).toBe("新盘首批大单 $25,000：Question aa");
    expect(ev.content).toContain(
      "上线 43 分钟后 0xabcd…1234 买入「Yes」 $25,000 @ 50¢",
    );
    // 同一个新盘再来大单：不再提醒；另一个新盘够门槛：提醒
    alert("large", CID, NOW + 100, 80_000);
    alert("large", CID2, NOW + 120, 30_000);
    expect(runNewMarketAlertPass(db, NOW + 300)).toMatchObject({
      hits: 2,
      notices: 1,
    });
    const second = JSON.parse(notices()[1].event_json);
    expect(second.title).toContain("Question bb");
    expect(runNewMarketAlertPass(db, NOW + 600)).toMatchObject({
      scanned: 0,
      hits: 0,
      notices: 0,
    });
  });

  it("状态和关口文字", () => {
    const id = paidUser();
    setNewMarketAlerts(db, true);
    saveNewMarketAlertRule(db, id, { channels: ["inbox"] }, NOW);
    const s = readNewMarketAlertStatus(db, NOW);
    expect(s).toMatchObject({ open: true, rules: 1, users: 1 });
    expect(newMarketAlertGateText(s)).toBe(
      "开着新盘首批大单提醒的 1 人（1 条规则）",
    );
  });
});

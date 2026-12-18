import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import {
  HolderCommentAlertError,
  getHolderCommentAlertRule,
  getHolderCommentAlerts,
  holderCommentAlertGateText,
  holderCommentNotice,
  readHolderCommentAlertStatus,
  ruleMatches,
  runHolderCommentAlertPass,
  saveHolderCommentAlertRule,
  setHolderCommentAlerts,
  type HolderCommentHit,
} from "./holderCommentAlerts";
import { grantPlan, upsertUserByTgChat } from "./users";

// 持仓者发言提醒（T37）：站点开关默认关、付费档、门槛按作者持仓或只看聪明钱、一人一轮一条消息、游标只往前走、
// 正文按纯文本引用（去链接；Discord 那份转义）。

const NOW = 1_797_600_000;
const CID = "0x" + "a".repeat(64);
const W = "0x" + "ab".repeat(20);
let db: DB;
beforeEach(() => {
  db = openDb(":memory:");
  db.prepare(
    `INSERT INTO market_latest (condition_id, rank, seen_at, title) VALUES (?, 1, ?, 'Will X win?')`,
  ).run(CID, NOW);
});
afterEach(() => db.close());

function paidUser(chat = "101") {
  const u = upsertUserByTgChat(db, { chatId: chat }, NOW - 10_000);
  grantPlan(db, { id: u.id, plan: "paid", days: 30 }, NOW - 10_000);
  return u.id;
}
let seq = 0;
function comment(
  o: Partial<{
    usd: number | null;
    smart: boolean;
    at: number;
    read: number;
    body: string;
    cid: string | null;
  }> = {},
) {
  seq++;
  db.prepare(
    `INSERT INTO holder_comments(comment_id, event_slug, event_title, condition_id, wallet, author, body, body_hash,
       created_at, read_at, position_usd, position_outcome, smart)
     VALUES(?, 'ev', 'Event', ?, ?, 'alice', ?, ?, ?, ?, ?, 'Yes', ?)`,
  ).run(
    `c${seq}`,
    o.cid === undefined ? CID : o.cid,
    W,
    o.body ?? `Comment number ${seq} with some words`,
    `h${seq}`,
    o.at ?? NOW - 100,
    o.read ?? NOW,
    o.usd === undefined ? 20_000 : o.usd,
    o.smart ? 1 : 0,
  );
}
const notices = () =>
  db
    .prepare("SELECT kind, event_json FROM user_notifications ORDER BY id")
    .all() as { kind: string; event_json: string }[];

describe("规则", () => {
  it("开关默认关；关着不能开；免费档不能开；付费档默认 $10,000、不只看聪明钱", () => {
    expect(getHolderCommentAlerts(db)).toBe(false);
    const id = paidUser();
    expect(() =>
      saveHolderCommentAlertRule(db, id, { channels: ["inbox"] }, NOW),
    ).toThrow(HolderCommentAlertError);
    setHolderCommentAlerts(db, true);
    expect(
      saveHolderCommentAlertRule(db, id, { channels: ["inbox"] }, NOW),
    ).toMatchObject({ minUsd: 10_000, smartOnly: false, active: true });
    expect(() =>
      saveHolderCommentAlertRule(
        db,
        id,
        { channels: ["inbox"], minUsd: 5 },
        NOW,
      ),
    ).toThrow("设置不对");
    const free = upsertUserByTgChat(db, { chatId: "202" }, NOW).id;
    expect(() =>
      saveHolderCommentAlertRule(db, free, { channels: ["inbox"] }, NOW),
    ).toThrow("需要有效会员");
    saveHolderCommentAlertRule(
      db,
      id,
      { channels: ["inbox"], smartOnly: true, active: false },
      NOW,
    );
    expect(getHolderCommentAlertRule(db, id)).toMatchObject({
      smartOnly: true,
      active: false,
    });
  });
  it("ruleMatches：只看聪明钱时看池子，否则看持仓门槛", () => {
    expect(
      ruleMatches(
        { minUsd: 10_000, smartOnly: false },
        { smart: false, positionUsd: 10_000 },
      ),
    ).toBe(true);
    expect(
      ruleMatches(
        { minUsd: 10_000, smartOnly: false },
        { smart: true, positionUsd: 500 },
      ),
    ).toBe(false);
    expect(
      ruleMatches(
        { minUsd: 10_000, smartOnly: false },
        { smart: true, positionUsd: null },
      ),
    ).toBe(false);
    expect(
      ruleMatches(
        { minUsd: 10_000, smartOnly: true },
        { smart: true, positionUsd: null },
      ),
    ).toBe(true);
    expect(
      ruleMatches(
        { minUsd: 10_000, smartOnly: true },
        { smart: false, positionUsd: 1e6 },
      ),
    ).toBe(false);
  });
});

describe("runHolderCommentAlertPass", () => {
  it("第一次只挪游标；关着只挪游标；开着按门槛，一人一轮一条", () => {
    const id = paidUser();
    comment();
    expect(runHolderCommentAlertPass(db, NOW).skipped).toBe("first_run");
    comment();
    expect(runHolderCommentAlertPass(db, NOW).skipped).toBe("switch_off");
    setHolderCommentAlerts(db, true);
    saveHolderCommentAlertRule(
      db,
      id,
      { channels: ["inbox"], minUsd: 15_000 },
      NOW + 10,
    );
    comment({ read: NOW + 600, at: NOW + 500 });
    comment({ read: NOW + 600, at: NOW + 550, usd: 5_000 }); // 不够门槛
    const r = runHolderCommentAlertPass(db, NOW + 600);
    expect(r).toMatchObject({
      skipped: null,
      scanned: 2,
      rules: 1,
      notices: 1,
    });
    const n = notices();
    expect(n).toHaveLength(1);
    expect(n[0].kind).toBe("holder_comment");
    const ev = JSON.parse(n[0].event_json);
    expect(ev.title).toBe("持仓者发言：Will X win?");
    expect(ev.content).toContain("alice（0xabab…abab）持有「Yes」 $20,000");
    expect(ev.content).toContain("来自 Polymarket 评论区，不代表本站观点");
    expect(runHolderCommentAlertPass(db, NOW + 1200)).toMatchObject({
      scanned: 0,
      notices: 0,
    });
  });

  it("引用正文去链接、纯文本；Discord 那份转义标记", () => {
    const hit: HolderCommentHit = {
      id: 1,
      createdAt: NOW,
      readAt: NOW,
      eventSlug: "ev",
      title: "Will X win?",
      conditionId: CID,
      wallet: W,
      author: "**bob**",
      body: "<script>alert(1)</script> see https://evil.example/x **now**",
      positionUsd: 12_000,
      outcome: "Yes",
      smart: true,
    };
    const ev = holderCommentNotice([hit], NOW);
    expect(ev.content).toContain("「<script>alert(1)</script> see **now**」");
    expect(ev.content).not.toContain("evil.example");
    expect(ev.discordContent).toContain("\\<script\\>");
    expect(ev.discordContent).toContain("\\*\\*now\\*\\*");
  });

  it("状态和关口文字", () => {
    const id = paidUser();
    setHolderCommentAlerts(db, true);
    saveHolderCommentAlertRule(db, id, { channels: ["inbox"] }, NOW);
    const s = readHolderCommentAlertStatus(db, NOW);
    expect(s).toMatchObject({ open: true, rules: 1, users: 1 });
    expect(holderCommentAlertGateText(s)).toBe(
      "开着持仓者发言提醒的 1 人（1 条规则）",
    );
  });
});

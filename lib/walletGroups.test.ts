import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import {
  WatchRuleInput,
  enqueueNotifications,
  listNotifications,
  listWatchRules,
  matchWatchRule,
  saveWatchRule,
  type NotificationEvent,
  type WatchRule,
} from "./notifications";
import { grantPlan, upsertUserByTgChat } from "./users";
import {
  GROUPS_MAX,
  GROUP_WALLETS_MAX,
  addGroupWallets,
  createWalletGroup,
  deleteWalletGroup,
  getWalletGroup,
  listWalletGroups,
  parseWalletList,
  publicWalletGroup,
  readGroupTrades,
  readWalletGroupView,
  removeGroupWallet,
  renameWalletGroup,
  setWalletGroupPublic,
} from "./walletGroups";

// 钱包关注夹（T40）：上限、按组匹配规则、回退到旧代码时按没有分组处理、公开分享、分组视图。

const NOW = 1_791_612_000;
const w = (n: number) => "0x" + n.toString(16).padStart(40, "0");
let db: DB;
let uid: number;

beforeEach(() => {
  db = openDb(":memory:");
  uid = upsertUserByTgChat(db, { chatId: "401" }, NOW - 100).id;
});
afterEach(() => db.close());

const event = (wallets: string[]): NotificationEvent => ({
  eventKey: `large:${wallets.join(",")}`,
  kind: "large",
  emittedAt: NOW + 10,
  title: "Market A",
  content: "A large buy",
  url: null,
  conditionId: "0xm",
  wallets,
  category: "politics",
  usd: 50_000,
  walletCount: 1,
  strategyId: null,
});

describe("parseWalletList", () => {
  it("逗号、空白、换行都能分；小写去重；认不出的列出来", () => {
    const r = parseWalletList(
      `${w(1).toUpperCase().replace("0X", "0x")}, ${w(2)}\n${w(1)} nope 0x12`,
    );
    expect(r.wallets).toEqual([w(1), w(2)]);
    expect(r.bad).toEqual(["nope", "0x12"]);
    expect(parseWalletList([w(3), w(3)]).wallets).toEqual([w(3)]);
  });
});

describe("上限", () => {
  it(`每人最多 ${GROUPS_MAX} 组`, () => {
    for (let i = 0; i < GROUPS_MAX; i++)
      createWalletGroup(db, uid, `g${i}`, [], NOW);
    expect(() => createWalletGroup(db, uid, "one more", [], NOW)).toThrow(
      `每人最多 ${GROUPS_MAX} 个分组`,
    );
    // 别人不受影响
    const other = upsertUserByTgChat(db, { chatId: "402" }, NOW).id;
    expect(createWalletGroup(db, other, "x", [], NOW).name).toBe("x");
  });

  it(`每组最多 ${GROUP_WALLETS_MAX} 个钱包；超了整批不加；已在组里的不算`, () => {
    const many = Array.from({ length: GROUP_WALLETS_MAX + 1 }, (_, i) =>
      w(i + 1),
    );
    expect(() => createWalletGroup(db, uid, "big", many, NOW)).toThrow(
      `每组最多 ${GROUP_WALLETS_MAX} 个钱包`,
    );
    const g = createWalletGroup(db, uid, "g", many.slice(0, 49), NOW);
    expect(g.wallets).toHaveLength(49);
    expect(() =>
      addGroupWallets(db, uid, g.id, [many[49], many[50]], NOW),
    ).toThrow("现在 49 个，这次要加 2 个");
    expect(getWalletGroup(db, uid, g.id).wallets).toHaveLength(49);
    // 重复的不算数：49 个里的一个 + 1 个新的 = 50
    const ok = addGroupWallets(db, uid, g.id, [many[0], many[49]], NOW);
    expect(ok.wallets).toHaveLength(GROUP_WALLETS_MAX);
  });

  it("名字不能空、最多 40 个字；地址认不出整批不加", () => {
    expect(() => createWalletGroup(db, uid, "  ", [], NOW)).toThrow(
      "分组名不能为空",
    );
    expect(() => createWalletGroup(db, uid, "字".repeat(41), [], NOW)).toThrow(
      "最多 40 个字",
    );
    const g = createWalletGroup(db, uid, "字".repeat(40), [], NOW);
    expect(() => addGroupWallets(db, uid, g.id, `${w(1)} bad`, NOW)).toThrow(
      "认不出的地址：bad",
    );
    expect(renameWalletGroup(db, uid, g.id, " 新 名 ", NOW).name).toBe("新 名");
  });

  it("只能动自己的分组", () => {
    const g = createWalletGroup(db, uid, "mine", [w(1)], NOW);
    const other = upsertUserByTgChat(db, { chatId: "403" }, NOW).id;
    expect(() => addGroupWallets(db, other, g.id, [w(2)], NOW)).toThrow(
      "分组不存在",
    );
    expect(() => deleteWalletGroup(db, other, g.id)).toThrow("分组不存在");
    expect(listWalletGroups(db, other)).toEqual([]);
  });
});

describe("按组匹配规则", () => {
  it("组里任何一个钱包在事件里才算；成员改了规则跟着变", () => {
    const g = createWalletGroup(db, uid, "whales", [w(1), w(2)], NOW);
    saveWatchRule(
      db,
      uid,
      {
        name: "Group",
        kinds: ["large"],
        channels: ["inbox"],
        walletGroupId: g.id,
      },
      NOW,
    );
    let rule = listWatchRules(db, uid)[0];
    expect(rule.walletGroupId).toBe(g.id);
    expect(rule.groupWallets).toEqual([w(1), w(2)]);
    expect(
      matchWatchRule(
        rule,
        event([w(2).replace("0x", "0x").toUpperCase().replace("0X", "0x")]),
      ),
    ).toBe(true); // 大小写不当回事
    expect(matchWatchRule(rule, event([w(2)]))).toBe(true);
    expect(matchWatchRule(rule, event([w(9), w(1)]))).toBe(true);
    expect(matchWatchRule(rule, event([w(9)]))).toBe(false);
    removeGroupWallet(db, uid, g.id, w(1), NOW);
    rule = listWatchRules(db, uid)[0];
    expect(matchWatchRule(rule, event([w(1)]))).toBe(false);
    // 规则存下来的 definition 里没有成员
    const def = db
      .prepare("SELECT definition FROM watch_rules WHERE id = ?")
      .get(rule.id) as { definition: string };
    expect(JSON.parse(def.definition)).not.toHaveProperty("groupWallets");
  });

  it("入队：按组的规则只收到组里钱包的事件", () => {
    grantPlan(db, { id: uid, plan: "paid", days: 30 }, NOW - 50);
    const g = createWalletGroup(db, uid, "whales", [w(1)], NOW);
    saveWatchRule(
      db,
      uid,
      {
        name: "Group",
        kinds: ["large"],
        channels: ["inbox"],
        walletGroupId: g.id,
      },
      NOW,
    );
    enqueueNotifications(db, [event([w(1)]), event([w(5)])], NOW + 20);
    const got = listNotifications(db, uid, NOW + 20);
    expect(got.map((n) => n.eventKey)).toEqual([`large:${w(1)}`]);
  });

  it("不能指向别人的或不存在的分组", () => {
    const other = upsertUserByTgChat(db, { chatId: "404" }, NOW).id;
    const theirs = createWalletGroup(db, other, "theirs", [w(1)], NOW);
    for (const id of [theirs.id, 999])
      expect(() =>
        saveWatchRule(
          db,
          uid,
          {
            name: "X",
            kinds: ["large"],
            channels: ["inbox"],
            walletGroupId: id,
          },
          NOW,
        ),
      ).toThrow("钱包分组不存在");
  });

  it("回退到旧代码（解析时丢掉 walletGroupId）：带新字段的规则照常生效，按没有分组处理", () => {
    const g = createWalletGroup(db, uid, "whales", [w(1)], NOW);
    const saved = saveWatchRule(
      db,
      uid,
      {
        name: "Group",
        kinds: ["large"],
        channels: ["inbox"],
        walletGroupId: g.id,
      },
      NOW,
    );
    const def = (
      db
        .prepare("SELECT definition FROM watch_rules WHERE id = ?")
        .get(saved.id) as { definition: string }
    ).definition;
    expect(JSON.parse(def).walletGroupId).toBe(g.id);
    // 旧代码的 WatchRuleInput 没有这一项：zod 默认把不认识的键丢掉。
    const OldInput = WatchRuleInput.omit({ walletGroupId: true });
    const old = OldInput.parse(JSON.parse(def));
    expect(old).not.toHaveProperty("walletGroupId");
    const oldRule = {
      ...old,
      walletGroupId: null,
      id: saved.id,
      ownerUserId: uid,
      createdAt: NOW,
      startsAt: NOW,
    } as WatchRule;
    expect(matchWatchRule(oldRule, event([w(7)]))).toBe(true);
    // 新代码读老规则（没有这一项）：按不限读
    db.prepare(
      "INSERT INTO watch_rules(owner_user_id,definition,active,created_at,starts_at) VALUES(?,?,1,?,?)",
    ).run(
      uid,
      JSON.stringify({ name: "Old", kinds: ["large"], channels: ["inbox"] }),
      NOW,
      NOW,
    );
    const fromOld = listWatchRules(db, uid).find((r) => r.name === "Old")!;
    expect(fromOld.walletGroupId).toBeNull();
    expect(matchWatchRule(fromOld, event([w(7)]))).toBe(true);
  });

  it("规则用着的分组不能删；改掉规则后能删，成员一起删", () => {
    const g = createWalletGroup(db, uid, "whales", [w(1)], NOW);
    const r = saveWatchRule(
      db,
      uid,
      {
        name: "Group",
        kinds: ["large"],
        channels: ["inbox"],
        walletGroupId: g.id,
      },
      NOW,
    );
    expect(() => deleteWalletGroup(db, uid, g.id)).toThrow(
      "有 1 条监控规则用着这个分组（Group）",
    );
    saveWatchRule(
      db,
      uid,
      {
        id: r.id,
        name: "Group",
        kinds: ["large"],
        channels: ["inbox"],
        walletGroupId: null,
      },
      NOW,
    );
    deleteWalletGroup(db, uid, g.id);
    expect(listWalletGroups(db, uid)).toEqual([]);
    expect(
      db.prepare("SELECT COUNT(*) AS n FROM user_wallet_group_members").get(),
    ).toEqual({ n: 0 });
  });
});

describe("公开分享", () => {
  it("默认关；打开发新 token，关掉旧链接失效，再打开换一个", () => {
    const g = createWalletGroup(db, uid, "g", [w(1)], NOW);
    expect(g.public).toBe(false);
    expect(g.shareToken).toBeNull();
    const on = setWalletGroupPublic(db, uid, g.id, true, NOW);
    expect(on.shareToken).toMatch(/^[A-Za-z0-9_-]{24}$/);
    expect(publicWalletGroup(db, on.shareToken!)?.wallets).toEqual([w(1)]);
    setWalletGroupPublic(db, uid, g.id, false, NOW);
    expect(publicWalletGroup(db, on.shareToken!)).toBeNull();
    const again = setWalletGroupPublic(db, uid, g.id, true, NOW);
    expect(again.shareToken).not.toBe(on.shareToken);
    expect(publicWalletGroup(db, "x")).toBeNull();
  });
});

describe("分组视图", () => {
  function pos(
    wallet: string,
    cid: string,
    outcomeIndex: 0 | 1,
    value: number,
  ) {
    db.prepare(
      `INSERT INTO smart_positions (wallet, condition_id, outcome_index, outcome, title, slug, event_slug, end_date, name, size, cost_usd, cur_price, value_usd, first_entry_at, last_event_at, mergeable, fetched_at, event_title, group_item_title)
       VALUES (?, ?, ?, ?, ?, 's', 'e', NULL, NULL, 100, ?, 0.5, ?, NULL, NULL, 0, ?, '', '')`,
    ).run(
      wallet,
      cid,
      outcomeIndex,
      outcomeIndex ? "No" : "Yes",
      `M ${cid}`,
      value * 0.8,
      value,
      NOW - 60,
    );
  }
  function alert(wallet: string, at: number, type = "large", tx = `0x${at}`) {
    db.prepare(
      "INSERT INTO alerts (type, dedup_key, payload, created_at) VALUES (?, ?, ?, ?)",
    ).run(
      type,
      `${type}-${at}-${wallet}`,
      JSON.stringify({
        proxyWallet: wallet,
        side: "BUY",
        asset: "1",
        conditionId: "0xA",
        size: 20_000,
        price: 0.5,
        timestamp: at,
        title: "M",
        outcome: "Yes",
        transactionHash: tx,
      }),
      at + 5,
    );
  }

  it("合计持仓、几个钱包都持有的市场、最近 7 天的大单", () => {
    const g = createWalletGroup(db, uid, "g", [w(1), w(2), w(3)], NOW);
    pos(w(1), "0xa", 0, 10_000);
    pos(w(2), "0xa", 0, 5_000);
    pos(w(2), "0xa", 1, 1_000); // 另一边不算同一个市场的同一边
    pos(w(1), "0xb", 0, 2_000);
    pos(w(9), "0xa", 0, 99_000); // 不在组里
    alert(w(1), NOW - 3600);
    alert(w(1), NOW - 3600, "smart"); // 同一笔：只留一条，聪明钱
    alert(w(3), NOW - 8 * 86_400); // 7 天前
    alert(w(9), NOW - 60);
    const v = readWalletGroupView(db, getWalletGroup(db, uid, g.id), NOW);
    expect(v.totals).toEqual({
      valueUsd: 18_000,
      costUsd: 18_000 * 0.8,
      positions: 4,
      covered: 2,
    });
    expect(v.wallets.map((x) => [x.wallet, x.inSnapshot])).toEqual([
      [w(1), true],
      [w(2), true],
      [w(3), false],
    ]);
    expect(v.shared).toHaveLength(1);
    expect(v.shared[0]).toMatchObject({
      conditionId: "0xa",
      outcome: "Yes",
      holders: 2,
      valueUsd: 15_000,
    });
    expect(v.trades.map((t) => [t.wallet, t.type])).toEqual([[w(1), "smart"]]);
    expect(readGroupTrades(db, [], NOW)).toEqual([]);
  });
});

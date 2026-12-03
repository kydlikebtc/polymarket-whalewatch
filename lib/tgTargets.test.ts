import { describe, it, expect, vi } from "vitest";
import { openDb, type DB } from "./db";
import {
  DEFAULT_TG_KINDS,
  TG_KINDS,
  addTarget,
  deleteTarget,
  listTargets,
  markSendResult,
  makeKindSender,
  makeOrderSender,
  migrateEnvTargets,
  orderTargetKey,
  resolveTargets,
  setPaused,
  TgKindsPatch,
  updateTarget,
  type TgKind,
} from "./tgTargets";
import { setPlan, setStatus, upsertUserByTgChat } from "./users";
import { TelegramPermanentError, type TgEditOutcome } from "./telegram";

const NOW = 1_800_000_000;
const ENV = {
  botToken: "envbot:AAA",
  alertChatId: "@public",
  signalChatId: "@vip",
  publicDelayMin: 15,
};

const seed = (db: DB, over: Record<string, unknown> = {}) =>
  addTarget(db, {
    label: "公开频道",
    botToken: "bot1:AAA",
    chatId: "@chan1",
    kinds: { large: true, consensus: true, strategy: false, ops: false },
    delayMin: 0,
    nowSec: NOW,
    ...over,
  } as Parameters<typeof addTarget>[1]);

describe("目标 CRUD", () => {
  it("新增后能读回,凭据不在列表里回显", () => {
    const db = openDb(":memory:");
    const id = seed(db);
    const rows = listTargets(db);
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe(id);
    expect(rows[0].label).toBe("公开频道");
    expect(rows[0].chatId).toBe("@chan1");
    // bot token 是凭据:列表结构里根本没有这个字段,不给「不小心渲染出去」
    // 留任何机会(与 x_accounts 的 access token 同一纪律)。
    expect(rows[0]).not.toHaveProperty("botToken");
    expect(JSON.stringify(rows[0])).not.toContain("bot1:AAA");
  });

  it("同一个 (bot, chat) 不能重复登记", () => {
    const db = openDb(":memory:");
    seed(db);
    expect(() => seed(db)).toThrow();
  });

  it("同一个 bot 发不同频道是两条独立目标", () => {
    const db = openDb(":memory:");
    seed(db);
    seed(db, { chatId: "@chan2", label: "VIP 群" });
    expect(listTargets(db)).toHaveLength(2);
  });

  it("改开关/延迟/名称", () => {
    const db = openDb(":memory:");
    const id = seed(db);
    updateTarget(db, id, {
      label: "改名了",
      kinds: { large: false, consensus: true, strategy: true, ops: true },
      delayMin: 30,
    });
    const row = listTargets(db)[0];
    expect(row.label).toBe("改名了");
    expect(row.kinds.large).toBe(false);
    expect(row.kinds.strategy).toBe(true);
    expect(row.delayMin).toBe(30);
  });

  it("暂停与删除", () => {
    const db = openDb(":memory:");
    const id = seed(db);
    setPaused(db, id, true);
    expect(listTargets(db)[0].paused).toBe(true);
    expect(deleteTarget(db, id)).toBe(true);
    expect(listTargets(db)).toHaveLength(0);
    expect(deleteTarget(db, 999)).toBe(false);
  });

  it("坏的 kinds JSON 回落默认,不让一行脏数据打死整个推送", () => {
    const db = openDb(":memory:");
    const id = seed(db);
    db.prepare("UPDATE tg_targets SET kinds = 'not json' WHERE id = ?").run(id);
    expect(listTargets(db)[0].kinds).toEqual(DEFAULT_TG_KINDS);
  });
});

describe("resolveTargets · 迁移后不再依赖 env", () => {
  // 旧的「env 向后兼容」一组测试已连同 env 回退分支一起删除(2026-09-15 批次 2)。
  // 它们断言的行为现在分别由这两处承担:
  //   · 「从 env 合成两条通道」→ migrateEnvTargets(见「多租户」一组)
  //   · 「沿用历史 deliveryKey」→ 同上,且那是防台账断代的硬约束
  // 而「库里一有行 env 就完全让位」这个行为**已被刻意移除** —— 它正是那颗
  // 会让第一个用户注册打断现网推送的地雷。

  it("只配了告警频道时只迁一条", () => {
    const db = openDb(":memory:");
    expect(migrateEnvTargets(db, { ...ENV, signalChatId: "" }, NOW)).toBe(1);
    expect(resolveTargets(db)).toHaveLength(1);
  });

  it("没有 bot token 时一条都不迁(功能整体未启用)", () => {
    const db = openDb(":memory:");
    expect(migrateEnvTargets(db, { ...ENV, botToken: "" }, NOW)).toBe(0);
    expect(resolveTargets(db)).toHaveLength(0);
  });

  it("暂停的目标不参与解析,但仍留在管理列表里", () => {
    const db = openDb(":memory:");
    const id = seed(db);
    seed(db, { chatId: "@chan2" });
    setPaused(db, id, true);
    expect(resolveTargets(db).map((x) => x.chatId)).toEqual(["@chan2"]);
    expect(listTargets(db)).toHaveLength(2);
  });

  it("全部暂停时结果为空 —— 那是运营者的明确意图", () => {
    const db = openDb(":memory:");
    const id = seed(db);
    setPaused(db, id, true);
    expect(resolveTargets(db)).toHaveLength(0);
  });
});

describe("按类型筛选", () => {
  it("每类只发给勾选了它的目标", () => {
    const db = openDb(":memory:");
    seed(db, {
      chatId: "@a",
      kinds: { large: true, consensus: false, strategy: false, ops: false },
    });
    seed(db, {
      chatId: "@b",
      kinds: { large: false, consensus: true, strategy: true, ops: true },
    });
    const pick = (k: TgKind) =>
      resolveTargets(db)
        .filter((t) => t.kinds[k])
        .map((t) => t.chatId);
    expect(pick("large")).toEqual(["@a"]);
    expect(pick("consensus")).toEqual(["@b"]);
    expect(pick("strategy")).toEqual(["@b"]);
    expect(pick("ops")).toEqual(["@b"]);
  });

  it("四类的键与展示元数据一一对应", () => {
    expect(TG_KINDS.map((k) => k.kind).sort()).toEqual(
      Object.keys(DEFAULT_TG_KINDS).sort(),
    );
  });
});

describe("投递健康度", () => {
  it("成功清零失败计数并记时间", () => {
    const db = openDb(":memory:");
    const id = seed(db);
    markSendResult(db, id, { ok: false, error: "boom", nowSec: NOW });
    markSendResult(db, id, { ok: false, error: "boom", nowSec: NOW });
    expect(listTargets(db)[0].consecutiveFailures).toBe(2);
    markSendResult(db, id, { ok: true, nowSec: NOW + 10 });
    const row = listTargets(db)[0];
    expect(row.consecutiveFailures).toBe(0);
    expect(row.lastOkAt).toBe(NOW + 10);
  });

  it("记录最后一条错误供后台展示(沉默是最贵的故障形态)", () => {
    const db = openDb(":memory:");
    const id = seed(db);
    markSendResult(db, id, { ok: false, error: "chat not found", nowSec: NOW });
    const row = listTargets(db)[0];
    expect(row.lastError).toBe("chat not found");
    expect(row.lastErrorAt).toBe(NOW);
  });

  it("对不存在的 id 是 no-op,不抛错", () => {
    const db = openDb(":memory:");
    expect(() =>
      markSendResult(db, 999, { ok: true, nowSec: NOW }),
    ).not.toThrow();
  });
});

describe("makeKindSender · 扇出与失败隔离", () => {
  it("同一条消息扇出到所有勾选了该类型的目标", async () => {
    const db = openDb(":memory:");
    seed(db, { chatId: "@a", kinds: { large: true } });
    seed(db, { chatId: "@b", kinds: { large: true } });
    seed(db, { chatId: "@c", kinds: { large: false, consensus: true } });
    const sent: string[] = [];
    const send = makeKindSender(db, "large", {
      sender: async (creds) => {
        sent.push(creds.chatId);
      },
    })!;
    await send("hello");
    expect(sent.sort()).toEqual(["@a", "@b"]);
  });

  it("一个目标挂了不影响其他目标 —— 部分成功视为成功,不抛不重推", async () => {
    // 这是 at-least-once 下的正确语义:已经发出去的那条不能因为另一条
    // 失败而被重推(alertEngine 的 claim 会回滚重来)。
    const db = openDb(":memory:");
    seed(db, { chatId: "@good", kinds: { large: true } });
    seed(db, { chatId: "@bad", kinds: { large: true } });
    const sent: string[] = [];
    const send = makeKindSender(db, "large", {
      sender: async (creds) => {
        if (creds.chatId === "@bad") throw new Error("chat not found");
        sent.push(creds.chatId);
      },
    })!;
    await expect(send("hi")).resolves.toBeUndefined();
    expect(sent).toEqual(["@good"]);
    // 失败的那个记了账,后台能看见。
    const bad = listTargets(db).find((t) => t.chatId === "@bad")!;
    expect(bad.consecutiveFailures).toBe(1);
    expect(bad.lastError).toContain("chat not found");
  });

  it("全部失败才抛 —— 保住 claim 回滚重试的既有语义", async () => {
    const db = openDb(":memory:");
    seed(db, { chatId: "@a", kinds: { large: true } });
    seed(db, { chatId: "@b", kinds: { large: true } });
    const send = makeKindSender(db, "large", {
      sender: async () => {
        throw new Error("down");
      },
    })!;
    await expect(send("hi")).rejects.toThrow();
  });

  it("TG 整体没配置(env 与库都空)才返回 undefined", async () => {
    const db = openDb(":memory:");
    expect(
      makeKindSender(db, "large", { sender: async () => {} }),
    ).toBeUndefined();
  });

  it("某类当前没人订阅时仍返回函数 —— 后台勾上就生效,不必重启", async () => {
    // 真实 bug:引擎启动时只建一次 sender。若按「这一类有没有订阅者」来决定
    // undefined,冷启动时空库就永久哑掉,之后在后台新增目标也不发,除非重启
    // —— 与「改完下一轮生效、无需重启」的承诺直接冲突。
    const db = openDb(":memory:");
    const id = seed(db, { chatId: "@a", kinds: { large: true, ops: false } });
    const sent: string[] = [];
    const send = makeKindSender(db, "ops", {
      sender: async (c) => {
        sent.push(c.chatId);
      },
    });
    expect(send).toBeDefined();
    await send!("nobody wants this yet");
    expect(sent).toEqual([]); // 当下确实没人订阅 → 静默 no-op
    // 运营者在后台勾上「运维通知」后,同一个 sender 立刻开始投递。
    updateTarget(db, id, { kinds: { ops: true } });
    await send!("now someone does");
    expect(sent).toEqual(["@a"]);
  });

  it("每次发送都重新解析目标 —— 后台改完下一条消息就生效", async () => {
    const db = openDb(":memory:");
    const id = seed(db, { chatId: "@a", kinds: { large: true } });
    const sent: string[] = [];
    const send = makeKindSender(db, "large", {
      sender: async (c) => {
        sent.push(c.chatId);
      },
    })!;
    await send("one");
    setPaused(db, id, true);
    seed(db, { chatId: "@b", kinds: { large: true } });
    await send("two");
    expect(sent).toEqual(["@a", "@b"]);
  });

  it("成功后清零失败计数", async () => {
    const db = openDb(":memory:");
    const id = seed(db, { chatId: "@a", kinds: { large: true } });
    markSendResult(db, id, { ok: false, error: "x", nowSec: NOW });
    const send = makeKindSender(db, "large", { sender: async () => {} })!;
    await send("hi");
    expect(listTargets(db)[0].consecutiveFailures).toBe(0);
  });
});

describe("deliveryKey · 防重投", () => {
  // signal_deliveries 主键是 (signal_id, event, channel)。换 channel 键 =
  // 历史上投过的信号全被判为「本通道没投过」→ 整批重发。所以从 env 迁过来的
  // 那两行必须在 delivery_key 列里把现网原键原样带上。
  it("迁移沿用现网原键 tg_paid / tg_public", () => {
    const db = openDb(":memory:");
    migrateEnvTargets(db, ENV, NOW);
    const t = resolveTargets(db);
    expect(t.find((x) => x.chatId === "@public")!.deliveryKey).toBe(
      "tg_public",
    );
    expect(t.find((x) => x.chatId === "@vip")!.deliveryKey).toBe("tg_paid");
  });

  it("库里新建的目标用 tg:<id>,与历史键不撞", () => {
    const db = openDb(":memory:");
    const id = seed(db);
    const t = resolveTargets(db);
    expect(t[0].deliveryKey).toBe(`tg:${id}`);
    expect(t[0].deliveryKey).not.toBe("tg_public");
  });
});

// --- 同批出生(第一梯队五件套):cohort kind ---

describe("cohort kind(同批出生告警)", () => {
  it("默认关(新能力一律默认关的纪律)—— 老目标行不合并出 cohort 推送", () => {
    expect(DEFAULT_TG_KINDS.cohort).toBe(false);
  });

  it("TG_KINDS 元数据登记(管理页复选框随它自动出现)", () => {
    const entry = TG_KINDS.find((k) => k.kind === "cohort");
    expect(entry).toBeTruthy();
    expect(entry!.label).toContain("同批新钱包");
  });
});

describe("moves kind(每日聪明钱动向,2026-11-04)", () => {
  it("默认关;TG_KINDS 登记了说明", () => {
    expect(DEFAULT_TG_KINDS.moves).toBe(false);
    expect(TG_KINDS.find((k) => k.kind === "moves")?.label).toContain("聪明钱动向");
  });

  it("env 迁移出来的两条频道都不带它", () => {
    const db = openDb(":memory:");
    migrateEnvTargets(db, ENV, NOW);
    expect(resolveTargets(db).map((t) => t.kinds.moves)).toEqual([false, false]);
  });
});

describe("accumulation kind(拆单累计过档,2026-11-05,第二轮 U12)", () => {
  it("默认关;TG_KINDS 登记了说明,写明是研究读数", () => {
    expect(DEFAULT_TG_KINDS.accumulation).toBe(false);
    const entry = TG_KINDS.find((k) => k.kind === "accumulation");
    expect(entry?.label).toContain("拆单累计");
    expect(entry?.hint).toContain("研究读数");
  });

  it("env 迁移出来的两条频道都不带它", () => {
    const db = openDb(":memory:");
    migrateEnvTargets(db, ENV, NOW);
    expect(resolveTargets(db).map((t) => t.kinds.accumulation)).toEqual([false, false]);
  });
});

describe("TgKindsPatch(后台写入口的开关校验)", () => {
  it("每一类开关都留得下 —— 以前手抄的 schema 只认四类,cohort、日榜、战报、周报点了不生效", () => {
    const all = Object.fromEntries(
      Object.keys(DEFAULT_TG_KINDS).map((k) => [k, true]),
    );
    expect(TgKindsPatch.parse(all)).toEqual(all);
    expect(TgKindsPatch.parse({ pulse: true, bogus: true })).toEqual({ pulse: true });
  });

  it("改一类只动那一类", () => {
    const db = openDb(":memory:");
    const id = seed(db);
    const before = listTargets(db)[0].kinds;
    updateTarget(db, id, { kinds: TgKindsPatch.parse({ moves: true }) });
    expect(listTargets(db)[0].kinds).toEqual({ ...before, moves: true });
  });
});

// --- 多租户与 env 通道迁移(2026-09-15 批次 2)-----------------------------
//
// **本段是地雷的回归锁。** resolveTargets 原语义是「库里有启用行就完全用库里
// 的,一行都没有才回退 env」—— 在单租户下正确(防同一条消息推两遍),但订阅者
// 体系下语义反转成事故:第一个用户往 tg_targets 插行,rows.length > 0 立即成立,
// env 分支返回 [],**现网 tg_public / tg_paid 两条频道当场静默停推**。
// 它不报错、不触发任何既有测试、心跳照常 —— 只是没有消息了。
//
// 拆法(设计 §2.1 方案 C):把 env 两条通道迁成真实 DB 行,然后删掉回退分支。
// 下面每一条都锁住迁移后必须成立的事实。
describe("多租户:现网频道不被用户注册打断", () => {
  const ENV2 = {
    botToken: "envbot:AAA",
    alertChatId: "@public",
    signalChatId: "@vip",
    publicDelayMin: 15,
  };

  /** 把 env 两条通道迁成真实 DB 行（Task 2.2 的纯逻辑）。 */
  const migrate = (db: DB) => migrateEnvTargets(db, ENV2, NOW);

  const addUserTarget = (db: DB, userId: number, chatId: string) =>
    db
      .prepare(
        `INSERT INTO tg_targets
           (label, bot_token, chat_id, kinds, delay_min, paused, created_at,
            consecutive_failures, owner_user_id)
         VALUES (?, '', ?, ?, 0, 0, ?, 0, ?)`,
      )
      .run(
        "用户私聊",
        chatId,
        JSON.stringify({ ...DEFAULT_TG_KINDS, large: true }),
        NOW,
        userId,
      );

  const paidUser = (db: DB, chatId: string) => {
    const u = upsertUserByTgChat(db, { chatId }, NOW);
    setPlan(db, u.id, "paid");
    return u;
  };

  it("迁移建出两条 owner 为空的广播行,历史 deliveryKey 原样保留", () => {
    // deliveryKey 变了 = signal_deliveries 台账断代 = 已投递的信号全部重推。
    const db = openDb(":memory:");
    migrate(db);
    const keys = resolveTargets(db).map((t) => t.deliveryKey);
    expect(keys).toEqual(["tg_public", "tg_paid"]);
    expect(resolveTargets(db).every((t) => t.ownerUserId == null)).toBe(true);
  });

  it("迁移是幂等的 —— 重复执行不会把频道建成两份", () => {
    const db = openDb(":memory:");
    migrate(db);
    migrate(db);
    expect(resolveTargets(db)).toHaveLength(2);
  });

  it("⚠️ 地雷回归:插入用户 target 后,两条现网频道仍在投递结果里", () => {
    const db = openDb(":memory:");
    migrate(db);
    const u = paidUser(db, "555");
    addUserTarget(db, u.id, "555");

    const keys = resolveTargets(db).map((t) => t.deliveryKey);
    expect(keys).toContain("tg_public");
    expect(keys).toContain("tg_paid");
    expect(keys).toHaveLength(3);
  });

  it("迁移后不再依赖 env —— 环境变量清空结果不变", () => {
    const db = openDb(":memory:");
    migrate(db);
    expect(resolveTargets(db)).toHaveLength(2);
  });

  it("用户行回退官方 bot token（用户不可能自建 bot）", () => {
    const db = openDb(":memory:");
    const u = paidUser(db, "555");
    addUserTarget(db, u.id, "555");
    const t = resolveTargets(db, { officialBotToken: "official:AAA" }).find(
      (x) => x.ownerUserId === u.id,
    );
    expect(t?.creds.botToken).toBe("official:AAA");
  });
});

describe("多租户:owner 过滤", () => {
  const addUserTarget = (db: DB, userId: number, chatId: string) =>
    db
      .prepare(
        `INSERT INTO tg_targets
           (label, bot_token, chat_id, kinds, delay_min, paused, created_at,
            consecutive_failures, owner_user_id)
         VALUES (?, '', ?, ?, 0, 0, ?, 0, ?)`,
      )
      .run("私聊", chatId, JSON.stringify(DEFAULT_TG_KINDS), NOW, userId);

  const withPlan = (db: DB, chatId: string, plan: "free" | "paid" | "dev") => {
    const u = upsertUserByTgChat(db, { chatId }, NOW);
    if (plan !== "free") setPlan(db, u.id, plan);
    addUserTarget(db, u.id, chatId);
    return u;
  };

  it("免费用户的行不投递,付费与 dev 投递", () => {
    const db = openDb(":memory:");
    withPlan(db, "1", "free");
    const paid = withPlan(db, "2", "paid");
    const dev = withPlan(db, "3", "dev");

    const owners = resolveTargets(db).map((t) => t.ownerUserId);
    expect(owners).toEqual([paid.id, dev.id]);
  });

  it("封禁当场停推,但**行仍在库里** —— 解封即恢复,偏好不丢", () => {
    const db = openDb(":memory:");
    const u = withPlan(db, "9", "paid");
    setStatus(db, u.id, "suspended");
    expect(resolveTargets(db)).toHaveLength(0);
    expect(
      (
        db.prepare("SELECT COUNT(*) n FROM tg_targets").get() as { n: number }
      ).n,
    ).toBe(1);

    setStatus(db, u.id, "active");
    expect(resolveTargets(db)).toHaveLength(1);
  });

  it("降级到免费也只是停推,不删行", () => {
    const db = openDb(":memory:");
    const u = withPlan(db, "9", "paid");
    setPlan(db, u.id, "free");
    expect(resolveTargets(db)).toHaveLength(0);
    setPlan(db, u.id, "paid");
    expect(resolveTargets(db)).toHaveLength(1);
  });

  it("owner 指向已删用户的孤儿行不投递", () => {
    const db = openDb(":memory:");
    const u = withPlan(db, "9", "paid");
    db.prepare("DELETE FROM users WHERE id = ?").run(u.id);
    expect(resolveTargets(db)).toHaveLength(0);
  });

  it("暂停对广播行与用户行同样生效", () => {
    const db = openDb(":memory:");
    const u = withPlan(db, "9", "paid");
    const row = db.prepare("SELECT id FROM tg_targets").get() as { id: number };
    setPaused(db, row.id, true);
    expect(resolveTargets(db)).toHaveLength(0);
    void u;
  });
});

// 合单推送（拆单聚合 S11）的发送器：发出去拿回编号，之后原地编辑。
describe("makeOrderSender", () => {
  let eventId = 0;
  const insertMsg = (db: DB, targetKey: string, chatId: string, messageId: string) =>
    Number(
      db
        .prepare(
          `INSERT INTO order_messages (root_id, event_id, outlet, target_key, chat_id, message_id, role, rendered_rev, state, created_at)
           VALUES (1, ?, 'tg', ?, ?, ?, 'root', 1, 'live', ?)`,
        )
        .run(++eventId, targetKey, chatId, messageId, NOW).lastInsertRowid,
    );
  const stateOf = (db: DB, id: number) =>
    (db.prepare("SELECT state FROM order_messages WHERE id = ?").get(id) as { state: string }).state;

  it("一个目标都没有时是 undefined", () => {
    expect(makeOrderSender(openDb(":memory:"))).toBeUndefined();
  });

  it("只发给订阅了大额的目标，返回每个目标的消息编号；回复按目标给编号", async () => {
    const db = openDb(":memory:");
    const a = seed(db);
    const b = seed(db, { label: "共识频道", chatId: "@chan2", kinds: { large: false, consensus: true } });
    const c = seed(db, { label: "私聊", chatId: "777" });
    const calls: { chatId: string; replyTo?: number }[] = [];
    let next = 41;
    const sender = makeOrderSender(db, {
      sender: async (creds, _html, o) => {
        calls.push({ chatId: creds.chatId, replyTo: o.replyTo });
        return next++;
      },
      nowSec: () => NOW,
    })!;
    // 回复挂在消息所在的对话里：目标换过对话（这里是私聊那条记在旧对话 555）的发成独立消息。
    const posted = await sender.post(
      "<b>x</b>",
      new Map([
        [orderTargetKey(a), { chatId: "@chan1", messageId: 9 }],
        [orderTargetKey(c), { chatId: "555", messageId: 12 }],
      ]),
    );
    expect(calls).toEqual([{ chatId: "@chan1", replyTo: 9 }, { chatId: "777", replyTo: undefined }]);
    expect(posted).toEqual([
      { targetKey: `tg:${a}`, targetId: a, chatId: "@chan1", messageId: 41 },
      { targetKey: `tg:${c}`, targetId: c, chatId: "777", messageId: 42 },
    ]);
    // 收合单推送的目标键：订阅了大额、没暂停的，每次调用重新读。
    expect(sender.activeKeys()).toEqual([`tg:${a}`, `tg:${c}`]);
    setPaused(db, a, true);
    expect(sender.activeKeys()).toEqual([`tg:${c}`]);
    void b;
  });

  it("部分失败算成功（失败的目标记下错误）；全部失败抛第一个错误", async () => {
    const db = openDb(":memory:");
    const a = seed(db);
    seed(db, { label: "私聊", chatId: "777" });
    const boom = new Error("telegram sendMessage failed (status 502)");
    const sender = makeOrderSender(db, {
      sender: async (creds) => {
        if (creds.chatId === "@chan1") throw boom;
        return 5;
      },
      nowSec: () => NOW,
    })!;
    expect(await sender.post("x")).toHaveLength(1);
    const row = listTargets(db).find((t) => t.id === a)!;
    expect(row.consecutiveFailures).toBe(1);
    const allFail = makeOrderSender(db, {
      sender: async () => {
        throw boom;
      },
      nowSec: () => NOW,
    })!;
    await expect(allFail.post("x")).rejects.toBe(boom);
  });

  it("编辑：改的是登记时的那个对话；gone 和永久失败标 dead，瞬时失败给 failed，不再订阅的目标跳过", async () => {
    const db = openDb(":memory:");
    const a = seed(db);
    const b = seed(db, { label: "私聊", chatId: "777" });
    const ok = insertMsg(db, orderTargetKey(a), "@old-chat", "100");
    const gone = insertMsg(db, orderTargetKey(b), "777", "101");
    const poison = insertMsg(db, orderTargetKey(a), "@chan1", "102");
    const flaky = insertMsg(db, orderTargetKey(a), "@chan1", "103");
    const orphan = insertMsg(db, "tg:999", "@x", "104");
    const bad = insertMsg(db, orderTargetKey(a), "@chan1", "not-a-number");
    const seen: { botToken: string; chatId: string; id: number }[] = [];
    const sender = makeOrderSender(db, {
      editor: async (creds, id): Promise<TgEditOutcome> => {
        seen.push({ botToken: creds.botToken, chatId: creds.chatId, id });
        if (id === 101) return "gone";
        if (id === 102) throw new TelegramPermanentError("telegram edit failed even after plain-text downgrade");
        if (id === 103) throw new Error("telegram editMessageText failed (status 502)");
        return "ok";
      },
      nowSec: () => NOW,
    })!;
    const refs = (db.prepare("SELECT id, target_key AS targetKey, chat_id AS chatId, message_id AS messageId FROM order_messages ORDER BY id").all() as { id: number; targetKey: string; chatId: string; messageId: string }[]);
    const out = await sender.edit(refs, "<b>y</b>");
    expect(Object.fromEntries(out)).toEqual({
      [ok]: "ok",
      [gone]: "gone",
      [poison]: "gone",
      [flaky]: "failed",
      [orphan]: "skipped",
      [bad]: "skipped",
    });
    expect(seen[0]).toEqual({ botToken: "bot1:AAA", chatId: "@old-chat", id: 100 });
    expect(stateOf(db, gone)).toBe("dead");
    expect(stateOf(db, poison)).toBe("dead");
    expect(stateOf(db, flaky)).toBe("live");
    expect(stateOf(db, ok)).toBe("live");
  });
});

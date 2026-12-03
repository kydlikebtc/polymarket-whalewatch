import { describe, expect, it } from "vitest";
import { openDb, type DB } from "../db";
import {
  appendFills,
  closeOrder,
  endOtherModeChains,
  fitsWindow,
  knownFillKeys,
  loadLiveState,
  markAnchored,
  maybePruneOrderFills,
  maybePruneOrderMessages,
  ORDER_FILLS_KEEP_DAYS,
  ORDER_MESSAGES_KEEP_DAYS,
  persistOrder,
  saveParams,
  type EngineFill,
  type PersistInput,
} from "./store";

// 合单引擎的库操作（拆单聚合 S10）：每样写入一个立即事务，重复调用不重复计入。

const T = 1_800_300_000;

const fill = (
  n: number,
  ts: number,
  usd: number,
  over: Partial<EngineFill> = {},
): EngineFill => ({
  key: `0xtx${n}:7401:0xw1:BUY`,
  wallet: "0xw1",
  asset: "7401",
  side: "BUY",
  conditionId: "0xc7401",
  outcome: "Yes",
  outcomeIndex: 0,
  title: "Demo market",
  slug: "demo",
  eventSlug: "demo-event",
  ts,
  size: usd / 0.5,
  price: 0.5,
  usd,
  tx: `0xtx${n}`,
  caughtAt: ts + 5,
  anchored: false,
  ...over,
});

const input = (
  fills: EngineFill[],
  over: Partial<PersistInput> = {},
): PersistInput => ({
  fills,
  nowSec: T + 200,
  gapSec: 120,
  maxSpanSec: 600,
  trackHours: 24,
  smallOnly: false,
  smart: false,
  mode: "shadow",
  paramsHash: "h",
  ruleVersion: 1,
  ...over,
});

const one = <R>(db: DB, sql: string, ...args: unknown[]) =>
  db.prepare(sql).get(...args) as R;
const all = <R>(db: DB, sql: string, ...args: unknown[]) =>
  db.prepare(sql).all(...args) as R[];

describe("fitsWindow", () => {
  const o = { firstTs: 100, lastTs: 200 };
  it("同一秒一定接上；前后都按间隔判；整张不超过最长时长", () => {
    expect(fitsWindow(o, 200, 0, 0)).toBe(true);
    expect(fitsWindow(o, 100, 0, 0)).toBe(true);
    expect(fitsWindow(o, 320, 120, 600)).toBe(true);
    expect(fitsWindow(o, 321, 120, 600)).toBe(false);
    expect(fitsWindow(o, -20, 120, 600)).toBe(true);
    expect(fitsWindow(o, -21, 120, 600)).toBe(false);
    expect(fitsWindow(o, 150, 10, 600)).toBe(true);
    expect(fitsWindow({ firstTs: 0, lastTs: 550 }, 610, 120, 600)).toBe(false);
  });
});

describe("persistOrder", () => {
  it("根：一行合单、一条链、成交明细、一条 open 事件，合计和均价对得上", () => {
    const db = openDb(":memory:");
    const r = persistOrder(
      db,
      input([fill(1, T, 30_000, { anchored: true }), fill(2, T + 40, 10_000)]),
    )!;
    expect(r).toMatchObject({
      created: true,
      opened: true,
      open: true,
      inserted: 2,
    });
    const o = one<Record<string, number | string>>(db, "SELECT * FROM orders");
    expect(o).toMatchObject({
      root_id: o.id,
      seq: 0,
      role: "root",
      wallet: "0xw1",
      first_ts: T,
      last_ts: T + 40,
      fills: 2,
      usd: 40_000,
      shares: 80_000,
      vwap: 0.5,
      anchored: 1,
      anchored_usd: 30_000,
      small_only: 0,
      state: "open",
      fired_at: T + 200,
      mode: "shadow",
      open_key: `0xw1:7401:BUY:${T}`,
    });
    const c = one<Record<string, number>>(db, "SELECT * FROM order_chains");
    expect(c).toMatchObject({
      root_id: o.id,
      orders: 1,
      fills: 2,
      usd: 40_000,
      known_usd: 40_000,
      tracking_until: T + 200 + 24 * 3600,
    });
    const e = all<{
      kind: string;
      seq: number;
      usd: number;
      payload: string;
      push_state: string;
    }>(db, "SELECT * FROM order_events");
    expect(e).toHaveLength(1);
    expect(e[0]).toMatchObject({
      kind: "open",
      seq: 0,
      usd: 40_000,
      push_state: "",
    });
    expect(JSON.parse(e[0].payload)).toMatchObject({
      fills: 2,
      usd: 40_000,
      durationSec: 40,
      smallOnly: false,
    });
    expect(
      all(db, "SELECT dedup_key, caught_at FROM order_fills ORDER BY ts"),
    ).toEqual([
      { dedup_key: fill(1, 0, 0).key, caught_at: T + 5 },
      { dedup_key: fill(2, 0, 0).key, caught_at: T + 45 },
    ]);
    db.close();
  });

  it("同一组成交再落一次：一笔都不重复，接管那张还开着的合单", () => {
    const db = openDb(":memory:");
    const fills = [fill(1, T, 30_000, { anchored: true })];
    const a = persistOrder(db, input(fills))!;
    const b = persistOrder(db, input(fills))!;
    expect(b).toMatchObject({
      created: false,
      opened: false,
      open: true,
      inserted: 0,
    });
    expect(b.order.id).toBe(a.order.id);
    expect(one(db, "SELECT COUNT(*) AS n FROM orders")).toEqual({ n: 1 });
    expect(one(db, "SELECT fills, usd FROM orders")).toEqual({
      fills: 1,
      usd: 30_000,
    });
    db.close();
  });

  it("时间接得上的开着的合单：并进去，不另开一张", () => {
    const db = openDb(":memory:");
    persistOrder(db, input([fill(1, T, 30_000, { anchored: true })]));
    const r = persistOrder(
      db,
      input([fill(2, T + 100, 12_000, { anchored: true })]),
    )!;
    expect(r).toMatchObject({ created: false, inserted: 1 });
    expect(one(db, "SELECT COUNT(*) AS n FROM orders")).toEqual({ n: 1 });
    expect(one(db, "SELECT fills, usd, last_ts FROM orders")).toEqual({
      fills: 2,
      usd: 42_000,
      last_ts: T + 100,
    });
    expect(one(db, "SELECT fills, usd FROM order_chains")).toEqual({
      fills: 2,
      usd: 42_000,
    });
    db.close();
  });

  it("活跃的链上接不上的成交：作为链上的下一张（add），链的合计跟着加，不再写 open", () => {
    const db = openDb(":memory:");
    const root = persistOrder(
      db,
      input([fill(1, T, 30_000, { anchored: true })]),
    )!;
    closeOrder(db, root.order.id, () => "gap", T + 200);
    const add = persistOrder(
      db,
      input([fill(2, T + 1_000, 5_000)], { nowSec: T + 1_010 }),
    )!;
    expect(add).toMatchObject({
      created: true,
      opened: false,
      open: true,
      inserted: 1,
    });
    expect(add.chain?.rootId).toBe(root.order.id);
    const rows = all<{ seq: number; role: string; root_id: number }>(
      db,
      "SELECT seq, role, root_id FROM orders ORDER BY id",
    );
    expect(rows).toEqual([
      { seq: 0, role: "root", root_id: root.order.id },
      { seq: 1, role: "add", root_id: root.order.id },
    ]);
    expect(one(db, "SELECT orders, fills, usd FROM order_chains")).toEqual({
      orders: 2,
      fills: 2,
      usd: 35_000,
    });
    expect(all(db, "SELECT kind FROM order_events ORDER BY id")).toEqual([
      { kind: "open" },
      { kind: "final" },
    ]);
    db.close();
  });

  it("链过了跟进期：新成交开一条新链", () => {
    const db = openDb(":memory:");
    const root = persistOrder(
      db,
      input([fill(1, T, 30_000)], { trackHours: 1 }),
    )!;
    closeOrder(db, root.order.id, () => "gap", T + 200);
    const r = persistOrder(
      db,
      input([fill(2, T + 5_000, 30_000)], { nowSec: T + 5_000, trackHours: 1 }),
    )!;
    expect(r).toMatchObject({ created: true, opened: true });
    expect(r.order.rootId).not.toBe(root.order.id);
    expect(one(db, "SELECT COUNT(*) AS n FROM order_chains")).toEqual({ n: 2 });
    db.close();
  });

  it("同一秒开张的合单已经收单了：open_key 撞上，成交并进那一张，不新开", () => {
    const db = openDb(":memory:");
    const a = persistOrder(db, input([fill(1, T, 30_000)], { trackHours: 1 }))!;
    closeOrder(db, a.order.id, () => "gap", T + 200);
    // 链已经过期，同一秒的另一笔成交（别的进程晚到的）撞上 open_key。
    const r = persistOrder(
      db,
      input([fill(2, T, 1_000)], { nowSec: T + 4_000, trackHours: 1 }),
    )!;
    expect(r).toMatchObject({
      created: false,
      opened: false,
      open: false,
      inserted: 1,
    });
    expect(r.order.id).toBe(a.order.id);
    expect(one(db, "SELECT COUNT(*) AS n FROM orders")).toEqual({ n: 1 });
    db.close();
  });
});

describe("appendFills / markAnchored / closeOrder", () => {
  it("往开着的合单里并成交；已收单的不写，回报 open = false", () => {
    const db = openDb(":memory:");
    const r = persistOrder(db, input([fill(1, T, 30_000)]))!;
    const a = appendFills(db, r.order.id, [fill(2, T + 30, 3_000)], T + 40);
    expect(a).toMatchObject({ open: true, inserted: 1 });
    expect(a.order?.lastTs).toBe(T + 30);
    closeOrder(db, r.order.id, () => "gap", T + 200);
    const b = appendFills(db, r.order.id, [fill(3, T + 60, 3_000)], T + 210);
    expect(b).toEqual({ open: false, inserted: 0, order: null });
    expect(one(db, "SELECT fills FROM orders")).toEqual({ fills: 2 });
    db.close();
  });

  it("晚到的锚点：那一笔标成锚点，合单不再算全小单，合单和链的锚点金额跟着加；重复标不重复加", () => {
    const db = openDb(":memory:");
    persistOrder(
      db,
      input([fill(1, T, 6_000), fill(2, T + 20, 6_000)], { smallOnly: true }),
    );
    expect(one(db, "SELECT small_only, anchored FROM orders")).toEqual({
      small_only: 1,
      anchored: 0,
    });
    expect(markAnchored(db, [fill(2, 0, 0).key, "nope"], T + 30)).toBe(1);
    expect(markAnchored(db, [fill(2, 0, 0).key], T + 34)).toBe(0);
    expect(
      one(db, "SELECT small_only, anchored, anchored_usd FROM orders"),
    ).toEqual({
      small_only: 0,
      anchored: 1,
      anchored_usd: 6_000,
    });
    expect(one(db, "SELECT anchored_usd FROM order_chains")).toEqual({
      anchored_usd: 6_000,
    });
    db.close();
  });

  it("收单是条件更新：按库里的时间还不该收就带回库里的时间；收了只写一条 final", () => {
    const db = openDb(":memory:");
    const r = persistOrder(db, input([fill(1, T, 30_000)]))!;
    const fresh = closeOrder(db, r.order.id, () => null, T + 100);
    expect(fresh).toMatchObject({
      status: "fresh",
      order: { firstTs: T, lastTs: T },
    });
    expect(closeOrder(db, r.order.id, () => "gap", T + 135)).toEqual({
      status: "closed",
    });
    expect(closeOrder(db, r.order.id, () => "gap", T + 139)).toEqual({
      status: "gone",
    });
    expect(closeOrder(db, 999, () => "gap", T + 139)).toEqual({
      status: "gone",
    });
    expect(
      one(db, "SELECT state, close_reason, closed_at FROM orders"),
    ).toEqual({
      state: "closed",
      close_reason: "gap",
      closed_at: T + 135,
    });
    const finals = all<{ seq: number; usd: number; payload: string }>(
      db,
      "SELECT seq, usd, payload FROM order_events WHERE kind = 'final'",
    );
    expect(finals).toHaveLength(1);
    expect(JSON.parse(finals[0].payload)).toMatchObject({
      reason: "gap",
      fills: 1,
      chain: { orders: 1, usd: 30_000 },
    });
    db.close();
  });
});

describe("loadLiveState / knownFillKeys / saveParams / 保留期", () => {
  it("启动时载入还开着的合单和跟进期里的链", () => {
    const db = openDb(":memory:");
    const a = persistOrder(db, input([fill(1, T, 30_000)], { trackHours: 1 }))!;
    const b = persistOrder(
      db,
      input([fill(2, T, 30_000, { key: "k2", asset: "7402", wallet: "0xw2" })]),
    )!;
    closeOrder(db, a.order.id, () => "gap", T + 200);
    const s = loadLiveState(db, T + 200 + 3_600);
    expect(s.orders.map((o) => o.id)).toEqual([b.order.id]);
    expect(s.orders[0].key).toBe("0xw2:7402:BUY");
    expect(s.chains.map((c) => c.rootId)).toEqual([b.order.id]);
    db.close();
  });

  it("去重键查询按 900 个一块分开查，超过 SQLite 的参数上限也不报错", () => {
    const db = openDb(":memory:");
    persistOrder(db, input([fill(1, T, 30_000)]));
    const keys = Array.from({ length: 2_000 }, (_, i) => `k${i}`);
    keys[1_500] = fill(1, 0, 0).key;
    expect([...knownFillKeys(db, keys)]).toEqual([fill(1, 0, 0).key]);
    expect(knownFillKeys(db, []).size).toBe(0);
    db.close();
  });

  it("同样的触发条件只存一份，哈希只看内容", () => {
    const db = openDb(":memory:");
    const h1 = saveParams(db, { a: 1 }, T);
    const h2 = saveParams(db, { a: 1 }, T + 10);
    const h3 = saveParams(db, { a: 2 }, T + 20);
    expect(h1).toBe(h2);
    expect(h3).not.toBe(h1);
    expect(h1).toMatch(/^[0-9a-f]{16}$/);
    expect(one(db, "SELECT COUNT(*) AS n FROM order_params")).toEqual({ n: 2 });
    db.close();
  });

  it("order_fills 每个 UTC 日清一次 90 天以前的行；合单、链和事件不动", () => {
    const db = openDb(":memory:");
    const old = T - ORDER_FILLS_KEEP_DAYS * 86_400 - 10;
    persistOrder(db, input([fill(1, old, 30_000)], { nowSec: old + 10 }));
    persistOrder(db, input([fill(2, T, 30_000, { key: "k2", asset: "7402" })]));
    expect(maybePruneOrderFills(db, T)).toBe(1);
    expect(maybePruneOrderFills(db, T + 60)).toBeNull();
    expect(one(db, "SELECT COUNT(*) AS n FROM order_fills")).toEqual({ n: 1 });
    expect(one(db, "SELECT COUNT(*) AS n FROM orders")).toEqual({ n: 2 });
    expect(maybePruneOrderFills(db, T + 86_400)).toBe(0);
    db.close();
  });
});

describe("合单推送（S11）：压着的首发、收单的版本号、开关翻动、消息编号的保留期", () => {
  const openState = (db: DB) =>
    one<{ push_state: string }>(
      db,
      "SELECT push_state FROM order_events WHERE kind = 'open'",
    ).push_state;

  it("全小单的根合单在正式模式下压着（held）；进来锚点成交时放出来", () => {
    const db = openDb(":memory:");
    const r = persistOrder(
      db,
      input(
        [fill(1, T, 4_000), fill(2, T + 20, 4_000), fill(3, T + 40, 4_000)],
        {
          smallOnly: true,
          mode: "live",
          holdOpen: true,
        },
      ),
    )!;
    expect(openState(db)).toBe("held");
    appendFills(db, r.order.id, [fill(4, T + 60, 3_000)], T + 210);
    expect(openState(db)).toBe("held");
    appendFills(
      db,
      r.order.id,
      [fill(5, T + 80, 15_000, { anchored: true })],
      T + 220,
    );
    expect(openState(db)).toBe("");
  });

  it("晚到的锚点（markAnchored）同样放出压着的首发；有锚点的合单从一开始就不压", () => {
    const db = openDb(":memory:");
    persistOrder(
      db,
      input([fill(1, T, 6_000), fill(2, T + 20, 6_000)], {
        smallOnly: true,
        mode: "live",
        holdOpen: true,
      }),
    );
    expect(openState(db)).toBe("held");
    markAnchored(db, [fill(2, T + 20, 6_000).key], T + 230);
    expect(openState(db)).toBe("");

    const db2 = openDb(":memory:");
    persistOrder(
      db2,
      input([fill(1, T, 20_000, { anchored: true })], {
        mode: "live",
        holdOpen: true,
      }),
    );
    expect(openState(db2)).toBe("");
  });

  it("收单让链的版本号加一（原地编辑的消息据此改成「已收单」）", () => {
    const db = openDb(":memory:");
    const r = persistOrder(db, input([fill(1, T, 20_000)]))!;
    const rev = () =>
      one<{ rev: number }>(db, "SELECT rev FROM order_chains").rev;
    const before = rev();
    expect(closeOrder(db, r.order.id, () => "gap", T + 400)).toEqual({
      status: "closed",
    });
    expect(rev()).toBe(before + 1);
  });

  it("开关翻动：另一种模式的活跃链结束、开着的合单收单，原因都记 switch；再跑一遍什么都不做", () => {
    const db = openDb(":memory:");
    persistOrder(db, input([fill(1, T, 20_000)], { mode: "shadow" }));
    persistOrder(
      db,
      input([fill(2, T, 30_000, { wallet: "0xw2", key: "k2" })], {
        mode: "live",
      }),
    );
    expect(endOtherModeChains(db, "live", T + 300)).toEqual({
      closed: 1,
      ended: 1,
    });
    expect(
      all(db, "SELECT wallet, state, close_reason FROM orders ORDER BY id"),
    ).toEqual([
      { wallet: "0xw1", state: "closed", close_reason: "switch" },
      { wallet: "0xw2", state: "open", close_reason: null },
    ]);
    expect(
      all(
        db,
        "SELECT wallet, ended_reason, tracking_until FROM order_chains ORDER BY root_id",
      ),
    ).toEqual([
      { wallet: "0xw1", ended_reason: "switch", tracking_until: T + 300 },
      {
        wallet: "0xw2",
        ended_reason: null,
        tracking_until: T + 200 + 24 * 3600,
      },
    ]);
    expect(
      one<{ n: number }>(
        db,
        "SELECT COUNT(*) AS n FROM order_events WHERE kind = 'final' AND mode = 'shadow'",
      ).n,
    ).toBe(1);
    expect(endOtherModeChains(db, "live", T + 304)).toEqual({
      closed: 0,
      ended: 0,
    });
  });

  it("order_messages 每个 UTC 日清一次 30 天以前登记的行", () => {
    const db = openDb(":memory:");
    const ins = db.prepare(
      `INSERT INTO order_messages (root_id, event_id, outlet, target_key, chat_id, message_id, role, rendered_rev, state, created_at)
       VALUES (1, ?, 'tg', 'tg:1', '@c', '5', 'root', 1, 'live', ?)`,
    );
    const now = T + 40 * 86_400;
    ins.run(1, now - ORDER_MESSAGES_KEEP_DAYS * 86_400 - 1);
    ins.run(2, now - ORDER_MESSAGES_KEEP_DAYS * 86_400 + 60);
    expect(maybePruneOrderMessages(db, now)).toBe(1);
    expect(maybePruneOrderMessages(db, now + 60)).toBeNull();
    expect(
      one<{ n: number }>(db, "SELECT COUNT(*) AS n FROM order_messages").n,
    ).toBe(1);
  });
});

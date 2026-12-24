import { describe, expect, it } from "vitest";
import { setStrategyPush } from "./adminOverview";
import { openDb, type DB } from "./db";
import { buildRecordFeed } from "./recordFeed";
import {
  maySendStrategyEvent,
  pushableSql,
  settleableSql,
} from "./shadowStrategy";
import { buildStrategyFeed } from "./strategyFeed";
import { recordStrategySignal } from "./strategySignals";
import {
  maybeRetireStrategies,
  pickLeader,
  renderRetireMessage,
  RETIRE_RULES,
  retireReading,
  runRetirePass,
  shouldRetire,
} from "./strategyRetire";

const NOW = 1_800_000_000;
const DAY = 86_400;

const idOf = (db: DB, name: string): number =>
  (
    db.prepare("SELECT id FROM follow_strategies WHERE name = ?").get(name) as {
      id: number;
    }
  ).id;

let seq = 0;
/** 一批结算过的纸面仓：n 笔，前 wins 笔赢，每笔买入价 price，开仓时刻从 at 往前每笔差一分钟。 */
function settle(
  db: DB,
  strategyId: number,
  n: number,
  wins: number,
  price: number,
  at: number,
) {
  const ins = db.prepare(
    `INSERT INTO follow_positions
       (strategy_id, condition_id, outcome, outcome_index, asset, size_usd,
        entry_ts, entry_price, shares, status, exit_ts, exit_price, realized_pnl)
     VALUES (?, ?, 'Yes', 0, 'tok', 100, ?, ?, 100, 'settled', ?, ?, ?)`,
  );
  for (let i = 0; i < n; i++) {
    const ts = at - i * 60;
    const won = i < wins;
    ins.run(
      strategyId,
      `0xc${seq++}`,
      ts,
      price,
      ts + 3600,
      won ? 1 : 0,
      won ? 50 : -50,
    );
  }
}

const row = (db: DB, id: number) =>
  db
    .prepare(
      "SELECT push_enabled, params_json, retired_at, retired_reading, push_resumed_at FROM follow_strategies WHERE id = ?",
    )
    .get(id) as {
    push_enabled: number;
    params_json: string | null;
    retired_at: number | null;
    retired_reading: string | null;
    push_resumed_at: number | null;
  };

describe("退役读数", () => {
  it("近 30 天够 200 笔就只看近 30 天", () => {
    const db = openDb(":memory:");
    const id = idOf(db, "巨鲸");
    settle(db, id, 250, 100, 0.5, NOW - DAY);
    settle(db, id, 100, 100, 0.5, NOW - 60 * DAY);
    const r = retireReading(db, id, NOW).record;
    expect([r.settled, r.wins, r.implied]).toEqual([250, 100, 125]);
    db.close();
  });

  it("近 30 天不够就往前补到最近 200 笔，不再多", () => {
    const db = openDb(":memory:");
    const id = idOf(db, "巨鲸");
    settle(db, id, 50, 50, 0.5, NOW - DAY);
    settle(db, id, 400, 0, 0.5, NOW - 60 * DAY);
    const r = retireReading(db, id, NOW).record;
    expect([r.settled, r.wins]).toEqual([200, 50]);
    db.close();
  });

  it("重新打开之前的不算", () => {
    const db = openDb(":memory:");
    const id = idOf(db, "巨鲸");
    settle(db, id, 250, 0, 0.5, NOW - 10 * DAY);
    settle(db, id, 20, 20, 0.5, NOW - DAY);
    expect(retireReading(db, id, NOW, NOW - 5 * DAY).record.settled).toBe(20);
    db.close();
  });

  it("199 笔不判；200 笔里赢的正好等于预期就撤；多赢一笔就留", () => {
    const rec = (settled: number, wins: number, implied: number) => ({
      settled,
      wins,
      implied,
      excess: wins - implied,
      sd: 7,
    });
    expect(shouldRetire(rec(199, 0, 100))).toBe(false);
    expect(shouldRetire(rec(200, 100, 100))).toBe(true);
    expect(shouldRetire(rec(200, 101, 100))).toBe(false);
  });
});

describe("runRetirePass", () => {
  it("撤下没赢过预期的，记下时刻、读数和开关记录；赢过的、没推送的、影子档不动", () => {
    const db = openDb(":memory:");
    const bad = idOf(db, "巨鲸");
    const good = idOf(db, "激进");
    const off = idOf(db, "保守");
    db.prepare(
      "UPDATE follow_strategies SET push_enabled = 1 WHERE id IN (?, ?)",
    ).run(bad, good);
    db.prepare(
      "UPDATE follow_strategies SET push_enabled = 0 WHERE id = ?",
    ).run(off);
    const shadow = Number(
      db
        .prepare(
          "INSERT INTO follow_strategies (name, enabled, push_enabled, params_json, created_at) VALUES ('影子X', 1, 1, '{\"shadow\":true}', ?)",
        )
        .run(NOW).lastInsertRowid,
    );
    for (const id of [bad, off, shadow])
      settle(db, id, 210, 90, 0.5, NOW - DAY);
    settle(db, good, 210, 130, 0.5, NOW - DAY);

    const out = runRetirePass(db, NOW);
    expect(out.map((r) => r.name)).toEqual(["巨鲸"]);
    expect(row(db, bad)).toMatchObject({ push_enabled: 0, retired_at: NOW });
    expect(JSON.parse(row(db, bad).retired_reading!)).toMatchObject({
      settled: 210,
      wins: 90,
      implied: 105,
    });
    expect(row(db, good).push_enabled).toBe(1);
    expect(row(db, off).retired_at).toBeNull();
    expect(row(db, shadow).retired_at).toBeNull();
    const log = db
      .prepare(
        "SELECT * FROM switch_log WHERE key = ? ORDER BY rowid DESC LIMIT 1",
      )
      .get(`strategy_push:${bad}`) as Record<string, unknown>;
    expect(JSON.stringify(log)).toContain("已退役");
    // 再判一遍不会重复撤。
    expect(runRetirePass(db, NOW + 60)).toEqual([]);
    db.close();
  });

  it("重新打开推送：退役标记清掉，从那一刻重新攒样本，第二天不会又被撤", () => {
    const db = openDb(":memory:");
    const id = idOf(db, "巨鲸");
    setStrategyPush(db, id, true, NOW - 90 * DAY);
    expect(row(db, id).push_resumed_at).toBeNull(); // 没退役过的打开不设起点
    settle(db, id, 210, 90, 0.5, NOW - DAY);
    expect(runRetirePass(db, NOW)).toHaveLength(1);
    setStrategyPush(db, id, true, NOW + 60);
    expect(row(db, id)).toMatchObject({
      push_enabled: 1,
      retired_at: null,
      retired_reading: null,
      push_resumed_at: NOW + 60,
    });
    expect(runRetirePass(db, NOW + DAY)).toEqual([]);
    settle(db, id, 200, 90, 0.5, NOW + 5 * DAY);
    expect(runRetirePass(db, NOW + 6 * DAY)).toHaveLength(1);
    db.close();
  });

  it("引擎一天只判一次，有退役的发一条运维消息", async () => {
    const db = openDb(":memory:");
    const id = idOf(db, "巨鲸");
    setStrategyPush(db, id, true, NOW - 90 * DAY);
    const sent: string[] = [];
    const send = async (h: string) => void sent.push(h);
    expect(await maybeRetireStrategies(db, send, NOW)).toEqual([]);
    settle(db, id, 210, 90, 0.5, NOW - DAY);
    expect(await maybeRetireStrategies(db, send, NOW + 60)).toBeNull();
    expect(sent).toEqual([]);
    expect(await maybeRetireStrategies(db, send, NOW + DAY)).toHaveLength(1);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain("巨鲸：210 笔赢 90，预期 105.0");
    db.close();
  });

  it("消息里的名字转义", () => {
    const record = { settled: 200, wins: 1, implied: 2, excess: -1, sd: 1 };
    expect(renderRetireMessage([{ id: 1, name: "<b>A&B", record }])).toContain(
      "&lt;b&gt;A&amp;B",
    );
  });
});

describe("撤下之后", () => {
  const signal = (db: DB, strategyId: number, cid: string, at: number) =>
    recordStrategySignal(db, {
      strategyId,
      positionId: null,
      conditionId: cid,
      outcome: "Yes",
      outcomeIndex: 0,
      asset: "tok",
      title: "T",
      slug: "s",
      eventSlug: "e",
      formationTs: at - 60,
      referencePrice: 0.6,
      walletCount: 1,
      totalNetUsd: 52_000,
      entryPrice: 0.6,
      sizeUsd: 100,
      emittedAt: at,
    })!;

  it("只发结算、不发开仓；手工关掉的两样都不发；影子档永远不发", () => {
    const st = (
      push_enabled: number,
      retired_at: number | null,
      params = "{}",
    ) => ({
      push_enabled,
      retired_at,
      params_json: params,
    });
    expect(maySendStrategyEvent(st(1, null), "entry")).toBe(true);
    expect(maySendStrategyEvent(st(0, NOW), "entry")).toBe(false);
    expect(maySendStrategyEvent(st(0, NOW), "settle")).toBe(true);
    expect(maySendStrategyEvent(st(0, null), "settle")).toBe(false);
    expect(maySendStrategyEvent(st(1, NOW, '{"shadow":true}'), "settle")).toBe(
      false,
    );
    expect(maySendStrategyEvent(undefined, "settle")).toBe(false);
  });

  it("settleableSql 比 pushableSql 多出退役的档，不多出手工关掉的", () => {
    const db = openDb(":memory:");
    db.exec("UPDATE follow_strategies SET push_enabled = 0");
    const a = idOf(db, "巨鲸");
    const b = idOf(db, "激进");
    db.prepare("UPDATE follow_strategies SET retired_at = ? WHERE id = ?").run(
      NOW,
      a,
    );
    db.prepare(
      "UPDATE follow_strategies SET push_enabled = 1 WHERE id = ?",
    ).run(b);
    const ids = (w: string) =>
      (
        db
          .prepare(`SELECT id FROM follow_strategies st WHERE ${w} ORDER BY id`)
          .all() as { id: number }[]
      ).map((r) => r.id);
    expect(ids(pushableSql("st"))).toEqual([b]);
    expect(ids(settleableSql("st"))).toEqual([a, b].sort((x, y) => x - y));
    db.close();
  });

  it("公开接口再带 14 天：撤下之前的信号照走结算，撤下之后的不给", () => {
    const db = openDb(":memory:");
    db.exec("UPDATE follow_strategies SET push_enabled = 0");
    const id = idOf(db, "巨鲸");
    db.prepare("UPDATE follow_strategies SET retired_at = ? WHERE id = ?").run(
      NOW,
      id,
    );
    const before = signal(db, id, "0xa", NOW - 600);
    signal(db, id, "0xb", NOW + 600);
    const feed = buildStrategyFeed(db, { nowSec: NOW + 1200 });
    expect(feed.active.map((s) => s.conditionId)).toEqual(["0xa"]);
    expect(
      feed.events.filter((e) => e.event === "entry").map((e) => e.id),
    ).toEqual([before]);
    db.prepare(
      "UPDATE strategy_signals SET settled=1, settled_ts=?, exit_price=1, won=1, realized_pnl=66",
    ).run(NOW + 1500);
    const later = buildStrategyFeed(db, { nowSec: NOW + 1800 });
    expect(later.settled.map((s) => s.conditionId)).toEqual(["0xa"]);
    const gone = buildStrategyFeed(db, {
      nowSec: NOW + (RETIRE_RULES.feedGraceDays + 1) * DAY,
    });
    expect(gone.settled).toEqual([]);
    expect(gone.active).toEqual([]);
    db.close();
  });

  it("/record：领先的在前，退役的在后并带读数，手工关掉的写停推", () => {
    const db = openDb(":memory:");
    db.exec("UPDATE follow_strategies SET push_enabled = 0");
    const whale = idOf(db, "巨鲸");
    const lead = idOf(db, "激进");
    const plain = idOf(db, "保守");
    const paused = idOf(db, "一边倒分歧");
    db.prepare(
      "UPDATE follow_strategies SET push_enabled = 1 WHERE id IN (?, ?, ?)",
    ).run(whale, lead, plain);
    settle(db, whale, 210, 90, 0.5, NOW - DAY);
    settle(db, lead, 150, 95, 0.5, NOW - DAY);
    settle(db, plain, 60, 50, 0.5, NOW - DAY); // 超得更多，但不满 100 笔
    runRetirePass(db, NOW);
    for (const [i, id] of [whale, lead, plain, paused].entries()) {
      const sig = signal(db, id, `0xr${i}`, NOW - DAY);
      db.prepare(
        "INSERT INTO signal_deliveries (signal_id, event, channel, delivered_at, status) VALUES (?, 'entry', 'tg_paid', ?, 'sent')",
      ).run(sig, NOW - DAY + 5);
    }
    const { strategies } = buildRecordFeed(db, { nowSec: NOW + 60 });
    expect(strategies.map((s) => [s.name, s.status])).toEqual([
      ["激进", "leading"],
      ["保守", "active"],
      ["一边倒分歧", "paused"],
      ["巨鲸", "retired"],
    ]);
    expect(strategies[3].retired).toEqual({
      at: NOW,
      settled: 210,
      wins: 90,
      implied: 105,
    });
    expect(strategies[0].retired).toBeNull();
    db.close();
  });
});

describe("pickLeader", () => {
  const rec = (settled: number, excess: number, sd = 5) => ({
    settled,
    wins: 0,
    implied: 0,
    excess,
    sd,
  });
  it("不满 100 笔、没赢过预期、已退役的都不算；没有合格的是 null", () => {
    expect(
      pickLeader([
        { id: 1, retired: false, record: rec(99, 20) },
        { id: 2, retired: false, record: rec(300, -1) },
        { id: 3, retired: true, record: rec(300, 20) },
      ]),
    ).toBeNull();
    expect(
      pickLeader([
        { id: 1, retired: false, record: rec(150, 5) },
        { id: 2, retired: false, record: rec(150, 9) },
      ]),
    ).toBe(2);
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  AUTO_SWITCH_KEY,
  AUTO_SWITCH_RUN_KEY,
  maybeAutoSwitch,
  readAutoSwitchStatus,
  readBoardChanges,
  runAutoSwitch,
  setAutoSwitchMode,
  setAutoSwitchPaused,
} from "./autoSwitch";
import {
  AUTO_RULES,
  AUTO_SWITCH_IDS,
  autoModeOf,
  cooldownLeft,
  MANUAL_ONLY,
  readyStreak,
  type AutoSwitchId,
} from "./autoSwitchRules";
import { openDb, type DB } from "./db";
import { GATES, segmentStrategy, type GateDailyVerdict } from "./gateDaily";
import { LOOP_STALE_AFTER_SEC } from "./health";
import {
  getLadderAlerts,
  recordLadderAlertRun,
  setLadderAlerts,
} from "./ladderAlerts";
import {
  getMyPositionExit,
  recordExitRun,
  setMyPositionExit,
} from "./myPositions";
import { getNewMarketAlerts, recordNewMarketAlertRun } from "./newMarketAlerts";
import {
  getOrderEngineConfig,
  orderPushLive,
  setOrderEngineConfig,
} from "./orders/config";
import { readLastChanges } from "./switchLog";

// 开关自己开、自己关（R10）：真库，每日读数直接写进 gate_daily。

const DAY = 86_400;
const NOW = Date.UTC(2026, 11, 28, 6, 0) / 1000;
const dayOf = (sec: number) => new Date(sec * 1000).toISOString().slice(0, 10);

let db: DB;

/** 某一天的读数：没点到的编号不写。 */
function gate(
  id: string,
  verdict: GateDailyVerdict,
  atSec: number,
  reading: object = {},
  text = "读数",
) {
  db.prepare(
    `INSERT OR REPLACE INTO gate_daily (day, gate_id, verdict, state, text, wait_days, reading, ms, computed_at)
     VALUES (?, ?, ?, 'off', ?, NULL, ?, 1, ?)`,
  ).run(dayOf(atSec), id, verdict, text, JSON.stringify(reading), atSec);
}
const readyFor = (id: string, now: number, days = 3, reading: object = {}) => {
  for (let i = 0; i < days; i++) gate(id, "ready", now - i * DAY, reading);
};
const beats = (now: number) => {
  for (const loop of Object.keys(LOOP_STALE_AFTER_SEC))
    db.prepare(
      "INSERT OR REPLACE INTO heartbeats (loop, last_ts, day, cycles, max_gap_sec) VALUES (?, ?, ?, 1, 0)",
    ).run(loop, now - 5, dayOf(now));
};
const started = (sec: number) =>
  db
    .prepare(
      "INSERT OR REPLACE INTO config (key, value) VALUES ('engine_started_at', ?)",
    )
    .run(String(sec));
/** 几种提醒的循环刚跑过。 */
const loops = (now: number) => {
  recordExitRun(
    db,
    {
      skipped: "switch_off",
      wallets: 0,
      read: 0,
      failed: 0,
      queued: 0,
      notices: 0,
    },
    now - 60,
  );
  recordNewMarketAlertRun(
    db,
    { skipped: "switch_off", scanned: 0, hits: 0, rules: 0, notices: 0 },
    now - 60,
  );
  recordLadderAlertRun(
    db,
    {
      skipped: "switch_off",
      rules: 0,
      ladders: 0,
      over: 0,
      cooled: 0,
      notices: 0,
    },
    now - 60,
  );
};
const outbox = (): string[] =>
  JSON.parse(
    (
      db
        .prepare("SELECT value FROM config WHERE key = ?")
        .get(AUTO_SWITCH_RUN_KEY) as { value: string }
    ).value,
  ).outbox;
const noteOf = (id: AutoSwitchId, now = NOW) =>
  readAutoSwitchStatus(db, now).rows.find((r) => r.id === id)!;

beforeEach(() => {
  db = openDb(":memory:");
  started(NOW - 10 * DAY);
  beats(NOW);
  loops(NOW);
});

describe("清单", () => {
  it("总表上每个开关要么归自动，要么写明为什么只能手动，不重不漏", () => {
    const switches = GATES.filter((g) => g.kind === "switch").map((g) => g.id);
    const both = [...AUTO_SWITCH_IDS, ...Object.keys(MANUAL_ONLY)];
    expect([...both].sort()).toEqual([...switches].sort());
    expect(new Set(both).size).toBe(both.length);
  });

  it("收费的和对外说话的不归自动", () => {
    for (const id of [
      "api_business_open",
      "api_free_keys_open",
      "ai_explain",
      "main_basis",
      "settle_risk_public",
      "same_entity_public",
      "overview_outlets",
    ])
      expect(MANUAL_ONLY, id).toHaveProperty(id);
  });
});

describe("纯规则", () => {
  it("连续达标的天数：从今天往回数，缺一天就断", () => {
    const h = (...days: [string, string][]) =>
      days.map(([day, v]) => ({ day, verdicts: { a: v } }));
    expect(
      readyStreak(
        h(
          ["2026-12-28", "ready"],
          ["2026-12-27", "ready"],
          ["2026-12-25", "ready"],
        ),
        "a",
        "2026-12-28",
      ),
    ).toBe(2);
    expect(readyStreak(h(["2026-12-27", "ready"]), "a", "2026-12-28")).toBe(0);
  });

  it("手动关过就不再碰；交回自动之后，之前那次不算", () => {
    const off = { key: "a", from: "开", to: "关", at: 100, actor: "管理员" };
    expect(autoModeOf(undefined, off)).toBe("held");
    expect(autoModeOf({ mode: "auto", at: 200 }, off)).toBe("auto");
    expect(autoModeOf({ mode: "manual", at: 1 }, undefined)).toBe("manual");
    expect(autoModeOf(undefined, { ...off, actor: "自动" })).toBe("auto");
    expect(autoModeOf(undefined, { ...off, to: "已退役" })).toBe("held");
  });

  it("冷却期只看自动关的", () => {
    const off = { key: "a", from: "开", to: "关", at: 0, actor: "自动" };
    expect(cooldownLeft(off, 13.5 * DAY)).toBe(1);
    expect(cooldownLeft(off, AUTO_RULES.cooldownDays * DAY)).toBe(0);
    expect(cooldownLeft({ ...off, actor: "管理员" }, DAY)).toBe(0);
    expect(cooldownLeft({ ...off, to: "开" }, DAY)).toBe(0);
  });
});

describe("自己打开", () => {
  it("连续 3 天达标才开，一天只开一个，按清单的顺序；记在「自动」名下", () => {
    readyFor("my_position_exit", NOW, 2);
    expect(runAutoSwitch(db, NOW, true).opened).toBeNull();
    expect(noteOf("my_position_exit").note).toBe("达标 2/3 天");

    readyFor("my_position_exit", NOW);
    readyFor("new_market_alerts", NOW);
    beats(NOW + 300);
    expect(runAutoSwitch(db, NOW + 300, true).opened).toBe("my_position_exit");
    expect(getMyPositionExit(db)).toBe(true);
    expect(readLastChanges(db).my_position_exit).toMatchObject({
      to: "开",
      actor: "自动",
    });
    expect(outbox()[0]).toContain("自动打开</b>：聪明钱减仓提醒");
    // 同一天第二个要等到明天。
    expect(runAutoSwitch(db, NOW + 600, true).opened).toBeNull();
    expect(getNewMarketAlerts(db)).toBe(false);

    const next = NOW + DAY;
    readyFor("my_position_exit", next);
    readyFor("new_market_alerts", next);
    beats(next);
    loops(next);
    expect(runAutoSwitch(db, next, true).opened).toBe("new_market_alerts");
  });

  it("没有收运维消息的目标、引擎刚启动、有循环停着：都不开，并写明为什么", () => {
    readyFor("ladder_alerts", NOW);
    expect(runAutoSwitch(db, NOW, false).opened).toBeNull();
    expect(noteOf("ladder_alerts").note).toContain("没有收运维消息");
    started(NOW - 600);
    expect(runAutoSwitch(db, NOW, true).opened).toBeNull();
    started(NOW - DAY);
    db.prepare("UPDATE heartbeats SET last_ts = ? WHERE loop = 'alert'").run(
      NOW - 3_600,
    );
    expect(runAutoSwitch(db, NOW, true).opened).toBeNull();
    beats(NOW);
    expect(runAutoSwitch(db, NOW, true).opened).toBe("ladder_alerts");
  });

  it("手动关过的、只手动的、整体暂停的都不开；交回自动就开", () => {
    readyFor("ladder_alerts", NOW);
    setLadderAlerts(db, true);
    setLadderAlerts(db, false);
    // 改动记的是现在的时刻，测试里的「现在」在它之后。
    db.prepare("UPDATE switch_log SET at = ?").run(NOW - DAY);
    expect(runAutoSwitch(db, NOW, true).opened).toBeNull();
    expect(noteOf("ladder_alerts")).toMatchObject({
      mode: "held",
      note: "你手动关过，不再自动开",
    });
    setAutoSwitchMode(db, "ladder_alerts", "manual", NOW);
    expect(runAutoSwitch(db, NOW, true).opened).toBeNull();
    setAutoSwitchMode(db, "ladder_alerts", "auto", NOW);
    setAutoSwitchPaused(db, true);
    expect(runAutoSwitch(db, NOW, true).opened).toBeNull();
    expect(noteOf("ladder_alerts").note).toBe("自动已暂停");
    setAutoSwitchPaused(db, false);
    expect(runAutoSwitch(db, NOW, true).opened).toBe("ladder_alerts");
  });

  it("循环没跑过、合单间隔对不上、全小单等合单推送：达标也不开", () => {
    const c = (gapSec: number) => ({ c1: { verdict: "pass", gapSec } });
    readyFor("order_push", NOW, 3, c(300));
    readyFor("small_only_push", NOW);
    db.prepare("DELETE FROM config WHERE key = 'ladder_alert_run'").run();
    expect(runAutoSwitch(db, NOW, true).opened).toBeNull();
    expect(noteOf("small_only_push").note).toBe("等合单推送先开");
    readyFor("order_push", NOW, 3, c(120));
    expect(runAutoSwitch(db, NOW, true).opened).toBe("order_push");
    expect(orderPushLive(getOrderEngineConfig(db))).toBe(true);
  });

  it("翻开关时出错：没翻成就没有消息，别的开关照常", () => {
    readyFor("order_push", NOW, 3);
    readyFor("ladder_alerts", NOW);
    db.exec(
      "CREATE TRIGGER t BEFORE INSERT ON config_history BEGIN SELECT RAISE(ABORT, '坏了'); END",
    );
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(runAutoSwitch(db, NOW, true).opened).toBe("ladder_alerts");
    err.mockRestore();
    expect(getOrderEngineConfig(db).push).toBe("off");
    expect(outbox()).toHaveLength(1);
    expect(outbox()[0]).toContain("阶梯倒挂提醒");
  });
});

describe("自己关回去", () => {
  const openAuto = () => setMyPositionExit(db, true, "自动");
  const exitRun = (over: object, at: number) =>
    recordExitRun(
      db,
      {
        skipped: null,
        wallets: 20,
        read: 20,
        failed: 0,
        queued: 0,
        notices: 0,
        ...over,
      },
      at,
    );

  it("循环停了：自动开的马上关，发原因，14 天内不再开", () => {
    openAuto();
    db.prepare("UPDATE switch_log SET at = ?").run(NOW - 5 * DAY);
    exitRun({}, NOW - 60);
    expect(runAutoSwitch(db, NOW, true).closed).toEqual([]);
    exitRun({}, NOW - 5 * 3_600);
    readyFor("my_position_exit", NOW);
    const r = runAutoSwitch(db, NOW, true);
    expect(r).toMatchObject({
      opened: null,
      closed: [{ id: "my_position_exit" }],
    });
    expect(getMyPositionExit(db)).toBe(false);
    expect(outbox()[0]).toContain("300 分钟没跑成");
    exitRun({}, NOW);
    expect(runAutoSwitch(db, NOW + 300, true).opened).toBeNull();
    expect(noteOf("my_position_exit").note).toMatch(/^自动关过，\d+ 天后再看$/);
  });

  it("手动开的不替人关，只提醒，一天一次", () => {
    setMyPositionExit(db, true);
    exitRun({}, NOW - 5 * 3_600);
    const r = runAutoSwitch(db, NOW, true);
    expect(r.closed).toEqual([]);
    expect(r.warned).toHaveLength(1);
    expect(getMyPositionExit(db)).toBe(true);
    expect(outbox()[0]).toContain("没有替你关");
    expect(runAutoSwitch(db, NOW + 300, true).warned).toEqual([]);
    expect(noteOf("my_position_exit")).toMatchObject({
      byAuto: false,
      note: "手动开的，异常只提醒",
    });
  });

  it("一半钱包读不到：要持续两轮才关，中间好了就重新算", () => {
    openAuto();
    exitRun({ failed: 12 }, NOW);
    expect(runAutoSwitch(db, NOW, true).closed).toEqual([]);
    exitRun({ failed: 1 }, NOW + 3_600);
    expect(runAutoSwitch(db, NOW + 3_600, true).closed).toEqual([]);
    exitRun({ failed: 12 }, NOW + 7_200);
    expect(runAutoSwitch(db, NOW + 7_200, true).closed).toEqual([]);
    exitRun({ failed: 12 }, NOW + 14_400);
    expect(runAutoSwitch(db, NOW + 14_400, true).closed).toHaveLength(1);
  });

  it("一个人一天收几百条：关", () => {
    openAuto();
    exitRun({}, NOW);
    const ins = db.prepare(
      `INSERT INTO user_notifications (owner_user_id, event_key, kind, event_json, emitted_at, available_at)
       VALUES (1, ?, 'my_position_exit', '{}', ?, ?)`,
    );
    for (let i = 0; i <= AUTO_RULES.floodPerUser; i++)
      ins.run(`k${i}`, NOW, NOW);
    expect(runAutoSwitch(db, NOW, true).closed[0].why).toContain("201 条");
  });

  describe("合单推送", () => {
    const events = (state: string, n: number, at: number) => {
      const ins = db.prepare(
        `INSERT INTO order_events (root_id, order_id, kind, seq, usd, anchored_usd, payload, mode, push_state, created_at)
         VALUES (?, 1, 'open', 0, 1, 1, '{}', 'live', ?, ?)`,
      );
      const base = (
        db.prepare("SELECT COUNT(*) AS n FROM order_events").get() as {
          n: number;
        }
      ).n;
      for (let i = 0; i < n; i++) ins.run(base + i + 1, state, at);
    };
    const target = (okAt: number | null) =>
      db
        .prepare(
          `INSERT INTO tg_targets (label, bot_token, chat_id, kinds, created_at, last_ok_at)
           VALUES ('t', 'x', '1', ?, 0, ?)`,
        )
        .run(JSON.stringify({ large: true, ops: true }), okAt);
    const on = () =>
      setOrderEngineConfig(
        db,
        { ...getOrderEngineConfig(db), push: "on" },
        NOW - DAY,
        "自动",
      );

    it("三成发不出去、而 Telegram 本身是通的：持续 15 分钟关回逐笔", () => {
      on();
      target(NOW - 60);
      events("sent", 7, NOW - 600);
      events("failed", 5, NOW - 600);
      expect(runAutoSwitch(db, NOW, true).closed).toEqual([]);
      beats(NOW + 900);
      const r = runAutoSwitch(db, NOW + 900, true);
      expect(r.closed[0].why).toBe("近 1 小时 12 条里有 5 条没发出去");
      expect(getOrderEngineConfig(db).push).toBe("off");
      expect(outbox()[0]).toContain("回到一笔一条");
    });

    it("Telegram 整个不通：不怪合单推送", () => {
      on();
      target(NOW - 2 * 3_600);
      events("failed", 20, NOW - 600);
      runAutoSwitch(db, NOW, true);
      beats(NOW + 900);
      expect(runAutoSwitch(db, NOW + 900, true).closed).toEqual([]);
    });

    it("覆盖率掉下去：要连着两天", () => {
      on();
      const bad = { c2: { verdict: "fail", coverage: 0.84 } };
      gate("order_push", "wait", NOW, bad);
      gate("order_push", "ready", NOW - DAY, {
        c2: { verdict: "pass", coverage: 0.93 },
      });
      expect(runAutoSwitch(db, NOW, true).closed).toEqual([]);
      gate("order_push", "wait", NOW - DAY, bad);
      expect(runAutoSwitch(db, NOW, true).closed[0].why).toBe(
        "通知覆盖率掉到 84.0%，连着两天",
      );
    });
  });
});

describe("分段优选推送", () => {
  const settle = (n: number, wins: number) => {
    const { id } = segmentStrategy(db)!;
    const ins = db.prepare(
      `INSERT INTO follow_positions (strategy_id, condition_id, outcome, status, entry_price, entry_ts, realized_pnl)
       VALUES (?, ?, 'Yes', 'settled', 0.5, ?, ?)`,
    );
    for (let i = 0; i < n; i++)
      ins.run(id, `0x${i}`, NOW - DAY, i < wins ? 100 : -100);
  };
  const read = () =>
    GATES.find((g) => g.id === "segment_push")!.read({
      db,
      nowSec: NOW,
      env: {},
      memo: new Map(),
    });

  it("不满 100 笔样本不够；没多 2 个标准差再等；多了可以开", () => {
    settle(60, 50);
    expect(read()).toMatchObject({ verdict: "thin", state: "off" });
    db.exec("DELETE FROM follow_positions");
    settle(100, 55);
    expect(read().verdict).toBe("wait");
    db.exec("DELETE FROM follow_positions");
    settle(100, 62);
    expect(read()).toMatchObject({ verdict: "ready" });
    expect(read().text).toBe(
      "纸面跟单结算 100 笔赢 62，买入价该赢 50.0（+2.4 个标准差）",
    );
  });

  it("自动打开推送，改动记在策略名下，总表也读得到", () => {
    readyFor("segment_push", NOW);
    expect(runAutoSwitch(db, NOW, true).opened).toBe("segment_push");
    expect(segmentStrategy(db)?.push).toBe(true);
    expect(readBoardChanges(db).segment_push).toMatchObject({
      to: "推送中",
      actor: "自动",
    });
    expect(noteOf("segment_push").byAuto).toBe(true);
  });
});

describe("引擎每轮调用", () => {
  it("5 分钟内不重复看；发不出去的消息留到下次", async () => {
    db.prepare(
      `INSERT INTO tg_targets (label, bot_token, chat_id, kinds, created_at) VALUES ('t', 'x', '1', ?, 0)`,
    ).run(JSON.stringify({ ops: true }));
    readyFor("ladder_alerts", NOW);
    const sent: string[] = [];
    await expect(
      maybeAutoSwitch(
        db,
        async () => {
          throw new Error("网络断了");
        },
        NOW,
      ),
    ).rejects.toThrow("网络断了");
    expect(getLadderAlerts(db)).toBe(true);
    const send = async (h: string) => void sent.push(h);
    expect(await maybeAutoSwitch(db, send, NOW + 60)).toBeNull();
    beats(NOW + 300);
    await maybeAutoSwitch(db, send, NOW + 300);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain("阶梯倒挂提醒");
    expect(outbox()).toEqual([]);
  });

  it("设置坏了按默认读，不影响引擎", () => {
    db.prepare("INSERT INTO config (key, value) VALUES (?, '{坏')").run(
      AUTO_SWITCH_KEY,
    );
    readyFor("ladder_alerts", NOW);
    expect(runAutoSwitch(db, NOW, true).opened).toBe("ladder_alerts");
  });
});

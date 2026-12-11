import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "./db";
import {
  ALARM_RULES,
  ALARM_STATE_KEY,
  failingText,
  judgeLabel,
  lastedText,
  maybeUpstreamAlarm,
  planAlarms,
  readActiveAlarms,
  readAlarmState,
  readLabelWindows,
  recoveredText,
  type LabelWindow,
} from "./upstreamAlarm";
import {
  flushUpstreamMeter,
  recordUpstreamCall,
  resetUpstreamFlushClock,
  resetUpstreamMeter,
} from "./upstreamMeter";

const T0 = 1_765_454_400; // 2025-12-11 12:00:00Z,分钟对齐

function memDb(): DB {
  return openDb(":memory:") as unknown as DB;
}

function win(p: Partial<LabelWindow> & { label: string }): LabelWindow {
  return {
    calls: 0,
    clientErrors: 0,
    rateLimited: 0,
    transient: 0,
    errors: 0,
    lastClientStatus: null,
    ...p,
  };
}

/** 往计量表里写一批调用(status 每次一样),落在 atSec 那一分钟。 */
function calls(
  db: DB,
  label: string,
  n: number,
  status: number | null,
  atSec: number,
) {
  for (let i = 0; i < n; i++) {
    recordUpstreamCall({
      label,
      ms: 5,
      status,
      transient: status == null || status === 429 || status >= 500,
      nowSec: atSec,
    });
  }
  flushUpstreamMeter(db, atSec);
}

beforeEach(() => {
  resetUpstreamMeter();
  resetUpstreamFlushClock();
});
afterEach(() => {
  resetUpstreamMeter();
  vi.restoreAllMocks();
});

describe("judgeLabel", () => {
  it("4xx 至少 10 次且占一半以上 → 出事", () => {
    expect(judgeLabel({ calls: 20, clientErrors: 10 })).toBe("failing");
    expect(judgeLabel({ calls: 10, clientErrors: 10 })).toBe("failing");
  });
  it("次数不够或占比不够都不算出事", () => {
    expect(judgeLabel({ calls: 9, clientErrors: 9 })).toBe("quiet");
    // 零星的 404(刚结算的市场盘口撤了)占比低:是好的。
    expect(judgeLabel({ calls: 300, clientErrors: 20 })).toBe("ok");
    // 占比卡在中间:既不出事也不算恢复。
    expect(judgeLabel({ calls: 40, clientErrors: 12 })).toBe("quiet");
  });
  it("请求太少判不了恢复(调用方退避以后「没人问了」不是「好了」)", () => {
    expect(judgeLabel({ calls: 4, clientErrors: 0 })).toBe("quiet");
    expect(judgeLabel({ calls: 0, clientErrors: 0 })).toBe("quiet");
    expect(
      judgeLabel({ calls: ALARM_RULES.clearMinCalls, clientErrors: 0 }),
    ).toBe("ok");
  });
});

describe("planAlarms", () => {
  const failingW = win({
    label: "priceHistory",
    calls: 30,
    clientErrors: 30,
    lastClientStatus: 410,
  });
  const okW = win({ label: "priceHistory", calls: 30, clientErrors: 0 });

  it("新出事:记下并推一条", () => {
    const p = planAlarms([failingW], {}, T0, true);
    expect(p.next).toEqual({ priceHistory: { since: T0, notifiedAt: T0 } });
    expect(p.failing).toHaveLength(1);
    expect(p.failing[0].repeat).toBe(false);
    expect(p.recovered).toEqual([]);
  });

  it("没有运维出口:照样记下,通知过留空,不推", () => {
    const p = planAlarms([failingW], {}, T0, false);
    expect(p.next).toEqual({ priceHistory: { since: T0, notifiedAt: null } });
    expect(p.failing).toEqual([]);
  });

  it("以后配上了出口:补推一条(不算再提醒)", () => {
    const p = planAlarms(
      [failingW],
      { priceHistory: { since: T0 - 600, notifiedAt: null } },
      T0,
      true,
    );
    expect(p.failing).toHaveLength(1);
    expect(p.failing[0].since).toBe(T0 - 600);
    expect(p.failing[0].repeat).toBe(false);
    expect(p.next.priceHistory).toEqual({ since: T0 - 600, notifiedAt: T0 });
  });

  it("还在出事:24 小时内不再推,到点再提醒一次", () => {
    const state = { priceHistory: { since: T0 - 3600, notifiedAt: T0 - 3600 } };
    const quiet = planAlarms([failingW], state, T0, true);
    expect(quiet.failing).toEqual([]);
    expect(quiet.next).toEqual(state);
    const later = T0 - 3600 + ALARM_RULES.renotifySec;
    const again = planAlarms([failingW], state, later, true);
    expect(again.failing).toHaveLength(1);
    expect(again.failing[0].repeat).toBe(true);
    expect(again.next.priceHistory).toEqual({
      since: T0 - 3600,
      notifiedAt: later,
    });
  });

  it("恢复:清掉状态并推一条;出事时没推过的恢复也不推", () => {
    const p = planAlarms(
      [okW],
      { priceHistory: { since: T0 - 7200, notifiedAt: T0 - 7200 } },
      T0,
      true,
    );
    expect(p.next).toEqual({});
    expect(p.recovered).toHaveLength(1);
    expect(p.recovered[0].since).toBe(T0 - 7200);

    const silent = planAlarms(
      [okW],
      { priceHistory: { since: T0 - 7200, notifiedAt: null } },
      T0,
      true,
    );
    expect(silent.next).toEqual({});
    expect(silent.recovered).toEqual([]);
  });

  it("窗口里没有请求、或者判不了:状态不动", () => {
    const state = { priceHistory: { since: T0 - 7200, notifiedAt: T0 - 7200 } };
    expect(planAlarms([], state, T0, true).next).toEqual(state);
    const few = win({ label: "priceHistory", calls: 3, clientErrors: 0 });
    expect(planAlarms([few], state, T0, true).next).toEqual(state);
  });

  it("几个标签同一轮出事各进一项(正文合成一条)", () => {
    const p = planAlarms(
      [
        failingW,
        win({
          label: "fetchTrades",
          calls: 12,
          clientErrors: 12,
          lastClientStatus: 404,
        }),
        win({ label: "walletPnl", calls: 100, clientErrors: 1 }),
      ],
      {},
      T0,
      true,
    );
    expect(p.failing.map((f) => f.w.label)).toEqual([
      "priceHistory",
      "fetchTrades",
    ]);
    const text = failingText(p.failing, T0)!;
    expect(text.split("\n").filter((l) => l.startsWith("· "))).toHaveLength(2);
  });
});

describe("通知正文", () => {
  it("出事:标签、次数、占比、最近状态码;再提醒带持续时长", () => {
    const w = win({
      label: "priceHistory",
      calls: 40,
      clientErrors: 38,
      lastClientStatus: 410,
    });
    const first = failingText([{ w, since: T0, repeat: false }], T0)!;
    expect(first).toContain("⚠️ 上游接口可能变了");
    expect(first).toContain(
      "· priceHistory：40 次请求里 38 次 4xx（95%），最近一次答 410",
    );
    expect(first).not.toContain("已持续");
    const again = failingText(
      [{ w, since: T0 - 86_400 - 600, repeat: true }],
      T0,
    )!;
    expect(again).toContain("已持续 24 小时 10 分");
  });
  it("恢复:出事持续了多久", () => {
    const w = win({ label: "priceHistory", calls: 20, clientErrors: 1 });
    const t = recoveredText([{ w, since: T0 - 5400 }], T0)!;
    expect(t).toContain("✅ 上游接口恢复了");
    expect(t).toContain("4xx 占 5%（出事持续了 1 小时 30 分）");
  });
  it("没有要推的返回 null", () => {
    expect(failingText([], T0)).toBeNull();
    expect(recoveredText([], T0)).toBeNull();
  });
  it("lastedText", () => {
    expect(lastedText(30)).toBe("不到 1 分钟");
    expect(lastedText(600)).toBe("10 分钟");
    expect(lastedText(7200)).toBe("2 小时");
    expect(lastedText(-5)).toBe("不到 1 分钟");
  });
});

describe("readLabelWindows / readAlarmState", () => {
  it("按标签合计近 60 分钟,窗口外的不算,最近的 4xx 状态码来自最新那一分钟", () => {
    const db = memDb();
    calls(db, "priceHistory", 5, 404, T0 - 3 * 3600); // 窗口外
    calls(db, "priceHistory", 6, 404, T0 - 30 * 60);
    calls(db, "priceHistory", 6, 410, T0 - 5 * 60);
    calls(db, "priceHistory", 2, 200, T0 - 60);
    calls(db, "walletPnl", 3, 200, T0);
    const ws = readLabelWindows(db, T0);
    expect(ws).toEqual([
      {
        label: "priceHistory",
        calls: 14,
        clientErrors: 12,
        rateLimited: 0,
        transient: 0,
        errors: 0,
        lastClientStatus: 410,
      },
      {
        label: "walletPnl",
        calls: 3,
        clientErrors: 0,
        rateLimited: 0,
        transient: 0,
        errors: 0,
        lastClientStatus: null,
      },
    ]);
    db.close();
  });

  it("坏掉的状态 JSON 读成空,不抛", () => {
    const db = memDb();
    db.prepare("INSERT INTO config (key, value) VALUES (?, ?)").run(
      ALARM_STATE_KEY,
      "{not json",
    );
    expect(readAlarmState(db)).toEqual({});
    db.prepare("UPDATE config SET value = ? WHERE key = ?").run(
      JSON.stringify({ a: { since: "x" }, b: { since: 5, notifiedAt: "y" } }),
      ALARM_STATE_KEY,
    );
    expect(readAlarmState(db)).toEqual({ b: { since: 5, notifiedAt: null } });
    db.close();
  });
});

describe("maybeUpstreamAlarm", () => {
  it("出事推一条、存状态;下一轮不重复;恢复推一条", async () => {
    const db = memDb();
    const sent: string[] = [];
    const send = async (t: string) => {
      sent.push(t);
    };
    calls(db, "priceHistory", 20, 410, T0 - 120);
    const r1 = await maybeUpstreamAlarm(db, send, T0);
    expect(r1).toEqual({ sent: 1, failed: 0, active: ["priceHistory"] });
    expect(sent[0]).toContain(
      "priceHistory：20 次请求里 20 次 4xx（100%），最近一次答 410",
    );
    expect(readActiveAlarms(db, T0)).toEqual([
      {
        label: "priceHistory",
        since: T0,
        notifiedAt: T0,
        window: expect.objectContaining({ calls: 20, clientErrors: 20 }),
      },
    ]);

    const r2 = await maybeUpstreamAlarm(db, send, T0 + 300);
    expect(r2.sent).toBe(0);
    expect(sent).toHaveLength(1);

    // 两小时后:换了新接口,一小时内全是 200。
    calls(db, "priceHistory", 30, 200, T0 + 7200 - 60);
    const r3 = await maybeUpstreamAlarm(db, send, T0 + 7200);
    expect(r3).toEqual({ sent: 1, failed: 0, active: [] });
    expect(sent[1]).toContain("✅ 上游接口恢复了");
    expect(sent[1]).toContain("出事持续了 2 小时");
    expect(readActiveAlarms(db, T0 + 7200)).toEqual([]);
    db.close();
  });

  it("没有运维出口:不推,出事照样记(/manage 要显示)", async () => {
    const db = memDb();
    calls(db, "priceHistory", 20, 410, T0 - 120);
    const r = await maybeUpstreamAlarm(db, undefined, T0);
    expect(r).toEqual({ sent: 0, failed: 0, active: ["priceHistory"] });
    expect(readAlarmState(db)).toEqual({
      priceHistory: { since: T0, notifiedAt: null },
    });
    db.close();
  });

  it("推送失败:出事记着,通知过留空,下一轮再推", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const db = memDb();
    calls(db, "priceHistory", 20, 410, T0 - 120);
    const r1 = await maybeUpstreamAlarm(
      db,
      async () => {
        throw new Error("telegram down");
      },
      T0,
    );
    expect(r1).toEqual({ sent: 0, failed: 1, active: ["priceHistory"] });
    expect(readAlarmState(db)).toEqual({
      priceHistory: { since: T0, notifiedAt: null },
    });
    const sent: string[] = [];
    const r2 = await maybeUpstreamAlarm(
      db,
      async (t) => {
        sent.push(t);
      },
      T0 + 300,
    );
    expect(r2.sent).toBe(1);
    expect(readAlarmState(db).priceHistory).toEqual({
      since: T0,
      notifiedAt: T0 + 300,
    });
    db.close();
  });

  it("恢复的推送失败:状态退回,下一轮再推恢复", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const db = memDb();
    db.prepare("INSERT INTO config (key, value) VALUES (?, ?)").run(
      ALARM_STATE_KEY,
      JSON.stringify({
        priceHistory: { since: T0 - 3600, notifiedAt: T0 - 3600 },
      }),
    );
    calls(db, "priceHistory", 10, 200, T0 - 60);
    const r = await maybeUpstreamAlarm(
      db,
      async () => {
        throw new Error("down");
      },
      T0,
    );
    expect(r).toEqual({ sent: 0, failed: 1, active: ["priceHistory"] });
    expect(readAlarmState(db).priceHistory).toEqual({
      since: T0 - 3600,
      notifiedAt: T0 - 3600,
    });
    db.close();
  });
});

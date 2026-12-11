import { describe, expect, it } from "vitest";
import { calendarFromRows, readCalendarBoard } from "./calendarBoard";
import {
  CALENDAR_HORIZON_SEC,
  CALENDAR_WATCH_FRESH_SEC,
  CALENDAR_WAVE_HORIZON_SEC,
} from "./calendarRules";
import { openDb, type DB } from "./db";
import {
  SETTLE_STALE_AFTER_SEC,
  type StoredSettlement,
} from "./holdingsSettlement";
import type { BoardRow } from "./marketsBoard";

const NOW = 1_800_000_000;
const HOUR = 3600;
const DAY = 86_400;

let seq = 0;
/** 一行总表:默认是一个普通市场,价格 40¢,没有截止时间、不在结算。 */
const row = (over: Partial<BoardRow> = {}): BoardRow =>
  ({
    conditionId: `0x${(++seq).toString(16).padStart(4, "0")}`,
    title: "Title?",
    eventSlug: null,
    eventTitle: null,
    category: "Politics",
    subcategory: null,
    outcome0: "Yes",
    outcome1: "No",
    price: 0.4,
    vol24: 50_000,
    oi: 20_000,
    eventOi: null,
    eventVol24: null,
    endTs: null,
    startTs: null,
    negRisk: false,
    shortWindow: false,
    sports: false,
    umaStatus: null,
    ...over,
  }) as BoardRow;

const HEAD = { asOf: NOW - 60, stale: false, partial: false };

/** settlement_watch 的一行:默认刚查过,在挑战期。 */
const stored = (
  conditionId: string,
  over: Partial<StoredSettlement> = {},
): [string, StoredSettlement] => [
  conditionId.toLowerCase(),
  {
    conditionId: conditionId.toLowerCase(),
    phase: "proposed",
    status: "proposed",
    verdict: { kind: "outcome", index: 1 },
    contested: false,
    extendedReview: false,
    expectedAt: NOW + 2 * HOUR,
    updatedAt: NOW - HOUR,
    resolvedAt: null,
    wasArbitrated: null,
    phaseSince: NOW - HOUR,
    checkedAt: NOW - 300,
    nextCheckAt: NOW + 300,
    ...over,
  },
];

const ids = (xs: { conditionId: string }[]): string[] =>
  xs.map((x) => x.conditionId);
const build = (
  rows: BoardRow[],
  states: [string, StoredSettlement][] = [],
  checkedAt: number | null = NOW - 300,
) => calendarFromRows(HEAD, rows, new Map(states), checkedAt, NOW);

describe("calendarFromRows:往后要截止、要开赛的", () => {
  it("只列窗口里的,按时刻排;过去的、太远的、没有时间的都不列", () => {
    const late = row({ endTs: NOW + 3 * DAY });
    const soon = row({ endTs: NOW + HOUR });
    const edge = row({ endTs: NOW + CALENDAR_HORIZON_SEC });
    const beyond = row({ endTs: NOW + CALENDAR_HORIZON_SEC + 1 });
    const past = row({ endTs: NOW - HOUR });
    const now = row({ endTs: NOW });
    const none = row({ endTs: null });
    const cal = build([late, soon, edge, beyond, past, now, none]);
    expect(ids(cal.markets)).toEqual(ids([soon, late, edge]));
    expect(cal.until).toBe(NOW + CALENDAR_HORIZON_SEC);
    expect(cal.markets[0]).toMatchObject({ at: NOW + HOUR, kind: "end" });
  });

  it("窗口是 7 天再多一天:访客的时区里第 7 天也是整天", () => {
    expect(CALENDAR_HORIZON_SEC).toBe(8 * DAY);
  });

  it("比赛盘看开赛时刻;开赛时刻不在窗口里就看截止时间", () => {
    const game = row({
      sports: true,
      startTs: NOW + 2 * HOUR,
      endTs: NOW + 5 * DAY,
    });
    const started = row({
      sports: true,
      startTs: NOW - HOUR,
      endTs: NOW + 3 * HOUR,
    });
    // 不是体育的市场,有开赛时刻也只看截止时间。
    const notSports = row({ startTs: NOW + HOUR, endTs: NOW + 4 * HOUR });
    const cal = build([game, started, notSports]);
    expect(cal.markets.map((m) => [m.conditionId, m.kind, m.at])).toEqual([
      [game.conditionId, "start", NOW + 2 * HOUR],
      [started.conditionId, "end", NOW + 3 * HOUR],
      [notSports.conditionId, "end", NOW + 4 * HOUR],
    ]);
  });

  it("短周期盘不列(它们几分钟就截止一个,会刷满整张表)", () => {
    const short = row({ shortWindow: true, endTs: NOW + 600 });
    const normal = row({ endTs: NOW + 600 });
    expect(ids(build([short, normal]).markets)).toEqual([normal.conditionId]);
  });

  it("负风险市场的未平仓量不算(按市场的读数随价格变),事件的照给;金额取整", () => {
    const nr = row({
      negRisk: true,
      oi: 12_345.6,
      eventOi: 987_654.4,
      vol24: 1234.5,
      endTs: NOW + HOUR,
    });
    const plain = row({ oi: 5000.4, endTs: NOW + 2 * HOUR });
    const [a, b] = build([nr, plain]).markets;
    expect(a).toMatchObject({ oi: null, eventOi: 987_654, vol24: 1235 });
    expect(b).toMatchObject({ oi: 5000 });
  });

  it("在结算的市场在日历里也标出它在哪一档", () => {
    const r = row({ endTs: NOW + HOUR, umaStatus: "proposed" });
    expect(build([r]).markets[0].settling).toBe("proposed");
  });
});

describe("calendarFromRows:结算潮", () => {
  it("往后 30 天(多一天)每个市场一条,时刻的规矩和日历一样;短周期盘、太远的不列", () => {
    const near = row({
      endTs: NOW + HOUR,
      eventSlug: "e1",
      category: "Sports",
    });
    const far = row({ endTs: NOW + 20 * DAY, eventSlug: "", oi: 12_345.6 });
    const game = row({
      sports: true,
      startTs: NOW + 2 * DAY,
      endTs: NOW + 40 * DAY,
      eventSlug: "g",
    });
    const neg = row({
      endTs: NOW + 5 * DAY,
      eventSlug: "n",
      negRisk: true,
      oi: 999,
      eventOi: 50_000.4,
    });
    const edge = row({ endTs: NOW + CALENDAR_WAVE_HORIZON_SEC });
    const beyond = row({ endTs: NOW + CALENDAR_WAVE_HORIZON_SEC + 1 });
    const short = row({ endTs: NOW + HOUR, shortWindow: true });
    const cal = build([far, near, game, neg, edge, beyond, short]);
    expect(CALENDAR_WAVE_HORIZON_SEC).toBe(31 * DAY);
    expect(cal.waveUntil).toBe(NOW + CALENDAR_WAVE_HORIZON_SEC);
    expect(cal.wave.map((w) => w.at)).toEqual([
      NOW + HOUR,
      NOW + 2 * DAY,
      NOW + 5 * DAY,
      NOW + 20 * DAY,
      NOW + CALENDAR_WAVE_HORIZON_SEC,
    ]);
    expect(cal.wave[0]).toMatchObject({ ev: "e1", cat: "Sports" });
    // 没有事件:用市场自己的 conditionId;金额取整。
    expect(cal.wave[3]).toMatchObject({ ev: far.conditionId, oi: 12_346 });
    // 负风险:市场的不算,事件的照给。
    expect(cal.wave[2]).toMatchObject({ ev: "n", oi: null, eoi: 50_000 });
    // 表还是只列 8 天。
    expect(cal.markets).toHaveLength(3);
  });
});

describe("calendarFromRows:正在结算的", () => {
  it("gamma 的状态:有人提议是挑战期,被质疑是被质疑;别的不算", () => {
    const p = row({ umaStatus: "proposed", eventOi: 100 });
    const d = row({ umaStatus: "disputed", eventOi: 200 });
    const resolved = row({ umaStatus: "resolved" });
    const open = row({ umaStatus: "" });
    const none = row({ umaStatus: null });
    const cal = build([p, d, resolved, open, none]);
    expect(cal.settling.map((s) => [s.conditionId, s.phase, s.source])).toEqual(
      [
        [d.conditionId, "challenged", "gamma"],
        [p.conditionId, "proposed", "gamma"],
      ],
    );
    expect(cal.settling[0]).toMatchObject({
      verdict: null,
      expectedAt: null,
      since: null,
    });
  });

  it("本站查过的(不到 30 分钟)先看它:分得出三档,带提议和预计结算时刻", () => {
    const a = row({ umaStatus: "disputed", eventOi: 300 });
    const b = row({ umaStatus: "proposed", eventOi: 200 });
    const c = row({ umaStatus: null, eventOi: 100 });
    const cal = build(
      [a, b, c],
      [
        stored(a.conditionId, {
          phase: "disputed",
          verdict: { kind: "split" },
        }),
        stored(b.conditionId, { phase: "challenged" }),
        // gamma 还没跟上:本站已经查到有人提议了。
        stored(c.conditionId, {
          phase: "proposed",
          verdict: { kind: "outcome", index: 0 },
          expectedAt: NOW + 7200,
          phaseSince: NOW - 600,
        }),
      ],
    );
    expect(cal.settling.map((s) => [s.conditionId, s.phase, s.source])).toEqual(
      [
        [a.conditionId, "disputed", "resolutions"],
        [b.conditionId, "challenged", "resolutions"],
        [c.conditionId, "proposed", "resolutions"],
      ],
    );
    expect(cal.settling[0].verdict).toBe("split");
    expect(cal.settling[1].verdict).toBe(1);
    expect(cal.settling[2]).toMatchObject({
      verdict: 0,
      expectedAt: NOW + 7200,
      since: NOW - 600,
    });
  });

  it("本站查到已结算:不再算结算中,gamma 还说有人提议也不算", () => {
    const r = row({ umaStatus: "proposed", endTs: NOW + HOUR });
    const cal = build([r], [stored(r.conditionId, { phase: "resolved" })]);
    expect(cal.settling).toEqual([]);
    expect(cal.markets[0].settling).toBeNull();
  });

  it("本站查到还没人提议、但 gamma 说有:看 gamma(它每 5 分钟一轮,更新)", () => {
    const r = row({ umaStatus: "proposed" });
    const cal = build([r], [stored(r.conditionId, { phase: "pending" })]);
    expect(cal.settling.map((s) => [s.phase, s.source])).toEqual([
      ["proposed", "gamma"],
    ]);
  });

  it("本站那一行太旧(掉出持仓榜前列以后不再更新):当它没查过", () => {
    const r = row({ umaStatus: "proposed" });
    const old = stored(r.conditionId, {
      phase: "disputed",
      checkedAt: NOW - CALENDAR_WATCH_FRESH_SEC - 1,
    });
    expect(build([r], [old]).settling[0]).toMatchObject({
      phase: "proposed",
      source: "gamma",
      verdict: null,
    });
    const gone = row({ umaStatus: null });
    const oldGone = stored(gone.conditionId, {
      checkedAt: NOW - CALENDAR_WATCH_FRESH_SEC - 1,
    });
    expect(build([gone], [oldGone]).settling).toEqual([]);
  });

  it("按未平仓量排:事件的读数优先,没有看市场的;都没有的排最后", () => {
    const small = row({ umaStatus: "proposed", eventOi: null, oi: 5000 });
    const big = row({ umaStatus: "proposed", eventOi: 900_000 });
    const nothing = row({ umaStatus: "proposed", eventOi: null, oi: null });
    const mid = row({ umaStatus: "proposed", eventOi: 50_000 });
    expect(ids(build([small, big, nothing, mid]).settling)).toEqual(
      ids([big, mid, small, nothing]),
    );
  });

  it("短周期盘不算;不在窗口里的也照样列(结算不看截止时间)", () => {
    const short = row({ shortWindow: true, umaStatus: "proposed" });
    const ended = row({ umaStatus: "proposed", endTs: NOW - 3 * DAY });
    const cal = build([short, ended]);
    expect(ids(cal.settling)).toEqual([ended.conditionId]);
    expect(cal.markets).toEqual([]);
  });

  it("结算进度这一轮查成的时刻:超过 30 分钟算旧,没查过不算旧", () => {
    expect(build([], [], NOW - SETTLE_STALE_AFTER_SEC).settleStale).toBe(false);
    expect(build([], [], NOW - SETTLE_STALE_AFTER_SEC - 1).settleStale).toBe(
      true,
    );
    expect(build([], [], null)).toMatchObject({
      settleCheckedAt: null,
      settleStale: false,
    });
  });
});

describe("readCalendarBoard:从库里读", () => {
  const cid = (k: number): string => "0x" + k.toString(16).padStart(64, "0");
  function market(db: DB, k: number, endTs: number, uma = ""): void {
    db.prepare(
      `INSERT INTO series_market (id, condition_id, slug, title, first_seen, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(k, cid(k), `m-${k}`, `Market ${k}?`, NOW - 30 * DAY, NOW);
    db.prepare(
      `INSERT INTO market_latest (condition_id, market_id, rank, seen_at, slug, title, outcome0, outcome1,
         price, vol24, end_ts, uma_status)
       VALUES (?, ?, ?, ?, ?, ?, 'Yes', 'No', 0.7, 10000, ?, ?)`,
    ).run(cid(k), k, k, NOW - 60, `m-${k}`, `Market ${k}?`, endTs, uma);
  }

  it("快照里的市场加上本站存的结算进度和那一轮的时刻", () => {
    const db = openDb(":memory:");
    try {
      market(db, 1, NOW + 2 * HOUR);
      market(db, 2, NOW - DAY, "disputed");
      db.prepare(
        `INSERT INTO settlement_watch (condition_id, phase, status, verdict, contested, extended_review,
           expected_at, updated_at, resolved_at, was_arbitrated, phase_since, checked_at, next_check_at)
         VALUES (?, 'disputed', 'disputed', '1', 1, 0, ?, ?, NULL, NULL, ?, ?, ?)`,
      ).run(
        cid(2),
        NOW + DAY,
        NOW - HOUR,
        NOW - 2 * HOUR,
        NOW - 120,
        NOW + 480,
      );
      db.prepare("INSERT INTO config (key, value) VALUES (?, ?)").run(
        "settlement_watch_run",
        JSON.stringify({
          startedAt: NOW - 130,
          finishedAt: NOW - 120,
          tracked: 50,
          due: 3,
          checked: 3,
          failed: 0,
          changes: 0,
          lastOkAt: NOW - 120,
          firstError: null,
        }),
      );
      const cal = readCalendarBoard(db, NOW);
      expect(cal.asOf).toBe(NOW - 60);
      expect(ids(cal.markets)).toEqual([cid(1)]);
      expect(cal.markets[0]).toMatchObject({
        title: "Market 1?",
        outcome0: "Yes",
        price: 0.7,
        kind: "end",
      });
      expect(cal.settling).toHaveLength(1);
      expect(cal.settling[0]).toMatchObject({
        conditionId: cid(2),
        phase: "disputed",
        source: "resolutions",
        expectedAt: NOW + DAY,
        challengeEndsAt: null,
        since: NOW - 2 * HOUR,
      });
      expect(cal.settleCheckedAt).toBe(NOW - 120);
      // 新版市场在挑战期里(W4):挑战期截止跟着 settlement_watch 走。
      db.prepare(
        "UPDATE settlement_watch SET phase = 'proposed', status = 'active', challenge_ends_at = ? WHERE condition_id = ?",
      ).run(NOW + 3 * HOUR, cid(2));
      db.prepare(
        "UPDATE market_latest SET uma_status = 'proposed' WHERE condition_id = ?",
      ).run(cid(2));
      expect(readCalendarBoard(db, NOW).settling[0]).toMatchObject({
        phase: "proposed",
        challengeEndsAt: NOW + 3 * HOUR,
      });
      expect(cal.settleStale).toBe(false);
    } finally {
      db.close();
    }
  });

  it("新库:空的,不是错误", () => {
    const db = openDb(":memory:");
    try {
      expect(readCalendarBoard(db, NOW)).toMatchObject({
        asOf: null,
        markets: [],
        settling: [],
        settleCheckedAt: null,
      });
    } finally {
      db.close();
    }
  });
});

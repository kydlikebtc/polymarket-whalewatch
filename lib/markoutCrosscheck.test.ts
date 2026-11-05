import { afterEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "./db";
import {
  MARKOUT_RULES,
  MARKOUT_RUN_KEY,
  buildMarkoutReport,
  checkKey,
  classify,
  fetchV2Window,
  gridWindow,
  inReach,
  isDue,
  loadCheckRows,
  loadLocalItems,
  loadMarkoutReport,
  markWindow,
  pickDue,
  planRequests,
  readMark,
  readMarkoutRun,
  runMarkoutCrosscheck,
  spaced,
  tone,
  type CheckRow,
  type LocalItem,
  type LocalMark,
  type MarkKey,
} from "./markoutCrosscheck";

// markout 价格源并排核对(第二轮 U17):本站存下的 CLOB 读数,和 /v2/prices-history 按同一条
// 取点规矩重算的读数逐个比。只出报告,不写成绩和跟单。

afterEach(() => {
  vi.unstubAllGlobals();
});

const NOW = 1_800_000_000;
const DAY = 86_400;
const C1 = `0x${"1".padStart(64, "a")}`;

const pts = (...xs: [number, number][]) => xs.map(([t, p]) => ({ t, p }));

let seq = 0;
function seedAlert(
  db: DB,
  o: {
    type?: string;
    payload: Record<string, unknown> | string;
    createdAt?: number;
    dedupKey?: string;
    outcome?: {
      p10?: number | null;
      p1h?: number | null;
      p24?: number | null;
      checkedAt: number;
    };
  },
): number {
  const id = Number(
    db
      .prepare(
        "INSERT INTO alerts (type, dedup_key, payload, created_at) VALUES (?, ?, ?, ?)",
      )
      .run(
        o.type ?? "large",
        o.dedupKey ?? `k${++seq}`,
        typeof o.payload === "string" ? o.payload : JSON.stringify(o.payload),
        o.createdAt ?? NOW - DAY,
      ).lastInsertRowid,
  );
  if (o.outcome) {
    db.prepare(
      "INSERT INTO alert_outcomes (alert_id, price_10m, price_1h, price_24h, resolved, checked_at) VALUES (?, ?, ?, ?, 0, ?)",
    ).run(
      id,
      o.outcome.p10 ?? null,
      o.outcome.p1h ?? null,
      o.outcome.p24 ?? null,
      o.outcome.checkedAt,
    );
  }
  return id;
}

function seedPosition(
  db: DB,
  o: {
    formationTs: number | null;
    fp?: number | null;
    m30?: number | null;
    m2h?: number | null;
    asset?: string;
    entry?: number;
  },
): number {
  return Number(
    db
      .prepare(
        `INSERT INTO follow_positions (strategy_id, condition_id, outcome, asset, outcome_index, title, entry_ts, entry_price, size_usd, shares, status, formation_ts, formation_price, markout_30m, markout_2h)
         VALUES (1, ?, ?, ?, 0, 'Pos market', ?, ?, 100, 200, 'open', ?, ?, ?, ?)`,
      )
      .run(
        C1,
        `O${++seq}`,
        o.asset ?? "tokP",
        (o.formationTs ?? NOW) + 120,
        o.entry ?? 0.55,
        o.formationTs,
        o.fp ?? null,
        o.m30 ?? null,
        o.m2h ?? null,
      ).lastInsertRowid,
  );
}

function item(
  o: Partial<LocalItem> & { id: number; marks: LocalMark[] },
): LocalItem {
  return {
    kind: "alert",
    asset: `tok${o.id}`,
    conditionId: C1,
    title: `Market ${o.id}`,
    outcome: "Yes",
    type: "large",
    side: "BUY",
    entry: 0.5,
    ts: NOW - DAY,
    createdAt: NOW - DAY,
    foldKey: null,
    ...o,
  };
}

const mk = (
  mark: MarkKey,
  targetTs: number,
  stored: number | null,
): LocalMark => ({ mark, targetTs, stored });

function check(
  o: Partial<CheckRow> & Pick<CheckRow, "kind" | "refId" | "mark">,
): CheckRow {
  return {
    targetTs: NOW - DAY,
    v2Price: 0.5,
    v2Ts: NOW - DAY,
    nearLo: 0.5,
    nearHi: 0.5,
    winLo: 0.5,
    winHi: 0.5,
    points: 61,
    attempts: 1,
    checkedAt: NOW - 100,
    error: null,
    ...o,
  };
}

const rowsOf = (...rs: CheckRow[]) =>
  new Map(rs.map((r) => [checkKey(r.kind, r.refId, r.mark), r]));

describe("窗口与到点", () => {
  it("±30 分钟窗口、±5 分钟网格;形成价只看以前的点", () => {
    expect(markWindow("1h", 10_000)).toEqual({ lo: 8_200, hi: 11_800 });
    expect(markWindow("formation", 10_000)).toEqual({ lo: 8_200, hi: 10_000 });
    expect(gridWindow("24h", 10_000)).toEqual({ lo: 9_700, hi: 10_300 });
    expect(gridWindow("formation", 10_000)).toEqual({ lo: 9_400, hi: 10_000 });
  });

  it("窗口收齐再过 5 分钟才到点;窗口起点早于 7 天前就够不着 v2", () => {
    const t = NOW - 1_900; // 窗口止于 NOW − 100,再等 5 分钟
    expect(isDue("10m", t, NOW)).toBe(false);
    expect(isDue("10m", t, NOW + 200)).toBe(true);
    expect(isDue("formation", NOW - 300, NOW)).toBe(true);
    expect(inReach("24h", NOW - 7 * DAY + 1_800, NOW)).toBe(true);
    expect(inReach("24h", NOW - 7 * DAY + 1_799, NOW)).toBe(false);
  });
});

describe("readMark", () => {
  it("取离目标最近的点,一样近取早的;带上 ±5 分钟和 ±30 分钟的价格区间", () => {
    const t = 100_000;
    const r = readMark(
      pts(
        [t - 1_900, 0.1], // 窗口外
        [t - 1_800, 0.4],
        [t - 240, 0.48],
        [t - 60, 0.5],
        [t + 60, 0.52],
        [t + 600, 0.6],
        [t + 1_860, 0.9], // 窗口外
      ),
      "1h",
      t,
    );
    expect(r).toEqual({
      v2Price: 0.5,
      v2Ts: t - 60,
      nearLo: 0.48,
      nearHi: 0.52,
      winLo: 0.4,
      winHi: 0.6,
      points: 5,
    });
  });

  it("形成价取目标时刻及以前最晚的点;没有点全是空", () => {
    const t = 100_000;
    const r = readMark(
      pts([t - 1_200, 0.3], [t - 60, 0.31], [t + 30, 0.9]),
      "formation",
      t,
    );
    expect(r.v2Price).toBe(0.31);
    expect(r.v2Ts).toBe(t - 60);
    expect(r.winHi).toBe(0.31); // 目标之后的点不算
    expect(r.nearLo).toBe(0.31); // 此前 10 分钟只有一个点
    expect(readMark([], "10m", t)).toEqual({
      v2Price: null,
      v2Ts: null,
      nearLo: null,
      nearHi: null,
      winLo: null,
      winHi: null,
      points: 0,
    });
  });
});

describe("planRequests", () => {
  it("窗口重叠或相邻的并成一次请求,起止对齐整分钟;离得远的分开问", () => {
    const T = 1_000_030; // 不在整分钟上
    const reqs = planRequests([
      mk("24h", T + DAY, 0.5),
      mk("10m", T + 600, 0.5),
      mk("1h", T + 3_600, 0.5),
    ]);
    expect(reqs.map((r) => r.marks.map((m) => m.mark))).toEqual([
      ["10m", "1h"],
      ["24h"],
    ]);
    expect(reqs[0].start).toBe(Math.floor((T + 600 - 1_800) / 60) * 60);
    expect(reqs[0].end).toBe(Math.ceil((T + 3_600 + 1_801) / 60) * 60);
    expect(reqs[0].start % 60).toBe(0);
    expect(reqs[1].end % 60).toBe(0);

    const F = 2_000_000;
    expect(
      planRequests([
        mk("formation", F, 0.5),
        mk("30m", F + 1_800, 0.5),
        mk("2h", F + 7_200, 0.5),
      ]).map((r) => r.marks.map((m) => m.mark)),
    ).toEqual([["formation", "30m"], ["2h"]]);
  });
});

describe("fetchV2Window", () => {
  it("一个窗口一次请求:1 分钟网格、limit 10000;夹在网格之间的单笔成交点不要", async () => {
    const calls: string[] = [];
    const fetcher = vi.fn(async (url: string) => {
      calls.push(url);
      return new Response(
        JSON.stringify({
          data: [
            { timestamp: 120, price: 0.52, resolution_seconds: 60 },
            { timestamp: 60, price: 0.5, resolution_seconds: 60 },
            { timestamp: 150, price: 0.6, resolution_seconds: 0 },
            { timestamp: 180, price: 2 }, // 坏行
          ],
          pagination: { next_cursor: null, has_more: false },
        }),
        { status: 200 },
      );
    });
    expect(await fetchV2Window("tokA", 60, 240, fetcher)).toEqual(
      pts([60, 0.5], [120, 0.52]),
    );
    const u = new URL(calls[0]);
    expect(u.pathname).toBe("/v2/prices-history");
    expect(Object.fromEntries(u.searchParams)).toEqual({
      token_id: "tokA",
      start: "60",
      end: "240",
      bucket_seconds: "60",
      limit: "10000",
    });
  });

  it("说还有下一页就跟 cursor;卡住的 cursor 停下;上游非 2xx 抛错;页数用完抛错", async () => {
    const page = (data: unknown[], next: string | null) =>
      new Response(
        JSON.stringify({ data, pagination: { next_cursor: next } }),
        { status: 200 },
      );
    let n = 0;
    const two = vi.fn(async () =>
      ++n === 1
        ? page([{ timestamp: 60, price: 0.5 }], "c1")
        : page([{ timestamp: 120, price: 0.6 }], null),
    );
    expect(await fetchV2Window("t", 0, 300, two)).toEqual(
      pts([60, 0.5], [120, 0.6]),
    );
    expect(two).toHaveBeenCalledTimes(2);

    const stuck = vi.fn(async () =>
      page([{ timestamp: 60, price: 0.5 }], "same"),
    );
    await expect(fetchV2Window("t", 0, 300, stuck)).rejects.toThrow(
      "paging did not finish",
    );
    let k = 0;
    const endless = vi.fn(async () =>
      page([{ timestamp: 60, price: 0.5 }], `c${++k}`),
    );
    await expect(fetchV2Window("t", 0, 300, endless)).rejects.toThrow(
      "paging did not finish",
    );
    expect(endless).toHaveBeenCalledTimes(3);

    const bad = vi.fn(async () => new Response("no", { status: 503 }));
    await expect(fetchV2Window("t", 0, 300, bad)).rejects.toThrow(
      "prices-history 503",
    );
  });
});

describe("spaced", () => {
  it("相邻两次调用的开始至少隔 gapMs,几路并发一起排队;空闲够久就不等", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(1_000_000);
      const starts: number[] = [];
      const f = spaced(async (i: number) => {
        starts.push(Date.now());
        return i;
      }, MARKOUT_RULES.minGapMs);
      const all = Promise.all([f(1), f(2), f(3)]);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(await all).toEqual([1, 2, 3]);
      expect(starts).toEqual([1_000_000, 1_000_150, 1_000_300]);
      await f(4);
      expect(starts[3]).toBe(1_001_000);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("loadLocalItems", () => {
  it("告警:存了价的读数,加上问过 CLOB 没取到的;共识按最后一笔计时、按升级行折叠", () => {
    const db = openDb(":memory:");
    const T = NOW - 2 * DAY;
    const a1 = seedAlert(db, {
      payload: {
        asset: "tokA",
        conditionId: C1.toUpperCase().replace("0X", "0x"),
        price: 0.5,
        timestamp: T,
        side: "SELL",
        outcomeIndex: 0,
        title: "Fed cuts?",
        outcome: "Yes",
      },
      outcome: { p10: 0.55, p1h: 0.56, checkedAt: T + DAY + 400 },
    });
    const L = NOW - 3 * 3_600;
    const a2 = seedAlert(db, {
      type: "consensus",
      dedupKey: "consensus:0xabc:Yes:3",
      payload: {
        asset: "tokB",
        conditionId: C1,
        avgBuyPrice: 0.4,
        lastTs: L,
        outcomeIndex: 1,
        title: "Group",
        outcome: "No",
      },
      // 10 分钟问过(有值);1 小时还没问过,不算发布。
      outcome: { p10: 0.41, checkedAt: L + 900 },
    });
    seedAlert(db, {
      payload: "{not json",
      outcome: { p10: 0.5, checkedAt: NOW },
    });
    seedAlert(db, {
      payload: {
        asset: "tokC",
        conditionId: C1,
        price: 0.5,
        timestamp: T,
        side: "BUY",
        outcomeIndex: 0,
      },
    }); // 没有成绩行
    seedAlert(db, {
      payload: {
        asset: "tokD",
        conditionId: C1,
        price: 0.5,
        timestamp: NOW - 100,
        side: "BUY",
        outcomeIndex: 0,
      },
      outcome: { checkedAt: NOW - 50 },
    }); // 一个读数都还没到点
    seedAlert(db, {
      createdAt: NOW - 30 * DAY,
      payload: {
        asset: "tokE",
        conditionId: C1,
        price: 0.5,
        timestamp: NOW - 30 * DAY,
        side: "BUY",
        outcomeIndex: 0,
      },
      outcome: { p10: 0.5, checkedAt: NOW - 29 * DAY },
    });
    const p1 = seedPosition(db, { formationTs: NOW - DAY, fp: 0.5, m30: 0.52 });
    seedPosition(db, { formationTs: null, fp: 0.5 });
    seedPosition(db, { formationTs: NOW - DAY, asset: "", fp: 0.5 });

    const items = loadLocalItems(db, NOW - 10 * DAY);
    expect(items.map((i) => `${i.kind}:${i.id}`)).toEqual([
      `alert:${a1}`,
      `alert:${a2}`,
      `position:${p1}`,
    ]);
    expect(items[0]).toMatchObject({
      asset: "tokA",
      conditionId: C1,
      side: "SELL",
      entry: 0.5,
      ts: T,
      title: "Fed cuts?",
      outcome: "Yes",
      foldKey: null,
      marks: [
        { mark: "10m", targetTs: T + 600, stored: 0.55 },
        { mark: "1h", targetTs: T + 3_600, stored: 0.56 },
        { mark: "24h", targetTs: T + DAY, stored: null },
      ],
    });
    expect(items[1]).toMatchObject({
      type: "consensus",
      side: "BUY",
      entry: 0.4,
      ts: L,
      foldKey: "consensus:0xabc:Yes",
      marks: [{ mark: "10m", targetTs: L + 600, stored: 0.41 }],
    });
    expect(items[2]).toMatchObject({
      kind: "position",
      side: "BUY",
      entry: 0.55,
      type: null,
      marks: [
        { mark: "formation", targetTs: NOW - DAY, stored: 0.5 },
        { mark: "30m", targetTs: NOW - DAY + 1_800, stored: 0.52 },
      ],
    });
    // 不给 since:全部(报告再按 90 天截)。
    expect(loadLocalItems(db, null)).toHaveLength(4);
  });
});

describe("pickDue", () => {
  it("到点、够得着、没问过的;问到了的不再问,失败的 1 小时后重试、问满 4 次不再问", () => {
    const t = NOW - DAY;
    const items = [
      item({
        id: 1,
        ts: t,
        marks: [mk("10m", t + 600, 0.5), mk("24h", t + DAY, 0.5)],
      }),
      item({ id: 2, ts: t - 10, marks: [mk("10m", t - 10 + 600, 0.5)] }),
      item({ id: 3, ts: t - 20, marks: [mk("10m", t - 20 + 600, 0.5)] }),
      item({ id: 4, ts: t - 30, marks: [mk("10m", t - 30 + 600, 0.5)] }),
      item({
        id: 5,
        ts: NOW - 8 * DAY,
        marks: [mk("10m", NOW - 8 * DAY + 600, 0.5)],
      }),
      item({
        id: 6,
        kind: "position",
        ts: t - 100,
        marks: [mk("formation", t - 100, 0.5)],
      }),
    ];
    const rows = rowsOf(
      check({ kind: "alert", refId: 2, mark: "10m" }), // 问到了
      check({
        kind: "alert",
        refId: 3,
        mark: "10m",
        error: "boom",
        checkedAt: NOW - 3_700,
        attempts: 2,
      }),
      check({
        kind: "alert",
        refId: 4,
        mark: "10m",
        error: "boom",
        checkedAt: NOW - 3_700,
        attempts: 4,
      }),
    );
    const due = pickDue(items, rows, NOW);
    // 跟单仓在前;24 小时那个还没到点;7 天前的够不着;重试的排最后。
    expect(
      due.map((d) => [d.item.id, d.marks.map((m) => m.mark), d.retry]),
    ).toEqual([
      [6, ["formation"], false],
      [1, ["10m"], false],
      [3, ["10m"], true],
    ]);
    // 刚失败不到 1 小时:不重试。
    const soon = rowsOf(
      check({
        kind: "alert",
        refId: 3,
        mark: "10m",
        error: "boom",
        checkedAt: NOW - 600,
      }),
    );
    expect(pickDue([items[2]], soon, NOW)).toEqual([]);
  });
});

describe("runMarkoutCrosscheck", () => {
  it("问到的写进表(合并的窗口一次请求),失败的记错;一轮的情况存进 config;删掉 90 天前的行", async () => {
    const db = openDb(":memory:");
    const T = NOW - 2 * DAY;
    const a1 = seedAlert(db, {
      createdAt: T + 60,
      payload: {
        asset: "tokA",
        conditionId: C1,
        price: 0.5,
        timestamp: T,
        side: "BUY",
        outcomeIndex: 0,
      },
      outcome: { p10: 0.55, p1h: 0.56, p24: 0.6, checkedAt: T + DAY + 400 },
    });
    const p1 = seedPosition(db, {
      formationTs: T,
      fp: 0.5,
      m2h: 0.52,
      asset: "tokP",
    });
    db.prepare(
      "INSERT INTO markout_crosscheck (kind, ref_id, mark, target_ts, points, attempts, checked_at) VALUES ('alert', 999, '1h', ?, 0, 1, ?)",
    ).run(NOW - 91 * DAY, NOW - 91 * DAY);

    const calls: [string, number, number][] = [];
    const fetchWindow = vi.fn(
      async (token: string, start: number, end: number) => {
        calls.push([token, start, end]);
        if (token === "tokP" && start > T)
          throw new Error("prices-history 503");
        // 一条平的线,目标时刻附近有点。
        const out = [];
        for (let t = Math.ceil(start / 60) * 60; t < end; t += 60)
          out.push({ t, p: 0.55 });
        return out;
      },
    );
    const run = await runMarkoutCrosscheck(db, { nowSec: NOW, fetchWindow });
    expect(run).toMatchObject({
      startedAt: NOW,
      finishedAt: NOW,
      population: 2,
      due: 2,
      checked: 2,
      requests: 4, // 告警:10m+1h 一次、24h 一次;跟单仓:形成价一次、2h 一次
      failed: 1,
      firstError: "prices-history 503",
    });
    expect(calls.map((c) => c[0]).sort()).toEqual([
      "tokA",
      "tokA",
      "tokP",
      "tokP",
    ]);

    const rows = loadCheckRows(db, null);
    expect(rows.has(checkKey("alert", 999, "1h"))).toBe(false); // 90 天前的删了
    expect(rows.get(checkKey("alert", a1, "1h"))).toMatchObject({
      targetTs: T + 3_600,
      v2Price: 0.55,
      nearLo: 0.55,
      winHi: 0.55,
      points: 61,
      attempts: 1,
      checkedAt: NOW,
      error: null,
    });
    expect(rows.get(checkKey("position", p1, "formation"))).toMatchObject({
      v2Price: 0.55,
      points: 31,
      error: null,
    });
    expect(rows.get(checkKey("position", p1, "2h"))).toMatchObject({
      v2Price: null,
      points: 0,
      attempts: 1,
      error: "prices-history 503",
    });
    expect(readMarkoutRun(db)).toEqual(run);

    // 下一轮(1 小时后):只重试失败的那个,attempts 累加。
    const again = await runMarkoutCrosscheck(db, {
      nowSec: NOW + 3_700,
      fetchWindow: async () => [{ t: T + 7_200, p: 0.53 }],
    });
    expect(again).toMatchObject({ due: 1, checked: 1, requests: 1, failed: 0 });
    expect(
      loadCheckRows(db, null).get(checkKey("position", p1, "2h")),
    ).toMatchObject({
      v2Price: 0.53,
      attempts: 2,
      error: null,
    });
  });

  it("没有到点的:不打上游,也记一轮;config 里的坏 JSON 读成 null", async () => {
    const db = openDb(":memory:");
    const fetchWindow = vi.fn();
    const run = await runMarkoutCrosscheck(db, { nowSec: NOW, fetchWindow });
    expect(run).toMatchObject({
      population: 0,
      due: 0,
      checked: 0,
      requests: 0,
    });
    expect(fetchWindow).not.toHaveBeenCalled();
    db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run(
      MARKOUT_RUN_KEY,
      "{bad",
    );
    expect(readMarkoutRun(db)).toBeNull();
  });
});

describe("classify / tone", () => {
  const r = (o: Partial<CheckRow>) =>
    check({ kind: "alert", refId: 1, mark: "1h", ...o });
  it("差不到半分一致;落在 ±5 分钟区间网格差,±30 分钟时点差,都不在对不上", () => {
    expect(classify(0.5, r({ v2Price: 0.504 }), true)).toBe("agree");
    expect(
      classify(0.5, r({ v2Price: 0.51, nearLo: 0.496, nearHi: 0.51 }), true),
    ).toBe("grid");
    expect(
      classify(
        0.5,
        r({
          v2Price: 0.52,
          nearLo: 0.51,
          nearHi: 0.52,
          winLo: 0.49,
          winHi: 0.53,
        }),
        true,
      ),
    ).toBe("timing");
    expect(
      classify(
        0.5,
        r({
          v2Price: 0.6,
          nearLo: 0.59,
          nearHi: 0.61,
          winLo: 0.58,
          winHi: 0.62,
        }),
        true,
      ),
    ).toBe("differ");
    // 区间两头各放宽半分。
    expect(
      classify(0.5, r({ v2Price: 0.51, nearLo: 0.504, nearHi: 0.51 }), true),
    ).toBe("grid");
  });

  it("v2 没数据、本站没取到、没问到、没问过、够不着各有一格", () => {
    expect(classify(0.5, r({ v2Price: null, points: 0 }), true)).toBe(
      "v2_empty",
    );
    expect(classify(null, r({ v2Price: 0.5 }), true)).toBe("gap_v2_has");
    expect(classify(null, r({ v2Price: null }), true)).toBe("gap_both");
    expect(classify(0.5, r({ v2Price: null, error: "x" }), true)).toBe("error");
    expect(classify(0.5, undefined, true)).toBe("unchecked");
    expect(classify(0.5, undefined, false)).toBe("too_old");
  });

  it("跟单 markout 的涨平跌:±0.5 分以内记平", () => {
    expect(tone(0.5)).toBe("flat");
    expect(tone(-0.5)).toBe("flat");
    expect(tone(0.51)).toBe("up");
    expect(tone(-2)).toBe("down");
  });
});

describe("buildMarkoutReport", () => {
  const t = NOW - DAY;
  const items: LocalItem[] = [
    // 1:BUY@0.50,10 分钟 0.53 对 0.52 —— 网格差,两边都命中。
    item({ id: 1, entry: 0.5, ts: t, marks: [mk("10m", t + 600, 0.53)] }),
    // 2:SELL@0.40,10 分钟 0.398(平推)对 0.39(命中)—— 时点差,平推变了。
    item({
      id: 2,
      side: "SELL",
      entry: 0.4,
      ts: t + 1,
      marks: [mk("10m", t + 601, 0.398)],
    }),
    // 3:BUY@0.60,1 小时 0.62(命中)对 0.58(落空)—— 对不上,判定翻了。
    item({ id: 3, entry: 0.6, ts: t + 2, marks: [mk("1h", t + 3_602, 0.62)] }),
    // 4、5:同一个共识的升级行,验证条只算早的那条;两边都是 0.70。
    item({
      id: 4,
      type: "consensus",
      foldKey: "consensus:c:Yes",
      entry: 0.65,
      createdAt: t,
      marks: [mk("10m", t + 600, 0.7)],
    }),
    item({
      id: 5,
      type: "consensus",
      foldKey: "consensus:c:Yes",
      entry: 0.65,
      createdAt: t + 60,
      marks: [mk("10m", t + 600, 0.7)],
    }),
    // 6:本站没取到(问过),v2 有;24 小时 v2 没数据;1 小时还没问过。
    item({
      id: 6,
      ts: t + 3,
      marks: [
        mk("10m", t + 603, null),
        mk("1h", t + 3_603, 0.5),
        mk("24h", t + DAY + 3, 0.5),
      ],
    }),
    // 7:两边都没有;8:没问到;9:够不着 v2 了还没问过;10:90 天前,不在报告里。
    item({ id: 7, marks: [mk("10m", t + 600, null)] }),
    item({ id: 8, marks: [mk("1h", t + 3_600, 0.5)] }),
    item({
      id: 9,
      ts: NOW - 20 * DAY,
      marks: [mk("10m", NOW - 20 * DAY + 600, 0.5)],
    }),
    item({
      id: 10,
      ts: NOW - 95 * DAY,
      marks: [mk("10m", NOW - 95 * DAY + 600, 0.5)],
    }),
    // 跟单仓:进场 0.55,形成价 0.50 对 0.502(一致);2 小时 0.56 对 0.505,markout +6 分对 +0.3 分(涨 → 平)。
    item({
      id: 21,
      kind: "position",
      type: null,
      entry: 0.55,
      ts: t,
      marks: [
        mk("formation", t, 0.5),
        mk("30m", t + 1_800, 0.51),
        mk("2h", t + 7_200, 0.56),
      ],
    }),
  ];
  const rows = rowsOf(
    check({
      kind: "alert",
      refId: 1,
      mark: "10m",
      v2Price: 0.52,
      nearLo: 0.52,
      nearHi: 0.53,
      winLo: 0.5,
      winHi: 0.54,
    }),
    check({
      kind: "alert",
      refId: 2,
      mark: "10m",
      v2Price: 0.39,
      nearLo: 0.39,
      nearHi: 0.39,
      winLo: 0.38,
      winHi: 0.4,
    }),
    check({
      kind: "alert",
      refId: 3,
      mark: "1h",
      v2Price: 0.58,
      nearLo: 0.575,
      nearHi: 0.585,
      winLo: 0.57,
      winHi: 0.59,
    }),
    check({ kind: "alert", refId: 4, mark: "10m", v2Price: 0.7 }),
    check({ kind: "alert", refId: 5, mark: "10m", v2Price: 0.7 }),
    check({ kind: "alert", refId: 6, mark: "10m", v2Price: 0.47 }),
    check({
      kind: "alert",
      refId: 6,
      mark: "24h",
      v2Price: null,
      nearLo: null,
      nearHi: null,
      winLo: null,
      winHi: null,
      points: 0,
    }),
    check({ kind: "alert", refId: 7, mark: "10m", v2Price: null, points: 0 }),
    check({
      kind: "alert",
      refId: 8,
      mark: "1h",
      v2Price: null,
      error: "prices-history 503",
    }),
    check({ kind: "position", refId: 21, mark: "formation", v2Price: 0.502 }),
    check({ kind: "position", refId: 21, mark: "30m", v2Price: 0.51 }),
    check({
      kind: "position",
      refId: 21,
      mark: "2h",
      v2Price: 0.505,
      nearLo: 0.5,
      nearHi: 0.51,
      winLo: 0.5,
      winHi: 0.57,
    }),
  );
  const r = buildMarkoutReport(items, rows, null, NOW);

  it("每个读数各格的个数;90 天前的不算", () => {
    expect(r.population).toEqual({
      alerts: 9,
      alertMarks: 9,
      alertGaps: 2,
      positions: 1,
      positionMarks: 3,
    });
    expect(r.buckets["10m"]).toMatchObject({
      agree: 2,
      grid: 1,
      timing: 1,
      gap_v2_has: 1,
      gap_both: 1,
      too_old: 1,
      differ: 0,
    });
    expect(r.buckets["1h"]).toMatchObject({
      differ: 1,
      error: 1,
      unchecked: 1,
    });
    expect(r.buckets["24h"]).toMatchObject({ v2_empty: 1 });
    expect(r.buckets.formation).toMatchObject({ agree: 1 });
    expect(r.buckets["30m"]).toMatchObject({ agree: 1 });
    expect(r.buckets["2h"]).toMatchObject({ timing: 1 });
  });

  it("差多少:两边都有值的才算,v2 − 本站", () => {
    expect(r.diffs["10m"].n).toBe(4);
    expect(r.diffs["10m"].maxAbs).toBeCloseTo(0.01);
    expect(r.diffs["10m"].meanSigned).toBeCloseTo((-0.01 - 0.008 + 0 + 0) / 4);
    expect(r.diffs["1h"]).toMatchObject({ n: 1 });
    expect(r.diffs["1h"].medianAbs).toBeCloseTo(0.04);
    expect(r.diffs["24h"]).toEqual({
      n: 0,
      medianAbs: null,
      p90Abs: null,
      maxAbs: null,
      meanSigned: null,
    });
  });

  it("命中率两边各算一遍(升级行折叠、平推不进分母);判定翻了和平推变了分开数", () => {
    expect(r.hitRates).toEqual([
      {
        mark: "10m",
        compared: 4,
        stored: { hits: 2, total: 2 },
        v2: { hits: 3, total: 3 },
        flips: 0,
        pushChanges: 1,
      },
      {
        mark: "1h",
        compared: 1,
        stored: { hits: 1, total: 1 },
        v2: { hits: 0, total: 1 },
        flips: 1,
        pushChanges: 0,
      },
      {
        mark: "24h",
        compared: 0,
        stored: { hits: 0, total: 0 },
        v2: { hits: 0, total: 0 },
        flips: 0,
        pushChanges: 0,
      },
    ]);
  });

  it("跟单仓:延迟成本和 2 小时 markout 两边各算平均,涨跌变了的数出来", () => {
    expect(r.follow.delay.n).toBe(1);
    expect(r.follow.delay.stored).toBeCloseTo(0.05);
    expect(r.follow.delay.v2).toBeCloseTo(0.048);
    expect(r.follow.markout2h.n).toBe(1);
    expect(r.follow.markout2h.stored).toBeCloseTo(0.06);
    expect(r.follow.markout2h.v2).toBeCloseTo(0.003);
    expect(r.follow.markout2h.toneChanges).toBe(1);
    expect(r.verdictChangeCount).toEqual({ alerts: 2, positions: 1 });
  });

  it("清单:对不上的、能解释的按差多少排,判定会变的、v2 没数据的、本站没取到的新的在前", () => {
    expect(
      r.differ.map((l) => [l.refId, l.mark, l.verdictStored, l.verdictV2]),
    ).toEqual([[3, "1h", "hit", "miss"]]);
    expect(r.explained.map((l) => [l.refId, l.bucket])).toEqual([
      [21, "timing"],
      [1, "grid"],
      [2, "timing"],
    ]);
    expect(
      r.verdictChanges.map((l) => [
        l.kind,
        l.refId,
        l.verdictStored,
        l.verdictV2,
      ]),
    ).toEqual([
      ["position", 21, "up", "flat"],
      ["alert", 3, "hit", "miss"],
      ["alert", 2, "push", "hit"],
    ]);
    expect(r.v2Empty.map((l) => [l.refId, l.mark])).toEqual([[6, "24h"]]);
    expect(r.gapV2Has.map((l) => [l.refId, l.mark, l.v2])).toEqual([
      [6, "10m", 0.47],
    ]);
    expect(r.differ[0]).toMatchObject({
      title: "Market 3",
      stored: 0.62,
      v2: 0.58,
      winLo: 0.57,
      winHi: 0.59,
      bucket: "differ",
    });
    expect(r.differ[0].diff).toBeCloseTo(-0.04);
    expect(r.declarations.length).toBeGreaterThan(5);
    expect(r.rules).toBe(MARKOUT_RULES);
  });

  it("loadMarkoutReport 读本地表,零上游", async () => {
    const db = openDb(":memory:");
    const T = NOW - 2 * DAY;
    const a1 = seedAlert(db, {
      createdAt: T + 60,
      payload: {
        asset: "tokA",
        conditionId: C1,
        price: 0.5,
        timestamp: T,
        side: "BUY",
        outcomeIndex: 0,
        title: "Fed cuts?",
      },
      outcome: { p10: 0.55, checkedAt: T + 1_000 },
    });
    db.prepare(
      `INSERT INTO markout_crosscheck (kind, ref_id, mark, target_ts, v2_price, v2_ts, near_lo, near_hi, win_lo, win_hi, points, attempts, checked_at)
       VALUES ('alert', ?, '10m', ?, 0.45, ?, 0.45, 0.46, 0.44, 0.47, 61, 1, ?)`,
    ).run(a1, T + 600, T + 600, NOW - 100);
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const report = loadMarkoutReport(db, NOW);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(report.population.alertMarks).toBe(1);
    expect(report.buckets["10m"].differ).toBe(1);
    expect(report.differ[0]).toMatchObject({
      refId: a1,
      title: "Fed cuts?",
      stored: 0.55,
      v2: 0.45,
    });
    expect(report.run).toBeNull();
  });
});

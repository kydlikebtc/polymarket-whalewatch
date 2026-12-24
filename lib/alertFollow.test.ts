import { describe, expect, it } from "vitest";
import {
  buildAlertFollow,
  loadAlertFollow,
  type AlertFollowRow,
} from "./alertFollow";
import { openDb, type DB } from "./db";

const NOW = 1_800_000_000;
const DAY = 86_400;

const row = (
  i: number,
  over: Partial<AlertFollowRow> = {},
): AlertFollowRow => ({
  kind: "smart",
  conditionId: `0x${i}`,
  ask: 0.5,
  whale: 0.4,
  lag: 10,
  resolution: 1,
  ...over,
});

describe("buildAlertFollow", () => {
  it("同一批提醒按卖一价和按鲸鱼价各算一遍，差是跟单成本", () => {
    const rows = Array.from({ length: 40 }, (_, i) =>
      row(i, { resolution: i < 24 ? 1 : 0, lag: i }),
    );
    const [smart, large] = buildAlertFollow(
      rows,
      { smart: 50, large: 0 },
      NOW,
    ).groups;
    expect(smart).toMatchObject({ kind: "smart", alerts: 50, read: 40 });
    expect(smart.lagSec).toBe(19.5);
    expect(smart.atAsk.hit.rate).toBeCloseTo(0.6);
    expect(smart.implied).toBeCloseTo(0.5);
    // 卖一价 50¢：赢一笔翻倍，24 赢 16 输 → +20%；鲸鱼价 40¢ → 24 × 2.5 ÷ 40 − 1 = +50%。
    expect(smart.atAsk.ret.mean).toBeCloseTo(0.2);
    expect(smart.atWhale.ret.mean).toBeCloseTo(0.5);
    expect(smart.cost).toBeCloseTo(-0.3);
    expect(large).toMatchObject({
      alerts: 0,
      read: 0,
      lagSec: null,
      implied: null,
      cost: null,
    });
  });

  it("分出输赢的不到 30 条不给数，还没结算的不算进平均卖一价", () => {
    const [few] = buildAlertFollow(
      Array.from({ length: 29 }, (_, i) => row(i)),
      { smart: 29, large: 0 },
      NOW,
    ).groups;
    expect(few.atAsk.hit).toMatchObject({ n: 29, rate: null });
    expect([few.implied, few.cost]).toEqual([null, null]);
    const [some] = buildAlertFollow(
      [
        ...Array.from({ length: 30 }, (_, i) => row(i)),
        ...Array.from({ length: 10 }, (_, i) =>
          row(100 + i, { ask: 0.9, resolution: null }),
        ),
      ],
      { smart: 40, large: 0 },
      NOW,
    ).groups;
    expect(some.implied).toBeCloseTo(0.5);
    expect(some.atAsk.hit.pending).toBe(10);
  });
});

describe("loadAlertFollow", () => {
  let n = 0;
  const alert = (
    db: DB,
    o: {
      at: number;
      type?: string;
      side?: string;
      ask?: number | null;
      verdictAt?: number;
      resolution?: number;
      version?: number;
      verdict?: boolean;
    },
  ) => {
    const cid = `0xc${++n}`;
    const id = Number(
      db
        .prepare(
          "INSERT INTO alerts (type, dedup_key, payload, created_at) VALUES (?, ?, ?, ?)",
        )
        .run(
          o.type ?? "smart",
          `k${n}`,
          JSON.stringify({ conditionId: cid, side: o.side ?? "BUY" }),
          o.at,
        ).lastInsertRowid,
    );
    if (o.verdict !== false)
      db.prepare(
        `INSERT INTO follow_verdicts (subject, version, kind, alert_id, condition_id, asset, verdict, reasons, ask, vwap, created_at)
         VALUES (?, ?, ?, ?, ?, 'tok', 'none', '[]', ?, 0.4, ?)`,
      ).run(
        `alert:${id}`,
        o.version ?? 1,
        o.type ?? "smart",
        id,
        cid,
        o.ask === undefined ? 0.5 : o.ask,
        o.verdictAt ?? o.at + 8,
      );
    if (o.resolution != null)
      db.prepare(
        "INSERT INTO alert_outcomes (alert_id, resolved, resolution_price, won) VALUES (?, 1, ?, ?)",
      ).run(id, o.resolution, o.resolution > 0.5 ? 1 : 0);
  };

  it("近 30 天读到卖一价的算读数；没读到的、没轮到的只进总数；卖出和更早的不算", () => {
    const db = openDb(":memory:");
    alert(db, { at: NOW - 40 * DAY, resolution: 1 }); // 窗口外
    alert(db, { at: NOW - 3 * DAY, verdict: false }); // 第一条读数之前
    alert(db, { at: NOW - 2 * DAY, resolution: 1 });
    alert(db, { at: NOW - DAY, ask: null });
    alert(db, { at: NOW - DAY, verdict: false });
    alert(db, { at: NOW - DAY, side: "SELL", verdict: false });
    alert(db, { at: NOW - 900, type: "large", verdictAt: NOW - 880 });
    const r = loadAlertFollow(db, NOW);
    expect(r).toMatchObject({ days: 30, minSample: 30, since: NOW - 2 * DAY });
    const [smart, large] = r.groups;
    expect([smart.alerts, smart.read, smart.lagSec]).toEqual([3, 1, 8]);
    expect(smart.atAsk.hit).toMatchObject({ n: 1, pending: 0 });
    expect([large.alerts, large.read, large.lagSec]).toEqual([1, 1, 20]);
    expect(large.atAsk.hit.pending).toBe(1);
    db.close();
  });

  it("空库：没有起点，没有读数", () => {
    const db = openDb(":memory:");
    const r = loadAlertFollow(db, NOW);
    expect(r.since).toBeNull();
    expect(r.groups.map((g) => [g.alerts, g.read])).toEqual([
      [0, 0],
      [0, 0],
    ]);
    db.close();
  });
});

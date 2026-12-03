import { describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "../db";
import {
  WALLET_LOOKUP_GIVE_UP_SEC,
  WALLET_LOOKUP_TIMEOUT_SEC,
  WALLET_LOOKUPS_PER_WINDOW,
  WalletLookupQueue,
  type WalletLookup,
} from "./walletLookups";

// 名单外钱包的后台查询（拆单聚合 S14）：一次一个，每 5 分钟最多 20 个，排 30 分钟没轮到的放弃。

const T = 1_801_000_000;

const statsRow = (db: DB, wallet: string, fetchedAt: number) =>
  db
    .prepare(
      "INSERT OR REPLACE INTO wallet_stats (wallet, win_rate, settled_count, truncated, markets_traded, realized_pnl, fetched_at) VALUES (?, 0.64, 36, 0, 40, 32700, ?)",
    )
    .run(wallet, fetchedAt);

// 让已经 resolve 的查询把结果交回队列。
const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

// 假查询：记下每次查的钱包；默认马上查到并写回 wallet_stats（同 getWalletStats）。
function fakeLookup(
  db: DB,
  opts: { result?: (w: string) => "ok" | "none" | "throw" | "hang" } = {},
) {
  const calls: string[] = [];
  const lookup: WalletLookup = async (w) => {
    calls.push(w);
    const r = opts.result?.(w) ?? "ok";
    if (r === "throw") throw new Error("data-api 503");
    if (r === "hang") return new Promise<boolean>(() => {});
    if (r === "none") return false;
    statsRow(db, w, T);
    return true;
  };
  return { calls, lookup };
}

describe("WalletLookupQueue", () => {
  it("库里有 24 小时内的一行就不排；没有、或者过了 24 小时的排上", () => {
    const db = openDb(":memory:");
    statsRow(db, "0xfresh", T - 3600);
    statsRow(db, "0xstale", T - 86_400);
    const q = new WalletLookupQueue(db, fakeLookup(db).lookup);
    expect(q.enqueue("0xFRESH", 1, T)).toBe(false);
    expect(q.enqueue("0xstale", 2, T)).toBe(true);
    expect(q.enqueue("0xnone", 3, T)).toBe(true);
    expect(q.queued).toBe(2);
  });

  it("同一个钱包排着、查着时再发首发：只查一次，查到后两条链一起交回", async () => {
    const db = openDb(":memory:");
    const f = fakeLookup(db);
    const q = new WalletLookupQueue(db, f.lookup);
    q.enqueue("0xa", 1, T);
    q.enqueue("0xA", 2, T + 1);
    expect(q.tick(T + 2)).toEqual({ started: 1, expired: 0 });
    // 查着的时候又来一条。
    q.enqueue("0xa", 3, T + 3);
    await flush();
    expect(f.calls).toEqual(["0xa"]);
    expect(q.takeFound()).toEqual([{ wallet: "0xa", roots: [1, 2, 3] }]);
    expect(q.takeFound()).toEqual([]);
    // 查到以后那一行新鲜了，再发首发不排。
    expect(q.enqueue("0xa", 4, T + 10)).toBe(false);
  });

  it("验收 3：同一时刻只查一个；前一个回来之前不开始下一个", async () => {
    const db = openDb(":memory:");
    let release: (ok: boolean) => void = () => {};
    const calls: string[] = [];
    const q = new WalletLookupQueue(db, (w) => {
      calls.push(w);
      return new Promise<boolean>((r) => {
        release = (ok) => {
          if (ok) statsRow(db, w, T);
          r(ok);
        };
      });
    });
    q.enqueue("0xa", 1, T);
    q.enqueue("0xb", 2, T);
    q.tick(T);
    q.tick(T + 4);
    q.tick(T + 8);
    expect(calls).toEqual(["0xa"]);
    expect(q.inFlight).toBe("0xa");
    release(true);
    await flush();
    expect(q.inFlight).toBeNull();
    q.tick(T + 12);
    expect(calls).toEqual(["0xa", "0xb"]);
  });

  it("验收 3：每 5 分钟最多开始 20 个，第 21 个等到最早那个满 5 分钟", async () => {
    const db = openDb(":memory:");
    const f = fakeLookup(db);
    const q = new WalletLookupQueue(db, f.lookup);
    for (let i = 0; i < 25; i++) q.enqueue(`0x${i}`, i + 1, T);
    // 4 秒一轮跑 6 分钟。
    const startedAt: number[] = [];
    for (let now = T; now <= T + 360; now += 4) {
      const before = f.calls.length;
      q.tick(now);
      if (f.calls.length > before) startedAt.push(now);
      await flush();
    }
    expect(f.calls).toHaveLength(25);
    expect(WALLET_LOOKUPS_PER_WINDOW).toBe(20);
    // 任意 5 分钟（300 秒）的窗口里开始的不超过 20 个。
    for (let i = 20; i < startedAt.length; i++) {
      expect(startedAt[i] - startedAt[i - 20]).toBeGreaterThanOrEqual(300);
    }
    expect(startedAt[19]).toBe(T + 76);
    expect(startedAt[20]).toBe(T + 300);
  });

  it("验收 3：排了 30 分钟还没轮到的放弃，不查", async () => {
    expect(WALLET_LOOKUP_GIVE_UP_SEC).toBe(1800);
    const db = openDb(":memory:");
    // 额度用完时后面的排着：窗口一过就轮到（30 分钟之内）。
    const g = fakeLookup(db);
    const q = new WalletLookupQueue(db, g.lookup, { perWindow: 1 });
    q.enqueue("0x1", 1, T);
    q.enqueue("0x2", 2, T);
    q.tick(T);
    await flush();
    q.tick(T + 299);
    expect(g.calls).toEqual(["0x1"]);
    expect(q.tick(T + 300)).toEqual({ started: 1, expired: 0 });
    expect(g.calls).toEqual(["0x1", "0x2"]);
    // 额度 1 个 / 小时：第二个排到 30 分钟还没轮到，放弃，不查。
    const h = fakeLookup(db);
    const q2 = new WalletLookupQueue(db, h.lookup, {
      perWindow: 1,
      windowSec: 3600,
    });
    q2.enqueue("0xp", 1, T);
    q2.enqueue("0xq", 2, T + 10);
    q2.tick(T);
    await flush();
    expect(q2.tick(T + 1809)).toEqual({ started: 0, expired: 0 });
    expect(q2.tick(T + 1810)).toEqual({ started: 0, expired: 1 });
    expect(q2.queued).toBe(0);
    expect(h.calls).toEqual(["0xp"]);
    // 放弃的钱包下次出手再排。
    expect(q2.enqueue("0xq", 3, T + 1900)).toBe(true);
  });

  it("查到一半卡住：2 分钟后让出位置，下一个照常开始", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const db = openDb(":memory:");
    const f = fakeLookup(db, {
      result: (w) => (w === "0xslow" ? "hang" : "ok"),
    });
    const q = new WalletLookupQueue(db, f.lookup);
    q.enqueue("0xslow", 1, T);
    q.enqueue("0xnext", 2, T);
    q.tick(T);
    q.tick(T + WALLET_LOOKUP_TIMEOUT_SEC - 1);
    expect(f.calls).toEqual(["0xslow"]);
    q.tick(T + WALLET_LOOKUP_TIMEOUT_SEC);
    expect(f.calls).toEqual(["0xslow", "0xnext"]);
    await flush();
    expect(q.takeFound()).toEqual([{ wallet: "0xnext", roots: [2] }]);
    warn.mockRestore();
  });

  it("验收 5：查不到（返回没有、抛错）不交回、不重试，位置让出来", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const db = openDb(":memory:");
    const f = fakeLookup(db, {
      result: (w) => (w === "0xnone" ? "none" : w === "0xerr" ? "throw" : "ok"),
    });
    const q = new WalletLookupQueue(db, f.lookup);
    q.enqueue("0xnone", 1, T);
    q.enqueue("0xerr", 2, T);
    q.enqueue("0xok", 3, T);
    for (let now = T; now <= T + 20; now += 4) {
      q.tick(now);
      await flush();
    }
    expect(f.calls).toEqual(["0xnone", "0xerr", "0xok"]);
    expect(q.takeFound()).toEqual([{ wallet: "0xok", roots: [3] }]);
    expect(q.queued).toBe(0);
    expect(q.inFlight).toBeNull();
    warn.mockRestore();
  });

  it("首发渲染以后、排队之前那一行才写上（别处刚查过）：不查，直接把这条链交回", () => {
    const db = openDb(":memory:");
    const f = fakeLookup(db);
    const q = new WalletLookupQueue(db, f.lookup);
    statsRow(db, "0xa", T - 5);
    expect(q.enqueue("0xA", 7, T)).toBe(false);
    expect(q.queued).toBe(0);
    expect(q.takeFound()).toEqual([{ wallet: "0xa", roots: [7] }]);
    q.tick(T + 4);
    expect(f.calls).toEqual([]);
    // 首发已经带着这一行（没有链要补）：什么也不交回。
    expect(q.enqueue("0xa", null, T + 8)).toBe(false);
    expect(q.takeFound()).toEqual([]);
  });

  it("首发已经带了这一行（那一行过了 24 小时）：只刷新缓存，不交回链；查着时又有一条没带的，只交回那一条", async () => {
    const db = openDb(":memory:");
    let release: () => void = () => {};
    const calls: string[] = [];
    const q = new WalletLookupQueue(db, (w) => {
      calls.push(w);
      return new Promise<boolean>((r) => {
        release = () => {
          statsRow(db, w, T);
          r(true);
        };
      });
    });
    statsRow(db, "0xs", T - 90_000);
    expect(q.enqueue("0xs", null, T)).toBe(true);
    q.tick(T);
    expect(calls).toEqual(["0xs"]);
    release();
    await flush();
    expect(q.takeFound()).toEqual([]);
    expect(q.inFlight).toBeNull();
    // 再过 24 小时：同样排上；查着的时候，这个钱包又发了一条没带这一行的首发（比如那一行被删了）。
    statsRow(db, "0xs", T - 90_000);
    expect(q.enqueue("0xs", null, T + 10)).toBe(true);
    q.tick(T + 10);
    expect(q.enqueue("0xs", 9, T + 12)).toBe(true);
    release();
    await flush();
    expect(q.takeFound()).toEqual([{ wallet: "0xs", roots: [9] }]);
  });

  it("等着补这一行的先查：只刷新缓存的（首发已经带了）排在后面，各自按排上的先后", async () => {
    const db = openDb(":memory:");
    const f = fakeLookup(db);
    const q = new WalletLookupQueue(db, f.lookup);
    statsRow(db, "0xs1", T - 90_000);
    statsRow(db, "0xs2", T - 90_000);
    expect(q.enqueue("0xs1", null, T)).toBe(true);
    expect(q.enqueue("0xm1", 1, T + 1)).toBe(true);
    expect(q.enqueue("0xs2", null, T + 2)).toBe(true);
    expect(q.enqueue("0xm2", 2, T + 3)).toBe(true);
    for (let i = 0; i < 4; i++) {
      q.tick(T + 4 + i);
      await flush();
    }
    expect(f.calls).toEqual(["0xm1", "0xm2", "0xs1", "0xs2"]);
    expect(q.takeFound()).toEqual([
      { wallet: "0xm1", roots: [1] },
      { wallet: "0xm2", roots: [2] },
    ]);
  });

  it("关掉推送时清空：排着的不再查，查着的回来以后不交回；额度的记录留着", async () => {
    const db = openDb(":memory:");
    let release: () => void = () => {};
    const calls: string[] = [];
    const q = new WalletLookupQueue(
      db,
      (w) => {
        calls.push(w);
        return new Promise<boolean>((r) => {
          release = () => {
            statsRow(db, w, T);
            r(true);
          };
        });
      },
      { perWindow: 2 },
    );
    q.enqueue("0xa", 1, T);
    q.enqueue("0xb", 2, T);
    q.tick(T);
    expect(calls).toEqual(["0xa"]);
    q.clear();
    expect(q.queued).toBe(0);
    release();
    await flush();
    expect(q.takeFound()).toEqual([]);
    expect(q.inFlight).toBeNull();
    // 再打开：新排的照常查，但这 5 分钟里已经开始过一个，只剩一个名额。
    q.enqueue("0xc", 3, T + 10);
    q.enqueue("0xd", 4, T + 10);
    q.tick(T + 10);
    release();
    await flush();
    q.tick(T + 14);
    expect(calls).toEqual(["0xa", "0xc"]);
    expect(q.takeFound()).toEqual([{ wallet: "0xc", roots: [3] }]);
  });

  it("轮到时那一行已经新鲜了（别处刚查过）：不查、不占额度，直接交回", async () => {
    const db = openDb(":memory:");
    const f = fakeLookup(db);
    const q = new WalletLookupQueue(db, f.lookup, { perWindow: 1 });
    q.enqueue("0xa", 1, T);
    q.enqueue("0xb", 2, T);
    statsRow(db, "0xa", T + 1);
    expect(q.tick(T + 2)).toEqual({ started: 1, expired: 0 });
    expect(f.calls).toEqual(["0xb"]);
    await flush();
    expect(q.takeFound()).toEqual([
      { wallet: "0xa", roots: [1] },
      { wallet: "0xb", roots: [2] },
    ]);
  });
});

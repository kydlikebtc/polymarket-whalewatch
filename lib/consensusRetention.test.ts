import { describe, expect, it, vi } from "vitest";
import {
  groupRetention,
  judgeMember,
  loadConsensusRetention,
  type RetentionSnapshot,
} from "./consensusRetention";
import { openDb } from "./db";
import { WALLET_FLOOR_USD } from "./holdingsRules";
import { LAG_SLACK_SEC, type WalletState } from "./positionMoves";
import {
  ROW_MAX_AGE_SEC,
  runSmartPositionsSnapshot,
  STALE_AFTER_SEC,
  type SmartPosition,
  type WalletBook,
} from "./smartPositions";

const NOW = 1_793_750_000; // 2026-11-04 ~00:33Z
const addr = (n: number) => `0xcd${n.toString(16).padStart(38, "0")}`;
const cid = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;
const M = cid(70);
const OTHER = cid(71);

function snapshot(
  headAt: number,
  states: [string, WalletState][],
  stakes: Record<string, number> = {},
): RetentionSnapshot & { headAt: number } {
  return {
    headAt,
    states: new Map(states),
    stakeOf: (w, c, o) => stakes[`${w}|${c}|${o}`],
  };
}
const st = (
  fetchedAt: number,
  complete = true,
  heldAt: number | null = null,
): WalletState => ({ fetchedAt, complete, heldAt });

describe("judgeMember", () => {
  const W = addr(1);
  const head = NOW - 600;
  const entered = NOW - 2 * 3600;

  it("快照里这一边还有 ≥ 门槛:还拿着,带上仓位和快照时刻", () => {
    const snap = snapshot(head, [[W, st(head)]], { [`${W}|${M}|0`]: 8_000 });
    expect(judgeMember(snap, NOW, W, M, 0, entered)).toEqual({
      wallet: W,
      state: "holds",
      reason: null,
      stakeUsd: 8_000,
      at: head,
    });
  });

  it("恰好等于门槛算还拿着;差一点算走了(剩的那点照样给出来)", () => {
    const at = snapshot(head, [[W, st(head)]], {
      [`${W}|${M}|0`]: WALLET_FLOOR_USD,
    });
    expect(judgeMember(at, NOW, W, M, 0, entered).state).toBe("holds");
    const below = snapshot(head, [[W, st(head)]], {
      [`${W}|${M}|0`]: WALLET_FLOOR_USD - 1,
    });
    expect(judgeMember(below, NOW, W, M, 0, entered)).toMatchObject({
      state: "gone",
      stakeUsd: WALLET_FLOOR_USD - 1,
    });
  });

  it("整本读到、这一边没有了:走了;另一边的仓不算这一边", () => {
    const snap = snapshot(head, [[W, st(head)]], { [`${W}|${M}|1`]: 9_000 });
    expect(judgeMember(snap, NOW, W, M, 0, entered)).toEqual({
      wallet: W,
      state: "gone",
      reason: null,
      stakeUsd: null,
      at: head,
    });
  });

  it("没读全(仓位多到一页装不下)、这一边又不在那一页:读不到,不算走了", () => {
    const snap = snapshot(head, [[W, st(head, false)]]);
    expect(judgeMember(snap, NOW, W, M, 0, entered)).toEqual({
      wallet: W,
      state: "unknown",
      reason: "partial",
      stakeUsd: null,
      at: head,
    });
    // 没读全也照样看得到取到的那一页里的仓。
    const seen = snapshot(head, [[W, st(head, false)]], {
      [`${W}|${M}|0`]: 3_000,
    });
    expect(judgeMember(seen, NOW, W, M, 0, entered).state).toBe("holds");
  });

  it("快照早于这次买入,或晚得不到 LAG_SLACK_SEC:还没拍到,哪怕快照里有仓", () => {
    const stakes = { [`${W}|${M}|0`]: 8_000 };
    const before = snapshot(head, [[W, st(entered - 60)]], stakes);
    expect(judgeMember(before, NOW, W, M, 0, entered)).toEqual({
      wallet: W,
      state: "pending",
      reason: null,
      stakeUsd: null,
      at: entered - 60,
    });
    const tooClose = snapshot(
      head,
      [[W, st(entered + LAG_SLACK_SEC - 1)]],
      stakes,
    );
    expect(judgeMember(tooClose, NOW, W, M, 0, entered).state).toBe("pending");
    const justEnough = snapshot(
      head,
      [[W, st(entered + LAG_SLACK_SEC)]],
      stakes,
    );
    expect(judgeMember(justEnough, NOW, W, M, 0, entered).state).toBe("holds");
  });

  it("没有这个钱包的快照、它的那份比现在早 ROW_MAX_AGE_SEC 以上、最近一轮读空在等确认:读不到", () => {
    expect(judgeMember(snapshot(head, []), NOW, W, M, 0, entered)).toEqual({
      wallet: W,
      state: "unknown",
      reason: "absent",
      stakeUsd: null,
      at: null,
    });
    const old = NOW - ROW_MAX_AGE_SEC - 1;
    expect(
      judgeMember(snapshot(head, [[W, st(old)]]), NOW, W, M, 0, old - 9_000),
    ).toMatchObject({ state: "unknown", reason: "stale", at: old });
    // 旧得刚好在线上还算数。按现在算,不按最新快照算:这份离最新一张不到
    // ROW_MAX_AGE_SEC,离现在超了,照样不用(持仓榜会用,这一列说的是现在)。
    const edge = NOW - ROW_MAX_AGE_SEC;
    expect(
      judgeMember(snapshot(head, [[W, st(edge)]]), NOW, W, M, 0, edge - 9_000)
        .state,
    ).toBe("gone");
    const nearHead = head - ROW_MAX_AGE_SEC + 60;
    expect(
      judgeMember(
        snapshot(head, [[W, st(nearHead)]]),
        head + ROW_MAX_AGE_SEC,
        W,
        M,
        0,
        nearHead - 9_000,
      ),
    ).toMatchObject({ state: "unknown", reason: "stale" });
    expect(
      judgeMember(
        snapshot(head, [[W, st(head - 3600, true, head)]], {
          [`${W}|${M}|0`]: 8_000,
        }),
        NOW,
        W,
        M,
        0,
        entered,
      ),
    ).toMatchObject({ state: "unknown", reason: "held", at: head - 3600 });
  });

  it("读不全的几种先于还没拍到:连着没取到的钱包不说「还没拍到」", () => {
    const old = NOW - ROW_MAX_AGE_SEC - 1;
    // 它这次买入晚于那份旧快照,但它是取不到,不是还没轮到。
    expect(
      judgeMember(snapshot(head, [[W, st(old)]]), NOW, W, M, 0, entered),
    ).toMatchObject({ state: "unknown", reason: "stale" });
    expect(
      judgeMember(
        snapshot(head, [[W, st(entered - 60, true, head)]]),
        NOW,
        W,
        M,
        0,
        entered,
      ),
    ).toMatchObject({ state: "unknown", reason: "held" });
  });
});

describe("groupRetention", () => {
  const W1 = addr(1);
  const W2 = addr(2);
  const W3 = addr(3);
  const head = NOW - 600;
  const entered = NOW - 2 * 3600;
  const snap = snapshot(
    head,
    [
      [W1, st(head)],
      [W2, st(head)],
      [W3, st(head)],
    ],
    { [`${W1}|${M}|0`]: 12_000, [`${W3}|${M}|0`]: 2_000 },
  );
  const group = {
    conditionId: M,
    outcomeIndex: 0,
    wallets: [
      { wallet: W1, qualifiedTs: entered },
      { wallet: W2, qualifiedTs: entered },
      { wallet: W3, qualifiedTs: NOW - 300 },
    ],
  };

  it("按成员顺序逐个判,四种各数一遍,带上最新快照的时刻", () => {
    const r = groupRetention(group, snap, NOW);
    expect(r).toMatchObject({
      holds: 1,
      gone: 1,
      pending: 1,
      unknown: 0,
      snapshotAt: head,
    });
    expect(r?.wallets.map((w) => [w.wallet, w.state])).toEqual([
      [W1, "holds"],
      [W2, "gone"],
      [W3, "pending"],
    ]);
  });

  it("成交流里的地址和市场 id 有大写也照样对得上快照(快照存的是小写)", () => {
    const r = groupRetention(
      {
        conditionId: M.toUpperCase().replace("0X", "0x"),
        outcomeIndex: 0,
        wallets: [
          {
            wallet: W1.toUpperCase().replace("0X", "0x"),
            qualifiedTs: entered,
          },
        ],
      },
      snap,
      NOW,
    );
    expect(r?.wallets[0]).toMatchObject({ wallet: W1, state: "holds" });
  });

  it("还没有快照、快照停了超过 STALE_AFTER_SEC、结果不是 0/1 两边:整组不判", () => {
    expect(groupRetention(group, { ...snap, headAt: null }, NOW)).toBeNull();
    expect(groupRetention(group, snap, head + STALE_AFTER_SEC)).not.toBeNull();
    expect(groupRetention(group, snap, head + STALE_AFTER_SEC + 1)).toBeNull();
    expect(groupRetention({ ...group, outcomeIndex: 2 }, snap, NOW)).toBeNull();
  });
});

describe("loadConsensusRetention(真库 + 真快照循环)", () => {
  // 三轮快照写出来的状态,和这里的判法对得上:整本 / 没读全 / 取不到 / 读空先不信。
  const WH = addr(11); // 还拿着
  const WG = addr(12); // 整本读到、没了
  const WL = addr(13); // 只剩一点
  const WP = addr(14); // 没读全
  const WS = addr(15); // 后两轮都取不到
  const WD = addr(16); // 最后一轮读空、先不信
  const WN = addr(17); // 最后一轮之后才买
  const WX = addr(18); // 不在池子里
  const R1 = NOW - 6 * 3600;
  const R2 = NOW - 90 * 60;
  const R3 = NOW - 30 * 60;

  const pos = (
    wallet: string,
    conditionId: string,
    valueUsd: number,
    costUsd = valueUsd,
  ): SmartPosition => ({
    wallet,
    conditionId,
    outcomeIndex: 0,
    outcome: "Yes",
    title: "Fed cuts in December?",
    slug: "fed-dec",
    eventSlug: "fed-dec",
    endDate: null,
    name: null,
    size: valueUsd / 0.5,
    costUsd,
    curPrice: 0.5,
    valueUsd,
    firstEntryAt: R1 - 86_400,
    lastEventAt: R1,
    mergeable: false,
  });
  const book = (positions: SmartPosition[], complete = true): WalletBook => ({
    positions,
    truncated: !complete,
    complete,
    settledKeys: [],
  });

  async function seed() {
    const db = openDb(":memory:");
    const sw = db.prepare(
      "INSERT INTO smart_wallets (address, score, is_whitelist) VALUES (?, 50, 0)",
    );
    for (const w of [WH, WG, WL, WP, WS, WD, WN]) sw.run(w);
    const rounds: [number, (w: string) => WalletBook][] = [
      [R1, (w) => book([pos(w, M, 6_000)])],
      [
        R2,
        (w) => {
          if (w === WS) throw new Error("smartPositions 429");
          if (w === WD)
            return book([
              pos(w, M, 6_000),
              pos(w, OTHER, 2_000),
              pos(w, cid(72), 2_000),
            ]);
          return book([pos(w, M, 6_000)]);
        },
      ],
      [
        R3,
        (w) => {
          if (w === WS) throw new Error("smartPositions 429");
          if (w === WH) return book([pos(w, M, 8_000)]);
          if (w === WG) return book([pos(w, OTHER, 7_000)]);
          if (w === WL) return book([pos(w, M, 400, 300)]);
          if (w === WP) return book([pos(w, OTHER, 9_000)], false);
          if (w === WD) return book([]);
          return book([pos(w, M, 6_000)]);
        },
      ],
    ];
    vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const [ts, fn] of rounds) {
      await runSmartPositionsSnapshot(db, {
        fetchBook: async (w) => fn(w),
        nowSec: () => ts,
        marketClosed: async () => new Map(),
      });
    }
    return db;
  }

  it("每个成员读成该读的那一种;整组顺序同成员", async () => {
    const db = await seed();
    const entered = NOW - 2 * 3600;
    const [r] = loadConsensusRetention(
      db,
      [
        {
          conditionId: M,
          outcomeIndex: 0,
          wallets: [WH, WG, WL, WP, WS, WD, WN, WX].map((wallet) => ({
            wallet,
            qualifiedTs: wallet === WN ? NOW - 20 * 60 : entered,
          })),
        },
      ],
      NOW,
    );
    expect(r?.wallets).toEqual([
      { wallet: WH, state: "holds", reason: null, stakeUsd: 8_000, at: R3 },
      { wallet: WG, state: "gone", reason: null, stakeUsd: null, at: R3 },
      { wallet: WL, state: "gone", reason: null, stakeUsd: 400, at: R3 },
      {
        wallet: WP,
        state: "unknown",
        reason: "partial",
        stakeUsd: null,
        at: R3,
      },
      { wallet: WS, state: "unknown", reason: "stale", stakeUsd: null, at: R1 },
      { wallet: WD, state: "unknown", reason: "held", stakeUsd: null, at: R2 },
      { wallet: WN, state: "pending", reason: null, stakeUsd: null, at: R3 },
      {
        wallet: WX,
        state: "unknown",
        reason: "absent",
        stakeUsd: null,
        at: null,
      },
    ]);
    expect(r).toMatchObject({
      holds: 1,
      gone: 2,
      pending: 1,
      unknown: 4,
      snapshotAt: R3,
    });
  });

  it("没有组就不读库;还没拍过快照的库每组都是 null", () => {
    const db = openDb(":memory:");
    expect(loadConsensusRetention(db, [], NOW)).toEqual([]);
    expect(
      loadConsensusRetention(
        db,
        [{ conditionId: M, outcomeIndex: 0, wallets: [] }],
        NOW,
      ),
    ).toEqual([null]);
  });
});

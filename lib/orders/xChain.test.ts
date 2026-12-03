import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_CONDITIONS } from "../alertConditions";
import { runAlertCycle } from "../alertEngine";
import { openDb, type DB } from "../db";
import type { Trade } from "../types";
import { runXBroadcastCycle } from "../xBroadcast";
import type { XClient } from "../xPublisher";
import { runSettledCycle } from "../xSettled";
import { runAlertRound } from "./alertRound";
import {
  DEFAULT_ORDER_ENGINE,
  markPushAlertIds,
  type OrderEngineConfig,
} from "./config";
import { OrderEngine } from "./engine";
import { CASE_EXPECTED, CASE_TAKER_FEED } from "./fixtures/cases";
import { DEC03_FEED, fakeTxHash, fakeWallet } from "./fixtures/dec03";
import { chainOpening } from "./opening";

// X 播报按合单发（拆单聚合 S16）：验收 4（案例 A 和案例 C 各只发一条），推送关着时和改动前一样逐笔
// 发，压着的全小单链从放出来的那张合单开口，结算战报的入场价跟着帖子取均价。成交流和 X 都是假的：
// 引擎和逐笔规则按 4 秒一轮跑（成交流晚 5 秒），X 播报每 60 秒一轮。

const C_FEED = CASE_TAKER_FEED.filter((t) => t.proxyWallet === fakeWallet(3));
const A_FEED = CASE_TAKER_FEED.filter((t) => t.proxyWallet === fakeWallet(5));
const C0 = C_FEED[0].timestamp;
const A0 = A_FEED[0].timestamp;

let db: DB;
beforeEach(() => {
  db = openDb(":memory:");
});
afterEach(() => {
  db.close();
});

function fakeX(): XClient & { posts: { text: string; at: number }[] } {
  const posts: { text: string; at: number }[] = [];
  return {
    posts,
    async postText(text) {
      posts.push({ text, at: clock });
      return `x${posts.length}`;
    },
    async postWithPng() {
      throw new Error("not used in broadcast");
    },
    async replyText(text) {
      posts.push({ text, at: clock });
      return `r${posts.length}`;
    },
  };
}

// X 播报这一轮的时刻（假客户端记下发帖时间用）。
let clock = 0;

/**
 * 和 worker 一样走 runAlertRound，逐笔规则开跑之前记下这一轮推不推（markPushAlertIds）。每过 60 秒
 * 跑一轮 X 播报。
 */
async function run(
  feed: readonly Trade[],
  from: number,
  until: number,
  config: Partial<OrderEngineConfig>,
  x: XClient,
) {
  const engine = new OrderEngine({ db });
  engine.start(from, DEFAULT_ORDER_ENGINE.maxSpanSec, from);
  for (let at = from; at <= until; at += 4) {
    const now = at;
    const trades: Trade[] = feed
      .filter((t) => t.timestamp + 5 <= now)
      .sort((a, b) => b.timestamp - a.timestamp);
    const round = await runAlertRound({
      engine,
      conditions: DEFAULT_CONDITIONS,
      orderConfig: { ...DEFAULT_ORDER_ENGINE, ...config },
      baseFloorUsd: DEFAULT_CONDITIONS.minUsd,
      fetchTrades: async () => [...trades],
      runAlert: ({ fetchTrades, onMatched }) =>
        runAlertCycle({
          db,
          fetchTrades,
          conditions: DEFAULT_CONDITIONS,
          getAges: async () => ({}),
          minTimestamp: from,
          nowSec: now,
          onMatched,
        }),
      notePushMode: (live) => markPushAlertIds(db, live, now),
      nowSec: now,
      startAt: () => ({ startTs: from, lookbackSec: 0 }),
    });
    if (!round.alert.ok) throw round.alert.error;
    if (round.orders.status === "error") throw round.orders.error;
    if ((now - from) % 60 === 0) {
      clock = now;
      await runXBroadcastCycle({
        db,
        client: x,
        budgetUsd: 15,
        minTradeUsd: 10_000,
        nowSec: now,
      });
    }
  }
}

const ledger = () =>
  db
    .prepare(
      `SELECT a.id, a.dedup_key, x.status FROM alerts a
         LEFT JOIN x_posts x ON x.alert_id = a.id AND x.kind = 'whale'
        WHERE a.type IN ('large', 'smart') ORDER BY a.id`,
    )
    .all() as { id: number; dedup_key: string; status: string | null }[];

const orderRows = () =>
  db
    .prepare(
      "SELECT id, root_id, seq, fired_at, closed_at, usd FROM orders ORDER BY id",
    )
    .all() as {
    id: number;
    root_id: number;
    seq: number;
    fired_at: number;
    closed_at: number | null;
    usd: number;
  }[];

const head = (text: string) => text.split("\n")[0];

describe("验收 4 · X 播报一条链只发一次", () => {
  it("推送开着：案例 C 和案例 A 各发一条，等根合单收单，金额写合计、价格写均价", async () => {
    const x = fakeX();
    await run([...C_FEED, ...A_FEED], C0 - 10, A0 + 900, { push: "on" }, x);
    const orders = orderRows();
    const cRoot = orders.find((o) => o.seq === 0 && o.fired_at < A0)!;
    const aRoot = orders.find((o) => o.seq === 0 && o.fired_at >= A0)!;
    expect(
      orders
        .filter((o) => o.root_id === cRoot.id)
        .map((o) => Math.round(o.usd)),
    ).toEqual([...CASE_EXPECTED.C.orders]);
    expect(Math.round(aRoot.usd)).toBe(CASE_EXPECTED.A.usd);

    expect(x.posts.map((p) => head(p.text))).toEqual([
      "🐳 WHALE: $58.5K says Suns @ 75¢",
      // 合计过了 25 万美元，抬头换警报级（逐笔发时最大的一笔是 $138K）。
      "🚨 WHALE: $259K says Knicks @ 57¢",
    ]);
    // 都在开口的那张合单收单之后发。
    expect(x.posts[0].at).toBeGreaterThanOrEqual(cRoot.closed_at!);
    expect(x.posts[1].at).toBeGreaterThanOrEqual(aRoot.closed_at!);
    expect(x.posts[1].at).toBeLessThan(aRoot.closed_at! + 60);

    // 台账：每条大额提醒各一行；每条链一行 posted（编号最小的那条），其余都是 skipped，没有漏下的。
    const rows = ledger();
    expect(rows).toHaveLength(7);
    expect(rows.filter((r) => r.status === "posted")).toHaveLength(2);
    expect(
      rows.every((r) => r.status === "posted" || r.status === "skipped"),
    ).toBe(true);
    const posted = rows.filter((r) => r.status === "posted").map((r) => r.id);
    const firstOf = (rootId: number) =>
      (
        db
          .prepare(
            `SELECT MIN(a.id) AS id FROM order_fills f
               JOIN alerts a ON a.type = 'large' AND a.dedup_key = f.dedup_key
              WHERE f.root_id = ? AND f.order_id = ?`,
          )
          .get(rootId, rootId) as { id: number }
      ).id;
    expect(posted).toEqual([firstOf(cRoot.id), firstOf(aRoot.id)]);
  });

  it("推送关着：和改动前一样逐笔发，不等收单（案例 A 发的是最大的一笔 $138K）", async () => {
    const x = fakeX();
    await run(A_FEED, A0 - 10, A0 + 600, { push: "off" }, x);
    const [root] = orderRows();
    expect(x.posts.map((p) => head(p.text))).toEqual([
      "🐳 WHALE: $138K says Knicks @ 57¢",
    ]);
    expect(x.posts[0].at).toBeLessThan(root.closed_at!);
    // 另外三条同市场同一小时，落 skipped（同市场去重，和改动前一样）。
    const rows = ledger();
    expect(rows.map((r) => r.status).sort()).toEqual([
      "posted",
      "skipped",
      "skipped",
      "skipped",
    ]);
  });
});

// 假钱包 W90 在 dec03 第一行的市场上的成交（Raptors vs. Spurs 的 Under）。
const T0 = 1796270000;
const synth = (n: number, at: number, size: number, price: number): Trade => ({
  ...DEC03_FEED[0],
  proxyWallet: fakeWallet(90),
  size,
  price,
  timestamp: at,
  transactionHash: fakeTxHash(900 + n),
});

describe("按合单发的帖：压着的链、结算战报", () => {
  it("全小单链压着：根合单不发；链上第一张有锚点成交的合单收单后发一条，金额是链到它为止的合计", async () => {
    const x = fakeX();
    await run(
      [
        // 三笔 4,000 美元：合单 12,000 美元触发，全小单，首条压着。
        synth(1, T0, 10_000, 0.4),
        synth(2, T0 + 20, 10_000, 0.4),
        synth(3, T0 + 40, 10_000, 0.4),
        // 根合单收单之后一笔 2 万美元（逐笔规则认可，锚点）：链放出来。
        synth(4, T0 + 400, 50_000, 0.4),
      ],
      T0 - 10,
      T0 + 1200,
      { push: "on" },
      x,
    );
    const orders = orderRows();
    expect(orders.map((o) => [o.seq, Math.round(o.usd)])).toEqual([
      [0, 12_000],
      [1, 20_000],
    ]);
    const opening = chainOpening(db, orders[0].id);
    expect(opening).toMatchObject({ orderId: orders[1].id, seq: 1 });
    expect(x.posts.map((p) => head(p.text))).toEqual([
      "🐳 WHALE: $32K says Under @ 40¢",
    ]);
    expect(x.posts[0].at).toBeGreaterThanOrEqual(orders[1].closed_at!);
    expect(ledger().map((r) => r.status)).toEqual(["posted"]);
  });

  it("结算战报的入场价是帖子里写的均价，不是编号最小那条提醒的成交价", async () => {
    const x = fakeX();
    await run(
      [synth(1, T0, 40_000, 0.5), synth(2, T0 + 30, 50_000, 0.6)],
      T0 - 10,
      T0 + 600,
      { push: "on" },
      x,
    );
    // 2 万美元 50¢ 加 3 万美元 60¢：均价 55.6¢。
    expect(x.posts.map((p) => head(p.text))).toEqual([
      "🐳 WHALE: $50K says Under @ 56¢",
    ]);
    const posted = db
      .prepare("SELECT alert_id FROM x_posts WHERE status = 'posted'")
      .get() as { alert_id: number };
    db.prepare(
      "INSERT INTO alert_outcomes (alert_id, resolved, won, checked_at) VALUES (?, 1, 1, ?)",
    ).run(posted.alert_id, T0 + 3600);
    clock = T0 + 3600;
    expect(
      await runSettledCycle({
        db,
        client: x,
        budgetUsd: 15,
        nowSec: T0 + 3600,
      }),
    ).toBe(1);
    expect(head(x.posts[1].text)).toMatch(/^✅ CALLED IT · 56¢ → \$1\.00 /);
  });
});

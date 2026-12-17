import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { issueApiKey, revokeApiKey } from "./apiKeys";
import { openDb, type DB } from "./db";
import { FEED_KINDS, type FeedKind } from "./overviewRules";
import {
  ORDER_EVENT_COLUMNS,
  orderObjects,
  type OrderEventRow,
} from "./orders/object";
import {
  STREAM_BACKLOG_MAX,
  STREAM_BUFFER_SEC,
  STREAM_LATE_SLACK_SEC,
  STREAM_MAX_AGE_SEC,
  STREAM_RECHECK_SEC,
  STREAM_SLOW_BYTES,
} from "./streamRules";
import { ensureDevUser } from "./users";
import {
  streamBody,
  WhaleStreamHub,
  type StreamOpen,
  type StreamSink,
} from "./whaleStream";

// 推送层(lib/whaleStream.ts)在真库上走一遍:补满缓存、补发、推新的、晚到的持仓变动、续传、
// 心跳和 status、到点断开、重新核 key、读得太慢、连接上限、没人连了停下。时钟是假的,轮询
// 手动 tick()。

const NOW = Date.UTC(2026, 10, 12, 6, 0, 0) / 1000;
const dir = mkdtempSync(join(tmpdir(), "whale-stream-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const cid = (n: number): string => "0x" + n.toString(16).padStart(64, "0");
const wallet = (n: number): string => "0x" + n.toString(16).padStart(40, "0");

let path = "";
let clock = NOW;
let runs = 0;
let fileSeq = 0;
const withDb = <T>(f: (db: DB) => T): T => {
  const db = openDb(path);
  try {
    return f(db);
  } finally {
    db.close();
  }
};

beforeEach(() => {
  path = join(dir, `t${++fileSeq}.sqlite`);
  withDb(() => {});
  clock = NOW;
});

function makeHub(o: { maxConnections?: number; maxPerKey?: number } = {}) {
  return new WhaleStreamHub({
    openDb: () => openDb(path),
    now: () => clock,
    autoPoll: false,
    newRun: () => `run0000${++runs % 10}`,
    log: () => {},
    ...o,
  });
}

let alertSeq = 0;
/** 一笔大单告警(金额 = size × price)。 */
function trade(at: number, n: number, usd: number, over: object = {}): void {
  withDb((db) =>
    db
      .prepare(
        "INSERT INTO alerts (type, dedup_key, payload, created_at) VALUES ('large', ?, ?, ?)",
      )
      .run(
        `t-${++alertSeq}`,
        JSON.stringify({
          proxyWallet: wallet(n),
          side: "BUY",
          conditionId: cid(n),
          size: usd / 0.5,
          price: 0.5,
          title: `Market ${n}?`,
          eventSlug: `event-${n}`,
          outcome: "Yes",
          ...over,
        }),
        at,
      ),
  );
}

function consensus(at: number, n: number, usd: number): void {
  withDb((db) =>
    db
      .prepare(
        "INSERT INTO alerts (type, dedup_key, payload, created_at) VALUES ('consensus', ?, ?, ?)",
      )
      .run(
        `c:${cid(n)}:No:${++alertSeq}`,
        JSON.stringify({
          conditionId: cid(n),
          outcome: "No",
          title: `Market ${n}?`,
          totalNetUsd: usd,
          avgBuyPrice: 0.4,
          walletCount: 3,
        }),
        at,
      ),
  );
}

function exitMove(ts: number, n: number, usd: number): void {
  withDb((db) =>
    db
      .prepare(
        `INSERT INTO smart_position_moves
           (ts, prev_ts, wallet, condition_id, outcome_index, kind, size_before, size_after,
            cost_before, cost_after, price, usd, outcome, title, event_slug, name, confirmed_at)
         VALUES (?, ?, ?, ?, 1, 'exit', 300, 0, 170, 0, 0.5, ?, 'No', ?, ?, 'trader', NULL)`,
      )
      .run(ts, ts - 3600, wallet(n), cid(n), usd, `Market ${n}?`, `event-${n}`),
  );
}

function combo(ts: number, n: number, usd: number): void {
  withDb((db) =>
    db
      .prepare(
        `INSERT INTO combo_fills (key, tx_hash, wallet, combo_id, position_id, side, size, price, usd, ts, title, name, seen_at)
         VALUES (?, ?, ?, ?, ?, 'BUY', 1000, 0.25, ?, ?, 'Leg A + Leg B', NULL, ?)`,
      )
      .run(
        `combo-${n}`,
        `0xtx${n}`,
        wallet(n),
        `c-${n}`,
        `p-${n}`,
        usd,
        ts,
        ts,
      ),
  );
}

function listed(n: number, category: string | null): void {
  withDb((db) =>
    db
      .prepare(
        "INSERT INTO market_latest (condition_id, rank, seen_at, title, category) VALUES (?, ?, ?, ?, ?)",
      )
      .run(cid(n), n, NOW - 60, `Market ${n}?`, category),
  );
}

interface Got {
  event: string | null;
  id: string | null;
  data: Record<string, unknown> | null;
  comment: boolean;
  retry: boolean;
}

function sink(o: { acceptWrites?: number } = {}) {
  const dec = new TextDecoder();
  const frames: string[] = [];
  let writes = 0;
  const s = {
    closed: false,
    aborted: false,
    write(chunk: Uint8Array): boolean {
      frames.push(dec.decode(chunk));
      writes++;
      return o.acceptWrites == null || writes <= o.acceptWrites;
    },
    close() {
      s.closed = true;
    },
    abort() {
      s.aborted = true;
    },
    /** 收到的帧,一帧一项;读过的不再给。 */
    take(): Got[] {
      const out = frames.splice(0).map((f): Got => {
        const lines = f.trimEnd().split("\n");
        const field = (k: string) =>
          lines.find((l) => l.startsWith(`${k}: `))?.slice(k.length + 2) ??
          null;
        const data = field("data");
        return {
          event: field("event"),
          id: field("id"),
          data: data ? (JSON.parse(data) as Record<string, unknown>) : null,
          comment: lines.every((l) => l.startsWith(":")),
          retry: lines.some((l) => l.startsWith("retry: ")),
        };
      });
      return out;
    },
  };
  return s satisfies StreamSink;
}

const open = (o: Partial<StreamOpen> = {}): StreamOpen => ({
  subject: "apikey:1",
  keyId: null,
  busTypes: null,
  kinds: [...FEED_KINDS],
  minUsd: 2_000,
  cat: null,
  since: null,
  lastEventId: null,
  ...o,
});
const items = (got: Got[]) => got.filter((g) => g.event === "item");
const keysOf = (got: Got[]) => items(got).map((g) => g.data!.key);

describe("连上", () => {
  it("先 retry、hello、status;没给 since 不补发,连上之前的不当成新的推", () => {
    trade(NOW - 600, 1, 50_000);
    const hub = makeHub();
    const s = sink();
    const { hello } = hub.attach(open({ minUsd: 25_000, cat: "Sports" }), s);
    const got = s.take();
    expect(got.map((g) => (g.retry ? "retry" : g.event))).toEqual([
      "retry",
      "hello",
      "status",
    ]);
    expect(hello).toMatchObject({
      run: expect.stringMatching(/^[0-9a-z]{8}$/),
      nowSec: NOW,
      kinds: [...FEED_KINDS],
      minUsd: 25_000,
      cat: "Sports",
      backlog: { by: null, from: null, items: 0, truncated: false },
    });
    expect(got[1].data).toEqual(hello);
    expect(got[2].data).toMatchObject({
      nowSec: NOW,
      polledAt: NOW,
      healthy: false,
      movesAt: null,
      lastItemAt: NOW - 600,
    });
    clock = NOW + 5;
    hub.tick();
    expect(items(s.take())).toEqual([]);
  });

  it("since:补这个时刻以后的、对得上过滤条件的,按时刻从早到晚", () => {
    trade(NOW - 3000, 1, 50_000);
    trade(NOW - 1200, 2, 50_000);
    consensus(NOW - 900, 3, 80_000);
    trade(NOW - 300, 4, 3_000);
    trade(NOW - 60, 5, 60_000);
    const hub = makeHub();
    const s = sink();
    const { hello } = hub.attach(
      open({ kinds: ["trade"], minUsd: 10_000, since: NOW - 1800 }),
      s,
    );
    expect(hello.backlog).toEqual({
      by: "time",
      from: NOW - 1800,
      items: 2,
      truncated: false,
    });
    const got = items(s.take());
    expect(got.map((g) => g.data!.title)).toEqual(["Market 2?", "Market 5?"]);
    expect(got[0].data).toMatchObject({
      kind: "trade",
      ts: NOW - 1200,
      seenAt: NOW - 1200,
      usd: 50_000,
      wallet: wallet(2),
      conditionId: cid(2),
      category: null,
      reading: { poolStatus: "none" },
    });
    expect(got[0].id).toBe(`${hello.run}.2.${NOW - 1200}`);
  });

  it("since 比服务端留着的还早:从 1 小时前补起,写明没补全", () => {
    trade(NOW - 2 * 3600, 1, 50_000);
    trade(NOW - 1800, 2, 50_000);
    const hub = makeHub();
    const s = sink();
    const { hello } = hub.attach(open({ since: NOW - 3 * 3600 }), s);
    expect(hello.backlog).toEqual({
      by: "time",
      from: NOW - STREAM_BUFFER_SEC,
      items: 1,
      truncated: true,
    });
  });

  it(`补发最多 ${STREAM_BACKLOG_MAX} 条,超了只补最新的`, () => {
    withDb((db) => {
      const ins = db.prepare(
        "INSERT INTO alerts (type, dedup_key, payload, created_at) VALUES ('large', ?, ?, ?)",
      );
      for (let i = 0; i < 600; i++) {
        ins.run(
          `bulk-${i}`,
          JSON.stringify({ size: 10_000, price: 0.5, title: `Bulk ${i}` }),
          NOW - 1800 + i,
        );
      }
    });
    const hub = makeHub();
    const s = sink();
    const { hello } = hub.attach(open({ since: NOW - 3600 }), s);
    expect(hello.backlog).toMatchObject({
      items: STREAM_BACKLOG_MAX,
      truncated: true,
    });
    const got = items(s.take());
    expect(got).toHaveLength(STREAM_BACKLOG_MAX);
    expect(got[0].data!.title).toBe("Bulk 100");
    expect(got.at(-1)!.data!.title).toBe("Bulk 599");
  });
});

describe("推新的", () => {
  it("新出现的推一次(seenAt 是此刻);同一条不再推;金额不够这条连接的不推", () => {
    const hub = makeHub();
    const big = sink();
    const small = sink();
    hub.attach(open({ minUsd: 20_000 }), big);
    hub.attach(open({ subject: "apikey:2" }), small);
    big.take();
    small.take();
    trade(NOW + 2, 7, 30_000);
    trade(NOW + 3, 8, 5_000);
    clock = NOW + 5;
    hub.tick();
    const gotBig = items(big.take());
    expect(gotBig.map((g) => g.data!.title)).toEqual(["Market 7?"]);
    expect(gotBig[0].data).toMatchObject({ ts: NOW + 2, seenAt: NOW + 5 });
    expect(gotBig[0].id).toMatch(new RegExp(`^[0-9a-z]{8}\\.1\\.${NOW + 5}$`));
    expect(keysOf(small.take())).toHaveLength(2);
    clock = NOW + 10;
    hub.tick();
    expect(items(big.take())).toEqual([]);
    expect(items(small.take())).toEqual([]);
  });

  it("品类:只推行情快照里这个品类的市场;不在快照里的和组合单不推;other 是没有品类的", () => {
    listed(1, "Sports");
    listed(2, null);
    const hub = makeHub();
    const sports = sink();
    const other = sink();
    const everything = sink();
    hub.attach(open({ cat: "Sports" }), sports);
    hub.attach(open({ cat: "other", subject: "b" }), other);
    hub.attach(open({ subject: "c" }), everything);
    for (const s of [sports, other, everything]) s.take();
    trade(NOW + 1, 1, 9_000);
    trade(NOW + 2, 2, 9_000);
    trade(NOW + 3, 3, 9_000);
    combo(NOW + 4, 4, 9_000);
    clock = NOW + 5;
    hub.tick();
    expect(items(sports.take()).map((g) => g.data!.title)).toEqual([
      "Market 1?",
    ]);
    expect(items(other.take()).map((g) => g.data!.title)).toEqual([
      "Market 2?",
    ]);
    const all = items(everything.take());
    expect(all.map((g) => g.data!.kind)).toEqual([
      "trade",
      "trade",
      "trade",
      "combo",
    ]);
    expect(all.map((g) => g.data!.category)).toEqual([
      "Sports",
      null,
      null,
      null,
    ]);
  });

  it("晚到的持仓变动:清仓确认了才出现,每分钟那一轮(往回 3 小时)读到", () => {
    exitMove(NOW - 65 * 60, 9, 40_000);
    const hub = makeHub();
    const s = sink();
    hub.attach(open({ kinds: ["move"] }), s);
    s.take();
    withDb((db) =>
      db
        .prepare("UPDATE smart_position_moves SET confirmed_at = ?")
        .run(NOW + 1),
    );
    clock = NOW + 5;
    hub.tick();
    expect(items(s.take())).toEqual([]);
    clock = NOW + 60;
    hub.tick();
    const got = items(s.take());
    expect(got).toHaveLength(1);
    expect(got[0].data).toMatchObject({
      kind: "move",
      move: "exit",
      ts: NOW - 65 * 60,
      seenAt: NOW + 60,
      usd: 40_000,
    });
  });

  it("续传:同一轮里按 Last-Event-ID 接着补,不丢不重", () => {
    const hub = makeHub();
    const first = sink();
    hub.attach(open(), first);
    first.take();
    trade(NOW + 1, 1, 9_000);
    trade(NOW + 2, 2, 9_000);
    trade(NOW + 3, 3, 9_000);
    clock = NOW + 5;
    hub.tick();
    const got = items(first.take());
    expect(got).toHaveLength(3);
    const again = sink();
    const { hello } = hub.attach(
      open({ lastEventId: got[0].id, since: NOW - 3600 }),
      again,
    );
    expect(hello.backlog).toEqual({
      by: "id",
      from: null,
      items: 2,
      truncated: false,
    });
    expect(keysOf(again.take())).toEqual(got.slice(1).map((g) => g.data!.key));
  });

  it("换了一轮(id 不是这一轮的):按时间补,从上一条第一次看到的时刻往前 5 分钟", () => {
    trade(NOW - 900, 1, 9_000);
    trade(NOW - 200, 2, 9_000);
    const hub = makeHub();
    const s = sink();
    const { hello } = hub.attach(
      open({ lastEventId: `zzzzzzzz.17.${NOW - 100}` }),
      s,
    );
    expect(hello.backlog).toEqual({
      by: "time",
      from: NOW - 100 - STREAM_LATE_SLACK_SEC,
      items: 1,
      truncated: false,
    });
    expect(items(s.take()).map((g) => g.data!.title)).toEqual(["Market 2?"]);
  });

  it("按时间补比的是第一次出现在流里的时刻:断线那会儿才确认的清仓(ts 早)也补得上", () => {
    exitMove(NOW - 65 * 60, 9, 40_000);
    const hub = makeHub();
    hub.attach(open({ subject: "x" }), sink());
    withDb((db) =>
      db
        .prepare("UPDATE smart_position_moves SET confirmed_at = ?")
        .run(NOW + 1),
    );
    clock = NOW + 60;
    hub.tick();
    const s = sink();
    const { hello } = hub.attach(
      open({ kinds: ["move"], lastEventId: `zzzzzzzz.3.${NOW + 30}` }),
      s,
    );
    expect(hello.backlog).toMatchObject({ by: "time", items: 1 });
    expect(items(s.take())[0].data).toMatchObject({
      move: "exit",
      ts: NOW - 65 * 60,
      seenAt: NOW + 60,
    });
    const fresh = sink();
    expect(
      hub.attach(open({ kinds: ["move"], subject: "y", since: NOW }), fresh)
        .hello.backlog,
    ).toMatchObject({ by: "time", from: NOW, items: 1 });
  });
});

describe("每条连接", () => {
  it("15 秒没发东西发一行心跳注释,60 秒一条 status", () => {
    const hub = makeHub();
    const s = sink();
    hub.attach(open(), s);
    s.take();
    const kinds = (t: number) => {
      clock = t;
      hub.tick();
      return s.take().map((g) => (g.comment ? "ping" : g.event));
    };
    expect(kinds(NOW + 5)).toEqual([]);
    expect(kinds(NOW + 15)).toEqual(["ping"]);
    expect(kinds(NOW + 20)).toEqual([]);
    expect(kinds(NOW + 30)).toEqual(["ping"]);
    expect(kinds(NOW + 60)).toEqual(["status"]);
    expect(kinds(NOW + 65)).toEqual([]);
  });

  it("到 60 分钟发 bye(max_age)再好好关", () => {
    const hub = makeHub();
    const s = sink();
    hub.attach(open(), s);
    clock = NOW + STREAM_MAX_AGE_SEC;
    hub.tick();
    const last = s.take().at(-1)!;
    expect(last.event).toBe("bye");
    expect(last.data).toEqual({
      reason: "max_age",
      nowSec: NOW + STREAM_MAX_AGE_SEC,
    });
    expect(s.closed).toBe(true);
    expect(hub.stats().connections).toBe(0);
  });

  it("每 5 分钟重新核 key:没变的接着推,吊销了、范围变了发 bye(access_changed)", () => {
    const key = (scopes: string[] | null) =>
      withDb((db) => {
        const owner = ensureDevUser(db, "stream-test", NOW);
        return issueApiKey(db, {
          label: `k-${++alertSeq}`,
          tier: "realtime",
          busTypes: scopes,
          ownerUserId: owner.id,
        }).id;
      });
    const kept = key(["large", "consensus"]);
    const revoked = key(null);
    const changed = key(["large"]);
    const hub = makeHub();
    const sinks = [kept, revoked, changed].map((id) => {
      const s = sink();
      hub.attach(
        open({
          subject: `apikey:${id}`,
          keyId: id,
          busTypes:
            id === kept
              ? ["consensus", "large"]
              : id === changed
                ? ["large"]
                : null,
        }),
        s,
      );
      s.take();
      return s;
    });
    withDb((db) => {
      revokeApiKey(db, revoked, NOW);
      db.prepare("UPDATE api_keys SET bus_types = ? WHERE id = ?").run(
        JSON.stringify(["large", "discovery"]),
        changed,
      );
    });
    clock = NOW + STREAM_RECHECK_SEC - 1;
    hub.tick();
    expect(sinks.map((s) => s.closed)).toEqual([false, false, false]);
    clock = NOW + STREAM_RECHECK_SEC;
    hub.tick();
    expect(sinks.map((s) => s.closed)).toEqual([false, true, true]);
    for (const s of sinks.slice(1)) {
      expect(s.take().at(-1)!.data).toEqual({
        reason: "access_changed",
        nowSec: NOW + STREAM_RECHECK_SEC,
      });
    }
    expect(hub.stats().connections).toBe(1);
  });

  it("读得太慢(写不进去):立刻断开、丢掉积压,不再推;客户端真断开之前照样占名额", () => {
    const hub = makeHub({ maxPerKey: 2 });
    const slow = sink({ acceptWrites: 3 });
    const { detach } = hub.attach(open(), slow);
    expect(slow.aborted).toBe(false);
    trade(NOW + 1, 1, 9_000);
    clock = NOW + 5;
    hub.tick();
    expect(slow.aborted).toBe(true);
    expect(hub.stats()).toMatchObject({ connections: 0, lingering: 1 });
    hub.attach(open(), sink());
    expect(hub.admission("apikey:1")).toBe("per_key");
    detach();
    detach();
    expect(hub.stats().lingering).toBe(0);
    expect(hub.admission("apikey:1")).toBe("ok");
  });

  it("断开了的慢连接客户端一直不关:最多占名额到开起来以后 60 分钟", () => {
    const hub = makeHub({ maxPerKey: 1 });
    hub.attach(open(), sink({ acceptWrites: 3 }));
    trade(NOW + 1, 1, 9_000);
    clock = NOW + 5;
    hub.tick();
    expect(hub.admission("apikey:1")).toBe("per_key");
    clock = NOW + STREAM_MAX_AGE_SEC - 1;
    expect(hub.admission("apikey:1")).toBe("per_key");
    clock = NOW + STREAM_MAX_AGE_SEC;
    expect(hub.admission("apikey:1")).toBe("ok");
    expect(hub.stats().lingering).toBe(0);
  });

  it("连接上限:全站、每把 key 各一道", () => {
    const hub = makeHub({ maxConnections: 3, maxPerKey: 2 });
    expect(hub.admission("a")).toBe("ok");
    hub.attach(open({ subject: "a" }), sink());
    const second = hub.attach(open({ subject: "a" }), sink());
    expect(hub.admission("a")).toBe("per_key");
    expect(hub.admission("b")).toBe("ok");
    hub.attach(open({ subject: "b" }), sink());
    expect(hub.admission("c")).toBe("global");
    second.detach();
    second.detach();
    expect(hub.admission("a")).toBe("ok");
    expect(
      hub.attach(open({ subject: "c" }), sink()).hello.limits
        .maxConnectionsPerKey,
    ).toBe(2);
  });

  it("有套餐的 key(T22):连接数按套餐给的上限,hello 里写的也是它", () => {
    const hub = makeHub({ maxConnections: 20, maxPerKey: 2 });
    for (let i = 0; i < 4; i++) {
      expect(hub.admission("apikey:9", 5)).toBe("ok");
      hub.attach(open({ subject: "apikey:9", maxPerKey: 5 }), sink());
    }
    expect(hub.admission("apikey:9")).toBe("per_key");
    expect(hub.admission("apikey:9", 5)).toBe("ok");
    const fifth = hub.attach(
      open({ subject: "apikey:9", maxPerKey: 5 }),
      sink(),
    );
    expect(fifth.hello.limits.maxConnectionsPerKey).toBe(5);
    expect(hub.admission("apikey:9", 5)).toBe("per_key");
  });

  it("没人连了两分钟停掉轮询;再连是新的一轮,续传只能按时间补", () => {
    const hub = makeHub();
    const s = sink();
    const first = hub.attach(open(), s);
    trade(NOW + 1, 1, 9_000);
    clock = NOW + 5;
    hub.tick();
    const lastId = items(s.take())[0].id;
    first.detach();
    clock = NOW + 60;
    hub.tick();
    expect(hub.stats().running).toBe(true);
    clock = NOW + 5 + 120;
    hub.tick();
    expect(hub.stats()).toMatchObject({
      running: false,
      connections: 0,
      buffered: 0,
    });
    const back = sink();
    const { hello } = hub.attach(open({ lastEventId: lastId }), back);
    expect(hello.run).not.toBe(first.hello.run);
    expect(hello.backlog).toMatchObject({ by: "time", items: 1 });
    expect(items(back.take())[0].data!.title).toBe("Market 1?");
  });
});

describe("每一类都推得出来", () => {
  it("六类的 kind 都在流里出现过一次", () => {
    const hub = makeHub();
    const s = sink();
    hub.attach(open(), s);
    s.take();
    trade(NOW + 1, 1, 9_000);
    consensus(NOW + 1, 2, 9_000);
    combo(NOW + 1, 3, 9_000);
    withDb((db) => {
      db.prepare(
        `INSERT INTO smart_position_moves
           (ts, prev_ts, wallet, condition_id, outcome_index, kind, size_before, size_after,
            cost_before, cost_after, price, usd, outcome, title, event_slug, name, confirmed_at)
         VALUES (?, ?, ?, ?, 0, 'open', 0, 20000, 0, 9000, 0.45, 9000, 'Yes', 'M', 'e', 'n', NULL)`,
      ).run(NOW + 1, NOW - 3599, wallet(4), cid(4));
      db.prepare(
        `INSERT INTO accum_alerts
           (wallet, condition_id, outcome_index, outcome, title, event_slug, tier_usd, exposure_usd,
            buy_usd, sell_usd, buy_count, max_buy_usd, avg_buy_price, first_ts, last_ts, window_sec,
            floor_usd, rule_version, created_at)
         VALUES (?, ?, 0, 'Yes', 'M', 'e', 25000, 26000, 26000, 0, 12, 4000, 0.37, ?, ?, 86400, 2000, 1, ?)`,
      ).run(wallet(5), cid(5), NOW - 7200, NOW + 1, NOW + 1);
      db.prepare(
        `INSERT INTO big_win_sightings
           (win_key, wallet, kind, condition_id, event_slug, title, name, pnl_usd, cost_usd, payout_usd,
            resolved_at, first_seen_at, board, rank)
         VALUES ('w-1', ?, 'market', ?, 'e', 'M', 'winner', 90000, 1000, 91000, ?, ?, 'day', 1)`,
      ).run(wallet(6), cid(6), NOW - 86_400, NOW + 1);
    });
    clock = NOW + 5;
    hub.tick();
    const kinds = items(s.take()).map((g) => g.data!.kind as FeedKind);
    expect([...kinds].sort()).toEqual([...FEED_KINDS].sort());
  });
});

describe("streamBody(路由的响应体)", () => {
  const bytes = (n: number) => new Uint8Array(n).fill(97);

  it("写进去的按顺序读得到;close 之后读完是 done", async () => {
    let sink: StreamSink | null = null;
    const { body } = streamBody((s) => {
      sink = s;
      return () => {};
    });
    expect(sink!.write(new TextEncoder().encode("a"))).toBe(true);
    expect(sink!.write(new TextEncoder().encode("b"))).toBe(true);
    sink!.close();
    sink!.close();
    expect(await new Response(body).text()).toBe("ab");
  });

  it(`没人读、积压比高水位多出 ${STREAM_SLOW_BYTES} 字节:write 返回 false;abort 之后读的一方报错`, async () => {
    let sink: StreamSink | null = null;
    const { body } = streamBody((s) => {
      sink = s;
      return () => {};
    });
    const chunk = bytes(256 * 1024);
    let ok = true;
    let written = 0;
    while (ok && written < 4 * STREAM_SLOW_BYTES) {
      ok = sink!.write(chunk);
      written += chunk.length;
    }
    expect(ok).toBe(false);
    expect(written).toBeGreaterThan(STREAM_SLOW_BYTES);
    sink!.abort();
    sink!.abort();
    await expect(body.getReader().read()).rejects.toThrow(/too slow/);
    expect(sink!.write(chunk)).toBe(false);
  });

  it("客户端断开(cancel)调 open 返回的函数;detach 也能直接调", async () => {
    let detached = 0;
    const { body, detach } = streamBody(() => () => detached++);
    await body.getReader().cancel();
    expect(detached).toBe(1);
    detach();
    expect(detached).toBe(2);
  });
});

// ---------------------------------------------------------------- 合单事件(拆单聚合 S21)

let orderKey = 0;
/**
 * 一个合单事件:先有那张合单(身份),再写事件行,载荷里带链和那张合单此刻的快照(和引擎写的
 * 一样)。返回事件行的编号。
 */
function orderEvent(at: number, n: number, usd: number, kind = "open"): number {
  return withDb((db) => {
    const key = `ok-${n}`;
    db.prepare(
      `INSERT OR IGNORE INTO orders
         (open_key, root_id, seq, role, wallet, asset, side, condition_id, outcome, outcome_index,
          title, slug, event_slug, first_ts, last_ts, fills, usd, shares, vwap, fired_at, mode, rule_version)
       VALUES (?, NULL, 0, 'root', ?, ?, 'BUY', ?, 'Yes', 0, ?, ?, ?, ?, ?, 1, ?, ?, 0.5, ?, 'shadow', 1)`,
    ).run(
      key,
      wallet(n),
      `a${n}`,
      cid(n),
      `Market ${n}?`,
      `m-${n}`,
      `event-${n}`,
      at,
      at,
      usd,
      usd * 2,
      at,
    );
    const id = (
      db.prepare("SELECT id FROM orders WHERE open_key = ?").get(key) as {
        id: number;
      }
    ).id;
    db.prepare("UPDATE orders SET root_id = id WHERE id = ?").run(id);
    const chain = {
      orders: 1,
      fills: 1,
      usd,
      shares: usd * 2,
      vwap: 0.5,
      exitUsd: 0,
      exitShares: 0,
      firstTs: at,
      lastTs: at,
    };
    const order = {
      usd,
      shares: usd * 2,
      vwap: 0.5,
      fills: 1,
      firstTs: at,
      lastTs: at,
      state: kind === "final" ? "closed" : "open",
      smallOnly: false,
    };
    return Number(
      db
        .prepare(
          `INSERT INTO order_events (root_id, order_id, kind, seq, usd, anchored_usd, payload, mode, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'shadow', ?)`,
        )
        .run(
          id,
          id,
          kind,
          ++orderKey,
          usd,
          usd,
          JSON.stringify({ chain, order }),
          at,
        ).lastInsertRowid,
    );
  });
}

const orderFrames = (got: Got[]) => got.filter((g) => g.event === "order");

describe("合单事件(kind=order)", () => {
  it("要点名才推:kind=all 的连接收到的和以前一样,点名 order 的收到 order 事件", () => {
    const hub = makeHub();
    const all = sink();
    const ord = sink();
    hub.attach(open(), all);
    hub.attach(open({ subject: "apikey:2", kinds: ["order"] }), ord);
    all.take();
    ord.take();
    trade(NOW + 1, 1, 9_000);
    orderEvent(NOW + 2, 2, 50_000);
    clock = NOW + 5;
    hub.tick();
    const gotAll = all.take();
    expect(orderFrames(gotAll)).toEqual([]);
    expect(items(gotAll).map((g) => g.data!.title)).toEqual(["Market 1?"]);
    const gotOrd = ord.take();
    expect(items(gotOrd)).toEqual([]);
    const frames = orderFrames(gotOrd);
    expect(frames).toHaveLength(1);
    expect(frames[0].id).toMatch(new RegExp(`^[0-9a-z]{8}\\.2\\.${NOW + 5}$`));
    // data 就是合单对象,和 orderObjects 从库里读出来的逐字段相同。
    const fromDb = withDb((db) =>
      orderObjects(
        db,
        db
          .prepare(`SELECT ${ORDER_EVENT_COLUMNS} FROM order_events`)
          .all() as OrderEventRow[],
      ),
    );
    expect(frames[0].data).toEqual(fromDb[0]);
    expect(frames[0].data).toMatchObject({
      event: "open",
      wallet: wallet(2),
      chain: { usd: 50_000 },
      market: { conditionId: cid(2), outcome: "Yes" },
    });
    // 同一个事件不再推。
    clock = NOW + 10;
    hub.tick();
    expect(orderFrames(ord.take())).toEqual([]);
  });

  it("金额门槛比事件那一刻的链累计;品类和大单一个口径", () => {
    listed(3, "Sports");
    const hub = makeHub();
    const big = sink();
    const sports = sink();
    hub.attach(open({ kinds: ["order"], minUsd: 100_000 }), big);
    hub.attach(
      open({ subject: "apikey:2", kinds: ["order"], cat: "Sports" }),
      sports,
    );
    big.take();
    sports.take();
    orderEvent(NOW + 1, 3, 60_000);
    orderEvent(NOW + 2, 4, 150_000);
    clock = NOW + 5;
    hub.tick();
    expect(orderFrames(big.take()).map((g) => g.data!.rootId)).toHaveLength(1);
    const s = orderFrames(sports.take());
    expect(
      s.map((g) => (g.data!.market as { conditionId: string }).conditionId),
    ).toEqual([cid(3)]);
  });

  it("开的时候把最近 1 小时的补进缓存、不当成新的推;since 补得上;续传按编号不丢不重", () => {
    orderEvent(NOW - 7200, 5, 20_000);
    orderEvent(NOW - 600, 6, 20_000);
    const hub = makeHub();
    const first = sink();
    const { hello } = hub.attach(
      open({ kinds: ["order"], since: NOW - 3600 }),
      first,
    );
    expect(hello.kinds).toEqual(["order"]);
    expect(hello.backlog).toMatchObject({ by: "time", items: 1 });
    const back = orderFrames(first.take());
    expect(back.map((g) => g.data!.market)).toMatchObject([
      { conditionId: cid(6) },
    ]);
    orderEvent(NOW + 1, 7, 20_000);
    orderEvent(NOW + 2, 8, 20_000, "final");
    clock = NOW + 5;
    hub.tick();
    const live = orderFrames(first.take());
    expect(live.map((g) => g.data!.event)).toEqual(["open", "final"]);
    // 断在第一条之后:同一轮里按编号接着补,只补第二条。
    const again = sink();
    const resumed = hub.attach(
      open({ subject: "apikey:3", kinds: ["order"], lastEventId: live[0].id }),
      again,
    );
    expect(resumed.hello.backlog).toEqual({
      by: "id",
      from: null,
      items: 1,
      truncated: false,
    });
    expect(orderFrames(again.take()).map((g) => g.id)).toEqual([live[1].id]);
  });

  it("按编号往后读:时刻往回写的(原地换成新累计的那种)不重推,编号新的照推", () => {
    const hub = makeHub();
    const s = sink();
    hub.attach(open({ kinds: ["order"] }), s);
    s.take();
    const id = orderEvent(NOW + 1, 9, 30_000, "add");
    clock = NOW + 5;
    hub.tick();
    expect(orderFrames(s.take())).toHaveLength(1);
    // 引擎把这条还没推出去的加码原地换成更新的累计:编号不变,时刻往后挪。
    withDb((db) =>
      db
        .prepare(
          "UPDATE order_events SET usd = 45000, created_at = ? WHERE id = ?",
        )
        .run(NOW + 8, id),
    );
    orderEvent(NOW + 9, 10, 30_000);
    clock = NOW + 10;
    hub.tick();
    expect(
      orderFrames(s.take()).map(
        (g) => (g.data!.market as { conditionId: string }).conditionId,
      ),
    ).toEqual([cid(10)]);
  });

  it("status 的 lastItemAt 只看 item", () => {
    const hub = makeHub();
    const s = sink();
    hub.attach(open(), s);
    s.take();
    orderEvent(NOW + 1, 11, 30_000);
    clock = NOW + 5;
    hub.tick();
    clock = NOW + 65;
    hub.tick();
    const status = s.take().filter((g) => g.event === "status");
    expect(status.at(-1)!.data).toMatchObject({ lastItemAt: null });
  });
});

describe("合作方(T25):links 只发给它自己的连接", () => {
  it("两个合作方各带各的参数,互不串;没挂合作方的连接收到的帧和以前一样(没有 links)", () => {
    const hub = makeHub();
    const a = sink();
    const b = sink();
    const plain = sink();
    hub.attach(
      open({ subject: "apikey:11", partner: { params: [["ref", "alpha"]] } }),
      a,
    );
    hub.attach(
      open({ subject: "apikey:12", partner: { params: [["via", "beta"]] } }),
      b,
    );
    hub.attach(open({ subject: "apikey:13" }), plain);
    a.take();
    b.take();
    plain.take();
    trade(NOW + 2, 7, 30_000);
    // 组合单没有事件 slug:合作方收到 links.trade = null。
    combo(NOW + 3, 8, 30_000);
    clock = NOW + 5;
    hub.tick();
    const gotA = items(a.take());
    const gotB = items(b.take());
    const gotPlain = items(plain.take());
    expect(gotA.map((g) => g.data!.links)).toEqual([
      { trade: "https://polymarket.com/event/event-7?ref=alpha" },
      { trade: null },
    ]);
    expect(gotB[0].data!.links).toEqual({
      trade: "https://polymarket.com/event/event-7?via=beta",
    });
    for (const g of gotPlain) expect("links" in g.data!).toBe(false);
    // 除了 links,合作方收到的和别人一模一样(同一个 id、同一份 data)。
    const { links: _drop, ...rest } = gotA[0].data!;
    expect(rest).toEqual(gotPlain[0].data);
    expect(gotA[0].id).toBe(gotPlain[0].id);
  });

  it("补发也带 links(连上时按 since 补的那几条)", () => {
    trade(NOW - 60, 7, 30_000);
    const hub = makeHub();
    hub.attach(open({ subject: "apikey:20" }), sink());
    clock = NOW + 5;
    hub.tick();
    const s = sink();
    hub.attach(
      open({
        subject: "apikey:21",
        since: NOW - 3600,
        partner: { params: [["ref", "alpha"]] },
      }),
      s,
    );
    const got = items(s.take());
    expect(got.length).toBeGreaterThan(0);
    for (const g of got) {
      expect(g.data!.links).toEqual({
        trade: "https://polymarket.com/event/event-7?ref=alpha",
      });
    }
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import {
  CLARIFY_KEEP_DAYS,
  CLARIFY_PAGE,
  CLARIFY_RUN_KEY,
  clarificationsUrl,
  clarifyLogLine,
  clarifyNeedsWarn,
  cleanContent,
  isVisible,
  parseClarifications,
  readClarifyRun,
  readFreshClarifications,
  readMarketClarifications,
  runClarifyPass,
  type ClarifyFetcher,
} from "./clarifications";
import { openDb, type DB } from "./db";
import { listPersonalEvents } from "./personalEvents";

const NOW = 1_800_000_000;
const cid = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;
const iso = (sec: number) => new Date(sec * 1000).toISOString();

type Raw = Record<string, unknown>;
const raw = (id: number, over: Raw = {}): Raw => ({
  id,
  marketId: 500 + id,
  eventId: 900,
  questionId: `0xq${id}`,
  content: `Clarification ${id}: a draw resolves to No.`,
  state: "success",
  showInFrontend: true,
  txHash: `0xtx${id}`,
  createdAt: iso(NOW - 3600),
  txTimestamp: iso(NOW - 3000),
  ...over,
});

/** 假上游:按 offset 切一个从新到旧的列表,记下问过的 URL。 */
function upstream(list: () => Raw[]) {
  const asked: string[] = [];
  const fetcher: ClarifyFetcher = async (url) => {
    asked.push(url);
    const offset = Number(new URL(url).searchParams.get("offset") ?? 0);
    const rows = [...list()].sort((a, b) => Number(b.id) - Number(a.id));
    return new Response(
      JSON.stringify(rows.slice(offset, offset + CLARIFY_PAGE)),
    );
  };
  return { asked, fetcher };
}

const clock = (startSec: number) => {
  let ms = startSec * 1000;
  return {
    nowSec: () => Math.floor(ms / 1000),
    nowMs: () => {
      ms += 100;
      return ms;
    },
  };
};

// marketId 是 gamma 的数字 id(写进 gamma_id);market_id 是本站字典的 id,和它不是一回事,这里故意给个别的数。
function latest(db: DB, n: number, marketId: number, seenAt = NOW) {
  db.prepare(
    `INSERT OR REPLACE INTO market_latest (condition_id, market_id, gamma_id, rank, seen_at, slug, title, event_slug)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    cid(n),
    900_000 + n,
    marketId,
    n,
    seenAt,
    `m-${n}`,
    `Market ${n}`,
    `ev-${n}`,
  );
}

describe("parseClarifications", () => {
  it("keeps good rows, skips bad ones and empty text, normalises fields", () => {
    const rows = parseClarifications([
      raw(3, {
        state: " SUCCESS ",
        content: "  line one\r\n\r\n\r\n\r\nline\u0007two  ",
      }),
      { id: "x" },
      raw(2, { content: "   " }),
      raw(1, {
        marketId: null,
        txTimestamp: "not a date",
        showInFrontend: "yes",
      }),
    ]);
    expect(rows).not.toBeNull();
    expect(rows!.map((r) => r.id)).toEqual([3, 1]);
    expect(rows![0].state).toBe("success");
    expect(rows![0].content).toBe("line one\n\nline two");
    expect(rows![0].txAt).toBe(NOW - 3000);
    expect(rows![1].marketId).toBeNull();
    expect(rows![1].txAt).toBeNull();
    expect(rows![1].showInFrontend).toBeNull();
    expect(parseClarifications({ data: [] })).toBeNull();
  });

  it("caps the stored text", () => {
    expect(cleanContent("a".repeat(5000))).toHaveLength(4000);
  });

  it("asks for the newest first", () => {
    const u = new URL(clarificationsUrl(200));
    expect(u.host).toBe("gamma-api.polymarket.com");
    expect(u.pathname).toBe("/market-clarifications");
    expect(Object.fromEntries(u.searchParams)).toEqual({
      limit: "100",
      offset: "200",
      order: "id",
      ascending: "false",
    });
  });

  it("counts success or missing state as visible unless hidden", () => {
    expect(isVisible({ state: "success", showInFrontend: true })).toBe(true);
    expect(isVisible({ state: null, showInFrontend: null })).toBe(true);
    expect(isVisible({ state: "pending", showInFrontend: true })).toBe(false);
    expect(isVisible({ state: "failed", showInFrontend: null })).toBe(false);
    expect(isVisible({ state: "success", showInFrontend: false })).toBe(false);
  });
});

describe("runClarifyPass", () => {
  let dir: string;
  let db: DB;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "clarify-"));
    db = openDb(join(dir, "t.sqlite"));
  });
  afterEach(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("primes on the first run, then marks only newer ids as fresh", async () => {
    let list = [raw(5), raw(6), raw(7)];
    const up = upstream(() => list);
    const lookup = vi.fn(async () => new Map<number, string>());
    latest(db, 5, 505);
    const first = await runClarifyPass(db, {
      ...clock(NOW),
      fetcher: up.fetcher,
      lookup,
    });
    expect(first).toMatchObject({
      pages: 1,
      read: 3,
      added: 3,
      fresh: 0,
      primed: true,
      mapped: 1,
      lookedUp: 2,
      error: null,
      lastOkAt: NOW,
    });
    expect(readFreshClarifications(db, 0, NOW + 10)).toEqual([]);
    expect(readMarketClarifications(db, cid(5))).toHaveLength(1);

    // 第二轮:一条新的(id 比库里最大的大)、一条晚补的旧 id(比最大的小,没存过)。
    list = [raw(2), ...list, raw(8)];
    const second = await runClarifyPass(db, {
      ...clock(NOW + 600),
      fetcher: up.fetcher,
      lookup,
    });
    expect(second).toMatchObject({ added: 2, fresh: 1, primed: false });
    // 8 号的市场还没对上,先不出事件。
    expect(readFreshClarifications(db, NOW + 1, NOW + 700)).toEqual([]);
    latest(db, 8, 508);
    await runClarifyPass(db, {
      ...clock(NOW + 1200),
      fetcher: up.fetcher,
      lookup,
    });
    const later = readFreshClarifications(db, NOW + 1, NOW + 1300);
    expect(later.map((c) => [c.id, c.conditionId, c.visibleAt])).toEqual([
      [8, cid(8), NOW + 600],
    ]);
    expect(readClarifyRun(db)?.startedAt).toBe(NOW + 1200);
  });

  it("maps through gamma_id, never through the dictionary id", async () => {
    const up = upstream(() => [raw(3), raw(4)]);
    const lookup = vi.fn(async () => new Map<number, string>());
    // 3 号说明指着 gamma 市场 503:字典 id 恰好是 503 的市场(gamma id 是 777)不是它。
    db.prepare(
      `INSERT INTO market_latest (condition_id, market_id, gamma_id, rank, seen_at, slug, title, event_slug)
       VALUES (?, 503, 777, 1, ?, 'wrong', 'Wrong market', 'ev-wrong')`,
    ).run(cid(30), NOW);
    latest(db, 4, 504);
    const r = await runClarifyPass(db, {
      ...clock(NOW),
      fetcher: up.fetcher,
      lookup,
    });
    expect(r.mapped).toBe(1);
    expect(readMarketClarifications(db, cid(30))).toEqual([]);
    expect(readMarketClarifications(db, cid(4))).toHaveLength(1);
    expect(lookup).toHaveBeenCalledWith([503], expect.any(Map));
  });

  it("stops paging at a page with nothing new", async () => {
    const list = Array.from({ length: 250 }, (_, i) => raw(i + 1));
    const up = upstream(() => list);
    const deps = { fetcher: up.fetcher, lookup: async () => new Map() };
    const first = await runClarifyPass(db, { ...clock(NOW), ...deps });
    expect(first.pages).toBe(3);
    expect(first.added).toBe(250);
    up.asked.length = 0;
    const second = await runClarifyPass(db, { ...clock(NOW + 600), ...deps });
    expect(second.pages).toBe(1);
    expect(up.asked).toHaveLength(1);
  });

  it("records when a pending note becomes visible, and content edits", async () => {
    let list = [raw(1)];
    const up = upstream(() => list);
    const deps = { fetcher: up.fetcher, lookup: async () => new Map() };
    latest(db, 1, 501);
    latest(db, 2, 502);
    await runClarifyPass(db, { ...clock(NOW), ...deps });
    list = [raw(1), raw(2, { state: "pending" })];
    await runClarifyPass(db, { ...clock(NOW + 600), ...deps });
    expect(readMarketClarifications(db, cid(2))).toEqual([]);
    list = [raw(1, { content: "Edited." }), raw(2, { state: "success" })];
    const r = await runClarifyPass(db, { ...clock(NOW + 1200), ...deps });
    expect(r.updated).toBe(2);
    expect(readMarketClarifications(db, cid(1))[0].content).toBe("Edited.");
    expect(readFreshClarifications(db, NOW + 1, NOW + 1300)).toMatchObject([
      { id: 2, visibleAt: NOW + 1200 },
    ]);
  });

  it("maps unmatched markets through the id lookup; after three tries asks every 6 hours", async () => {
    const up = upstream(() => [raw(1), raw(2)]);
    const lookup = vi.fn(async (ids: number[]) => {
      const m = new Map<number, string>();
      if (ids.includes(501)) m.set(501, cid(11));
      return m;
    });
    await runClarifyPass(db, { ...clock(NOW), fetcher: up.fetcher, lookup });
    // 市场 id 和说明上写的事件 id 一起交给查找(按市场 id 查不到的再按事件找)。
    expect(lookup).toHaveBeenLastCalledWith(
      [502, 501],
      new Map([
        [502, 900],
        [501, 900],
      ]),
    );
    expect(readMarketClarifications(db, cid(11))).toHaveLength(1);
    await runClarifyPass(db, {
      ...clock(NOW + 600),
      fetcher: up.fetcher,
      lookup,
    });
    await runClarifyPass(db, {
      ...clock(NOW + 1200),
      fetcher: up.fetcher,
      lookup,
    });
    expect(lookup).toHaveBeenCalledTimes(3);
    await runClarifyPass(db, {
      ...clock(NOW + 1800),
      fetcher: up.fetcher,
      lookup,
    });
    expect(lookup).toHaveBeenCalledTimes(3);
    // 上一次问是 NOW + 1200:满 6 小时再问一次,只问还对不上的那个。
    await runClarifyPass(db, {
      ...clock(NOW + 1200 + 6 * 3600 - 600),
      fetcher: up.fetcher,
      lookup,
    });
    expect(lookup).toHaveBeenCalledTimes(3);
    await runClarifyPass(db, {
      ...clock(NOW + 1200 + 6 * 3600),
      fetcher: up.fetcher,
      lookup,
    });
    expect(lookup).toHaveBeenCalledTimes(4);
    expect(lookup.mock.calls[3][0]).toEqual([502]);
    // 第一次看到满 7 天以后不再问。
    await runClarifyPass(db, {
      ...clock(NOW + 7 * 86_400 + 60),
      fetcher: up.fetcher,
      lookup,
    });
    expect(lookup).toHaveBeenCalledTimes(4);
  });

  it("keeps the last good reading when the upstream fails, and prunes old rows", async () => {
    const ok = upstream(() => [raw(1)]);
    await runClarifyPass(db, {
      ...clock(NOW),
      fetcher: ok.fetcher,
      lookup: async () => new Map(),
    });
    const bad = await runClarifyPass(db, {
      ...clock(NOW + 600),
      fetcher: async () => new Response("no", { status: 503 }),
      lookup: async () => new Map(),
    });
    expect(bad.pages).toBe(0);
    expect(bad.lastOkAt).toBe(NOW);
    expect(bad.error).toBe("page 1: HTTP 503");
    expect(clarifyNeedsWarn(bad)).toBe(true);
    expect(clarifyLogLine(bad)).toContain("page 1: HTTP 503");
    const later = NOW + (CLARIFY_KEEP_DAYS + 1) * 86_400;
    const pruned = await runClarifyPass(db, {
      ...clock(later),
      fetcher: async () => new Response("[]"),
      lookup: async () => new Map(),
    });
    expect(pruned.pruned).toBe(1);
    expect(
      db.prepare("SELECT value FROM config WHERE key = ?").get(CLARIFY_RUN_KEY),
    ).toBeTruthy();
  });
});

describe("clarification personal events", () => {
  let dir: string;
  let db: DB;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "clarify-ev-"));
    db = openDb(join(dir, "t.sqlite"));
    vi.stubEnv("PUBLIC_URL", "https://whale.example");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  function note(id: number, n: number, visibleAt: number, primed = 0) {
    db.prepare(
      `INSERT INTO market_clarifications (id, market_id, condition_id, content, state, created_at, tx_at, first_seen_at, visible_at, primed, updated_at)
       VALUES (?, ?, ?, ?, 'success', ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      500 + n,
      cid(n),
      `Note ${id}.\nSecond paragraph.`,
      visibleAt - 600,
      visibleAt - 300,
      visibleAt,
      visibleAt,
      primed,
      visibleAt,
    );
  }

  it("pushes fresh notes on markets the site follows, not on others", () => {
    latest(db, 1, 501, NOW - 60); // 在快照里
    latest(db, 2, 502, NOW - 7200); // 快照里很久没见到
    latest(db, 3, 503, NOW - 7200); // 有规则点了名
    db.prepare(
      "INSERT INTO watch_rules (owner_user_id, definition, active, created_at, starts_at) VALUES (1, ?, 1, ?, ?)",
    ).run(JSON.stringify({ conditionId: cid(3).toUpperCase() }), NOW, NOW);
    note(1, 1, NOW - 30);
    note(2, 2, NOW - 30);
    note(3, 3, NOW - 30);
    note(4, 1, NOW - 30, 1); // 铺底的不推
    const events = listPersonalEvents(db, NOW - 300, NOW).filter(
      (e) => e.kind === "clarification",
    );
    expect(events.map((e) => e.eventKey)).toEqual([
      "clarification:1",
      "clarification:3",
    ]);
    const e = events[0];
    expect(e.conditionId).toBe(cid(1));
    expect(e.title).toBe("Market 1");
    expect(e.usd).toBeNull();
    expect(e.url).toBe(`https://whale.example/market/${cid(1)}`);
    expect(e.content).toContain("【结算说明 · 研究读数，不是信号】");
    expect(e.content).toContain("Note 1.\nSecond paragraph.");
    expect(e.content).toContain("本站只是转述");
  });
});

describe("lookupMarketIds", () => {
  it("falls back to the events a note names when /markets has no row for the id", async () => {
    const { lookupMarketIds } = await import("./clarifications");
    const calls: string[] = [];
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const u = new URL(String(input));
      calls.push(`${u.pathname}?${u.searchParams.toString()}`);
      if (u.pathname.endsWith("/events/keyset")) {
        const open = u.searchParams.get("closed") !== "true";
        return Response.json({
          events: open
            ? [
                {
                  id: 900,
                  markets: [
                    {
                      id: 701,
                      conditionId: cid(21).toUpperCase().replace("0X", "0x"),
                    },
                    { id: 799, conditionId: cid(29) },
                  ],
                },
              ]
            : [],
        });
      }
      // /markets/keyset: nothing for these ids, open or closed
      return Response.json({ markets: [] });
    });
    vi.stubGlobal("fetch", fetchMock);
    try {
      const out = await lookupMarketIds(
        [701, 702],
        new Map([
          [701, 900],
          [702, 901],
        ]),
      );
      expect([...out]).toEqual([[701, cid(21)]]);
      expect(calls.filter((c) => c.startsWith("/events/keyset"))).toHaveLength(
        2,
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

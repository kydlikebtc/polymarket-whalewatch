import { afterEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "./db";
import { recordStrategySignal } from "./strategySignals";
import type { ResolutionBatch, ResolutionState } from "./resolutions";
import {
  CROSSCHECK_RULES,
  CROSSCHECK_RUN_KEY,
  buildCrosscheckReport,
  fetchTokensForCondition,
  isFinal,
  loadCrosscheckReport,
  loadCrosscheckRows,
  loadLocalMarkets,
  parseTokenRows,
  pickDue,
  readCrosscheckRun,
  runSettlementCrosscheck,
  tokenVerdict,
  verdictFromOutcomePrice,
  verdictFromPair,
  type CrosscheckRow,
  type LocalMarket,
  type TokenRow,
} from "./settlementCrosscheck";

// 结算口径并排核对(第二轮 U16):本站按 gamma 结的结果,和 /v2/resolutions、/v2/tokens
// 逐个市场比。只出报告,不写结算和战绩。

afterEach(() => {
  vi.unstubAllGlobals();
});

const NOW = 1_800_000_000;
const cid = (n: number) =>
  `0x${n.toString(16).padStart(64, "0").replace(/^0/, "a")}`;
const C1 = cid(1);
const C2 = cid(2);
const C3 = cid(3);
const C4 = cid(4);
const C5 = cid(5);

const strategyId = (db: DB): number =>
  (
    db
      .prepare("SELECT id FROM follow_strategies ORDER BY id LIMIT 1")
      .get() as {
      id: number;
    }
  ).id;

let seq = 0;
function seedSignal(
  db: DB,
  o: {
    cid: string;
    outcomeIndex?: number | null;
    published?: boolean;
    settled?: { ts: number; exit: number };
    title?: string;
  },
): number {
  seq++;
  const id = recordStrategySignal(db, {
    strategyId: strategyId(db),
    positionId: null,
    conditionId: o.cid,
    outcome: `O${seq}`,
    outcomeIndex: o.outcomeIndex ?? 0,
    asset: "tok",
    title: o.title ?? `T-${o.cid.slice(0, 8)}`,
    slug: "s",
    eventSlug: "e",
    formationTs: NOW - 86_400,
    referencePrice: 0.6,
    walletCount: 1,
    totalNetUsd: 50_000,
    entryPrice: 0.6,
    sizeUsd: 500,
    emittedAt: NOW - 86_000,
  });
  if (id == null) throw new Error("seed 冲突");
  // 老行的 outcome_index 可能是空的(入口类型不允许,只能直接改表)。
  if (o.outcomeIndex === null) {
    db.prepare(
      "UPDATE strategy_signals SET outcome_index = NULL WHERE id = ?",
    ).run(id);
  }
  if (o.published !== false) {
    db.prepare(
      "INSERT INTO signal_deliveries (signal_id, event, channel, delivered_at, status) VALUES (?, 'entry', 'tg_paid', ?, 'sent')",
    ).run(id, NOW - 85_000);
  }
  if (o.settled) {
    db.prepare(
      "UPDATE strategy_signals SET settled = 1, settled_ts = ?, exit_price = ?, won = 1, realized_pnl = 1 WHERE id = ?",
    ).run(o.settled.ts, o.settled.exit, id);
  }
  return id;
}

function seedAlert(
  db: DB,
  o: {
    cid: string;
    outcomeIndex: number;
    resolved?: boolean;
    price?: number | null;
    title?: string;
  },
): number {
  const info = db
    .prepare(
      "INSERT INTO alerts (type, dedup_key, payload, created_at) VALUES ('whale', ?, ?, ?)",
    )
    .run(
      `k${++seq}`,
      JSON.stringify({
        conditionId: o.cid,
        outcomeIndex: o.outcomeIndex,
        outcome: o.outcomeIndex === 0 ? "Yes" : "No",
        title: o.title ?? "Alert market",
      }),
      NOW - 50_000,
    );
  const id = Number(info.lastInsertRowid);
  db.prepare(
    "INSERT INTO alert_outcomes (alert_id, resolved, resolution_price, checked_at) VALUES (?, ?, ?, ?)",
  ).run(id, o.resolved === false ? 0 : 1, o.price ?? null, NOW - 40_000);
  return id;
}

function market(
  o: Partial<LocalMarket> & { conditionId: string },
): LocalMarket {
  return {
    title: null,
    labels: [null, null],
    verdicts: [],
    unreadable: 0,
    settledSignals: 0,
    publishedSettled: 0,
    openSignals: 0,
    publishedOpen: 0,
    settledAlerts: 0,
    firstSettledTs: null,
    recency: 0,
    ...o,
  };
}

function row(
  o: Partial<CrosscheckRow> & { conditionId: string },
): CrosscheckRow {
  return {
    resPhase: "resolved",
    resStatus: "resolved",
    resVerdict: "0",
    resResolvedAt: NOW - 10_000,
    resContested: false,
    tokState: "resolved",
    tokVerdict: "0",
    tokPrice0: 1,
    tokPrice1: 0,
    tokOutcome0: null,
    tokOutcome1: null,
    attempts: 1,
    checkedAt: NOW - 100,
    error: null,
    ...o,
  };
}

function state(
  conditionId: string,
  o: Partial<ResolutionState> = {},
): ResolutionState {
  return {
    conditionId,
    status: "resolved",
    phase: "resolved",
    verdict: { kind: "outcome", index: 0 },
    contested: false,
    extendedReview: false,
    expectedAt: null,
    updatedAt: NOW - 10_000,
    resolvedAt: NOW - 10_000,
    wasArbitrated: false,
    ...o,
  };
}

const tokenPair = (
  p0: number | string | null,
  p1: number | string | null,
  o: Partial<TokenRow> = {},
): TokenRow[] => [
  {
    condition_id: C1,
    module: "v1_ctf",
    outcome_index: 0,
    outcome: "Yes",
    resolved: true,
    final_price: p0,
    ...o,
  },
  {
    condition_id: C1,
    module: "v1_ctf",
    outcome_index: 1,
    outcome: "No",
    resolved: true,
    final_price: p1,
    ...o,
  },
];

describe("verdictFromOutcomePrice / verdictFromPair", () => {
  it("一个结果的结算价 → 整个市场的结果;读不出就是 other", () => {
    expect(verdictFromOutcomePrice(0, 1)).toBe("0");
    expect(verdictFromOutcomePrice(0, 0)).toBe("1");
    expect(verdictFromOutcomePrice(1, 1)).toBe("1");
    expect(verdictFromOutcomePrice(1, 0.004)).toBe("0");
    expect(verdictFromOutcomePrice(1, 0.5)).toBe("split");
    expect(verdictFromOutcomePrice(0, 0.37)).toBe("other");
    expect(verdictFromOutcomePrice(null, 1)).toBe("other");
    expect(verdictFromOutcomePrice(2, 1)).toBe("other");
    expect(verdictFromOutcomePrice(0, null)).toBe("other");
    expect(verdictFromOutcomePrice(0, Number.NaN)).toBe("other");
  });

  it("两个结果各自的结算价 → 市场的结果", () => {
    expect(verdictFromPair(1, 0)).toBe("0");
    expect(verdictFromPair(0, 1)).toBe("1");
    expect(verdictFromPair(0.5, 0.5)).toBe("split");
    expect(verdictFromPair(1, 1)).toBe("other");
    expect(verdictFromPair(0.7, 0.3)).toBe("other");
    expect(verdictFromPair(null, 1)).toBe("other");
  });
});

describe("loadLocalMarkets", () => {
  it("已结算的信号和告警都算;公开与否按 /record 同一条判据;没结的信号单独数", () => {
    const db = openDb(":memory:");
    seedSignal(db, { cid: C1, settled: { ts: NOW - 5_000, exit: 1 } });
    seedSignal(db, {
      cid: C1,
      published: false,
      settled: { ts: NOW - 4_000, exit: 1 },
    });
    seedSignal(db, { cid: C2 });
    seedSignal(db, { cid: C2, published: false });
    // 结果 1 的告警结算价 0 → 结果 0 赢;三条聚成一行。
    seedAlert(db, { cid: C3, outcomeIndex: 1, price: 0 });
    seedAlert(db, { cid: C3, outcomeIndex: 1, price: 0 });
    seedAlert(db, { cid: C3, outcomeIndex: 0, price: 1 });
    // 没结算的告警不算。
    seedAlert(db, { cid: C4, outcomeIndex: 0, resolved: false });
    // payload 坏了的告警跳过,不让整条查询报错。
    const bad = seedAlert(db, { cid: C4, outcomeIndex: 0, price: 1 });
    db.prepare("UPDATE alerts SET payload = '{oops' WHERE id = ?").run(bad);

    const m = loadLocalMarkets(db);
    expect([...m.keys()].sort()).toEqual([C1, C2, C3]);
    const a = m.get(C1)!;
    expect(a.verdicts).toEqual(["0"]);
    expect(a.settledSignals).toBe(2);
    expect(a.publishedSettled).toBe(1);
    expect(a.firstSettledTs).toBe(NOW - 5_000);
    expect(a.recency).toBe(NOW - 4_000);
    const b = m.get(C2)!;
    expect(b.verdicts).toEqual([]);
    expect(b.openSignals).toBe(2);
    expect(b.publishedOpen).toBe(1);
    const c = m.get(C3)!;
    expect(c.verdicts).toEqual(["0"]);
    expect(c.settledAlerts).toBe(3);
    expect(c.firstSettledTs).toBeNull();
    expect(c.title).toBe("Alert market");
    // 结果名从本站记录里捡:信号的 outcome、告警 payload 的 outcome。
    expect(c.labels).toEqual(["Yes", "No"]);
    expect(a.labels[0]).toMatch(/^O\d+$/);
    expect(a.labels[1]).toBeNull();
  });

  it("本站自己前后不一的、读不出的分开记;大写 id 归一,组合盘和坏 id 不在范围里", () => {
    const db = openDb(":memory:");
    seedSignal(db, {
      cid: C1.toUpperCase().replace("0X", "0x"),
      settled: { ts: NOW, exit: 1 },
    });
    seedAlert(db, { cid: C1, outcomeIndex: 0, price: 0 });
    seedSignal(db, { cid: C2, settled: { ts: NOW, exit: 0.37 } });
    seedSignal(db, {
      cid: C5,
      outcomeIndex: null,
      settled: { ts: NOW, exit: 1 },
    });
    seedSignal(db, { cid: C5, settled: { ts: NOW, exit: 0 }, outcomeIndex: 1 });
    seedSignal(db, {
      cid: `0x03f2a12b${"1".repeat(28)}${"0".repeat(28)}`,
      settled: { ts: NOW, exit: 1 },
    });
    seedSignal(db, { cid: "c1", settled: { ts: NOW, exit: 1 } });

    const m = loadLocalMarkets(db);
    expect([...m.keys()].sort()).toEqual([C1, C2, C5]);
    expect(m.get(C1)!.verdicts.sort()).toEqual(["0", "1"]);
    expect(m.get(C2)!.verdicts).toEqual([]);
    expect(m.get(C2)!.unreadable).toBe(1);
    // 一条读不出、一条读得出:按读得出的那条算,读不出的记个数。
    expect(m.get(C5)!.verdicts).toEqual(["0"]);
    expect(m.get(C5)!.unreadable).toBe(1);
  });
});

describe("isFinal / pickDue", () => {
  it("两边都结算了才到头;本站已结、上游查不到的问满 4 次也到头;本站没结的查不到一直问", () => {
    expect(isFinal(row({ conditionId: C1 }))).toBe(true);
    expect(isFinal(row({ conditionId: C1, tokState: "unresolved" }))).toBe(
      false,
    );
    expect(isFinal(row({ conditionId: C1, error: "tokens" }))).toBe(false);
    const missing = row({
      conditionId: C1,
      resPhase: "missing",
      tokState: "missing",
      attempts: CROSSCHECK_RULES.missingAttempts,
    });
    expect(isFinal(missing)).toBe(true);
    expect(isFinal({ ...missing, attempts: 3 })).toBe(false);
    expect(isFinal(missing, false)).toBe(false);
  });

  it("没问过的在前(有已公开没结算信号的 → 有信号的 → 只有告警的),同档新的在前;到头的、没到点的跳过", () => {
    const markets = new Map<string, LocalMarket>(
      [
        market({
          conditionId: C1,
          settledAlerts: 2,
          verdicts: ["0"],
          recency: 50,
        }),
        market({
          conditionId: C2,
          settledSignals: 1,
          verdicts: ["0"],
          recency: 100,
        }),
        market({
          conditionId: C3,
          settledSignals: 1,
          verdicts: ["1"],
          recency: 200,
        }),
        market({ conditionId: C4, openSignals: 1, publishedOpen: 1 }),
        market({
          conditionId: C5,
          settledSignals: 1,
          verdicts: ["0"],
          recency: 300,
        }),
      ].map((m) => [m.conditionId, m]),
    );
    const rows = new Map<string, CrosscheckRow>([
      // C5 已经到头:不再问。
      [C5, row({ conditionId: C5 })],
    ]);
    expect(pickDue(markets, rows, NOW)).toEqual([C4, C3, C2, C1]);
    expect(pickDue(markets, rows, NOW, 2)).toEqual([C4, C3]);

    // C3 没结,刚问过 → 跳过;6 小时后回来,排在没问过的后面。
    rows.set(
      C3,
      row({ conditionId: C3, tokState: "unresolved", checkedAt: NOW - 60 }),
    );
    expect(pickDue(markets, rows, NOW)).toEqual([C4, C2, C1]);
    expect(pickDue(markets, rows, NOW + CROSSCHECK_RULES.recheckSec)).toEqual([
      C4,
      C2,
      C1,
      C3,
    ]);
    // 查询失败的 1 小时后就重试。
    rows.set(
      C2,
      row({ conditionId: C2, error: "tokens", checkedAt: NOW - 60 }),
    );
    expect(pickDue(markets, rows, NOW)).toEqual([C4, C1]);
    expect(pickDue(markets, rows, NOW + CROSSCHECK_RULES.retrySec)).toEqual([
      C4,
      C1,
      C2,
    ]);
  });
});

describe("parseTokenRows / tokenVerdict", () => {
  it("按小写 condition 分组,坏行跳过,坏 body 是空表", () => {
    const m = parseTokenRows({
      data: [
        {
          condition_id: C1.toUpperCase().replace("0X", "0x"),
          outcome_index: 0,
          resolved: true,
          final_price: 1,
        },
        {
          condition_id: C1,
          outcome_index: 1,
          resolved: true,
          final_price: "0",
        },
        { outcome_index: 0 },
        null,
      ],
    });
    expect([...m.keys()]).toEqual([C1]);
    expect(m.get(C1)).toHaveLength(2);
    for (const body of [null, [], "x", { data: "x" }, {}]) {
      expect(parseTokenRows(body).size).toBe(0);
    }
  });

  it("优先看 CLOB 那一对;价格可以是字符串;两边都 resolved 且有价才算结了", () => {
    expect(tokenVerdict(tokenPair(1, 0))).toEqual({
      state: "resolved",
      verdict: "0",
      p0: 1,
      p1: 0,
      names: ["Yes", "No"],
    });
    expect(tokenVerdict(tokenPair("0", "1")).verdict).toBe("1");
    expect(tokenVerdict(tokenPair(0.5, 0.5)).verdict).toBe("split");
    // 同一个 condition 下另一对 binary 模块的价格不同:只看 v1_ctf。
    const both = [...tokenPair(1, 0), ...tokenPair(0, 1, { module: "binary" })];
    expect(tokenVerdict(both).verdict).toBe("0");
    // 没有 v1_ctf 才看别的模块。
    expect(tokenVerdict(tokenPair(0, 1, { module: "binary" })).verdict).toBe(
      "1",
    );
    // 没结也带上结果名。
    expect(
      tokenVerdict(tokenPair(null, null, { resolved: false })),
    ).toMatchObject({ state: "unresolved", names: ["Yes", "No"] });
    // resolved 了价格还没到(文档说可能晚一分钟):按没结算算。
    expect(tokenVerdict(tokenPair(1, null)).state).toBe("unresolved");
    expect(tokenVerdict(tokenPair(1, 0).slice(0, 1)).state).toBe("missing");
    expect(tokenVerdict([])).toMatchObject({
      state: "missing",
      names: [null, null],
    });
    expect(tokenVerdict(undefined).state).toBe("missing");
  });
});

describe("fetchTokensForCondition", () => {
  it("一个 condition 一次请求,小写;上游非 2xx 抛错;查不到是空数组", async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        calls.push(url);
        return new Response(JSON.stringify({ data: tokenPair(1, 0) }), {
          status: 200,
        });
      }),
    );
    const rows = await fetchTokensForCondition(
      C1.toUpperCase().replace("0X", "0x"),
    );
    expect(rows).toHaveLength(2);
    expect(calls).toEqual([
      `https://data-api.polymarket.com/v2/tokens?condition=${C1}`,
    ]);

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response('{"data":[]}', { status: 200 })),
    );
    expect(await fetchTokensForCondition(C1)).toEqual([]);

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("bad", { status: 400 })),
    );
    await expect(fetchTokensForCondition(C1)).rejects.toThrow(
      "fetchTokens 400",
    );
  });
});

describe("runSettlementCrosscheck", () => {
  it("问到的写进表,一轮的情况存进 config;一边失败只记错、留着上一次的读数", async () => {
    const db = openDb(":memory:");
    seedSignal(db, { cid: C1, settled: { ts: NOW - 5_000, exit: 1 } });
    seedSignal(db, { cid: C2, settled: { ts: NOW - 4_000, exit: 0 } });
    seedSignal(db, { cid: C3 });

    const resolve = vi.fn(
      async (ids: string[]): Promise<ResolutionBatch> => ({
        states: new Map(
          ids
            .filter((c) => c !== C3)
            .map((c) => [
              c,
              c === C2
                ? state(c, { verdict: { kind: "outcome", index: 1 } })
                : state(c),
            ]),
        ),
        failed: ids.filter((c) => c === C3),
      }),
    );
    const tokens = vi.fn(async (c: string): Promise<TokenRow[]> => {
      if (c === C2) throw new Error("fetchTokens 503");
      return c === C3 ? [] : tokenPair(1, 0);
    });

    const run = await runSettlementCrosscheck(db, {
      nowSec: NOW,
      resolve,
      tokens,
    });
    expect(run).toMatchObject({
      population: 3,
      due: 3,
      checked: 3,
      failed: 2,
    });
    expect(run.firstError).toContain("fetchTokens 503");
    expect(readCrosscheckRun(db)).toEqual(run);

    const rows = loadCrosscheckRows(db);
    expect(rows.get(C1)).toMatchObject({
      resPhase: "resolved",
      resVerdict: "0",
      tokState: "resolved",
      tokVerdict: "0",
      tokPrice0: 1,
      tokPrice1: 0,
      tokOutcome0: "Yes",
      tokOutcome1: "No",
      attempts: 1,
      checkedAt: NOW,
      error: null,
    });
    expect(rows.get(C2)).toMatchObject({
      resVerdict: "1",
      tokState: null,
      error: "tokens",
    });
    expect(rows.get(C3)).toMatchObject({
      resPhase: null,
      tokState: "missing",
      error: "resolutions",
    });

    // 一小时后:C1 到头不再问;C2 的 tokens 这次问到了,resolutions 失败 → 留着上次的。
    resolve.mockImplementation(async (ids) => ({
      states: new Map(),
      failed: ids,
    }));
    tokens.mockImplementation(async () => tokenPair(0, 1));
    const later = NOW + CROSSCHECK_RULES.retrySec;
    const run2 = await runSettlementCrosscheck(db, {
      nowSec: later,
      resolve,
      tokens,
    });
    expect(run2).toMatchObject({ due: 2, checked: 2, failed: 2 });
    expect(run2.firstError).toBe("resolutions: lookup failed");
    // 还有已公开没结算信号的 C3 排在前面。
    expect(resolve).toHaveBeenLastCalledWith([C3, C2]);
    const rows2 = loadCrosscheckRows(db);
    expect(rows2.get(C2)).toMatchObject({
      resPhase: "resolved",
      resVerdict: "1",
      tokState: "resolved",
      tokVerdict: "1",
      attempts: 2,
      checkedAt: later,
      error: "resolutions",
    });
    expect(rows2.get(C1)?.checkedAt).toBe(NOW);
  });

  it("整批 resolutions 抛错:每个市场按 resolutions 失败记;每轮有上限,due 数全部到点的", async () => {
    const db = openDb(":memory:");
    seedSignal(db, { cid: C1, settled: { ts: NOW - 5_000, exit: 1 } });
    seedSignal(db, { cid: C2, settled: { ts: NOW - 4_000, exit: 1 } });
    const run = await runSettlementCrosscheck(db, {
      nowSec: NOW,
      perRound: 1,
      resolve: async () => {
        throw new Error("boom");
      },
      tokens: async () => tokenPair(1, 0),
    });
    expect(run).toMatchObject({ due: 2, checked: 1, failed: 1 });
    expect(run.firstError).toBe("resolutions: boom");
    const rows = loadCrosscheckRows(db);
    expect([...rows.keys()]).toEqual([C2]);
    expect(rows.get(C2)).toMatchObject({
      error: "resolutions",
      tokState: "resolved",
    });
  });

  it("没有到点的市场:不打上游,也记一轮", async () => {
    const db = openDb(":memory:");
    const resolve = vi.fn();
    const tokens = vi.fn();
    const run = await runSettlementCrosscheck(db, {
      nowSec: NOW,
      resolve,
      tokens,
    });
    expect(run).toMatchObject({ population: 0, due: 0, checked: 0, failed: 0 });
    expect(resolve).not.toHaveBeenCalled();
    expect(tokens).not.toHaveBeenCalled();
    expect(
      db
        .prepare("SELECT key FROM config WHERE key = ?")
        .get(CROSSCHECK_RUN_KEY),
    ).toBeTruthy();
  });

  it("config 里的坏 JSON 读成 null", () => {
    const db = openDb(":memory:");
    expect(readCrosscheckRun(db)).toBeNull();
    db.prepare("INSERT INTO config (key, value) VALUES (?, ?)").run(
      CROSSCHECK_RUN_KEY,
      "{oops",
    );
    expect(readCrosscheckRun(db)).toBeNull();
  });
});

describe("buildCrosscheckReport", () => {
  const settledAt = NOW - 9_000;
  const resolvedAt = NOW - 10_000;
  const markets = new Map<string, LocalMarket>(
    [
      // 一致,本站晚 1000 秒。
      market({
        conditionId: C1,
        verdicts: ["0"],
        settledSignals: 2,
        publishedSettled: 2,
        firstSettledTs: settledAt,
      }),
      // tokens 说另一边赢:不一致。
      market({
        conditionId: C2,
        verdicts: ["0"],
        settledSignals: 1,
        publishedSettled: 1,
        firstSettledTs: settledAt,
      }),
      // v2 还在提议中。
      market({ conditionId: C3, verdicts: ["1"], settledAlerts: 4 }),
      // 本站自己前后不一。
      market({ conditionId: C4, verdicts: ["0", "1"], settledSignals: 2 }),
      // 本站还没结,v2 已经结了。
      market({ conditionId: C5, openSignals: 1, publishedOpen: 1 }),
    ].map((m) => [m.conditionId, m]),
  );
  const rows = new Map<string, CrosscheckRow>([
    [C1, row({ conditionId: C1, resResolvedAt: resolvedAt })],
    [
      C2,
      row({
        conditionId: C2,
        resResolvedAt: resolvedAt,
        tokVerdict: "1",
        tokPrice0: 0,
        tokPrice1: 1,
      }),
    ],
    [
      C3,
      row({
        conditionId: C3,
        resPhase: "proposed",
        resStatus: "proposed",
        resVerdict: null,
        resResolvedAt: null,
        tokState: "unresolved",
        tokVerdict: null,
        tokPrice0: null,
        tokPrice1: null,
      }),
    ],
    [C5, row({ conditionId: C5, resResolvedAt: NOW - 7_200 })],
  ]);

  it("按格数、按来源数;列出不一致、没结的、本站自己对不上的、v2 先结的", () => {
    const r = buildCrosscheckReport(markets, rows, null, NOW);
    expect(r.population).toEqual({
      settledMarkets: 4,
      settledSignals: 5,
      publishedSettled: 3,
      settledAlerts: 4,
      openMarkets: 1,
    });
    expect(r.buckets).toMatchObject({
      agree: 1,
      mismatch: 1,
      unresolved: 1,
      local_mixed: 1,
      unchecked: 0,
    });
    expect(r.bySource.resolutions).toMatchObject({ agree: 2, unresolved: 1 });
    expect(r.bySource.tokens).toMatchObject({
      agree: 1,
      differ: 1,
      unresolved: 1,
    });
    expect(r.mismatches.map((l) => l.conditionId)).toEqual([C2]);
    expect(r.mismatches[0]).toMatchObject({
      local: "0",
      res: "agree",
      tok: "differ",
      tokPrices: [0, 1],
    });
    expect(r.unresolved.map((l) => l.conditionId)).toEqual([C3]);
    expect(r.localOdd.map((l) => l.conditionId)).toEqual([C4]);
    expect(r.aheadCount).toBe(1);
    expect(r.aheadOfLocal[0]).toMatchObject({ conditionId: C5, lagSec: 7_200 });
    // 两个 resolutions 一致且有时刻的市场进时间差统计。
    expect(r.lag).toEqual({
      n: 2,
      medianSec: 1_000,
      p90Sec: 1_000,
      maxSec: 1_000,
      localFirst: 0,
      slow: 0,
    });
    expect(r.declarations.length).toBeGreaterThan(3);
  });

  it("没问过的记 unchecked;查不到、读不出、一条都读不出的各有去处", () => {
    const ms = new Map<string, LocalMarket>(
      [
        market({ conditionId: C1, verdicts: ["0"], settledSignals: 1 }),
        market({ conditionId: C2, verdicts: ["0"], settledSignals: 1 }),
        market({ conditionId: C3, verdicts: ["0"], settledSignals: 1 }),
        market({
          conditionId: C4,
          verdicts: [],
          unreadable: 2,
          settledAlerts: 2,
        }),
        market({ conditionId: C5, verdicts: ["split"], settledSignals: 1 }),
      ].map((m) => [m.conditionId, m]),
    );
    const rs = new Map<string, CrosscheckRow>([
      [
        C2,
        row({
          conditionId: C2,
          resPhase: "missing",
          resVerdict: null,
          tokState: "missing",
          tokVerdict: null,
        }),
      ],
      [C3, row({ conditionId: C3, resVerdict: "other" })],
      [
        C5,
        row({
          conditionId: C5,
          resVerdict: "split",
          tokVerdict: "split",
          tokPrice0: 0.5,
          tokPrice1: 0.5,
        }),
      ],
    ]);
    const r = buildCrosscheckReport(ms, rs, null, NOW);
    expect(r.buckets).toMatchObject({
      unchecked: 1,
      missing: 1,
      unreadable: 1,
      local_unreadable: 1,
      agree: 1,
    });
    expect(r.missing.map((l) => l.conditionId).sort()).toEqual([C2, C3].sort());
    expect(r.localOdd[0]).toMatchObject({
      conditionId: C4,
      local: null,
      localUnreadable: 2,
    });
  });

  it("时间差:负数是 gamma 先关了盘,超过 2 小时的算慢;最慢的排前面", () => {
    const ms = new Map<string, LocalMarket>();
    const rs = new Map<string, CrosscheckRow>();
    const lags = [-44, 300, 900, 3_000, 9_000];
    lags.forEach((lag, i) => {
      const c = cid(100 + i);
      ms.set(
        c,
        market({
          conditionId: c,
          verdicts: ["1"],
          settledSignals: 1,
          firstSettledTs: resolvedAt + lag,
        }),
      );
      rs.set(
        c,
        row({
          conditionId: c,
          resVerdict: "1",
          tokVerdict: "1",
          resResolvedAt: resolvedAt,
        }),
      );
    });
    const r = buildCrosscheckReport(ms, rs, null, NOW);
    expect(r.lag).toEqual({
      n: 5,
      medianSec: 900,
      p90Sec: 9_000,
      maxSec: 9_000,
      localFirst: 1,
      slow: 1,
    });
    expect(r.slowest.map((l) => l.lagSec)).toEqual([
      9_000, 3_000, 900, 300, -44,
    ]);
  });

  it("loadCrosscheckReport 读本地表,零上游", async () => {
    const db = openDb(":memory:");
    seedSignal(db, { cid: C1, settled: { ts: NOW - 5_000, exit: 1 } });
    await runSettlementCrosscheck(db, {
      nowSec: NOW,
      resolve: async (ids) => ({
        states: new Map(ids.map((c) => [c, state(c)])),
        failed: [],
      }),
      tokens: async () => tokenPair(1, 0),
    });
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const r = loadCrosscheckReport(db, NOW + 60);
    expect(r.buckets.agree).toBe(1);
    // 本站只见过第一个结果的名字(信号押的那边);另一个用 /v2/tokens 上的补。
    expect(r.slowest[0].labels).toEqual([
      expect.stringMatching(/^O\d+$/),
      "No",
    ]);
    expect(r.run?.checked).toBe(1);
    expect(r.lag.medianSec).toBe(5_000);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

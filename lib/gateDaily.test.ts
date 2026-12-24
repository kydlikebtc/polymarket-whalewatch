import { beforeEach, describe, expect, it, vi } from "vitest";

// 每个编号的结论怎么从读数来：读数模块全换成桩（各自的读数逻辑在它们自己的测试里），这里只测映射、
// 一天一次、「可以开了」只发一次。真库上的整轮计算在 gateDaily.db.test.ts。

const fake = vi.hoisted(() => ({
  gap: null as unknown,
  gateB: null as unknown,
  accum: null as unknown,
  holdings: null as unknown,
  hedge: { checked: 0, tagged: 0, byKind: {} } as unknown,
  hedgeOn: false,
  entity: { clusters: [], fundingRead: 0, fundingFound: 0 } as unknown,
  entityOn: false,
  leads: {
    logged: 0,
    matured: 0,
    passed: 0,
    since: null as number | null,
    checkDays: 30,
  },
  crosscheck: null as unknown,
  markout: null as unknown,
  mm: null as unknown,
  longshots: null as unknown,
  engine: {
    enabled: true,
    push: "off",
    smallOnlyPush: false,
    eventMerge: false,
    mainBasis: "fill",
    buildAccum: false,
  } as Record<string, unknown>,
  tgTargets: [] as unknown[],
  discordRoutes: [] as unknown[],
  webPush: null as unknown,
  throwOn: "" as string,
}));

const maybeThrow = (k: string) => {
  if (fake.throwOn === k) throw new Error(`${k} 坏了`);
};

vi.mock("./orders/gapStats", async (orig) => ({
  ...(await orig<object>()),
  loadGapStatsReport: () => (maybeThrow("gap"), fake.gap),
}));
vi.mock("./orders/recordLayers", async (orig) => ({
  ...(await orig<object>()),
  loadGateB: () => fake.gateB,
}));
vi.mock("./orders/accumEval", async (orig) => ({
  ...(await orig<object>()),
  loadAccumEvalReport: () => (maybeThrow("accum"), fake.accum),
  currentTotal: (r: { groups: unknown[] }) => r.groups[0] ?? null,
}));
vi.mock("./holdingsValidation", async (orig) => ({
  ...(await orig<object>()),
  loadHoldingsValidationReport: () => fake.holdings,
}));
vi.mock("./hedgeLegs", async (orig) => ({
  ...(await orig<object>()),
  sampleHedgeTags: () => fake.hedge,
  getHedgeTagPush: () => fake.hedgeOn,
}));
vi.mock("./sameEntity", async (orig) => ({
  ...(await orig<object>()),
  readEntityClusters: () => fake.entity,
  getEntityPublic: () => fake.entityOn,
}));
vi.mock("./winnerLeads", async (orig) => ({
  ...(await orig<object>()),
  readLeadsSummary: () => fake.leads,
}));
vi.mock("./settlementCrosscheck", async (orig) => ({
  ...(await orig<object>()),
  loadCrosscheckReport: () => fake.crosscheck,
}));
vi.mock("./markoutCrosscheck", async (orig) => ({
  ...(await orig<object>()),
  loadMarkoutReport: () => fake.markout,
}));
vi.mock("./mmInventory", async (orig) => ({
  ...(await orig<object>()),
  mmLeadReport: () => fake.mm,
}));
vi.mock("./freshLongshots", async (orig) => ({
  ...(await orig<object>()),
  freshLongshotReport: () => fake.longshots,
}));
vi.mock("./orders/config", async (orig) => ({
  ...(await orig<object>()),
  getOrderEngineConfig: () => fake.engine,
}));
vi.mock("./tgTargets", async (orig) => ({
  ...(await orig<object>()),
  listTargets: () => fake.tgTargets,
}));
vi.mock("./discordConfig", async (orig) => ({
  ...(await orig<object>()),
  listDiscordRoutes: () => fake.discordRoutes,
}));
vi.mock("./webPush", async (orig) => ({
  ...(await orig<object>()),
  webPushConfig: () => fake.webPush,
}));

const { openDb } = await import("./db");
const {
  GATES,
  computeGates,
  maybeComputeGateDaily,
  maybeGateDaily,
  readGateDaily,
  renderGateSection,
  renderReadyMessage,
  pickNewlyReady,
  GATE_READ_LIMIT_MS,
} = await import("./gateDaily");

const DAY0 = Date.UTC(2026, 11, 17) / 1000;

type V = "pass" | "fail" | "insufficient" | "pending";
function gap(
  reason: "ok" | "empty" | "under-7-days" | "too-many-gaps",
  c1: V,
  c2: V,
  c3: V,
  fullDays = 7,
) {
  return {
    gateA: {
      reason,
      c1: { verdict: c1, gapSec: 120 },
      c2: { verdict: c2, coverage: 0.93 },
      c3: { verdict: c3, ratio: 0.2 },
    },
    coverage: { fullDays, missingShare: reason === "too-many-gaps" ? 0.2 : 0 },
    rules: { days: 7 },
  };
}

function gateB(p: {
  since?: number | null;
  days?: number;
  markets?: number;
  unexplained?: number;
}) {
  const days = p.days ?? 30;
  const markets = p.markets ?? 120;
  const unexplained = p.unexplained ?? 0;
  const daysOk = days >= 30;
  const marketsOk = markets >= 100;
  return {
    since: p.since === undefined ? DAY0 - 40 * 86_400 : p.since,
    days,
    daysOk,
    markets,
    marketsOk,
    wallets: Array.from({ length: 20 }),
    unexplained: Array.from({ length: unexplained }),
    walletsOk: unexplained === 0,
    allOk: daysOk && marketsOk && unexplained === 0,
    rules: { minDays: 30, minMarkets: 100 },
  };
}

function accum(verdict: string, excess: number | null, n = 40) {
  return {
    rules: { minSample: 30, currentVersion: 1 },
    groups: [
      {
        rows: n,
        settled: n,
        excess: {
          verdict,
          excess,
          excessRate: excess == null ? null : excess / n,
          n,
          z: 2.5,
        },
      },
    ],
  };
}

const holdings = (verdict: string, markets = 40) => ({
  primary: {
    key: "settle",
    n: 80,
    markets,
    point: 0.02,
    lo: 0.01,
    hi: 0.03,
    verdict,
  },
  rules: { minMarkets: 30 },
});

function rowOf(id: string) {
  const r = computeGates({ db: null as never, nowSec: DAY0, env: {} }).find(
    (x) => x.id === id,
  );
  if (!r) throw new Error(id);
  return r;
}

beforeEach(() => {
  fake.gap = gap("ok", "pass", "pass", "pass");
  fake.gateB = gateB({});
  fake.accum = accum("beyond", 5);
  fake.holdings = holdings("above");
  fake.hedge = { checked: 300, tagged: 12, byKind: {} };
  fake.hedgeOn = false;
  fake.entity = {
    clusters: [{ strong: true }],
    fundingRead: 10,
    fundingFound: 3,
  };
  fake.entityOn = false;
  fake.leads = {
    logged: 50,
    matured: 30,
    passed: 6,
    since: DAY0 - 60 * 86_400,
    checkDays: 30,
  };
  fake.crosscheck = {
    run: { finishedAt: DAY0 },
    buckets: { agree: 120, mismatch: 0 },
  };
  fake.markout = {
    run: { finishedAt: DAY0 },
    population: { alerts: 500 },
    verdictChangeCount: { alerts: 0, positions: 0 },
  };
  fake.mm = {
    readings: 40,
    markets: 35,
    minMarkets: 30,
    hitRate: 0.55,
    interval: null,
    enough: true,
  };
  fake.longshots = {
    cohorts: {
      fresh: { bets: 100, markets: 25, winRate: 0.1, edge: 0.02, enough: true },
    },
    freshShare: 0.3,
  };
  fake.engine = {
    enabled: true,
    push: "off",
    smallOnlyPush: false,
    eventMerge: false,
    mainBasis: "fill",
    buildAccum: false,
  };
  fake.tgTargets = [];
  fake.discordRoutes = [];
  fake.webPush = null;
  fake.throwOn = "";
});

describe("清单", () => {
  it("28 个开关和决定加一行研究读数，编号唯一", () => {
    expect(GATES).toHaveLength(29);
    expect(GATES.filter((g) => g.kind !== "research")).toHaveLength(28);
    expect(new Set(GATES.map((g) => g.id)).size).toBe(GATES.length);
  });
});

describe("合单推送（闸门 A 第 1、2 条）", () => {
  it("两条都过：可以开；开着时状态是 on", () => {
    expect(rowOf("order_push").verdict).toBe("ready");
    fake.engine.push = "on";
    expect(rowOf("order_push").state).toBe("on");
    fake.engine.enabled = false;
    expect(rowOf("order_push").state).toBe("off");
  });
  it("不满 7 天：再等，天数写出来", () => {
    fake.gap = gap("under-7-days", "pending", "pending", "pending", 4);
    const r = rowOf("order_push");
    expect(r.verdict).toBe("wait");
    expect(r.waitDays).toBe(3);
  });
  it("缺口超过一成：样本不够；一条不过：再等（没有天数）", () => {
    fake.gap = gap("too-many-gaps", "pass", "pass", "pass");
    expect(rowOf("order_push").verdict).toBe("thin");
    fake.gap = gap("ok", "fail", "pass", "pass");
    const r = rowOf("order_push");
    expect(r.verdict).toBe("wait");
    expect(r.waitDays).toBeNull();
  });
  it("没有读数：读不到；样本不够的一条：thin", () => {
    fake.gap = gap("empty", "pending", "pending", "pending", 0);
    expect(rowOf("order_push").verdict).toBe("na");
    fake.gap = gap("ok", "pass", "pending", "pass");
    expect(rowOf("order_push").verdict).toBe("na");
    fake.gap = gap("ok", "insufficient", "pass", "pass");
    expect(rowOf("order_push").verdict).toBe("thin");
  });
});

describe("全小单推送（再加第 3 条）", () => {
  it("三条都过可以开；第 3 条过但前两条没过：再等", () => {
    expect(rowOf("small_only_push").verdict).toBe("ready");
    fake.gap = gap("ok", "fail", "pass", "pass");
    const r = rowOf("small_only_push");
    expect(r.verdict).toBe("wait");
    expect(r.text).toContain("要先过合单推送那两条");
  });
  it("第 3 条不过、样本不够、没读数、不满 7 天", () => {
    fake.gap = gap("ok", "pass", "pass", "fail");
    expect(rowOf("small_only_push").verdict).toBe("wait");
    fake.gap = gap("ok", "pass", "pass", "insufficient");
    expect(rowOf("small_only_push").verdict).toBe("thin");
    fake.gap = gap("empty", "pending", "pending", "pending");
    expect(rowOf("small_only_push").verdict).toBe("na");
    fake.gap = gap("under-7-days", "pending", "pending", "pending", 6);
    expect(rowOf("small_only_push").waitDays).toBe(1);
  });
});

describe("同事件合并", () => {
  it("合单推送开着才可以开", () => {
    expect(rowOf("event_merge").verdict).toBe("wait");
    fake.engine.push = "on";
    expect(rowOf("event_merge").verdict).toBe("ready");
    fake.engine.eventMerge = true;
    expect(rowOf("event_merge").state).toBe("on");
  });
});

describe("主口径（闸门 B）", () => {
  it("三条都过：可以开", () => {
    expect(rowOf("main_basis").verdict).toBe("ready");
  });
  it("天数不够：再等 N 天；市场不够：thin；解释不了：再等；没开始并排：读不到", () => {
    fake.gateB = gateB({ days: 12 });
    expect(rowOf("main_basis")).toMatchObject({
      verdict: "wait",
      waitDays: 18,
    });
    fake.gateB = gateB({ markets: 40 });
    expect(rowOf("main_basis").verdict).toBe("thin");
    fake.gateB = gateB({ unexplained: 2 });
    expect(rowOf("main_basis").verdict).toBe("wait");
    fake.gateB = gateB({ since: null });
    expect(rowOf("main_basis").verdict).toBe("na");
  });
});

describe("拆单累计评估：建仓层（开关）、进战绩（决定）", () => {
  it("有超额：两行都是 ready；建仓层开着是 on，决定没有状态", () => {
    expect(rowOf("build_accum").verdict).toBe("ready");
    expect(rowOf("accum_record")).toMatchObject({
      verdict: "ready",
      state: null,
    });
    fake.engine.buildAccum = true;
    expect(rowOf("build_accum").state).toBe("on");
  });
  it("运气范围内、反向：再等；样本不够、没有：thin；读不到：na", () => {
    fake.accum = accum("within", 1);
    expect(rowOf("build_accum").verdict).toBe("wait");
    fake.accum = accum("beyond", -5);
    expect(rowOf("accum_record").text).toContain("反向");
    fake.accum = accum("insufficient", null, 12);
    expect(rowOf("accum_record").verdict).toBe("thin");
    fake.accum = { rules: { minSample: 30, currentVersion: 1 }, groups: [] };
    expect(rowOf("build_accum").verdict).toBe("thin");
    fake.throwOn = "accum";
    expect(rowOf("build_accum").verdict).toBe("na");
  });
});

describe("要人看的几项", () => {
  it("对冲腿：抽查够 100 笔读数齐了，不够 thin", () => {
    expect(rowOf("hedge_tag").verdict).toBe("ready");
    fake.hedge = { checked: 40, tagged: 1, byKind: {} };
    expect(rowOf("hedge_tag").verdict).toBe("thin");
    fake.hedgeOn = true;
    expect(rowOf("hedge_tag").state).toBe("on");
  });
  it("疑似同一人：有组 ready，没组 thin", () => {
    expect(rowOf("same_entity_public").verdict).toBe("ready");
    fake.entity = { clusters: [], fundingRead: 0, fundingFound: 0 };
    expect(rowOf("same_entity_public").verdict).toBe("thin");
  });
  it("网页推送：没配是读不到，配了是已开", () => {
    expect(rowOf("web_push")).toMatchObject({ verdict: "na", state: "off" });
    fake.webPush = { publicKey: "a", privateKey: "b", subject: "c" };
    expect(rowOf("web_push")).toMatchObject({ verdict: "ready", state: "on" });
  });
  it("全站总览外发：有没暂停的 Telegram 目标或开着的 Discord 路由才算开", () => {
    expect(rowOf("overview_outlets").state).toBe("off");
    fake.tgTargets = [{ kinds: { overview: true }, paused: true }];
    expect(rowOf("overview_outlets").state).toBe("off");
    fake.discordRoutes = [{ kind: "overview", enabled: true }];
    expect(rowOf("overview_outlets").state).toBe("on");
  });
  it("大赢家线索：满期不到 20 个 thin", () => {
    expect(rowOf("winner_leads").verdict).toBe("ready");
    fake.leads = { ...fake.leads, matured: 5 };
    expect(rowOf("winner_leads").verdict).toBe("thin");
  });
  it("价源切换：都没跑过读不到，核对不到 50 个 thin", () => {
    expect(rowOf("price_source").verdict).toBe("ready");
    fake.crosscheck = { run: null, buckets: { agree: 10, mismatch: 0 } };
    expect(rowOf("price_source").verdict).toBe("thin");
    fake.markout = { ...(fake.markout as object), run: null };
    expect(rowOf("price_source").verdict).toBe("na");
  });
});

describe("持仓变成信号", () => {
  it("区间 > 0 ready；含 0、< 0 再等；不够 30 个市场 thin", () => {
    expect(rowOf("holdings_signal").verdict).toBe("ready");
    fake.holdings = holdings("includes");
    expect(rowOf("holdings_signal").verdict).toBe("wait");
    fake.holdings = holdings("below");
    expect(rowOf("holdings_signal").text).toContain("不建议");
    fake.holdings = holdings("insufficient", 12);
    expect(rowOf("holdings_signal").verdict).toBe("thin");
  });
});

describe("出错和超时", () => {
  it("一个读数抛错只影响用它的行，其余照算", () => {
    fake.throwOn = "gap";
    const rows = computeGates({ db: null as never, nowSec: DAY0, env: {} });
    const by = new Map(rows.map((r) => [r.id, r]));
    expect(by.get("order_push")?.verdict).toBe("na");
    expect(by.get("small_only_push")?.text).toContain("gap 坏了");
    expect(by.get("main_basis")?.verdict).toBe("ready");
  });
  it("读得超过 20 秒的那一行作废", () => {
    let t = 0;
    const clock = () => (t += GATE_READ_LIMIT_MS + 1_000);
    const rows = computeGates(
      { db: null as never, nowSec: DAY0, env: {} },
      GATES.slice(0, 1),
      clock,
    );
    expect(rows[0].verdict).toBe("na");
    expect(rows[0].text).toContain("超过 20 秒上限");
  });
});

describe("一天一次、存表、消息", () => {
  it("同一天重跑不重算；消息不超过 Telegram 的 4,096 字", () => {
    const db = openDb(":memory:");
    const run = maybeComputeGateDaily(db, DAY0 + 600, {});
    expect(run?.rows).toHaveLength(29);
    expect(maybeComputeGateDaily(db, DAY0 + 3_600, {})).toBeNull();
    const stored = readGateDaily(db);
    expect(stored?.day).toBe("2026-12-17");
    expect(stored?.rows.map((r) => r.id)).toEqual(GATES.map((g) => g.id));
    const section = renderGateSection(stored);
    expect(section.split("\n")).toHaveLength(30);
    expect(section.length).toBeLessThan(4_096);
    expect(section).toContain("合单推送：可以开");
    expect(section).toContain("对冲腿那一行：读数齐了");
    // 跟单参考进推送（T10）：空库上门槛还没定。
    expect(section).toContain("跟单参考进推送：样本不够");
    // 结算风险分公开（T12）：空库上没有回看样本。
    expect(section).toContain("结算风险分公开：样本不够");
    // 聪明钱减仓提醒（T15）：要人决定，空库上没人开。
    expect(section).toContain("聪明钱减仓提醒");
  });

  it("「可以开了」：第一次 ready 发一条，第二天还是 ready 不再发，掉回去再回来又发一条", async () => {
    const db = openDb(":memory:");
    fake.gap = gap("ok", "fail", "pass", "fail");
    fake.gateB = gateB({ days: 10 });
    fake.accum = accum("within", 1);
    fake.holdings = holdings("includes");
    const sent: string[] = [];
    const send = async (h: string) => void sent.push(h);
    await maybeGateDaily(db, send, DAY0 + 600);
    expect(sent).toEqual([]);

    fake.gap = gap("ok", "pass", "pass", "fail");
    await maybeGateDaily(db, send, DAY0 + 86_400 + 600);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain("可以开了：合单推送");
    // 归自动管的开关（R10）：说清会自己打开，和怎么拦下。
    expect(sent[0]).toContain("连续 3 天达标就自动打开");
    expect(sent[0]).toContain("只手动");

    await maybeGateDaily(db, send, DAY0 + 2 * 86_400 + 600);
    expect(sent).toHaveLength(1);

    fake.gap = gap("ok", "fail", "pass", "fail");
    await maybeGateDaily(db, send, DAY0 + 3 * 86_400 + 600);
    fake.gap = gap("ok", "pass", "pass", "fail");
    await maybeGateDaily(db, send, DAY0 + 4 * 86_400 + 600);
    expect(sent).toHaveLength(2);
  });

  it("要人看的、已经开着的、研究读数不发「可以开了」；决定写「可以定了」", () => {
    const rows = computeGates({ db: null as never, nowSec: DAY0, env: {} });
    const picked = pickNewlyReady(rows, {}).map((r) => r.id);
    expect(picked).not.toContain("hedge_tag");
    expect(picked).not.toContain("research");
    expect(picked).toContain("holdings_signal");
    fake.engine.push = "on";
    const again = computeGates({ db: null as never, nowSec: DAY0, env: {} });
    expect(pickNewlyReady(again, {}).map((r) => r.id)).not.toContain(
      "order_push",
    );
    const h = again.find((r) => r.id === "holdings_signal")!;
    expect(renderReadyMessage(h)).toContain("可以定了：决定：持仓变成信号");
  });

  it("送出去的文字转义过（读数里带尖括号不坏 HTML）", () => {
    fake.throwOn = "gap";
    const db = openDb(":memory:");
    maybeComputeGateDaily(db, DAY0, {});
    fake.throwOn = "";
    const s = renderGateSection(readGateDaily(db));
    expect(s).not.toMatch(/<(?!\/?a[ >])/);
  });

  it("400 天以前的行顺手删掉", () => {
    const db = openDb(":memory:");
    maybeComputeGateDaily(db, DAY0 - 401 * 86_400, {});
    maybeComputeGateDaily(db, DAY0, {});
    const days = db.prepare("SELECT DISTINCT day FROM gate_daily").all() as {
      day: string;
    }[];
    expect(days.map((d) => d.day)).toEqual(["2026-12-17"]);
  });
});

describe("永续大户动作推送（关口 P2）", () => {
  const p2Row = (db: ReturnType<typeof openDb>) =>
    computeGates({ db, nowSec: DAY0, env: {} }).find(
      (r) => r.id === "perps_whale_alerts",
    )!;
  let seq = 0;
  const add = (db: ReturnType<typeof openDb>, n: number, outcome: string) => {
    const stmt = db.prepare(
      "INSERT INTO perps_false_checks(round, symbol, account, instrument_id, side, close_ts, sampled_at, due_at, checked_at, outcome) VALUES (?, 'BTC-USDC', ?, 1, 'long', ?, ?, ?, ?, ?)",
    );
    for (let i = 0; i < n; i++)
      stmt.run(
        DAY0 - 3600,
        `0x${seq++}`,
        DAY0 - 3600,
        DAY0 - 3600,
        DAY0,
        DAY0,
        outcome,
      );
  };

  it("样本不到 200 是 thin；满 200、误报低于 2% 是 ready；误报多是 wait", () => {
    const db = openDb(":memory:");
    expect(p2Row(db)).toMatchObject({ verdict: "thin", state: "off" });
    add(db, 196, "ok");
    add(db, 3, "false");
    add(db, 5, "failed");
    expect(p2Row(db).verdict).toBe("thin");
    add(db, 1, "ok");
    const ready = p2Row(db);
    expect(ready.verdict).toBe("ready");
    expect(ready.text).toContain("200/200");
    expect(ready.text).toContain("1.5%");
    add(db, 2, "false");
    expect(p2Row(db).verdict).toBe("wait");
    db.close();
  });
});

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// 市场卡的标记按合单画（拆单聚合 S19，P17）的验收：
//   1. 案例 A 在 K 线上是一个标记：4 笔、均价 57¢、42 秒（悬停那一句的写法另见
//      app/market/[conditionId]/orderMarks.test.ts）；
//   2. 切回逐笔，标记和改动之前逐个相同（K 线、站内复盘、对外复盘在改动之前录的金样）；
//   3. 标记上限不变，先归并再截断；「更早的标记」按归并后的数；
//   4. 对外复盘不带参数逐字节相同，带 markers=order 每个标记只多出三项（OpenAPI 生成物没过期由
//      scripts/openapi 的用例看）；
//   5. 引擎上线之前的老行按 sessionize() 归并。

const up = vi.hoisted(() => ({
  meta: vi.fn(),
  fine: vi.fn(),
  full: vi.fn(),
  window: vi.fn(),
}));
vi.mock("../gamma", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../gamma")>();
  return { ...actual, getMarketMeta: up.meta };
});
vi.mock("../priceHistoryV2", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../priceHistoryV2")>();
  return { ...actual, fetchFineSeries: up.fine };
});
vi.mock("../priceHistory", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../priceHistory")>();
  return { ...actual, fetchPriceSeries: up.full };
});
vi.mock("../marketBrief", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../marketBrief")>();
  return { ...actual, fetchMarketWindow: up.window };
});

import { GET as contractReplay } from "../../app/api/market-card/[conditionId]/replay/route";
import { GET as pageKline } from "../../app/api/market/[conditionId]/kline/route";
import { GET as pageReplay } from "../../app/api/market/[conditionId]/replay/route";
import { orderMarkLine } from "../../app/market/[conditionId]/orderMarks";
import { translate } from "../i18n/core";
import { openDb, type DB } from "../db";
import { readMarketKline } from "../marketKline";
import { KLINE_MARK_CAP } from "../marketKlineRules";
import {
  collectOrderMarkers,
  collectReplayMarkers,
  MARKER_CAP,
  type ReplayMarker,
} from "../marketReplay";
import { MARKER_READ_FACTOR } from "../markerModeRules";
import {
  DEFAULT_ORDER_ENGINE,
  getOrderEngineConfig,
  setOrderEngineConfig,
} from "./config";
import { CASE_EXPECTED, DEC03_ENGINE_FEED } from "./fixtures/cases";
import { fakeWallet } from "./fixtures/dec03";
import {
  CASE_A_CID,
  CASE_A_FIRST,
  DEC03_END,
  DEC03_START,
  runDec03,
} from "./fixtures/dec03Run";
import {
  MARKERS_CID,
  MARKERS_FINE,
  MARKERS_FULL,
  MARKERS_HOUR,
  MARKERS_META,
  MARKERS_NOW,
  MARKERS_WINDOW_TRADES,
  markersWallet,
  seedMarkersDb,
} from "./fixtures/marketMarkers";
import { sessionize } from "./sessionize";

const golden = JSON.parse(
  readFileSync(
    join(__dirname, "fixtures", "marketMarkers.golden.json"),
    "utf8",
  ),
) as Record<string, string>;

const H = MARKERS_HOUR;
const tr = (s: string, v?: Record<string, string | number>) =>
  translate({}, "zh", s, v);

type Handler = (
  req: Request,
  ctx: { params: Promise<{ conditionId: string }> },
) => Promise<Response>;

async function call(h: Handler, path: string, cid = MARKERS_CID) {
  const res = await h(new Request(`http://localhost${path}`), {
    params: Promise.resolve({ conditionId: cid }),
  });
  return `${res.status} ${await res.text()}`;
}
const body = (s: string) => JSON.parse(s.slice(s.indexOf(" ") + 1));

const PAGE = `/api/market/${MARKERS_CID}`;
const CARD = `/api/market-card/${MARKERS_CID}`;

const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
};
const dir = mkdtempSync(join(tmpdir(), "market-markers-"));
let seeded: DB;
beforeAll(() => {
  process.env.DASH_DB = join(dir, "seed.sqlite");
  process.env.PUBLIC_READONLY = "false";
  seeded = openDb(process.env.DASH_DB);
  seedMarkersDb(seeded);
  up.meta.mockResolvedValue(MARKERS_META);
  up.fine.mockResolvedValue(MARKERS_FINE);
  up.full.mockResolvedValue(MARKERS_FULL);
  up.window.mockResolvedValue({
    trades: MARKERS_WINDOW_TRADES,
    truncated: false,
  });
});
afterAll(() => {
  seeded.close();
  rmSync(dir, { recursive: true, force: true });
  process.env.DASH_DB = saved.dashDb;
  process.env.PUBLIC_READONLY = saved.publicReadonly;
});

/** 路由里读的是 Date.now()：种子库那几组要钉在 MARKERS_NOW。 */
function atSeedNow(): void {
  beforeAll(() => {
    vi.useFakeTimers({ toFake: ["Date"], now: MARKERS_NOW * 1000 });
  });
  afterAll(() => {
    vi.useRealTimers();
  });
}

describe("验收 2、4：逐笔画法（不带参数、markers=fill）和改动之前逐字节相同", () => {
  atSeedNow();

  for (const iv of ["5m", "1h", "1d"] as const) {
    it(`K 线 ${iv}`, () => {
      const want = golden[`kline ${iv}`];
      expect(
        JSON.stringify(readMarketKline(seeded, MARKERS_CID, iv, MARKERS_NOW)),
      ).toBe(want);
      expect(
        JSON.stringify(
          readMarketKline(seeded, MARKERS_CID, iv, MARKERS_NOW, "fill"),
        ),
      ).toBe(want);
    });
  }

  it("站内 K 线接口", async () => {
    expect(await call(pageKline, `${PAGE}/kline`)).toBe(golden["page kline"]);
    expect(await call(pageKline, `${PAGE}/kline?markers=fill`)).toBe(
      golden["page kline"],
    );
    expect(
      await call(pageKline, `${PAGE}/kline?interval=5m&markers=fill`),
    ).toBe(golden["page kline ?interval=5m"]);
  });

  it("站内复盘接口（近 7 天、全程）", async () => {
    expect(await call(pageReplay, `${PAGE}/replay`)).toBe(
      golden["page replay"],
    );
    expect(await call(pageReplay, `${PAGE}/replay?markers=fill`)).toBe(
      golden["page replay"],
    );
    expect(await call(pageReplay, `${PAGE}/replay?view=full`)).toBe(
      golden["page replay ?view=full"],
    );
    expect(
      await call(pageReplay, `${PAGE}/replay?view=full&markers=fill`),
    ).toBe(golden["page replay ?view=full"]);
  });

  it("对外复盘：不带参数、markers=fill、认不出来的值（回落默认）都和以前逐字节相同", async () => {
    for (const qs of ["", "?markers=fill", "?markers=orders", "?markers="]) {
      expect(await call(contractReplay, `${CARD}/replay${qs}`), qs).toBe(
        golden["contract replay"],
      );
    }
    expect(await call(contractReplay, `${CARD}/replay?view=full`)).toBe(
      golden["contract replay ?view=full"],
    );
  });

  it("站内两个接口：markers 认不出来答 400", async () => {
    for (const bad of ["orders", "ORDER", "", "fill,order"]) {
      const q = encodeURIComponent(bad);
      expect(await call(pageKline, `${PAGE}/kline?markers=${q}`)).toBe(
        '400 {"error":"bad markers"}',
      );
      expect(await call(pageReplay, `${PAGE}/replay?markers=${q}`)).toBe(
        '400 {"error":"bad markers"}',
      );
    }
    // 别的参数错了还是原来那句。
    expect(
      await call(pageKline, `${PAGE}/kline?interval=2h&markers=order`),
    ).toBe('400 {"error":"bad interval"}');
  });
});

/** 逐笔画法里同一个标记（单笔合单按合单画时应该是它加上三项）。 */
function fillMark(
  marks: readonly ReplayMarker[],
  ts: number,
  type: string,
): ReplayMarker {
  const m = marks.find((x) => x.ts === ts && x.type === type);
  if (!m) throw new Error(`no ${type} mark at ${ts}`);
  return m;
}

describe("按合单画（种子库）", () => {
  atSeedNow();

  const E1 = H - 5 * 3600;
  const E2 = H - 3 * 3600;
  const L1 = H - 30 * 3600;

  /** 一组成交的合计和按股数加权的均价（和提醒行载荷里的数同一套算法）。 */
  function group(rows: { usd: number; price: number }[]): {
    usd: number;
    price: number;
  } {
    let usd = 0;
    let shares = 0;
    for (const r of rows) {
      const size = Math.round((r.usd / r.price) * 1e6) / 1e6;
      usd += size * r.price;
      shares += size;
    }
    return { usd, price: usd / shares };
  }

  it("K 线：一张合单一个标记；归到合单的用合单表的数，现切的另算，共识、同批新钱包、拆单累计照旧", () => {
    const fill = readMarketKline(seeded, MARKERS_CID, "1h", MARKERS_NOW).marks;
    const k = readMarketKline(seeded, MARKERS_CID, "1h", MARKERS_NOW, "order");
    expect(k.marksCapped).toBe(false);
    const o1 = seeded
      .prepare("SELECT usd, shares FROM orders WHERE id = 1")
      .get() as { usd: number; shares: number };
    const o2 = seeded
      .prepare("SELECT usd, shares FROM orders WHERE id = 2")
      .get() as { usd: number; shares: number };
    const l1 = group([
      { usd: 11_000, price: 0.48 },
      { usd: 12_500, price: 0.49 },
      { usd: 10_200, price: 0.485 },
    ]);
    const plain = (ts: number, type: string) => ({
      ...fillMark(fill, ts, type),
      fills: null,
      durationSec: null,
      orderId: null,
    });
    const single = (ts: number, orderId: number | null) => ({
      ...fillMark(fill, ts, "large"),
      fills: 1,
      durationSec: 0,
      orderId,
    });
    expect(k.marks).toEqual([
      {
        ts: L1,
        type: "large",
        side: "BUY",
        price: l1.price,
        usd: l1.usd,
        outcome: "Yes",
        mappedFromOtherSide: false,
        fills: 3,
        durationSec: 45,
        orderId: null,
      },
      single(L1 + 645, null),
      plain(H - 7 * 3600, "accum"),
      plain(H - 6 * 3600 - 300, "cohort"),
      {
        ts: E1,
        type: "large",
        side: "BUY",
        price: o1.usd / o1.shares,
        usd: 262_307,
        outcome: "Yes",
        mappedFromOtherSide: false,
        fills: 5,
        durationSec: 42,
        orderId: 1,
      },
      plain(H - 4 * 3600 - 100, "consensus"),
      {
        ts: E2,
        type: "smart",
        side: "SELL",
        price: 1 - o2.usd / o2.shares,
        usd: 35_000,
        outcome: "No",
        mappedFromOtherSide: true,
        fills: 2,
        durationSec: 50,
        orderId: 2,
      },
      single(H - 2 * 3600, null),
      single(H - 3600, 3),
    ]);
    // 挂单成交（counted = 0）不在合计里：合单 1 的合计是四笔过门槛的加一笔抓取下限以下的。
    expect(o1.usd).toBe(110_000 + 60_000 + 3_000 + 50_000 + 39_307);
  });

  it("复盘近 7 天（对外接口）：同样的合并；九天前那两笔在窗口外，「更早的标记」从 2 个变成 1 个", async () => {
    const fillBody = body(golden["contract replay"]);
    expect(fillBody.earlierMarkers).toBe(2);
    const b = body(await call(contractReplay, `${CARD}/replay?markers=order`));
    expect(b.view).toBe("7d");
    expect(b.earlierMarkers).toBe(1);
    expect(b.markersCapped).toBe(false);
    const k = readMarketKline(seeded, MARKERS_CID, "1h", MARKERS_NOW, "order");
    // K 线上多一个拆单累计；别的标记两边一样。
    expect(b.markers).toEqual(
      k.marks.filter((m) => m.type !== "accum").map((m) => ({ ...m })),
    );
  });

  it("复盘全程：九天前那两笔（隔 60 秒）是一个标记，曲线仍从它前 4 小时起", async () => {
    const fillBody = body(golden["contract replay ?view=full"]);
    const b = body(
      await call(contractReplay, `${CARD}/replay?view=full&markers=order`),
    );
    expect(b.markers).toHaveLength(9);
    expect(fillBody.markers).toHaveLength(16);
    expect(b.markers[0]).toMatchObject({
      ts: H - 9 * 86_400,
      fills: 2,
      durationSec: 60,
      orderId: null,
    });
    // 合计是两笔 size × price 相加，浮点上差一点点。
    expect(Math.round(b.markers[0].usd)).toBe(34_000);
    expect(b.startTs).toBe(fillBody.startTs);
  });

  it("对外复盘 markers=order：每个标记只多出 fills、durationSec、orderId 三项，别的字段和逐笔时同名同类", async () => {
    for (const qs of ["", "&view=full"]) {
      const fillBody = body(
        golden[qs ? "contract replay ?view=full" : "contract replay"],
      );
      const b = body(
        await call(contractReplay, `${CARD}/replay?markers=order${qs}`),
      );
      expect(Object.keys(b)).toEqual(Object.keys(fillBody));
      const fillKeys = Object.keys(fillBody.markers[0]);
      for (const m of b.markers) {
        expect(Object.keys(m)).toEqual([
          ...fillKeys,
          "fills",
          "durationSec",
          "orderId",
        ]);
        for (const key of fillKeys) {
          expect(typeof m[key]).toBe(typeof fillBody.markers[0][key]);
        }
      }
      // 除了标记，别的字段一个不差。
      const rest = (x: Record<string, unknown>) => {
        const { markers: _m, earlierMarkers: _e, ...r } = x;
        return r;
      };
      expect(rest(b)).toEqual(rest(fillBody));
    }
  });

  it("站内两个接口：markers=order 给归并后的标记；K 线的缓存按画法分开", async () => {
    const k = body(await call(pageKline, `${PAGE}/kline?markers=order`));
    expect(k.marks).toEqual(
      readMarketKline(seeded, MARKERS_CID, "1h", MARKERS_NOW, "order").marks,
    );
    expect(await call(pageKline, `${PAGE}/kline`)).toBe(golden["page kline"]);
    const r = body(await call(pageReplay, `${PAGE}/replay?markers=order`));
    expect(r.markers.map((m: ReplayMarker) => m.fills)).toEqual([
      3,
      1,
      null,
      5,
      null,
      2,
      1,
      1,
    ]);
    // 口径标签要的两个数只在按合单画时带（逐笔的响应由上面的金样看住）。
    const rule = {
      gapSec: DEFAULT_ORDER_ENGINE.gapSec,
      maxSpanSec: DEFAULT_ORDER_ENGINE.maxSpanSec,
    };
    expect(k.orderRule).toEqual(rule);
    expect(r.orderRule).toEqual(rule);
    const full = body(
      await call(pageReplay, `${PAGE}/replay?view=full&markers=order`),
    );
    expect(full.orderRule).toEqual(rule);
    expect(body(golden["page kline"])).not.toHaveProperty("orderRule");
    expect(body(golden["page replay"])).not.toHaveProperty("orderRule");
  });
});

describe("间隔读合单引擎的配置", () => {
  it("运营者把间隔改成 30 秒：现切的组跟着拆开，口径标签的数跟着变", () => {
    const db = openDb(":memory:");
    seedMarkersDb(db);
    const L1 = H - 30 * 3600;
    const before = readMarketKline(db, MARKERS_CID, "1h", MARKERS_NOW, "order");
    expect(before.marks.find((m) => m.ts === L1)?.fills).toBe(3);
    setOrderEngineConfig(
      db,
      { ...getOrderEngineConfig(db), gapSec: 30 },
      MARKERS_NOW,
    );
    const after = readMarketKline(db, MARKERS_CID, "1h", MARKERS_NOW, "order");
    // 钱包 3 的三笔隔 20、25 秒：还是一组；九天前那两笔隔 60 秒在 K 线窗口外。
    expect(after.marks.find((m) => m.ts === L1)?.fills).toBe(3);
    expect(after.orderRule).toEqual({
      gapSec: 30,
      maxSpanSec: DEFAULT_ORDER_ENGINE.maxSpanSec,
    });
    const full = collectOrderMarkers(db, MARKERS_CID, {
      nowSec: MARKERS_NOW,
    });
    expect(full.rule.gapSec).toBe(30);
    const old = full.markers.filter(
      (m) => m.ts >= H - 9 * 86_400 - 1 && m.ts <= H - 9 * 86_400 + 60,
    );
    expect(old.map((m) => m.fills)).toEqual([1, 1]);
    db.close();
  });
});

// ------------------------------------------------------------------ 12 月 3 日整份夹具

/** K 线要的市场字典和快照：市场一天前进字典，最新一轮快照在夹具跑完那一刻。 */
function klineMarket(db: DB, cid: string): number {
  const at = Math.floor(DEC03_END / 300) * 300;
  db.prepare(
    `INSERT INTO series_market (id, condition_id, outcome0, outcome1, first_seen, updated_at)
     VALUES (77, ?, 'Knicks', 'Bucks', ?, ?)`,
  ).run(cid, DEC03_START - 86_400, DEC03_START - 86_400);
  db.prepare(
    `INSERT INTO market_latest (condition_id, market_id, rank, seen_at, neg_risk)
     VALUES (?, 77, 3, ?, 0)`,
  ).run(cid, at + 10);
  db.prepare(
    `INSERT INTO series_sweep (ts, started_at, ms, pages, listed, stored, complete)
     VALUES (?, ?, 1000, 2, 1000, 1000, 1)`,
  ).run(at, at);
  return at + 60;
}

describe("验收 1：案例 A 在 K 线上是一个标记", () => {
  it("4 笔、均价 57¢、42 秒；悬停多一句「4 笔 · 均价 57¢ · 42 秒」", async () => {
    const db = openDb(":memory:");
    await runDec03(db, true);
    const now = klineMarket(db, CASE_A_CID);
    const k = readMarketKline(db, CASE_A_CID, "5m", now, "order");
    const a = k.marks.filter(
      (m) => m.ts >= CASE_A_FIRST && m.ts <= CASE_A_FIRST + 42,
    );
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({
      ts: CASE_A_FIRST,
      type: "large",
      side: "BUY",
      fills: CASE_EXPECTED.A.fills,
      durationSec: CASE_EXPECTED.A.durationSec,
    });
    expect(a[0].orderId).toEqual(expect.any(Number));
    expect(Math.round(a[0].usd)).toBe(CASE_EXPECTED.A.usd);
    expect(Math.round(a[0].price * 100)).toBe(57);
    expect(orderMarkLine(a[0], tr)).toBe("4 笔 · 均价 57¢ · 42 秒");
    // 逐笔画时是四个标记（同一秒两个）。
    const fill = readMarketKline(db, CASE_A_CID, "5m", now).marks.filter(
      (m) => m.ts >= CASE_A_FIRST && m.ts <= CASE_A_FIRST + 42,
    );
    expect(fill).toHaveLength(4);
    db.close();
  });
});

describe("验收 5：引擎上线之前的老行按 sessionize() 归并", () => {
  it("引擎没跑：K 线上的标记和 sessionize() 在同一批大额行上的输出逐项相同", async () => {
    const db = openDb(":memory:");
    await runDec03(db, false);
    const now = klineMarket(db, CASE_A_CID);
    const k = readMarketKline(db, CASE_A_CID, "5m", now, "order");
    const rows = (
      db
        .prepare(
          `SELECT type, payload FROM alerts WHERE type IN ('large', 'smart') ORDER BY id`,
        )
        .all() as { type: string; payload: string }[]
    )
      .map((r) => JSON.parse(r.payload))
      .filter((p) => p.conditionId === CASE_A_CID)
      .map((p) => ({
        wallet: String(p.proxyWallet).toLowerCase(),
        asset: p.asset as string,
        side: p.side as "BUY" | "SELL",
        ts: p.timestamp as number,
        usd: p.size * p.price,
      }));
    const expected = sessionize(rows, DEFAULT_ORDER_ENGINE).map((s) => ({
      ts: s.firstTs,
      fills: s.fills.length,
      durationSec: s.lastTs - s.firstTs,
      usd: s.fills.reduce((x, f) => x + f.usd, 0),
      orderId: null,
    }));
    expect(
      k.marks.map((m) => ({
        ts: m.ts,
        fills: m.fills,
        durationSec: m.durationSec,
        usd: m.usd,
        orderId: m.orderId,
      })),
    ).toEqual(expected);
    // 案例 A：四行告警现切成一张（钱包 5）。
    const a = k.marks.find((m) => m.ts === CASE_A_FIRST);
    expect(a).toMatchObject({ fills: 4, durationSec: 42 });
    expect(rows.some((r) => r.wallet === fakeWallet(5).toLowerCase())).toBe(
      true,
    );
    db.close();
  });
});

// ------------------------------------------------------------------ 上限

/** 一个市场上 groups 张合单、每张 per 笔（引擎之前的老行，现切），按时间往前排，最新的一张最晚。 */
function bulk(db: DB, cid: string, groups: number, per: number, last: number) {
  const ins = db.prepare(
    "INSERT INTO alerts (type, dedup_key, payload, created_at) VALUES ('large', ?, ?, ?)",
  );
  let n = 0;
  for (let g = 0; g < groups; g++) {
    const first = last - (groups - 1 - g) * 600;
    for (let i = 0; i < per; i++) {
      const ts = first + i * 10;
      ins.run(
        `bulk:${n++}`,
        JSON.stringify({
          proxyWallet: markersWallet(9),
          asset: "tok-0",
          side: "BUY",
          conditionId: cid,
          outcomeIndex: 0,
          outcome: "Yes",
          size: 20_000,
          price: 0.5,
          timestamp: ts,
        }),
        ts,
      );
    }
  }
}

describe("验收 3：标记上限不变，先归并再截断", () => {
  const NOW = MARKERS_NOW;
  const BULK_CID = `0x${"7d".repeat(32)}`;

  it("复盘：100 张十笔的合单（1,000 行）按合单画全部 100 个、不标截断；逐笔只画到 200 笔、标截断", () => {
    const db = openDb(":memory:");
    bulk(db, BULK_CID, 100, 10, NOW - 3600);
    const order = collectOrderMarkers(db, BULK_CID, {
      nowSec: NOW,
      newest: true,
    });
    expect(order.markers).toHaveLength(100);
    expect(order.capped).toBe(false);
    expect(order.markers.every((m) => m.fills === 10)).toBe(true);
    const fill = collectReplayMarkers(db, BULK_CID, {
      nowSec: NOW,
      newest: true,
    });
    expect(fill).toHaveLength(MARKER_CAP);
    // 同样 200 的上限：逐笔只盖得住最近 20 张合单，按合单盖住全部 100 张。
    expect(fill[0].ts).toBeGreaterThan(order.markers[0].ts);
    db.close();
  });

  it("复盘：500 张五笔的合单（2,500 行）按合单画 200 个，标截断；近 7 天留最新的、全程留最早的", () => {
    const db = openDb(":memory:");
    bulk(db, BULK_CID, 500, 5, NOW - 3600);
    const newest = collectOrderMarkers(db, BULK_CID, {
      nowSec: NOW,
      newest: true,
    });
    expect(newest.markers).toHaveLength(MARKER_CAP);
    expect(newest.capped).toBe(true);
    expect(newest.markers[MARKER_CAP - 1].ts).toBe(NOW - 3600);
    const oldest = collectOrderMarkers(db, BULK_CID, { nowSec: NOW });
    expect(oldest.markers).toHaveLength(MARKER_CAP);
    expect(oldest.capped).toBe(true);
    expect(oldest.markers[0].ts).toBe(NOW - 3600 - 499 * 600);
    db.close();
  });

  it("复盘：告警读满 10 倍上限（2,000 行）就标截断，哪怕归并之后不到上限", () => {
    const db = openDb(":memory:");
    bulk(db, BULK_CID, 100, MARKER_READ_FACTOR * 2 + 1, NOW - 3600);
    const r = collectOrderMarkers(db, BULK_CID, { nowSec: NOW, newest: true });
    expect(r.markers.length).toBeLessThan(MARKER_CAP);
    expect(r.capped).toBe(true);
    db.close();
  });

  it("K 线：上限同样是 300；400 张三笔的合单画最新的 300 张，标截断", () => {
    const db = openDb(":memory:");
    const at = Math.floor(NOW / 300) * 300;
    db.prepare(
      `INSERT INTO series_market (id, condition_id, outcome0, outcome1, first_seen, updated_at)
       VALUES (5, ?, 'Yes', 'No', ?, ?)`,
    ).run(BULK_CID, NOW - 30 * 86_400, NOW - 30 * 86_400);
    db.prepare(
      `INSERT INTO market_latest (condition_id, market_id, rank, seen_at, neg_risk)
       VALUES (?, 5, 3, ?, 0)`,
    ).run(BULK_CID, at + 10);
    db.prepare(
      `INSERT INTO series_sweep (ts, started_at, ms, pages, listed, stored, complete)
       VALUES (?, ?, 1000, 2, 1000, 1000, 1)`,
    ).run(at, at);
    bulk(db, BULK_CID, 400, 3, at - 3600);
    const k = readMarketKline(db, BULK_CID, "1h", NOW, "order");
    expect(k.marks).toHaveLength(KLINE_MARK_CAP);
    expect(k.marksCapped).toBe(true);
    expect(k.marks[KLINE_MARK_CAP - 1].ts).toBe(at - 3600);
    expect(k.marks.every((m) => m.fills === 3)).toBe(true);
    const fill = readMarketKline(db, BULK_CID, "1h", NOW);
    expect(fill.marks).toHaveLength(KLINE_MARK_CAP);
    expect(fill.marksCapped).toBe(true);
    db.close();
  });
});

describe("mergeOrderMarkers 的边角", () => {
  it("同一笔成交记了大额和聪明钱两行：只算一次，整张标聪明钱", () => {
    const db = openDb(":memory:");
    const cid = `0x${"7c".repeat(32)}`;
    const ins = db.prepare(
      "INSERT INTO alerts (type, dedup_key, payload, created_at) VALUES (?, ?, ?, ?)",
    );
    const p = (ts: number, usd: number) =>
      JSON.stringify({
        proxyWallet: markersWallet(1),
        asset: "tok-0",
        side: "BUY",
        conditionId: cid,
        outcomeIndex: 0,
        outcome: "Yes",
        size: usd / 0.5,
        price: 0.5,
        timestamp: ts,
      });
    const t = MARKERS_NOW - 3600;
    ins.run("large", "k1", p(t, 10_000), t);
    ins.run("smart", "k1", p(t, 10_000), t);
    ins.run("large", "k2", p(t + 30, 20_000), t + 30);
    const r = collectOrderMarkers(db, cid, { nowSec: MARKERS_NOW });
    expect(r.markers).toHaveLength(1);
    expect(r.markers[0]).toMatchObject({
      type: "smart",
      fills: 2,
      usd: 30_000,
      durationSec: 30,
    });
    db.close();
  });

  it("多结果市场的其它边不画（和逐笔一样）；单笔的二元另一边换成 1 − p", () => {
    const db = openDb(":memory:");
    const cid = `0x${"7b".repeat(32)}`;
    const ins = db.prepare(
      "INSERT INTO alerts (type, dedup_key, payload, created_at) VALUES ('large', ?, ?, ?)",
    );
    const t = MARKERS_NOW - 3600;
    for (const [k, idx, ts] of [
      ["a", 2, t],
      ["b", 2, t + 20],
      ["c", 1, t + 5_000],
    ] as const) {
      ins.run(
        k,
        JSON.stringify({
          proxyWallet: markersWallet(2),
          asset: `tok-${idx}`,
          side: "BUY",
          conditionId: cid,
          outcomeIndex: idx,
          outcome: `O${idx}`,
          size: 30_000,
          price: 0.3,
          timestamp: ts,
        }),
        ts,
      );
    }
    const three = collectOrderMarkers(db, cid, {
      nowSec: MARKERS_NOW,
      outcomeCount: 3,
    });
    expect(three.markers).toEqual([]);
    expect(
      collectReplayMarkers(db, cid, { nowSec: MARKERS_NOW, outcomeCount: 3 }),
    ).toEqual([]);
    // 当成二元市场读：第 2 个结果的两笔两边都不画，只剩第 1 个结果那一笔，坐标换成 1 − p。
    const two = collectOrderMarkers(db, cid, { nowSec: MARKERS_NOW });
    expect(
      two.markers.map((m) => [m.fills, m.price, m.mappedFromOtherSide]),
    ).toEqual([[1, 1 - 0.3, true]]);
    const fillTwo = collectReplayMarkers(db, cid, { nowSec: MARKERS_NOW });
    expect(fillTwo.map((m) => [m.ts, m.price, m.mappedFromOtherSide])).toEqual(
      two.markers.map((m) => [m.ts, m.price, m.mappedFromOtherSide]),
    );
    db.close();
  });

  it("间隔读合单引擎的配置（和成交页、鲸鱼动态同一套）", () => {
    expect(DEC03_ENGINE_FEED.length).toBeGreaterThan(0);
    expect(DEFAULT_ORDER_ENGINE.gapSec).toBe(120);
  });
});

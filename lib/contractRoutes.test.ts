import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

// 2026-11-03 批次的七个对外端点、2026-11-04 的持仓变动流与未平仓量走势、
// 2026-11-05 的事件卡、2026-12-04 的两个合单状态查询(§25,要 large 范围)、2026-12-17 的批量钱包
// 情报(§27,POST),同一张表走一遍「门」:
// 公开部署 + 真库 + 真 key,只 mock 网络边界。逐路由的响应形状在各自的
// route.test.ts 里;这里钉的是这些路由**一致**的那部分 —— 鉴权、tier、范围、限流、
// 免责声明、不被 CDN 公开缓存、不漏原始评分。哪条路由忘了过 gateContract,这里
// 第一个红。每个响应(200 与各个错误)还逐字段对一遍 /api-docs/openapi.json。

vi.mock("./marketHolders", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./marketHolders")>()),
  fetchMarketHolders: async () => [],
  fetchOpenInterest: async () => null,
}));
vi.mock("./gamma", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./gamma")>()),
  getMarketMeta: async (_db: unknown, ids: string[]) =>
    Object.fromEntries(
      ids.map((id) => [
        id,
        {
          conditionId: id,
          outcomes: ["Yes", "No"],
          clobTokenIds: ["TOK_YES", "TOK_NO"],
          closed: false,
        },
      ]),
    ),
}));
// 筹码子段的盘口(T11):一档买一档卖,不打 CLOB。
vi.mock("./marketBook", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./marketBook")>()),
  buildMarketBook: async (_db: unknown, cid: string, outcomeIndex: number) => ({
    conditionId: cid,
    outcomeIndex,
    outcome: "Yes",
    outcomes: ["Yes", "No"],
    closed: false,
    bids: [{ price: 0.49, size: 100 }],
    asks: [{ price: 0.51, size: 100 }],
    tickSize: 0.01,
    lastTradePrice: null,
    fetchedAt: 1,
  }),
}));
vi.mock("./priceHistoryV2", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./priceHistoryV2")>()),
  fetchFineSeries: async () => ({ points: [], truncated: false }),
}));
vi.mock("./priceHistory", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./priceHistory")>()),
  fetchPriceSeries: async () => [],
}));
vi.mock("./marketBrief", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./marketBrief")>()),
  fetchMarketWindow: async () => ({ trades: [], truncated: false }),
}));
vi.mock("./walletPnl", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./walletPnl")>()),
  fetchPnlHistory: async () => ({ points: [], skipped: 0 }),
  fetchProfileStats: async () => null,
}));
vi.mock("./bigWinners", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./bigWinners")>()),
  fetchBiggestWinners: async () => [],
}));
vi.mock("./leaderboard", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./leaderboard")>()),
  fetchLeaderboard: async () => [],
}));
vi.mock("./resolutions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./resolutions")>()),
  getResolutions: async () => ({ states: new Map(), failed: [] }),
}));
// 事件卡的两个上游:gamma 事件行(只接这一个 slug,别的照走原实现)和扫描器窗口。
vi.mock("./gammaClient", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./gammaClient")>();
  return {
    ...actual,
    fetchGammaPage: async (
      ...args: Parameters<typeof actual.fetchGammaPage>
    ) => {
      const [kind, params] = args;
      if (kind === "events" && params.slug === "contract-event") {
        return {
          rows: [
            {
              slug: "contract-event",
              title: "Contract event",
              negRisk: false,
              markets: [
                {
                  conditionId: `0x${"c".repeat(64)}`,
                  question: "Q?",
                  outcomes: '["Yes","No"]',
                  outcomePrices: '["0.5","0.5"]',
                },
              ],
            },
          ],
          nextCursor: null,
          via: "keyset" as const,
        };
      }
      return actual.fetchGammaPage(...args);
    },
  };
});
vi.mock("./scanWindow", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./scanWindow")>()),
  getScanWindow: async () => ({
    trades: [],
    truncated: false,
    sinceSec: 0,
    effectiveSinceSec: 0,
  }),
}));

import { GET as bigWinners } from "../app/api/big-winners/route";
import { GET as comboRadar } from "../app/api/combo-radar/route";
import { GET as eventCard } from "../app/api/event-card/[slug]/route";
import { GET as holdingsBoard } from "../app/api/holdings-board/route";
import { GET as holdingsMoves } from "../app/api/holdings-moves/route";
import { GET as marketHolders } from "../app/api/market-card/[conditionId]/holders/route";
import { GET as marketPretrade } from "../app/api/market-card/[conditionId]/pretrade/route";
import { GET as marketReplay } from "../app/api/market-card/[conditionId]/replay/route";
import { GET as marketResolution } from "../app/api/market-card/[conditionId]/resolution/route";
import { GET as oiHistory } from "../app/api/oi-history/[conditionId]/route";
import { GET as orderDetail } from "../app/api/orders/[id]/route";
import { GET as ordersList } from "../app/api/orders/route";
import { GET as walletPnl } from "../app/api/wallet-card/[address]/pnl/route";
import { POST as walletsIntel } from "../app/api/wallets/intel/route";
import { contractErrors } from "../scripts/openapi/contractCheck";
import { resetRateLimiter } from "./apiGuard";
import { issueApiKey } from "./apiKeys";
import { VIEW_NOTICE } from "./contractViews";
import { openDb } from "./db";
import { runOrderEvents } from "./orders/fixtures/orderEvents";
import { ensureDevUser } from "./users";

const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
  feedToken: process.env.SIGNAL_FEED_TOKEN,
};
const dir = mkdtempSync(join(tmpdir(), "contract-routes-"));

beforeAll(() => {
  process.env.DASH_DB = join(dir, "test.sqlite");
  process.env.PUBLIC_READONLY = "true";
  delete process.env.SIGNAL_FEED_TOKEN;
});
afterAll(() => {
  process.env.DASH_DB = saved.dashDb;
  process.env.PUBLIC_READONLY = saved.publicReadonly;
  if (saved.feedToken == null) delete process.env.SIGNAL_FEED_TOKEN;
  else process.env.SIGNAL_FEED_TOKEN = saved.feedToken;
  rmSync(dir, { recursive: true, force: true });
});
// 合单状态查询要查得到一张合单(没有的是 404):灌一个钱包的七张合单。
beforeAll(async () => {
  const db = openDb(process.env.DASH_DB!);
  try {
    await runOrderEvents(db);
  } finally {
    db.close();
  }
});
beforeEach(() => resetRateLimiter());

const CID = `0x${"c".repeat(64)}`;
const ADDR = `0x${"d".repeat(40)}`;

function key(tier: "realtime" | "delayed", scopes: string[] | null = null) {
  const db = openDb(process.env.DASH_DB!);
  try {
    return issueApiKey(db, {
      label: "测试订户",
      tier,
      busTypes: scopes,
      ownerUserId: ensureDevUser(db, "test-consumer", 1000).id,
    }).key;
  } finally {
    db.close();
  }
}

const get = (path: string, token?: string) =>
  new Request(`http://localhost${path}`, {
    headers: token ? { "x-feed-token": token } : {},
  });
const post = (path: string, body: unknown, token?: string) =>
  new Request(`http://localhost${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token ? { "x-feed-token": token } : {}),
    },
    body: JSON.stringify(body),
  });

type Scope = "market" | "wallet" | "large" | null;
const ROUTES: {
  name: string;
  scope: Scope;
  call: (token?: string) => Promise<Response>;
}[] = [
  {
    name: "/api/holdings-board",
    scope: null,
    call: (t) => holdingsBoard(get("/api/holdings-board", t)),
  },
  {
    name: "/api/combo-radar",
    scope: null,
    call: (t) => comboRadar(get("/api/combo-radar", t)),
  },
  {
    name: "/api/holdings-moves",
    scope: null,
    call: (t) => holdingsMoves(get("/api/holdings-moves", t)),
  },
  {
    // 按市场点名查,但读的是本地快照:与上面三份读物同一条规则,不要范围。
    name: "/api/oi-history/{cid}",
    scope: null,
    call: (t) =>
      oiHistory(get(`/api/oi-history/${CID}`, t), {
        params: Promise.resolve({ conditionId: CID }),
      }),
  },
  {
    name: "/api/big-winners",
    scope: null,
    call: (t) => bigWinners(get("/api/big-winners", t)),
  },
  {
    name: "/api/market-card/{cid}/holders",
    scope: "market",
    call: (t) =>
      marketHolders(get(`/api/market-card/${CID}/holders`, t), {
        params: Promise.resolve({ conditionId: CID }),
      }),
  },
  {
    name: "/api/market-card/{cid}/pretrade",
    scope: "market",
    call: (t) =>
      marketPretrade(get(`/api/market-card/${CID}/pretrade`, t), {
        params: Promise.resolve({ conditionId: CID }),
      }),
  },
  {
    name: "/api/market-card/{cid}/resolution",
    scope: "market",
    call: (t) =>
      marketResolution(get(`/api/market-card/${CID}/resolution`, t), {
        params: Promise.resolve({ conditionId: CID }),
      }),
  },
  {
    name: "/api/market-card/{cid}/replay",
    scope: "market",
    call: (t) =>
      marketReplay(get(`/api/market-card/${CID}/replay`, t), {
        params: Promise.resolve({ conditionId: CID }),
      }),
  },
  {
    name: "/api/wallet-card/{address}/pnl",
    scope: "wallet",
    call: (t) =>
      walletPnl(get(`/api/wallet-card/${ADDR}/pnl`, t), {
        params: Promise.resolve({ address: ADDR }),
      }),
  },
  {
    // 点名一个事件、现打 gamma:按需查询那一类,要 market 范围(§22)。
    name: "/api/event-card/{slug}",
    scope: "market",
    call: (t) =>
      eventCard(get("/api/event-card/contract-event", t), {
        params: Promise.resolve({ slug: "contract-event" }),
      }),
  },
  {
    // 合单状态查询(§25):零上游,但合单和大额成交是同一类事实,和 bus[] 同一道边界,要 large。
    name: "/api/orders",
    scope: "large",
    call: (t) => ordersList(get("/api/orders", t)),
  },
  {
    name: "/api/orders/{id}",
    scope: "large",
    call: (t) =>
      orderDetail(get("/api/orders/1", t), {
        params: Promise.resolve({ id: "1" }),
      }),
  },
  {
    // 批量钱包情报(§27,T24):零上游,但点名的是钱包,和钱包卡同一道范围。
    name: "/api/wallets/intel",
    scope: "wallet",
    call: (t) =>
      walletsIntel(post("/api/wallets/intel", { addresses: [ADDR] }, t)),
  },
];

/** 文档里的 `{cid}` 在 OpenAPI 路径表里叫 `{conditionId}`(与 app/ 的目录名一致)。 */
const openApiPath = (name: string) => name.replace("{cid}", "{conditionId}");

function allKeys(v: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(v)) for (const x of v) allKeys(x, out);
  else if (v && typeof v === "object") {
    for (const [k, x] of Object.entries(v)) {
      out.add(k);
      allKeys(x, out);
    }
  }
  return out;
}

describe("2026-11-03 起的对外端点的门(公开部署)", () => {
  for (const r of ROUTES) {
    describe(r.name, () => {
      it("不带 key → 401,响应体只有 {error}", async () => {
        key("realtime"); // 发过 key:feed 是开着的,缺 key 是 401 不是 403
        const res = await r.call();
        expect(res.status).toBe(401);
        const body = await res.json();
        expect(Object.keys(body)).toEqual(["error"]);
        expect(contractErrors(openApiPath(r.name), 401, body)).toEqual([]);
      });

      it("延迟档 → 403", async () => {
        const res = await r.call(key("delayed"));
        expect(res.status).toBe(403);
        const body = (await res.json()) as { error: string };
        expect(body.error).toContain("realtime tier");
        expect(contractErrors(openApiPath(r.name), 403, body)).toEqual([]);
      });

      it("realtime 不限范围:200,带 updatedAt 与读物免责声明,不被公开缓存,不漏原始评分", async () => {
        const res = await r.call(key("realtime"));
        expect(res.status).toBe(200);
        expect(res.headers.get("cache-control")).toBeNull();
        const body = (await res.json()) as Record<string, unknown>;
        expect(typeof body.updatedAt).toBe("number");
        expect(body.notice).toBe(VIEW_NOTICE);
        expect(allKeys(body).has("score")).toBe(false);
        expect(contractErrors(openApiPath(r.name), 200, body)).toEqual([]);
      });

      it("范围:只授予了 strategy 的 key", async () => {
        const res = await r.call(key("realtime", ["strategy"]));
        if (r.scope == null) {
          // 零上游的读物与共享缓存的榜单不看范围(§4「视图不受范围约束」)。
          expect(res.status).toBe(200);
        } else {
          expect(res.status).toBe(403);
          expect(((await res.json()) as { error: string }).error).toBe(
            `scope '${r.scope}' not granted for this key`,
          );
        }
      });

      if (r.scope) {
        const other = r.scope === "market" ? "wallet" : "market";
        it(`范围:${r.scope} 放行,${other} 不顶替`, async () => {
          expect((await r.call(key("realtime", [r.scope!]))).status).toBe(200);
          expect((await r.call(key("realtime", [other]))).status).toBe(403);
        });
      }
    });
  }

  it("按需查询超了每 key 预算 → 429 + Retry-After;换一把 key 照常", async () => {
    // 钱包卡:每 key 每分钟 30 单位、一次 2 单位 → 第 16 次超。
    const pnl = ROUTES.find((r) => r.scope === "wallet")!;
    const a = key("realtime");
    for (let i = 0; i < 15; i++) expect((await pnl.call(a)).status).toBe(200);
    const res = await pnl.call(a);
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("60");
    expect(
      contractErrors(openApiPath(pnl.name), 429, await res.json()),
    ).toEqual([]);
    expect((await pnl.call(key("realtime"))).status).toBe(200);
  });

  it("合单状态查询零上游,也按 key 限流:列表每分钟 60 次、明细 120 次;换一把 key 照常", async () => {
    for (const [name, budget] of [
      ["/api/orders", 60],
      ["/api/orders/{id}", 120],
    ] as const) {
      const r = ROUTES.find((x) => x.name === name)!;
      const a = key("realtime");
      for (let i = 0; i < budget; i++) {
        expect((await r.call(a)).status, `${name} #${i + 1}`).toBe(200);
      }
      const res = await r.call(a);
      expect(res.status, name).toBe(429);
      expect(res.headers.get("retry-after")).toBe("60");
      expect(contractErrors(name, 429, await res.json())).toEqual([]);
      expect((await r.call(key("realtime"))).status, name).toBe(200);
    }
  });

  it("零上游的四份读物不限流", async () => {
    const t = key("realtime");
    for (const r of ROUTES.slice(0, 4)) {
      for (let i = 0; i < 40; i++) expect((await r.call(t)).status).toBe(200);
    }
  });
});

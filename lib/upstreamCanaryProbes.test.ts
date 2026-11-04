import { afterEach, describe, expect, it } from "vitest";
import type { Trade } from "./types";
import { canaryStatus, renderReport } from "./upstreamCanary";
import {
  PROBES,
  pickMarketFixture,
  runCanary,
  type Probe,
} from "./upstreamCanaryProbes";
import type { WsFactory, WsLike } from "./updown/recorder";
import { DURATION_SEC, parseSlug } from "./updown/slugs";

// 一个假的上游:每条路由给一份最小的、本站解析器认的响应。用来确认探针、夹具
// 传递和判定本身没写错 —— 线上的形状由 PR 上那一轮真跑来验。

const NOW = Math.floor(Date.now() / 1000);
const CID = `0x${"a".repeat(64)}`;
const RESOLVED = `0x${"d".repeat(64)}`;
const COMBO = `0x03${"e".repeat(62)}`;
const WALLET = `0x${"b".repeat(40)}`;
const LB = `0x${"c".repeat(40)}`;
const iso = (sec: number) => new Date(sec * 1000).toISOString();

function tradeRow(over: Record<string, unknown>) {
  return {
    proxy_wallet: WALLET,
    side: "BUY",
    token_id: "111",
    condition_id: CID,
    size: 10_000,
    price: 0.6,
    timestamp: NOW - 1_200,
    title: "Will it rain?",
    slug: "will-it-rain",
    event_slug: "rain",
    outcome: "Yes",
    outcome_index: 0,
    transaction_hash: "0xfeed",
    ...over,
  };
}

const page = (data: unknown[]) => ({
  data,
  pagination: { next_cursor: null, has_more: false },
});

const POSITION = {
  proxy_wallet: WALLET,
  condition_id: CID,
  token_id: "111",
  outcome_index: 0,
  outcome: "Yes",
  title: "Will it rain?",
  slug: "will-it-rain",
  event_slug: "rain",
  current_size: 10_000,
  avg_price: 0.6,
  entry_cost_usdc: 6_000,
  current_price: 0.62,
  current_value: 6_200,
  unrealized_pnl: 200,
  percent_pnl: 3.3,
  total_size: 10_000,
  realized_pnl: 0,
  redeemable: false,
  status: "OPEN",
};

const CHANGELOG = `# Predictions Changelog\n\n**Nov 2, 2026**\n\nData API v1 retirement\n\nbody\n`;

function updownEvent(slug: string, start: number, len: number) {
  return [
    {
      slug,
      markets: [
        {
          conditionId: `0x${"9".repeat(64)}`,
          slug,
          eventStartTime: iso(start),
          endDate: iso(start + len),
          outcomes: '["Up","Down"]',
          clobTokenIds: '["901","902"]',
          feesEnabled: true,
        },
      ],
    },
  ];
}

function route(url: URL, init?: RequestInit): unknown {
  const q = url.searchParams;
  const p = url.pathname;
  switch (url.host) {
    case "data-api.polymarket.com":
      if (p === "/v2/trades") {
        if (q.get("condition")) return page([tradeRow({})]);
        if (q.get("filter_amount") === "5000") {
          return page([
            tradeRow({ timestamp: NOW - 60, transaction_hash: "0xnew" }),
            tradeRow({}),
          ]);
        }
        return page([
          tradeRow({
            condition_id: COMBO,
            token_id: "777",
            outcome: "",
            outcome_index: 999,
            slug: "",
            event_slug: "",
            title: "A AND B",
            size: 2_000,
            timestamp: NOW - 1_800,
          }),
        ]);
      }
      if (p === "/v2/leaderboard") {
        return page([{ rank: 1, user_id: LB, user_name: "lb", volume: 1, pnl: 50_000 }]);
      }
      if (p === "/v2/biggest-winners") {
        return page([
          {
            win_rank: 1,
            kind: "market",
            user_id: WALLET,
            pnl: 1_000,
            initial_value: 500,
            final_value: 1_500,
            resolved_at: NOW - 2 * 86_400,
            condition_id: RESOLVED,
            event_slug: "done",
            event_title: "Done market",
          },
        ]);
      }
      if (p === "/v2/status") {
        return {
          data: {
            computed_at: iso(NOW),
            age_seconds: 1,
            serving: { lag_seconds: 1, worst: "pnl", mechanisms: [{ name: "pnl", age_seconds: 1 }] },
          },
        };
      }
      if (p === "/v2/activity/combos") {
        return page([
          { combo_condition_id: COMBO, legs: [{ leg_index: 0, leg_position_id: "1", leg_condition_id: CID }] },
        ]);
      }
      if (p === "/v2/positions/combos") {
        return page([
          { combo_condition_id: COMBO, combo_position_id: "888", outcome_index: 0, legs: [{ leg_index: 0, leg_position_id: "1" }] },
        ]);
      }
      if (p === "/v2/activity") {
        if (q.get("end")) return page([]);
        if (q.get("sort_direction") === "ASC") return page([{ timestamp: NOW - 30 * 86_400 }]);
        return page([
          {
            timestamp: NOW - 1_200,
            condition_id: CID,
            side: "BUY",
            size: 10_000,
            usdc_size: 6_000,
            price: 0.6,
            title: "Will it rain?",
            outcome: "Yes",
            event_slug: "rain",
            transaction_hash: "0xfeed",
          },
        ]);
      }
      if (p === "/v2/positions") {
        if (q.get("status") === "CLOSED") {
          return page([
            { condition_id: RESOLVED, token_id: "333", realized_pnl: 100, total_size: 1_000, avg_price: 0.4 },
          ]);
        }
        return page([POSITION]);
      }
      if (p === "/v2/user-stats") return { data: { trades: 42 } };
      if (p === "/v2/user-pnl") {
        return { data: { points: [{ t: NOW - 86_400, trade_pnl: 1_000, economic_pnl: 1_100 }] } };
      }
      if (p === "/v2/holders") {
        return {
          data: [
            { token_id: "111", holders: [{ proxy_wallet: WALLET, amount: 10_000, outcome_index: 0 }] },
            { token_id: "222", holders: [{ proxy_wallet: LB, amount: 5_000, outcome_index: 1 }] },
          ],
        };
      }
      if (p === "/v2/oi") return { data: [{ condition_id: CID, value: 123_456 }] };
      if (p === "/v2/resolutions") {
        return { data: [{ condition_id: RESOLVED, status: "resolved", payouts: [1, 0] }] };
      }
      if (p === "/v2/prices-history") {
        return page([
          { timestamp: NOW - 3_600, price: 0.6, resolution_seconds: 60 },
          { timestamp: NOW - 3_540, price: 0.61, resolution_seconds: 60 },
        ]);
      }
      break;
    case "gamma-api.polymarket.com":
      if (p === "/markets") {
        if (q.get("order") === "closedTime") {
          return [
            {
              conditionId: `0x${"f".repeat(64)}`,
              question: "Closed one",
              closedTime: iso(NOW - 3_600),
              createdAt: iso(NOW - 10 * 86_400),
              outcomePrices: '["1","0"]',
              outcomes: '["Yes","No"]',
              volumeNum: 50_000,
            },
          ];
        }
        if (q.get("slug")) return [{ conditionId: CID, question: "Will it rain?" }];
        const ids = q.getAll("condition_ids");
        if (ids.includes(RESOLVED)) {
          if (q.get("closed") !== "true") return [];
          return [
            {
              conditionId: RESOLVED,
              outcomes: '["Yes","No"]',
              outcomePrices: '["1","0"]',
              clobTokenIds: '["333","444"]',
              closed: true,
              negRisk: false,
            },
          ];
        }
        return [
          {
            conditionId: CID,
            outcomes: '["Yes","No"]',
            outcomePrices: '["0.62","0.38"]',
            clobTokenIds: '["111","222"]',
            closed: false,
            endDate: iso(NOW + 86_400),
            negRisk: false,
          },
        ];
      }
      if (p === "/events") {
        const slug = q.get("slug") ?? "";
        // 任何涨跌 slug 都答(不和 NOW 对齐):测试跑过 5 分钟边界也不会找不到。
        const ud = parseSlug(slug);
        if (ud) return updownEvent(slug, ud.windowStart, DURATION_SEC[ud.duration]);
        return [{ slug, tags: [{ label: "Sports" }], markets: [{ conditionId: CID }] }];
      }
      break;
    case "clob.polymarket.com":
      if (p === "/prices-history") {
        return { history: [{ t: NOW - 3_600, p: 0.6 }, { t: NOW - 1_800, p: 0.61 }] };
      }
      if (p === "/book") {
        return { asset_id: "901", bids: [{ price: "0.5", size: "10" }], asks: [{ price: "0.52", size: "10" }] };
      }
      break;
    case "polygon-bor-rpc.publicnode.com":
    case "1rpc.io":
      if (init?.method === "POST") {
        return { jsonrpc: "2.0", id: 1, result: `0x${(1_000_000).toString(16).padStart(64, "0")}` };
      }
      break;
  }
  return undefined;
}

const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
  if (url.host === "docs.polymarket.com" && url.pathname === "/changelog.md") {
    return new Response(CHANGELOG, { headers: { "content-type": "text/markdown" } });
  }
  const body = route(url, init);
  if (body === undefined) {
    return new Response(JSON.stringify({ error: "not found" }), {
      status: 404,
      headers: { "content-type": "application/json" },
    });
  }
  return new Response(JSON.stringify(body), {
    headers: { "content-type": "application/json" },
  });
}) as typeof fetch;

/** 连上就回一份所订 token 的盘口快照。 */
const bookSocket: WsFactory = () => {
  const ws: WsLike = {
    onopen: null,
    onmessage: null,
    onerror: null,
    onclose: null,
    send(data: string) {
      const asset = (JSON.parse(data) as { assets_ids: string[] }).assets_ids[0];
      setTimeout(() =>
        ws.onmessage?.({
          data: JSON.stringify([{ event_type: "book", asset_id: asset, bids: [], asks: [] }]),
        }),
      );
    },
    close() {},
  };
  setTimeout(() => ws.onopen?.({}));
  return ws;
};

const deadSocket: WsFactory = () => {
  const ws: WsLike = {
    onopen: null,
    onmessage: null,
    onerror: null,
    onclose: null,
    send() {},
    close() {},
  };
  setTimeout(() => ws.onerror?.({}));
  return ws;
};

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("runCanary against a fake upstream", () => {
  it("passes every probe when each route answers in the shape the parsers read", async () => {
    const run = await runCanary({ fetch: fakeFetch, wsFactory: bookSocket, gapMs: 0 });
    const notPass = run.probes
      .filter((p) => p.status !== "pass")
      .map((p) => ({ id: p.id, skip: p.skipReason, findings: p.findings }));
    expect(notPass).toEqual([]);
    expect(run.probes.map((p) => p.id)).toEqual(PROBES.map((p) => p.id));
    expect(canaryStatus(run.probes)).toBe("pass");
    expect(run.requests).toBeGreaterThan(PROBES.length);
    // 跑完把全局 fetch 换回来
    expect(globalThis.fetch).toBe(realFetch);
  });

  it("fails cleanly when every route answers 410, and skips what depends on it", async () => {
    const gone = (async () =>
      new Response(JSON.stringify({ error: "gone" }), {
        status: 410,
        headers: { "content-type": "application/json" },
      })) as unknown as typeof fetch;
    const run = await runCanary({
      fetch: gone,
      wsFactory: deadSocket,
      gapMs: 0,
      wsTimeoutMs: 200,
    });
    const byId = new Map(run.probes.map((p) => [p.id, p]));
    expect(canaryStatus(run.probes)).toBe("fail");
    expect(byId.get("trades")?.status).toBe("fail");
    expect(byId.get("trades")?.findings.map((f) => f.code)).toContain(
      "http410:data-api.polymarket.com/v2/trades",
    );
    expect(byId.get("activity")?.status).toBe("skip");
    expect(byId.get("activity")?.skipReason).toContain("取样钱包");
    expect(byId.get("rpc")?.findings.map((f) => f.code)).toContain("rpc_all_down");
    // 文档站读不到只是提醒
    expect(byId.get("changelog")?.status).toBe("warn");
    expect(renderReport(run)).toContain("个探针失败");
    expect(globalThis.fetch).toBe(realFetch);
  });

  it("turns a hung probe into a timeout finding and moves on", async () => {
    const hung: Probe = {
      id: "hung",
      group: "data-api",
      label: "hangs",
      run: () => new Promise(() => {}),
    };
    const ok: Probe = { id: "ok", group: "data-api", label: "ok", run: async () => {} };
    const run = await runCanary({ probes: [hung, ok], probeTimeoutMs: 50, gapMs: 0 });
    expect(run.probes.map((p) => [p.id, p.status])).toEqual([
      ["hung", "fail"],
      ["ok", "pass"],
    ]);
    expect(run.probes[0].findings[0].code).toBe("timeout");
  });
});

describe("the WebSocket probe", () => {
  // 只跑「找涨跌 token」和 WS 两个探针:前者给后者夹具。
  const wsOnly = PROBES.filter((p) => p.id === "gamma-updown" || p.id === "clob-ws");
  const socket =
    (behave: (ws: WsLike) => void): WsFactory =>
    () => {
      const ws: WsLike = {
        onopen: null,
        onmessage: null,
        onerror: null,
        onclose: null,
        send() {},
        close() {},
      };
      setTimeout(() => behave(ws));
      return ws;
    };
  const runWs = (wsFactory: WsFactory) =>
    runCanary({ fetch: fakeFetch, wsFactory, gapMs: 0, wsTimeoutMs: 50, probes: wsOnly }).then(
      (run) => run.probes.find((p) => p.id === "clob-ws")!,
    );

  it("reports a socket error once", async () => {
    const p = await runWs(deadSocket);
    expect(p.status).toBe("fail");
    expect(p.findings.map((f) => f.code)).toEqual(["ws_error"]);
  });

  it("fails a socket that closes before the snapshot, with its close code", async () => {
    const p = await runWs(socket((ws) => ws.onclose?.({ code: 1006 })));
    expect(p.findings.map((f) => [f.severity, f.code])).toEqual([["fail", "ws_closed"]]);
    expect(p.findings[0].message).toContain("1006");
  });

  it("only warns when the socket stays silent (the site retries on its own)", async () => {
    const p = await runWs(socket((ws) => ws.onopen?.({})));
    expect(p.findings.map((f) => [f.severity, f.code])).toEqual([["warn", "ws_no_book"]]);
  });

  it("fails a snapshot without bid and ask arrays", async () => {
    const p = await runWs(
      socket((ws) => {
        ws.onopen?.({});
        ws.onmessage?.({ data: JSON.stringify({ event_type: "book", asset_id: "901" }) });
      }),
    );
    expect(p.findings.map((f) => f.code)).toEqual(["ws_book_shape"]);
  });
});

describe("pickMarketFixture", () => {
  const t = (over: Partial<Trade>): Trade => ({
    proxyWallet: WALLET,
    side: "BUY",
    asset: "111",
    conditionId: CID,
    size: 10_000,
    price: 0.6,
    timestamp: NOW - 1_200,
    title: "m",
    slug: "m",
    eventSlug: "e",
    outcome: "Yes",
    outcomeIndex: 0,
    transactionHash: "0x1",
    ...over,
  });

  it("prefers the newest buy that is at least 15 minutes old", () => {
    const fx = pickMarketFixture(
      [
        t({ timestamp: NOW - 60, transactionHash: "0xfresh" }),
        t({ side: "SELL", transactionHash: "0xsell" }),
        t({ transactionHash: "0xold" }),
      ],
      NOW,
    );
    expect(fx?.market.txHash).toBe("0xold");
    expect(fx?.wallet).toBe(WALLET);
  });

  it("falls back to the newest buy, and skips rows it cannot use", () => {
    const fx = pickMarketFixture(
      [
        t({ timestamp: NOW - 30, slug: "", transactionHash: "0xnoslug" }),
        t({ timestamp: NOW - 60, transactionHash: "0xfresh" }),
      ],
      NOW,
    );
    expect(fx?.market.txHash).toBe("0xfresh");
    expect(pickMarketFixture([t({ conditionId: "0x03" })], NOW)).toBeNull();
  });
});

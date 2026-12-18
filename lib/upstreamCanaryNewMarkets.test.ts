import { describe, expect, it } from "vitest";
import {
  NEW_MARKETS_PASS_ENV,
  PROBES,
  analyzeWsFeatures,
  runCanary,
  type Probe,
} from "./upstreamCanaryProbes";
import type { WsFactory, WsLike } from "./updown/recorder";

// 新盘雷达（T36）的探针 ws-market-features：只在 PR 上跑；怎么数三种扩展事件和缺的字段。

const CID = "0x" + "a".repeat(64);
const NEW_MARKET = {
  event_type: "new_market",
  id: "1",
  question: "Q?",
  market: CID,
  slug: "q",
  assets_ids: ["1", "2"],
  outcomes: ["Yes", "No"],
  event_message: { slug: "e", title: "E" },
  timestamp: "1766000000000",
};

describe("ws-market-features", () => {
  it("只在 CANARY_NEW_MARKETS_PASS=1 时跑", () => {
    expect(
      PROBES.filter((p) => p.optIn === NEW_MARKETS_PASS_ENV).map((p) => p.id),
    ).toEqual(["ws-market-features"]);
  });

  it("analyzeWsFeatures：按类型计数、缺字段、event_message.slug、样本", () => {
    const s = analyzeWsFeatures([
      NEW_MARKET,
      [{ ...NEW_MARKET, assets_ids: [], event_message: undefined }],
      {
        event_type: "market_resolved",
        market: CID,
        winning_asset_id: "1",
        timestamp: "1",
      },
      {
        event_type: "best_bid_ask",
        asset_id: "1",
        best_bid: "0.4",
        best_ask: "0.42",
      },
      { event_type: "price_change" },
    ]);
    expect(s.messages).toBe(5);
    expect(s.byType).toEqual({
      new_market: 2,
      market_resolved: 1,
      best_bid_ask: 1,
      price_change: 1,
    });
    expect(s.newMarket).toMatchObject({
      count: 2,
      missing: ["assets_ids"],
      eventSlug: 1,
    });
    expect(s.resolved).toMatchObject({
      count: 1,
      missing: ["winning_outcome"],
    });
    expect(s.bestBidAsk.count).toBe(1);
  });

  it("照引擎的方式订阅；收到 new_market 不报提醒，一个都没收到报提醒", async () => {
    const sent: string[] = [];
    const socket =
      (frames: unknown[]): WsFactory =>
      () => {
        const ws: WsLike = {
          onopen: null,
          onmessage: null,
          onerror: null,
          onclose: null,
          send(d: string) {
            sent.push(d);
            for (const f of frames) ws.onmessage?.({ data: JSON.stringify(f) });
          },
          close() {},
        };
        setTimeout(() => ws.onopen?.({}));
        return ws;
      };
    const seed: Probe = {
      id: "seed",
      group: "clob",
      label: "seed",
      async run(c) {
        c.fx.updownToken = "T1";
      },
    };
    const probes = [
      seed,
      ...PROBES.filter((p) => p.id === "ws-market-features"),
    ];
    const pause = () => new Promise<void>((r) => setTimeout(r, 20));
    const ok = await runCanary({
      probes,
      gapMs: 0,
      env: { [NEW_MARKETS_PASS_ENV]: "1" },
      wsFactory: socket([NEW_MARKET]),
      pause,
    });
    expect(JSON.parse(sent[0])).toEqual({
      assets_ids: ["T1"],
      type: "market",
      custom_feature_enabled: true,
      initial_dump: false,
    });
    expect(ok.probes[1].findings.filter((f) => f.severity !== "info")).toEqual(
      [],
    );
    const quiet = await runCanary({
      probes,
      gapMs: 0,
      env: { [NEW_MARKETS_PASS_ENV]: "1" },
      wsFactory: socket([{ event_type: "best_bid_ask", asset_id: "T1" }]),
      pause,
    });
    expect(quiet.probes[1].findings.map((f) => f.code)).toContain(
      "ws_no_new_market",
    );
  });
});

import { describe, expect, it } from "vitest";
import {
  PROBES,
  SPORTS_PASS_ENV,
  analyzeSportsFrames,
  runCanary,
  type Probe,
} from "./upstreamCanaryProbes";
import type { WsFactory, WsLike } from "./updown/recorder";

// 比分流（T38）的探针 ws-sports：只在 PR 上跑；怎么数消息、字段和 slug。

const MSG = {
  slug: "nba-lal-bos-2026-12-18",
  leagueAbbreviation: "nba",
  homeTeam: "BOS",
  awayTeam: "LAL",
  status: "InProgress",
  score: "98-94",
  period: "Q4",
  elapsed: "05:12",
  live: true,
};

describe("ws-sports", () => {
  it("只在 CANARY_SPORTS_PASS=1 时跑", () => {
    expect(
      PROBES.filter((p) => p.optIn === SPORTS_PASS_ENV).map((p) => p.id),
    ).toEqual(["ws-sports"]);
  });

  it("analyzeSportsFrames：ping 不算，slug / gameId / score 分别数", () => {
    const s = analyzeSportsFrames([
      "ping",
      MSG,
      [{ ...MSG, slug: undefined, gameId: 5127839, score: undefined }],
      { hello: 1 },
      MSG,
    ]);
    expect(s.messages).toBe(4);
    expect(s.parsed).toBe(3);
    expect(s.withSlug).toBe(2);
    expect(s.withGameId).toBe(1);
    expect(s.withScore).toBe(2);
    expect(s.slugs).toEqual(["nba-lal-bos-2026-12-18"]);
    expect(s.leagues).toEqual({ nba: 3 });
  });

  it("回 pong；收不到比分报提醒；没有 slug 报失败", async () => {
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
          },
          close() {},
        };
        setTimeout(() => {
          ws.onopen?.({});
          ws.onmessage?.({ data: "ping" });
          for (const f of frames) ws.onmessage?.({ data: JSON.stringify(f) });
        });
        return ws;
      };
    const probes: Probe[] = PROBES.filter((p) => p.id === "ws-sports");
    const pause = () => new Promise<void>((r) => setTimeout(r, 20));
    const quiet = await runCanary({
      probes,
      gapMs: 0,
      env: { [SPORTS_PASS_ENV]: "1" },
      wsFactory: socket([]),
      pause,
    });
    expect(sent).toContain("pong");
    expect(quiet.probes[0].findings.map((f) => f.code)).toContain(
      "sports_silent",
    );
    const noSlug = await runCanary({
      probes,
      gapMs: 0,
      env: { [SPORTS_PASS_ENV]: "1" },
      wsFactory: socket([{ ...MSG, slug: undefined, gameId: 1 }]),
      pause,
    });
    expect(noSlug.probes[0].findings.map((f) => f.code)).toContain(
      "sports_no_slug",
    );
  });
});

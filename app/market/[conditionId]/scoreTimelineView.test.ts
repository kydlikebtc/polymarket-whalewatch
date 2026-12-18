import { describe, expect, it } from "vitest";
import type { MarketScores } from "../../../lib/liveEdge";
import { timelineEntries } from "./scoreTimelineView";

const row = (ts: number, score: string, srcTs: number | null = null) => ({
  ts,
  srcTs,
  score,
  homeScore: null,
  awayScore: null,
  period: "Q1",
  elapsed: null,
  status: "InProgress",
  live: true,
  ended: false,
  change: "score" as const,
});

describe("timelineEntries", () => {
  it("比分和大单按时间排；同一秒比分在前；比分时刻先看上游 last_update", () => {
    const s: MarketScores = {
      conditionId: "0x",
      eventSlug: "e",
      timeline: {
        eventSlug: "e",
        league: "nba",
        home: "BOS",
        away: "LAL",
        rows: [row(100, "0-0"), row(210, "2-0", 200)],
      },
      trades: [
        {
          alertId: 7,
          type: "large",
          at: 200,
          wallet: "0xw",
          outcome: "BOS",
          side: "BUY",
          price: 0.6,
          usd: 1000,
          afterScore: { at: 200, score: "2-0", lagSec: 0 },
        },
        {
          alertId: 3,
          type: "smart",
          at: 150,
          wallet: "0xw",
          outcome: "BOS",
          side: "BUY",
          price: 0.5,
          usd: 1000,
          afterScore: null,
        },
      ],
      truncated: false,
      windowSec: 30,
      caveat: "",
    };
    expect(timelineEntries(s).map((e) => [e.kind, e.at])).toEqual([
      ["score", 100],
      ["trade", 150],
      ["score", 200],
      ["trade", 200],
    ]);
  });
});

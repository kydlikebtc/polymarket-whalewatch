import { describe, expect, it } from "vitest";
import {
  parseUsEvents,
  slugCandidates,
  summarizeUsMatch,
  titleSimilarity,
  usAmount,
  usGatewayUrl,
  type IntlEventLite,
} from "./usGateway";

// 美国站探针（T43）的读法和按 slug 配对的口径。

describe("美国站网关读法", () => {
  it("地址带查询参数", () => {
    expect(usGatewayUrl("/v1/events", { limit: 100, active: true })).toBe(
      "https://gateway.polymarket.us/v1/events?limit=100&active=true",
    );
  });

  it("事件：认 {events:[...]}，没有 slug 或 id 的丢掉，日期按 eventDate → startTime → endDate", () => {
    const ev = parseUsEvents({
      events: [
        {
          id: 12,
          slug: "nfl-sf-lac-2026-12-18",
          title: "49ers vs. Chargers",
          category: "sports",
          eventDate: "2026-12-18",
          gameId: 90121,
          markets: [{}, {}],
        },
        { id: "13", slug: "", title: "x" },
        { slug: "no-id" },
        "junk",
        {
          id: "14",
          slug: "fed-jan",
          title: "Fed in January",
          endDate: "2027-01-28T19:00:00Z",
        },
      ],
    });
    expect(ev.map((e) => e.slug)).toEqual(["nfl-sf-lac-2026-12-18", "fed-jan"]);
    expect(ev[0]).toMatchObject({
      id: "12",
      gameId: "90121",
      markets: 2,
      category: "sports",
    });
    expect(ev[0].dateSec).toBe(Date.UTC(2026, 11, 18) / 1000);
    expect(ev[1].dateSec).toBe(Date.UTC(2027, 0, 28, 19) / 1000);
    expect(parseUsEvents(null)).toEqual([]);
  });

  it("价格对象 {value, currency}", () => {
    expect(usAmount({ value: "0.3390", currency: "USD" })).toBe(0.339);
    expect(usAmount({ value: "x" })).toBeNull();
    expect(usAmount(null)).toBeNull();
  });
});

describe("按 slug 配对", () => {
  it("候选 slug：原样，去掉日期后的短尾巴，再去掉产品代号前缀", () => {
    expect(slugCandidates("tec-mls-winner-2026-11-07-vwh")).toEqual([
      "tec-mls-winner-2026-11-07-vwh",
      "tec-mls-winner-2026-11-07",
      "mls-winner-2026-11-07-vwh",
      "mls-winner-2026-11-07",
    ]);
    expect(slugCandidates("Fed-Jan")).toEqual(["fed-jan"]);
    // 12-18 实读：旧体育事件带产品代号前缀，国际站同一场没有。
    expect(slugCandidates("aec-nfl-phi-gb-2025-11-10")).toEqual([
      "aec-nfl-phi-gb-2025-11-10",
      "nfl-phi-gb-2025-11-10",
    ]);
    expect(slugCandidates("mls-winner-2026-11-07")).toEqual([
      "mls-winner-2026-11-07",
    ]);
  });

  it("标题重合度", () => {
    expect(titleSimilarity("49ers vs. Chargers", "49ers vs Chargers")).toBe(1);
    expect(
      titleSimilarity("Fed decision in January", "Bitcoin above 100k"),
    ).toBe(0);
  });

  it("查到且标题、日期都对得上才算同一事件；同 slug 不同事单列", () => {
    const day = Date.UTC(2026, 11, 18) / 1000;
    const us = parseUsEvents({
      events: [
        {
          id: 1,
          slug: "nfl-sf-lac-2026-12-18-abc",
          title: "49ers vs. Chargers",
          category: "sports",
          eventDate: "2026-12-18",
        },
        {
          id: 2,
          slug: "fed-jan",
          title: "Fed decision in January",
          category: "economics",
        },
        {
          id: 3,
          slug: "nba-lal-bos-2026-12-18",
          title: "Lakers vs. Celtics",
          category: "sports",
          eventDate: "2026-12-18",
        },
        { id: 4, slug: "only-us", title: "Something", category: "sports" },
      ],
    });
    const intl = new Map<string, IntlEventLite>([
      [
        "nfl-sf-lac-2026-12-18",
        {
          slug: "nfl-sf-lac-2026-12-18",
          title: "49ers vs. Chargers",
          dateSec: day + 3600,
        },
      ],
      [
        "fed-jan",
        { slug: "fed-jan", title: "Fed decision in January?", dateSec: null },
      ],
      [
        "nba-lal-bos-2026-12-18",
        {
          slug: "nba-lal-bos-2026-12-18",
          title: "Lakers vs. Celtics",
          dateSec: day + 3 * 86_400,
        },
      ],
    ]);
    const m = summarizeUsMatch(us, intl);
    expect(m.checked).toBe(4);
    expect(m.slugHits).toBe(3);
    expect(m.confirmed).toBe(2);
    expect(m.conflicts).toHaveLength(1);
    expect(m.conflicts[0]).toContain("日期差一天以上");
    expect(m.byCategory).toEqual({
      sports: { checked: 3, hits: 2 },
      economics: { checked: 1, hits: 1 },
    });
  });
});

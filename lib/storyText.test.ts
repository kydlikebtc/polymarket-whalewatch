import { describe, expect, it } from "vitest";
import {
  storyCents,
  storyHeadline,
  storyPost,
  storyResult,
  storySpan,
  type StoryFacts,
} from "./storyText";
import { weightedLength } from "./xComposer";

const F: StoryFacts = {
  title: "Miami (OH) vs. Delaware",
  outcome: "Miami (OH)",
  usd: 458_979,
  shares: 882_652,
  vwap: 0.52,
  fills: 36,
  firstTs: 1_797_967_080,
  lastTs: 1_797_967_080 + 54 * 60,
};
const WON = { state: "won", price: 1 } as const;

describe("the story in words", () => {
  it("opens with time, buys and money", () => {
    expect(storyHeadline(F, "zh")).toBe("54 分钟，36 笔，$458,979");
    expect(storyHeadline(F, "en")).toBe("36 buys in 54 minutes: $458,979");
    const one = { ...F, fills: 1, lastTs: F.firstTs };
    expect(storyHeadline(one, "zh")).toBe("一笔 $458,979");
    expect(storyHeadline(one, "en")).toBe("One buy: $458,979");
    const burst = { ...F, fills: 5, lastTs: F.firstTs + 20 };
    expect(storyHeadline(burst, "zh")).toBe("5 笔，$458,979");
    expect(storyHeadline(burst, "en")).toBe("5 buys: $458,979");
  });

  it("writes spans as people say them", () => {
    expect(storySpan(59, "en")).toBeNull();
    expect(storySpan(60, "en")).toBe("1 minute");
    expect(storySpan(3 * 3600 + 1800, "en")).toBe("3.5 hours");
    expect(storySpan(2 * 3600, "zh")).toBe("2 小时");
    expect(storyCents(0.075)).toBe("7.5¢");
    expect(storyCents(0.52)).toBe("52¢");
  });

  it("says who was right, and says so when it lost", () => {
    expect(storyResult(F, WON, "zh")).toBe("押对了，拿到结算约赚 $424K");
    expect(storyResult(F, WON, "en")).toBe(
      "It won: about $424K up if held to settlement",
    );
    const lost = { state: "lost", price: 0 } as const;
    expect(storyResult(F, lost, "zh")).toBe("押错了，拿到结算约亏 $459K");
    expect(storyResult(F, lost, "en")).toContain("about $459K down");
    expect(storyResult(F, { state: "open", price: 0.61 }, "zh")).toBe(
      "还没结算，现价 61¢，账面赚 $79.4K",
    );
    expect(storyResult(F, { state: "unknown", price: null }, "en")).toBe(
      "Not settled yet",
    );
  });
});

describe("storyPost", () => {
  const url = "https://whalewatch.example/en/story/2026-12-24";

  it("fits one post in both languages, link counted as 23", () => {
    for (const lang of ["zh", "en"] as const) {
      for (const title of [F.title, "Will ".repeat(80) + "it happen?"]) {
        const text = storyPost({ ...F, title }, WON, lang, url, {
          category: "Sports",
          subcategory: "NCAA CBB",
        });
        expect(text).toContain(url);
        expect(
          weightedLength(text.replace(url, "u".repeat(23))),
        ).toBeLessThanOrEqual(280);
      }
    }
  });

  it("never starts with a mention: X would treat the post as a reply", () => {
    const text = storyPost(F, WON, "zh", url);
    expect(text).toContain("@Polymarket");
    expect(text.startsWith("@")).toBe(false);
    expect(text).toContain("#Polymarket");
  });

  it("drops links that hide in a market name", () => {
    const text = storyPost(
      { ...F, title: "Win at https://bad.example now" },
      WON,
      "en",
      url,
    );
    expect(text).not.toContain("bad.example");
  });
});

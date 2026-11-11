import { describe, expect, it } from "vitest";
import {
  SEARCH_MAX_QUERY,
  classifySearchInput,
  marketMatchesTokens,
  normalizeSearchQuery,
  searchInputHref,
  searchTokens,
} from "./searchRules";

const WALLET = "0x" + "aB".repeat(20);
const CID = "0x" + "Cd".repeat(32);

describe("classifySearchInput", () => {
  it("returns null for an empty input", () => {
    expect(classifySearchInput("")).toBeNull();
    expect(classifySearchInput("   ")).toBeNull();
  });

  it("recognizes a wallet address and lowercases it", () => {
    expect(classifySearchInput(`  ${WALLET} `)).toEqual({
      kind: "wallet",
      address: WALLET.toLowerCase(),
    });
  });

  it("accepts an address written entirely in capitals, 0X included", () => {
    expect(classifySearchInput(WALLET.toUpperCase())).toEqual({
      kind: "wallet",
      address: WALLET.toLowerCase(),
    });
    expect(classifySearchInput("0XAB12")).toMatchObject({
      kind: "text",
      hexPrefix: true,
    });
  });

  it("recognizes a conditionId", () => {
    expect(classifySearchInput(CID)).toEqual({
      kind: "market",
      conditionId: CID.toLowerCase(),
    });
  });

  it("sends a Polymarket event link to the event page", () => {
    for (const link of [
      "https://polymarket.com/event/fed-decision-in-december",
      "https://polymarket.com/event/fed-decision-in-december?tid=1731234567",
      "https://www.polymarket.com/event/fed-decision-in-december/",
      "polymarket.com/event/fed-decision-in-december#comments",
      "https://polymarket.com/zh/event/fed-decision-in-december",
    ]) {
      expect(classifySearchInput(link)).toEqual({
        kind: "event",
        slug: "fed-decision-in-december",
      });
    }
  });

  it("treats a market inside an event link as a lookup that remembers the event", () => {
    expect(
      classifySearchInput(
        "https://polymarket.com/event/fed-decision-in-december/fed-cuts-50-bps?tid=9",
      ),
    ).toEqual({
      kind: "lookup",
      slug: "fed-cuts-50-bps",
      eventSlug: "fed-decision-in-december",
    });
  });

  it("treats a bare market link as a lookup", () => {
    expect(
      classifySearchInput("https://polymarket.com/market/fed-cuts-50-bps"),
    ).toEqual({ kind: "lookup", slug: "fed-cuts-50-bps", eventSlug: null });
  });

  it("falls back to the last path segment on other Polymarket pages", () => {
    expect(
      classifySearchInput(
        "https://polymarket.com/sports/nba/games/nba-lal-bos-2026-11-10",
      ),
    ).toEqual({
      kind: "lookup",
      slug: "nba-lal-bos-2026-11-10",
      eventSlug: null,
    });
  });

  it("reads the wallet out of a profile link that carries an address", () => {
    expect(
      classifySearchInput(`https://polymarket.com/profile/${WALLET}`),
    ).toEqual({ kind: "wallet", address: WALLET.toLowerCase() });
    expect(classifySearchInput(`https://polymarket.com/@${WALLET}`)).toEqual({
      kind: "wallet",
      address: WALLET.toLowerCase(),
    });
  });

  it("says so when a profile link carries only a name", () => {
    expect(classifySearchInput("https://polymarket.com/@quietharbor")).toEqual({
      kind: "profile-name",
      name: "quietharbor",
    });
    expect(
      classifySearchInput("https://polymarket.com/profile/@quietharbor"),
    ).toEqual({ kind: "profile-name", name: "quietharbor" });
  });

  it("reads the wallet out of a block-explorer address page", () => {
    expect(
      classifySearchInput(
        `https://polygonscan.com/address/${WALLET}#tokentxns`,
      ),
    ).toEqual({ kind: "wallet", address: WALLET.toLowerCase() });
  });

  it("recognizes this site's own paths and, given the host, its full links", () => {
    expect(classifySearchInput(`/wallet/${WALLET}`)).toEqual({
      kind: "wallet",
      address: WALLET.toLowerCase(),
    });
    expect(classifySearchInput("/event/fed-decision-in-december")).toEqual({
      kind: "event",
      slug: "fed-decision-in-december",
    });
    expect(
      classifySearchInput(
        `https://whalewatch.example/market/${CID}?tab=replay`,
        "whalewatch.example",
      ),
    ).toEqual({ kind: "market", conditionId: CID.toLowerCase() });
  });

  it("does not trust a look-alike host", () => {
    const hit = classifySearchInput(
      "https://polymarket.com.evil.example/event/fed-decision-in-december",
    );
    expect(hit?.kind).toBe("text");
    const own = classifySearchInput(
      `https://evil.example/market/${CID}`,
      "whalewatch.example",
    );
    expect(own?.kind).toBe("text");
  });

  it("strips the brackets, quotes and sentence punctuation a chat copy brings along", () => {
    expect(
      classifySearchInput(
        "（https://polymarket.com/event/fed-decision-in-december）。",
      ),
    ).toEqual({ kind: "event", slug: "fed-decision-in-december" });
    expect(classifySearchInput(`"${WALLET}",`)).toEqual({
      kind: "wallet",
      address: WALLET.toLowerCase(),
    });
  });

  it("treats everything else as a search term", () => {
    expect(classifySearchInput("  bitcoin   100k ")).toEqual({
      kind: "text",
      q: "bitcoin 100k",
      slugLike: false,
      hexPrefix: false,
    });
    expect(classifySearchInput("fed-decision-in-december")).toEqual({
      kind: "text",
      q: "fed-decision-in-december",
      slugLike: true,
      hexPrefix: false,
    });
    expect(classifySearchInput("javascript:alert(1)")?.kind).toBe("text");
  });

  it("marks a partial 0x string as a hex prefix only when it is long enough", () => {
    expect(classifySearchInput("0x12ab")).toMatchObject({
      kind: "text",
      hexPrefix: true,
    });
    expect(classifySearchInput("0x12")).toMatchObject({
      kind: "text",
      hexPrefix: false,
    });
    // 41 位:不是地址,当成半截。
    expect(classifySearchInput(WALLET.slice(0, 41))).toMatchObject({
      kind: "text",
      hexPrefix: true,
    });
  });
});

describe("normalizeSearchQuery and searchTokens", () => {
  it("collapses whitespace and cuts the query to its maximum length", () => {
    expect(normalizeSearchQuery("  a \n b\t c ")).toBe("a b c");
    expect(normalizeSearchQuery("x".repeat(200))).toHaveLength(
      SEARCH_MAX_QUERY,
    );
  });

  it("splits into lowercase words", () => {
    expect(searchTokens(" Fed  DECISION ")).toEqual(["fed", "decision"]);
    expect(searchTokens("   ")).toEqual([]);
  });
});

describe("marketMatchesTokens", () => {
  const hay = "will the fed cut rates in december?\nfed decision\nfed-cut-dec";
  // An id that happens to hold the letters "fed" and "ace".
  const id = "0x12ab" + "0".repeat(52) + "fedace00";

  it("needs every word to appear in the names", () => {
    expect(marketMatchesTokens(hay, id, ["fed"])).toBe(true);
    expect(marketMatchesTokens(hay, id, ["fed", "december"])).toBe(true);
    expect(marketMatchesTokens(hay, id, ["fed", "lakers"])).toBe(false);
    expect(marketMatchesTokens(hay, id, [])).toBe(true);
  });

  it("does not search the conditionId as plain text", () => {
    expect(marketMatchesTokens("lakers vs celtics", id, ["fed"])).toBe(false);
    expect(marketMatchesTokens("lakers vs celtics", id, ["ace"])).toBe(false);
    expect(marketMatchesTokens("lakers vs celtics", id, ["fedace00"])).toBe(
      false,
    );
  });

  it("lets a 0x word of four or more digits be the start of the conditionId", () => {
    expect(marketMatchesTokens("", id, ["0x12ab"])).toBe(true);
    expect(marketMatchesTokens("", id.toUpperCase(), ["0x12ab"])).toBe(true);
    expect(marketMatchesTokens("", id, [id])).toBe(true);
    expect(marketMatchesTokens("", id, ["0x12a"])).toBe(false);
    expect(marketMatchesTokens("", id, ["0x2ab0"])).toBe(false);
    expect(marketMatchesTokens("", id, ["0x12ab", "lakers"])).toBe(false);
    expect(marketMatchesTokens("lakers", id, ["0x12ab", "lakers"])).toBe(true);
  });
});

describe("searchInputHref", () => {
  it("builds a path on this site from the recognized pieces", () => {
    expect(
      searchInputHref({ kind: "wallet", address: WALLET.toLowerCase() }),
    ).toBe(`/wallet/${WALLET.toLowerCase()}`);
    expect(
      searchInputHref({ kind: "market", conditionId: CID.toLowerCase() }),
    ).toBe(`/market/${CID.toLowerCase()}`);
    expect(searchInputHref({ kind: "event", slug: "a.b_c-d" })).toBe(
      "/event/a.b_c-d",
    );
  });

  it("has no path for an input that needs a lookup first or cannot be opened", () => {
    expect(
      searchInputHref({ kind: "lookup", slug: "x-y", eventSlug: null }),
    ).toBeNull();
    expect(searchInputHref({ kind: "profile-name", name: "x" })).toBeNull();
    expect(
      searchInputHref({
        kind: "text",
        q: "x",
        slugLike: false,
        hexPrefix: false,
      }),
    ).toBeNull();
  });

  it("never yields anything but a path on this site, whatever was pasted", () => {
    for (const raw of [
      "https://polymarket.com/event/..%2F..%2Fadmin",
      "https://polymarket.com/event/%2F%2Fevil.example",
      "/event/..",
      "//evil.example/event/x",
      "https://polymarket.com/event/a b",
    ]) {
      const hit = classifySearchInput(raw);
      const href = hit ? searchInputHref(hit) : null;
      if (href != null) {
        expect(href).toMatch(/^\/(wallet|market|event)\/[A-Za-z0-9._%-]+$/);
        expect(href.includes("..")).toBe(false);
      }
    }
  });
});

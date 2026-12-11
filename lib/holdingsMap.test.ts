import { describe, expect, it } from "vitest";
import { openDb } from "./db";
import {
  buildHoldingsMap,
  MAP_PER_WALLET,
  MAP_TILES,
  MAP_WALLETS,
  readHoldingsMap,
} from "./holdingsMap";
import type { HoldingMarket, HoldingSide, SideWallet } from "./smartPositions";

const wallet = (
  addr: string,
  valueUsd: number,
  costUsd: number,
  name: string | null = null,
): SideWallet => ({
  wallet: addr,
  name,
  valueUsd,
  costUsd,
  size: valueUsd * 2,
  avgPrice: 0.5,
  unrealizedUsd: valueUsd - costUsd,
  firstEntryAt: null,
  lastEventAt: null,
  otherSideUsd: null,
  score: null,
  isWhitelist: false,
});

const side = (outcomeIndex: 0 | 1, wallets: SideWallet[]): HoldingSide => {
  const valueUsd = wallets.reduce((a, w) => a + w.valueUsd, 0);
  const costUsd = wallets.reduce((a, w) => a + w.costUsd, 0);
  return {
    outcomeIndex,
    outcome: outcomeIndex === 0 ? "Yes" : "No",
    walletCount: wallets.length,
    valueUsd,
    costUsd,
    size: 0,
    avgPrice: null,
    curPrice: null,
    unrealizedUsd: valueUsd - costUsd,
    firstEntryMin: null,
    firstEntryMax: null,
    entryComplete: false,
    rankUsd: valueUsd,
    topShare: 1,
    wallets,
  };
};

const market = (
  cid: string,
  eventSlug: string,
  sides: HoldingSide[],
): HoldingMarket => ({
  conditionId: cid,
  title: `Market ${cid}`,
  slug: cid,
  eventSlug,
  eventTitle: "",
  groupItemTitle: "",
  endDate: null,
  sides,
  hedged: [],
});

describe("buildHoldingsMap", () => {
  const markets = [
    market("0xa", "ev-sports", [
      side(0, [
        wallet("w1", 30_000, 20_000, "Theo"),
        wallet("w2", 10_000, 12_000),
      ]),
      side(1, [wallet("w3", 5000, 5000)]),
    ]),
    market("0xb", "ev-politics", [side(0, [wallet("w1", 50_000, 40_000)])]),
    market("0xc", "ev-none", [side(1, [wallet("w2", 8000, 4000)])]),
  ];
  const cat = (slug: string): string | null =>
    slug === "ev-sports"
      ? "Sports"
      : slug === "ev-politics"
        ? "Politics"
        : null;

  it("groups market sides by the event's category, largest group first", () => {
    const m = buildHoldingsMap(markets, cat);
    expect(m.byCat.map((g) => [g.key, g.category])).toEqual([
      ["Politics", "Politics"],
      ["Sports", "Sports"],
      ["other", null],
    ]);
    expect(
      m.byCat[1].tiles.map((x) => [
        x.conditionId,
        x.outcomeIndex,
        x.valueUsd,
        x.wallets,
      ]),
    ).toEqual([
      ["0xa", 0, 40_000, 2],
      ["0xa", 1, 5000, 1],
    ]);
    expect(m.byCat[1].tiles[0].unrealizedUsd).toBe(8000);
    expect(m.sides).toBe(4);
  });

  it("groups each wallet's positions, with the whole wallet's totals", () => {
    const m = buildHoldingsMap(markets, cat);
    expect(
      m.byWallet.map((g) => [
        g.wallet,
        g.name,
        g.valueUsd,
        g.costUsd,
        g.positions,
      ]),
    ).toEqual([
      ["w1", "Theo", 80_000, 60_000, 2],
      ["w2", null, 18_000, 16_000, 2],
      ["w3", null, 5000, 5000, 1],
    ]);
    expect(m.byWallet[0].tiles.map((x) => x.conditionId)).toEqual([
      "0xb",
      "0xa",
    ]);
    expect(m.byWallet[1].unrealizedUsd).toBe(2000);
    expect(m.wallets).toBe(3);
  });

  it("caps the tiles, the wallets and each wallet's tiles", () => {
    const many: HoldingMarket[] = [];
    for (let k = 0; k < MAP_TILES * 3; k++) {
      many.push(
        market(`0x${k}`, "ev", [
          side(0, [wallet(`w${k % (MAP_WALLETS + 3)}`, 1000 + k, 1000)]),
        ]),
      );
    }
    const m = buildHoldingsMap(many, () => "Crypto");
    expect(m.byCat).toHaveLength(1);
    expect(m.byCat[0].tiles).toHaveLength(MAP_TILES);
    // 最大的先给。
    expect(m.byCat[0].tiles[0].valueUsd).toBe(1000 + MAP_TILES * 3 - 1);
    expect(m.sides).toBe(MAP_TILES * 3);
    expect(m.byWallet).toHaveLength(MAP_WALLETS);
    expect(m.byWallet[0].tiles).toHaveLength(MAP_PER_WALLET);
    expect(m.byWallet[0].positions).toBeGreaterThan(MAP_PER_WALLET);
    expect(m.wallets).toBe(MAP_WALLETS + 3);
  });

  it("writes a multi-outcome market's option name on its tile, the full question stays in title", () => {
    const [first, ...rest] = markets;
    const m = buildHoldingsMap(
      [
        { ...first, eventTitle: "Who wins?", groupItemTitle: "Option A" },
        ...rest,
      ],
      cat,
    );
    const tiles = m.byCat.flatMap((g) => g.tiles);
    const t = tiles.find((x) => x.conditionId === first.conditionId)!;
    expect(t.short).toBe("Option A");
    expect(t.title).toBe(first.title);
    const other = tiles.find((x) => x.conditionId !== first.conditionId)!;
    expect(other.short).toBe(other.title);
  });

  it("is empty without a snapshot", () => {
    expect(buildHoldingsMap([], cat)).toEqual({
      byCat: [],
      byWallet: [],
      sides: 0,
      wallets: 0,
    });
  });
});

describe("readHoldingsMap", () => {
  it("reads categories from event_category and keeps one copy per snapshot", () => {
    const db = openDb(":memory:");
    db.prepare(
      "INSERT INTO event_category (event_slug, category, subcategory, fetched_at) VALUES (?, ?, NULL, 1)",
    ).run("ev-sports", "Sports");
    const markets = [
      market("0xa", "ev-sports", [side(0, [wallet("w1", 100, 50)])]),
      market("0xb", "ev-missing", [side(0, [wallet("w1", 80, 50)])]),
    ];
    const a = readHoldingsMap(db, markets);
    expect(a.byCat.map((g) => g.key)).toEqual(["Sports", "other"]);
    expect(readHoldingsMap(db, markets)).toBe(a);
    expect(readHoldingsMap(db, [...markets])).not.toBe(a);
    db.close();
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";
import {
  composeMarketHolders,
  fetchMarketHolders,
  fetchOpenInterest,
  HOLDERS_PER_SIDE,
  NEG_RISK_NO_BURN_ADDRESS,
  parseHoldersBody,
  parseOpenInterest,
  type RawHolderGroup,
  sidePrice,
} from "./marketHolders";
import type { SmartTag } from "./smartWallets";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const CID = `0x${"c5".repeat(32)}`;
const YES = "1037";
const NO = "2586";
const w = (n: number) => `0x${n.toString(16).padStart(40, "0")}`;

// 行的形状照 2026-11-03 线上 /v2/holders?include_pnl=true 实测(数值取自
// 「2026 Balance of Power」那个负风险市场,截短了)。
const row = (over: Record<string, unknown> = {}) => ({
  proxy_wallet: w(1),
  bio: "",
  token_id: YES,
  pseudonym: "Fantastic-Dip-Middle",
  amount: 2895931.125,
  display_username_public: true,
  outcome_index: 0,
  name: "colombiaman",
  profile_image: "",
  profile_image_optimized: "",
  verified: false,
  avg_price: 0.0631,
  entry_cost_usdc: 176196.78,
  current_price: 0.055,
  current_value: 159276.2118,
  realized_pnl: 0.0,
  unrealized_pnl: -16920.5682,
  total_pnl: -16920.5682,
  ...over,
});

describe("parseHoldersBody", () => {
  it("groups by token_id (not array position), sums served rows, sorts by shares", () => {
    const groups = parseHoldersBody({
      data: [
        { token_id: YES, holders: [row({ proxy_wallet: w(1), amount: 10 })] },
        {
          token_id: NO,
          holders: [row({ proxy_wallet: w(3), token_id: NO, amount: 7 })],
        },
        // 同一个 token 的第二段(翻页时会这样)要并进同一组
        { token_id: YES, holders: [row({ proxy_wallet: w(2), amount: 30 })] },
      ],
      pagination: { has_more: false, next_cursor: null },
    });
    expect(groups.map((g) => g.tokenId)).toEqual([YES, NO]);
    const yes = groups[0];
    expect(yes.served).toBe(2);
    expect(yes.holders.map((h) => [h.wallet, h.shares])).toEqual([
      [w(2), 30],
      [w(1), 10],
    ]);
  });

  it("skips bad rows one by one, drops zero shares and repeated wallets", () => {
    const [g] = parseHoldersBody({
      data: [
        {
          token_id: YES,
          holders: [
            row({ proxy_wallet: "not-a-wallet" }),
            row({ proxy_wallet: w(2), amount: "abc" }),
            row({ proxy_wallet: w(3), amount: 0 }),
            row({ proxy_wallet: "0xBF546C698F650B7B1D85BC25842732A3710387C4" }),
            // 同一钱包(大小写不同)重复 → 保留第一条
            row({
              proxy_wallet: "0xbf546c698f650b7b1d85bc25842732a3710387c4",
              amount: 5,
            }),
            null,
          ],
        },
        { token_id: "", holders: [row()] }, // 坏组整组跳过
        "junk",
      ],
    });
    expect(g.served).toBe(6);
    expect(g.holders).toHaveLength(1);
    expect(g.holders[0].wallet).toBe(
      "0xbf546c698f650b7b1d85bc25842732a3710387c4",
    );
    expect(g.holders[0].shares).toBe(2895931.125);
  });

  it("reads numeric strings, treats unreadable optional numbers as missing", () => {
    const [g] = parseHoldersBody({
      data: [
        {
          token_id: YES,
          holders: [
            row({
              amount: "1000",
              entry_cost_usdc: "50.5",
              current_value: null,
              current_price: "0.06",
              unrealized_pnl: "n/a",
            }),
          ],
        },
      ],
    });
    const h = g.holders[0];
    expect(h.shares).toBe(1000);
    expect(h.entryCostUsd).toBe(50.5);
    expect(h.valueUsd).toBeCloseTo(60); // current_value 缺 → 股数 × 现价
    expect(h.unrealizedPnlUsd).toBeNull();
  });

  it("names: a chosen name, else the pseudonym; never the auto 0x…-timestamp name", () => {
    const names = parseHoldersBody({
      data: [
        {
          token_id: YES,
          holders: [
            row({ proxy_wallet: w(1), amount: 6, name: "colombiaman" }),
            row({
              proxy_wallet: w(2),
              amount: 5,
              name: `0x2c335066FE58fe9237c3d3Dc7b275C2a034a0563-1759935795465`,
              pseudonym: "Substantial-Service",
            }),
            row({
              proxy_wallet: w(3),
              amount: 4,
              display_username_public: false,
              name: "hidden",
              pseudonym: "Wry-Dot",
            }),
            row({ proxy_wallet: w(4), amount: 3, name: "", pseudonym: "" }),
            row({ proxy_wallet: w(5), amount: 2, name: "x".repeat(60) }),
          ],
        },
      ],
    })[0].holders.map((h) => h.name);
    expect(names).toEqual([
      "colombiaman",
      "Substantial-Service",
      "Wry-Dot",
      null,
      `${"x".repeat(40)}…`,
    ]);
  });

  it("outcome_index 999 (unlabelable) reads as missing", () => {
    const [g] = parseHoldersBody({
      data: [{ token_id: YES, holders: [row({ outcome_index: 999 })] }],
    });
    expect(g.holders[0].outcomeIndex).toBeNull();
  });

  it("anything that is not a v2 body reads as no groups", () => {
    expect(parseHoldersBody(null)).toEqual([]);
    expect(parseHoldersBody([row()])).toEqual([]);
    expect(parseHoldersBody({ data: null })).toEqual([]);
  });
});

describe("parseOpenInterest", () => {
  it("takes this market's row, case-insensitively", () => {
    expect(
      parseOpenInterest(
        {
          data: [
            {
              condition_id: CID.toUpperCase().replace("0X", "0x"),
              value: 7752125.84,
            },
          ],
        },
        CID,
      ),
    ).toBe(7752125.84);
  });

  it("never reads the GLOBAL row as this market's figure", () => {
    // 实测:两个 id 的 CSV 会静默退回这一行
    expect(
      parseOpenInterest(
        { data: [{ condition_id: "GLOBAL", value: 369591012.52 }] },
        CID,
      ),
    ).toBeNull();
  });

  it("numeric strings count; negative or unreadable values are missing", () => {
    const one = (value: unknown) =>
      parseOpenInterest({ data: [{ condition_id: CID, value }] }, CID);
    expect(one("3918.09")).toBeCloseTo(3918.09);
    expect(one(0)).toBe(0);
    expect(one(-1)).toBeNull();
    expect(one("abc")).toBeNull();
    expect(one(null)).toBeNull();
    expect(parseOpenInterest({ data: "x" }, CID)).toBeNull();
  });
});

// ---- compose ----------------------------------------------------------------

const holder = (
  wallet: string,
  shares: number,
  over: Partial<RawHolderGroup["holders"][number]> = {},
) => ({
  wallet,
  name: null,
  shares,
  outcomeIndex: null,
  entryCostUsd: shares * 0.5,
  valueUsd: shares * 0.6,
  unrealizedPnlUsd: shares * 0.1,
  ...over,
});

const tag = (over: Partial<SmartTag> = {}): SmartTag => ({
  score: 80,
  winRate: 0.7,
  netPnl: 1000,
  isWhitelist: true,
  ...over,
});

const META = { outcomes: ["Yes", "No"], clobTokenIds: [YES, NO] };

describe("composeMarketHolders", () => {
  it("drops the neg-risk NO burn address and re-ranks the side", () => {
    const view = composeMarketHolders(
      CID,
      [
        {
          tokenId: NO,
          served: 3,
          holders: [
            holder(NEG_RISK_NO_BURN_ADDRESS, 6806211, {
              entryCostUsd: 0,
              valueUsd: 6431869,
              unrealizedPnlUsd: 6431869,
            }),
            holder(w(2), 1509346),
            holder(w(3), 506588),
          ],
        },
      ],
      new Map(),
      META,
      null,
    );
    expect(view.burnAddressExcluded).toBe(true);
    const no = view.sides[0];
    expect(no.holders.map((h) => [h.wallet, h.rank])).toEqual([
      [w(2), 1],
      [w(3), 2],
    ]);
    expect(no.listedCount).toBe(2);
    expect(no.listedValueUsd).toBeCloseTo((1509346 + 506588) * 0.6);
  });

  it("labels sides from the gamma token ids and puts the first outcome first", () => {
    const view = composeMarketHolders(
      CID,
      [
        { tokenId: NO, served: 1, holders: [holder(w(1), 5)] },
        { tokenId: YES, served: 1, holders: [holder(w(2), 5)] },
      ],
      new Map(),
      META,
      null,
    );
    expect(view.sides.map((s) => [s.outcome, s.outcomeIndex])).toEqual([
      ["Yes", 0],
      ["No", 1],
    ]);
  });

  it("without gamma meta it falls back to the rows' outcome_index, unlabeled", () => {
    const view = composeMarketHolders(
      CID,
      [
        {
          tokenId: NO,
          served: 1,
          holders: [holder(w(1), 5, { outcomeIndex: 1 })],
        },
        {
          tokenId: YES,
          served: 1,
          holders: [holder(w(2), 5, { outcomeIndex: 0 })],
        },
        { tokenId: "999", served: 1, holders: [holder(w(3), 5)] },
      ],
      new Map(),
      null,
      null,
    );
    expect(
      view.sides.map((s) => [s.tokenId, s.outcomeIndex, s.outcome]),
    ).toEqual([
      [YES, 0, null],
      [NO, 1, null],
      ["999", null, null],
    ]);
  });

  it("flags a wallet that is on both sides, on both rows", () => {
    const hedger = w(9);
    const view = composeMarketHolders(
      CID,
      [
        {
          tokenId: YES,
          served: 2,
          holders: [holder(w(1), 900), holder(hedger, 535899)],
        },
        { tokenId: NO, served: 1, holders: [holder(hedger, 253151)] },
      ],
      new Map(),
      META,
      null,
    );
    expect(view.bothSidesWallets).toBe(1);
    const flags = view.sides.flatMap((s) =>
      s.holders.map((h) => [s.outcome, h.wallet, h.bothSides]),
    );
    expect(flags).toEqual([
      ["Yes", w(1), false],
      ["Yes", hedger, true],
      ["No", hedger, true],
    ]);
  });

  it("average price is entry cost / shares — the same fee-exclusive basis as the P&L", () => {
    // 线上同一行:avg_price 0.0631(含手续费),entry_cost 176196.78(不含)
    const view = composeMarketHolders(
      CID,
      [
        {
          tokenId: YES,
          served: 1,
          holders: [
            holder(w(1), 2895931.125, {
              entryCostUsd: 176196.78,
              valueUsd: 159276.2118,
              unrealizedPnlUsd: -16920.5682,
            }),
          ],
        },
      ],
      new Map(),
      META,
      null,
    );
    const h = view.sides[0].holders[0];
    expect(h.avgPrice).toBeCloseTo(176196.78 / 2895931.125, 8);
    expect(h.unrealizedPnlUsd).toBeCloseTo(-16920.5682);
  });

  it("a zero or missing cost basis means price and P&L are undecidable, not zero", () => {
    const view = composeMarketHolders(
      CID,
      [
        {
          tokenId: YES,
          served: 3,
          holders: [
            holder(w(1), 10, { entryCostUsd: 0, unrealizedPnlUsd: 6 }),
            holder(w(2), 9, { entryCostUsd: null, unrealizedPnlUsd: null }),
            // 有成本但上游没给盈亏 → 现值 − 成本
            holder(w(3), 8, {
              entryCostUsd: 4,
              valueUsd: 5,
              unrealizedPnlUsd: null,
            }),
          ],
        },
      ],
      new Map(),
      META,
      null,
    );
    const [a, b, c] = view.sides[0].holders;
    expect([a.avgPrice, a.unrealizedPnlUsd]).toEqual([null, null]);
    expect([b.avgPrice, b.unrealizedPnlUsd]).toEqual([null, null]);
    expect(c.avgPrice).toBeCloseTo(0.5);
    expect(c.unrealizedPnlUsd).toBeCloseTo(1);
  });

  it("tags pool wallets; market makers are labeled but left out of the smart-money totals", () => {
    const tags = new Map<string, SmartTag>([
      [w(1), tag({ score: 91, winRate: 0.66 })],
      [w(2), tag({ score: 40, isMarketMaker: true })],
    ]);
    const view = composeMarketHolders(
      CID,
      [
        {
          tokenId: YES,
          served: 3,
          holders: [
            holder(w(2), 1000, { valueUsd: 600 }),
            holder(w(1), 500, { valueUsd: 300 }),
            holder(w(3), 100, { valueUsd: 60 }),
          ],
        },
      ],
      tags,
      META,
      null,
    );
    const yes = view.sides[0];
    expect(yes.holders.map((h) => h.smart)).toEqual([
      { score: 40, winRate: 0.7, isMarketMaker: true },
      { score: 91, winRate: 0.66, isMarketMaker: false },
      null,
    ]);
    expect(yes.smartCount).toBe(1);
    expect(yes.smartValueUsd).toBe(300);
    expect(yes.listedValueUsd).toBe(960);
  });

  it("a side is capped when the upstream served the full limit", () => {
    const view = composeMarketHolders(
      CID,
      [
        { tokenId: YES, served: HOLDERS_PER_SIDE, holders: [holder(w(1), 5)] },
        { tokenId: NO, served: 99, holders: [holder(w(2), 5)] },
      ],
      new Map(),
      META,
      null,
    );
    expect(view.sides.map((s) => s.capped)).toEqual([true, false]);
  });

  describe("top-10 share of open interest", () => {
    // 12 个钱包,现值 1..12;w(12) 两边都持(另一边再 +100)
    const groups: RawHolderGroup[] = [
      {
        tokenId: YES,
        served: 12,
        holders: Array.from({ length: 12 }, (_, i) =>
          holder(w(i + 1), 100 - i, { valueUsd: i + 1 }),
        ),
      },
      {
        tokenId: NO,
        served: 1,
        holders: [holder(w(12), 50, { valueUsd: 100 })],
      },
    ];
    // 按钱包合并:w12 = 112,其余 1..11 → 前 10 = 112 + 11 + 10 + … + 3 = 175
    it("merges each wallet's two sides, then takes the ten biggest", () => {
      const view = composeMarketHolders(CID, groups, new Map(), META, 350);
      expect(view.topN).toBe(10);
      expect(view.topShareOfOi).toBeCloseTo(175 / 350);
    });

    it("is missing without an open-interest figure", () => {
      expect(
        composeMarketHolders(CID, groups, new Map(), META, null).topShareOfOi,
      ).toBeNull();
      expect(
        composeMarketHolders(CID, groups, new Map(), META, 0).topShareOfOi,
      ).toBeNull();
    });

    it("tolerates a little snapshot drift (clamped to 100%) but refuses a share that cannot be true", () => {
      expect(
        composeMarketHolders(CID, groups, new Map(), META, 174).topShareOfOi,
      ).toBe(1);
      expect(
        composeMarketHolders(CID, groups, new Map(), META, 150).topShareOfOi,
      ).toBeNull();
    });
  });
});

// ---- fetchers ----------------------------------------------------------------

const jsonRes = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

describe("fetchMarketHolders", () => {
  it("asks for one market, with P&L, 100 per side, and parses the groups", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        jsonRes(200, { data: [{ token_id: YES, holders: [row()] }] }),
      );
    vi.stubGlobal("fetch", fetchMock);
    const groups = await fetchMarketHolders(CID);
    const url = new URL(fetchMock.mock.calls[0][0] as string);
    expect(url.origin + url.pathname).toBe(
      "https://data-api.polymarket.com/v2/holders",
    );
    expect(url.searchParams.get("condition")).toBe(CID);
    expect(url.searchParams.get("include_pnl")).toBe("true");
    expect(url.searchParams.get("limit")).toBe("100");
    expect(url.searchParams.has("offset")).toBe(false);
    expect(groups[0].holders[0].name).toBe("colombiaman");
  });

  it("throws on a client error without retrying it", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(jsonRes(400, { error: "bad condition" }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(fetchMarketHolders(CID)).rejects.toThrow(
      "fetchMarketHolders 400",
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("fetchOpenInterest", () => {
  it("asks for exactly one condition and reads its value", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        jsonRes(200, { data: [{ condition_id: CID, value: 3918.095661 }] }),
      );
    vi.stubGlobal("fetch", fetchMock);
    expect(await fetchOpenInterest(CID)).toBeCloseTo(3918.095661);
    const url = new URL(fetchMock.mock.calls[0][0] as string);
    expect(url.pathname).toBe("/v2/oi");
    expect(url.searchParams.getAll("condition")).toEqual([CID]);
  });

  it("degrades to null on an error status or a network failure", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonRes(400, {})));
    expect(await fetchOpenInterest(CID)).toBeNull();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("boom")));
    expect(await fetchOpenInterest(CID)).toBeNull();
  });
});

describe("sidePrice (G8 cost distribution)", () => {
  it("is the median of value ÷ shares; rows without a value or outside 0–1 do not count", () => {
    expect(
      sidePrice([
        holder(w(1), 100, { valueUsd: 62 }),
        holder(w(2), 50, { valueUsd: 31 }),
        holder(w(3), 10, { valueUsd: 9 }),
        holder(w(4), 10, { valueUsd: null }),
        holder(w(5), 10, { valueUsd: 25 }),
      ]),
    ).toBeCloseTo(0.62);
    // 偶数行取中间两行的平均
    expect(
      sidePrice([
        holder(w(1), 100, { valueUsd: 40 }),
        holder(w(2), 100, { valueUsd: 60 }),
      ]),
    ).toBeCloseTo(0.5);
    expect(sidePrice([holder(w(1), 10, { valueUsd: null })])).toBeNull();
    expect(sidePrice([])).toBeNull();
  });

  it("rides on each side of the composed view, from the same snapshot as the list", () => {
    const view = composeMarketHolders(
      CID,
      [
        {
          tokenId: YES,
          served: 2,
          holders: [
            holder(w(1), 100, { valueUsd: 62 }),
            holder(w(2), 50, { valueUsd: 31 }),
          ],
        },
        {
          tokenId: NO,
          served: 1,
          holders: [holder(w(3), 10, { valueUsd: null })],
        },
      ],
      new Map(),
      META,
      null,
    );
    expect(view.sides.map((s) => s.price)).toEqual([0.62, null]);
  });
});

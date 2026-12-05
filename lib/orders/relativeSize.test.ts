import { describe, expect, it } from "vitest";
import {
  RELATIVE_RULES,
  median,
  relativeToMarket,
  relativeToWallet,
  type WalletOrderSize,
} from "./relativeSize";

const CID = "0xaaa";
const order = (
  id: number,
  usd: number,
  extra: Partial<WalletOrderSize> = {},
): WalletOrderSize => ({
  id,
  rootId: id,
  usd,
  conditionId: "0xother",
  firstTs: id * 1000,
  lastTs: id * 1000 + 60,
  ...extra,
});

describe("median", () => {
  it("odd, even and empty", () => {
    expect(median([5, 1, 3])).toBe(3);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([])).toBeNull();
  });
});

describe("relativeToWallet", () => {
  const five = [1, 2, 3, 4, 5].map((i) => order(i, i * 1000));

  it("divides by the median of the other orders", () => {
    const r = relativeToWallet(five, {
      wallet: "0xw",
      conditionId: CID,
      usd: 30_000,
      firstTs: 99_000,
      lastTs: 99_060,
    });
    expect(r).toEqual({ wallet: 10, walletOrders: 5 });
  });

  it("fewer than five orders gives null but still counts them", () => {
    const r = relativeToWallet(five.slice(0, 4), {
      wallet: "0xw",
      conditionId: CID,
      usd: 30_000,
      firstTs: 0,
      lastTs: 0,
    });
    expect(r).toEqual({ wallet: null, walletOrders: 4 });
  });

  it("leaves out this order by id", () => {
    const rows = [...five, order(6, 50_000)];
    const r = relativeToWallet(rows, {
      wallet: "0xw",
      conditionId: CID,
      usd: 50_000,
      firstTs: 6000,
      lastTs: 6060,
      orderId: 6,
    });
    expect(r).toEqual({ wallet: 50_000 / 3000, walletOrders: 5 });
  });

  it("leaves out a whole chain by root", () => {
    const rows = [...five, order(6, 50_000), order(7, 20_000, { rootId: 6 })];
    const r = relativeToWallet(rows, {
      wallet: "0xw",
      conditionId: CID,
      usd: 70_000,
      firstTs: 6000,
      lastTs: 7060,
      orderId: 6,
      rootId: 6,
    });
    expect(r.walletOrders).toBe(5);
  });

  it("without ids, leaves out overlapping orders on the same market", () => {
    const rows = [
      ...five,
      order(6, 50_000, { conditionId: CID, firstTs: 100, lastTs: 200 }),
      order(7, 8_000, { conditionId: CID, firstTs: 300, lastTs: 400 }),
    ];
    const r = relativeToWallet(rows, {
      wallet: "0xw",
      conditionId: CID.toUpperCase(),
      usd: 50_000,
      firstTs: 150,
      lastTs: 250,
    });
    // 6 overlaps and goes; 7 does not overlap and stays.
    expect(r.walletOrders).toBe(6);
  });

  it("a zero median gives null", () => {
    const zeros = [1, 2, 3, 4, 5].map((i) => order(i, 0));
    const r = relativeToWallet(zeros, {
      wallet: "0xw",
      conditionId: null,
      usd: 1,
      firstTs: 0,
      lastTs: 0,
    });
    expect(r.wallet).toBeNull();
  });
});

describe("relativeToMarket", () => {
  const now = 1_000_000;
  it("fresh snapshot gives a fraction, even below 0.1%", () => {
    expect(
      relativeToMarket(500, { vol24: 1_000_000, seenAt: now - 60 }, now),
    ).toEqual({ market: 0.0005, marketNote: null });
  });
  it("older than 30 minutes is stale", () => {
    expect(
      relativeToMarket(
        500,
        {
          vol24: 1_000,
          seenAt: now - RELATIVE_RULES.snapshotMaxAgeSec - 1,
        },
        now,
      ),
    ).toEqual({ market: null, marketNote: "stale" });
  });
  it("exactly 30 minutes is still fresh", () => {
    expect(
      relativeToMarket(
        500,
        { vol24: 1_000, seenAt: now - RELATIVE_RULES.snapshotMaxAgeSec },
        now,
      ).market,
    ).toBe(0.5);
  });
  it("no row or no volume is missing", () => {
    expect(relativeToMarket(500, null, now).marketNote).toBe("missing");
    expect(
      relativeToMarket(500, { vol24: 0, seenAt: now }, now).marketNote,
    ).toBe("missing");
    expect(
      relativeToMarket(500, { vol24: null, seenAt: now }, now).marketNote,
    ).toBe("missing");
  });
});

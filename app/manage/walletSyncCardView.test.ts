import { describe, expect, it } from "vitest";
import {
  WALLET_SYNC_RULES,
  type WalletSyncCard,
} from "../../lib/orders/walletSync";
import {
  walletSyncEmptyText,
  walletSyncLedger,
  walletSyncRow,
  walletSyncRuleNote,
} from "./walletSyncCardView";

// 多钱包同步卡片（拆单聚合 S34，P32）的文案。

const card = (over: Partial<WalletSyncCard> = {}): WalletSyncCard => ({
  sinceDay: "2027-01-09",
  through: 1_800_000_000,
  pairs: 4,
  syncs: 11,
  shown: 1,
  rows: [
    {
      walletA: "0xfa4e000000000000000000000000000000000a01",
      walletB: "0xfa4e000000000000000000000000000000000b02",
      syncs: 3,
      markets: 2,
      usd: 37_600,
      smartA: true,
      smartB: false,
    },
  ],
  capped: false,
  rules: WALLET_SYNC_RULES,
  ...over,
});

describe("多钱包同步卡片", () => {
  it("口径一行和空卡片", () => {
    expect(walletSyncLedger(card())).toBe(
      "近 7 天（2027-01-09 起）· 同步过的钱包对 4 对、11 次 · 同步 ≥ 3 次且涉及 ≥ 2 个市场的 1 对 · 处理到 01-15 08:00 UTC",
    );
    expect(walletSyncLedger(card({ through: null }))).toContain("还没跑过");
    expect(walletSyncEmptyText(card({ pairs: 0 }))).toBe(
      "近 7 天没有同步出手的钱包对。",
    );
    expect(walletSyncEmptyText(card())).toContain("≥ 3 次、涉及 ≥ 2 个市场");
  });

  it("不下结论；一行的各栏", () => {
    expect(walletSyncRuleNote(card())).toContain(
      "可能是同一人，也可能是跟单或巧合",
    );
    expect(walletSyncRuleNote(card())).toContain("2 秒、金额相差不超过 10%");
    expect(walletSyncRow(card().rows[0])).toEqual({
      key: "0xfa4e000000000000000000000000000000000a01:0xfa4e000000000000000000000000000000000b02",
      a: "0xfa4e…0a01 · 池",
      b: "0xfa4e…0b02",
      syncs: "3",
      markets: "2",
      usd: "$37,600",
    });
  });
});

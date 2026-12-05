import { describe, expect, it } from "vitest";
import {
  COUNTERPARTY_RULES,
  type OrderCounterparty,
} from "../lib/orders/counterparty";
import {
  counterpartyAmount,
  counterpartyHead,
  counterpartyNote,
  counterpartyOthers,
  counterpartyRule,
  shortAddr,
} from "./counterpartyView";
import type { TFn } from "./markets/marketColumns";

const t: TFn = (s, vars) =>
  vars
    ? s.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? `{${k}}`))
    : s;
const when = (sec: number) => `@${sec}`;

const base = (p: Partial<OrderCounterparty> = {}): OrderCounterparty => ({
  orderId: 7,
  state: "ok",
  readAt: 100,
  fills: 3,
  matchedFills: 3,
  totalUsd: 6_000,
  wallets: 3,
  top: [],
  others: null,
  concentration: 1,
  oldestTs: 10,
  rules: COUNTERPARTY_RULES,
  ...p,
});

describe("对手盘的文案", () => {
  it("读不了、没有对手各写一句；有对手不写", () => {
    expect(counterpartyNote(base(), t, when)).toBeNull();
    expect(counterpartyNote(base({ state: "open" }), t, when)).toBe(
      "合单还在成交，收单以后再看对手盘。",
    );
    expect(counterpartyNote(base({ state: "pruned" }), t, when)).toBe(
      "成交明细已清理（只留 90 天），读不了对手盘。",
    );
    expect(
      counterpartyNote(base({ state: "no_taker_fills" }), t, when),
    ).toContain("没有对手可列");
    expect(
      counterpartyNote(base({ state: "out_of_reach", oldestTs: 55 }), t, when),
    ).toBe("上游往回最多翻 6 页，只翻到 @55，没翻到这张合单，读不了对手盘。");
    expect(
      counterpartyNote(
        base({ state: "out_of_reach", oldestTs: null }),
        t,
        when,
      ),
    ).toBe("上游没给这个市场的成交，读不了对手盘。");
    expect(counterpartyNote(base({ wallets: 0 }), t, when)).toBe(
      "同一笔交易里没读到别的钱包。",
    );
  });

  it("标题、每一行、其余、口径", () => {
    expect(counterpartyHead(base({ concentration: 0.834 }), t)).toBe(
      "对手 3 个钱包 · 合计 $6K · 前三占 83%",
    );
    expect(counterpartyAmount({ usd: 3_000, share: 0.5 }, t)).toBe(
      "$3K · 占 50%",
    );
    expect(counterpartyOthers({ wallets: 2, usd: 200, share: 0.2 }, t)).toBe(
      "其他 2 个钱包 · $200 · 占 20%",
    );
    expect(counterpartyRule(base({ matchedFills: 2 }), t, when)).toContain(
      "（2/3 笔对上）；名单和做市标记是 @100 读的时候的",
    );
    expect(shortAddr(`0x${"ab".repeat(20)}`)).toBe("0xabab…abab");
  });
});

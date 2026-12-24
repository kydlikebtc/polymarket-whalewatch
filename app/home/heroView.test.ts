import { describe, expect, it } from "vitest";
import type { TopBet } from "../../lib/topBet";
import { resultText } from "./heroView";

const t = (zh: string, v?: Record<string, string | number>) =>
  zh.replace(/\{(\w+)\}/g, (_, k: string) => String(v?.[k] ?? ""));

const bet: TopBet = {
  wallet: "0x1",
  smart: false,
  title: "M",
  outcome: "Yes",
  conditionId: "0xc",
  eventSlug: null,
  usd: 50_000,
  atLeast: false,
  price: 0.5,
  fills: 1,
  ts: 0,
  state: "open",
  now: 0.6,
  pnlUsd: 10_000,
  pnlPct: 0.2,
};

describe("resultText", () => {
  it("还没结算:现在赚、现在亏、持平", () => {
    expect(resultText(bet, t)).toEqual({
      label: "现在赚",
      value: "+$10K (+20%)",
      tone: "up",
      note: "买入 50.0¢，现价 60.0¢",
    });
    expect(
      resultText({ ...bet, now: 0.4, pnlUsd: -10_000, pnlPct: -0.2 }, t),
    ).toMatchObject({ label: "现在亏", tone: "down", value: "−$10K (−20%)" });
    expect(
      resultText({ ...bet, now: 0.5, pnlUsd: 0.2, pnlPct: 0.000004 }, t),
    ).toMatchObject({ label: "现在持平", tone: "flat", value: "$0 (0.0%)" });
  });

  it("已结算:买中、没买中、按别的价格结算", () => {
    expect(
      resultText({ ...bet, state: "won", now: 1, pnlUsd: 5e4, pnlPct: 1 }, t),
    ).toMatchObject({ label: "已结算", tone: "up", note: "买中了" });
    expect(
      resultText(
        { ...bet, state: "lost", now: 0, pnlUsd: -5e4, pnlPct: -1 },
        t,
      ),
    ).toMatchObject({ label: "已结算", tone: "down", note: "没买中" });
    expect(
      resultText({ ...bet, state: "split", now: 0.5, pnlUsd: 0, pnlPct: 0 }, t),
    ).toMatchObject({ label: "已结算", tone: "flat", note: "按 50.0¢ 结算" });
  });

  it("没有价格写「—」,不写 0", () => {
    expect(
      resultText(
        { ...bet, state: "unknown", now: null, pnlUsd: null, pnlPct: null },
        t,
      ),
    ).toMatchObject({ value: "—", tone: "flat" });
  });
});

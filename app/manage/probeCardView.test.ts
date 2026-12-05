import { describe, expect, it } from "vitest";
import { PROBE_RULES, type ProbeCard } from "../../lib/orders/probes";
import {
  isEmptyProbeCard,
  leadText,
  probeBiasNote,
  probeEmptyText,
  probeLedger,
  probeRow,
} from "./probeCardView";

// 试单雷达卡片（拆单聚合 S33，P31）的文案。

const T0 = 1_800_000_000;
const card = (over: Partial<ProbeCard> = {}): ProbeCard => ({
  since: T0,
  fills: 2,
  orders: 1,
  roots: 40,
  lead: { p25: 39, median: 39, p75: 39 },
  rows: [
    {
      orderId: 7,
      wallet: "0xfa4e000000000000000000000000000000000e01",
      conditionId: `0x${"e".repeat(64)}`,
      title: "Will E happen?",
      outcome: "Yes",
      firstTs: T0 + 3600,
      orderUsd: 11_000,
      probes: 2,
      probeUsd: 626,
      leadSec: 39,
    },
  ],
  capped: false,
  rules: PROBE_RULES,
  ...over,
});

describe("试单雷达卡片", () => {
  it("提前时间的写法", () => {
    expect(leadText(39)).toBe("39 秒");
    expect(leadText(125)).toBe("2 分 05 秒");
  });

  it("口径一行、空卡片、偏差说明", () => {
    expect(probeLedger(card())).toBe(
      "近 30 天（2027-01-15 起）· 试单 2 笔 · 有试单的合单 1 / 40 张首发（2.5%）· 提前 中位 39 秒（39 秒 – 39 秒）",
    );
    expect(
      probeLedger(card({ fills: 0, orders: 0, roots: 0, lead: null })),
    ).toContain("（—）· 提前 —");
    expect(isEmptyProbeCard(card({ orders: 0 }))).toBe(true);
    expect(probeEmptyText(card({ orders: 0 }))).toBe(
      "近 30 天的 40 张首发合单之前都没有读到试单。",
    );
    expect(probeBiasNote(card())).toContain("只看得到后面跟了大单的试单");
    expect(probeBiasNote(card())).toContain("5 分钟以内、低于 $2,000");
  });

  it("一行的各栏", () => {
    expect(probeRow(card().rows[0])).toEqual({
      key: "7",
      wallet: "0xfa4e…0e01",
      market: "Will E happen? · Yes",
      when: "01-15 09:00 UTC",
      probes: "2 笔 $626",
      lead: "39 秒",
      order: "$11,000",
    });
  });
});

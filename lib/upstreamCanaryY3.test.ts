import { describe, expect, it } from "vitest";
import {
  PROBES,
  Y3_PASS_ENV,
  analyzeWsSeq,
  summarizePositionMetadata,
} from "./upstreamCanaryProbes";

// Y3 的三个只在 PR 上跑的探针：两个纯函数怎么读上游的样子。

describe("Y3 探针登记", () => {
  it("三个都只在 CANARY_Y3_PASS=1 时跑", () => {
    const y3 = PROBES.filter((p) => p.optIn === Y3_PASS_ENV).map((p) => p.id);
    expect(y3).toEqual([
      "positions-metadata",
      "positions-instrument",
      "ws-market-seq",
    ]);
  });
});

describe("summarizePositionMetadata", () => {
  it("数带 metadata / module 的行，module 分布、instrument 的键、非二元样本", () => {
    const s = summarizePositionMetadata([
      { title: "a", metadata: { module: "binary" } },
      {
        title: "b",
        outcome: "40-50",
        metadata: { module: "range", instrument: { lower: 40, upper: 50 } },
      },
      { title: "c" },
      { title: "d", metadata: {} },
      null,
    ]);
    expect(s).toMatchObject({
      rows: 5,
      withMetadata: 3,
      withModule: 2,
      modules: { binary: 1, range: 1 },
      instrumentKeys: ["lower", "upper"],
    });
    expect(s.nonBinary).toEqual([
      {
        title: "b",
        outcome: "40-50",
        metadata: { module: "range", instrument: { lower: 40, upper: 50 } },
      },
    ]);
  });
});

describe("analyzeWsSeq", () => {
  it("顶层的 epoch/seq：变化按同一资产 +1、跳号、倒退、换代计数；book 只和上一条变化比；hash 空串计数", () => {
    const s = analyzeWsSeq([
      [
        {
          event_type: "book",
          asset_id: "A",
          hash: "",
          bids: [1, 2, 3],
        },
      ],
      {
        event_type: "price_change",
        asset_id: "A",
        epoch: "e1",
        seq: 11,
        hash: "",
      },
      { event_type: "price_change", asset_id: "A", epoch: "e1", seq: 12 },
      {
        event_type: "price_change",
        asset_id: "A",
        epoch: "e1",
        seq: 15,
        hash: "x",
      },
      { event_type: "price_change", asset_id: "A", epoch: "e1", seq: 13 },
      { event_type: "book", asset_id: "A", epoch: "e1", seq: 13 },
      { event_type: "book", asset_id: "A", epoch: "e1", seq: 12 },
      { event_type: "price_change", asset_id: "A", epoch: "e2", seq: 1 },
    ]);
    expect(s.messages).toBe(8);
    expect(s.byType).toEqual({ book: 3, price_change: 5 });
    expect(s.where).toEqual({ epoch: ["top"], seq: ["top"], hash: ["top"] });
    expect(s.hashEmpty).toBe(2);
    expect(s.hashSet).toBe(1);
    expect(s.seqSteps).toEqual({ one: 1, gap: 1, back: 1 });
    expect(s.epochChanges).toBe(1);
    expect(s.bookVsLast).toEqual({ equal: 1, behind: 1, ahead: 0, noSeq: 1 });
    expect((s.samples.book as { bids: unknown[] }).bids).toEqual([1, 2]);
  });

  it("seq 在 price_changes 的每一项里：按项的资产算", () => {
    const s = analyzeWsSeq([
      {
        event_type: "price_change",
        epoch: "3",
        price_changes: [
          { asset_id: "A", seq: "5" },
          { asset_id: "B", seq: "9" },
        ],
      },
      {
        event_type: "price_change",
        epoch: "3",
        price_changes: [{ asset_id: "A", seq: "6" }],
      },
    ]);
    expect(s.where.seq).toEqual(["change"]);
    expect(s.where.epoch).toEqual(["top"]);
    expect(s.seqSteps.one).toBe(1);
  });

  it("没有这些字段：位置都是空的", () => {
    const s = analyzeWsSeq([{ event_type: "book", asset_id: "A" }]);
    expect(s.where).toEqual({ epoch: [], seq: [], hash: [] });
  });

  it("按市场再比一次：两个资产共用一个市场编号时，按资产看是跳号，按市场看是 +1", () => {
    const s = analyzeWsSeq([
      { event_type: "tick", market: "M", asset_id: "A", epoch: "e", seq: 1 },
      { event_type: "tick", market: "M", asset_id: "B", epoch: "e", seq: 2 },
      { event_type: "price_change", market: "M", epoch: "e", seq: 3 },
      { event_type: "tick", market: "M", asset_id: "A", epoch: "e", seq: 4 },
    ]);
    expect(s.seqStepsByMarket).toEqual({ one: 3, gap: 0, back: 0 });
    expect(s.seqSteps.gap).toBe(1);
  });
});

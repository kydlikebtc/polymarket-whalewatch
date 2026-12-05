import { describe, expect, it } from "vitest";
import { HASH_CALIBRATION_RULES } from "../../lib/orders/hashCalibration";
import {
  hashCalibrationEmptyText,
  hashCalibrationRow,
  hashCalibrationRuleNote,
} from "./hashCalibrationCardView";

// 「链上订单哈希校准」卡片的展示（拆单聚合 S35，P33）。

const run = {
  runAt: Date.UTC(2026, 11, 5, 12, 30) / 1000,
  since: Date.UTC(2026, 10, 28, 12, 30) / 1000,
  orders: 200,
  consistent: 180,
  split: 12,
  merged: 6,
  unknown: 0,
  txs: 1_234,
  txErrors: 0,
};

describe("链上订单哈希校准卡片", () => {
  it("一行：比例的分母是认得出的合单；读不到的回执写出来", () => {
    expect(hashCalibrationRow(run)).toEqual({
      key: String(run.runAt),
      runAt: "12-05 12:30 UTC",
      orders: "200",
      consistent: "180（90.0%）",
      split: "12（6.0%）",
      merged: "6（3.0%）",
      unknown: "0",
      txs: "1,234",
    });
    const r = hashCalibrationRow({
      ...run,
      consistent: 90,
      split: 5,
      merged: 5,
      unknown: 100,
      txErrors: 30,
    });
    expect(r.consistent).toBe("90（90.0%）");
    expect(r.txs).toBe("1,234（读不到 30）");
    expect(
      hashCalibrationRow({
        ...run,
        consistent: 0,
        split: 0,
        merged: 0,
        unknown: 200,
      }).consistent,
    ).toBe("0");
  });

  it("空表说怎么跑；口径行带上样本的天数和上限", () => {
    const card = { runs: [], rules: HASH_CALIBRATION_RULES };
    expect(hashCalibrationEmptyText(card)).toContain(
      "npm run order-hash-calibrate",
    );
    expect(hashCalibrationEmptyText({ ...card, runs: [run] })).toBe("");
    expect(hashCalibrationRuleNote(card)).toContain("近 7 天");
    expect(hashCalibrationRuleNote(card)).toContain("最多 200 张");
  });
});

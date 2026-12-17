import { describe, expect, it, vi } from "vitest";
import { openDb } from "./db";
import {
  GATES,
  maybeComputeGateDaily,
  readGateDaily,
  renderGateSection,
} from "./gateDaily";
import { maybeDailySelfCheck } from "./heartbeat";

// 真库上的整轮计算：读数模块都是真的（空库，加一点合单引擎配置），每一行都要算得出来，不能因为表空
// 或者字段缺而抛错；不碰上游。

const DAY0 = Date.UTC(2026, 11, 17) / 1000;

describe("开关与闸门：空库整轮", () => {
  it("14 行都算得出来，没有一行是抛错读不到；不调上游", () => {
    const upstream = vi.fn(() => {
      throw new Error("闸门读数不该调上游");
    });
    vi.stubGlobal("fetch", upstream);
    try {
      const db = openDb(":memory:");
      const run = maybeComputeGateDaily(db, DAY0 + 600, {});
      expect(run?.rows).toHaveLength(GATES.length);
      for (const r of run!.rows) {
        expect(r.reading, r.id).not.toHaveProperty("error");
      }
      const by = new Map(run!.rows.map((r) => [r.id, r]));
      expect(by.get("order_push")?.verdict).toBe("na");
      expect(by.get("web_push")).toMatchObject({ verdict: "na", state: "off" });
      expect(by.get("overview_outlets")?.state).toBe("off");
      expect(by.get("holdings_signal")?.verdict).toBe("thin");
      expect(run!.newlyReady).toEqual([]);
      expect(upstream).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("每日自检后面接这一段；这一段抛错时自检照发", async () => {
    const db = openDb(":memory:");
    maybeComputeGateDaily(db, DAY0 + 600, {});
    const sent: string[] = [];
    await maybeDailySelfCheck(db, async (h) => void sent.push(h), DAY0 + 700, {
      extra: () => renderGateSection(readGateDaily(db)),
    });
    expect(sent[0]).toContain("🩺 监控自检");
    expect(sent[0]).toContain("🚦 开关与闸门 · 2026-12-17 算");
    expect(sent[0].length).toBeLessThan(4_096);

    const db2 = openDb(":memory:");
    const sent2: string[] = [];
    await maybeDailySelfCheck(db2, async (h) => void sent2.push(h), DAY0, {
      extra: () => {
        throw new Error("坏了");
      },
    });
    expect(sent2).toHaveLength(1);
    expect(sent2[0]).not.toContain("🚦");
  });
});

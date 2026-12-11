import { describe, expect, it } from "vitest";
import type { EntityRead } from "../../lib/sameEntity";
import type { EntityChainRun } from "../../lib/sameEntityChain";
import {
  entityLedger,
  entityRunText,
  publicStateText,
} from "./sameEntityCardView";

const read = (over: Partial<EntityRead> = {}): EntityRead => ({
  clusters: [],
  fundingRead: 40,
  fundingFound: 6,
  fundingOld: 12,
  hubs: 0,
  oversized: 0,
  ...over,
});

const run: EntityChainRun = {
  at: 1_765_400_400,
  funding: 9,
  funded: 2,
  old: 3,
  archive: false,
  calls: 58,
  errors: 0,
  stopped: true,
  fundingLeft: 14,
  lastError: null,
};

describe("sameEntityCardView", () => {
  it("读了多少;服务地址、太大的组有才写", () => {
    expect(entityLedger(read())).toBe(
      "0 组（同一个入金地址 0 组、只有同步出手 0 组） · 入金读了 40 个钱包，找到普通地址 6 个，太老读不到 12 个",
    );
    expect(entityLedger(read({ hubs: 2, oversized: 1 }))).toContain(
      "剔掉服务地址 2 个 · 超过 12 个钱包没列的组 1 个",
    );
  });

  it("上一轮:还排着、出错、用的哪种节点", () => {
    expect(entityRunText(null, 60)).toContain("还没跑过");
    expect(entityRunText(run, 60)).toBe(
      "上一轮 12-10 21:00 UTC：入金读了 9 个（找到 2，太老没读 3），节点 58 次（每轮上限 60），还排着 14 个。节点用的是公共节点，只读第一笔活动在 12 天以内的钱包（设 ENTITY_RPC_URLS 换能读老日志的节点就不限）。",
    );
    const done = entityRunText(
      {
        ...run,
        stopped: false,
        fundingLeft: 0,
        errors: 1,
        lastError: "块号没读到",
        archive: true,
      },
      60,
    );
    expect(done).toContain(
      "候选钱包都读过了；出错 1 次（块号没读到）。节点用的是 ENTITY_RPC_URLS，不限钱包年龄。",
    );
    expect(publicStateText(false)).toBe("钱包页不显示，只在这里看。");
  });
});

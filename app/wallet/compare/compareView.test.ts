import { describe, expect, it } from "vitest";
import {
  durationText,
  pairLeadText,
  pairOverlapText,
  relationLabel,
  shortAddr,
  sideText,
  walletLabel,
} from "./compareView";

// 测试里的 t:把 {占位} 换掉,原样返回中文。
const t = (zh: string, vars?: Record<string, string | number>) =>
  zh.replace(/\{(\w+)\}/g, (_, k: string) => String(vars?.[k] ?? `{${k}}`));

const A = "0x" + "a".repeat(40);

describe("compareView", () => {
  it("地址和名字", () => {
    expect(shortAddr(A)).toBe("0xaaaa…aaaa");
    expect(walletLabel({ address: A, name: null })).toBe("0xaaaa…aaaa");
    expect(walletLabel({ address: A, name: "whale" })).toBe("whale");
  });

  it("时长分档", () => {
    expect(durationText(0, t)).toBe("0 秒");
    expect(durationText(59, t)).toBe("59 秒");
    expect(durationText(600, t)).toBe("10 分钟");
    expect(durationText(5400, t)).toBe("1.5 小时");
    expect(durationText(15 * 3600, t)).toBe("15 小时");
    expect(durationText(3 * 86_400 + 43_200, t)).toBe("3.5 天");
    expect(durationText(40 * 86_400, t)).toBe("40 天");
  });

  it("关系标签和一边的写法", () => {
    expect(relationLabel("same", t)).toEqual({ text: "同边", variant: "up" });
    expect(relationLabel("opposite", t).variant).toBe("down");
    expect(relationLabel("hedged", t).text).toBe("对冲");
    expect(
      sideText(
        {
          outcome: "Yes",
          size: 100,
          avgPrice: 0.45,
          curPrice: 0.5,
          currentValue: 12_000,
          cashPnl: 0,
        },
        t,
      ),
    ).toBe("Yes · $12K · 均价 45.0¢");
  });

  it("两两一句话", () => {
    const names = ["甲", "乙", "丙"];
    expect(
      pairOverlapText(
        { a: 0, b: 2, shared: 0, same: 0, opposite: 0, hedged: 0 },
        names,
        t,
      ),
    ).toBe("甲 和 丙 现在没有共同持仓的市场");
    expect(
      pairOverlapText(
        { a: 0, b: 1, shared: 5, same: 3, opposite: 1, hedged: 1 },
        names,
        t,
      ),
    ).toBe("甲 和 乙：共同持有 5 个市场，同边 3、反向 1、对冲 1");
    expect(
      pairLeadText(
        {
          a: 0,
          b: 1,
          shared: 4,
          aFirst: 3,
          bFirst: 0,
          together: 1,
          aMedianLeadSec: 7200,
          bMedianLeadSec: null,
        },
        names,
        t,
      ),
    ).toBe(
      "甲 和 乙：都买过 4 个市场 · 甲 先 3 次（中位领先 2 小时） · 乙 先 0 次 · 同一秒买进 1 次",
    );
    expect(
      pairLeadText(
        {
          a: 1,
          b: 2,
          shared: 0,
          aFirst: 0,
          bFirst: 0,
          together: 0,
          aMedianLeadSec: null,
          bMedianLeadSec: null,
        },
        names,
        t,
      ),
    ).toBe("乙 和 丙 近期没有都大额买过的市场");
  });
});

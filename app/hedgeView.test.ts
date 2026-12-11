import { describe, expect, it } from "vitest";
import { hedgeTitle } from "./hedgeView";

const t = (zh: string, vars?: Record<string, string | number>) =>
  zh.replace(/\{(\w+)\}/g, (_, k: string) => String(vars?.[k] ?? `{${k}}`));
const T = 1_800_000_000;

describe("hedgeTitle", () => {
  it("提醒来的腿写多久以前、在哪、多少", () => {
    expect(
      hedgeTitle(
        {
          kind: "same_market",
          source: "alert",
          conditionId: "0x1",
          title: "m",
          outcome: "Yes",
          usd: 30_000,
          at: T - 7200,
        },
        T,
        t,
      ),
    ).toBe(
      "这个钱包 2 小时前买过同一市场的另一边「Yes」 $30K，这笔可能是在对冲。",
    );
    expect(
      hedgeTitle(
        {
          kind: "neg_risk",
          source: "alert",
          conditionId: "0x2",
          title: "Y wins",
          outcome: "Yes",
          usd: 1_500_000,
          at: T - 3 * 86_400,
        },
        T,
        t,
      ),
    ).toBe(
      "这个钱包 3 天前买过同一互斥事件的「Y wins」Yes $1.5M，这笔可能是在对冲。",
    );
  });

  it("持仓来的腿写成本", () => {
    expect(
      hedgeTitle(
        {
          kind: "neg_risk",
          source: "holding",
          conditionId: "0x2",
          title: "Y wins",
          outcome: "Yes",
          usd: 800,
          at: null,
        },
        T,
        t,
      ),
    ).toBe(
      "这个钱包还持有同一互斥事件的「Y wins」Yes（成本 $800），这笔可能是在对冲。",
    );
  });
});

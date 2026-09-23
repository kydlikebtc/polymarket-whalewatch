import { describe, it, expect } from "vitest";
import {
  IDENTITY_T as t,
  cardParamsHint,
  paramsHint,
  sourceCoreHint,
} from "./followParamsHint";

// 这族函数 2026-09-14 从 app/follow/page.tsx 提到 lib 时才第一次可被单测
// (此前是页面私有函数)。钉住的是几条容易在重构里被磨掉的展示纪律。

describe("sourceCoreHint · 按信号族读不同字段", () => {
  it("consensus:钱包数 + 每钱包金额", () => {
    expect(
      sourceCoreHint(
        { source: "consensus", minWallets: 3, minPerWalletUsd: 10_000 },
        t,
      ),
    ).toBe("≥3 钱包 · 每钱包 ≥$10,000");
  });

  it("heavy:单笔门槛,不硬套共识话术", () => {
    // 硬套「≥N 钱包」会把 heavy 档显示成「≥0 钱包 · 每钱包 ≥$0」——
    // 那几个字段在 heavy 的 params_json 里压根不存在。
    expect(
      sourceCoreHint({ source: "heavy", minSingleFillUsd: 50_000 }, t),
    ).toBe("单笔 ≥$50,000");
  });

  it("可选阈值缺失时整个半句不画,而不是画成 0", () => {
    // 「未配置」与「阈值为 0」含义完全不同。lone_wolf 没配 minNetUsd 时
    // 不能显示「净买≥$0」—— 那会被读成「任何金额都算」。
    const s = sourceCoreHint({ source: "lone_wolf", minWalletScore: 90 }, t);
    expect(s).toBe("单钱包信号 · 钱包评分≥90");
    expect(s).not.toContain("净买");
  });

  it("反向对照档追加方向说明,门槛半句与正向档逐字相同", () => {
    const fwd = sourceCoreHint(
      { source: "heavy", minSingleFillUsd: 50_000 },
      t,
    );
    const rev = sourceCoreHint(
      { source: "heavy", minSingleFillUsd: 50_000, reverse: true },
      t,
    );
    expect(rev.startsWith(fwd)).toBe(true);
    expect(rev).toContain("买对面");
  });

  it("未知 source 如实报出,不编造门槛", () => {
    expect(sourceCoreHint({ source: "brand_new" }, t)).toContain("brand_new");
  });

  it("confluence / cohort_follow 有专属门槛半句,不落进「未接入展示层」兜底", () => {
    expect(
      sourceCoreHint(
        { source: "confluence", minFamilies: 2, minDistinctWallets: 2 },
        t,
      ),
    ).toBe("≥2 个检测族 · ≥2 个不同钱包同向");
    expect(
      sourceCoreHint(
        {
          source: "cohort_follow",
          minWallets: 3,
          maxAgeDays: 7,
          birthSpanHours: 48,
          minPerWalletUsd: 2000,
          minTotalUsd: 10000,
        },
        t,
      ),
    ).toBe(
      "≥3 个 ≤7 天新钱包 · 48 小时内出生 · 每个净买 ≥$2,000 · 合计 ≥$10,000",
    );
  });

  it("相对冲击、phase、pool、minPrice 各有半句", () => {
    expect(
      sourceCoreHint(
        {
          source: "heavy",
          minSingleFillUsd: 5000,
          minImpact24h: 0.3,
          minPrice: 0.05,
        },
        t,
      ),
    ).toBe("单笔 ≥$5,000 · 占 24h 成交量 ≥30% · 入场价≥5¢");
    expect(
      sourceCoreHint(
        { source: "heavy", minSingleFillUsd: 50000, phase: "pregame" },
        t,
      ),
    ).toBe("单笔 ≥$50,000 · 仅开赛前");
    expect(
      sourceCoreHint(
        { source: "heavy", minSingleFillUsd: 50000, phase: "inplay" },
        t,
      ),
    ).toBe("单笔 ≥$50,000 · 仅滚球(开赛后)");
    expect(
      sourceCoreHint(
        {
          source: "consensus",
          minWallets: 2,
          minPerWalletUsd: 5000,
          pool: "skill",
        },
        t,
      ),
    ).toBe("≥2 钱包 · 每钱包 ≥$5,000 · 仅技能池钱包计票");
  });
});

describe("paramsHint · 完整描述", () => {
  it("拼出需求里点名的那一句", () => {
    expect(
      paramsHint(
        {
          source: "consensus",
          minWallets: 3,
          minPerWalletUsd: 10_000,
          sizeUsd: 500,
          maxEntryDeviationCents: 10,
          exitRule: "settlement",
        },
        t,
      ),
    ).toBe("≥3 钱包 · 每钱包 ≥$10,000 · $500/信号 · 偏离≤10¢ · 持有到结算");
  });

  it("护栏取默认值时不画那两句 —— 各档重复同一句无差别信息没有意义", () => {
    const s = paramsHint(
      { source: "consensus", minWallets: 3, minPerWalletUsd: 10_000 },
      t,
    );
    expect(s).not.toContain("新鲜度");
    expect(s).not.toContain("价格≤");
  });

  it("护栏被某档收紧时画出来(首发共识把新鲜度收到 5 分钟)", () => {
    const s = paramsHint({ source: "consensus", freshSec: 300 }, t);
    expect(s).toContain("新鲜度≤5分");
  });
});

describe("cardParamsHint · 卡片精简版", () => {
  it("丢掉各档统一的三项,只留差异化门槛", () => {
    const p = {
      source: "consensus" as const,
      minWallets: 3,
      minPerWalletUsd: 10_000,
      sizeUsd: 500,
      maxEntryDeviationCents: 10,
      exitRule: "settlement",
    };
    const card = cardParamsHint(p, t);
    expect(card).toBe("≥3 钱包 · 每钱包 ≥$10,000");
    expect(card).not.toContain("/信号");
    expect(card).not.toContain("持有到结算");
    // 完整版仍然带着它们 —— 卡片是不重复,不是丢掉。
    expect(paramsHint(p, t)).toContain("$500/信号");
  });
});

describe("被剥离的公开 params", () => {
  it("只剩 source/reverse 时不崩,也不吐出任何门槛数字", () => {
    // 这是参数隐藏后公开响应的真实形状。调用点有 showParams 守卫不会渲染
    // 它,但函数本身必须对这种输入安全 —— 守卫将来被谁改掉时,不能变成
    // 「悄悄显示出一堆 0」。
    const s = paramsHint({ source: "heavy", reverse: true }, t);
    expect(() => s).not.toThrow();
    expect(s).not.toContain("10,000");
  });
});

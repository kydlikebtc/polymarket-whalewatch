import { describe, it, expect } from "vitest";
import { DEFAULT_FOLLOW_DISPLAY } from "./followDisplaySettings";
import {
  applyHistoryDepth,
  toPublicFollowStrategies,
} from "./followPublicView";

// 投影只读 name + params,其余字段原样透传 —— 夹具按这个最小面构造。
type Fixture = {
  id: number;
  name: string;
  enabled: boolean;
  params: Record<string, unknown>;
  metrics: { realized: number };
  open: unknown[];
  settled: unknown[];
};

function strat(name: string, extra: Record<string, unknown> = {}): Fixture {
  return {
    id: 1,
    name,
    enabled: true,
    params: {
      minWallets: 3,
      minPerWalletUsd: 10_000,
      sizeUsd: 500,
      exitRule: "settlement",
      maxEntryDeviationCents: 10,
      source: "consensus",
      maxPrice: 0.95,
      freshSec: 900,
      minWalletScore: 80,
      minTotalNetUsd: 100_000,
      minSingleFillUsd: 50_000,
      minTiltPct: 0.7,
      minNetUsd: 10_000,
      reverse: false,
      // 第五批(设计 §4)新增的七个阈值字段:必须给出真实值,否则下面
      // SECRET_KEYS 的「不出现」断言会在「本来就没有」和「剥掉了」之间
      // 混淆,验证不到真正的剥离行为。
      minPrice: 0.05,
      minImpact24h: 0.3,
      minFamilies: 2,
      minDistinctWallets: 2,
      maxAgeDays: 7,
      birthSpanHours: 48,
      minTotalUsd: 10_000,
      ...extra,
    },
    metrics: { realized: 123 },
    open: [{ id: 9 }],
    settled: [{ id: 8 }],
  };
}

// 这 11 个字段就是「≥3 钱包 · 每钱包 ≥$10,000 · $500/信号 · 偏离≤10¢ ·
// 持有到结算」那句话的全部原料。断言它们**一个键都不出现**,而不是断言
// 值为 undefined —— undefined 的键在 JSON.stringify 后确实会消失,但
// Object.keys 能看见它,漏判会让「已经藏了」的结论建立在序列化副作用上。
const SECRET_KEYS = [
  "minWallets",
  "minPerWalletUsd",
  "sizeUsd",
  "exitRule",
  "maxEntryDeviationCents",
  "maxPrice",
  "freshSec",
  "minWalletScore",
  "minTotalNetUsd",
  "minSingleFillUsd",
  "minTiltPct",
  "minNetUsd",
  // 第五批(设计 D3):这七个是阈值,不是身份 —— 与 phase/pool 的区别见下面
  // 「phase / pool 是档位身份」用例。
  "minPrice",
  "minImpact24h",
  "minFamilies",
  "minDistinctWallets",
  "maxAgeDays",
  "birthSpanHours",
  "minTotalUsd",
];

describe("toPublicFollowStrategies · 参数剥离", () => {
  it("showParams=false:阈值字段一个键都不出现在公开响应里", () => {
    const out = toPublicFollowStrategies([strat("保守")], {
      ...DEFAULT_FOLLOW_DISPLAY,
      showParams: false,
    });
    const keys = Object.keys(out[0].params);
    for (const k of SECRET_KEYS) expect(keys).not.toContain(k);
  });

  it("showParams=false:JSON 里也搜不到那几个数 —— curl 拿不到才算藏住", () => {
    // UI 不渲染 ≠ 藏住:剥参数必须在服务端做完,不能指望客户端替它保密,
    // 真正的判据是序列化之后的字节里没有这些值。
    const json = JSON.stringify(
      toPublicFollowStrategies([strat("保守")], {
        ...DEFAULT_FOLLOW_DISPLAY,
        showParams: false,
      }),
    );
    expect(json).not.toContain("10000");
    expect(json).not.toContain("minWallets");
    expect(json).not.toContain("settlement");
  });

  it("source 与 reverse 必须留下 —— 分族与「反向对照」标签要用", () => {
    // 这两个不是阈值,是档位的身份:source 决定它画在哪个信号族下
    // (familyOf),reverse 决定要不要挂「反向对照」Tag。剥掉它们会让
    // 页面把所有档堆进同一族、并且认不出对照档。
    const out = toPublicFollowStrategies([strat("反巨鲸", { reverse: true })], {
      ...DEFAULT_FOLLOW_DISPLAY,
      showParams: false,
    });
    expect(out[0].params.source).toBe("consensus");
    expect(out[0].params.reverse).toBe(true);
  });

  it("phase / pool 是档位身份:showParams=false 时保留(设计 D3)", () => {
    // 与上一条「source 与 reverse 必须留下」同一组:第五批新增的 phase/pool
    // 同样是身份(档名「赛前巨鲸」「技能共识」本身已说明),七个阈值字段
    // (minImpact24h/minPrice 等)必须被剥 —— 用它俩做反例,证明不是整批
    // 新字段都被放行。
    const s = strat("赛前巨鲸", {
      source: "heavy",
      reverse: false,
      phase: "pregame",
      pool: "skill",
      minImpact24h: 0.3,
      minPrice: 0.05,
    });
    const [pub] = toPublicFollowStrategies([s], {
      ...DEFAULT_FOLLOW_DISPLAY,
      showParams: false,
      visibleCodes: null,
    });
    expect(pub.params).toEqual({
      source: "heavy",
      reverse: false,
      phase: "pregame",
      pool: "skill",
    });
  });

  it("showParams=true:参数原样下发(管理预览与「想公开就公开」两用)", () => {
    const out = toPublicFollowStrategies([strat("保守")], {
      ...DEFAULT_FOLLOW_DISPLAY,
      showParams: true,
    });
    expect(out[0].params.minWallets).toBe(3);
    expect(out[0].params.minPerWalletUsd).toBe(10_000);
    expect(out[0].params.exitRule).toBe("settlement");
  });

  it("参数以外的字段原样透传 —— 战绩/仓位不受参数开关影响", () => {
    const out = toPublicFollowStrategies([strat("保守")], {
      ...DEFAULT_FOLLOW_DISPLAY,
      showParams: false,
    });
    expect(out[0].metrics).toEqual({ realized: 123 });
    expect(out[0].open).toEqual([{ id: 9 }]);
    expect(out[0].settled).toEqual([{ id: 8 }]);
    expect(out[0].name).toBe("保守");
  });

  it("不修改入参 —— 同一份视图还要喂给管理面", () => {
    const input = [strat("保守")];
    toPublicFollowStrategies(input, {
      ...DEFAULT_FOLLOW_DISPLAY,
      showParams: false,
    });
    expect(input[0].params.minWallets).toBe(3);
  });
});

describe("toPublicFollowStrategies · 逐档露出", () => {
  const all = [strat("巨鲸"), strat("超级巨鲸"), strat("保守")];

  it("visibleCodes=null:全档露出", () => {
    const out = toPublicFollowStrategies(all, DEFAULT_FOLLOW_DISPLAY);
    expect(out.map((s) => s.name)).toEqual(["巨鲸", "超级巨鲸", "保守"]);
  });

  it("白名单按 code 过滤,未露出的档整条不出现", () => {
    // 整条剔除(而不是只藏卡片)是四块内容一致的关键:曲线、矩阵、仓位
    // 都是从 strategies[] 派生的,源头拿掉就不会出现「卡片没了但曲线里
    // 还有它那条线」。
    const out = toPublicFollowStrategies(all, {
      ...DEFAULT_FOLLOW_DISPLAY,
      visibleCodes: ["whale_follow", "conservative_consensus"],
    });
    expect(out.map((s) => s.name)).toEqual(["巨鲸", "保守"]);
  });

  it("白名单空数组:一档都不露出", () => {
    const out = toPublicFollowStrategies(all, {
      ...DEFAULT_FOLLOW_DISPLAY,
      visibleCodes: [],
    });
    expect(out).toEqual([]);
  });

  it("过滤与剥参数同时生效", () => {
    const out = toPublicFollowStrategies(all, {
      ...DEFAULT_FOLLOW_DISPLAY,
      visibleCodes: ["whale_follow"],
      showParams: false,
    });
    expect(out).toHaveLength(1);
    expect(Object.keys(out[0].params)).not.toContain("minSingleFillUsd");
  });
});

describe("applyHistoryDepth · 历史深度投影(M7)", () => {
  const NOW = 1_800_000_000;
  const DAY = 86_400;
  const fx = () => [
    {
      id: 1,
      name: "巨鲸跟单",
      open: [{ id: 1, exit_ts: null }],
      settled: [
        { id: 2, exit_ts: NOW - 5 * DAY },
        { id: 3, exit_ts: NOW - 40 * DAY },
        { id: 4, exit_ts: null },
      ],
    },
  ];

  it("null = 不动(付费全量)", () => {
    const input = fx();
    expect(applyHistoryDepth(input, null, NOW)).toBe(input);
  });

  it("0 = 两数组皆空(匿名),入参不动", () => {
    const input = fx();
    const out = applyHistoryDepth(input, 0, NOW);
    expect(out[0].open).toEqual([]);
    expect(out[0].settled).toEqual([]);
    expect(input[0].settled).toHaveLength(3);
  });

  it("N 天只留窗口内的已结算行,open 不动,序列化后没有窗口外的 exit_ts", () => {
    const out = applyHistoryDepth(fx(), 30, NOW);
    expect(out[0].open).toHaveLength(1);
    expect(out[0].settled.map((p) => p.id)).toEqual([2]);
    expect(JSON.stringify(out)).not.toContain(String(NOW - 40 * DAY));
  });
});

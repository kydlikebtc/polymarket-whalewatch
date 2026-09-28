import { describe, expect, it } from "vitest";
import type { MarketMeta } from "./gamma";
import {
  createLogThrottle,
  formatMetaMissingLine,
  formatSettlementStallLine,
  formatSyntheticLine,
  isSyntheticConditionId,
  PRICE_UNUSABLE_REMEDY,
  resolveSettlementExit,
  type SettlementStall,
} from "./settlementExit";

// 结算判定纯函数(lib/settlementExit)。背景:2026-09-26 cs2-eye-k271 巨鲸档仓位
// 在市场已终局、缓存已终局、同市场早期赢家档已结算的情况下仍永久 open ——
// 结算循环里两处 `continue` 完全静默,日志推不出任何原因。这组用例钉死:
//   1. 每一种「没结算」都有可枚举的原因(hold = 正常等待,stuck = 该结算却
//      结算不了);
//   2. outcome_index 不可用时按 outcome 名兜底,而不是永远卡住;边界收紧:
//      index 落在 outcomes 内就按 index,该位没价就 stuck,不退到按名;
//   3. 汇总日志行列得出仓 id / cid / index / outcome,运营者能直接查库。
const meta = (o: Partial<MarketMeta> = {}): MarketMeta => ({
  conditionId: "c1",
  volume24hr: null,
  liquidity: null,
  endDate: null,
  closed: true,
  category: null,
  outcomes: ["EYEBALLERS", "K27"],
  outcomePrices: [0, 1],
  clobTokenIds: ["tokA", "tokB"],
  feesEnabled: false,
  feeType: null,
  feeSchedule: null,
  umaDisputed: false,
  gameStartTime: null,
  eventStartTime: null,
  ...o,
});
const row = (
  o: Partial<{
    id: number;
    condition_id: string;
    outcome: string | null;
    outcome_index: number | null;
  }> = {},
) => ({ id: 7, condition_id: "c1", outcome: "K27", outcome_index: 1, ...o });

describe("resolveSettlementExit — hold(正常等待)", () => {
  it("meta 缺失 → hold/meta_missing(不知道就不结算)", () => {
    expect(resolveSettlementExit(row(), undefined)).toEqual({
      kind: "hold",
      reason: "meta_missing",
    });
  });

  it("市场未 closed → hold/market_open(正常持仓中)", () => {
    expect(resolveSettlementExit(row(), meta({ closed: false }))).toEqual({
      kind: "hold",
      reason: "market_open",
    });
  });

  it("UMA 争议中的 closed 市场 → hold/uma_disputed(价格仍可能被推翻)", () => {
    expect(resolveSettlementExit(row(), meta({ umaDisputed: true }))).toEqual({
      kind: "hold",
      reason: "uma_disputed",
    });
  });

  it("umaDisputed=null(未知)按未争议处理 —— fail-open,与既有结算纪律一致", () => {
    expect(resolveSettlementExit(row(), meta({ umaDisputed: null })).kind).toBe(
      "settle",
    );
  });
});

describe("resolveSettlementExit — index 可用", () => {
  it("index 可用且价有限 → settle via index,无 note", () => {
    expect(resolveSettlementExit(row(), meta())).toEqual({
      kind: "settle",
      exit: 1,
      index: 1,
      via: "index",
    });
  });

  it("index 可用但该位价格 NaN(内存里的坏值)→ stuck/price_unusable,detail 用 String 渲染而不是 JSON 的 null", () => {
    const v = resolveSettlementExit(row(), meta({ outcomePrices: [0, NaN] }));
    expect(v).toMatchObject({ kind: "stuck", reason: "price_unusable" });
    if (v.kind !== "stuck") throw new Error("unreachable");
    expect(v.detail).toContain("outcomePrices[1]=NaN");
    expect(v.detail).toContain("[0,NaN]");
  });

  it("index 可用但该位是 null(缓存 JSON 的真实形态:JSON.stringify(NaN) → null)→ stuck/price_unusable", () => {
    const v = resolveSettlementExit(
      row(),
      meta({ outcomePrices: [0, null as unknown as number] }),
    );
    expect(v).toMatchObject({ kind: "stuck", reason: "price_unusable" });
  });

  it("index 落在 outcomes 内但 outcomePrices 被截短 → stuck/price_unusable,**不**退到按名兜底(按名会做一次不可逆的错误结算)", () => {
    const v = resolveSettlementExit(
      row({ outcome_index: 1, outcome: "EYEBALLERS" }),
      meta({ outcomePrices: [1] }),
    );
    expect(v).toMatchObject({ kind: "stuck", reason: "price_unusable" });
    if (v.kind !== "stuck") throw new Error("unreachable");
    expect(v.detail).toContain("outcomePrices[1]=undefined");
  });

  it("结算价不在 [0,1] 内(gamma 形状坏了)→ stuck/price_unusable", () => {
    const v = resolveSettlementExit(row(), meta({ outcomePrices: [0, 1.7] }));
    expect(v).toMatchObject({ kind: "stuck", reason: "price_unusable" });
    if (v.kind !== "stuck") throw new Error("unreachable");
    expect(v.detail).toContain("不在 [0,1]");
  });

  it("outcomePrices 为空 → stuck/price_unusable,原因说清是价格数组缺失而不是 index", () => {
    const v = resolveSettlementExit(row(), meta({ outcomePrices: [] }));
    expect(v).toMatchObject({ kind: "stuck", reason: "price_unusable" });
    if (v.kind !== "stuck") throw new Error("unreachable");
    expect(v.detail).toContain("outcomePrices 为空");
  });

  it("index 可用但与 outcome 名指向不同下标 → 仍按 index 结算(不改既有语义),note 提示不一致", () => {
    const v = resolveSettlementExit(
      row({ outcome_index: 0, outcome: "K27" }),
      meta(),
    );
    expect(v).toMatchObject({
      kind: "settle",
      exit: 0,
      index: 0,
      via: "index",
    });
    if (v.kind !== "settle") throw new Error("unreachable");
    expect(v.note).toContain("不一致");
  });

  it("outcomes 缺失时退到 outcomePrices 长度做上界", () => {
    const v = resolveSettlementExit(row(), meta({ outcomes: [] }));
    expect(v).toMatchObject({
      kind: "settle",
      exit: 1,
      index: 1,
      via: "index",
    });
  });
});

describe("resolveSettlementExit — index 不可用 → 按 outcome 名兜底", () => {
  it("index 为 NULL(列缺失/老行)→ 按 outcome 名定位 → settle via outcome_name,note 说明兜底", () => {
    const v = resolveSettlementExit(row({ outcome_index: null }), meta());
    expect(v).toMatchObject({
      kind: "settle",
      exit: 1,
      index: 1,
      via: "outcome_name",
    });
    if (v.kind !== "settle") throw new Error("unreachable");
    expect(v.note).toContain("outcome_index=null");
    expect(v.note).toContain("K27");
  });

  it.each([5, -1, 0.5, NaN, undefined as unknown as number])(
    "index=%s 不可用,outcome 名匹配 → settle via outcome_name",
    (idx) => {
      const v = resolveSettlementExit(row({ outcome_index: idx }), meta());
      expect(v).toMatchObject({
        kind: "settle",
        exit: 1,
        index: 1,
        via: "outcome_name",
      });
    },
  );

  it("index 越界且 outcome 名对不上 → stuck/outcome_index_unusable,detail 带 index、outcome 与 gamma outcomes", () => {
    const v = resolveSettlementExit(
      row({ outcome_index: 5, outcome: "Nobody" }),
      meta(),
    );
    expect(v).toMatchObject({
      kind: "stuck",
      reason: "outcome_index_unusable",
    });
    if (v.kind !== "stuck") throw new Error("unreachable");
    expect(v.detail).toContain("outcome_index=5");
    expect(v.detail).toContain("Nobody");
    expect(v.detail).toContain("EYEBALLERS");
  });

  it("index 与 outcome 都为 null → stuck/outcome_index_unusable(fail-closed,绝不猜)", () => {
    const v = resolveSettlementExit(
      row({ outcome_index: null, outcome: null }),
      meta(),
    );
    expect(v).toMatchObject({
      kind: "stuck",
      reason: "outcome_index_unusable",
    });
  });

  it("outcome 名匹配忽略首尾空白;空串不匹配任何 outcome", () => {
    expect(
      resolveSettlementExit(
        row({ outcome_index: null, outcome: " K27 " }),
        meta(),
      ),
    ).toMatchObject({ kind: "settle", index: 1, via: "outcome_name" });
    expect(
      resolveSettlementExit(row({ outcome_index: null, outcome: "" }), meta()),
    ).toMatchObject({ kind: "stuck", reason: "outcome_index_unusable" });
  });

  it("按名兜底命中但该位价格 NaN → stuck/price_unusable", () => {
    const v = resolveSettlementExit(
      row({ outcome_index: null }),
      meta({ outcomePrices: [0, NaN] }),
    );
    expect(v).toMatchObject({ kind: "stuck", reason: "price_unusable" });
  });
});

describe("isSyntheticConditionId(组合盘 cid 识别)", () => {
  it("真 conditionId(0x + 64 hex)不是组合盘", () => {
    expect(
      isSyntheticConditionId(
        "0x0d97f8a6b6e969ea431887eb6dab52ae990de5fc133af551d841582d2b2648b6",
      ),
    ).toBe(false);
  });

  it("「A AND B」组合盘实测形态(62 hex,末尾 28 个 0)是组合盘", () => {
    expect(
      isSyntheticConditionId(
        "0x03f2a12b109c4c051d6be42d16604a923b0000000000000000000000000000",
      ),
    ).toBe(true);
  });

  it("只认末尾一长串 0 这一个特征:短 id(测试/回放夹具的 c1)不是组合盘", () => {
    expect(
      isSyntheticConditionId("0x" + "ab".repeat(24) + "0".repeat(16)),
    ).toBe(true);
    expect(isSyntheticConditionId("c1")).toBe(false);
    expect(isSyntheticConditionId("0xabc00")).toBe(false);
  });
});

describe("formatSettlementStallLine / formatMetaMissingLine / formatSyntheticLine", () => {
  const stall = (o: Partial<SettlementStall> = {}): SettlementStall => ({
    id: 7384,
    conditionId:
      "0x0d97f8a6b6e969ea431887eb6dab52ae990de5fc133af551d841582d2b2648b6",
    outcome: "K27",
    outcomeIndex: null,
    reason: "outcome_index_unusable",
    detail: "outcome_index=null",
    ...o,
  });

  it("无滞留 → null(正常轮不打这行)", () => {
    expect(formatSettlementStallLine([])).toBeNull();
    expect(formatMetaMissingLine([])).toBeNull();
    expect(formatSyntheticLine([])).toBeNull();
  });

  it("按原因分组,每仓列 id / cid 前缀 / index / outcome,并给出总数;price_unusable 组附处置办法", () => {
    const line = formatSettlementStallLine([
      stall(),
      stall({
        id: 9,
        reason: "price_unusable",
        detail: "outcomePrices[1]=NaN",
        outcomeIndex: 1,
      }),
    ]);
    expect(line).not.toBeNull();
    expect(line).toContain("[follow] 结算滞留");
    expect(line).toContain("2 仓");
    expect(line).toContain("outcome_index_unusable");
    expect(line).toContain("price_unusable");
    expect(line).toContain("#7384");
    expect(line).toContain("0x0d97f8a6b6");
    expect(line).toContain("idx=null");
    expect(line).toContain("K27");
    expect(line).toContain("#9");
    expect(line).toContain("idx=1");
    expect(line).toContain(PRICE_UNUSABLE_REMEDY);
    expect(line).toContain("DELETE FROM market_meta");
  });

  it("每组最多列 8 仓,超出以 +N 收口 —— 一行日志,不刷屏", () => {
    const many = Array.from({ length: 11 }, (_, i) => stall({ id: 100 + i }));
    const line = formatSettlementStallLine(many)!;
    expect(line).toContain("#107");
    expect(line).not.toContain("#108");
    expect(line).toContain("+3");
    expect(line).toContain("11 仓");
  });

  it("meta 缺失行:列 id 与 cid 前缀,超 8 个截断", () => {
    const line = formatMetaMissingLine([
      {
        id: 1,
        conditionId:
          "0xabababababababababababababababababababababababababababababababab",
      },
    ])!;
    expect(line).toContain("[follow] meta 缺失");
    expect(line).toContain("#1");
    expect(line).toContain("0xababababab");
    const many = Array.from({ length: 10 }, (_, i) => ({
      id: i,
      conditionId: "0xabc",
    }));
    expect(formatMetaMissingLine(many)).toContain("+2");
  });

  it("组合盘存量行:点名仓 id,说明是待人工处置的存量而非故障", () => {
    const line = formatSyntheticLine([
      {
        id: 42,
        conditionId:
          "0x03f2a12b109c4c051d6be42d16604a923b0000000000000000000000000000",
      },
    ])!;
    expect(line).toContain("[follow] 组合盘仓位");
    expect(line).toContain("#42");
    expect(line).toContain("0x03f2a12b10");
    expect(line).toContain("人工处置");
  });
});

describe("createLogThrottle(持续状态的日志限流)", () => {
  it("同一 key 在间隔内只放行一次;间隔到了再放行;key 变了立刻放行", () => {
    const t = createLogThrottle(3600);
    expect(t.shouldLog("a", 1000)).toBe(true);
    expect(t.shouldLog("a", 1000 + 300)).toBe(false);
    expect(t.shouldLog("a", 1000 + 3599)).toBe(false);
    expect(t.shouldLog("a", 1000 + 3600)).toBe(true);
    expect(t.shouldLog("b", 1000 + 3601)).toBe(true);
  });

  it("reset 后同一 key 立刻放行(测试隔离用)", () => {
    const t = createLogThrottle(3600);
    expect(t.shouldLog("a", 1000)).toBe(true);
    expect(t.shouldLog("a", 1001)).toBe(false);
    t.reset();
    expect(t.shouldLog("a", 1002)).toBe(true);
  });
});

import { describe, expect, it } from "vitest";
import { VARIANTS, VARIANT_CODE_RE, enabledVariants, variantByCode, variantExecDelayMs } from "./variants";

describe("updown variants", () => {
  it("主组 stop10_keep,止损 0.10、第二止损保留;另有 100 毫秒执行的对照组(Y3)", () => {
    expect(VARIANTS.map((v) => v.code)).toEqual(["stop10_keep", "stop10_keep_d100"]);
    expect(VARIANTS.filter((v) => v.primary).map((v) => v.code)).toEqual(["stop10_keep"]);
    expect(variantByCode("stop10_keep_d100")).toMatchObject({ primary: false, execDelayMs: 100 });
    expect(variantExecDelayMs(variantByCode("stop10_keep")!, 250)).toBe(250);
    expect(variantExecDelayMs(variantByCode("stop10_keep_d100")!, 250)).toBe(100);
    expect(variantByCode("stop10_keep")).toMatchObject({
      stopPrice: 0.1,
      policy: "keep",
      primary: true,
    });
    expect(variantByCode("stop20_cancel")).toBeNull();
  });

  it("码冻结格式 stopNN_(keep|cancel):NN/100 = 止损价,后缀 = 政策,码唯一", () => {
    const codes = new Set<string>();
    for (const v of VARIANTS) {
      const m = VARIANT_CODE_RE.exec(v.code);
      expect(m, v.code).not.toBeNull();
      expect(Number(m![1]) / 100).toBeCloseTo(v.stopPrice, 9);
      expect(m![2]).toBe(v.policy);
      expect(m![3] == null ? undefined : Number(m![3])).toBe(v.execDelayMs);
      expect(codes.has(v.code), `重复码 ${v.code}`).toBe(false);
      codes.add(v.code);
    }
  });

  it("enabledVariants(false) 只给主组;(true) 给全部", () => {
    expect(enabledVariants(false).every((v) => v.primary)).toBe(true);
    expect(enabledVariants(true).length).toBe(VARIANTS.length);
  });
});

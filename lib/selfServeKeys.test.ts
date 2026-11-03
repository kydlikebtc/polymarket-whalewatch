import { describe, it, expect } from "vitest";
import { SELF_SERVE_SCOPES, clampSelfServeScopes } from "./selfServeKeys";
import { KEY_SCOPES, PUSHABLE_TYPES } from "./keyScopes";

describe("自助 key 的范围闸", () => {
  // 这条是本模块存在的全部理由。market 与 wallet 是 KEY_SCOPES 里会按需打上游
  // 的能力，自助发放它们 = 把引擎自己依赖的共享调用预算敞开。
  it("⚠️ market / wallet 不在自助范围内 —— 它们是会打上游的能力", () => {
    for (const cap of ["market", "wallet"]) {
      expect(KEY_SCOPES).toContain(cap);
      expect(SELF_SERVE_SCOPES).not.toContain(cap);
    }
  });

  it("⚠️ 请求里夹带 wallet 同样被静默丢弃;只要 wallet → null", () => {
    expect(clampSelfServeScopes(["large", "wallet"])).toEqual(["large"]);
    expect(clampSelfServeScopes(["wallet"])).toBeNull();
  });

  it("自助范围 = 可推送的事件类型全集", () => {
    expect([...SELF_SERVE_SCOPES].sort()).toEqual([...PUSHABLE_TYPES].sort());
  });

  it("不传范围 → 给全部自助范围（不含 market）", () => {
    const got = clampSelfServeScopes(null);
    expect(got).not.toBeNull();
    expect(got).not.toContain("market");
    expect([...got!].sort()).toEqual([...SELF_SERVE_SCOPES].sort());
  });

  it("空数组等同不传", () => {
    expect(clampSelfServeScopes([])).toEqual(clampSelfServeScopes(null));
  });

  it("只要请求的子集", () => {
    expect(clampSelfServeScopes(["large"])).toEqual(["large"]);
  });

  it("⚠️ 请求里夹带 market 被静默丢弃，其余保留", () => {
    expect(clampSelfServeScopes(["large", "market"])).toEqual(["large"]);
  });

  it("⚠️ 只请求 market → 裁剪后为空，返回 null 让调用方拒绝", () => {
    // 不能退化成「给全部」—— 那会让「只要 market」这个越权请求
    // 反而拿到比合法请求更多的东西。
    expect(clampSelfServeScopes(["market"])).toBeNull();
  });

  it("全是未知范围也返回 null", () => {
    expect(clampSelfServeScopes(["不存在的范围", "another"])).toBeNull();
  });

  it("不改动传入数组", () => {
    const req = ["large", "market"];
    clampSelfServeScopes(req);
    expect(req).toEqual(["large", "market"]);
  });
});

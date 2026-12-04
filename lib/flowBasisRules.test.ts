import { describe, expect, it } from "vitest";
import {
  basisEntry,
  basisFromSearch,
  DEFAULT_FLOW_BASIS,
  FLOW_BASES,
  FLOW_BASIS_PARAM,
  FLOW_BASIS_STORE_KEY,
  parseBasisParam,
  parseStoredBasis,
} from "./flowBasisRules";
import { FEED_VIEW_STORE_KEY } from "./feedViewRules";
import { buildQueryString } from "../app/urlQuery";

// 大单资金流「按单笔、按合单」的规则(拆单聚合 S24,P22)。接口答 400 的那一半在两个路由的
// 测试里,浏览器里那一份在 app/filters/flowBasisStore.test.ts。

describe("接口的 basis 参数", () => {
  it("不带是默认的按单笔;fill、order 照收", () => {
    expect(DEFAULT_FLOW_BASIS).toBe("fill");
    expect(parseBasisParam(null)).toBe("fill");
    expect(parseBasisParam("fill")).toBe("fill");
    expect(parseBasisParam("order")).toBe("order");
    expect([...FLOW_BASES]).toEqual(["fill", "order"]);
  });

  it("认不出来是 null(接口答 400),不悄悄换成默认", () => {
    for (const bad of ["", "orders", "Order", "FILL", " order", "order,fill"]) {
      expect(parseBasisParam(bad)).toBeNull();
    }
  });
});

describe("地址栏", () => {
  it("没带 basis:null(用本机记着的)", () => {
    expect(basisFromSearch(new URLSearchParams(""))).toBeNull();
    expect(basisFromSearch(new URLSearchParams("?win=7d"))).toBeNull();
  });

  it("带了就听它的;认不出来按默认", () => {
    expect(basisFromSearch(new URLSearchParams("?basis=order"))).toBe("order");
    expect(basisFromSearch(new URLSearchParams("?basis=fill"))).toBe("fill");
    expect(basisFromSearch(new URLSearchParams("?basis=orders"))).toBe("fill");
    expect(basisFromSearch(new URLSearchParams("?basis="))).toBe("fill");
  });

  it("写回地址栏:默认的不写,按合单写 basis=order,和别的参数并排", () => {
    expect(basisEntry("fill")).toEqual([FLOW_BASIS_PARAM, null]);
    expect(basisEntry("order")).toEqual([FLOW_BASIS_PARAM, "order"]);
    expect(buildQueryString([["win", "7d"], basisEntry("order")])).toBe(
      "?win=7d&basis=order",
    );
    expect(buildQueryString([["win", null], basisEntry("fill")])).toBe("");
    // 写回去的再读回来还是它:刷新之后保持。
    for (const v of FLOW_BASES) {
      const qs = buildQueryString([basisEntry(v)]);
      expect(
        basisFromSearch(new URLSearchParams(qs)) ?? DEFAULT_FLOW_BASIS,
      ).toBe(v);
    }
  });
});

describe("本机记着的", () => {
  it("没有、读坏了都按默认", () => {
    expect(parseStoredBasis(null)).toBe("fill");
    expect(parseStoredBasis(undefined)).toBe("fill");
    expect(parseStoredBasis("{bad")).toBe("fill");
    expect(parseStoredBasis("order")).toBe("order");
  });

  it("和「按成交、按订单」各记各的(两个切换管的不是一回事)", () => {
    expect(FLOW_BASIS_STORE_KEY).toBe("ww.basis");
    expect(FLOW_BASIS_STORE_KEY).not.toBe(FEED_VIEW_STORE_KEY);
  });
});

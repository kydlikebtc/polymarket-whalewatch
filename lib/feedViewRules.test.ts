import { describe, expect, it } from "vitest";
import {
  DEFAULT_FEED_VIEW,
  FEED_VIEW_PARAM,
  FEED_VIEWS,
  parseStoredView,
  parseViewParam,
  viewEntry,
  viewFromSearch,
} from "./feedViewRules";
import { buildQueryString } from "../app/urlQuery";

// 「按成交、按订单」的规则（拆单聚合 S18，P16 验收 5 的规则这一半；接口答 400 的那一半在
// lib/orders/feedView.test.ts）。

describe("接口的 view 参数", () => {
  it("不带是默认的按成交；fill、order 照收", () => {
    expect(DEFAULT_FEED_VIEW).toBe("fill");
    expect(parseViewParam(null)).toBe("fill");
    expect(parseViewParam("fill")).toBe("fill");
    expect(parseViewParam("order")).toBe("order");
    expect([...FEED_VIEWS]).toEqual(["fill", "order"]);
  });

  it("认不出来是 null（接口答 400），不悄悄换成默认", () => {
    for (const bad of ["", "orders", "Order", "FILL", " order", "order,fill"]) {
      expect(parseViewParam(bad)).toBeNull();
    }
  });
});

describe("地址栏", () => {
  it("没带 view：null（用本机记着的）", () => {
    expect(viewFromSearch(new URLSearchParams(""))).toBeNull();
    expect(viewFromSearch(new URLSearchParams("?minUsd=50000"))).toBeNull();
  });

  it("带了就听它的；认不出来按默认", () => {
    expect(viewFromSearch(new URLSearchParams("?view=order"))).toBe("order");
    expect(viewFromSearch(new URLSearchParams("?view=fill"))).toBe("fill");
    expect(viewFromSearch(new URLSearchParams("?view=orders"))).toBe("fill");
    expect(viewFromSearch(new URLSearchParams("?view="))).toBe("fill");
  });

  it("写回地址栏：默认的不写，按订单写 view=order，和别的参数并排", () => {
    expect(viewEntry("fill")).toEqual([FEED_VIEW_PARAM, null]);
    expect(viewEntry("order")).toEqual([FEED_VIEW_PARAM, "order"]);
    expect(buildQueryString([["minUsd", "50000"], viewEntry("order")])).toBe(
      "?minUsd=50000&view=order",
    );
    expect(buildQueryString([["minUsd", null], viewEntry("fill")])).toBe("");
    // 写回去的再读回来还是它：刷新之后保持。
    for (const v of FEED_VIEWS) {
      const qs = buildQueryString([viewEntry(v)]);
      expect(viewFromSearch(new URLSearchParams(qs)) ?? DEFAULT_FEED_VIEW).toBe(
        v,
      );
    }
  });
});

describe("本机记着的", () => {
  it("没有、读坏了都按默认", () => {
    expect(parseStoredView(null)).toBe("fill");
    expect(parseStoredView(undefined)).toBe("fill");
    expect(parseStoredView("")).toBe("fill");
    expect(parseStoredView('{"view":"order"}')).toBe("fill");
    expect(parseStoredView("order")).toBe("order");
    expect(parseStoredView("fill")).toBe("fill");
  });
});

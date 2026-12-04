import { describe, expect, it } from "vitest";
import {
  DEFAULT_MARKER_MODE,
  MARKER_MODES,
  MARKER_READ_FACTOR,
  MARKERS_PARAM,
  MARKERS_STORE_KEY,
  PAGE_MARKER_MODE,
  parseMarkersParam,
  parseStoredMarkers,
} from "./markerModeRules";

// 市场卡标记两种画法的规则（拆单聚合 S19，P17）：接口默认逐笔（和改动之前一样），页面默认按合单。

describe("两个默认", () => {
  it("接口不带参数是逐笔；页面没选过是按合单", () => {
    expect(MARKER_MODES).toEqual(["fill", "order"]);
    expect(DEFAULT_MARKER_MODE).toBe("fill");
    expect(PAGE_MARKER_MODE).toBe("order");
    expect(MARKERS_PARAM).toBe("markers");
    expect(MARKERS_STORE_KEY).toBe("ww.markers");
    expect(MARKER_READ_FACTOR).toBe(10);
  });
});

describe("接口的 markers 参数", () => {
  it("不带是逐笔；fill、order 原样", () => {
    expect(parseMarkersParam(null)).toBe("fill");
    expect(parseMarkersParam("fill")).toBe("fill");
    expect(parseMarkersParam("order")).toBe("order");
  });

  it("认不出来是 null（站内接口答 400，对外的回落默认）", () => {
    for (const bad of ["", "orders", "ORDER", "Fill", " order", "fill,order"]) {
      expect(parseMarkersParam(bad), bad).toBeNull();
    }
  });
});

describe("本机记着的", () => {
  it("没记、读坏了都按页面的默认（按合单）", () => {
    expect(parseStoredMarkers(null)).toBe("order");
    expect(parseStoredMarkers(undefined)).toBe("order");
    for (const bad of ["", "{bad", "orders", "FILL"]) {
      expect(parseStoredMarkers(bad), bad).toBe("order");
    }
  });

  it("记着的两种原样", () => {
    expect(parseStoredMarkers("fill")).toBe("fill");
    expect(parseStoredMarkers("order")).toBe("order");
  });
});

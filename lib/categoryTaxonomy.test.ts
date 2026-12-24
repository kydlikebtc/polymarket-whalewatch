import { describe, expect, it } from "vitest";
import { catLabel, subLabel } from "./categoryLabel";
import {
  canonicalCategory,
  categoryListed,
  PRIMARY_CATEGORIES,
  taxonomyFromLabels,
} from "./categoryTaxonomy";

describe("标签 → 品类", () => {
  it("标签里有一级品类:按先后取第一个,和以前一样", () => {
    expect(taxonomyFromLabels(["Soccer", "Sports", "FIFA World Cup"])).toEqual({
      category: "Sports",
      subcategory: "Soccer",
    });
    expect(taxonomyFromLabels(["Iran", "World", "Politics"])).toEqual({
      category: "Politics",
      subcategory: "",
    });
  });

  it("没有一级品类:主题标签归到一级品类,主题放进二级,原始标签带出来", () => {
    // 2026-12-24 线上品类页里单独成一类的那几个。
    const cases: [string, string, string][] = [
      ["Geopolitics", "World", "Geopolitics"],
      ["Iran", "World", "Iran"],
      ["Iran Regime", "World", "Iran"],
      ["Cuba", "World", "Cuba"],
      ["putin", "World", "Russia"],
      ["Trump", "Politics", "Trump"],
      ["Oil", "Finance", "Oil"],
    ];
    for (const [raw, category, subcategory] of cases) {
      expect(taxonomyFromLabels([raw])).toEqual({ category, subcategory, raw });
    }
    // 第一个标签不认得:看后面的,记下的是起作用的那个。
    expect(taxonomyFromLabels(["Weekly", "Cuba"])).toEqual({
      category: "World",
      subcategory: "Cuba",
      raw: "Cuba",
    });
  });

  it("一个都不认得:品类空着,记下第一个标签;一个标签都没有是 null", () => {
    expect(taxonomyFromLabels(["Something New", "Weekly"])).toEqual({
      category: "",
      subcategory: "",
      raw: "Something New",
    });
    expect(taxonomyFromLabels([])).toBeNull();
    expect(taxonomyFromLabels([""])).toBeNull();
  });

  it("归出来的一级品类和主题在中文页面上都有译名", () => {
    for (const c of PRIMARY_CATEGORIES) {
      expect(catLabel(c), c).toMatch(/[一-鿿]/);
    }
    for (const raw of ["Iran", "Cuba", "putin", "Oil", "Israel", "Gaza"]) {
      const tax = taxonomyFromLabels([raw]);
      expect(subLabel(tax?.subcategory ?? ""), raw).toMatch(/[一-鿿]/);
    }
  });
});

describe("规则里写的品类", () => {
  it("不分大小写,旧的原始标签对得上归并后的品类;没有品类的事件不算", () => {
    expect(canonicalCategory("politics")).toBe("Politics");
    expect(canonicalCategory("Iran Regime")).toBe("World");
    expect(canonicalCategory("Something New")).toBe("Something New");
    expect(categoryListed(["politics", "sports"], "Politics")).toBe(true);
    expect(categoryListed(["Iran"], "World")).toBe(true);
    expect(categoryListed(["Sports"], "Politics")).toBe(false);
    expect(categoryListed(["Sports"], null)).toBe(false);
    expect(categoryListed(["Sports"], "")).toBe(false);
  });
});

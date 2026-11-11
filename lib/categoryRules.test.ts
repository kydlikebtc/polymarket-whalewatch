import { describe, expect, it } from "vitest";
import {
  CATEGORY_SLUG_MAX_LEN,
  categoryHref,
  categorySlug,
  findCategory,
  parseCategorySlug,
} from "./categoryRules";

describe("categorySlug", () => {
  it("小写,字母和数字以外的连成一个「-」,头尾不留", () => {
    expect(categorySlug("Politics")).toBe("politics");
    expect(categorySlug("Pop Culture")).toBe("pop-culture");
    expect(categorySlug("  Formula 1 / F1 ")).toBe("formula-1-f1");
  });

  it("上游没给品类的叫 other;字母以外的文字照留", () => {
    expect(categorySlug("other")).toBe("other");
    expect(categorySlug("政治")).toBe("政治");
    expect(categoryHref("政治")).toBe(`/category/${encodeURIComponent("政治")}`);
  });

  it("整个名字没有字母和数字:拿码位拼一个固定的名字", () => {
    expect(categorySlug("!!")).toBe("c-21-21");
    expect(categorySlug("!!")).toBe(categorySlug("!!"));
  });
});

describe("parseCategorySlug", () => {
  it("去掉空白,照地址的规矩重写一遍;空的和太长的是 null", () => {
    expect(parseCategorySlug(" Pop-Culture ")).toBe("pop-culture");
    expect(parseCategorySlug("Pop Culture")).toBe("pop-culture");
    expect(parseCategorySlug("OTHER")).toBe("other");
    expect(parseCategorySlug("")).toBeNull();
    expect(parseCategorySlug(null)).toBeNull();
    expect(parseCategorySlug("a".repeat(CATEGORY_SLUG_MAX_LEN + 1))).toBeNull();
  });
});

describe("findCategory", () => {
  it("两个品类转出同一个地址:没给品类的优先,别的按名字先到先得", () => {
    const rows = [{ key: "Pop-Culture" }, { key: "Pop Culture" }, { key: "other" }];
    expect(findCategory(rows, "pop-culture")?.key).toBe("Pop Culture");
    expect(findCategory([{ key: "Other" }, { key: "other" }], "other")?.key).toBe(
      "other",
    );
    expect(findCategory(rows, "sports")).toBeNull();
  });
});

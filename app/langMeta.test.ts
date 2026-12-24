import { describe, expect, it } from "vitest";
import { CJK_TEXT, englishPart } from "../lib/i18n/paths";
import { englishMetadata } from "./langMeta";
import { PAGE_META, pageMetadata } from "./pageMeta";

describe("englishMetadata", () => {
  it("每个登记过的页面都剩得下一段纯英文的标题和描述", () => {
    for (const path of Object.keys(PAGE_META)) {
      const m = englishMetadata(pageMetadata(path));
      const title = (m.title as { default: string }).default;
      expect(title, path).toMatch(/^[A-Z][\x20-\x7e]+$/);
      expect(m.description, path).toMatch(/^[A-Z0-9].{40,}\.$/);
      expect(m.description, path).not.toMatch(CJK_TEXT);
      // 只去掉中文,不丢别的英文句子。
      expect(PAGE_META[path].description.startsWith(m.description!)).toBe(true);
    }
  });

  it("canonical 和 robots 原样;纯英文的不动", () => {
    expect(
      englishMetadata({
        title: "A — b",
        alternates: { canonical: "/a" },
        robots: { index: false },
      }),
    ).toEqual({
      title: "A — b",
      alternates: { canonical: "/a" },
      robots: { index: false },
    });
  });

  it("没有英文的描述不写,让根布局的顶上", () => {
    expect(englishPart("全中文")).toBe("");
    expect(englishMetadata({ description: "全中文" }).description).toBe(
      undefined,
    );
  });
});

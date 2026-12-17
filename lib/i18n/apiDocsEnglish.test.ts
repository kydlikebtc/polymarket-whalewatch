// /api-docs 英文外壳的完整性闸(T19)。
//
// 英文页顶上的端点表逐行读 OPERATIONS / WEBHOOKS 的 summary,左栏目录与二级
// 标题读 docs/api-access.md 的 `## ` 行 —— 它们都不是 t("…") 字面量,覆盖率
// 扫描看不见。新增端点或新开一节时少了英文,这里拦住,而不是让英文页悄悄回落
// 成中文。
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { OPERATIONS, WEBHOOKS } from "../openapi/operations";
import { DICT } from "./dict";

const CJK = /[\u4e00-\u9fff]/;

describe("/api-docs English shell", () => {
  it("every endpoint summary has an English value", () => {
    const missing = [
      ...OPERATIONS.map((op) => op.summary),
      ...WEBHOOKS.map((w) => w.summary),
    ].filter((zh) => !DICT[zh] || CJK.test(DICT[zh]));
    expect(missing).toEqual([]);
  });

  it("every section heading of docs/api-access.md has an English value", () => {
    const md = readFileSync(
      join(process.cwd(), "docs", "api-access.md"),
      "utf8",
    );
    const heads = md
      .split("\n")
      .filter((l) => l.startsWith("## "))
      .map((l) => l.slice(3));
    expect(heads.length).toBeGreaterThan(20);
    const missing = heads.filter((zh) => !DICT[zh] || CJK.test(DICT[zh]));
    expect(missing).toEqual([]);
  });
});

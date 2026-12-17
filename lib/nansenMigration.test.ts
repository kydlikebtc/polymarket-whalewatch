import { describe, expect, it } from "vitest";
import { DICT } from "./i18n/dict";
import { NANSEN_ROWS } from "./nansenMigration";
import { OPERATIONS } from "./openapi/operations";

// 迁移页(T26)的验收:每一行都有对应的接口链接,或者明确写「没有」。

describe("Nansen 迁移对照表", () => {
  it("12 行,Nansen 路径不重复(清单读自它 2026-11-06 的更新日志)", () => {
    expect(NANSEN_ROWS).toHaveLength(12);
    const paths = NANSEN_ROWS.map((r) => r.nansenPath);
    expect(new Set(paths).size).toBe(12);
    for (const p of paths) expect(p).toMatch(/^\/[a-z-]+$/);
  });

  it("每个本站接口都在契约路径表里(方法也对),页面才链得到文档小节", () => {
    for (const r of NANSEN_ROWS) {
      if (!r.ours) continue;
      const op = OPERATIONS.find(
        (o) =>
          o.path === r.ours!.path && (o.method ?? "get") === r.ours!.method,
      );
      expect(op, `${r.nansenPath} → ${r.ours.path}`).toBeDefined();
      expect(op!.anchor).toBeTruthy();
    }
  });

  it("有 / 部分 必须给接口;没有接口的行一定标「没有」,说明也照实写没有", () => {
    for (const r of NANSEN_ROWS) {
      if (r.status !== "none") expect(r.ours, r.nansenPath).not.toBeNull();
      if (!r.ours) expect(r.status, r.nansenPath).toBe("none");
      if (r.status === "none") expect(r.note, r.nansenPath).toContain("没有");
    }
  });

  it("每条说明都有英文", () => {
    for (const r of NANSEN_ROWS) expect(DICT[r.note], r.note).toBeTruthy();
  });
});

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { generateSchemas, tidyDoc, type JsonSchema } from "./schemaGen";
import { strictErrors } from "./strictValidate";

// 生成器与校验器的行为,用一份小夹具钉住(真实契约的整份比对在 openapi.test.ts)。

const dir = mkdtempSync(join(tmpdir(), "schemagen-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

// 夹具用自己的极简 tsconfig:只带 es2022 的声明,建程序快。
writeFileSync(
  join(dir, "tsconfig.json"),
  JSON.stringify({
    compilerOptions: {
      target: "ES2022",
      module: "ESNext",
      moduleResolution: "Bundler",
      strict: true,
      lib: ["es2022"],
      types: [],
      skipLibCheck: true,
    },
  }),
);

function gen(files: Record<string, string>, describeFrom?: string[]) {
  for (const [name, src] of Object.entries(files)) {
    writeFileSync(join(dir, name), src);
  }
  return generateSchemas({
    entry: join(dir, "entry.ts"),
    tsconfig: join(dir, "tsconfig.json"),
    describeFrom: describeFrom?.map((f) => join(dir, f)),
  });
}

describe("generateSchemas", () => {
  const S = gen(
    {
      "other.ts": `
/** 另一个文件里的同名接口。 */
export interface Thing { b: number }
export interface Base {
  /** 基类的字段。 */
  first: string;
  second: number;
}
`,
      "entry.ts": `
import type { Thing as OtherThing, Base } from "./other";
/** 分档。 */
export type Band = "high" | "mid" | "low";
export interface Thing { a: string }
export interface Derived extends Base { own: boolean }
interface Wide { z: number; y: string; x: boolean }
export type Narrow = Omit<Wide, "y">;
export interface Node { name: string; children: Node[] }
const rules = () => ({ keepDays: 30, ranges: [7, 14] });
export type Rules = ReturnType<typeof rules>;
export type RulesAlias = Rules;
export interface Response {
  /** 一个开放集。 */
  band: Band;
  bandOrNull: Band | null;
  kind: "status";
  version: 1 | 2;
  ok: true;
  flag: boolean;
  count: number | null;
  maybe?: string;
  orUndefined: string | undefined;
  tags: string[];
  pair: [number, string];
  optionalTail: [number, string?];
  byKey: Record<string, number>;
  byKind: Record<"open" | "exit", number>;
  mine: Thing;
  theirs: OtherThing;
  derived: Derived;
  narrow: Narrow;
  tree: Node;
  rules: Rules;
  nested: { inner: "x" | "y" } | null;
  either: Thing | OtherThing;
  anything: unknown;
}
`,
    },
    ["entry.ts"],
  );
  const R = S.Response as {
    properties: Record<string, JsonSchema>;
    required: string[];
  };
  const P = R.properties;

  it("字符串取值集合写成 x-extensible-enum(排序、开放集),数字和布尔照常", () => {
    expect(S.Band).toEqual({
      type: "string",
      "x-extensible-enum": ["high", "low", "mid"],
      description: "分档。",
    });
    expect(P.band).toEqual({
      $ref: "#/components/schemas/Band",
      description: "一个开放集。",
    });
    expect(P.kind).toEqual({ type: "string", "x-extensible-enum": ["status"] });
    expect(P.version).toEqual({ type: "number", enum: [1, 2] });
    expect(P.ok).toEqual({ type: "boolean", const: true });
    expect(P.flag).toEqual({ type: "boolean" });
  });

  it("可空写进 type;可选、含 undefined 的不进 required", () => {
    expect(P.bandOrNull).toEqual({
      type: ["string", "null"],
      "x-extensible-enum": ["high", "low", "mid"],
    });
    expect(P.count).toEqual({ type: ["number", "null"] });
    expect(P.nested).toEqual({
      type: ["object", "null"],
      properties: {
        inner: { type: "string", "x-extensible-enum": ["x", "y"] },
      },
      required: ["inner"],
    });
    expect(R.required).not.toContain("maybe");
    expect(R.required).not.toContain("orUndefined");
    expect(R.required).toContain("count");
  });

  it("对象不封口;只有索引签名写 additionalProperties", () => {
    expect(R).not.toHaveProperty("additionalProperties");
    expect(P.byKey).toEqual({
      type: "object",
      additionalProperties: { type: "number" },
    });
    // 字面量键的映射类型:按名字排,与检查器内部的类型 id 无关。
    expect(P.byKind).toEqual({
      type: "object",
      properties: { exit: { type: "number" }, open: { type: "number" } },
      required: ["exit", "open"],
    });
  });

  it("数组与元组(可选的尾元素算进 minItems)", () => {
    expect(P.tags).toEqual({ type: "array", items: { type: "string" } });
    expect(P.pair).toEqual({
      type: "array",
      prefixItems: [{ type: "number" }, { type: "string" }],
      minItems: 2,
      maxItems: 2,
    });
    expect(P.optionalTail).toMatchObject({ minItems: 1, maxItems: 2 });
  });

  it("同名的两个声明分开起名;继承的字段排在自己的后面", () => {
    expect(P.mine).toEqual({ $ref: "#/components/schemas/Thing" });
    expect(P.theirs).toEqual({ $ref: "#/components/schemas/Thing_other" });
    expect(Object.keys(S.Thing_other.properties as object)).toEqual(["b"]);
    expect(Object.keys(S.Derived.properties as object)).toEqual([
      "own",
      "first",
      "second",
    ]);
    expect(P.either).toEqual({
      anyOf: [
        { $ref: "#/components/schemas/Thing" },
        { $ref: "#/components/schemas/Thing_other" },
      ],
    });
  });

  it("Omit 之后的字段按声明顺序,不按检查器的内部顺序", () => {
    expect(Object.keys(S.Narrow.properties as object)).toEqual(["z", "x"]);
  });

  it("递归类型走引用,不无限展开", () => {
    expect(S.Node.properties).toEqual({
      name: { type: "string" },
      children: { type: "array", items: { $ref: "#/components/schemas/Node" } },
    });
  });

  it("入口导出的匿名类型按名字引用;纯改名指向原名", () => {
    expect(P.rules).toEqual({ $ref: "#/components/schemas/Rules" });
    expect(S.Rules).toEqual({
      type: "object",
      properties: {
        keepDays: { type: "number" },
        ranges: { type: "array", items: { type: "number" } },
      },
      required: ["keepDays", "ranges"],
    });
    expect(S.RulesAlias).toEqual({ $ref: "#/components/schemas/Rules" });
    expect(P.anything).toEqual({});
  });

  it("describeFrom 之外的文件不出 description", () => {
    expect(S.Thing_other).not.toHaveProperty("description");
    expect(
      (S.Derived.properties as Record<string, JsonSchema>).first,
    ).not.toHaveProperty("description");
  });

  it.each([
    ["Map", "export interface R { m: Map<string, number> }"],
    ["Date", "export interface R { at: Date }"],
    ["function", "export interface R { f: () => void }"],
    ["bigint", "export interface R { n: bigint }"],
  ])("JSON 表达不了的类型直接报错:%s", (_, src) => {
    expect(() => gen({ "entry.ts": src })).toThrow();
  });
});

describe("tidyDoc", () => {
  it("中文两侧不补空格,英文补;空行分段", () => {
    expect(
      tidyDoc("开放集:今天四个值,\n将来可能多 —— 未知值\n请按 none 处理。"),
    ).toBe("开放集:今天四个值,将来可能多 —— 未知值请按 none 处理。");
    expect(tidyDoc("the raw\nvalue\n\n第二段")).toBe("the raw value\n\n第二段");
  });
});

describe("strictErrors(测试里的封闭校验)", () => {
  const root = {
    components: {
      schemas: {
        Row: {
          type: "object",
          properties: {
            kind: { type: "string", "x-extensible-enum": ["a", "b"] },
            n: { type: ["number", "null"] },
            tags: { type: "array", items: { type: "string" } },
          },
          required: ["kind", "n"],
        },
        Bag: { type: "object", additionalProperties: { type: "number" } },
      },
    },
  };
  const row = { $ref: "#/components/schemas/Row" };
  const check = (s: Record<string, unknown>, v: unknown) =>
    strictErrors(s, v, { root });

  it("对得上就是空", () => {
    expect(check(row, { kind: "a", n: null, tags: ["x"] })).toEqual([]);
    expect(check({ $ref: "#/components/schemas/Bag" }, { x: 1, y: 2 })).toEqual(
      [],
    );
  });

  it("多字段、少字段、类型不对、取值不在集合里都报,带路径", () => {
    expect(check(row, { kind: "c", n: 1, extra: true })).toEqual([
      '$.kind: "c" 不在 x-extensible-enum ["a","b"] 里',
      "$: 文档里没有字段 extra(值 true)",
    ]);
    expect(check(row, { n: "1" })).toEqual([
      "$: 缺字段 kind",
      '$.n: 应为 number | null,实际 string "1"',
    ]);
    expect(check({ type: "array", items: row }, [{ kind: "a" }])).toEqual([
      "$[0]: 缺字段 n",
    ]);
    expect(check({ $ref: "#/components/schemas/Bag" }, { x: "1" })).toEqual([
      '$.x: 应为 number,实际 string "1"',
    ]);
  });

  it("anyOf 任一支对上即可;都不对时报最接近的那支", () => {
    const either = { anyOf: [row, { type: "null" }] };
    expect(check(either, null)).toEqual([]);
    expect(check(either, { kind: "a", n: 1 })).toEqual([]);
    expect(check(either, { kind: "a" })).toEqual(["$: 缺字段 n"]);
  });
});

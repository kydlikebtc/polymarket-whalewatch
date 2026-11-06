// 测试用的 JSON Schema 校验器,只认 scripts/openapi/schemaGen 会生成的那几个关键字。
//
// 和对外的语义**故意相反**:文档对订阅方说「对象不封口、x-extensible-enum 是开放集」
// (字段只增不改,新值要容得下);这里拿真实响应来对,一个文档里没有的字段、一个
// 不在 x-extensible-enum 里的取值都算错 —— 那正是「代码长了、文档没跟上」的漂移。
// 带索引签名的对象(additionalProperties 是个 schema)照常校验多出来的键。

type Schema = Record<string, unknown>;

export interface StrictOptions {
  /** 解析 `#/...` 引用用的根文档(整份 OpenAPI 文档)。 */
  root: Schema;
}

function resolve(root: Schema, ref: string): Schema {
  if (!ref.startsWith("#/")) throw new Error(`external $ref: ${ref}`);
  let cur: unknown = root;
  for (const raw of ref.slice(2).split("/")) {
    const key = raw.replace(/~1/g, "/").replace(/~0/g, "~");
    cur = (cur as Record<string, unknown> | undefined)?.[key];
  }
  if (!cur || typeof cur !== "object") throw new Error(`dangling $ref: ${ref}`);
  return cur as Schema;
}

const typeOf = (v: unknown): string =>
  v === null
    ? "null"
    : Array.isArray(v)
      ? "array"
      : typeof v === "number"
        ? Number.isInteger(v)
          ? "integer"
          : "number"
        : typeof v;

function typeMatches(want: string, got: string): boolean {
  if (want === got) return true;
  return want === "number" && got === "integer";
}

const show = (v: unknown) => {
  const s = JSON.stringify(v);
  return s && s.length > 60 ? `${s.slice(0, 57)}...` : s;
};

/** 返回所有不符之处(空数组 = 完全对得上)。路径写成 `$.a[0].b`。 */
export function strictErrors(
  schema: Schema,
  value: unknown,
  opts: StrictOptions,
  at = "$",
): string[] {
  const errs: string[] = [];
  if (typeof schema.$ref === "string") {
    errs.push(
      ...strictErrors(resolve(opts.root, schema.$ref), value, opts, at),
    );
  }
  if (Array.isArray(schema.anyOf)) {
    const tries = (schema.anyOf as Schema[]).map((s) =>
      strictErrors(s, value, opts, at),
    );
    if (!tries.some((e) => e.length === 0)) {
      // 报离得最近的那一支,读起来才有用。
      const best = tries.reduce((a, b) => (b.length < a.length ? b : a));
      errs.push(...best);
    }
  }
  if (schema.not && typeof schema.not === "object") {
    if (strictErrors(schema.not as Schema, value, opts, at).length === 0) {
      errs.push(`${at}: 不该有值(never)`);
    }
  }
  const got = typeOf(value);
  if (schema.type !== undefined) {
    const want = Array.isArray(schema.type)
      ? (schema.type as string[])
      : [schema.type as string];
    if (!want.some((w) => typeMatches(w, got))) {
      errs.push(`${at}: 应为 ${want.join(" | ")},实际 ${got} ${show(value)}`);
      return errs;
    }
  }
  if ("const" in schema && value !== schema.const) {
    errs.push(`${at}: 应为 ${show(schema.const)},实际 ${show(value)}`);
  }
  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) {
    errs.push(`${at}: ${show(value)} 不在 enum ${show(schema.enum)} 里`);
  }
  const ext = schema["x-extensible-enum"];
  if (Array.isArray(ext) && typeof value === "string" && !ext.includes(value)) {
    errs.push(`${at}: ${show(value)} 不在 x-extensible-enum ${show(ext)} 里`);
  }
  if (got === "array") {
    const arr = value as unknown[];
    const prefix = Array.isArray(schema.prefixItems)
      ? (schema.prefixItems as Schema[])
      : [];
    if (typeof schema.minItems === "number" && arr.length < schema.minItems) {
      errs.push(`${at}: 至少 ${schema.minItems} 个元素,实际 ${arr.length}`);
    }
    if (typeof schema.maxItems === "number" && arr.length > schema.maxItems) {
      errs.push(`${at}: 至多 ${schema.maxItems} 个元素,实际 ${arr.length}`);
    }
    arr.forEach((item, i) => {
      const s =
        i < prefix.length ? prefix[i] : (schema.items as Schema | undefined);
      if (s) errs.push(...strictErrors(s, item, opts, `${at}[${i}]`));
    });
  }
  if (got === "object" && (schema.type !== undefined || schema.properties)) {
    const obj = value as Record<string, unknown>;
    const props = (schema.properties ?? {}) as Record<string, Schema>;
    for (const k of (schema.required ?? []) as string[]) {
      if (!(k in obj)) errs.push(`${at}: 缺字段 ${k}`);
    }
    for (const [k, v] of Object.entries(obj)) {
      if (k in props) {
        errs.push(...strictErrors(props[k], v, opts, `${at}.${k}`));
      } else if (
        schema.additionalProperties &&
        typeof schema.additionalProperties === "object"
      ) {
        errs.push(
          ...strictErrors(
            schema.additionalProperties as Schema,
            v,
            opts,
            `${at}.${k}`,
          ),
        );
      } else if (!(schema.allOf || schema.anyOf || schema.$ref)) {
        errs.push(`${at}: 文档里没有字段 ${k}(值 ${show(v)})`);
      }
    }
  }
  return errs;
}

import ts from "typescript";
import path from "node:path";
import { joinWrapped } from "../../lib/markdownDoc";

// TypeScript 类型 → JSON Schema(OpenAPI 3.1 用的 2020-12 方言)。
//
// 对外契约的响应形状本来就写成了 TS 类型(lib/contractResponses.ts,路由用
// `satisfies` 对齐),这里用编译器自己的类型检查器把它们原样翻成 schema,
// 所以 /api-docs/openapi.json 里的字段、可空、取值集合都和代码是同一份真相:
// 改了类型不重新生成(npm run openapi),scripts/openapi/openapi.test.ts 就红。
//
// 两条和「字段只增不改」对齐的翻译规则:
//   1. 字符串取值集合(`"high" | "mid" | "low"`、单个字面量)写成
//      `x-extensible-enum`,不写 `enum`。文档里这些都是**开放集**(§10、§18),
//      封闭的 enum 会让生成出来的客户端拒收将来新加的值。
//   2. 对象不写 `additionalProperties: false`。契约承诺「解析时请忽略未知字段」,
//      封口就等于告诉生成器「多一个字段算错」。只有带索引签名的类型
//      (`Record<string, X>`)才写 additionalProperties,写的是值的形状。
// 测试里的校验器(scripts/openapi/strictValidate.ts)反过来按封闭集校验真实响应:
// 对外说开放,自己查的时候一个多余的字段、一个文档外的取值都算漂移。
//
// 只认 JSON 能表达的东西。函数、Map、Set、Date、bigint 这类序列化后会走样的
// 类型直接报错,而不是悄悄生成一个对不上的 schema。
//
// 输出要逐字节稳定(生成文件提交进仓库,测试比对):类型检查器给联合类型成员
// 排的是内部 id 序,随程序里其他代码的改动漂移,所以取值集合排序、anyOf 排序、
// 属性按声明位置排,不吃检查器的顺序。

export type JsonSchema = { [k: string]: unknown };

export interface GenOptions {
  /** 入口文件:它导出的每个类型别名和接口都成为一个具名 schema。 */
  entry: string;
  /** 读编译选项的 tsconfig(默认仓库根的 tsconfig.json)。 */
  tsconfig?: string;
  /**
   * 只有声明在这些文件里的类型和字段,JSDoc 才写进 description(不给 = 全写)。
   * 契约投影层的注释是写给订阅方的;报表内部类型的注释是写给维护者的(「见
   * lib/reverse.ts」「定错了会同时失效」),原样发出去只会误导。
   */
  describeFrom?: string[];
}

/**
 * JSDoc 原文是按 80 列硬折行的中文:同一段的行拼回去(中文两侧不补空格,与
 * /api-docs 的渲染同一个 joinWrapped),空行分段。
 */
export function tidyDoc(text: string): string {
  return text
    .split(/\n\s*\n/)
    .map((para) =>
      para
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean)
        .reduce((acc, l) => joinWrapped(acc, l), ""),
    )
    .filter(Boolean)
    .join("\n\n");
}

const REF = (name: string) => `#/components/schemas/${name}`;

/** 与区域设置无关的字符串比较(localeCompare 随 ICU 版本变)。 */
const byCode = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export function generateSchemas(opts: GenOptions): Record<string, JsonSchema> {
  const entry = path.resolve(opts.entry);
  const configPath = path.resolve(opts.tsconfig ?? "tsconfig.json");
  const read = ts.readConfigFile(configPath, (p) => ts.sys.readFile(p));
  if (read.error) {
    throw new Error(
      ts.flattenDiagnosticMessageText(read.error.messageText, "\n"),
    );
  }
  const parsed = ts.parseJsonConfigFileContent(
    read.config,
    ts.sys,
    path.dirname(configPath),
  );
  const program = ts.createProgram([entry], {
    ...parsed.options,
    noEmit: true,
    incremental: false,
  });
  const checker = program.getTypeChecker();
  const source = program.getSourceFile(entry);
  if (!source) throw new Error(`entry not found: ${entry}`);
  const moduleSymbol = checker.getSymbolAtLocation(source);
  if (!moduleSymbol) throw new Error(`entry has no exports: ${entry}`);

  const defs = new Map<string, JsonSchema>();
  // 同名的两个不同声明要分开:名字 → 第一个占用它的声明。
  const owner = new Map<string, ts.Declaration>();
  // 具名类型 → schema 名。按声明认,而不是按类型对象认:同一个别名在不同
  // 位置被实例化成的类型对象可能不是同一个。
  const nameOfDecl = new Map<ts.Declaration, string>();
  // 入口里导出的匿名类型(`type X = ReturnType<typeof f>`)没有自己的名字可认,
  // 按类型对象认:别处再用到同一个类型就引用它,而不是再内联一份。
  const nameOfType = new Map<ts.Type, string>();
  const building = new Set<string>();

  const isOurs = (decl: ts.Declaration) =>
    !decl.getSourceFile().fileName.includes("/node_modules/");
  const describe = opts.describeFrom
    ? new Set(opts.describeFrom.map((f) => path.resolve(f)))
    : null;

  function claim(base: string, decl: ts.Declaration): string {
    const known = nameOfDecl.get(decl);
    if (known) return known;
    let name = base;
    const taken = owner.get(name);
    if (taken && taken !== decl) {
      const stem = path
        .basename(decl.getSourceFile().fileName)
        .replace(/\.tsx?$/, "");
      name = `${base}_${stem}`;
      let n = 2;
      while (owner.has(name) && owner.get(name) !== decl) {
        name = `${base}_${stem}${n++}`;
      }
    }
    owner.set(name, decl);
    nameOfDecl.set(decl, name);
    return name;
  }

  /** 这个类型能不能当成一个具名 schema 引用(本仓声明的、非泛型实例的别名或接口)。 */
  function namedDecl(
    t: ts.Type,
  ): { base: string; decl: ts.Declaration } | null {
    if (t.aliasSymbol) {
      if (t.aliasTypeArguments?.length) return null;
      const decl = t.aliasSymbol.declarations?.[0];
      return decl && isOurs(decl) ? { base: t.aliasSymbol.name, decl } : null;
    }
    const sym = t.getSymbol();
    if (!sym || !(sym.flags & ts.SymbolFlags.Interface)) return null;
    if ((t as ts.TypeReference).typeArguments?.length) return null;
    const decl = sym.declarations?.[0];
    return decl && isOurs(decl) ? { base: sym.name, decl } : null;
  }

  function docOf(sym: ts.Symbol | undefined): string {
    if (!sym) return "";
    const file = sym.declarations?.[0]?.getSourceFile().fileName;
    if (describe && (!file || !describe.has(path.resolve(file)))) return "";
    return tidyDoc(
      ts.displayPartsToString(sym.getDocumentationComment(checker)),
    );
  }

  function define(name: string, t: ts.Type, doc: string) {
    if (defs.has(name) || building.has(name)) return;
    building.add(name);
    const s = convert(t, false);
    if (doc && !("description" in s)) s.description = doc;
    defs.set(name, s);
    building.delete(name);
  }

  function ref(t: ts.Type): JsonSchema | null {
    const top = nameOfType.get(t);
    if (top) return { $ref: REF(top) };
    const named = namedDecl(t);
    if (!named) return null;
    const name = claim(named.base, named.decl);
    const sym = t.aliasSymbol ?? t.getSymbol();
    define(name, t, docOf(sym));
    return { $ref: REF(name) };
  }

  const isNullish = (t: ts.Type) =>
    (t.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Void)) !== 0;
  const isNull = (t: ts.Type) => (t.flags & ts.TypeFlags.Null) !== 0;

  function where(t: ts.Type) {
    return checker.typeToString(t, undefined, ts.TypeFormatFlags.NoTruncation);
  }

  /** 字符串取值集合:开放集(文件头规则 1)。 */
  const stringSet = (values: string[]): JsonSchema => ({
    type: "string",
    "x-extensible-enum": [...new Set(values)].sort(byCode),
  });

  function convert(t: ts.Type, allowRef = true): JsonSchema {
    if (allowRef) {
      const r = ref(t);
      if (r) return r;
    }
    const f = t.flags;
    if (f & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) return {};
    if (f & ts.TypeFlags.Never) return { not: {} };
    if (f & ts.TypeFlags.StringLiteral) {
      return stringSet([(t as ts.StringLiteralType).value]);
    }
    if (f & ts.TypeFlags.NumberLiteral) {
      return { type: "number", const: (t as ts.NumberLiteralType).value };
    }
    if (f & ts.TypeFlags.BooleanLiteral) {
      return { type: "boolean", const: where(t) === "true" };
    }
    if (f & (ts.TypeFlags.String | ts.TypeFlags.TemplateLiteral)) {
      return { type: "string" };
    }
    if (f & ts.TypeFlags.Number) return { type: "number" };
    if (f & ts.TypeFlags.Boolean) return { type: "boolean" };
    if (f & ts.TypeFlags.Null) return { type: "null" };
    if (t.isUnion()) return union(t);
    if (f & (ts.TypeFlags.BigInt | ts.TypeFlags.BigIntLiteral)) {
      throw new Error(`bigint does not survive JSON: ${where(t)}`);
    }
    if (checker.isTupleType(t)) return tuple(t as ts.TypeReference);
    if (checker.isArrayType(t)) {
      const [elem] = checker.getTypeArguments(t as ts.TypeReference);
      return { type: "array", items: convert(elem) };
    }
    if (t.isIntersection() || f & ts.TypeFlags.Object) return object(t);
    throw new Error(`unsupported type: ${where(t)}`);
  }

  function tuple(t: ts.TypeReference): JsonSchema {
    const target = t.target as ts.TupleType;
    if (target.hasRestElement) {
      throw new Error(`tuple with a rest element: ${where(t)}`);
    }
    const elems = checker.getTypeArguments(t);
    return {
      type: "array",
      prefixItems: elems.map((e) => convert(e)),
      minItems: target.minLength,
      maxItems: elems.length,
    };
  }

  function union(t: ts.UnionType): JsonSchema {
    const parts = t.types.filter((x) => !isNullish(x));
    const hasNull = parts.some(isNull);
    const rest = parts.filter((x) => !isNull(x));
    const strs: string[] = [];
    const nums: number[] = [];
    const bools: ts.Type[] = [];
    const others: ts.Type[] = [];
    for (const x of rest) {
      if (x.flags & ts.TypeFlags.StringLiteral) {
        strs.push((x as ts.StringLiteralType).value);
      } else if (x.flags & ts.TypeFlags.NumberLiteral) {
        nums.push((x as ts.NumberLiteralType).value);
      } else if (x.flags & ts.TypeFlags.BooleanLiteral) {
        bools.push(x);
      } else others.push(x);
    }
    const schemas: JsonSchema[] = [];
    if (strs.length) schemas.push(stringSet(strs));
    if (nums.length === 1) schemas.push({ type: "number", const: nums[0] });
    else if (nums.length) {
      schemas.push({ type: "number", enum: [...nums].sort((a, b) => a - b) });
    }
    // boolean 在类型检查器里是 true | false 两个字面量。
    if (bools.length === 2) schemas.push({ type: "boolean" });
    else if (bools.length === 1) schemas.push(convert(bools[0]));
    for (const x of others) schemas.push(convert(x));
    schemas.sort((a, b) => byCode(JSON.stringify(a), JSON.stringify(b)));
    let out: JsonSchema;
    if (schemas.length === 0) return hasNull ? { type: "null" } : {};
    out = schemas.length === 1 ? schemas[0] : { anyOf: schemas };
    return hasNull ? nullable(out) : out;
  }

  function nullable(s: JsonSchema): JsonSchema {
    if (typeof s.type === "string" && !("const" in s)) {
      const next: JsonSchema = { ...s, type: [s.type, "null"] };
      if (Array.isArray(s.enum)) next.enum = [...s.enum, null];
      return next;
    }
    if (Array.isArray(s.anyOf)) {
      return { ...s, anyOf: [...s.anyOf, { type: "null" }] };
    }
    return { anyOf: [s, { type: "null" }] };
  }

  /**
   * 属性的稳定顺序:按声明它的那个节点(接口、类型字面量)分组,组按检查器
   * 第一次给出的先后排(自己的在前、继承的在后,交叉类型按书写顺序),组内按
   * 源码位置排 —— Pick / Omit 这类映射类型的属性顺序在检查器里是内部 id 序,
   * 这样排回声明顺序。没有声明的(Record<"a" | "b", X> 生成的)按名字排在最后。
   */
  function orderedProperties(t: ts.Type): ts.Symbol[] {
    const props = checker.getPropertiesOfType(t);
    const groups = new Map<ts.Node, number>();
    const keyed = props.map((p) => {
      const decl = p.declarations?.[0];
      if (!decl) return { p, group: Infinity, pos: 0 };
      const parent = decl.parent ?? decl;
      if (!groups.has(parent)) groups.set(parent, groups.size);
      return { p, group: groups.get(parent)!, pos: decl.pos };
    });
    keyed.sort(
      (a, b) =>
        a.group - b.group ||
        a.pos - b.pos ||
        byCode(String(a.p.name), String(b.p.name)),
    );
    return keyed.map((k) => k.p);
  }

  function object(t: ts.Type): JsonSchema {
    const sym = t.getSymbol();
    const symName = sym?.name;
    if (
      symName &&
      ["Map", "Set", "WeakMap", "WeakSet", "Date", "Promise"].includes(symName)
    ) {
      const decl = sym?.declarations?.[0];
      if (!decl || !isOurs(decl)) {
        throw new Error(`${symName} does not survive JSON: ${where(t)}`);
      }
    }
    if (t.getCallSignatures().length > 0) {
      throw new Error(`function type in a response: ${where(t)}`);
    }
    const properties: Record<string, JsonSchema> = {};
    const required: string[] = [];
    for (const p of orderedProperties(t)) {
      const decl = p.valueDeclaration ?? p.declarations?.[0];
      const pt = decl
        ? checker.getTypeOfSymbolAtLocation(p, decl)
        : checker.getTypeOfSymbol(p);
      const optional =
        (p.flags & ts.SymbolFlags.Optional) !== 0 ||
        (pt.isUnion() && pt.types.some(isNullish)) ||
        isNullish(pt);
      if (pt.getCallSignatures().length > 0) {
        throw new Error(`method ${p.name} in a response: ${where(t)}`);
      }
      let s = isNullish(pt) ? {} : convert(pt);
      const doc = docOf(p);
      if (doc) s = { ...s, description: doc };
      properties[p.name] = s;
      if (!optional) required.push(p.name);
    }
    const out: JsonSchema = { type: "object" };
    const index = checker
      .getIndexInfosOfType(t)
      .find(
        (i) => i.keyType.flags & (ts.TypeFlags.String | ts.TypeFlags.Number),
      );
    if (Object.keys(properties).length || !index) out.properties = properties;
    if (required.length) out.required = required;
    if (index) out.additionalProperties = convert(index.type);
    return out;
  }

  // 两遍:先登记入口导出的匿名类型,再展开 —— 不然一个类型在被导出名字认领之前
  // 先在别处被内联了。
  const tops: {
    name: string;
    decl: ts.Declaration;
    t: ts.Type;
    sym: ts.Symbol;
  }[] = [];
  for (const exp of checker.getExportsOfModule(moduleSymbol)) {
    const sym =
      exp.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(exp) : exp;
    if (!(sym.flags & (ts.SymbolFlags.TypeAlias | ts.SymbolFlags.Interface))) {
      continue;
    }
    const decl = sym.declarations?.[0];
    if (!decl) continue;
    const t = checker.getDeclaredTypeOfSymbol(sym);
    const name = claim(exp.name, decl);
    tops.push({ name, decl, t, sym });
    const named = namedDecl(t);
    const anonymous = !named || named.decl === decl;
    const composite =
      (t.flags &
        (ts.TypeFlags.Object |
          ts.TypeFlags.Union |
          ts.TypeFlags.Intersection)) !==
      0;
    if (anonymous && composite && !named && !nameOfType.has(t)) {
      nameOfType.set(t, name);
    }
  }
  for (const { name, decl, t, sym } of tops) {
    const named = namedDecl(t);
    const top = nameOfType.get(t);
    if ((named && named.decl !== decl) || (top && top !== name)) {
      // 纯改名(`type HealthResponse = HealthReport`,或两个导出名指同一个匿名
      // 类型):指向原名,不复制一份。
      const target = ref(t)!;
      const doc = docOf(sym);
      defs.set(name, doc ? { ...target, description: doc } : target);
      continue;
    }
    if (top === name) {
      if (!defs.has(name) && !building.has(name)) {
        building.add(name);
        const s = convert(t, false);
        const doc = docOf(sym);
        if (doc && !("description" in s)) s.description = doc;
        defs.set(name, s);
        building.delete(name);
      }
      continue;
    }
    define(name, t, docOf(sym));
  }

  return Object.fromEntries(
    [...defs.entries()].sort(([a], [b]) => byCode(a, b)),
  );
}

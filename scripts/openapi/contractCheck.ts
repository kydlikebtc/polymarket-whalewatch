import { buildOpenApiDocument } from "../../lib/openapi/document";
import { strictErrors } from "./strictValidate";

// 路由测试拿真实响应对 /api-docs/openapi.json:
//
//   expect(contractErrors("/api/holdings-board", res.status, body)).toEqual([]);
//
// 状态码没写进文档、多一个字段、少一个必有字段、取值不在集合里,都会列出来。
// 各路由测试的 call() 帮手里调一次,那个文件里每个用例的每个响应就都对过了。

type Json = Record<string, unknown>;

let doc: Json | null = null;
const theDoc = (): Json => (doc ??= buildOpenApiDocument("http://localhost"));

export function contractErrors(
  path: string,
  status: number,
  body: unknown,
): string[] {
  const d = theDoc();
  const op = (d.paths as Record<string, Json | undefined>)[path]?.get as
    | Json
    | undefined;
  if (!op) return [`${path}: 不在 OpenAPI 路径表里`];
  const res = (op.responses as Record<string, Json | undefined>)[
    String(status)
  ];
  if (!res) return [`${path}: 状态码 ${status} 没写进文档`];
  const content = res.content as Record<string, { schema: Json }> | undefined;
  const schema = content?.["application/json"]?.schema;
  if (!schema) return [`${path} ${status}: 文档里不是 JSON 响应`];
  return strictErrors(schema, body, { root: d });
}

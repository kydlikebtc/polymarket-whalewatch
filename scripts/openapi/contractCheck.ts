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
  const item = (d.paths as Record<string, Json | undefined>)[path];
  // 一条路径只有一个方法(GET,或者 POST 的钱包情报)。
  const op = (item?.get ?? item?.post) as Json | undefined;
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

/**
 * 实时流(text/event-stream)里的一个事件对 /api-docs/openapi.json:200 的 x-sse-events 把事件名
 * 指到它的 schema。没写进文档的事件名也列出来。
 *
 *   expect(sseEventErrors("/api/stream", "item", JSON.parse(data))).toEqual([]);
 */
export function sseEventErrors(
  path: string,
  event: string,
  data: unknown,
): string[] {
  const d = theDoc();
  const item = (d.paths as Record<string, Json | undefined>)[path];
  // 一条路径只有一个方法(GET,或者 POST 的钱包情报)。
  const op = (item?.get ?? item?.post) as Json | undefined;
  if (!op) return [`${path}: 不在 OpenAPI 路径表里`];
  const res = (op.responses as Record<string, Json | undefined>)["200"];
  const content = res?.content as
    | Record<string, { "x-sse-events"?: Record<string, Json> }>
    | undefined;
  const events = content?.["text/event-stream"]?.["x-sse-events"];
  if (!events) return [`${path} 200: 文档里不是 text/event-stream`];
  const schema = events[event];
  if (!schema) return [`${path}: 事件 ${event} 没写进 x-sse-events`];
  return strictErrors(schema, data, { root: d });
}

import { buildOpenApiDocument } from "../../../lib/openapi/document";
import { siteBase } from "../../../lib/seo";

// 机读版接口描述:OpenAPI 3.1(第二轮 N5,2026-11-06)。订阅方和 agent 拿它直接
// 生成客户端;讲解仍以 /api-docs(docs/api-access.md)为准。
//
// 文档是静态的(路径表 + 提交进仓库的生成 schema),只有基址随部署变,所以按
// 基址缓存一份。公开、允许跨域:浏览器里的 Swagger UI / 在线编辑器要能直接读,
// 里面没有任何只给 key 持有者的数据。

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

let cached: { base: string; body: string } | null = null;

export async function GET() {
  const base = siteBase();
  if (cached?.base !== base) {
    cached = { base, body: JSON.stringify(buildOpenApiDocument(base)) };
  }
  return new Response(cached.body, {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
      "Access-Control-Allow-Origin": "*",
    },
  });
}

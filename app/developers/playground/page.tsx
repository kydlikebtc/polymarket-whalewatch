import type { Metadata } from "next";
import { openDb } from "../../../lib/db";
import { OPERATIONS } from "../../../lib/openapi/operations";
import {
  FALLBACK_SAMPLES,
  toPlayOps,
  type PlaySamples,
} from "../../../lib/openapi/playground";
import { readPlaygroundSamples } from "../../../lib/openapi/playgroundSamples";
import { siteBase } from "../../../lib/seo";
import { PageHead } from "../../ui";
import { DevNav, devLang } from "../shared";
import { Playground } from "./Playground";
import { langMetadata } from "../../langMeta";

// API 试用台（Z11）：OpenAPI 操作表（lib/openapi/operations.ts）的每一条一张表单。服务端把操作表压成表单描述
// （lib/openapi/playground.ts）、从本地库挑几个路径参数的例子，浏览器里发同源请求、生成三段代码。
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return langMetadata({
    title: "API playground — 接口试用台",
    description:
      "Try every WhaleWatch API endpoint in the browser: fill in the parameters, send the request, read the status, timing and JSON, and copy the same call as curl, TypeScript or Python. 在浏览器里试每个接口。",
    alternates: { canonical: "/developers/playground" },
  });
}

function samples(): PlaySamples {
  let db: ReturnType<typeof openDb> | null = null;
  try {
    db = openDb(process.env.DASH_DB ?? "data.sqlite");
    return readPlaygroundSamples(db);
  } catch {
    return FALLBACK_SAMPLES;
  } finally {
    db?.close();
  }
}

export default async function Page() {
  const { t } = await devLang();
  const s = samples();
  return (
    <main className="ds-main dev-page">
      <PageHead
        title={t("接口试用台")}
        desc={t(
          "选一个端点、填参数、点发送，看状态码、耗时和返回的 JSON；下面同时给出同一个请求的 curl、TypeScript 和 Python 写法。端点和参数从接口描述（OpenAPI）生成，和完整文档是同一份。",
        )}
      />
      <DevNav t={t} active="/developers/playground" />
      <Playground
        ops={toPlayOps(OPERATIONS, s, (zh) => t(zh))}
        samples={s}
        origin={siteBase()}
      />
    </main>
  );
}

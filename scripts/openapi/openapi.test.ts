import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { GET as openApiRoute } from "../../app/api-docs/openapi.json/route";
import { WINNERS_CATEGORIES, WINNERS_PERIODS } from "../../lib/bigWinners";
import { ADDRESS_RE, CONDITION_ID_RE } from "../../lib/contractAccess";
import { EVENT_SLUG_RE } from "../../lib/eventView";
import { parseMarkdownDoc, type DocBlock } from "../../lib/markdownDoc";
import { MARKER_MODES } from "../../lib/markerModeRules";
import {
  buildOpenApiDocument,
  CONTRACT_DATE,
} from "../../lib/openapi/document";
import {
  ADDRESS_PATTERN,
  CONDITION_ID_PATTERN,
  EVENT_SLUG_PATTERN,
  OPERATIONS,
  SIGNAL_WINDOW_CHOICES,
  WEBHOOKS,
  WINNER_CATEGORY_CHOICES,
  WINNER_PERIOD_CHOICES,
  MARKER_MODE_CHOICES,
} from "../../lib/openapi/operations";
import { siteBase } from "../../lib/seo";
import { SIGNAL_WINDOW_HOURS } from "../../lib/signalFeed";
import { STREAM_EVENTS } from "../../lib/streamRules";
import { API_DOC, buildGenerated, GENERATED } from "./generated";

// /api-docs/openapi.json 的守卫。文档有三个来源,每一处都可能和代码漂开:
//   1. schema —— 从 lib/contractResponses.ts 生成、提交进仓库(第一组);
//   2. 路径表 —— lib/openapi/operations.ts 手写,对着路由文件、接入文档、MCP 钉(其余各组);
//   3. 真实响应 —— 各路由测试的 call() 里拿 contractErrors 逐字段对(scripts/openapi/contractCheck)。

type Json = Record<string, any>;

const ROOT = process.cwd();
const DOC = buildOpenApiDocument("https://example.test") as Json;
const MD = readFileSync(join(ROOT, API_DOC), "utf8");
const BLOCKS = parseMarkdownDoc(MD);

/** OpenAPI 路径 → app/ 下的路由文件(`{conditionId}` ↔ `[conditionId]`)。 */
const routeFile = (p: string) =>
  join(
    ROOT,
    "app",
    ...p
      .slice(1)
      .split("/")
      .map((s) => s.replace(/^\{(.+)\}$/, "[$1]")),
    "route.ts",
  );
const routeSource = (p: string) => readFileSync(routeFile(p), "utf8");
/** 路径表里一条端点在文档里的那个操作对象(不写 method 是 get)。 */
const docOp = (op: { path: string; method?: string }) =>
  DOC.paths[op.path][op.method ?? "get"];

describe("schema 与契约类型同步", () => {
  it(`${GENERATED} 与 lib/contractResponses.ts 重新生成的一致(不一致:npm run openapi)`, () => {
    const committed = JSON.parse(readFileSync(join(ROOT, GENERATED), "utf8"));
    expect(committed).toEqual(buildGenerated(ROOT));
  }, 120_000);

  it("info.version 是 §16 最新一条变更的日期", () => {
    expect(DOC.info.version).toBe(CONTRACT_DATE);
    expect(MD).toContain(`- **${CONTRACT_DATE}**`);
  });
});

describe("文档自身的结构", () => {
  const refs: string[] = [];
  (function walk(v: unknown) {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") {
      for (const [k, x] of Object.entries(v)) {
        if (k === "$ref" && typeof x === "string") refs.push(x);
        else walk(x);
      }
    }
  })(DOC);

  it("每个 $ref 都指得到", () => {
    expect(refs.length).toBeGreaterThan(100);
    for (const r of new Set(refs)) {
      const name = r.replace("#/components/schemas/", "");
      expect(r.startsWith("#/components/schemas/"), r).toBe(true);
      expect(DOC.components.schemas[name], r).toBeDefined();
    }
  });

  it("没有用不到的 schema(生成器只该产出路径和 webhook 够得着的)", () => {
    const reached = new Set<string>();
    const visit = (name: string) => {
      if (reached.has(name)) return;
      reached.add(name);
      (function walk(v: unknown) {
        if (Array.isArray(v)) v.forEach(walk);
        else if (v && typeof v === "object") {
          for (const [k, x] of Object.entries(v)) {
            if (k === "$ref" && typeof x === "string") {
              visit(x.replace("#/components/schemas/", ""));
            } else walk(x);
          }
        }
      })(DOC.components.schemas[name]);
    };
    (function roots(v: unknown) {
      if (Array.isArray(v)) v.forEach(roots);
      else if (v && typeof v === "object") {
        for (const [k, x] of Object.entries(v)) {
          if (k === "$ref" && typeof x === "string") {
            visit(x.replace("#/components/schemas/", ""));
          } else roots(x);
        }
      }
    })({ paths: DOC.paths, webhooks: DOC.webhooks });
    const unused = Object.keys(DOC.components.schemas).filter(
      (n) => !reached.has(n),
    );
    expect(unused).toEqual([]);
  });

  it("operationId 唯一;路径占位符与 path 参数一一对应", () => {
    const ids = OPERATIONS.map((o) => o.operationId);
    expect(new Set(ids).size).toBe(ids.length);
    for (const op of OPERATIONS) {
      const inPath = [...op.path.matchAll(/\{([^}]+)\}/g)].map((m) => m[1]);
      const declared = (op.params ?? [])
        .filter((p) => p.in === "path")
        .map((p) => p.name);
      expect(declared, op.path).toEqual(inPath);
    }
  });

  it("要 key 的端点带两种鉴权写法,可选 key 的还能不带,公开端点明确不要", () => {
    for (const op of OPERATIONS) {
      const sec = docOp(op).security;
      expect(sec, op.path).toEqual(
        op.auth === "key"
          ? [{ feedToken: [] }, { bearer: [] }]
          : op.auth === "optional"
            ? [{}, { feedToken: [] }, { bearer: [] }]
            : [],
      );
      const statuses = Object.keys(docOp(op).responses);
      if (op.auth === "key") {
        expect(statuses, op.path).toEqual(
          expect.arrayContaining(["401", "403"]),
        );
      }
      // 可选 key:带错了是 401,不带不报错(按免费档给)。
      if (op.auth === "optional") {
        expect(statuses, op.path).toEqual(expect.arrayContaining(["401"]));
      }
    }
  });

  it("按 key 限流的 429 带 Retry-After", () => {
    for (const op of OPERATIONS.filter((o) => o.retryAfter)) {
      const r429 = docOp(op).responses["429"];
      expect(r429?.headers?.["Retry-After"], op.path).toBeDefined();
    }
  });
});

describe("路径表与路由文件", () => {
  it("每条路径都有路由文件,且导出文档写的那个方法(不写是 GET)", () => {
    for (const op of OPERATIONS) {
      expect(existsSync(routeFile(op.path)), routeFile(op.path)).toBe(true);
      const method = (op.method ?? "get").toUpperCase();
      expect(routeSource(op.path), op.path).toContain(
        `export async function ${method}(`,
      );
    }
  });

  it("POST 端点带请求体,请求体的 schema 在;GET 端点不带", () => {
    for (const op of OPERATIONS) {
      const body = docOp(op).requestBody;
      if (op.method === "post") {
        expect(op.requestBody, op.path).toBeDefined();
        expect(DOC.components.schemas[op.requestBody!], op.path).toBeDefined();
        expect(body?.required, op.path).toBe(true);
      } else {
        expect(body, op.path).toBeUndefined();
      }
    }
  });

  it("每条 JSON 端点的 200 响应体在路由里 `satisfies` 文档点名的那个类型", () => {
    for (const op of OPERATIONS.filter(
      (o) => o.ok !== "csv" && o.ok !== "sse",
    )) {
      expect(routeSource(op.path), op.path).toContain(`satisfies ${op.ok}`);
    }
  });

  it("SSE 端点:事件名是 STREAM_EVENTS 那一套,每个事件的 data 在路由或推送层里 `satisfies` 文档点名的类型", () => {
    const sse = OPERATIONS.filter((o) => o.ok === "sse");
    expect(sse.map((o) => o.path)).toEqual(["/api/stream"]);
    for (const op of sse) {
      expect(Object.keys(op.events ?? {}).sort(), op.path).toEqual(
        [...STREAM_EVENTS].sort(),
      );
      const source =
        routeSource(op.path) +
        readFileSync(join(ROOT, "lib", "whaleStream.ts"), "utf8");
      for (const type of Object.values(op.events ?? {})) {
        expect(source, `${op.path} ${type}`).toContain(`satisfies ${type}`);
        expect(DOC.components.schemas[type], type).toBeDefined();
      }
      const media = docOp(op).responses["200"].content["text/event-stream"];
      expect(Object.keys(media["x-sse-events"]).sort()).toEqual(
        [...STREAM_EVENTS].sort(),
      );
    }
  });

  it("查询参数与路由实际读的 searchParams 双向一致", () => {
    for (const op of OPERATIONS) {
      const read = [
        ...routeSource(op.path).matchAll(/searchParams\.get\("([^"]+)"\)/g),
      ].map((m) => m[1]);
      const documented = (op.params ?? [])
        .filter((p) => p.in === "query")
        .map((p) => p.name);
      expect([...new Set(read)].sort(), op.path).toEqual(documented.sort());
    }
  });

  it("写成字面量的取值集合与格式,与路由用的常量一致", () => {
    expect(SIGNAL_WINDOW_CHOICES).toEqual([...SIGNAL_WINDOW_HOURS]);
    expect(WINNER_PERIOD_CHOICES).toEqual([...WINNERS_PERIODS]);
    expect(MARKER_MODE_CHOICES).toEqual([...MARKER_MODES]);
    expect(WINNER_CATEGORY_CHOICES).toEqual([...WINNERS_CATEGORIES]);
    expect(CONDITION_ID_PATTERN).toBe(CONDITION_ID_RE.source);
    expect(ADDRESS_PATTERN).toBe(ADDRESS_RE.source);
    // slug 先转小写再比:文档的大小写不敏感写法与服务端的小写正则接受同一批输入。
    const slug = new RegExp(EVENT_SLUG_PATTERN);
    for (const s of [
      "fed-decision-in-december",
      "NBA-Finals-2026",
      "a",
      "-lead",
      "x".repeat(200),
      "x".repeat(201),
      "with space",
      "under_score",
      "",
    ]) {
      expect(slug.test(s), s).toBe(EVENT_SLUG_RE.test(s.toLowerCase()));
    }
  });
});

describe("路径表与接入文档", () => {
  const overview = BLOCKS.find(
    (b): b is Extract<DocBlock, { kind: "table" }> =>
      b.kind === "table" &&
      b.head.some((h) => h.trim() === "端点") &&
      b.head.some((h) => h.trim() === "方法"),
  )!;
  // 不进 OpenAPI 的行:账号端点(§17,浏览器会话)、HTML 嵌入卡片、这份描述自己。
  const EXCLUDED = /^\/(api\/auth\/|api\/me\/|embed\/|api-docs\/)/;
  const rows = overview.rows.flatMap((r) =>
    [...r[0].matchAll(/`([^`]+)`/g)]
      .map((m) => m[1].split("?")[0])
      .filter((p) => p.startsWith("/") && !EXCLUDED.test(p))
      .map((p) => ({
        path: p.replace("{cid}", "{conditionId}"),
        auth: r[2].includes("可选")
          ? "optional"
          : r[2].includes("API key")
            ? "key"
            : "public",
      })),
  );

  it("总览表与路径表双向一致(`/*` 行至少覆盖一条子路径)", () => {
    const opPaths = OPERATIONS.map((o) => o.path);
    for (const row of rows) {
      if (row.path.endsWith("/*")) {
        const prefix = row.path.slice(0, -1);
        expect(
          opPaths.some((p) => p.startsWith(prefix)),
          row.path,
        ).toBe(true);
      } else expect(opPaths, row.path).toContain(row.path);
    }
    for (const p of opPaths) {
      const covered = rows.some((r) =>
        r.path.endsWith("/*")
          ? p.startsWith(r.path.slice(0, -1))
          : r.path === p,
      );
      expect(covered, `${p} 不在总览表里`).toBe(true);
    }
  });

  it("鉴权列与路径表一致", () => {
    for (const row of rows.filter((r) => !r.path.endsWith("/*"))) {
      const op = OPERATIONS.find((o) => o.path === row.path)!;
      expect(op.auth, row.path).toBe(row.auth);
    }
  });

  it("每条端点的 externalDocs 锚点都在 /api-docs 上", () => {
    const ids = new Set(
      BLOCKS.filter((b) => b.kind === "heading").map(
        (b) => (b as Extract<DocBlock, { kind: "heading" }>).id,
      ),
    );
    for (const op of OPERATIONS) {
      expect(ids.has(op.anchor), `${op.path} → #${op.anchor}`).toBe(true);
      expect(op.anchor, op.path).toMatch(/^[^#\s]+$/);
    }
    const hook = decodeURI(
      String(DOC.webhooks.strategySignal.post.externalDocs.url).split("#")[1],
    );
    expect(ids.has(hook)).toBe(true);
  });

  it("每条端点的小节里写着它的路径(锚点没指错节)", () => {
    for (const op of OPERATIONS) {
      const at = BLOCKS.findIndex(
        (b) => b.kind === "heading" && b.id === op.anchor,
      );
      const heading = BLOCKS[at] as Extract<DocBlock, { kind: "heading" }>;
      const docPath = op.path.replace("{conditionId}", "{cid}");
      expect(heading.text, op.path).toContain(docPath);
    }
  });
});

describe("webhook", () => {
  it("两类事件体都在,x-signal-event 的取值与事件体的 event 一致", () => {
    for (const w of WEBHOOKS) {
      const schema = DOC.components.schemas[w.body];
      expect(schema, w.body).toBeDefined();
      const event = schema.properties.event;
      expect([...event["x-extensible-enum"]].sort()).toEqual(
        [...w.events].sort(),
      );
      const header = DOC.webhooks[w.name].post.parameters.find(
        (p: Json) => p.name === "x-signal-event",
      );
      expect(header.schema["x-extensible-enum"]).toEqual(w.events);
    }
  });
});

describe("MCP server", () => {
  it("每个工具打的端点都在路径表里(工具不发明端点)", () => {
    const src = readFileSync(join(ROOT, "mcp", "server.ts"), "utf8");
    // `${encodeURIComponent(conditionId)}`、`${slug.toLowerCase()}` → `{conditionId}`、`{slug}`
    const called = [...src.matchAll(/callApi\(\s*["`]([^"`]+)["`]/g)].map((m) =>
      m[1].replace(
        /\$\{([^}]*)\}/g,
        (_, e: string) =>
          `{${/\b(conditionId|address|slug)\b/.exec(e)?.[1] ?? e}}`,
      ),
    );
    expect(called.length).toBeGreaterThan(15);
    const opPaths = new Set(OPERATIONS.map((o) => o.path));
    for (const p of called) expect(opPaths, p).toContain(p);
  });
});

describe("GET /api-docs/openapi.json", () => {
  it("公开、可跨域、可缓存;内容就是这份文档(基址取部署的 PUBLIC_URL)", async () => {
    const res = await openApiRoute();
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(res.headers.get("cache-control")).toBe("public, max-age=3600");
    expect(res.headers.get("content-type")).toContain("application/json");
    const body = await res.json();
    expect(body.openapi).toBe("3.1.0");
    expect(body).toEqual(
      JSON.parse(JSON.stringify(buildOpenApiDocument(siteBase()))),
    );
    expect(body.servers).toEqual([{ url: siteBase() }]);
  });
});

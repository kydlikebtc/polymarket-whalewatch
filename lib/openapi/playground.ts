import type { OperationSpec, ParamSpec } from "./operations";

// API 试用台（Z11，/developers/playground）：操作表 → 表单描述，表单里填的值 → 请求地址和三段代码（curl、
// TypeScript fetch、Python requests）。纯函数，浏览器、测试和验收脚本共用一份。
//
// 代码里的 key 一律写成环境变量 WHALEWATCH_API_KEY，不把试用台里填的 key 印进去：代码会被复制、贴进聊天和
// 工单，key 不该跟着走。试用台自己发请求时 key 只在组件的状态里（不进 localStorage、不进地址栏）。

export const PLAY_KEY_ENV = "WHALEWATCH_API_KEY";

export type PlayKind = "enum" | "integer" | "number" | "string";

export interface PlayParam {
  name: string;
  in: "path" | "query";
  kind: PlayKind;
  /** enum 的取值（都写成字符串）；不是 enum 为空。 */
  options: string[];
  min: number | null;
  max: number | null;
  /** 不填时服务端用的默认值；没有为 null。 */
  dflt: string | null;
  pattern: string | null;
  /** OpenAPI 里的中文说明。 */
  description: string;
}

/** 200 的响应体：JSON、CSV 文本，或 Server-Sent Events。 */
export type PlayBody = "json" | "csv" | "sse";

export interface PlayOp {
  id: string;
  method: "GET" | "POST";
  path: string;
  tag: string;
  auth: "key" | "optional" | "public";
  summary: string;
  /** /api-docs 上讲这个端点的小节。 */
  anchor: string;
  body: PlayBody;
  params: PlayParam[];
  /** POST 的请求体例子（排好版的 JSON）；GET 为 null。 */
  example: string | null;
}

/** 路径参数的例子：试用台打开时预填（页面从本地库里挑真实的值，挑不到用这里的兜底）。 */
export interface PlaySamples {
  conditionId: string;
  /** 有流动性奖励的市场（奖励历史用）。 */
  rewardConditionId: string;
  address: string;
  /** 事件 slug。 */
  slug: string;
  orderId: string;
}

export const FALLBACK_SAMPLES: PlaySamples = {
  conditionId: "0x" + "0".repeat(63) + "1",
  rewardConditionId: "0x" + "0".repeat(63) + "1",
  address: "0x" + "0".repeat(39) + "1",
  slug: "fed-decision-in-january",
  orderId: "1",
};

/** 每个 POST 请求体类型的例子。 */
const REQUEST_EXAMPLES: Record<string, (s: PlaySamples) => unknown> = {
  WalletIntelRequest: (s) => ({ addresses: [s.address] }),
};

export type PlayValues = Record<string, string>;

const asText = (v: unknown): string | null =>
  v == null ? null : typeof v === "string" ? v : String(v);

const asNum = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;

export function toPlayParam(p: ParamSpec): PlayParam {
  const s = p.schema as {
    type?: string;
    enum?: unknown[];
    minimum?: number;
    maximum?: number;
    default?: unknown;
    pattern?: string;
  };
  const kind: PlayKind = Array.isArray(s.enum)
    ? "enum"
    : s.type === "integer"
      ? "integer"
      : s.type === "number"
        ? "number"
        : "string";
  return {
    name: p.name,
    in: p.in,
    kind,
    options: Array.isArray(s.enum) ? s.enum.map((v) => String(v)) : [],
    min: asNum(s.minimum),
    max: asNum(s.maximum),
    dflt: asText(s.default),
    pattern: typeof s.pattern === "string" ? s.pattern : null,
    description: p.description,
  };
}

export function toPlayOps(
  ops: readonly OperationSpec[],
  samples: PlaySamples = FALLBACK_SAMPLES,
  translate: (zh: string) => string = (zh) => zh,
): PlayOp[] {
  return ops.map((op) => {
    const example =
      op.method === "post" && op.requestBody
        ? REQUEST_EXAMPLES[op.requestBody]
        : undefined;
    return {
      id: op.operationId,
      method: op.method === "post" ? "POST" : "GET",
      path: op.path,
      tag: op.tag,
      auth: op.auth,
      summary: translate(op.summary),
      anchor: op.anchor,
      body: op.ok === "sse" ? "sse" : op.ok === "csv" ? "csv" : "json",
      params: (op.params ?? []).map(toPlayParam),
      example: example ? JSON.stringify(example(samples), null, 2) : null,
    };
  });
}

/** POST 请求体类型有没有例子（测试用：新加一个 POST 端点时别忘了给例子）。 */
export const hasRequestExample = (type: string): boolean =>
  type in REQUEST_EXAMPLES;

/** 打开一个操作时表单里预填的值：路径参数填例子，查询参数留空（服务端用默认值）。 */
export function initialValues(op: PlayOp, samples: PlaySamples): PlayValues {
  const out: PlayValues = {};
  for (const p of op.params) {
    if (p.in !== "path") continue;
    out[p.name] = pathSample(op.path, p.name, samples);
  }
  return out;
}

function pathSample(path: string, name: string, s: PlaySamples): string {
  if (name === "conditionId") {
    return path.startsWith("/api/data/rewards/")
      ? s.rewardConditionId
      : s.conditionId;
  }
  if (name === "address") return s.address;
  if (name === "slug") return s.slug;
  if (name === "id") {
    if (path.startsWith("/api/orders/")) return s.orderId;
    if (path.startsWith("/api/dataset/")) return "smart-buy-share.csv";
    return "smart-buy-share";
  }
  return "";
}

/** 比 encodeURIComponent 再严一点：! ' ( ) * 也编码，地址放进 shell 的双引号、单引号里都不用再转义。 */
export const encodePart = (v: string): string =>
  encodeURIComponent(v).replace(
    /[!'()*]/g,
    (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase(),
  );

/** 填了值的查询参数，按操作表里的顺序。 */
export function queryPairs(op: PlayOp, values: PlayValues): [string, string][] {
  const out: [string, string][] = [];
  for (const p of op.params) {
    if (p.in !== "query") continue;
    const v = (values[p.name] ?? "").trim();
    if (v) out.push([p.name, v]);
  }
  return out;
}

/** 还没填的路径参数。 */
export function missingPath(op: PlayOp, values: PlayValues): string[] {
  return op.params
    .filter((p) => p.in === "path" && !(values[p.name] ?? "").trim())
    .map((p) => p.name);
}

/** 路径（路径参数代进去，没填的留 `{name}`），不带查询串。 */
export function filledPath(op: PlayOp, values: PlayValues): string {
  return op.path.replace(/\{(\w+)\}/g, (_m, name: string) => {
    const v = (values[name] ?? "").trim();
    return v ? encodePart(v) : `{${name}}`;
  });
}

/** 路径加查询串。 */
export function requestPath(op: PlayOp, values: PlayValues): string {
  const q = queryPairs(op, values)
    .map(([k, v]) => `${encodePart(k)}=${encodePart(v)}`)
    .join("&");
  const path = filledPath(op, values);
  return q ? `${path}?${q}` : path;
}

/** 请求体：合法 JSON 就压成一行，不合法原样（服务端会回 400，正好看到报错）。 */
export function compactBody(text: string): string {
  try {
    return JSON.stringify(JSON.parse(text));
  } catch {
    return text;
  }
}

function parsedBody(
  text: string,
): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false };
  }
}

const shellSingle = (s: string): string => s.replace(/'/g, `'\\''`);

export function curlSnippet(
  op: PlayOp,
  values: PlayValues,
  origin: string,
  body: string = op.example ?? "",
): string {
  const flags = [
    "-s",
    op.body === "sse" ? "-N" : null,
    op.method === "POST" ? "-X POST" : null,
  ].filter(Boolean);
  const lines = [
    `curl ${flags.join(" ")} "${origin}${requestPath(op, values)}"`,
  ];
  if (op.auth !== "public") lines.push(`-H "x-feed-token: $${PLAY_KEY_ENV}"`);
  if (op.body === "sse") lines.push(`-H "accept: text/event-stream"`);
  if (op.method === "POST") {
    lines.push(`-H "content-type: application/json"`);
    lines.push(`-d '${shellSingle(compactBody(body))}'`);
  }
  return lines.join(" \\\n  ");
}

const indent = (text: string, pad: string): string =>
  text
    .split("\n")
    .map((l, i) => (i === 0 ? l : pad + l))
    .join("\n");

const TS_SSE_READ = [
  "const reader = res.body!.getReader();",
  "const decoder = new TextDecoder();",
  "for (;;) {",
  "  const { value, done } = await reader.read();",
  "  if (done) break;",
  "  process.stdout.write(decoder.decode(value, { stream: true }));",
  "}",
];

export function tsSnippet(
  op: PlayOp,
  values: PlayValues,
  origin: string,
  body: string = op.example ?? "",
): string {
  const url = JSON.stringify(origin + requestPath(op, values));
  const lines: string[] = [];
  const headers: string[] = [];
  if (op.auth === "key") {
    headers.push(`"x-feed-token": process.env.${PLAY_KEY_ENV} ?? ""`);
  } else if (op.auth === "optional") {
    lines.push(`const key = process.env.${PLAY_KEY_ENV};`);
    headers.push(`...(key ? { "x-feed-token": key } : {})`);
  }
  if (op.body === "sse") headers.push(`accept: "text/event-stream"`);
  if (op.method === "POST") headers.push(`"content-type": "application/json"`);
  const opts: string[] = [];
  if (op.method === "POST") opts.push(`method: "POST",`);
  if (headers.length) {
    opts.push(`headers: {\n    ${headers.join(",\n    ")},\n  },`);
  }
  if (op.method === "POST") {
    const parsed = parsedBody(body);
    opts.push(
      parsed.ok
        ? `body: JSON.stringify(${indent(JSON.stringify(parsed.value, null, 2), "  ")}),`
        : `body: ${JSON.stringify(body)},`,
    );
  }
  lines.push(
    opts.length
      ? `const res = await fetch(${url}, {\n  ${opts.join("\n  ")}\n});`
      : `const res = await fetch(${url});`,
  );
  if (op.body === "json")
    lines.push("console.log(res.status, await res.json());");
  else if (op.body === "csv")
    lines.push("console.log(res.status, await res.text());");
  else lines.push("console.log(res.status);", ...TS_SSE_READ);
  return lines.join("\n");
}

/** JSON 值 → Python 字面量（true/false/null 换成 True/False/None）。 */
export function pyLiteral(v: unknown, pad = ""): string {
  if (v === null || v === undefined) return "None";
  if (v === true) return "True";
  if (v === false) return "False";
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "None";
  if (typeof v === "string") return JSON.stringify(v);
  const inner = pad + "    ";
  if (Array.isArray(v)) {
    if (!v.length) return "[]";
    return `[\n${v.map((x) => inner + pyLiteral(x, inner)).join(",\n")},\n${pad}]`;
  }
  const entries = Object.entries(v as Record<string, unknown>);
  if (!entries.length) return "{}";
  return `{\n${entries
    .map(([k, x]) => `${inner}${JSON.stringify(k)}: ${pyLiteral(x, inner)}`)
    .join(",\n")},\n${pad}}`;
}

export function pySnippet(
  op: PlayOp,
  values: PlayValues,
  origin: string,
  body: string = op.example ?? "",
): string {
  const head: string[] = [];
  if (op.auth !== "public") head.push("import os", "");
  head.push("import requests", "");
  if (op.auth === "optional")
    head.push(`key = os.environ.get("${PLAY_KEY_ENV}")`);
  const headerItems: string[] = [];
  if (op.auth === "key") {
    headerItems.push(`"x-feed-token": os.environ["${PLAY_KEY_ENV}"]`);
  }
  if (op.body === "sse") headerItems.push(`"accept": "text/event-stream"`);
  const args: string[] = [JSON.stringify(origin + filledPath(op, values))];
  const pairs = queryPairs(op, values);
  if (pairs.length) {
    args.push(
      `params={${pairs.map(([k, v]) => `${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(", ")}}`,
    );
  }
  if (op.method === "POST") {
    const parsed = parsedBody(body);
    if (parsed.ok) args.push(`json=${pyLiteral(parsed.value, "    ")}`);
    else {
      headerItems.push(`"content-type": "application/json"`);
      args.push(`data=${JSON.stringify(body)}`);
    }
  }
  if (op.auth === "optional") {
    const extra = headerItems.length ? `, ${headerItems.join(", ")}` : "";
    args.push(
      `headers={"x-feed-token": key${extra}} if key else {${headerItems.join(", ")}}`,
    );
  } else if (headerItems.length) {
    args.push(`headers={${headerItems.join(", ")}}`);
  }
  const fn = op.method === "POST" ? "requests.post" : "requests.get";
  const call = (extra: string[]) =>
    `${fn}(\n    ${[...args, ...extra].join(",\n    ")},\n)`;
  const lines = [...head];
  if (op.body === "sse") {
    lines.push(
      `with ${call(["stream=True", "timeout=(10, None)"])} as res:`,
      "    print(res.status_code)",
      "    for line in res.iter_lines(decode_unicode=True):",
      "        print(line)",
    );
  } else {
    lines.push(`res = ${call(["timeout=30"])}`);
    lines.push(
      op.body === "csv"
        ? "print(res.status_code)\nprint(res.text)"
        : "print(res.status_code, res.json())",
    );
  }
  return lines.join("\n");
}

export interface PlaySnippets {
  curl: string;
  ts: string;
  py: string;
}

export function snippets(
  op: PlayOp,
  values: PlayValues,
  origin: string,
  body: string = op.example ?? "",
): PlaySnippets {
  return {
    curl: curlSnippet(op, values, origin, body),
    ts: tsSnippet(op, values, origin, body),
    py: pySnippet(op, values, origin, body),
  };
}

import generated from "./schemas.generated.json";
import {
  OPERATIONS,
  WEBHOOKS,
  type ErrorStatus,
  type OperationSpec,
  type OperationTag,
} from "./operations";

// /api-docs/openapi.json 的整份文档:路径表(lib/openapi/operations)+ 从契约类型
// 生成的 schema(lib/openapi/schemas.generated.json,npm run openapi)。
//
// 纯函数、零 I/O:基址由调用方给(路由用 lib/seo 的 siteBase,自托管部署改
// PUBLIC_URL 就指向自己)。文档本身是机读版,讲解仍以 /api-docs 为准 —— 每条
// 端点的 externalDocs 指回讲它的那一节。

type Json = Record<string, unknown>;

interface GeneratedFile {
  contractDate: string;
  schemas: Record<string, Json>;
}

const GENERATED = generated as unknown as GeneratedFile;

/** 契约最后一次变的日期(docs/api-access.md §16 最新一条),做 info.version。 */
export const CONTRACT_DATE = GENERATED.contractDate;

const TAGS: Record<OperationTag, { name: string; description: string }> = {
  signals: {
    name: "信号",
    description:
      "推/拉事件与视图(§4–§10)。零上游调用,全部字段来自已持久化状态。",
  },
  lookups: {
    name: "按需查询",
    description:
      "点名一个市场、事件或钱包,现算一份答案(§14、§19、§22)。按需向 Polymarket 取数,会背压(429),也会受上游波动影响;不是信号。",
  },
  readings: {
    name: "读物",
    description:
      "本站榜单背后的研究数据(§18、§20、§21),realtime 专属,不是信号。",
  },
  data: {
    name: "数据",
    description:
      "本站自己攒的行情序列(§23):总表、市场历史、全站、品类、鲸鱼排行。key 可带可不带,带了按会员档给历史深度;零上游;不是信号。",
  },
  stream: {
    name: "实时流",
    description:
      "大单和鲸鱼动作的推流(§24):Server-Sent Events,realtime 专属;零上游;连接数有上限;不是信号,也不保证送达(要保证送达用 webhook)。",
  },
  orders: {
    name: "合单",
    description:
      "合单的状态查询(§25):一张合单现在的样子、它的成交明细和它所在那条链的事件。realtime 专属、要 large 范围;零上游。合单事件本身在 bus[]、webhook 和实时流里。",
  },
  public: {
    name: "公开端点",
    description: "无需 key(§13)。限流按 IP。",
  },
};

const ERROR_NOTE: Record<ErrorStatus, string> = {
  400: "参数格式不对。其余参数非法时不报错,静默回落默认值并在响应里回显。",
  401: "key 缺失、错误或已吊销(§2)。",
  403: "feed 未开放、key 没有所需范围,或这条端点要 realtime tier(§2–§4)。error 写明是哪一条。",
  404: "没有这个对象。",
  429: "超了限流,一分钟后重试。",
  500: "本站内部异常。",
  502: "上游(Polymarket)这次没取到,失败不缓存,稍后重试。",
  503: "暂时不可用,稍后重试。",
};

const RETRY_AFTER_NOTE =
  "超了这把 key 的每分钟预算,或全站上限。背压不是故障,按 Retry-After 退避。";

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });

const json = (schema: Json) => ({ "application/json": { schema } });

function responses(op: OperationSpec): Json {
  const out: Json = {
    "200":
      op.ok === "csv"
        ? {
            description: "CSV(UTF-8,首行是表头)。",
            content: { "text/csv": { schema: { type: "string" } } },
          }
        : op.ok === "sse"
          ? {
              description:
                "Server-Sent Events。每个事件一个 event 名,data 是一行 JSON,形状按事件名见 x-sse-events;认不得的事件请跳过。item 带 id(断线重连时作为 Last-Event-ID 带回);空闲时有 `: ping` 注释行。",
              content: {
                "text/event-stream": {
                  schema: { type: "string" },
                  "x-sse-events": Object.fromEntries(
                    Object.entries(op.events ?? {}).map(([name, type]) => [
                      name,
                      ref(type),
                    ]),
                  ),
                },
              },
            }
          : { description: "成功。", content: json(ref(op.ok)) },
  };
  for (const status of op.errors) {
    const note =
      op.errorNotes?.[status] ??
      (status === 429 && op.retryAfter ? RETRY_AFTER_NOTE : ERROR_NOTE[status]);
    const body = op.errorBodies?.[status];
    const schema =
      status === 503 && op.operationId === "getHealth"
        ? { anyOf: [ref("HealthResponse"), ref("HealthUnavailable")] }
        : ref(body ?? "ApiError");
    const entry: Json = {
      description: note,
      content:
        op.ok === "csv"
          ? { "text/plain": { schema: { type: "string" } } }
          : json(schema),
    };
    if (status === 429 && op.retryAfter) {
      entry.headers = {
        "Retry-After": {
          description: "建议的退避秒数。",
          schema: { type: "integer" },
        },
      };
    }
    out[String(status)] = entry;
  }
  return out;
}

function operation(op: OperationSpec, base: string): Json {
  const out: Json = {
    operationId: op.operationId,
    tags: [TAGS[op.tag].name],
    summary: op.summary,
    description: op.description,
    externalDocs: { url: `${base}/api-docs#${encodeURI(op.anchor)}` },
    security:
      op.auth === "key"
        ? [{ feedToken: [] }, { bearer: [] }]
        : op.auth === "optional"
          ? // 空对象 = 不带 key 也行(OpenAPI 3.1 的写法)。
            [{}, { feedToken: [] }, { bearer: [] }]
          : [],
  };
  if (op.requestBody) {
    out.requestBody = { required: true, content: json(ref(op.requestBody)) };
  }
  if (op.params?.length) {
    out.parameters = op.params.map((p) => ({
      name: p.name,
      in: p.in,
      ...(p.in === "path" ? { required: true } : {}),
      description: p.description,
      schema: p.schema,
    }));
  }
  out.responses = responses(op);
  return out;
}

function webhooks(base: string): Json {
  const out: Json = {};
  for (const w of WEBHOOKS) {
    out[w.name] = {
      post: {
        operationId: `on${w.name[0].toUpperCase()}${w.name.slice(1)}`,
        tags: [TAGS.signals.name],
        summary: w.summary,
        description: `${w.description}本站 POST 到你登记的 URL(realtime tier 专属)。必须用原始 body 验签,不能 parse 后再 stringify。`,
        externalDocs: {
          url: `${base}/api-docs#${encodeURI("10.-post-你的端点-webhook-推送realtime-tier-专属")}`,
        },
        parameters: [
          {
            name: "x-signature",
            in: "header",
            required: true,
            description: "sha256=<hex hmac-sha256(secret, 原始 body)>。",
            schema: { type: "string", pattern: "^sha256=[0-9a-f]{64}$" },
          },
          {
            name: "x-signal-id",
            in: "header",
            required: true,
            description: "事件 id;与 x-signal-event 组成幂等去重键。",
            schema: { type: "string" },
          },
          {
            name: "x-signal-event",
            in: "header",
            required: true,
            description: "事件种类(开放集)。",
            schema: { type: "string", "x-extensible-enum": w.events },
          },
        ],
        requestBody: { required: true, content: json(ref(w.body)) },
        responses: {
          "2XX": {
            description:
              "收下了(5 秒内回,先回 2xx 再做重活)。4xx = 永久拒收,该条不再重试;5xx 或网络错误按 30 秒节奏重试;连续失败 10 次停用端点。",
          },
        },
      },
    };
  }
  return out;
}

/** 整份 OpenAPI 3.1 文档。base = 部署基址(不带结尾斜杠)。 */
export function buildOpenApiDocument(base: string): Json {
  const paths: Json = {};
  for (const op of OPERATIONS) {
    paths[op.path] = { [op.method ?? "get"]: operation(op, base) };
  }
  return {
    openapi: "3.1.0",
    info: {
      title: "WhaleWatch API",
      version: CONTRACT_DATE,
      summary: "Polymarket 巨鲸与聪明钱监控的只读 API:信号、读物与按需查询。",
      description:
        "机读版接口描述;讲解、口径和示例以接入文档为准(externalDocs)。版本号是契约最后一次变的日期。" +
        "\n\n两条恒定承诺:**字段只增不改**,解析时请忽略未知字段(对象都没有封口);" +
        "标了 `x-extensible-enum` 的字符串是**开放集**,今天的取值写在那里,将来可能多,未知值请按各字段说明降级处理,别用封闭枚举拒收。",
    },
    externalDocs: { url: `${base}/api-docs`, description: "接入文档" },
    servers: [{ url: base }],
    tags: (Object.keys(TAGS) as OperationTag[]).map((k) => TAGS[k]),
    paths,
    webhooks: webhooks(base),
    components: {
      securitySchemes: {
        feedToken: {
          type: "apiKey",
          in: "header",
          name: "x-feed-token",
          description: "API key(wlk_ 开头),运营者签发或登录后在 /me 自助领取。",
        },
        bearer: {
          type: "http",
          scheme: "bearer",
          description: "同一把 key 的另一种写法:authorization: Bearer <key>。",
        },
      },
      schemas: GENERATED.schemas,
    },
  };
}

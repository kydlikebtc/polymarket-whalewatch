import { SiteA } from "../Link";
import type { Metadata } from "next";
import { cookies, headers } from "next/headers";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  buildApiDocsStatus,
  type ApiDocsStatus,
} from "../../lib/apiDocsStatus";
import { openDb } from "../../lib/db";
import {
  LANG_COOKIE,
  requestLang,
  translate,
  type Lang,
  type TParams,
} from "../../lib/i18n/core";
import { DICT } from "../../lib/i18n/dict";
import {
  parseInline,
  parseMarkdownDoc,
  tocOf,
  type DocBlock,
  type Inline,
} from "../../lib/markdownDoc";
import { OPERATIONS, WEBHOOKS } from "../../lib/openapi/operations";
import { siteBase } from "../../lib/seo";
import { strategyEn } from "../../lib/xComposer";
import { PageHead, StatCard } from "../ui";
import DocScrollSpy from "./DocScrollSpy";
import { langMetadata } from "../langMeta";

// 订阅者接入文档的站内入口 —— 运营者签发 key 后把这个 URL 一并发过去。
//
// 内容直接读 docs/api-access.md(仓库内那份唯一真相),不复制一份到 JSX 里:
// 两处维护必然漂移,而"文档与实际接口不符"是 API 最贵的缺陷。
//
// 排版走 lib/markdownDoc.ts 的解析器而不是把原文塞进 <pre>:这份文档的主体
// 是**字段类型表**与**类型定义块**,原文渲染下一张表就是一堵管道符墙,读者
// 得自己在脑子里对齐列 —— 一份"讲清楚数据类型和数据格式"的文档,排版失败
// 就是内容失败。渲染全程只构造 React 元素(React 默认转义文本),不走任何
// 原始 HTML 注入路径,所以解析器再怎么改都开不出 XSS 面。
//
// 「当前开放状态」是**渲染时查库生成**的,不写在 markdown 里:哪些档位放开了
// 推送、哪些总线类型开着,运营者在 /manage 随时可改。手写快照(原文里那张
// 「截至 2026-08-19…」的表)在开关一拨之后就开始骗人,而没有任何机制会提醒
// 谁去改它。markdown 因此只保留**系统能力的全集**(永不过期),此刻开着什么
// 由 lib/apiDocsStatus 回答(永不撒谎)。文档里用 ```status 围栏块占位。
//
// §8.3 的 ```strategy_ids 是同一条纪律的第二次应用,起因是一次真实误读:
// 原文那张 19 档表带一列 `#`(1…19 的行序),读者顺理成章把它当成
// `strategy.id`。但 id 是 follow_strategies 的自增行号,而种子块按版本门控
// 整体重播、`INSERT OR IGNORE` 命中 UNIQUE 时**照样消耗 AUTOINCREMENT 号**
// —— 于是每次 bump 都在 id 上打一排洞,id 图谱变成「这个库是哪个种子版本
// 建的」的函数。同一个「超级巨鲸」在全新库是 7,在本服务的库(v1 时代建的)
// 是 9,而 7 在本服务上是「首发共识」。照 `#` 硬编码 strategyId===7 不报错,
// 只是静默地读了另一档。行序列因此从 markdown 里删掉(它对订阅方零用处、
// 一个陷阱),真实映射改由本模块查库回答。
// 数据仍复用 buildApiDocsStatus.strategies(push_enabled=1,按 id 升序)——
// 订阅方本来也只会收到已放开推送的档,不必也不该多列。
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return langMetadata({
  title: "Signals API — 接入文档",
  description:
    "How to connect to the WhaleWatch API: keys, plans, response shapes, data formats, failure behaviour and polling rates. WhaleWatch 信号 API 的接入说明：鉴权、tier 语义、响应结构、数据类型与格式、失败语义与拉取频率。",
  // canonical 要自己写:不写就沿用根布局的「/」。
  alternates: { canonical: "/api-docs" },
  // 内部对接文档,不进搜索索引。
  robots: { index: false, follow: false },
});
}

const DOC_PATH = join(process.cwd(), "docs", "api-access.md");

// 页面外壳双语(T19):中文仍是唯一源,英文是字典里的值。正文 docs/api-access.md
// 不翻 —— 英文读者靠页头、状态卡、二级标题、目录和顶上那张英文概览 + 端点表
// (用途一列取 lib/openapi/operations.ts 的 summary,同样走字典),字段名、路径、
// JSON 在两种语言下逐字相同。
type T = (zh: string, params?: TParams) => string;

const MISSING_DOC =
  "文档文件未随部署一起分发（docs/api-access.md）。\n" +
  "请确认镜像构建包含 docs 目录（Dockerfile 的 COPY docs）。";

/** 表头原文 → 纯文本(去反引号/星号),供 td[data-label] 的伪元素使用。 */
function plainLabel(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const s = raw.replace(/[`*]/g, "").trim();
  return s.length > 0 ? s : undefined;
}

// HTTP 方法徽章 —— 绿 = GET(只读),蓝 = 写/推送。方法名是这份文档里出现频率
// 最高的三字母,做成定宽徽章后「端点总览」那张表能一眼扫出哪几行是 POST。
// 尺寸取设计稿两档:38×18 用在表格与句中,48×22 用在端点小节标题。
const METHOD_RE = /^(GET|POST|PUT|PATCH|DELETE)$/;
const ENDPOINT_RE = /^(GET|POST|PUT|PATCH|DELETE)\s+(\S+)$/;

function MethodBadge({ method, big }: { method: string; big?: boolean }) {
  const get = method === "GET";
  return (
    <span
      style={{
        flex: "0 0 auto",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        width: big ? 48 : 38,
        height: big ? 22 : 18,
        borderRadius: 4,
        background: get ? "var(--ww-up-bg)" : "var(--ww-link-bg-active)",
        color: get ? "var(--ww-up)" : "var(--ww-link)",
        fontSize: big ? "var(--t-xs)" : 10,
        fontWeight: 600,
        lineHeight: 1,
        verticalAlign: "middle",
      }}
    >
      {method}
    </span>
  );
}

// 代码面板页签上的显示名 —— 设计稿那一行写的是「cURL / Node / Python」而不是
// 围栏里的语言标注(bash / javascript / jsonc)。纯改标签文案,不碰代码内容。
const LANG_LABEL: Record<string, string> = {
  bash: "Shell",
  sh: "Shell",
  javascript: "Node",
  js: "Node",
  typescript: "TypeScript",
  ts: "TypeScript",
  json: "JSON",
  jsonc: "JSON",
  http: "HTTP",
  html: "HTML",
  python: "Python",
};

function langLabel(lang: string, code: string): string {
  // ```bash 里既有 curl 也有 claude mcp add —— 按首个命令认,认不出就退回 Shell。
  if (/^\s*curl\b/.test(code)) return "cURL";
  return LANG_LABEL[lang.toLowerCase()] ?? lang;
}

// 左栏「端点」组 —— 标题写成 `GET /api/x` 的小节。只读已解析好的块派生一份
// 跳转清单,不改解析器、不改文档:目录本身只收 h2(§1…§16),而读者找一条端点
// 时要的是「/api/health 在哪」,在十六个中文小节名里翻是最慢的一条路。
const HEADING_ENDPOINT_RE = /`(GET|POST|PUT|PATCH|DELETE)\s+(\S+?)`/g;

type RailEndpoint = { id: string; method: string; label: string };

function endpointRail(blocks: DocBlock[]): RailEndpoint[] {
  const out: RailEndpoint[] = [];
  for (const b of blocks) {
    if (b.kind !== "heading") continue;
    const hits = [...b.text.matchAll(HEADING_ENDPOINT_RE)];
    if (hits.length === 0) continue;
    // 一个标题挂两条(`GET /embed/record` · `GET /embed/status`)时全列出来,
    // 路径不截断 —— 截断规则只对钱包地址与交易哈希开口子。
    out.push({
      id: b.id,
      method: hits[0][1],
      label: hits.map((m) => m[2]).join(" · "),
    });
  }
  return out;
}

type InlineOpts = {
  /** 小节标题里的 `GET /api/x` 展开成「徽章 + 路径」,而不是一颗行内代码丸。 */
  endpoint?: boolean;
};

function renderInline(raw: string, keyPrefix: string, opts?: InlineOpts) {
  return renderPieces(parseInline(raw), keyPrefix, opts);
}

function renderPieces(pieces: Inline[], keyPrefix: string, opts?: InlineOpts) {
  return pieces.map((piece: Inline, idx: number) => {
    const key = `${keyPrefix}-${idx}`;
    switch (piece.kind) {
      case "code": {
        const m = piece.text.trim();
        if (METHOD_RE.test(m)) return <MethodBadge key={key} method={m} />;
        const ep = opts?.endpoint ? m.match(ENDPOINT_RE) : null;
        if (ep) {
          return (
            <span
              key={key}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "var(--s-2)",
                verticalAlign: "middle",
              }}
            >
              <MethodBadge method={ep[1]} big />
              <span style={{ fontFamily: "var(--ww-font-mono)" }}>{ep[2]}</span>
            </span>
          );
        }
        return (
          <code className="doc-code" key={key}>
            {piece.text}
          </code>
        );
      }
      case "strong":
        // 粗体可裹代码/链接,故渲染子节点而非纯文本。
        return (
          <strong key={key}>{renderPieces(piece.children, key, opts)}</strong>
        );
      case "link":
        return (
          <SiteA
            href={piece.href}
            key={key}
            // 站外链接新标签打开并切断 opener 引用。
            {...(piece.href.startsWith("http")
              ? { target: "_blank", rel: "noreferrer noopener" }
              : {})}
          >
            {piece.text}
          </SiteA>
        );
      default:
        return <span key={key}>{piece.text}</span>;
    }
  });
}

/** 卡内标题条 —— 主标 600 + 一句 muted 口径(「这是查库生成的,不是快照」)。 */
function CardBar({ title, note }: { title: string; note: string }) {
  return (
    <div className="card-bar" style={{ fontWeight: 600 }}>
      {title}
      <span className="muted" style={{ fontWeight: 400 }}>
        {note}
      </span>
    </div>
  );
}

/**
 * 文档里 ```status 围栏块的替身:按当前开关实时渲染。
 *
 * 排版是 KPI 分格卡而不是三列表:读者在这里只问一个问题 ——「我这把 key 现在
 * 收得到什么」,四个答案(核心端点 / strategies / bus[] / 存证链)彼此并列、
 * 没有主次,分格卡一眼四格,比一张要横向读的表快。原来的「你会看到」一列不
 * 丢,降成每格的副行。
 */
function LiveStatus({
  status,
  t,
  lang,
}: {
  status: ApiDocsStatus | null;
  t: T;
  lang: Lang;
}) {
  // 全页唯一一条琥珀口径条,只在这条降级路径上出现:不读它就会把「能力全集」
  // 当成「已对外开放的东西」—— 那是会改变读数的误读,所以留;下面 §8.3 那张
  // 对照表读不到时降级成中性空态,不再叠第二条琥珀。
  if (!status) {
    return (
      <div
        className="ds-callout ds-callout--warn"
        style={{ margin: "0 0 var(--s-4)" }}
      >
        {t(
          "当前开放状态读不到（数据库不可用）—— 下文是能力全集，此刻开着什么请联系运营者。",
        )}
      </div>
    );
  }
  const { strategies, busTypes, digestDay } = status;
  const on = busTypes.filter((b) => b.enabled);
  const off = busTypes.filter((b) => !b.enabled);
  return (
    <div
      className="ds-card"
      style={{ overflow: "hidden", margin: "0 0 var(--s-4)" }}
    >
      <CardBar
        title={t("你这把 key 现在实际收得到什么")}
        note={t("· 打开本页时查库生成 · 非手写快照")}
      />
      <section
        className="kpi"
        style={{
          border: 0,
          borderRadius: 0,
          boxShadow: "none",
          gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
        }}
      >
        <StatCard label={t("核心端点")}>
          <div className="kpi-value" style={{ color: "var(--ww-up)" }}>
            {t("运行中")}
          </div>
          {/* 「任何有效 key 都能拿到」是订阅范围的口径,不是这格的读数 ——
              它在正文 §4 里,这里只列名字。 */}
          <div className="kpi-sub">active · settled · record30d</div>
        </StatCard>
        <StatCard label="strategies">
          <div className="kpi-value">
            {strategies.length > 0
              ? t("{n} 档对外发布", { n: strategies.length })
              : t("无档位对外发布")}
          </div>
          <div className="kpi-sub">
            {strategies.length > 0
              ? strategies
                  .map((s) => (lang === "en" ? strategyEn(s.name) : s.name))
                  .join(" · ")
              : t("空结构 · 形状不变，不必判空")}
          </div>
        </StatCard>
        <StatCard label="bus[] sourceType">
          <div className="kpi-value">
            {on.length > 0 ? on.map((b) => b.type).join(" · ") : t("均未开启")}
          </div>
          <div className="kpi-sub">
            {off.length > 0
              ? t("{types} 未开启 —— 该类型不出现在数组里", {
                  types: off.map((b) => b.type).join(" · "),
                })
              : t("全部开启 —— bus[] 会出现全部 sourceType")}
          </div>
        </StatCard>
        <StatCard label={t("存证链最新一条")}>
          <div
            className="kpi-value"
            style={digestDay != null ? { color: "var(--ww-link)" } : undefined}
          >
            {digestDay ?? t("尚未生成")}
          </div>
          <div className="kpi-sub">
            {digestDay != null
              ? t("见 /api/record 的 digest")
              : t("需已发布信号 + 公开频道配置")}
          </div>
        </StatCard>
      </section>
    </div>
  );
}

/** 文档 §8.3 里 ```strategy_ids 围栏块的替身:本部署此刻真实的 id↔档名。 */
function LiveStrategyIds({
  status,
  t,
  lang,
}: {
  status: ApiDocsStatus | null;
  t: T;
  lang: Lang;
}) {
  // 读不到时用中性空态而不是第二条琥珀条 —— 库不可用这件事上面
  // LiveStatus 已经用琥珀说过一次,这里只给出路(去哪儿拿对照)。
  if (!status) {
    return (
      <div className="ds-empty" style={{ margin: "0 0 var(--s-4)" }}>
        {t("对照表读不到（数据库不可用）—— 认档用")}{" "}
        <code className="doc-code">code</code>
        {t("，或调")} <code className="doc-code">/api/record</code>
        {t("（公开）拿当下对照。")}
      </div>
    );
  }
  if (status.strategies.length === 0) {
    // 空态给出路:不是「表坏了」,是此刻确实没有档位放开推送。
    return (
      <div
        className="ds-card"
        style={{ overflow: "hidden", margin: "0 0 var(--s-4)" }}
      >
        <CardBar
          title={t("strategies[].id ↔ 档名")}
          note={t("· 打开本页时查库生成")}
        />
        <div className="ds-empty" style={{ border: 0, borderRadius: 0 }}>
          {t(
            "当前没有档位对外发布，故无对照；strategies 是空结构，形状不变，不必判空。",
          )}
        </div>
      </div>
    );
  }
  return (
    <div
      className="ds-card"
      style={{ overflow: "hidden", margin: "0 0 var(--s-4)" }}
    >
      <CardBar
        title={t("strategies[].id ↔ 档名")}
        note={t("· 打开本页时查库生成")}
      />
      <div
        className="ds-table-wrap"
        style={{
          border: 0,
          borderRadius: 0,
          boxShadow: "none",
          margin: 0,
        }}
      >
        <table className="ds-table">
          <thead>
            <tr>
              <th style={{ width: 120 }}>{t("本部署 id")}</th>
              <th style={{ width: 200 }}>{t("code · 认档用它")}</th>
              <th>{t("档位名")}</th>
            </tr>
          </thead>
          <tbody>
            {status.strategies.map((s) => (
              <tr key={s.id}>
                <td data-label={t("本部署 id")}>{s.id}</td>
                <td data-label="code">
                  {s.code ? (
                    <code className="doc-code">{s.code}</code>
                  ) : (
                    <span className="faint">{t("—（未登记）")}</span>
                  )}
                </td>
                <td className="cell-wrap" data-label={t("档位名")}>
                  {lang === "en" ? strategyEn(s.name) : s.name}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {/* 一行:只留会改变读数的两条(表只含已发布档 / id 是本部署私有)。
          「id 为什么会漂」那段推理没删,它就在下面 §8.3 的正文里。 */}
      <div className="note-strip">
        {t("只列已对外发布的档；左列 id ")}
        <strong>{t("只对本部署有效")}</strong>
        {t("，硬编码请用 code（为什么见 §8.3）。")}
      </div>
    </div>
  );
}

function Block({
  block,
  id,
  status,
  t,
  lang,
}: {
  block: DocBlock;
  id: string;
  status: ApiDocsStatus | null;
  t: T;
  lang: Lang;
}) {
  // ```status / ```strategy_ids 是占位符,不是代码 —— 换成实时表格。
  if (block.kind === "code" && block.lang === "status") {
    return <LiveStatus lang={lang} status={status} t={t} />;
  }
  if (block.kind === "code" && block.lang === "strategy_ids") {
    return <LiveStrategyIds lang={lang} status={status} t={t} />;
  }
  switch (block.kind) {
    case "heading": {
      // 文档自身的 H1 与页头的 24/600 页标题是同一句话的两个版本,并排出现就是
      // 两级同号标题 —— 设计稿的头区只允许一个标题。留下锚点,不留第二个标题。
      if (block.level === 1) {
        return (
          <span
            aria-hidden
            id={block.id}
            style={{ display: "block", scrollMarginTop: 80 }}
          />
        );
      }
      // 标题里的 `GET /api/x` 展开成端点头(徽章 + 路径),正文里的不展开 ——
      // 句子中间塞一颗 48px 徽章会把行高撑出台阶。
      // 二级标题(§1…§25)走字典:英文读者靠它们和左栏目录在中文正文里认路。
      // 锚点仍取中文原文生成的 id,两种语言下链接一致。
      const text = block.level === 2 ? t(block.text) : block.text;
      const inner = renderInline(text, id, { endpoint: true });
      if (block.level === 2) return <h2 id={block.id}>{inner}</h2>;
      if (block.level === 3) return <h3 id={block.id}>{inner}</h3>;
      return <h4 id={block.id}>{inner}</h4>;
    }
    case "paragraph":
      return <p>{renderInline(block.text, id)}</p>;
    case "code":
      // 代码面板 —— 全站唯一深色面。有语言标注时顶上加一条深色标签条
      // (设计稿的 cURL / Node / Python 页签行),横向滚动收进代码区,
      // 免得标签条跟着代码一起滑走。
      return block.lang ? (
        <pre className="doc-pre" style={{ padding: 0 }}>
          <span
            style={{
              display: "flex",
              alignItems: "center",
              gap: 2,
              padding: "8px 12px",
              borderBottom: "1px solid var(--ww-code-line)",
              fontSize: "var(--t-sm)",
            }}
          >
            <span
              style={{
                padding: "4px 10px",
                borderRadius: "var(--r-sm)",
                background: "var(--ww-code-tab)",
                // 深色面上的字色走令牌（--ww-text-on-dark，与 tip-pop / 代码面板
                // 同一档），不写死 #fff：面板配色只在 :root 那一处调。
                color: "var(--ww-text-on-dark)",
              }}
            >
              {langLabel(block.lang, block.code)}
            </span>
          </span>
          <span style={{ display: "block", padding: 14, overflowX: "auto" }}>
            <code>{block.code}</code>
          </span>
        </pre>
      ) : (
        <pre className="doc-pre">
          <code>{block.code}</code>
        </pre>
      );
    case "table":
      return (
        <div className="ds-table-wrap">
          <table className="ds-table">
            <thead>
              <tr>
                {block.head.map((cell, c) => (
                  <th key={`${id}-h${c}`}>
                    {renderInline(cell, `${id}-h${c}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, r) => (
                <tr key={`${id}-r${r}`}>
                  {row.map((cell, c) => (
                    // data-label 供窄屏堆叠卡显示列名(表头在 <640 被隐去)。
                    // 取表头原文去掉行内标记 —— 伪元素只吃纯字符串。
                    // col-block:窄屏堆叠卡默认是「标签 | 内容」的 flex 行,
                    // 文档格子里成句文字和行内代码会被拆成并排的 flex 项,
                    // 谁也折不了行,整页被撑到近 1000px 宽(N6 之前 390px
                    // 的手机上横向滚)。改成标签一行、内容一段照常折行。
                    <td
                      className="cell-wrap col-block"
                      data-label={plainLabel(block.head[c])}
                      key={`${id}-r${r}c${c}`}
                    >
                      {renderInline(cell, `${id}-r${r}c${c}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case "list": {
      const items = block.items.map((item, n) => (
        <li key={`${id}-i${n}`}>{renderInline(item, `${id}-i${n}`)}</li>
      ));
      return block.ordered ? <ol>{items}</ol> : <ul>{items}</ul>;
    }
    case "quote":
      return <blockquote>{renderInline(block.text, id)}</blockquote>;
    case "hr":
      return <hr />;
  }
}

const AUTH_LABEL: Record<"key" | "optional" | "public", string> = {
  key: "要 key",
  optional: "key 可选",
  public: "公开",
};

/**
 * 英文页顶上的概览:正文是中文,英文读者先在这里拿到接入要点和端点清单。
 * 只在英文下渲染,但文字仍以中文为源(字典取英文),和全站同一条纪律。
 * 端点表直接读 OPERATIONS / WEBHOOKS —— 与 openapi.json 同一份清单,
 * 新增端点不用回来改这里;用途一列缺译时字典测试会拦。
 */
function EnglishOverview({ t }: { t: T }) {
  return (
    <section
      className="ds-card"
      style={{ overflow: "hidden", margin: "0 0 var(--s-5)" }}
    >
      <CardBar title={t("英文读者先看这里")} note={t("· 下方完整参考是中文")} />
      <div style={{ padding: "var(--s-3) var(--s-4) 0" }}>
        <p>
          {t(
            "下方完整参考以中文写成（docs/api-access.md 是唯一的源）。字段名、路径、参数和 JSON 在两种语言下逐字相同；二级标题和左栏目录已译成英文，可以按它们跳到对应小节。",
          )}
        </p>
        <ul>
          <li>
            {t("鉴权：请求头")} <code className="doc-code">x-feed-token</code>{" "}
            {t("或")} <code className="doc-code">authorization: Bearer</code>
            {t("，key 以 wlk_ 开头。缺失、错误或已吊销回 401。")}
          </li>
          <li>
            {t(
              "Tier：realtime 实时，可挂 Webhook 推送；delayed 整个 feed 按当前时间往前平移一段（字段不删减）。",
            )}
          </li>
          <li>
            {t(
              "数据接口（/api/data/*）key 可带可不带：不带按免费档给，带了就必须有效。",
            )}
          </li>
          <li>
            {t(
              "要直接生成客户端，用页头的 OpenAPI 3.1 按钮：和下表是同一份清单。",
            )}
          </li>
        </ul>
      </div>
      <div
        className="ds-table-wrap"
        style={{ border: 0, borderRadius: 0, boxShadow: "none", margin: 0 }}
      >
        <table className="ds-table">
          <thead>
            <tr>
              <th>{t("端点")}</th>
              <th>{t("用途")}</th>
              <th style={{ width: 110 }}>{t("鉴权")}</th>
            </tr>
          </thead>
          <tbody>
            {OPERATIONS.map((op) => (
              <tr key={op.operationId}>
                <td className="col-block" data-label={t("端点")}>
                  <a
                    href={`#${op.anchor}`}
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "var(--s-2)",
                    }}
                  >
                    <MethodBadge
                      method={(op.method ?? "get").toUpperCase()}
                    />
                    <span
                      style={{
                        fontFamily: "var(--ww-font-mono)",
                        overflowWrap: "anywhere",
                      }}
                    >
                      {op.path}
                    </span>
                  </a>
                </td>
                <td className="cell-wrap col-block" data-label={t("用途")}>
                  {t(op.summary)}
                </td>
                <td data-label={t("鉴权")}>{t(AUTH_LABEL[op.auth])}</td>
              </tr>
            ))}
            {WEBHOOKS.map((w) => (
              <tr key={w.name}>
                <td className="col-block" data-label={t("端点")}>
                  <span
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "var(--s-2)",
                    }}
                  >
                    <MethodBadge method="POST" />
                    <span style={{ fontFamily: "var(--ww-font-mono)" }}>
                      {t("<你的端点>")}
                    </span>
                  </span>
                </td>
                <td className="cell-wrap col-block" data-label={t("用途")}>
                  {t(w.summary)}
                </td>
                <td data-label={t("鉴权")}>{t("HMAC 签名")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export default async function ApiDocsPage() {
  const lang = requestLang(
    (await cookies()).get(LANG_COOKIE)?.value,
    await headers(),
  );
  const t: T = (zh, params) => translate(DICT, lang, zh, params);
  let md: string;
  try {
    md = readFileSync(DOC_PATH, "utf8");
  } catch {
    // 容器里没带上 docs 时给出可操作的提示,而不是一个空白页。
    md = t(MISSING_DOC);
  }
  const blocks = parseMarkdownDoc(md);
  const toc = tocOf(blocks);
  const endpoints = endpointRail(blocks);
  // scroll-spy 观察的锚点 = 左栏两组之并集,**按文档顺序**给出(DocScrollSpy
  // 的「带内最靠前 / 最后一个滚过的」判定依赖这个顺序)。§5/§10/§14 同时在
  // 两组里,去重后只观察一次、两处一起亮。
  const linked = new Set([
    ...toc.map((t) => t.id),
    ...endpoints.map((e) => e.id),
  ]);
  const spyIds = blocks
    .flatMap((b) => (b.kind === "heading" && linked.has(b.id) ? [b.id] : []))
    .filter((id, i, all) => all.indexOf(id) === i);

  // 实时开放状态。查库失败不该让整份文档打不开 —— 文档的主体(字段契约)
  // 与库无关,降级成一条「状态读不到」的提示即可。
  let status: ApiDocsStatus | null = null;
  try {
    const db = openDb(process.env.DASH_DB ?? "data.sqlite");
    try {
      status = buildApiDocsStatus(db);
    } finally {
      db.close();
    }
  } catch (e) {
    console.error("[/api-docs] 读取开放状态失败:", e);
  }

  return (
    <main className="ds-main">
      {/* 页头 —— 一句话说清「这页是什么、给谁看」。原来那两句讲的是「正文由
          docs/api-access.md 渲染」「两处实时查库不是快照」—— 前者是维护者
          视角(理由留在本文件头的注释里),后者已经写在那两张卡的标题条上。
          原来的小标「API 参考手册 · 订阅方接入」与描述同义,删掉(2026-10-30)。
          基址是这页最常被复制的一行,收进灰底名称标签(不是状态色)。 */}
      <PageHead
        title={t("Signals API 接入文档")}
        desc={t(
          "持有 API key 的订阅方按本文接入：鉴权、tier、字段契约与失败语义。",
        )}
        actions={
          <>
            <span className="ds-tag">
              {t("基址 {base}", { base: siteBase() })}
            </span>
            {/* 机读版(第二轮 N5):拿去直接生成客户端;讲解仍以本页为准。 */}
            <a
              className="ds-btn ds-btn--sm"
              href="/api-docs/openapi.json"
              title={t("机读版接口描述,可直接生成客户端")}
            >
              OpenAPI 3.1
            </a>
          </>
        }
      />
      <div className="doc-layout">
        <nav
          className="ds-card doc-toc"
          aria-label={t("目录")}
          style={{
            background: "var(--ww-surface-muted)",
            padding: "var(--s-4) 0",
          }}
        >
          <div className="ds-label" style={{ padding: "0 12px var(--s-2)" }}>
            {t("章节")}
          </div>
          <ol>
            {toc.map((item) => (
              <li key={item.id}>
                {/* 目录项走纯文本:标题原文带反引号(§3 的 `realtime`、§5 的
                    `GET /api/signals`),裸着渲染就是一串 ` 字符。 */}
                <a href={`#${item.id}`} style={{ padding: "6px 12px" }}>
                  {plainLabel(t(item.text)) ?? t(item.text)}
                </a>
              </li>
            ))}
          </ol>
          {endpoints.length > 0 ? (
            <>
              <div
                className="ds-label"
                style={{ padding: "14px 12px var(--s-2)" }}
              >
                {t("端点")}
              </div>
              <ol>
                {endpoints.map((e) => (
                  <li key={`ep-${e.id}`}>
                    <a
                      href={`#${e.id}`}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: "var(--s-2)",
                        padding: "6px 12px",
                      }}
                    >
                      <MethodBadge method={e.method} />
                      <span
                        style={{
                          minWidth: 0,
                          lineHeight: "var(--lh-snug)",
                          overflowWrap: "anywhere",
                        }}
                      >
                        {t(e.label)}
                      </span>
                    </a>
                  </li>
                ))}
              </ol>
            </>
          ) : null}
          {/* 当前小节高亮 —— 只挂 aria-current,不渲染任何节点(见组件注释)。 */}
          <DocScrollSpy ids={spyIds} />
        </nav>
        <article className="ds-card doc-prose">
          {lang === "en" ? <EnglishOverview t={t} /> : null}
          {blocks.map((block, n) => (
            <Block
              block={block}
              id={`b${n}`}
              key={`b${n}`}
              lang={lang}
              status={status}
              t={t}
            />
          ))}
        </article>
      </div>
    </main>
  );
}

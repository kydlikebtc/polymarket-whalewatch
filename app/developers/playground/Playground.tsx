"use client";

import { SiteA } from "../../Link";
import { useEffect, useMemo, useState } from "react";
import {
  initialValues,
  missingPath,
  requestPath,
  snippets,
  type PlayOp,
  type PlayParam,
  type PlaySamples,
  type PlayValues,
} from "../../../lib/openapi/playground";
import { useLang } from "../../i18n";
import { copyToClipboard, Segmented, Tag } from "../../ui";

// API 试用台（Z11）：选一个端点，填参数，发同源请求，看状态码、耗时、几个关键响应头和排好版的 JSON；下面跟着
// 表单实时生成 curl / TypeScript / Python 三段代码。key 只放在这个组件的状态里：不进 localStorage、不进地址栏，
// 刷新就没了；代码里的 key 写成环境变量，不印用户填的值。表单描述和代码生成在 lib/openapi/playground.ts。

type Lang3 = "curl" | "ts" | "py";

interface PlayResult {
  status: number;
  ms: number;
  headers: [string, string][];
  text: string;
  truncated: boolean;
}

// vary 不列：next start 会在前面加上它自己的几项，读起来像接口的口径。
const SHOWN_HEADERS = ["content-type", "cache-control", "etag", "retry-after"];
/** 响应正文最多显示多少字（再长的截断，写明总长）。 */
const MAX_SHOW = 60_000;

const TAG_LABEL: Record<string, string> = {
  data: "数据接口",
  signals: "信号",
  lookups: "按需查询",
  readings: "读物",
  stream: "实时流",
  orders: "合单",
  public: "公开",
};
const TAG_ORDER = [
  "data",
  "signals",
  "lookups",
  "readings",
  "orders",
  "stream",
  "public",
];

const AUTH_LABEL: Record<PlayOp["auth"], string> = {
  key: "要 API key",
  optional: "key 可带可不带",
  public: "公开，不用 key",
};

function statusVariant(status: number): "up" | "warn" | "down" {
  if (status >= 200 && status < 300) return "up";
  if (status >= 500) return "down";
  return "warn";
}

function ParamControl({
  p,
  value,
  onChange,
  id,
}: {
  p: PlayParam;
  value: string;
  onChange: (v: string) => void;
  id: string;
}) {
  const { t } = useLang();
  if (p.kind === "enum") {
    return (
      <select
        id={id}
        className="ds-input"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="">
          {p.dflt != null ? t("不填（默认 {v}）", { v: p.dflt }) : t("不填")}
        </option>
        {p.options.map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </select>
    );
  }
  const numeric = p.kind === "integer" || p.kind === "number";
  return (
    <input
      id={id}
      className="ds-input ds-input--mono"
      value={value}
      inputMode={
        numeric ? (p.kind === "integer" ? "numeric" : "decimal") : undefined
      }
      spellCheck={false}
      autoComplete="off"
      placeholder={
        p.in === "path"
          ? t("必填")
          : p.dflt != null
            ? t("不填（默认 {v}）", { v: p.dflt })
            : t("不填")
      }
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

function paramHint(p: PlayParam, t: ReturnType<typeof useLang>["t"]): string {
  const parts: string[] = [];
  if (p.kind === "integer") parts.push(t("整数"));
  if (p.kind === "number") parts.push(t("数"));
  if (p.min != null && p.max != null) parts.push(`${p.min}–${p.max}`);
  else if (p.min != null) parts.push(`≥ ${p.min}`);
  else if (p.max != null) parts.push(`≤ ${p.max}`);
  return parts.join(" · ");
}

export function Playground({
  ops,
  samples,
  origin,
}: {
  ops: PlayOp[];
  samples: PlaySamples;
  origin: string;
}) {
  const { t, lang } = useLang();
  const [opId, setOpId] = useState(
    () => (ops.find((o) => o.id === "getDataMarkets") ?? ops[0]).id,
  );
  const [valuesById, setValuesById] = useState<Record<string, PlayValues>>({});
  const [bodyById, setBodyById] = useState<Record<string, string>>({});
  const [key, setKey] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [codeLang, setCodeLang] = useState<Lang3>("curl");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<PlayResult | null>(null);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);

  // 地址栏的 #operationId 选中那个端点（只放端点，不放 key 和参数）。
  useEffect(() => {
    const pick = () => {
      const id = decodeURIComponent(window.location.hash.slice(1));
      if (ops.some((o) => o.id === id)) setOpId(id);
    };
    pick();
    window.addEventListener("hashchange", pick);
    return () => window.removeEventListener("hashchange", pick);
  }, [ops]);

  const op = ops.find((o) => o.id === opId) ?? ops[0];
  const values = valuesById[op.id] ?? initialValues(op, samples);
  const body = bodyById[op.id] ?? op.example ?? "";
  const missing = missingPath(op, values);
  const code = useMemo(
    () => snippets(op, values, origin, body),
    [op, values, origin, body],
  );

  const groups = useMemo(
    () =>
      TAG_ORDER.map((tag) => ({
        tag,
        items: ops.filter((o) => o.tag === tag),
      })).filter((g) => g.items.length > 0),
    [ops],
  );

  function choose(id: string) {
    setOpId(id);
    setResult(null);
    setError("");
    window.history.replaceState(null, "", `#${encodeURIComponent(id)}`);
  }

  function setValue(name: string, v: string) {
    setValuesById((all) => ({ ...all, [op.id]: { ...values, [name]: v } }));
  }

  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (busy || missing.length || op.body === "sse") return;
    setBusy(true);
    setError("");
    setResult(null);
    const headers: Record<string, string> = {};
    if (key.trim()) headers["x-feed-token"] = key.trim();
    if (op.method === "POST") headers["content-type"] = "application/json";
    const started = performance.now();
    try {
      const res = await fetch(requestPath(op, values), {
        method: op.method,
        headers,
        body: op.method === "POST" ? body : undefined,
        cache: "no-store",
        credentials: "omit",
      });
      const text = await res.text();
      const ms = Math.round(performance.now() - started);
      let shown = text;
      if ((res.headers.get("content-type") ?? "").includes("json")) {
        try {
          shown = JSON.stringify(JSON.parse(text), null, 2);
        } catch {
          shown = text;
        }
      }
      setResult({
        status: res.status,
        ms,
        headers: SHOWN_HEADERS.flatMap((h) => {
          const v = res.headers.get(h);
          return v == null ? [] : [[h, v] as [string, string]];
        }),
        text: shown.length > MAX_SHOW ? shown.slice(0, MAX_SHOW) : shown,
        truncated: shown.length > MAX_SHOW,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  const current = code[codeLang];
  return (
    <>
      <section className="ds-card dev-card dev-play">
        <div className="dev-play__top">
          <label className="dev-play__field">
            <span className="ds-label">{t("要试的端点")}</span>
            <select
              className="ds-input"
              value={op.id}
              onChange={(e) => choose(e.target.value)}
            >
              {groups.map((g) => (
                <optgroup key={g.tag} label={t(TAG_LABEL[g.tag] ?? g.tag)}>
                  {g.items.map((o) => (
                    <option key={o.id} value={o.id}>
                      {`${o.method} ${o.path}`}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </label>
          <label className="dev-play__field">
            <span className="ds-label">API key</span>
            <span className="dev-play__key">
              <input
                className="ds-input ds-input--mono"
                type={showKey ? "text" : "password"}
                value={key}
                autoComplete="off"
                spellCheck={false}
                placeholder={t("不填按免费档或公开端点")}
                onChange={(e) => setKey(e.target.value)}
              />
              <button
                type="button"
                className="ds-btn ds-btn--sm"
                aria-pressed={showKey}
                onClick={() => setShowKey((v) => !v)}
              >
                {showKey ? t("隐藏") : t("显示")}
              </button>
            </span>
          </label>
        </div>
        <p className="ds-hint">
          {t(
            "key 只在这个标签页的内存里：不存进浏览器、不进地址栏，刷新页面就没了。请求从这个页面直接发到本站，不经过别处。",
          )}
        </p>
      </section>

      <section className="ds-card dev-card">
        <div className="dev-play__head">
          <Tag variant="brand">{op.method}</Tag>
          <code className="doc-code dev-play__path">{op.path}</code>
          <Tag>{t(AUTH_LABEL[op.auth])}</Tag>
          <SiteA href={`/api-docs#${op.anchor}`}>{t("看文档")}</SiteA>
        </div>
        <p className="dev-play__summary">{op.summary}</p>
        <form className="dev-play__form" onSubmit={send}>
          {op.params.length === 0 && op.method === "GET" ? (
            <p className="ds-hint">{t("这个端点没有参数。")}</p>
          ) : null}
          {op.params.map((p) => {
            const id = `pg-${op.id}-${p.name}`;
            const hint = paramHint(p, t);
            return (
              <div key={p.name} className="dev-play__param">
                <label htmlFor={id} className="dev-play__name">
                  <code>{p.name}</code>
                  <span className="ds-hint">
                    {p.in === "path" ? t("路径") : t("查询")}
                    {hint ? ` · ${hint}` : ""}
                  </span>
                </label>
                <ParamControl
                  p={p}
                  id={id}
                  value={values[p.name] ?? ""}
                  onChange={(v) => setValue(p.name, v)}
                />
                {lang === "zh" ? (
                  <p className="ds-hint dev-play__desc">{p.description}</p>
                ) : null}
              </div>
            );
          })}
          {op.method === "POST" ? (
            <div className="dev-play__param">
              <label htmlFor={`pg-${op.id}-body`} className="dev-play__name">
                <span>{t("请求体（JSON）")}</span>
              </label>
              <textarea
                id={`pg-${op.id}-body`}
                className="ds-input ds-input--mono dev-play__body"
                rows={6}
                spellCheck={false}
                value={body}
                onChange={(e) =>
                  setBodyById((all) => ({ ...all, [op.id]: e.target.value }))
                }
              />
            </div>
          ) : null}
          <div className="dev-play__actions">
            <button
              type="submit"
              className="ds-btn ds-btn--primary"
              disabled={busy || missing.length > 0 || op.body === "sse"}
            >
              {busy ? t("发送中…") : t("发送")}
            </button>
            {op.body === "sse" ? (
              <span className="ds-hint">
                {t(
                  "实时流是一直开着的长连接，这里不发：用下面的 curl -N 或代码里的写法接。",
                )}
              </span>
            ) : missing.length ? (
              <span className="ds-hint">
                {t("先填路径参数：{names}", { names: missing.join(", ") })}
              </span>
            ) : op.auth === "key" && !key.trim() ? (
              <span className="ds-hint">
                {t("这个端点要 key：不填会被拒绝（401 或 403）。")}
              </span>
            ) : null}
          </div>
        </form>
      </section>

      <section className="ds-card dev-card" aria-live="polite">
        <h2>{t("响应")}</h2>
        {error ? (
          <p className="ds-hint">{t("请求没发出去：{e}", { e: error })}</p>
        ) : result ? (
          <>
            <div className="dev-play__status">
              <Tag variant={statusVariant(result.status)}>
                HTTP {result.status}
              </Tag>
              <span>{t("{ms} 毫秒", { ms: result.ms })}</span>
            </div>
            {result.headers.length ? (
              <dl className="dev-play__headers">
                {result.headers.map(([h, v]) => (
                  <div key={h}>
                    <dt>{h}</dt>
                    <dd>{v}</dd>
                  </div>
                ))}
              </dl>
            ) : null}
            <pre className="dev-pre dev-play__out">
              <code>{result.text || t("（空）")}</code>
            </pre>
            {result.truncated ? (
              <p className="ds-hint">
                {t("太长了，只显示前 {n} 个字；完整的用代码取。", {
                  n: MAX_SHOW.toLocaleString(),
                })}
              </p>
            ) : null}
          </>
        ) : (
          <p className="ds-hint">{t("还没发请求。")}</p>
        )}
      </section>

      <section className="ds-card dev-card">
        <h2>{t("代码")}</h2>
        <div className="dev-play__codebar">
          <Segmented<Lang3>
            ariaLabel={t("代码语言")}
            value={codeLang}
            onChange={setCodeLang}
            options={[
              { value: "curl", label: "curl" },
              { value: "ts", label: "TypeScript" },
              { value: "py", label: "Python" },
            ]}
          />
          <button
            type="button"
            className="ds-btn ds-btn--sm"
            onClick={() =>
              void copyToClipboard(current).then((ok) => {
                if (!ok) return;
                setCopied(true);
                setTimeout(() => setCopied(false), 1200);
              })
            }
          >
            {copied ? t("已复制") : t("复制")}
          </button>
        </div>
        <pre className="dev-pre">
          <code>{current}</code>
        </pre>
        <p className="ds-hint">
          {codeLang === "ts"
            ? t(
                "Node 18 以上自带 fetch，存成 .mjs 或在 ESM 里跑（用到顶层 await）。",
              )
            : codeLang === "py"
              ? t("要先装 requests：pip install requests。")
              : t("把 key 放进环境变量 WHALEWATCH_API_KEY 再跑。")}
          {lang === "en" ? " " : ""}
          {t(
            "代码里的 key 一律写成环境变量 WHALEWATCH_API_KEY，不会印出你在上面填的 key。",
          )}
        </p>
      </section>
    </>
  );
}

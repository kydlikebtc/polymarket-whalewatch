"use client";

import Link from "../Link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import type { IndexDetail, IndexSummary } from "../../lib/indexBoard";
import { INDEX_BY_ID, type IndexDef } from "../../lib/indexLabels";
import { LevelChart } from "../charts/LevelChart";
import { Sparkline } from "../charts/Sparkline";
import { EmbedSnippet } from "../EmbedSnippet";
import { Panel, PanelEmpty } from "../home/Panel";
import { useLang } from "../i18n";
import { CaveatChip, CopyButton, PageHead, Segmented } from "../ui";
import {
  changeTone,
  indexChangeText,
  indexChartModel,
  indexCitation,
  indexValueText,
  scopeName,
  type IndexChartRange,
} from "./indexView";

// 指数页（Y27，T17）：/indices 总览、/indices/[id] 详情。服务端读好 index_daily（lib/indexBoard.ts）
// 传进来，这里只排版。指数的名字和口径中英文各一份写在 lib/indexLabels.ts，按语言挑；其余字走字典
// （lib/i18n/dict/indices.ts）。值的写法和嵌入卡同一份（./indexView.ts）。

type T = (zh: string, params?: Record<string, string | number>) => string;

const nameOf = (def: IndexDef, lang: string) =>
  lang === "en" ? def.nameEn : def.name;
const methodOf = (def: IndexDef, lang: string) =>
  lang === "en" ? def.methodEn : def.method;
const freezeAt = (def: IndexDef) =>
  `${String(Math.floor(def.freezeAtMin / 60)).padStart(2, "0")}:${String(def.freezeAtMin % 60).padStart(2, "0")}`;

function RulesChip() {
  const { t } = useLang();
  return (
    <CaveatChip label={t("口径")}>
      <ul style={{ margin: 0, paddingLeft: "1.2em" }}>
        <li>
          {t(
            "每个指数一天一个值（按 UTC 日），第二天固定时刻定稿一次，定稿后不再改写。改口径时另起一个版本，旧版本停更保留。",
          )}
        </li>
        <li>
          {t(
            "某一天没有值，是那一天没读全或者没有数，不是 0；图上那一天断开。",
          )}
        </li>
        <li>
          {t(
            "全部只读本站自己记下的数，不是信号，也不是买卖建议。数据按 CC BY 4.0 公开，引用请署名 WhaleWatch 并附链接。",
          )}
        </li>
      </ul>
    </CaveatChip>
  );
}

function useOrigin(): string {
  const [origin, setOrigin] = useState("");
  useEffect(() => setOrigin(window.location.origin), []);
  return origin;
}

// ---------------------------------------------------------------- 总览

export function IndicesOverview({ summaries }: { summaries: IndexSummary[] }) {
  const { t, lang } = useLang();
  return (
    <main className="ds-main">
      <PageHead
        title={t("每日指数")}
        aside={<RulesChip />}
        desc={t(
          "每天定稿一次、定稿后不再改写的几个读数：有固定的口径、永久的链接，可以看图、嵌入、下载、用接口取数。",
        )}
      />
      <section className="kpi kpi--flex" aria-label={t("每日指数")}>
        {summaries.map((s) => {
          const def = INDEX_BY_ID.get(s.id);
          if (!def) return null;
          const style = { unit: def.unit, signed: def.signed };
          const change = indexChangeText(
            def.unit,
            s.latest?.value ?? null,
            s.prev,
          );
          return (
            <div key={s.id} className="kpi-card kpi-card--spark">
              <div className="ds-label">
                <Link href={`/indices/${def.slug}`}>{nameOf(def, lang)}</Link>
                {def.lowerBound ? ` · ${t("下限")}` : ""}
              </div>
              <div className="kpi-value num">
                {indexValueText(style, s.latest?.value ?? null)}
              </div>
              <div className="kpi-sub">
                {s.latest ? (
                  <>
                    {s.latest.day}
                    {change ? (
                      <>
                        {" · "}
                        <span
                          className={`num ${changeTone(s.latest.value, s.prev)}`}
                        >
                          {change}
                        </span>
                      </>
                    ) : null}
                  </>
                ) : (
                  t("还没有定稿的值")
                )}
              </div>
              <div className="kpi-spark">
                <Sparkline
                  points={s.spark.some((v) => v != null) ? s.spark : null}
                  label={t("近 30 天")}
                />
              </div>
            </div>
          );
        })}
      </section>
      {summaries.map((s) => {
        const def = INDEX_BY_ID.get(s.id);
        if (!def) return null;
        return (
          <section key={s.id} className="ds-card index-method">
            <h2 className="index-h2">
              <Link href={`/indices/${def.slug}`}>{nameOf(def, lang)}</Link>{" "}
              <span className="muted">v{def.version}</span>
            </h2>
            <p style={{ margin: "0 0 6px" }}>{methodOf(def, lang)}</p>
            <div className="ds-hint">
              {t("每天 UTC {at} 定稿前一天", { at: freezeAt(def) })}
              {" · "}
              {s.firstDay
                ? t("{n} 天有值，从 {first} 起", {
                    n: s.rows,
                    first: s.firstDay,
                  })
                : t("还没有定稿的值")}
              {" · "}
              <Link href={`/indices/${def.slug}`}>{t("看走势和分项 →")}</Link>
            </div>
          </section>
        );
      })}
      <p className="ds-hint" style={{ marginTop: 12 }}>
        {t(
          "数据按 CC BY 4.0 公开：每个指数的页面上有 CSV 下载、嵌入代码和接口示例。",
        )}
      </p>
    </main>
  );
}

// ---------------------------------------------------------------- 详情

function rangeLabel(r: IndexChartRange, t: T): string {
  if (r === "30d") return t("近 30 天");
  if (r === "90d") return t("近 90 天");
  return t("全部");
}

const shortDay = (day: string) => day.slice(5);

export function IndexDetailView({ detail }: { detail: IndexDetail }) {
  const { t, lang, localPath } = useLang();
  const router = useRouter();
  const origin = useOrigin();
  const def = INDEX_BY_ID.get(detail.id)!;
  const style = { unit: def.unit, signed: def.signed };
  const compact = { ...style, compact: true };
  const [range, setRange] = useState<IndexChartRange>("90d");
  const model = useMemo(
    () => indexChartModel(detail.points, range),
    [detail.points, range],
  );
  const site = t("全站");
  const scopeQuery =
    detail.scope === "site"
      ? ""
      : `category=${encodeURIComponent(scopeName(detail.scope, ""))}`;
  const embedPath = `/embed/index/${def.slug}${scopeQuery ? `?${scopeQuery}` : ""}`;
  const csvPath = `/api/dataset/index/${def.slug}.csv`;
  const apiPath = `/api/data/index/${def.slug}${scopeQuery ? `?${scopeQuery}` : ""}`;
  const change = indexChangeText(
    def.unit,
    detail.latest?.value ?? null,
    detail.prev,
  );
  const name = nameOf(def, lang);
  const today = new Date().toISOString().slice(0, 10);
  const curl = origin ? `curl "${origin}${apiPath}"` : "";
  const citation = origin ? indexCitation(def, origin, today) : "";
  const days = detail.points.filter((p) => p.value != null).length;

  return (
    <main className="ds-main">
      <PageHead
        crumb={<Link href="/indices">{t("每日指数")}</Link>}
        title={name}
        aside={<RulesChip />}
        desc={methodOf(def, lang)}
      />
      {def.byCategory && detail.scopes.length > 1 ? (
        <label
          className="ds-hint"
          style={{ display: "block", margin: "0 0 10px" }}
        >
          {t("范围")}{" "}
          <select
            className="ds-input"
            value={detail.scope}
            onChange={(e) => {
              const v = e.target.value;
              router.push(
                localPath(
                  v === "site"
                    ? `/indices/${def.slug}`
                    : `/indices/${def.slug}?category=${encodeURIComponent(scopeName(v, ""))}`,
                ),
              );
            }}
          >
            {detail.scopes.map((s) => (
              <option key={s} value={s}>
                {scopeName(s, site)}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <section className="kpi" aria-label={name}>
        <div className="kpi-card">
          <div className="ds-label">
            {detail.latest
              ? t("最近一天（{day}）", { day: detail.latest.day })
              : t("最近一天")}
          </div>
          <div className="kpi-value num">
            {indexValueText(style, detail.latest?.value ?? null)}
          </div>
          <div className="kpi-sub">
            {def.lowerBound ? t("下限") : scopeName(detail.scope, site)}
          </div>
        </div>
        <div className="kpi-card">
          <div className="ds-label">{t("比前一天")}</div>
          <div
            className={`kpi-value num ${changeTone(detail.latest?.value ?? null, detail.prev)}`}
          >
            {change ?? "—"}
          </div>
          <div className="kpi-sub">{change ? "" : t("前一天没有值")}</div>
        </div>
        <div className="kpi-card">
          <div className="ds-label">{t("定稿到")}</div>
          <div className="kpi-value num">{detail.frozenThrough ?? "—"}</div>
          <div className="kpi-sub">
            {t("每天 UTC {at} 定稿前一天", { at: freezeAt(def) })}
          </div>
        </div>
        <div className="kpi-card">
          <div className="ds-label">{t("有值的天数")}</div>
          <div className="kpi-value num">{days}</div>
          <div className="kpi-sub">
            {detail.points[0]
              ? t("从 {first} 起", { first: detail.points[0].day })
              : t("还没有定稿的值")}
          </div>
        </div>
      </section>

      <Panel
        className="index-panel"
        title={t("走势")}
        tools={
          <Segmented
            options={(["30d", "90d", "all"] as const).map((r) => ({
              value: r,
              label: rangeLabel(r, t),
            }))}
            value={range}
            onChange={setRange}
            ariaLabel={t("区间")}
          />
        }
        note={t(
          "一天一个点（UTC 日），下面的柱是和前一天的差；断开的地方是那一天没有值，不是 0。",
        )}
      >
        {model && model.last ? (
          <LevelChart
            from={model.from}
            to={model.to}
            line={model.line}
            periods={model.periods}
            ariaLabel={t("{title}，{range}：{change}。用左右方向键逐段查看。", {
              title: name,
              range: rangeLabel(range, t),
              change:
                model.first && model.last
                  ? `${indexValueText(style, model.first.value)} → ${indexValueText(style, model.last.value)}`
                  : "—",
            })}
            barLabel={t("比前一天")}
            axis={(v) => indexValueText(compact, v)}
            barAxis={(v) =>
              def.unit === "share"
                ? `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v * 100).toFixed(1)}pp`
                : def.unit === "usd"
                  ? indexValueText({ ...compact, signed: true }, v)
                  : `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(Math.round(v))}`
            }
            tickSteps={[1, 2, 3, 5, 7, 14, 30, 60, 91]}
            tickLabel={(i) => shortDay(model.periods[i].day)}
            tip={(i) => {
              const p = model.periods[i];
              const d = indexChangeText(
                def.unit,
                p.value,
                p.change == null || p.value == null ? null : p.value - p.change,
              );
              return (
                <>
                  <div>{p.day} (UTC)</div>
                  <div className="num">
                    {p.value == null
                      ? t("这一天没有值")
                      : indexValueText(style, p.value)}
                    {d ? ` · ${d}` : ""}
                  </div>
                </>
              );
            }}
          />
        ) : (
          <PanelEmpty>{t("这个区间里还没有定稿的值。")}</PanelEmpty>
        )}
      </Panel>

      <Panel
        className="index-panel"
        title={t("分项（{day}）", { day: detail.latest?.day ?? "—" })}
        note={
          def.lowerBound
            ? t(
                "只数得到每个市场前 100 名持有人、只算读得到成本的人，所以是下限。",
              )
            : undefined
        }
      >
        {detail.latest?.parts ? (
          <dl className="index-parts index-pad">
            {def.parts
              .filter((p) => typeof detail.latest!.parts![p.key] === "number")
              .map((p) => {
                const v = detail.latest!.parts![p.key] as number;
                return (
                  <div key={p.key}>
                    <dt>{lang === "en" ? p.en : p.zh}</dt>
                    <dd className="num">
                      {p.kind === "usd"
                        ? indexValueText({ unit: "usd" }, v)
                        : v.toLocaleString("en-US")}
                    </dd>
                  </div>
                );
              })}
          </dl>
        ) : (
          <PanelEmpty>{t("还没有定稿的值")}</PanelEmpty>
        )}
      </Panel>

      <Panel className="index-panel" title={t("取数和引用")}>
        <div className="index-pad">
          <div className="ds-hint" style={{ marginBottom: 8 }}>
            {t(
              "版本 v{v}：口径改了就另起一个版本，这个地址指向新版本，旧版本的值留着不动。数据按 CC BY 4.0 公开，引用请署名 WhaleWatch 并附这一页的链接。",
              { v: def.version },
            )}
          </div>
          <p style={{ margin: "0 0 8px" }}>
            <a href={csvPath} download>
              {t("下载 CSV（全部定稿行）")}
            </a>
            {" · "}
            <Link href="/api-docs#get-apidataindexid">{t("接口文档")}</Link>
          </p>
          {curl ? (
            <div className="embed-snippet">
              <code>{curl}</code>
              <CopyButton text={curl} />
            </div>
          ) : null}
          <div className="ds-hint" style={{ margin: "6px 0 8px" }}>
            {t(
              "不带 key 给最近 7 天，付费会员的 key 给 90 天，开发者 key 给全部；没有值的天是 null。",
            )}
          </div>
          {citation ? (
            <div className="embed-snippet">
              <code>{citation}</code>
              <CopyButton text={citation} />
            </div>
          ) : null}
        </div>
      </Panel>

      <EmbedSnippet
        path={embedPath}
        title={`WhaleWatch · ${def.nameEn}`}
        summary={t("把这张图嵌到别的网站")}
        width={560}
        height={300}
        hint={t(
          "60 秒缓存 · 不带脚本 · 自带署名回链 · 地址后加 ?theme=dark 是深色版；?range=30d、90d、all 换区间（两个一起用就拿 & 连起来）",
        )}
      />
    </main>
  );
}

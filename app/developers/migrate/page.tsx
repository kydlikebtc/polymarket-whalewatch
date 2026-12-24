import type { Metadata } from "next";
import Link from "../../Link";
import {
  NANSEN_PREFIX,
  NANSEN_READ_ON,
  NANSEN_RETIRED_ON,
  NANSEN_ROWS,
  NANSEN_SOURCE_TITLE,
  NANSEN_SOURCE_URL,
  type MigrationStatus,
} from "../../../lib/nansenMigration";
import { OPERATIONS } from "../../../lib/openapi/operations";
import { PageHead } from "../../ui";
import { DevNav, devLang } from "../shared";
import { langMetadata } from "../../langMeta";

// 从 Nansen 迁移(Y30,T26):Nansen 2026-12-04 下线的 12 个预测市场接口,逐个对照本站最接近的接口。
// 表在 lib/nansenMigration.ts;链接指向 /api-docs 里那个端点的小节(锚点取契约路径表,不手写)。
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return langMetadata({
    title: "Migrating from Nansen — 从 Nansen 迁移",
    description:
      "Nansen's 12 retired prediction-market endpoints, one by one, next to the closest WhaleWatch endpoint, or a plain none. Nansen 下线的 12 个预测市场接口逐个对照。",
    alternates: { canonical: "/developers/migrate" },
  });
}

const STATUS_LABEL: Record<MigrationStatus, string> = {
  same: "有",
  partial: "部分",
  none: "没有",
};

function anchorFor(method: string, path: string): string | null {
  const op = OPERATIONS.find(
    (o) => o.path === path && (o.method ?? "get") === method,
  );
  return op ? op.anchor : null;
}

export default async function Page() {
  const { t } = await devLang();
  const counts = { same: 0, partial: 0, none: 0 };
  for (const r of NANSEN_ROWS) counts[r.status] += 1;
  return (
    <main className="ds-main dev-page">
      <PageHead
        title={t("从 Nansen 迁移")}
        desc={t(
          "Nansen 在 {date} 下线了 {n} 个预测市场接口，它自己写明没有替代接口。下面逐个对照本站最接近的接口；没有等价的照实写没有。",
          { date: NANSEN_RETIRED_ON, n: NANSEN_ROWS.length },
        )}
      />
      <DevNav t={t} active="/developers/migrate" />
      <section className="ds-card dev-card">
        <p className="ds-hint">
          {t("清单来自 Nansen 自己的更新日志：")}{" "}
          <a href={NANSEN_SOURCE_URL} rel="noopener noreferrer" target="_blank">
            {NANSEN_SOURCE_TITLE}
          </a>
          {t("（{date} 读）。接口都是 POST，路径前缀 {prefix}。", {
            date: NANSEN_READ_ON,
            prefix: NANSEN_PREFIX,
          })}
        </p>
        <p className="ds-hint">
          {t("有 {a} 个，部分 {b} 个，没有 {c} 个。", {
            a: counts.same,
            b: counts.partial,
            c: counts.none,
          })}{" "}
          {t(
            "本站的接口和 Nansen 的不是一一对应的：字段、口径和计费都不同，接之前看完整文档里那一节。",
          )}
        </p>
        <div className="dev-table-wrap">
          <table className="dev-price-table dev-migrate-table">
            <thead>
              <tr>
                <th scope="col">{t("Nansen 接口")}</th>
                <th scope="col">{t("本站有没有")}</th>
                <th scope="col">{t("本站接口")}</th>
                <th scope="col">{t("对照说明")}</th>
              </tr>
            </thead>
            <tbody>
              {NANSEN_ROWS.map((r) => {
                const anchor = r.ours
                  ? anchorFor(r.ours.method, r.ours.path)
                  : null;
                return (
                  <tr key={r.nansenPath}>
                    <th scope="row">
                      <code className="doc-code">{r.nansenPath}</code>
                      <div className="ds-hint">{r.nansenTool}</div>
                    </th>
                    <td>
                      <span
                        className={`ds-tag${r.status === "same" ? " ds-tag--brand" : ""}`}
                      >
                        {t(STATUS_LABEL[r.status])}
                      </span>
                    </td>
                    <td>
                      {r.ours && anchor ? (
                        <Link href={`/api-docs#${anchor}`}>
                          <code className="doc-code">
                            {r.ours.method.toUpperCase()} {r.ours.path}
                          </code>
                        </Link>
                      ) : (
                        t("没有")
                      )}
                    </td>
                    <td>{t(r.note)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
      <section className="ds-card dev-card">
        <h2>{t("换过来要改什么")}</h2>
        <ul className="dev-notes">
          <li>
            {t(
              "鉴权：每个请求带请求头 x-feed-token（或 Authorization: Bearer），key 在价格页挑套餐后拿到。",
            )}
          </li>
          <li>
            {t(
              "方法：除了批量钱包情报是 POST，其余都是 GET，参数在路径和查询串里。",
            )}
          </li>
          <li>
            {t(
              "MCP：Nansen 的 prediction_market_* 工具已经撤了；本站的 MCP server（npm 包 whalewatch-mcp）读的是上表同一批接口。",
            )}
          </li>
        </ul>
        <p>
          <Link href="/developers/pricing">{t("看价格")}</Link>
          {" · "}
          <Link href="/api-docs">{t("完整文档")}</Link>
        </p>
      </section>
    </main>
  );
}

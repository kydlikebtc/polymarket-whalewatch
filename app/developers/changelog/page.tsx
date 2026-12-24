import type { Metadata } from "next";
import { PageHead } from "../../ui";
import {
  changelogEntries,
  DevNav,
  devLang,
  InlineMd,
  readRepoFile,
} from "../shared";
import { langMetadata } from "../../langMeta";

// API 更新日志(Y30,T23):直接读 docs/api-access.md §16「变更记录」,不另写一份 —— 两份必然漂移。
// 正文是中文(和接口文档同一份);英文页只把页头和说明翻过来。
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return langMetadata({
    title: "API changelog — API 更新日志",
    description:
      "Every change to the WhaleWatch API, newest first, read straight from the API reference's change record. 接口的每一次改动，新的在前。",
    alternates: { canonical: "/developers/changelog" },
  });
}

export default async function Page() {
  const { t, lang } = await devLang();
  const md = readRepoFile("docs", "api-access.md");
  const entries = md ? changelogEntries(md) : [];
  return (
    <main className="ds-main dev-page">
      <PageHead
        title={t("API 更新日志")}
        desc={t(
          "接口的每一次改动，新的在前。和完整文档的第 16 节是同一份。只加不改的改动写 additive；改了已有字段的会写明。",
        )}
      />
      <DevNav t={t} active="/developers/changelog" />
      {lang === "en" ? (
        <p className="ds-callout">{t("条目原文是中文，和接口文档同一份。")}</p>
      ) : null}
      <div className="ds-card dev-card">
        {entries.length === 0 ? (
          <p className="ds-empty">{t("读不到变更记录")}</p>
        ) : (
          <ol className="dev-changelog">
            {entries.map((e, i) => (
              <li key={i}>
                <div className="dev-changelog__date">{e.date}</div>
                <div className="doc-prose">
                  <InlineMd text={e.body} />
                </div>
              </li>
            ))}
          </ol>
        )}
      </div>
    </main>
  );
}

"use client";

import { useLang } from "./i18n";

// 全站页脚：源代码链接、许可证和正在运行的版本（2026-12-23）。
//
// 主程序是 AGPL-3.0：把它开成网站给别人用，要让用的人能拿到正在运行的这个版本的源码。链接和版本由根布局
// 在服务端算好传进来（lib/siteDefaults.ts），改过代码的部署用 SOURCE_CODE_URL 换成自己的仓库。

export function SiteFooter({
  sourceUrl,
  version,
  commit,
}: {
  sourceUrl: string;
  version: string;
  commit: string | null;
}) {
  const { t } = useLang();
  return (
    <footer className="site-footer">
      <span>WhaleWatch</span>
      <a href={sourceUrl} target="_blank" rel="noreferrer">
        {t("源代码（AGPL-3.0）")}
      </a>
      <span>
        {t("版本 {v}", {
          v: commit ? `${version} · ${commit.slice(0, 7)}` : version,
        })}
      </span>
    </footer>
  );
}

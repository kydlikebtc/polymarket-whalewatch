"use client";

import { useEffect, useState } from "react";
import { useLang } from "./i18n";
import { CopyButton } from "./ui";

// 「把这张图嵌到别的网站」(Coinglass 方向第四期 G31):一段可复制的 iframe 代码和一个预览
// 链接。和 /record 页底「嵌入此战绩卡」同一个样子(.embed-snippet),收在一个 <details> 里,
// 不点开不占地方。嵌入代码要绝对地址,服务端渲染时没有 window:挂载以后再补,没补上之前
// 整块不出(免得水合对不上)。卡本身是 app/embed/chartCards.ts 画的。
export function EmbedSnippet({
  path,
  title,
  summary,
  width,
  height,
}: {
  /** 卡的地址(站内路径,不带域名)。 */
  path: string;
  /** iframe 的 title(英文,卡是英文的)。 */
  title: string;
  /** 折叠条上写的字。 */
  summary: string;
  width: number;
  height: number;
}) {
  const { t } = useLang();
  const [origin, setOrigin] = useState("");
  useEffect(() => setOrigin(window.location.origin), []);
  if (!origin) return null;
  const snippet = `<iframe src="${origin}${path}" width="${width}" height="${height}" style="border:0;max-width:100%" loading="lazy" title="${title}"></iframe>`;
  return (
    <details className="ds-card embed-box">
      <summary>{summary}</summary>
      <div className="embed-snippet">
        <code>{snippet}</code>
        <CopyButton text={snippet} />
      </div>
      <div className="ds-hint">
        {t(
          "60 秒缓存 · 不带脚本 · 自带署名回链 · 地址后加 ?theme=dark 是深色版；?range=1d、7d、30d、all 换区间（两个一起用就拿 & 连起来）",
        )}{" "}
        <a href={path} target="_blank" rel="noreferrer">
          {t("预览嵌入卡 ↗")}
        </a>
      </div>
    </details>
  );
}

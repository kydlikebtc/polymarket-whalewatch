import type { Metadata } from "next";
import { headers } from "next/headers";
import { englishPart, englishPath, LANG_HEADER } from "../lib/i18n/paths";
import { siteBase } from "../lib/seo";

/**
 * 按这个地址的语言给标题和描述(下一轮优化 R15):英文网址只留英文那一段,别的地址照旧中英都有。
 * 页面和 layout 导出的 metadata 都过一遍它。canonical 不用管:写不带 /en 的相对地址,根布局的
 * metadataBase 会拼成这个语言自己的地址。
 */
export async function langMetadata(meta: Metadata): Promise<Metadata> {
  if ((await headers()).get(LANG_HEADER) !== "en") return meta;
  return englishMetadata(meta);
}

export function englishMetadata(meta: Metadata): Metadata {
  const out: Metadata = { ...meta };
  const { title, description } = meta;
  if (typeof title === "string") out.title = englishPart(title);
  else if (title && "default" in title) {
    out.title = { ...title, default: englishPart(title.default) };
  }
  if (typeof description === "string") {
    out.description = englishPart(description) || undefined;
  }
  return out;
}

/** 一个页面(不带 /en 的路径)在这次请求的语言下的整条网址,写进结构化数据用。 */
export async function langUrl(path: string): Promise<string> {
  const english = (await headers()).get(LANG_HEADER) === "en";
  return `${siteBase()}${english ? englishPath(path) : path}`;
}

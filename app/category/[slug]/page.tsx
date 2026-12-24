import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { catLabel, KNOWN_CATEGORIES } from "../../../lib/categoryLabel";
import { findCategory, parseCategorySlug } from "../../../lib/categoryRules";
import { FILTER_CAT_OTHER } from "../../../lib/siteFilterRules";
import CategoryPageClient from "./CategoryPageClient";
import { langMetadata } from "../../langMeta";

// 品类页的服务端外壳(Coinglass 方向第三期 ② G23,2026-11-11)。只校验地址里的品类名、
// 给标题和 canonical,不读库、不打上游:内容全在客户端组件里走 /api/category 和
// /api/overview。品类会来会走,所以不认得的名字也照样出一页(页面自己说「没有这个
// 品类」),只有空的、太长的才走 notFound()(和 /event、/wallet 一样:app/loading.tsx 让页面流式
// 渲染,状态码还是 200,所以元数据里另外标 noindex)。品类页不进站点地图:品类表(/category)链到它们。
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface Props {
  params: Promise<{ slug: string }>;
}

/**
 * 地址段可能还是编码过的(非英文字母的品类名):解得开就解,解不开原样用;再照品类名的
 * 规矩写一遍(lib/categoryRules.ts)。
 */
function slugOf(raw: string): string | null {
  let s = raw;
  try {
    s = decodeURIComponent(raw);
  } catch {
    // 不是合法的百分号编码:原样比,比不上就是没有这个品类。
  }
  return parseCategorySlug(s);
}

/** 标题里的英文名和中文名:认得的品类用 gamma 的名字和本站的译名,不认得的照地址写。 */
function namesOf(slug: string): { en: string; zh: string } {
  if (slug === FILTER_CAT_OTHER) return { en: "Other", zh: "其他" };
  const known = findCategory(
    KNOWN_CATEGORIES.map((key) => ({ key })),
    slug,
  );
  if (known) return { en: known.key, zh: catLabel(known.key) };
  const words = slug.split("-").filter(Boolean).join(" ");
  const en = words.charAt(0).toUpperCase() + words.slice(1);
  return { en, zh: en };
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug: raw } = await params;
  const slug = slugOf(raw);
  if (!slug) return { robots: { index: false, follow: false } };
  const { en, zh } = namesOf(slug);
  // 不认得的品类中文名也是英文:和「品类看板」之间空一格。
  const zhName = /[\u4e00-\u9fff]$/.test(zh) ? zh : `${zh} `;
  return langMetadata({
    title: `${en} category board — ${zhName}品类看板`,
    description: `Polymarket ${en} markets on one page: 24-hour volume and open interest against a day earlier, price movers, whale actions, smart-money positions and recent settlements. Polymarket ${zhName}品类的成交、未平仓量、异动、鲸鱼动作、聪明钱持仓和近期结算。`,
    alternates: { canonical: `/category/${encodeURIComponent(slug)}` },
  });
}

export default async function Page({ params }: Props) {
  const { slug: raw } = await params;
  const slug = slugOf(raw);
  if (!slug) notFound();
  return <CategoryPageClient slug={slug} />;
}

import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { openDb } from "../../../lib/db";
import {
  publicIndexBySlug,
  readIndexDetail,
  resolveScope,
  type IndexDetail,
} from "../../../lib/indexBoard";
import { IndexDetailView } from "../IndicesView";
import { langMetadata } from "../../langMeta";

// 一个指数的永久页（Y27，T17）：地址是不带版本的短名（smart-buy-share……），?category= 看品类值，
// ?version= 只认现行版本（口径换版本以后旧版本留在 ?version=<旧号>）。没公开的指数、不认识的短名、
// 不认识的品类和版本都是 404。服务端读本地 index_daily，零上游。
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface Props {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ category?: string; version?: string }>;
}

function load(
  slug: string,
  q: { category?: string; version?: string },
): IndexDetail | null {
  const db = openDb(process.env.DASH_DB ?? "data.sqlite");
  try {
    const def = publicIndexBySlug(db, slug);
    if (!def) return null;
    if (q.version != null && q.version !== String(def.version)) return null;
    const scope = resolveScope(db, def, q.category ?? null);
    if (scope == null) return null;
    return readIndexDetail(db, def, scope, Math.floor(Date.now() / 1000));
  } finally {
    db.close();
  }
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const db = openDb(process.env.DASH_DB ?? "data.sqlite");
  try {
    const def = publicIndexBySlug(db, id);
    if (!def) return { robots: { index: false, follow: false } };
    return langMetadata({
      title: `${def.nameEn} — ${def.name}`,
      description: `${def.methodEn} ${def.method}`.slice(0, 300),
      alternates: { canonical: `/indices/${def.slug}` },
    });
  } finally {
    db.close();
  }
}

export default async function Page({ params, searchParams }: Props) {
  const { id } = await params;
  const detail = load(id, await searchParams);
  if (!detail) notFound();
  return <IndexDetailView detail={detail} />;
}

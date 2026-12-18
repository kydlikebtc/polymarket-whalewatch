"use client";

import { useEffect, useState } from "react";
import type { PublicGroupResponse } from "../../api/groups/[token]/route";
import { useLang } from "../../i18n";
import { PageHead } from "../../ui";
import { GroupView } from "../GroupView";

// 公开分享的钱包分组（Y17 / T40）：主人在个人页打开分享才有，关掉后这个链接读不到。
export function GroupShareClient({ token }: { token: string }) {
  const { lang } = useLang();
  const text = (a: string, b: string) => (lang === "zh" ? a : b);
  const [data, setData] = useState<PublicGroupResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    fetch(`/api/groups/${encodeURIComponent(token)}`, { cache: "no-store" })
      .then(async (r) => {
        const j = await r.json();
        if (!alive) return;
        if (!r.ok)
          setError(r.status === 404 ? "gone" : String(j.error ?? r.status));
        else setData(j as PublicGroupResponse);
      })
      .catch((e) => alive && setError(String(e)));
    return () => {
      alive = false;
    };
  }, [token]);
  return (
    <main className="ds-main">
      <PageHead
        title={data ? data.view.group.name : text("钱包分组", "Wallet group")}
        desc={text(
          "别人分享的钱包分组：只读。持仓和大单都是本站自己的读数。",
          "A wallet group someone shared. Read only; holdings and big trades are this site's own readings.",
        )}
      />
      {error === "gone" && (
        <p className="ds-empty">
          {text(
            "这个分组不存在，或者分享已经关掉了。",
            "This group does not exist, or sharing has been turned off.",
          )}
        </p>
      )}
      {error && error !== "gone" && (
        <p className="ds-empty">
          {text("加载失败：", "Failed to load: ")}
          {error}
        </p>
      )}
      {!data && !error && (
        <p className="ds-empty">{text("加载中…", "Loading…")}</p>
      )}
      {data && (
        <section className="ds-card" style={{ padding: "var(--s-4)" }}>
          <GroupView view={data.view} />
        </section>
      )}
    </main>
  );
}

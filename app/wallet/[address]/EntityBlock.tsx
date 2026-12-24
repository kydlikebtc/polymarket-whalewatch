"use client";

import { SiteA } from "../../Link";
import { useEffect, useState } from "react";
import type { WalletEntityResponse } from "../../api/wallet/[address]/entity/route";
import { useLang } from "../../i18n";
import {
  compareHref,
  evidenceText,
  groupKind,
  shortAddr,
  totalsText,
} from "../../sameEntityView";

// 钱包档案上方的「疑似同一人」(下一轮脑暴 W18,2026-12-11)。这个钱包和别的钱包有链上线索(第一笔
// 入金来自同一个普通地址)或者同步出手,就列出同组的钱包、线索和合计。
// 只是线索,不是结论。管理页的开关默认关:关着、不在任何组里、读不到,都什么都不画。读法在
// lib/sameEntity.ts,每一句写什么在 ../../sameEntityView.ts。
export default function EntityBlock({ address }: { address: string }) {
  const { t } = useLang();
  const [data, setData] = useState<WalletEntityResponse | null>(null);
  const self = address.toLowerCase();

  useEffect(() => {
    let alive = true;
    setData(null);
    fetch(`/api/wallet/${address}/entity`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j: WalletEntityResponse | null) => {
        if (alive && j && typeof j === "object" && "cluster" in j) setData(j);
      })
      .catch(() => {
        // 读不到就不显示:这一块只是附注,不挡档案
      });
    return () => {
      alive = false;
    };
  }, [address]);

  const c = data?.enabled ? data.cluster : null;
  if (!c) return null;
  const others = c.wallets.filter((w) => w !== self);

  return (
    <div className="ds-callout" style={{ marginBottom: "var(--s-4)" }}>
      <div style={{ fontWeight: 600 }}>
        {t("疑似同一人 · {kind}", { kind: groupKind(c, t) })}
      </div>
      <div className="ds-hint" style={{ marginBottom: "var(--s-2)" }}>
        {t(
          "下面这些钱包和这个钱包可能是同一个人在用。只是线索，不是结论：共用一个地址也可能是同一家机构、朋友之间转账，同步出手也可能是跟单。",
        )}
      </div>
      <div style={{ marginBottom: "var(--s-2)" }}>
        {t("同组钱包：")}
        {others.map((w, i) => (
          <span key={w}>
            {i > 0 ? " · " : ""}
            <SiteA className="num" href={`/wallet/${w}`}>
              {shortAddr(w)}
            </SiteA>
          </span>
        ))}
        {" · "}
        <SiteA href={compareHref(c, self)}>{t("并排对比")}</SiteA>
      </div>
      {c.evidence.map((e, i) => {
        const x = evidenceText(e, t, self);
        return (
          <div key={i} style={{ marginBottom: "var(--s-2)" }}>
            <div>{x.head}</div>
            {x.lines.map((l) => (
              <div key={l} className="ds-hint">
                {l}
              </div>
            ))}
          </div>
        );
      })}
      <div className="ds-hint">{totalsText(c.totals, c.wallets.length, t)}</div>
    </div>
  );
}

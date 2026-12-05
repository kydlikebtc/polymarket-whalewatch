"use client";

// 钱包档案「被动建仓」（拆单聚合 S32，P30）：近 90 天持仓快照之间成本涨过 $1 万、看得到的吃单不到一半
// 的几次，一次一行。另取 /api/wallet/{a}/passive-builds，没有、读失败都不显示。读法在
// lib/passiveBuilds.ts，每行写什么在 ./passiveBuildsView.ts。零上游，只展示。

import { useEffect, useState } from "react";
import type { WalletPassiveBuilds } from "../../../lib/passiveBuilds";
import { useLang } from "../../i18n";
import { MarketSlugActions, Tag } from "../../ui";
import { buildLine, makerNote, passiveRuleNote } from "./passiveBuildsView";

const pad2 = (n: number): string => String(n).padStart(2, "0");
function fmtWhen(sec: number): string {
  const d = new Date(sec * 1000);
  return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

export default function PassiveBuildsBlock({ address }: { address: string }) {
  const { t } = useLang();
  const [data, setData] = useState<WalletPassiveBuilds | null>(null);

  useEffect(() => {
    let alive = true;
    setData(null);
    fetch(`/api/wallet/${address}/passive-builds`)
      .then((r) => (r.ok ? (r.json() as Promise<WalletPassiveBuilds>) : null))
      .then((body) => {
        if (alive && body && Array.isArray(body.rows)) setData(body);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [address]);

  if (!data || data.rows.length === 0) return null;
  return (
    <section id="wallet-passive-builds" style={{ marginBottom: "var(--s-5)" }}>
      <div className="ds-card" style={{ overflow: "hidden" }}>
        <div className="card-bar">
          <span>
            {t("被动建仓 · 近 {d} 天 {n} 次", {
              d: data.rules.walletDays,
              n: data.rows.length,
            })}
          </span>
        </div>
        <ul className="passive-builds">
          {data.rows.map((b) => {
            const maker = makerNote(b, t);
            return (
              <li key={`${b.conditionId}:${b.outcomeIndex}:${b.at}`}>
                <div className="passive-builds__head">
                  <span>{b.title || b.conditionId}</span>
                  {b.outcome ? <Tag>{b.outcome}</Tag> : null}
                  <span
                    className="muted"
                    title={t("两次持仓快照：{a} → {b}", {
                      a: new Date(b.prevAt * 1000).toLocaleString(),
                      b: new Date(b.at * 1000).toLocaleString(),
                    })}
                  >
                    {fmtWhen(b.prevAt)} → {fmtWhen(b.at)}
                  </span>
                  <MarketSlugActions
                    slug={null}
                    eventSlug={b.eventSlug}
                    conditionId={b.conditionId}
                  />
                </div>
                <div className="mono">{buildLine(b, t)}</div>
                {maker ? (
                  <div className="muted" style={{ fontSize: "var(--t-sm)" }}>
                    {maker}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
        <div className="note-strip">
          {passiveRuleNote(data.rules.lagHours, t)}
        </div>
      </div>
    </section>
  );
}

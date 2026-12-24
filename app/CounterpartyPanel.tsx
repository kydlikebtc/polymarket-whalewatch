"use client";

// 合单的对手盘（拆单聚合 S28，P26）：钱包页出手记录和成交页按订单视图点开一张合单时才去取
// /api/orders/{id}/counterparty。读过的合单服务端读库；没读过的服务端读一次上游再落库。上游每分钟
// 全站有预算，用完了答 429，这里写「稍后再试」并给一个再试的按钮。每一句写什么在 ./counterpartyView.ts。

import { SiteA } from "./Link";
import { useCallback, useEffect, useState } from "react";
import type { OrderCounterparty } from "../lib/orders/counterparty";
import {
  counterpartyAmount,
  counterpartyHead,
  counterpartyNote,
  counterpartyOthers,
  counterpartyRule,
  shortAddr,
} from "./counterpartyView";
import { useLang } from "./i18n";
import { Tag } from "./ui";
import { tagLabel } from "./walletTagChips";

type Load =
  | { kind: "loading" }
  | { kind: "busy" }
  | { kind: "error" }
  | { kind: "ok"; data: OrderCounterparty };

export default function CounterpartyPanel({
  orderId,
  fmtWhen,
}: {
  orderId: number;
  fmtWhen: (sec: number) => string;
}) {
  const { t } = useLang();
  const [load, setLoad] = useState<Load>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  useEffect(() => {
    let alive = true;
    setLoad({ kind: "loading" });
    fetch(`/api/orders/${orderId}/counterparty`)
      .then(async (res) => {
        if (res.status === 429) return { kind: "busy" } as const;
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return {
          kind: "ok",
          data: (await res.json()) as OrderCounterparty,
        } as const;
      })
      .then((l) => {
        if (alive) setLoad(l);
      })
      .catch(() => {
        if (alive) setLoad({ kind: "error" });
      });
    return () => {
      alive = false;
    };
  }, [orderId, attempt]);

  const box = { fontSize: "var(--t-sm)", padding: "var(--s-2) 0" } as const;
  if (load.kind === "loading") {
    return (
      <div className="muted" style={box}>
        {t("正在读对手盘…")}
      </div>
    );
  }
  if (load.kind === "busy" || load.kind === "error") {
    return (
      <div className="muted" style={box}>
        {load.kind === "busy"
          ? t("对手盘读得太多了，稍后再试。")
          : t("对手盘这次没读到，稍后再试。")}{" "}
        <button type="button" className="order-toggle" onClick={retry}>
          {t("再试一次")}
        </button>
      </div>
    );
  }
  const r = load.data;
  const note = counterpartyNote(r, t, fmtWhen);
  return (
    <div style={box} aria-label={t("对手盘")}>
      {note ? (
        <div className="muted">{note}</div>
      ) : (
        <>
          <div style={{ fontWeight: 600, marginBottom: "var(--s-1)" }}>
            {counterpartyHead(r, t)}
          </div>
          <ol className="order-fills" aria-label={t("对手盘")}>
            {r.top.map((p) => (
              <li key={p.wallet} className="order-fills__row">
                <span className="order-fills__ts mono">
                  <SiteA href={`/wallet/${p.wallet}`}>
                    {shortAddr(p.wallet)}
                  </SiteA>
                </span>
                <span className="order-fills__usd">
                  {counterpartyAmount(p, t)}
                </span>
                <span className="order-steps__tail">
                  {p.smartLabel ? (
                    <Tag variant="brand">{tagLabel(t, p.smartLabel)}</Tag>
                  ) : null}
                  {p.marketMaker ? (
                    <Tag variant="warn">{t("做市商")}</Tag>
                  ) : null}
                </span>
              </li>
            ))}
            {r.others ? (
              <li className="order-fills__more muted">
                {counterpartyOthers(r.others, t)}
              </li>
            ) : null}
          </ol>
        </>
      )}
      {r.state === "ok" ? (
        <div className="faint" style={{ marginTop: "var(--s-1)" }}>
          {counterpartyRule(r, t, fmtWhen)}
        </div>
      ) : null}
    </div>
  );
}

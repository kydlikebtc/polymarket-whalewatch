"use client";

// /record 的「大额提醒战绩 · 三层并排」（拆单聚合 S23，P21）：本站近 30 天的大额提醒，按逐笔、合单、
// 市场三种样本单位各打一次分，名单内（聪明钱）和名单外的钱包各一张小表。这段时间没推过名单外的钱包时
// （提醒条件开了「仅聪明钱」）那一组不放，写一句原因。这是提醒的战绩，不是策略信号的战绩；逐笔
// 那一行就是推送里用的数，合单、市场两层只在这里并排看，不进推送。自己单独取数（/api/record/alerts），
// 失败只影响这一块；窗口里一条提醒都没有时不放这个面板。读法在 lib/orders/recordLayers.ts。

import { useEffect, useState } from "react";
import type { AlertRecordLayers } from "../../lib/orders/recordLayers";
import { useLang } from "../i18n";
import { orderRuleLabel } from "../orderRowView";
import { RecordLayersTable } from "../RecordLayersTable";
import { CaveatChip } from "../ui";

export default function AlertLayersPanel() {
  const { t } = useLang();
  const [data, setData] = useState<
    (AlertRecordLayers & { mainBasis?: "order" }) | null
  >(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    fetch("/api/record/alerts")
      .then(async (res) => {
        const body = (await res.json()) as AlertRecordLayers & {
          mainBasis?: "order";
          error?: string;
        };
        if (!alive) return;
        if (!res.ok || body.error) {
          setError(body.error ?? `HTTP ${res.status}`);
          return;
        }
        setData(body);
      })
      .catch((e) => {
        if (alive) setError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      alive = false;
    };
  }, []);

  // 还在读、或者窗口里没有提醒：不占位置（这一块不是这页的主体）。
  if (!error && (data == null || data.alerts === 0)) return null;

  const groups = data
    ? ([
        {
          key: "smart",
          name: t("聪明钱提醒（名单内的钱包）"),
          set: data.smart,
        },
        ...(data.largeAlerts > 0
          ? [
              {
                key: "large",
                name: t("名单外大额提醒"),
                set: data.large,
              } as const,
            ]
          : []),
      ] as const)
    : [];

  return (
    <section
      id="record-alert-layers"
      className="ds-table-wrap"
      style={{ marginTop: "var(--s-5)", marginBottom: "var(--s-5)" }}
    >
      <div className="card-bar">
        <span className="ds-label">{t("大额提醒战绩 · 三层并排")}</span>
        <CaveatChip
          label={t("提醒，不是策略信号 · 近 {d} 天", {
            d: data?.windowDays ?? 30,
          })}
          heading={t("这块数字怎么读")}
        >
          <ol style={{ margin: 0, paddingLeft: "1.2em" }}>
            <li>
              {t(
                "这是本站大额和聪明钱提醒的战绩，不是上面那些策略信号的战绩；提醒照常推送，不经过信号通道。",
              )}
            </li>
            <li>
              {t("只算近 {d} 天入库、已经结算的提醒。", {
                d: data?.windowDays ?? 30,
              })}
            </li>
            <li>
              {data?.mainBasis === "order"
                ? t(
                    "主口径现在是合单：推送里的钱包战绩行按合单算；逐笔、市场两层在这里并排看。",
                  )
                : t(
                    "逐笔那一行就是推送里用的数；合单、市场两层只在这里并排看，不进推送。",
                  )}
            </li>
          </ol>
        </CaveatChip>
      </div>
      {error ? (
        <div className="ds-empty" style={{ border: 0, borderRadius: 0 }}>
          {t("三层战绩这次没读到，刷新页面再试。")}
        </div>
      ) : (
        groups.map((g) => (
          <div key={g.key}>
            <div
              className="ds-hint"
              style={{
                padding: "var(--s-2) var(--s-4)",
                borderTop: "1px solid var(--ww-border)",
                fontWeight: 600,
                color: "var(--ww-text)",
              }}
            >
              {g.name}
            </div>
            <RecordLayersTable
              set={g.set}
              t={t}
              main={data?.mainBasis ?? "fill"}
            />
          </div>
        ))
      )}
      {data ? (
        <div className="note-strip">
          <div>
            {t(
              "同一批提醒按三种样本单位各打一次分：逐笔一笔一个，合单一张一个（按合单的均价判），市场是一个钱包在一个市场上一个（取最早那张合单）。拆成几笔的出手在逐笔里算几次，在合单里只算一次。",
            )}
          </div>
          <div>{orderRuleLabel(data.rules.gapSec, t)}</div>
          {data.largeAlerts === 0 ? (
            <div>
              {t(
                "这段时间只推了聪明钱名单里的钱包，名单外的大额一条都没有推过，所以没有那一组。",
              )}
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

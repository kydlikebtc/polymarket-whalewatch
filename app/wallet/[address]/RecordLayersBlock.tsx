"use client";

// 钱包档案「本工具历史命中」顶上的三层战绩（拆单聚合 S23，P21）：这个钱包近 30 天的大额和聪明钱
// 提醒，按逐笔、合单、市场三种样本单位各打一次分，并排看。逐笔那一行就是推送页脚里的数，合单、
// 市场两层只在这里看，不进推送，也不改评分。自己单独取数（/api/wallet/{address}/record），失败只
// 影响这一块。读法在 lib/orders/recordLayers.ts，每一格写什么在 ../../recordLayersView.ts。

import { useEffect, useState } from "react";
import type { WalletRecordLayers } from "../../../lib/orders/recordLayers";
import { useLang } from "../../i18n";
import { orderRuleLabel } from "../../orderRowView";
import { RecordLayersTable } from "../../RecordLayersTable";

const pad2 = (n: number): string => String(n).padStart(2, "0");

function fmtDate(sec: number): string {
  const d = new Date(sec * 1000);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export default function RecordLayersBlock({ address }: { address: string }) {
  const { t } = useLang();
  const [data, setData] = useState<
    (WalletRecordLayers & { mainBasis?: "order" }) | null
  >(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setData(null);
    setError(null);
    fetch(`/api/wallet/${address}/record`)
      .then(async (res) => {
        const body = (await res.json()) as WalletRecordLayers & {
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
  }, [address]);

  // 还在读、或者近 30 天这个钱包一条大额、聪明钱提醒都没有：不占位置，和 /record 的面板一样（下面的
  // 历史命中照常列它自己那 90 天）。
  if (!error && (data == null || data.alerts === 0)) return null;

  return (
    <div
      id="wallet-record-layers"
      className="ds-table-wrap"
      style={{ marginBottom: "var(--s-4)" }}
    >
      <div className="card-bar">
        {t("三层战绩 · 近 {d} 天", { d: data?.windowDays ?? 30 })}
      </div>
      {error ? (
        <div className="ds-empty" style={{ border: 0, borderRadius: 0 }}>
          {t("三层战绩这次没读到，刷新页面再试。")}
        </div>
      ) : data == null ? null : (
        <>
          <RecordLayersTable
            set={data.layers}
            t={t}
            main={data.mainBasis ?? "fill"}
          />
          <div className="note-strip">
            <div>
              {t(
                "同一批提醒（本站对这个钱包的大额和聪明钱提醒，近 {d} 天，已结算的）按三种样本单位各打一次分：逐笔一笔一个，合单一张一个，市场一个市场一个。命中数旁边是按成交价算的市场同价位预期，超额超过 2 倍运气尺度才写「已超运气范围」。",
                { d: data.windowDays },
              )}
            </div>
            <div>{orderRuleLabel(data.rules.gapSec, t)}</div>
            <div>
              {data.mainBasis === "order"
                ? t(
                    "主口径现在是合单：推送里的战绩行用合单那一行，逐笔、市场两层并排看，都不改评分；从 {date} 起并排。引擎没记过的提醒（引擎上线之前、关着或出错的时段）按告警现切，只看得到过门槛的成交。",
                    { date: data.since == null ? "—" : fmtDate(data.since) },
                  )
                : data.since == null
                  ? t(
                      "合单、市场两层只在这里并排看，不进推送，也不改评分。引擎没记过的提醒（引擎上线之前、关着或出错的时段）按告警现切，只看得到过门槛的成交。",
                    )
                  : t(
                      "合单、市场两层只在这里并排看，不进推送，也不改评分；从 {date} 起并排。引擎没记过的提醒（引擎上线之前、关着或出错的时段）按告警现切，只看得到过门槛的成交。",
                      { date: fmtDate(data.since) },
                    )}
            </div>
            <div>
              {t(
                "它和出手记录里的合单命中率不是一个数：那里是近 90 天列出来的买入，命中率不按价格调整；这里是近 {d} 天、按成交价调整的战绩。",
                { d: data.windowDays },
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

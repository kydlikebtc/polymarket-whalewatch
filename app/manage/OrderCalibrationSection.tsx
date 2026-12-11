"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { OrderReplayReport } from "../../lib/orders/replay";
import AccumEvalCard from "./AccumEvalCard";
import BuildCompareCard from "./BuildCompareCard";
import ExecStyleCard from "./ExecStyleCard";
import PassiveBuildCard from "./PassiveBuildCard";
import ProbeCard from "./ProbeCard";
import WalletSyncCard from "./WalletSyncCard";
import SameEntityCard from "./SameEntityCard";
import HashCalibrationCard from "./HashCalibrationCard";
import DiscoveryCompareCard from "./DiscoveryCompareCard";
import GateBCard from "./GateBCard";
import { Foldable, SectionHead } from "./bits";
import OrderFollowCard from "./OrderFollowCard";
import OrderGapCard from "./OrderGapCard";
import {
  bucketsText,
  durationBucketLabel,
  emptyText,
  fillBucketLabel,
  gapLabel,
  hitText,
  isEmptyReplay,
  ledgerLine,
  multiFillsText,
  multiText,
  multiUsdText,
  noticesText,
  pct,
  replayHeadline,
} from "./orderCalibrationView";
import { sectionView } from "./sectionGate";
import { authHeaders } from "./shared";
import SmallOnlyRecordCard from "./SmallOnlyRecordCard";
import StyleCompareCard from "./StyleCompareCard";

// 「阈值重推」页的「合单校准」分区（拆单聚合 S6 起）。2026-12-06 起按用途分三个子页签（group）：
// 闸门（闸门 A、闸门 B、账本回放）、推送效果（可跟性、全小单战绩、拆单累计）、研究读数（其余对照卡片）。
// 下面是各张卡片的来历。合单推送打开之前，用现有数据校准
// 合单的规则：第一张卡片是账本回放（lib/orders/replay.ts），第二张是成交间隔的七天实测
// （OrderGapCard，S7），第三张是可跟性报告（OrderFollowCard，S8），第四张是拆单累计评估
// （AccumEvalCard，S9），紧跟着是建仓层和拆单累计的对照（BuildCompareCard，S27）和执行方式分布（ExecStyleCard，S31）、被动建仓（PassiveBuildCard，S32）、试单雷达（ProbeCard，S33）、多钱包同步（WalletSyncCard，S34）、疑似同一人（SameEntityCard，W18）、链上订单哈希校准（HashCalibrationCard，S35），第五张是全小单战绩（SmallOnlyRecordCard，S17），第六张是闸门 B
// （GateBCard，S23），第七、八张是发现通道和风格标签按单笔、按合单的对照（DiscoveryCompareCard、
// StyleCompareCard，S25）。这里只读，报告不改任何已发布的数字。

const dash = <span className="faint">—</span>;

function HitCell({
  h,
  min,
  unit,
}: {
  h: OrderReplayReport["perFill"];
  min: number;
  unit: "笔" | "张";
}) {
  const t = hitText(h, min, unit);
  // 一格里上下几行：包成一块，手机上折成卡片时整块靠在标签右边，不被拆成几列。
  return (
    <span className="cell-stack">
      <span>{t.main}</span>
      {t.lines.map((line) => (
        <span key={line} className="ds-hint">
          {line}
        </span>
      ))}
    </span>
  );
}

/** 合单校准按用途分的三组，各是「阈值重推」下的一个子页签（./navigation.ts 的 WF_SUBS）。 */
export type OrderCalGroup = "gates" | "effect" | "research";

const GROUP_HEAD: Record<OrderCalGroup, { title: string; hint: string }> = {
  gates: {
    title: "合单校准 · 闸门",
    hint: "开推送开关、切主口径之前看这里：闸门 A（成交间隔、覆盖率、全小单占比）、闸门 B 和账本回放；只给读数",
  },
  effect: {
    title: "合单校准 · 推送效果",
    hint: "合单推出去以后好不好跟、全小单战绩、拆单累计；只给读数",
  },
  research: {
    title: "合单校准 · 研究读数",
    hint: "建仓、执行方式、被动建仓、试单、多钱包同步、订单哈希、发现通道和风格标签的对照；只在管理页，不进推送",
  },
};

export default function OrderCalibrationSection({
  token,
  group,
}: {
  token: string;
  group: OrderCalGroup;
}) {
  const [report, setReport] = useState<OrderReplayReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const alive = useRef(true);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/order-replay", {
        headers: authHeaders(token),
      });
      const body = (await res.json()) as {
        report?: OrderReplayReport;
        error?: string;
      };
      if (!alive.current) return;
      if (!res.ok || !body.report) {
        setError(body.error ?? `HTTP ${res.status}`);
        return;
      }
      setReport(body.report);
      setError(null);
    } catch (e) {
      if (alive.current) setError(e instanceof Error ? e.message : String(e));
    }
  }, [token]);

  useEffect(() => {
    alive.current = true;
    // 账本回放只在「闸门」组里显示，别的组不读。
    if (group === "gates") void load();
    return () => {
      alive.current = false;
    };
  }, [load, group]);

  const download = async () => {
    setActionMsg(null);
    try {
      const res = await fetch("/api/admin/order-replay?download=1", {
        headers: authHeaders(token),
      });
      if (!res.ok) {
        const body = (await res.json()) as { error?: string };
        setActionMsg(body.error ?? `HTTP ${res.status}`);
        return;
      }
      const blob = await res.blob();
      const name =
        (res.headers.get("content-disposition") ?? "").match(
          /filename="([^"]+)"/,
        )?.[1] ?? "order-replay.json";
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setActionMsg(e instanceof Error ? e.message : String(e));
    }
  };

  const view = sectionView(report, error);
  const ready = view.kind === "ready" ? view.data : null;
  const empty = ready != null && isEmptyReplay(ready);

  return (
    <>
      <div className="manage-overview-section" id="order-calibration">
        <h3>{GROUP_HEAD[group].title}</h3>
        <span>{GROUP_HEAD[group].hint}</span>
      </div>
      {group === "gates" && (
        <>
          <OrderGapCard token={token} />
          <GateBCard token={token} />
        </>
      )}
      {group === "gates" && (
        <section
          className="ds-card"
          style={{ padding: "var(--s-5)", marginBottom: "var(--s-5)" }}
        >
          <SectionHead
            title="账本回放"
            hint="如果当初按合单推送，会是多少张单，通知能覆盖多少金额，战绩差多少。只读本地账本，不调上游，不改任何已发布的数字。"
          />
          <div className="filter-bar">
            <button
              className="ds-btn"
              disabled={report == null}
              title="四档间隔的全部读数和口径都在这份 JSON 里"
              onClick={() => void download()}
            >
              ↓ 下载报告 JSON
            </button>
            {ready && !empty && (
              <span className="ds-hint">{ledgerLine(ready)}</span>
            )}
          </div>
          {actionMsg && (
            <div
              className="ds-callout ds-callout--warn"
              style={{ marginBottom: "var(--s-3)" }}
            >
              {actionMsg}
            </div>
          )}

          {view.kind === "loading" && (
            <div className="ds-empty">正在回放账本…</div>
          )}
          {view.kind === "error" && (
            <div className="ds-empty">加载失败：{view.message}</div>
          )}
          {ready && empty && <div className="ds-empty">{emptyText(ready)}</div>}
          {ready && !empty && (
            <>
              <p
                style={{
                  margin: "0 0 var(--s-4)",
                  lineHeight: "var(--lh-snug)",
                }}
              >
                <b>{replayHeadline(ready)}</b>
              </p>
              <div className="ds-table-wrap">
                <table className="ds-table ds-table--compact">
                  <thead>
                    <tr>
                      <th>规则</th>
                      <th className="is-right">合单</th>
                      <th className="is-right">多笔合单</th>
                      <th className="is-right">多笔合单里的成交</th>
                      <th className="is-right">通知</th>
                      <th className="is-right">通知覆盖率</th>
                      <th className="is-right">命中率</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td data-label="规则">
                        <span className="cell-stack cell-stack--start">
                          <span>现有规则</span>
                          <span className="ds-hint">
                            {`逐笔推送，冷却 ${ready.rules.cooldownSec / 60} 分钟；命中率逐笔算`}
                          </span>
                        </span>
                      </td>
                      <td className="is-right" data-label="合单">
                        {dash}
                      </td>
                      <td className="is-right" data-label="多笔合单">
                        {dash}
                      </td>
                      <td className="is-right" data-label="多笔合单里的成交">
                        {dash}
                      </td>
                      <td className="is-right" data-label="通知">
                        {ready.legacy.pushes.toLocaleString("en-US")} 条推送
                      </td>
                      <td className="is-right" data-label="通知覆盖率">
                        {pct(ready.legacy.coverage) ?? dash}
                      </td>
                      <td className="is-right" data-label="命中率">
                        <HitCell
                          h={ready.perFill}
                          min={ready.rules.minHitSample}
                          unit="笔"
                        />
                      </td>
                    </tr>
                    {ready.gaps.map((g) => {
                      const isDefault = g.gapSec === ready.rules.headlineGapSec;
                      return (
                        <tr key={g.gapSec}>
                          <td data-label="规则">
                            <span className="cell-stack cell-stack--start">
                              {isDefault ? (
                                <b>合单 · {gapLabel(g, ready)}</b>
                              ) : (
                                <span>合单 · {gapLabel(g, ready)}</span>
                              )}
                              <span className="ds-hint">
                                首发加「加码」；命中率按张算
                              </span>
                            </span>
                          </td>
                          <td className="is-right" data-label="合单">
                            {g.orders.toLocaleString("en-US")} 张
                          </td>
                          <td className="is-right" data-label="多笔合单">
                            {multiText(g)}
                          </td>
                          <td
                            className="is-right"
                            data-label="多笔合单里的成交"
                          >
                            <span className="cell-stack">
                              <span>{multiFillsText(g, ready)}</span>
                              <span className="ds-hint">
                                {multiUsdText(g, ready)}
                              </span>
                            </span>
                          </td>
                          <td className="is-right" data-label="通知">
                            {noticesText(g)}
                          </td>
                          <td className="is-right" data-label="通知覆盖率">
                            {pct(g.orderRules.coverage) ?? dash}
                          </td>
                          <td className="is-right" data-label="命中率">
                            <HitCell
                              h={g.perOrder}
                              min={ready.rules.minHitSample}
                              unit="张"
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div
                className="ds-table-wrap"
                style={{ marginTop: "var(--s-4)" }}
              >
                <table className="ds-table ds-table--compact">
                  <thead>
                    <tr>
                      <th>间隔</th>
                      <th>每张几笔</th>
                      <th>多笔合单的时长</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ready.gaps.map((g) => (
                      <tr key={g.gapSec}>
                        <td data-label="间隔">{gapLabel(g, ready)}</td>
                        <td className="cell-wrap" data-label="每张几笔">
                          {bucketsText(g.fillCounts, fillBucketLabel) ?? dash}
                        </td>
                        <td className="cell-wrap" data-label="多笔合单的时长">
                          {bucketsText(g.durations, durationBucketLabel) ??
                            dash}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="note-strip">
                {`账本里只有过门槛的成交，没过门槛的小单不在里面，所以这里的合单偏少、偏短，合计也偏低；完整的画面要等成交间隔的七天实测。通知覆盖率是通知里写出的金额占账本金额的比例；「现有规则」按逐笔推送原来的写法算，不含 12 月 3 日加上的同轮合计和冷却期内的「加码」，线上现在的推送写出的金额不会比这一行少。命中率只算已结算、分出输赢的，样本不到 ${ready.rules.minHitSample} 个时写「样本不足」。「—」是没有读数，不是 0。`}
              </div>
            </>
          )}
        </section>
      )}

      {group === "gates" && ready && !empty && (
        <section
          className="ds-card"
          style={{ overflow: "hidden", marginBottom: "var(--s-5)" }}
        >
          <Foldable
            storageKey="manageOrderReplayRules"
            title="账本回放的口径（事先定好，不按结果改）"
            summary="读哪些行、怎么合单、两种规则怎么重放、命中率怎么算"
            flush
          >
            <ol
              style={{
                margin: 0,
                padding: "var(--s-4) var(--s-4) var(--s-4) 2.4em",
                lineHeight: "var(--lh-note)",
              }}
            >
              {ready.declarations.map((d) => (
                <li key={d} style={{ marginBottom: "var(--s-2)" }}>
                  {d}
                </li>
              ))}
            </ol>
          </Foldable>
        </section>
      )}

      {group === "effect" && (
        <>
          <OrderFollowCard token={token} />
          <SmallOnlyRecordCard token={token} />
          <AccumEvalCard token={token} />
        </>
      )}
      {group === "research" && (
        <>
          <BuildCompareCard token={token} />
          <ExecStyleCard token={token} />
          <PassiveBuildCard token={token} />
          <ProbeCard token={token} />
          <WalletSyncCard token={token} />
          <SameEntityCard token={token} />
          <HashCalibrationCard token={token} />
          <DiscoveryCompareCard token={token} />
          <StyleCompareCard token={token} />
        </>
      )}
    </>
  );
}

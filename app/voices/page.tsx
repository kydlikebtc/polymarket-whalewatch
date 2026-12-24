"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { VoicesBoard, VoicesQuery } from "../../lib/holderComments";
import { count } from "../format";
import { Panel, PanelEmpty } from "../home/Panel";
import { useLang } from "../i18n";
import { MoreRows } from "../table/MoreRows";
import { useRowPager } from "../table/rowPager";
import {
  CaveatChip,
  LoadError,
  PageHead,
  RefreshControl,
  Segmented,
  StatCard,
} from "../ui";
import { buildQueryString, replaceUrlQuery } from "../urlQuery";
import { VoiceQuote } from "./VoiceQuote";

// 持仓者发言（Y15，T37，2026-12-18）：全站的持有人发言流。未平仓量前 50 的市场所在的事件，引擎每小时读一次
// Polymarket 评论区（只要持有人、带持仓），作者在聪明钱池里或持仓 ≥ $1,000 的留下（lib/holderComments.ts）。
// 数全部来自本地：/api/voices。每 60 秒拉一次。评论是第三方内容：只按纯文本显示，页面写明出处。

const REFRESH_MS = 60_000;
type Days = VoicesQuery["days"];
type MinUsd = VoicesQuery["minUsd"];

export default function VoicesPage() {
  const { t, lang } = useLang();
  const locale = lang === "en" ? "en-US" : "zh-CN";
  const [view, setView] = useState<VoicesBoard | null>(null);
  const pager = useRowPager(view?.comments.length ?? 0);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [auto, setAuto] = useState(true);
  const [days, setDays] = useState<Days>(7);
  const [smartOnly, setSmartOnly] = useState(false);
  const [minUsd, setMinUsd] = useState<MinUsd>(0);
  const [hydrated, setHydrated] = useState(false);
  const seq = useRef(0);

  const query = useMemo(() => {
    const pairs: [string, string][] = [];
    if (days !== 7) pairs.push(["days", String(days)]);
    if (smartOnly) pairs.push(["smart", "1"]);
    if (minUsd > 0) pairs.push(["min", String(minUsd)]);
    return buildQueryString(pairs);
  }, [days, smartOnly, minUsd]);

  const load = useCallback(async () => {
    if (!hydrated) return;
    const mine = ++seq.current;
    setLoading(true);
    try {
      const res = await fetch(`/api/voices${query}`);
      const j = (await res.json()) as VoicesBoard & { error?: string };
      if (!res.ok || j.error) throw new Error(j.error ?? `HTTP ${res.status}`);
      if (mine !== seq.current) return;
      setView(j);
      setError(null);
      setUpdatedAt(new Date().toLocaleTimeString(locale, { hour12: false }));
    } catch (e) {
      if (mine !== seq.current) return;
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, [query, locale, hydrated]);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const d = Number(q.get("days"));
    if (d === 1 || d === 30) setDays(d);
    if (q.get("smart") === "1") setSmartOnly(true);
    const m = Number(q.get("min"));
    if (m === 10_000 || m === 100_000) setMinUsd(m);
    setHydrated(true);
  }, []);
  useEffect(() => {
    if (hydrated) replaceUrlQuery(query);
  }, [query, hydrated]);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    if (!auto) return;
    const id = setInterval(() => {
      if (!document.hidden) void load();
    }, REFRESH_MS);
    return () => clearInterval(id);
  }, [auto, load]);

  const when = (sec: number) =>
    new Date(sec * 1000).toLocaleString(locale, {
      month: "numeric",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  const windowLabel =
    days === 1
      ? t("最近 24 小时")
      : days === 30
        ? t("最近 30 天")
        : t("最近 7 天");

  return (
    <main className="ds-main">
      <PageHead
        title={t("持仓者发言")}
        aside={
          <CaveatChip label={t("第三方内容 · 不是建议")}>
            <ul style={{ margin: 0, paddingLeft: "1.2em" }}>
              <li>
                {t(
                  "来自 Polymarket 评论区，不代表本站观点。本站每小时读一次未平仓量前 50 的市场所在事件的评论（只要持有人的），只按纯文本显示，链接全部去掉。",
                )}
              </li>
              <li>
                {t(
                  "只留作者在聪明钱池里、或在这个事件的某个市场持仓不少于 $1,000 的；去掉太短的、带链接的、和之前重复的、被举报多次的。持仓是本站读到时按当时价格折的美元，不是现在的。",
                )}
              </li>
              <li>{t("只陈述读数，不推断意图。不进战绩，不是交易建议。")}</li>
            </ul>
          </CaveatChip>
        }
        desc={t(
          "持有人自己怎么说：Polymarket 评论区里，聪明钱和大额持有人的发言，按时间倒序。",
        )}
        actions={
          <RefreshControl
            updatedAt={updatedAt}
            loading={loading}
            failed={error != null}
            auto={auto}
            onAutoChange={setAuto}
            intervalLabel={t("每 60 秒自动刷新")}
            onRefresh={() => void load()}
          />
        }
      />

      {error ? (
        <LoadError
          error={error}
          staleAt={view ? updatedAt : null}
          autoRetry={auto}
          onRetry={() => void load()}
        />
      ) : null}
      {!view && !error ? <div className="ds-empty">{t("加载中…")}</div> : null}

      {view ? (
        <>
          <section
            className="kpi kpi--four"
            style={{ marginBottom: "var(--s-5)" }}
          >
            <StatCard label={t("发言")}>
              <div className="kpi-value">{count(view.total)}</div>
              <div className="kpi-sub">{windowLabel}</div>
            </StatCard>
            <StatCard label={t("聪明钱发言")}>
              <div className="kpi-value">{count(view.smart)}</div>
              <div className="kpi-sub">{t("作者在聪明钱池里")}</div>
            </StatCard>
            <StatCard label={t("发言的钱包")}>
              <div className="kpi-value">{count(view.wallets)}</div>
              <div className="kpi-sub">{t("按交易钱包数")}</div>
            </StatCard>
            <StatCard label={t("评论区读取")}>
              <div className="kpi-value">
                {view.feed.lastOkAt == null
                  ? t("还没读过")
                  : view.feed.stale
                    ? t("状态过旧")
                    : t("正常")}
              </div>
              <div className="kpi-sub">
                {view.feed.lastOkAt != null
                  ? t("上次读到 {time}", { time: when(view.feed.lastOkAt) })
                  : t("引擎每 10 分钟读一轮")}
              </div>
            </StatCard>
          </section>

          <Panel
            title={t("发言流")}
            note={t(
              "按发言时间倒序，最多 200 条。点作者看钱包页，点市场名看市场卡。",
            )}
          >
            <div className="pw-filters">
              <Segmented<Days>
                ariaLabel={t("时间窗")}
                options={[
                  { value: 1, label: t("24 小时") },
                  { value: 7, label: t("7 天") },
                  { value: 30, label: t("30 天") },
                ]}
                value={days}
                onChange={setDays}
              />
              <Segmented<"all" | "smart">
                ariaLabel={t("作者")}
                options={[
                  { value: "all", label: t("全部持有人") },
                  { value: "smart", label: t("只看聪明钱") },
                ]}
                value={smartOnly ? "smart" : "all"}
                onChange={(v) => setSmartOnly(v === "smart")}
              />
              <Segmented<MinUsd>
                ariaLabel={t("作者持仓")}
                options={[
                  { value: 0, label: t("不限持仓") },
                  { value: 10_000, label: "≥ $10K" },
                  { value: 100_000, label: "≥ $100K" },
                ]}
                value={minUsd}
                onChange={setMinUsd}
              />
            </div>
            {view.comments.length === 0 ? (
              <PanelEmpty>
                {view.feed.lastOkAt == null
                  ? t("还没有读到发言：引擎的评论区循环还没跑过，或刚开不久。")
                  : t("这段时间没有符合筛选的发言。")}
              </PanelEmpty>
            ) : (
              <div className="voice-list voice-list--page">
                {view.comments.slice(0, pager.limit).map((c) => (
                  <VoiceQuote
                    key={c.id}
                    c={c}
                    t={t}
                    nowSec={view.readAt}
                    showMarket
                  />
                ))}
              </div>
            )}
            <MoreRows pager={pager} />
          </Panel>

          <div className="note-strip">
            <div>
              {t("来自 Polymarket 评论区，不代表本站观点。")}{" "}
              <Link href="/me?tab=monitoring#holder-comment-alerts">
                {t("在个人页设提醒")} →
              </Link>
            </div>
          </div>
        </>
      ) : null}
    </main>
  );
}

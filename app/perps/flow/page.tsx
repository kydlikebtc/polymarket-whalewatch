"use client";

import Link from "../../Link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PerpsEventType } from "../../../lib/perps/events";
import {
  PERPS_FLOW_MIN_USD,
  PERPS_FLOW_PAGE,
  type PerpsFlowView,
  type PerpsFlowWindow,
} from "../../../lib/perps/flow";
import type { WhaleEvent } from "../../../lib/perps/whaleChannel";
import { count, TONE_COLOR, usdShort } from "../../format";
import { Panel, PanelEmpty } from "../../home/Panel";
import { useLang } from "../../i18n";
import {
  CaveatChip,
  LoadError,
  PageHead,
  RefreshControl,
  Segmented,
  StatCard,
  Tag,
} from "../../ui";
import { buildQueryString, replaceUrlQuery } from "../../urlQuery";
import { perpsPriceText } from "../perpsView";
import { eventSizeText, PERPS_EVENT_LABEL, shortAddr } from "../whalesView";

// 永续大户开平仓流（Y8，T30，2026-12-17）：T29 认出来的开仓、加仓、减仓、平仓、反手，按时间倒序，可按品种、
// 方向、动作、最低名义价值、地址过滤，24 小时或 7 天，每页 100 条。上面是同样过滤下（不分动作）的汇总。
// 数全部来自本地：/api/perps/flow（lib/perps/flow.ts）。每 60 秒拉一次。
// 推送（个人提醒、Telegram、Discord）默认关，开关在管理页；这一页只展示。

const REFRESH_MS = 60_000;
const TYPES: PerpsEventType[] = ["open", "add", "reduce", "close", "flip"];
type SideFilter = "all" | "long" | "short";
type TypeFilter = "all" | PerpsEventType;
type MinFilter = (typeof PERPS_FLOW_MIN_USD)[number];

export default function PerpsFlowPage() {
  const { t, lang } = useLang();
  const locale = lang === "en" ? "en-US" : "zh-CN";
  const [view, setView] = useState<PerpsFlowView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [auto, setAuto] = useState(true);
  const [inst, setInst] = useState("");
  const [side, setSide] = useState<SideFilter>("all");
  const [type, setType] = useState<TypeFilter>("all");
  const [min, setMin] = useState<MinFilter>(0);
  const [hours, setHours] = useState<PerpsFlowWindow>(24);
  const [account, setAccount] = useState("");
  const [page, setPage] = useState(0);
  const [hydrated, setHydrated] = useState(false);
  const seq = useRef(0);

  const query = useMemo(() => {
    const pairs: [string, string][] = [];
    if (inst) pairs.push(["instrument", inst]);
    if (side !== "all") pairs.push(["side", side]);
    if (type !== "all") pairs.push(["type", type]);
    if (min) pairs.push(["min", String(min)]);
    if (account) pairs.push(["account", account]);
    if (hours !== 24) pairs.push(["window", String(hours)]);
    if (page) pairs.push(["page", String(page)]);
    return buildQueryString(pairs);
  }, [inst, side, type, min, account, hours, page]);

  const load = useCallback(async () => {
    if (!hydrated) return;
    const mine = ++seq.current;
    setLoading(true);
    try {
      const res = await fetch(`/api/perps/flow${query}`);
      const j = (await res.json()) as PerpsFlowView & { error?: string };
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
    const i = q.get("instrument")?.toLowerCase();
    if (i && /^[a-z0-9._-]{1,40}$/.test(i)) setInst(i);
    const s = q.get("side");
    if (s === "long" || s === "short") setSide(s);
    const ty = q.get("type");
    if ((TYPES as string[]).includes(ty ?? "")) setType(ty as PerpsEventType);
    const m = Number(q.get("min"));
    if ((PERPS_FLOW_MIN_USD as readonly number[]).includes(m))
      setMin(m as MinFilter);
    const a = q.get("account")?.toLowerCase();
    if (a && /^0x[0-9a-f]{1,40}$/.test(a)) setAccount(a);
    if (q.get("window") === "168") setHours(168);
    const p = Number(q.get("page"));
    if (Number.isInteger(p) && p > 0) setPage(p);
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

  // 换过滤条件回到第一页。
  const reset =
    <T,>(set: (v: T) => void) =>
    (v: T) => {
      set(v);
      setPage(0);
    };

  const when = (sec: number) =>
    new Date(sec * 1000).toLocaleString(locale, {
      month: "numeric",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });

  const eventRow = (e: WhaleEvent) => (
    <tr key={`${e.round}|${e.slug}|${e.account}`}>
      <td className="num">{when(e.ts)}</td>
      <td>
        <Link href={`/perps/${encodeURIComponent(e.slug)}`}>{e.display}</Link>
      </td>
      <td className="mono" title={e.account}>
        <button
          type="button"
          className="ds-linkbtn mono"
          onClick={() => reset(setAccount)(e.account)}
        >
          {shortAddr(e.account)}
        </button>
      </td>
      <td>
        <Tag
          variant={
            e.type === "close" || e.type === "reduce"
              ? "default"
              : e.side === "long"
                ? "up"
                : "down"
          }
        >
          {t(PERPS_EVENT_LABEL[e.type])}
        </Tag>{" "}
        <span className="muted">
          {e.side === "long" ? t("多头") : t("空头")}
        </span>
      </td>
      <td className="is-right num">
        {eventSizeText(e.sizeBefore, e.sizeAfter)}
      </td>
      <td className="is-right num">{usdShort(e.notional)}</td>
      <td className="is-right num">{perpsPriceText(e.price)}</td>
    </tr>
  );

  const pages = view ? Math.ceil(view.matched / PERPS_FLOW_PAGE) : 0;
  return (
    <main className="ds-main ds-main--wide">
      <PageHead
        title={t("永续大户开平仓流")}
        aside={
          <CaveatChip label={t("研究读数 · 不是建议")}>
            <ul style={{ margin: 0, paddingLeft: "1.2em" }}>
              <li>
                {t(
                  "开平仓是拿相邻两轮大户仓位（每 5 分钟一轮，每个品种上游只给前 1,000 仓）比出来的：之前没有现在有是开仓，同一方向多了或少了 10% 以上是加仓或减仓，之前有现在没有是平仓，方向变了是反手。",
                )}
              </li>
              <li>
                {t(
                  "某个品种在这一轮或上一轮没读全，这个品种这一轮不出事件；榜没读全时开仓、平仓只认名义价值 ≥ $50,000 且 ≥ 第 1,000 名两倍的仓位。",
                )}
              </li>
              <li>
                {t(
                  "平仓靠不靠得住，本站在核对：每小时抽最多 20 个平仓，10 分钟后重读那个账户，看同一品种是不是还持有。推送要等核对过关才建议打开。",
                )}
              </li>
              <li>
                {t(
                  "只陈述动作，不推断意图。不进战绩，这一页的数也不进数据接口和 CSV 导出。",
                )}
              </li>
            </ul>
          </CaveatChip>
        }
        desc={t(
          "永续合约大户每一次开仓、加仓、减仓、平仓、反手，按时间排；可以只看一个品种、一个方向、一种动作、一个地址。",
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
            <StatCard label={t("事件数")}>
              <div className="kpi-value">{count(view.matched)}</div>
              <div className="kpi-sub">
                {hours === 168 ? t("最近 7 天") : t("最近 24 小时")}
              </div>
            </StatCard>
            <StatCard label={t("开仓 + 加仓")}>
              <div className="kpi-value" style={{ color: TONE_COLOR.up }}>
                {usdShort(view.upUsd)}
              </div>
              <div className="kpi-sub">{t("名义价值合计")}</div>
            </StatCard>
            <StatCard label={t("减仓 + 平仓")}>
              <div className="kpi-value" style={{ color: TONE_COLOR.down }}>
                {usdShort(view.downUsd)}
              </div>
              <div className="kpi-sub">{t("名义价值合计")}</div>
            </StatCard>
            <StatCard label={t("大户动作推送")}>
              <div className="kpi-value">
                {view.pushOpen ? t("开着") : t("关着")}
              </div>
              <div className="kpi-sub">
                <Link href="/me?tab=monitoring#perps-whale">
                  {t("在个人页设提醒")}
                </Link>
              </div>
            </StatCard>
          </section>

          <Panel
            title={t("按动作")}
            className="pf-flow-sum"
            note={t("跟着下面的品种、方向、金额、地址和时间窗筛选，不跟动作。")}
          >
            <div className="pw-events__scroll">
              <table className="cat-table">
                <thead>
                  <tr>
                    <th scope="col">{t("动作")}</th>
                    <th scope="col" className="is-right">
                      {t("事件数")}
                    </th>
                    <th scope="col" className="is-right">
                      {t("多头")}
                    </th>
                    <th scope="col" className="is-right">
                      {t("空头")}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {view.byType.map((r) => (
                    <tr key={r.type}>
                      <td>
                        <button
                          type="button"
                          className="ds-linkbtn"
                          onClick={() => reset(setType)(r.type)}
                        >
                          {t(PERPS_EVENT_LABEL[r.type])}
                        </button>
                      </td>
                      <td className="is-right num">{count(r.count)}</td>
                      <td className="is-right num">{usdShort(r.longUsd)}</td>
                      <td className="is-right num">{usdShort(r.shortUsd)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>

          <Panel
            title={t("开平仓")}
            className="pw-events"
            note={
              <>
                <div>
                  {t(
                    "数量是净合约数，多头记正、空头记负；价格是认出事件那一轮的标记价。点地址只看这个地址。",
                  )}
                </div>
                <div>
                  {view.eventsSince != null
                    ? t("本站从 {time} 开始认开平仓。", {
                        time: when(view.eventsSince),
                      })
                    : t("要读满两轮大户仓位才有第一批事件。")}
                </div>
              </>
            }
          >
            <div className="pw-filters">
              <label className="pw-filters__inst">
                <span className="muted">{t("品种")}</span>{" "}
                <select
                  className="ds-input"
                  value={inst}
                  onChange={(e) => reset(setInst)(e.target.value)}
                >
                  <option value="">{t("全部")}</option>
                  {view.instruments.map((i) => (
                    <option key={i.slug} value={i.slug}>
                      {i.display}
                    </option>
                  ))}
                </select>
              </label>
              <label className="pw-filters__inst">
                <span className="muted">{t("动作")}</span>{" "}
                <select
                  className="ds-input"
                  value={type}
                  onChange={(e) => reset(setType)(e.target.value as TypeFilter)}
                >
                  <option value="all">{t("全部")}</option>
                  {TYPES.map((ty) => (
                    <option key={ty} value={ty}>
                      {t(PERPS_EVENT_LABEL[ty])}
                    </option>
                  ))}
                </select>
              </label>
              <Segmented<SideFilter>
                ariaLabel={t("方向")}
                options={[
                  { value: "all", label: t("全部") },
                  { value: "long", label: t("多头") },
                  { value: "short", label: t("空头") },
                ]}
                value={side}
                onChange={reset(setSide)}
              />
              <Segmented<MinFilter>
                ariaLabel={t("名义价值")}
                options={PERPS_FLOW_MIN_USD.map((n) => ({
                  value: n,
                  label: n === 0 ? t("任意金额") : `≥${usdShort(n)}`,
                }))}
                value={min}
                onChange={reset(setMin)}
              />
              <Segmented<PerpsFlowWindow>
                ariaLabel={t("时间窗")}
                options={[
                  { value: 24, label: t("24 小时") },
                  { value: 168, label: t("7 天") },
                ]}
                value={hours}
                onChange={reset(setHours)}
              />
              {account ? (
                <button
                  type="button"
                  className="ds-btn ds-btn--sm"
                  title={account}
                  onClick={() => reset(setAccount)("")}
                >
                  {t("地址")} {shortAddr(account)} ×
                </button>
              ) : null}
            </div>
            {view.events.length === 0 ? (
              <PanelEmpty>{t("这段时间没有符合筛选的开平仓。")}</PanelEmpty>
            ) : (
              <div className="pw-events__scroll">
                <table className="cat-table">
                  <thead>
                    <tr>
                      <th scope="col">{t("时间")}</th>
                      <th scope="col">{t("品种")}</th>
                      <th scope="col">{t("地址")}</th>
                      <th scope="col">{t("动作")}</th>
                      <th scope="col" className="is-right">
                        {t("数量变化")}
                      </th>
                      <th scope="col" className="is-right">
                        {t("名义价值")}
                      </th>
                      <th scope="col" className="is-right">
                        {t("标记价")}
                      </th>
                    </tr>
                  </thead>
                  <tbody>{view.events.map(eventRow)}</tbody>
                </table>
              </div>
            )}
            {pages > 1 ? (
              <div className="pf-flow-pager">
                <button
                  type="button"
                  className="ds-btn ds-btn--sm"
                  disabled={page === 0}
                  onClick={() => setPage(page - 1)}
                >
                  {t("上一页")}
                </button>
                <span className="muted">
                  {t("第 {n} / {total} 页", {
                    n: page + 1,
                    total: Math.min(pages, 50),
                  })}
                </span>
                <button
                  type="button"
                  className="ds-btn ds-btn--sm"
                  disabled={page + 1 >= Math.min(pages, 50)}
                  onClick={() => setPage(page + 1)}
                >
                  {t("下一页")}
                </button>
              </div>
            ) : null}
          </Panel>

          <div className="note-strip">
            <div>
              {t("「—」是没有读数，不是 0。")}{" "}
              <Link href="/perps/whales">{t("永续大户仓位")} →</Link>
            </div>
          </div>
        </>
      ) : null}
    </main>
  );
}

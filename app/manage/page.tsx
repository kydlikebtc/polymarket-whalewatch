"use client";

import Link from "../Link";
import { useCallback, useEffect, useRef, useState } from "react";
import type { AdminSignalOverview } from "../../lib/adminOverview";
import { PageHead, Tag } from "../ui";
import AlertRulesSection from "./AlertRulesSection";
import EventsSection from "./EventsSection";
import PageVisitsCard from "./PageVisitsCard";
import StoriesCard from "./StoriesCard";
import ViewsSection from "./ViewsSection";
import HealthSection, { type HealthReport } from "./HealthSection";
import KeysSection from "./KeysSection";
import ActivationCard from "./ActivationCard";
import HedgeTagCard from "./HedgeTagCard";
import PartnersCard from "./PartnersCard";
import ReferralCard from "./ReferralCard";
import UsersSection from "./UsersSection";
import TgTargetsSection from "./TgTargetsSection";
import XAccountsSection from "./XAccountsSection";
import SignalsSection from "./SignalsSection";
import SwitchBoardSection from "./SwitchBoardSection";
import MarketCardSection from "./MarketCardSection";
import FollowDisplaySection from "./FollowDisplaySection";
import UpdownSection from "./UpdownSection";
import WalkforwardSection from "./WalkforwardSection";
import HoldingsValidationSection from "./HoldingsValidationSection";
import MmLeadCard from "./MmLeadCard";
import FreshLongshotCard from "./FreshLongshotCard";
import LiveEdgeCard from "./LiveEdgeCard";
import AiExplainCard from "./AiExplainCard";
import AbilityListCard from "./AbilityListCard";
import SegmentCard from "./SegmentCard";
import FollowVerdictCard from "./FollowVerdictCard";
import SettleRiskCard from "./SettleRiskCard";
import MyPositionExitCard from "./MyPositionExitCard";
import PerpsFundingCard from "./PerpsFundingCard";
import LadderAlertCard from "./LadderAlertCard";
import NewMarketAlertCard from "./NewMarketAlertCard";
import HolderCommentCard from "./HolderCommentCard";
import PerpsPairsCard from "./PerpsPairsCard";
import PerpsWhaleCard from "./PerpsWhaleCard";
import PerpsLiqCard from "./PerpsLiqCard";
import IndexCard from "./IndexCard";
import VerdictPushCard from "./VerdictPushCard";
import SettlementCrosscheckSection from "./SettlementCrosscheckSection";
import MarkoutCrosscheckSection from "./MarkoutCrosscheckSection";
import SignalHealthSection from "./SignalHealthSection";
import OrderCalibrationSection from "./OrderCalibrationSection";
import OrderEngineSection from "./OrderEngineSection";
import SeriesSection from "./SeriesSection";
import StorageLedgerSection from "./StorageLedgerSection";
import DiscordSection from "./DiscordSection";
import BillingSection from "./BillingSection";
import ApiPlansSection from "./ApiPlansSection";
import StatusStrip from "./StatusStrip";
import ManageNavigation, { ManageIcon } from "./ManageNavigation";
import {
  DEFAULT_SUBS,
  SECTION_TAB,
  SUBS,
  TABS,
  hasSubs,
  type SubTab,
  type TabId,
} from "./navigation";
import "./manage.css";
import {
  PipelinesOverview,
  RoutingMatrix,
  SignalLinesOverview,
  type RoutingState,
} from "./TaxonomyOverview";
import {
  gateMessage,
  gateState,
  probeFromResponse,
  type Probe,
} from "./authGate";
import { authHeaders } from "./shared";
import type { BusDefLike } from "./routing";

// /manage — 运营管理页。
//
// 2026-08-18:整页改为**令牌门后**才渲染。此前页面结构是公开的,无令牌者
// 虽然拿不到 /api/admin/* 的数据,却照样看得到引擎心跳表、告警阈值明文,
// 以及一整套 tab 与 KPI 标签 —— 后者本身就是情报:它把这套系统的运营结构
// (有哪些循环、哪些投递通道、多少档策略、存证链、备份日、有几个 API key)
// 白送给任何知道路径的人。服务端那道 ADMIN_TOKEN 闸一直都在、也一直有效,
// 这次补的是**信息暴露**那一面。
//
// 门的判据只有一个:服务端认不认(GET /api/admin/signals 的响应码,见
// ./authGate.ts)。前端不做任何本地令牌判断,探针失败一律锁死。
// 本地开发(非公开部署)下 checkWriteAccess 恒放行,探针直接 200,零摩擦。
//
// 唯独引擎健康度**不**藏在这道门后:它搬去了公开状态页 /status。
// 「引擎还活着吗」是每个订阅方都有权随时知道的事实(信号 feed 的 healthy
// 位、频道沉默、webhook 停投都指向它),藏起来只会让订阅方靠猜;而「哪些
// 档位放开了推送、TG 连败几次、有几个 key」才是运营内部事。
//
// 数据刷新模型:解锁后统一拉 /api/health + /api/admin/signals,手动刷新
// 按钮 + 60s 自动刷新 —— 运营页通常开着不关,数据不能停在打开那一刻。

const AUTO_REFRESH_MS = 60_000;
// 令牌输入是逐字符 onChange。不防抖的话,手打一个 40 字符的令牌会打出 40 次
// /api/admin/signals —— 该路由 perIp 限流 60 次/分钟,而现在整页都吊在这个
// 探针上:一旦 429,运营者会被自己锁在门外,且提示还是「服务端异常」。
const TOKEN_DEBOUNCE_MS = 400;

// Parent sections and their submenus share one navigation model.
const SUB_STORAGE_KEY = "manageSubTabs";

const TAB_STORAGE_KEY = "manageTab";

// 子页签记在 manageSubTabs 里的键（line、pipe 是原来就有的键，沿用）。
const STORE_KEY: Record<SubTab, string> = {
  lines: "line",
  pipes: "pipe",
  wf: "wf",
  health: "health",
};

export default function ManagePage() {
  const [token, setToken] = useState("");
  // 防抖后的令牌 —— 只有它变化才发探针。
  const [probeToken, setProbeToken] = useState("");
  const [probe, setProbe] = useState<Probe>({ kind: "pending" });
  const [overview, setOverview] = useState<AdminSignalOverview | null>(null);
  // 路由矩阵数据(与 overview 同一次 GET,只是额外键)。
  const [routing, setRouting] = useState<RoutingState | null>(null);
  // 信号定义 = 事件类型开关的唯一真相(路由矩阵据此判「通不通」)。
  // 曾经这里存的是 legacy busSettings,而它已不参与任何判定 —— 见 ./routing.ts。
  const [busDefs, setBusDefs] = useState<BusDefLike[] | null>(null);
  const [health, setHealth] = useState<HealthReport | null>(null);
  const [refreshedAt, setRefreshedAt] = useState<number | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  // 初次挂载先读 localStorage 再发请求,避免「无令牌请求 → 锁定 → 令牌
  // 水合后又解锁」的闪烁。
  const hydrated = useRef(false);

  const [tab, setTab] = useState<TabId>("overview");
  // 每个有子页签的 tab 当前开着哪一个（./navigation.ts 的 SUBS）。
  const [subs, setSubs] = useState<Record<SubTab, string>>({
    ...DEFAULT_SUBS,
  });
  const lineSub = subs.lines;
  const pipeSub = subs.pipes;
  const wfSub = subs.wf;
  const healthSub = subs.health;
  // 解锁后令牌框收起 —— 此时它唯一的用途是「换令牌」,却占着首屏一整张卡。
  // 锁定态不受这个开关影响(那时它是页面主角)。
  const [tokenOpen, setTokenOpen] = useState(false);
  const contentRef = useRef<HTMLDivElement>(null);
  const navigationChanged = useRef(false);

  useEffect(() => {
    if (!navigationChanged.current) return;
    navigationChanged.current = false;
    const frame = requestAnimationFrame(() => {
      const content = contentRef.current;
      if (!content) return;
      content.focus({ preventScroll: true });
      const top = content.getBoundingClientRect().top;
      if (top < 80 || top > window.innerHeight / 2) {
        content.scrollIntoView({ block: "start" });
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [tab, subs]);

  useEffect(() => {
    const saved = window.localStorage.getItem("adminToken") ?? "";
    setToken(saved);
    // 存过的令牌不必再等防抖:它不是刚敲进来的。
    setProbeToken(saved);
    const savedTab = window.localStorage.getItem(TAB_STORAGE_KEY);
    if (savedTab && TABS.some((x) => x.id === savedTab)) {
      setTab(savedTab as TabId);
    }
    // 子 tab 同样跨刷新记忆(运营页常开不关,回到上次看的子模块)。
    try {
      const saved = JSON.parse(
        window.localStorage.getItem(SUB_STORAGE_KEY) ?? "{}",
      ) as Record<string, string>;
      const next = { ...DEFAULT_SUBS } as Record<SubTab, string>;
      for (const k of Object.keys(SUBS) as SubTab[]) {
        const v = saved[STORE_KEY[k]];
        if (SUBS[k].some((x) => x.id === v)) next[k] = v;
      }
      setSubs(next);
    } catch {
      // 坏存储:保持默认,不抛。
    }
    hydrated.current = true;
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => setProbeToken(token), TOKEN_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [token]);

  const selectTab = (id: TabId, focusContent = true) => {
    navigationChanged.current = id !== tab && focusContent;
    setTab(id);
    window.localStorage.setItem(TAB_STORAGE_KEY, id);
  };

  const saveToken = (v: string) => {
    setToken(v);
    window.localStorage.setItem("adminToken", v);
  };

  const loadAll = useCallback(async () => {
    if (!hydrated.current) return;
    setRefreshing(true);
    try {
      const ovRes = await fetch("/api/admin/signals", {
        headers: authHeaders(probeToken),
      }).then(async (r) => ({
        status: r.status,
        body: (await r.json()) as AdminSignalOverview & {
          error?: string;
          routing?: RoutingState;
          busDefs?: BusDefLike[];
        },
      }));
      const next = probeFromResponse(ovRes.status, ovRes.body);
      setProbe(next);
      if (next.kind !== "ok") {
        // 锁定时清空既有数据:留着上一把有效令牌的运营数据在内存里、
        // 只是不渲染,是在赌「不渲染」永远不出 bug。
        setOverview(null);
        setRouting(null);
        setBusDefs(null);
        setHealth(null);
        return;
      }
      setOverview(ovRes.body);
      setRouting(ovRes.body.routing ?? null);
      setBusDefs(ovRes.body.busDefs ?? null);
      // 健康度只在解锁后才拉 —— 锁定态一个请求都不该发出去。
      // 公开状态页 /status 才是这份数据对外的正门。
      try {
        setHealth((await (await fetch("/api/health")).json()) as HealthReport);
      } catch {
        // 健康度拿不到不该影响已解锁的运营数据。
        setHealth(null);
      }
      setRefreshedAt(Math.floor(Date.now() / 1000));
    } catch (e) {
      setProbe({
        kind: "error",
        message: e instanceof Error ? e.message : String(e),
      });
      setOverview(null);
      setHealth(null);
    } finally {
      setRefreshing(false);
    }
  }, [probeToken]);

  useEffect(() => {
    void loadAll();
    const timer = setInterval(() => void loadAll(), AUTO_REFRESH_MS);
    return () => clearInterval(timer);
  }, [loadAll]);

  const state = gateState(probe);
  const message = gateMessage(probe, probeToken !== "");

  // 状态条上的 chip 点击:切到承载该区块的 tab(切完区块就在首屏,不必再滚动)。
  const persistSub = (k: SubTab, id: string) => {
    try {
      const cur = JSON.parse(
        window.localStorage.getItem(SUB_STORAGE_KEY) ?? "{}",
      ) as Record<string, string>;
      window.localStorage.setItem(
        SUB_STORAGE_KEY,
        JSON.stringify({ ...cur, [STORE_KEY[k]]: id }),
      );
    } catch {
      window.localStorage.setItem(
        SUB_STORAGE_KEY,
        JSON.stringify({ [STORE_KEY[k]]: id }),
      );
    }
  };
  const selectSub = (k: SubTab, id: string) => {
    if (id !== subs[k]) navigationChanged.current = true;
    setSubs((cur) => ({ ...cur, [k]: id }));
    persistSub(k, id);
  };

  // 区块 id → 大 tab + 子 tab。每次只挂载一个子模块,切完即在首屏,无需滚动。
  const jump = (id: string) => {
    selectTab(SECTION_TAB[id] ?? "lines");
    for (const k of Object.keys(SUBS) as SubTab[]) {
      if (SUBS[k].some((x) => x.id === id)) selectSub(k, id);
    }
    // 告警条件住在 Telegram 子页签里
    if (id === "rules") selectSub("pipes", "tg");
    if (id === "health") selectSub("health", "health-engine");
    if (id === "bus" || id === "moves") selectSub("lines", "events"); // 旧 id 兼容
  };

  const tokenField = (
    <div style={{ flex: "1 1 320px", maxWidth: 480 }}>
      <label
        htmlFor="manage-token"
        className="ds-label"
        style={{
          marginBottom: "var(--s-2)",
          display: "flex",
          gap: "var(--s-2)",
          alignItems: "center",
        }}
      >
        管理令牌(x-admin-token)
        {state === "unlocked" && <Tag variant="up">✅ 已验证</Tag>}
        {state === "locked" && <Tag variant="warn">🔒 已锁定</Tag>}
      </label>
      <input
        id="manage-token"
        className="ds-input ds-input--mono"
        type="password"
        placeholder="x-admin-token"
        value={token}
        onChange={(e) => saveToken(e.target.value)}
        autoComplete="off"
        style={{ width: "100%" }}
      />
      {message && (
        <div className="ds-hint" style={{ marginTop: "var(--s-2)" }}>
          {message}
        </div>
      )}
    </div>
  );

  // 页尾出口:/status 与 /guide 都是「公开但不进导航」的页面,/manage 是它们
  // 的常规入口。锁定态也放同一条 —— 说明书与引擎心跳没有秘密。
  // 描边白底,不加 emoji(emoji 只住在灰底标签/KPI 图标位/12px 小标前缀)。
  const exits = (
    <div
      style={{
        display: "flex",
        gap: "var(--s-2)",
        flexWrap: "wrap",
        marginTop: "var(--s-5)",
      }}
    >
      {/* 「引擎活没活不需要令牌」这句原本占着锁定态一整条琥珀口径条 ——
          它不改变任何读数,收进这枚出口钮的 title 里。 */}
      <Link
        className="ds-btn"
        href="/status"
        title="引擎是否在跑是公开的,不需要管理令牌"
      >
        系统状态页 →
      </Link>
      <Link className="ds-btn" href="/guide">
        功能说明书 →
      </Link>
    </div>
  );

  // 锁定/验证中:只有标题、令牌框、以及一条去公开状态页的出口。
  // 没有 tab、没有 KPI、没有区块骨架 —— 这些标签本身就是运营结构的情报。
  if (state !== "unlocked") {
    return (
      <main className="ds-main" style={{ maxWidth: 620 }}>
        {/* 原来的小标「🔒 运营内部 · 不在导航栏」并进描述句(2026-10-30)。 */}
        <PageHead
          title="运营管理"
          desc="运营内部页，不在导航栏。本页需要管理令牌;令牌只存本浏览器。"
        />
        {/* 「门后是运营结构本身,所以未验证时整页不渲染」是设计理由,不是读数
            告诫 —— 那条琥珀口径条已删,去处见下方出口钮的 title。 */}
        <div className="ds-card" style={{ padding: "var(--s-5)" }}>
          {tokenField}
        </div>
        {exits}
      </main>
    );
  }

  const currentTab = TABS.find((item) => item.id === tab)!;
  const currentSub = hasSubs(tab)
    ? (SUBS[tab] as readonly { id: string; label: string }[]).find(
        (item) => item.id === subs[tab],
      )
    : null;

  return (
    <main className="manage-shell">
      <a className="manage-skip" href="#manage-content">
        跳转到当前模块
      </a>
      <ManageNavigation
        tab={tab}
        subs={subs}
        onTab={selectTab}
        onSub={selectSub}
      />
      <div className="manage-workspace">
        <header className="manage-toolbar">
          <nav aria-label="当前位置">
            <ol className="manage-breadcrumb">
              <li>管理后台</li>
              <li aria-current={currentSub ? undefined : "page"}>
                {currentTab.label}
              </li>
              {currentSub && <li aria-current="page">{currentSub.label}</li>}
            </ol>
          </nav>
          <div className="manage-toolbar__actions">
            {refreshedAt != null && (
              <span className="manage-updated">
                {new Date(refreshedAt * 1000).toLocaleTimeString("zh-CN")} 更新
                · 每分钟自动
              </span>
            )}
            <button
              type="button"
              className="manage-token-toggle"
              aria-expanded={tokenOpen}
              aria-controls="manage-token-panel"
              title="管理令牌已验证，点击更换"
              onClick={() => setTokenOpen((open) => !open)}
            >
              已验证<span aria-hidden="true">{tokenOpen ? "−" : "+"}</span>
            </button>
            <button
              type="button"
              className="ds-btn"
              disabled={refreshing}
              onClick={() => void loadAll()}
            >
              {refreshing ? "刷新中…" : "刷新总览"}
            </button>
          </div>
        </header>

        {tokenOpen && (
          <div id="manage-token-panel" className="ds-card manage-token-panel">
            {tokenField}
          </div>
        )}

        <div
          id="manage-content"
          className="manage-content"
          ref={contentRef}
          tabIndex={-1}
          role="region"
          aria-label={currentSub?.label ?? currentTab.label}
        >
          {tab === "overview" && (
            <>
              <header className="manage-view-head">
                <h2>运营总览</h2>
                <p>集中查看系统运行与业务数据，点击状态卡可进入对应模块。</p>
              </header>
              <StatusStrip health={health} overview={overview} onJump={jump} />
              <div className="manage-overview-section">
                <h3>常用管理</h3>
                <span>从业务目标进入配置</span>
              </div>
              <div className="manage-quicklinks">
                {TABS.filter((item) => item.group === "业务管理").map(
                  (item) => (
                    <button
                      className="manage-quicklink"
                      key={item.id}
                      type="button"
                      onClick={() => selectTab(item.id)}
                    >
                      <ManageIcon name={item.id} />
                      <span>
                        <strong>{item.label}</strong>
                        <small>{item.description}</small>
                      </span>
                      <span aria-hidden="true">→</span>
                    </button>
                  ),
                )}
              </div>
            </>
          )}

          {tab === "lines" && (
            <>
              {lineSub === "line-overview" && (
                <>
                  <header className="manage-view-head">
                    <h2>产出总览</h2>
                    <p>{currentTab.description} 选择下方产出可进入相应配置。</p>
                  </header>
                  <div className="manage-map">
                    <SignalLinesOverview overview={overview} onJump={jump} />
                  </div>
                </>
              )}
              {lineSub === "events" && <EventsSection token={token} />}
              {lineSub === "signals" && (
                <SignalsSection
                  token={token}
                  overview={overview}
                  reload={loadAll}
                />
              )}
              {lineSub === "stories" && <StoriesCard token={token} />}
              {lineSub === "visits" && <PageVisitsCard token={token} />}
              {lineSub === "views" && <ViewsSection />}
              {lineSub === "followdisplay" && (
                <FollowDisplaySection token={token} />
              )}
              {lineSub === "updown" && <UpdownSection token={token} />}
            </>
          )}
          {tab === "pipes" && (
            <>
              {pipeSub === "pipe-overview" && (
                <>
                  <header className="manage-view-head">
                    <h2>管线总览</h2>
                    <p>
                      {currentTab.description}{" "}
                      选择管线查看配置，或通过路由矩阵检查接线。
                    </p>
                  </header>
                  <div className="manage-map">
                    <PipelinesOverview overview={overview} onJump={jump} />
                  </div>
                  <ReferralCard token={token} />
                  <PartnersCard token={token} />
                </>
              )}
              {pipeSub === "routing" && (
                <>
                  <header className="manage-view-head">
                    <h2>路由矩阵</h2>
                    <p>查看信号与管线的连接状态，点击单元格进入对应开关。</p>
                  </header>
                  <div className="manage-map">
                    <RoutingMatrix
                      routing={routing}
                      busDefs={busDefs}
                      channels={overview?.ops.channels ?? null}
                      onJump={jump}
                    />
                  </div>
                </>
              )}
              {pipeSub === "discord" && <DiscordSection token={token} />}
              {pipeSub === "card" && <MarketCardSection token={token} />}
              {pipeSub === "tg" && (
                <>
                  <TgTargetsSection token={token} />
                  <AlertRulesSection token={token} />
                  <HedgeTagCard token={token} />
                </>
              )}
              {pipeSub === "order-engine" && (
                <>
                  <OrderEngineSection token={token} />
                  <VerdictPushCard token={token} />
                </>
              )}
              {pipeSub === "keys" && <KeysSection token={token} />}
              {pipeSub === "x" && <XAccountsSection token={token} />}
            </>
          )}
          {tab === "users" && (
            <>
              <ActivationCard token={token} />
              <UsersSection token={token} />
            </>
          )}
          {tab === "billing" && <BillingSection token={token} />}
          {tab === "billing" && <ApiPlansSection token={token} />}
          {tab === "wf" && (
            <>
              {wfSub === "switches" && (
                <SwitchBoardSection token={token} onJump={jump} />
              )}
              {wfSub === "wf-backtest" && <WalkforwardSection token={token} />}
              {wfSub === "holdings-check" && (
                <>
                  <HoldingsValidationSection token={token} />
                  <MmLeadCard token={token} />
                </>
              )}
              {wfSub === "settlement-check" && (
                <SettlementCrosscheckSection token={token} />
              )}
              {wfSub === "markout-check" && (
                <MarkoutCrosscheckSection token={token} />
              )}
              {wfSub === "signal-health" && (
                <>
                  <SignalHealthSection token={token} />
                  <AbilityListCard token={token} />
                  <SegmentCard token={token} />
                  <FreshLongshotCard token={token} />
                  <LiveEdgeCard token={token} />
                  <AiExplainCard token={token} />
                  <FollowVerdictCard token={token} />
                  <SettleRiskCard token={token} />
                  <MyPositionExitCard token={token} />
                  <PerpsFundingCard token={token} />
                  <PerpsWhaleCard token={token} />
                  <PerpsLiqCard token={token} />
                  <PerpsPairsCard token={token} />
                  <LadderAlertCard token={token} />
                  <NewMarketAlertCard token={token} />
                  <HolderCommentCard token={token} />
                  <IndexCard token={token} />
                </>
              )}
              {wfSub === "order-gates" && (
                <OrderCalibrationSection token={token} group="gates" />
              )}
              {wfSub === "order-effect" && (
                <OrderCalibrationSection token={token} group="effect" />
              )}
              {wfSub === "order-research" && (
                <OrderCalibrationSection token={token} group="research" />
              )}
            </>
          )}
          {tab === "health" && (
            <>
              {healthSub === "health-engine" && (
                <HealthSection health={health} ops={overview?.ops ?? null} />
              )}
              {healthSub === "series" && <SeriesSection token={token} />}
              {healthSub === "storage" && (
                <StorageLedgerSection token={token} />
              )}
            </>
          )}
        </div>
      </div>
    </main>
  );
}

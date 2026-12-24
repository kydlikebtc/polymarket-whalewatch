"use client";

import { useCallback, useEffect, useState } from "react";
import { useLang } from "../i18n";
import Link from "../Link";
import { FreeKeyButton } from "../developers/BuyButton";
import { PageHead, Segmented } from "../ui";
import type { Plan } from "../../lib/users";
import type { TgKinds } from "../../lib/tgTargets";
import { ApiUsagePanel } from "./ApiUsagePanel";
import { MyPositionsPanel } from "./MyPositionsPanel";
import { LadderAlertPanel } from "./LadderAlertPanel";
import { NewMarketAlertPanel } from "./NewMarketAlertPanel";
import { HolderCommentAlertPanel } from "./HolderCommentAlertPanel";
import { WalletGroupsPanel } from "./WalletGroupsPanel";
import { PerpsFundingPanel } from "./PerpsFundingPanel";
import { PerpsWhalePanel } from "./PerpsWhalePanel";
import { PerpsLiqPanel } from "./PerpsLiqPanel";
import { RuleRecordPanel } from "./RuleRecordPanel";
import { SavedScreensPanel } from "./SavedScreensPanel";
import ServiceCenter from "./ServiceCenter";
import ConnectionsPanel from "./ConnectionsPanel";
import { useRouter, useSearchParams } from "next/navigation";
import "./services.css";

// /me 的渲染层。服务端组件只喂身份三件套(见 app/me/page.tsx),订阅与 key
// 都走 self API —— 那两条路由的 owner 一律取自 session,页面传什么 id 都没用。

const PLAN_LABEL: Record<Plan, string> = {
  free: "免费",
  paid: "付费",
  dev: "开发者",
};

// 第一期私聊只推**策略信号**(2026-09-15 产品决定)。
//
// 其余六类(大额成交/聪明钱共识/同批新钱包/市场脉搏/每日战报/周报)在 /me
// **完全隐藏** —— 它们仍照常进公开频道,那边扇出成本恒为 1;搬进私聊则是
// 每人一条,量最大的「大额成交」会直接吃掉单 bot 的消息配额。
//
// ops 在任何 plan 下都不可选(运维通知含自检细节与熔断状态)。
//
// ⚠️ 这里只是不渲染。真闸在服务端:clampKindsForPlan 管 ops 与免费白名单,
// clampStrategyKeys 管档位 —— 绕过前端提交别的 kind 仍会被裁掉。

/** 分区。免费档只有 signals（其余两块服务端 403，不给空 tab）。 */
type MeTab = "membership" | "connections" | "monitoring" | "inbox" | "positions" | "screens" | "signals" | "keys" | "webhooks";

interface SubState {
  kinds: TgKinds;
  active: boolean;
  freeTierOpen: boolean;
  availableStrategies: { key: string; name: string }[];
  /** null = 全部已开放的档；[] = 一档都不收。两者不可混同。 */
  strategyKeys: string[] | null;
}

interface KeyRow {
  id: number;
  label: string;
  tier: string;
  revokedAt: number | null;
  busTypes: string[] | null;
  apiPlan?: string | null;
}

/**
 * key 可自助授予的范围。**镜像 lib/selfServeKeys.SELF_SERVE_SCOPES**，
 * 但不 import 它 —— 那条链会把碰 DB 的模块拖进客户端 bundle。
 * 服务端仍会用 clampSelfServeScopes 兜底，这里少一项只是少个选项、不会漏权。
 * 刻意不含 market / wallet：它们是会按需打上游的能力，只能由 admin 显式发放。
 */
const SELF_SCOPES = [
  { type: "strategy", label: "策略信号" },
  { type: "large", label: "大额成交" },
  { type: "consensus", label: "聪明钱共识" },
  { type: "discovery", label: "聪明钱发现" },
] as const;

const scopeShort = (t: string): string =>
  SELF_SCOPES.find((s) => s.type === t)?.label ?? t;

interface WebhookRow {
  id: number;
  apiKeyId: number;
  keyLabel: string;
  url: string;
  active: boolean;
  consecutiveFailures: number;
  lastError: string | null;
  busTypes: string[] | null;
}

export default function MeView({
  identity,
  chatId,
  plan,
  planUntil,
  keyLimit,
  freeKeyClaim,
  webhookLimit,
  channelUrl,
}: {
  identity: string;
  chatId: string | null;
  plan: Plan;
  planUntil: number | null;
  keyLimit: number;
  /** 能不能领一把 Free 套餐的 key(R19)。 */
  freeKeyClaim: boolean;
  webhookLimit: number;
  channelUrl: string;
}) {
  const { t, lang } = useLang();
  const router = useRouter();
  const searchParams = useSearchParams();
  const [loggingOut, setLoggingOut] = useState(false);
  const [sub, setSub] = useState<SubState | null>(null);
  const [keys, setKeys] = useState<KeyRow[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [newKey, setNewKey] = useState<string | null>(null);
  const [claimedHere, setClaimedHere] = useState(false);
  const [keyLabel, setKeyLabel] = useState("");
  const [keyScopes, setKeyScopes] = useState<string[]>([]);
  const [hooks, setHooks] = useState<WebhookRow[] | null>(null);
  const [hookUrl, setHookUrl] = useState("");
  const [hookKeyId, setHookKeyId] = useState<number | null>(null);
  const [newSecret, setNewSecret] = useState<string | null>(null);
  const [tab, setTab] = useState<MeTab>("membership");
  useEffect(() => {
    const requested = searchParams.get("tab");
    if (["membership", "connections", "monitoring", "inbox", "positions", "screens", "signals", "keys", "webhooks"].includes(requested || "")) setTab(requested as MeTab);
    const refresh = () => router.refresh();
    window.addEventListener("membership-updated", refresh);
    return () => window.removeEventListener("membership-updated", refresh);
  }, [router, searchParams]);

  const load = useCallback(async () => {
    try {
      const [s, k, w] = await Promise.all([
        fetch("/api/me/subscription").then((r) => r.json()),
        fetch("/api/me/keys").then((r) => r.json()),
        fetch("/api/me/webhooks").then((r) => r.json()),
      ]);
      if (!s.error) setSub(s);
      if (!k.error) setKeys(k.keys);
      if (!w.error) setHooks(w.webhooks);
    } catch (e) {
      console.error("[me] load failed:", e);
      setMsg(t("加载失败，请刷新重试"));
    }
  }, [t]);

  useEffect(() => {
    void load();
  }, [load]);

  async function logout() {
    setLoggingOut(true);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
      // 硬跳转而不是 router.push:要让服务端重新读一次 cookie,
      // 否则客户端路由会拿着缓存的已登录态渲染。
      window.location.href = "/login";
    } catch (e) {
      console.error("[me] logout failed:", e);
      setLoggingOut(false);
    }
  }

  /** null 白名单 = 收全部已开放的档，所以未设置时每一档都是勾上的。 */
  function tierChecked(key: string): boolean {
    if (!sub) return false;
    return sub.strategyKeys === null || sub.strategyKeys.includes(key);
  }

  async function toggleTier(key: string) {
    if (!sub) return;
    // null（=全部）展开成具体清单再做增删 —— 否则「取消一档」无从表达。
    const base = sub.strategyKeys ?? sub.availableStrategies.map((x) => x.key);
    const next = base.includes(key)
      ? base.filter((x) => x !== key)
      : [...base, key];

    setSub({ ...sub, strategyKeys: next });
    setSaving(true);
    setMsg(null);
    try {
      const r = await fetch("/api/me/subscription", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        // kinds 固定只开 strategy：第一期私聊不推其余类型。
        body: JSON.stringify({
          kinds: { strategy: next.length > 0 },
          strategyKeys: next,
        }),
      });
      const j = await r.json();
      if (!r.ok) {
        setMsg(j.error ?? t("保存失败"));
        await load(); // 回到服务端认定的状态,不让界面停在乐观更新上
      } else {
        setSub((s) =>
          s
            ? {
                ...s,
                kinds: j.kinds,
                strategyKeys: j.strategyKeys,
                active: true,
              }
            : s,
        );
      }
    } catch (e) {
      console.error("[me] save failed:", e);
      setMsg(t("保存失败"));
      await load();
    } finally {
      setSaving(false);
    }
  }

  async function issueKey() {
    setMsg(null);
    try {
      const r = await fetch("/api/me/keys", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          label: keyLabel.trim(),
          // 空 = 全部自助范围（服务端裁剪，market 永不自助发放）
          scopes: keyScopes.length > 0 ? keyScopes : undefined,
        }),
      });
      const j = await r.json();
      if (!r.ok) return setMsg(j.error ?? t("签发失败"));
      setNewKey(j.key);
      setKeyLabel("");
      setKeyScopes([]);
      await load();
    } catch (e) {
      console.error("[me] issue key failed:", e);
      setMsg(t("签发失败"));
    }
  }

  async function addHook() {
    setMsg(null);
    if (hookKeyId == null) return setMsg(t("请先选择一把 key"));
    try {
      const r = await fetch("/api/me/webhooks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apiKeyId: hookKeyId, url: hookUrl.trim() }),
      });
      const j = await r.json();
      if (!r.ok) return setMsg(j.error ?? t("登记失败"));
      setNewSecret(j.secret);
      setHookUrl("");
      await load();
    } catch (e) {
      console.error("[me] add webhook failed:", e);
      setMsg(t("登记失败"));
    }
  }

  async function hookAction(id: number, action: "enable" | "disable") {
    try {
      await fetch("/api/me/webhooks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, id }),
      });
      await load();
    } catch (e) {
      console.error("[me] webhook action failed:", e);
    }
  }

  async function delHook(id: number) {
    try {
      await fetch(`/api/me/webhooks?id=${id}`, { method: "DELETE" });
      await load();
    } catch (e) {
      console.error("[me] delete webhook failed:", e);
    }
  }

  async function revoke(id: number) {
    try {
      await fetch(`/api/me/keys?id=${id}`, { method: "DELETE" });
      await load();
    } catch (e) {
      console.error("[me] revoke failed:", e);
    }
  }

  const canSubscribe = plan !== "free" || (sub?.freeTierOpen ?? false);
  const activeKeys = (keys ?? []).filter((k) => !k.revokedAt);

  /**
   * 可见分区。权益表决定了各区可用性，所以不给它们留空 tab
   * —— 一个点进去只写着「你没有权限」的分区比没有这个分区更糟。
   */
  const tabs = (
    [
      { value: "signals" as const, label: "信号订阅" },
      // 只买了 API 套餐、没有会员的客户也有 key(Y30):有 key 就有这一栏,签发表单仍看会员配额。
      ...(keyLimit > 0 || activeKeys.length > 0 || freeKeyClaim ? [{ value: "keys" as const, label: "API key" }] : []),
      ...(webhookLimit > 0
        ? [{ value: "webhooks" as const, label: "Webhook" }]
        : []),
    ] satisfies { value: MeTab; label: string }[]
  ).map((x) => ({ value: x.value, label: t(x.label) }));

  // 档位被降级时（付费 → 免费）当前 tab 可能已经不存在，落回第一个。
  const serviceTabs = [
    { value: "membership" as const, label: lang === "zh" ? "会员与订单" : "Membership" },
    { value: "connections" as const, label: lang === "zh" ? "账号连接" : "Connections" },
    { value: "monitoring" as const, label: lang === "zh" ? "监控规则" : "Monitoring" },
    { value: "inbox" as const, label: lang === "zh" ? "通知中心" : "Inbox" },
    // 我的持仓体检(Y16 / T15)。
    { value: "positions" as const, label: lang === "zh" ? "我的持仓" : "My positions" },
    // 机会榜上保存的筛选(Y23 / T14)。
    { value: "screens" as const, label: lang === "zh" ? "保存的筛选" : "Saved screens" },
  ];
  const allTabs = [...serviceTabs, ...tabs];
  const activeTab = allTabs.some((x) => x.value === tab) ? tab : "membership";

  return (
    <main className="ds-main">
      {/* 页头 —— 身份放标题位(见 page.tsx 注释:这是钓鱼自查面,不是装饰)。
          原来的小标「我的账号」与标题位的身份重复,删掉(2026-10-30)。 */}
      <PageHead
        title={identity}
        desc={
          <>
            {t("当前档位：{plan}", { plan: t(PLAN_LABEL[plan]) })}
            {/* 显式传递 locale 而非依赖隐式的机器默认值,避免出现中文句子里的 US 日期格式(如 9/25/2026) */}
            {plan !== "free"
              ? planUntil
                ? ` · ${t("到期：{date}", { date: new Date(planUntil * 1000).toLocaleDateString(lang === "zh" ? "zh-CN" : "en-US") })}`
                : ` · ${t("不到期")}`
              : ""}
            {chatId ? ` · Telegram chat ${chatId}` : ""}
          </>
        }
        actions={
          <button
            className="ds-btn ds-btn--sm"
            onClick={logout}
            disabled={loggingOut}
          >
            {loggingOut ? t("退出中…") : t("退出登录")}
          </button>
        }
      />

      {/* 身份与这句自查**不进 tab**：分区是给「我来做某件事」用的，而
          「这是不是我的账号」是每一屏都该看得见的前提。反向登录流程的镜像
          风险（有人把自己的登录链接发给你）全靠它被发现。 */}
      <div className="ds-callout">
        {lang === "zh" ? "如果上面显示的不是你本人的账号，请立即退出登录。" : "If this is not your account, sign out immediately."}
      </div>

      {/* 反馈条同样常驻：在 A 区触发的错误，不该因为切到 B 区就消失。 */}
      {msg ? (
        <div className="ds-callout ds-callout--warn" role="alert">
          {msg}
        </div>
      ) : null}

      {allTabs.length > 1 ? (
        <div style={{ margin: "var(--s-4) 0 var(--s-3)" }}>
          <Segmented
            options={allTabs}
            value={activeTab}
            onChange={(next) => {
              setTab(next);
              const params = new URLSearchParams(searchParams.toString());
              params.set("tab", next);
              params.delete("connection");
              params.delete("connection_error");
              router.replace(`/me?${params.toString()}`, { scroll: false });
            }}
            ariaLabel={t("账号分区")}
          />
        </div>
      ) : null}

      {activeTab === "connections" && <ConnectionsPanel />}
      {(activeTab === "membership" || activeTab === "monitoring" || activeTab === "inbox") && <ServiceCenter section={activeTab} />}
      {activeTab === "monitoring" && <RuleRecordPanel />}
      {activeTab === "monitoring" && <WalletGroupsPanel />}
      {activeTab === "monitoring" && <PerpsFundingPanel />}
      {activeTab === "monitoring" && <PerpsWhalePanel />}
      {activeTab === "monitoring" && <PerpsLiqPanel />}
      {activeTab === "monitoring" && <LadderAlertPanel />}
      {activeTab === "monitoring" && <NewMarketAlertPanel />}
      {activeTab === "monitoring" && <HolderCommentAlertPanel />}
      {activeTab === "positions" && <MyPositionsPanel />}
      {activeTab === "screens" && <SavedScreensPanel />}

      {/* ---- 信号订阅 --------------------------------------------------- */}
      {activeTab === "signals" ? (
        canSubscribe ? (
          <div className="ds-card" style={{ padding: "var(--s-4)" }}>
            <p className="ds-hint" style={{ marginBottom: "var(--s-3)" }}>
              {lang === "zh" ? "这里管理原有 Telegram 策略订阅。更多事件与 Discord 私信可在“监控规则”中设置。" : "Manage your existing Telegram strategy subscription here. Configure other events and Discord DMs in Monitoring."}
            </p>

            {(sub?.availableStrategies ?? []).length === 0 ? (
              <p className="ds-empty">{t("当前没有对外开放的策略档。")}</p>
            ) : (
              (sub?.availableStrategies ?? []).map((st) => (
                <label
                  key={st.key}
                  style={{ display: "block", marginBottom: "var(--s-2)" }}
                >
                  <input
                    type="checkbox"
                    checked={tierChecked(st.key)}
                    disabled={saving || !sub}
                    onChange={() => void toggleTier(st.key)}
                  />{" "}
                  {st.name}
                  <span
                    className="ds-hint"
                    style={{ marginLeft: "var(--s-2)" }}
                  >
                    {st.key}
                  </span>
                </label>
              ))
            )}
          </div>
        ) : (
          // 免费层白名单为空(默认态):不渲染一排点不动的勾选框,直接给频道入口。
          <div className="ds-card" style={{ padding: "var(--s-4)" }}>
            <p>{t("免费档通过公开频道接收信号，无需逐条订阅。")}</p>
            <p>
              <a className="ds-btn" href={channelUrl} rel="noreferrer">
                {t("加入公开频道")}
              </a>
            </p>
            <p className="ds-hint">
              {t("升级后可开启零延迟私聊推送，并自选接收哪些类型。")}
            </p>
          </div>
        )
      ) : null}

      {/* ---- API key ----------------------------------------------------- */}
      {activeTab === "keys" ? (
        <>
          {newKey ? (
            <div className="ds-callout ds-callout--warn">
              {t("请立即保存，这串明文只显示这一次：")}
              <code className="doc-code" style={{ display: "block" }}>
                {newKey}
              </code>
            </div>
          ) : null}

          <div className="ds-card" style={{ padding: "var(--s-4)" }}>
            {activeKeys.length > 0 ? (
              activeKeys.map((k) => (
                <div key={k.id} style={{ marginBottom: "var(--s-2)" }}>
                  <code className="doc-code">{k.label}</code>{" "}
                  <span className="ds-hint">
                    {k.tier} ·{" "}
                    {k.busTypes === null
                      ? t("全部范围")
                      : k.busTypes.map((x) => t(scopeShort(x))).join("、")}
                  </span>{" "}
                  <button
                    className="ds-btn ds-btn--sm"
                    onClick={() => void revoke(k.id)}
                  >
                    {t("吊销")}
                  </button>
                </div>
              ))
            ) : (
              <p className="ds-empty">{t("还没有 API key。")}</p>
            )}

            {/* 领过一次的这一栏还留着:明文只在这个组件里,列表刷新不能把它冲掉。 */}
            {freeKeyClaim && (claimedHere || !activeKeys.some((k) => k.apiPlan === "free")) ? (
              <div style={{ marginTop: "var(--s-3)" }}>
                <p className="ds-hint">
                  {t("免费 key：信号晚 30 分钟，数据接口近 7 天日线，每分钟 30 次。以后买了 API 套餐，同一把 key 直接升级。")}{" "}
                  <Link href="/developers/pricing">{t("看各档套餐")}</Link>
                </p>
                <FreeKeyButton onClaimed={() => { setClaimedHere(true); void load(); }} />
              </div>
            ) : null}

            {keyLimit > 0 ? (
            <div style={{ marginTop: "var(--s-3)" }}>
              <input
                className="ds-input"
                placeholder={t("给这把 key 起个名字，如 my-bot")}
                value={keyLabel}
                onChange={(e) => setKeyLabel(e.target.value)}
              />
              <div style={{ margin: "var(--s-2) 0" }}>
                {SELF_SCOPES.map((sc) => (
                  <label
                    key={sc.type}
                    style={{
                      marginRight: "var(--s-3)",
                      display: "inline-block",
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={keyScopes.includes(sc.type)}
                      onChange={(e) =>
                        setKeyScopes((prev) =>
                          e.target.checked
                            ? [...prev, sc.type]
                            : prev.filter((x) => x !== sc.type),
                        )
                      }
                    />{" "}
                    {t(sc.label)}
                  </label>
                ))}
              </div>
              <p className="ds-hint">
                {t(
                  "不勾选 = 全部范围。市场深度卡需单独申请（它会消耗上游配额）。",
                )}
              </p>
              <button
                className="ds-btn ds-btn--sm"
                disabled={!keyLabel.trim()}
                onClick={() => void issueKey()}
              >
                {t("签发新 key")}
              </button>
            </div>
            ) : null}
          </div>
          {/* 多了或少了一把 key 就重新读:刚领到的 key 马上有一行。 */}
          <ApiUsagePanel key={activeKeys.length} />
        </>
      ) : null}

      {/* ---- Webhook ----------------------------------------------------- */}
      {activeTab === "webhooks" ? (
        <>
          {newSecret ? (
            <div className="ds-callout ds-callout--warn">
              {t("签名密钥只显示这一次，请立即保存：")}
              <code className="doc-code" style={{ display: "block" }}>
                {newSecret}
              </code>
            </div>
          ) : null}

          <div className="ds-card" style={{ padding: "var(--s-4)" }}>
            {hooks && hooks.length > 0 ? (
              hooks.map((w) => (
                <div key={w.id} style={{ marginBottom: "var(--s-2)" }}>
                  <code className="doc-code">{w.url}</code>{" "}
                  <span className="ds-hint">
                    {w.keyLabel} · {w.active ? t("启用中") : t("已停用")}
                    {w.consecutiveFailures > 0
                      ? ` · ${t("连续失败 {n} 次", { n: w.consecutiveFailures })}`
                      : ""}
                  </span>{" "}
                  <button
                    className="ds-btn ds-btn--sm"
                    onClick={() =>
                      void hookAction(w.id, w.active ? "disable" : "enable")
                    }
                  >
                    {w.active ? t("停用") : t("启用")}
                  </button>{" "}
                  <button
                    className="ds-btn ds-btn--sm"
                    onClick={() => void delHook(w.id)}
                  >
                    {t("删除")}
                  </button>
                </div>
              ))
            ) : (
              <p className="ds-empty">{t("还没有 webhook 端点。")}</p>
            )}

            {activeKeys.length === 0 ? (
              <p className="ds-hint">
                {t("Webhook 挂在 API key 上 —— 先签发一把 key。")}
              </p>
            ) : (
              <div style={{ marginTop: "var(--s-3)" }}>
                <select
                  className="ds-input"
                  value={hookKeyId ?? ""}
                  onChange={(e) =>
                    setHookKeyId(e.target.value ? Number(e.target.value) : null)
                  }
                >
                  <option value="">{t("选择一把 key")}</option>
                  {activeKeys.map((k) => (
                    <option key={k.id} value={k.id}>
                      {k.label}
                    </option>
                  ))}
                </select>{" "}
                <input
                  className="ds-input"
                  placeholder="https://your.server/hook"
                  value={hookUrl}
                  onChange={(e) => setHookUrl(e.target.value)}
                />{" "}
                <button
                  className="ds-btn ds-btn--sm"
                  disabled={!hookUrl.trim() || hookKeyId == null}
                  onClick={() => void addHook()}
                >
                  {t("登记端点")}
                </button>
                <p className="ds-hint">
                  {t("必须是 https —— 事件体含市场、钱包与金额，不走明文。")}
                </p>
              </div>
            )}
          </div>
        </>
      ) : null}
    </main>
  );
}

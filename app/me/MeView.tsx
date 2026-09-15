"use client";

import { useCallback, useEffect, useState } from "react";
import { useLang } from "../i18n";
import type { Plan } from "../../lib/users";
import type { TgKinds } from "../../lib/tgTargets";

// /me 的渲染层。服务端组件只喂身份三件套(见 app/me/page.tsx),订阅与 key
// 都走 self API —— 那两条路由的 owner 一律取自 session,页面传什么 id 都没用。

const PLAN_LABEL: Record<Plan, string> = {
  free: "免费",
  paid: "付费",
  dev: "开发者",
};

/** 展示名镜像 lib/tgTargets.TG_KINDS,但**不含 ops** —— 它对任何 plan 都封禁。 */
const KIND_LABEL: { kind: keyof TgKinds; label: string; hint: string }[] = [
  { kind: "large", label: "🐳 大额成交", hint: "单笔达阈值的大单/巨鲸/聪明钱" },
  { kind: "consensus", label: "🔥 聪明钱共识", hint: "多个白名单钱包同向买入" },
  {
    kind: "cohort",
    label: "🐣 同批新钱包",
    hint: "几乎同时出生的新钱包同向买入",
  },
  { kind: "strategy", label: "📡 策略信号", hint: "策略档位的进出场信号" },
  { kind: "pulse", label: "📊 市场脉搏日榜", hint: "每日一条市场汇总" },
  { kind: "scorecard", label: "📋 每日战报", hint: "昨日结算的告警,赢输都列" },
  { kind: "weekly", label: "📊 周报成绩单", hint: "每周一条近 7 天纸面战绩" },
];

interface SubState {
  kinds: TgKinds;
  active: boolean;
  freeTierOpen: boolean;
}

interface KeyRow {
  id: number;
  label: string;
  tier: string;
  revokedAt: number | null;
}

export default function MeView({
  identity,
  chatId,
  plan,
  channelUrl,
}: {
  identity: string;
  chatId: string | null;
  plan: Plan;
  channelUrl: string;
}) {
  const { t } = useLang();
  const [loggingOut, setLoggingOut] = useState(false);
  const [sub, setSub] = useState<SubState | null>(null);
  const [keys, setKeys] = useState<KeyRow[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [newKey, setNewKey] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [s, k] = await Promise.all([
        fetch("/api/me/subscription").then((r) => r.json()),
        fetch("/api/me/keys").then((r) => r.json()),
      ]);
      if (!s.error) setSub(s);
      if (!k.error) setKeys(k.keys);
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

  async function toggle(kind: keyof TgKinds) {
    if (!sub) return;
    const next = { ...sub.kinds, [kind]: !sub.kinds[kind] };
    setSub({ ...sub, kinds: next });
    setSaving(true);
    setMsg(null);
    try {
      const r = await fetch("/api/me/subscription", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kinds: next }),
      });
      const j = await r.json();
      if (!r.ok) {
        setMsg(j.error ?? t("保存失败"));
        await load(); // 回到服务端认定的状态,不让界面停在乐观更新上
      } else {
        setSub((s) => (s ? { ...s, kinds: j.kinds, active: true } : s));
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
        body: JSON.stringify({ label: `key-${Date.now() % 100000}` }),
      });
      const j = await r.json();
      if (!r.ok) return setMsg(j.error ?? t("签发失败"));
      setNewKey(j.key);
      await load();
    } catch (e) {
      console.error("[me] issue key failed:", e);
      setMsg(t("签发失败"));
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

  return (
    <main className="ds-main">
      <header className="page-head">
        <div>
          <div className="page-head__eyebrow">
            <span aria-hidden>👤</span>
            <span>{t("我的账号")}</span>
          </div>
          {/* 身份放标题位 —— 见 page.tsx 注释:这是钓鱼自查面,不是装饰。 */}
          <h1 className="page-head__title">{identity}</h1>
          <p className="page-head__desc">
            {t("当前档位：{plan}", { plan: t(PLAN_LABEL[plan]) })}
            {chatId ? ` · Telegram chat ${chatId}` : ""}
          </p>
        </div>
        <div className="page-head__actions">
          <button
            className="ds-btn ds-btn--sm"
            onClick={logout}
            disabled={loggingOut}
          >
            {loggingOut ? t("退出中…") : t("退出登录")}
          </button>
        </div>
      </header>

      <div className="ds-callout">
        {t("如果上面显示的不是你本人的 Telegram 账号，请立即退出登录。")}
      </div>

      {msg ? (
        <div className="ds-callout ds-callout--warn" role="alert">
          {msg}
        </div>
      ) : null}

      <h2 className="ds-label" style={{ marginTop: "var(--s-5)" }}>
        {t("信号订阅")}
      </h2>

      {canSubscribe ? (
        <div className="ds-card" style={{ padding: "var(--s-4)" }}>
          {KIND_LABEL.map((k) => (
            <label
              key={k.kind}
              style={{ display: "block", marginBottom: "var(--s-2)" }}
            >
              <input
                type="checkbox"
                checked={sub?.kinds[k.kind] ?? false}
                disabled={saving || !sub}
                onChange={() => void toggle(k.kind)}
              />{" "}
              {t(k.label)}
              <span className="ds-hint" style={{ marginLeft: "var(--s-2)" }}>
                {t(k.hint)}
              </span>
            </label>
          ))}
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
      )}

      <h2 className="ds-label" style={{ marginTop: "var(--s-5)" }}>
        {t("API key")}
      </h2>

      {newKey ? (
        <div className="ds-callout ds-callout--warn">
          {t("请立即保存，这串明文只显示这一次：")}
          <code className="doc-code" style={{ display: "block" }}>
            {newKey}
          </code>
        </div>
      ) : null}

      <div className="ds-card" style={{ padding: "var(--s-4)" }}>
        {keys && keys.filter((k) => !k.revokedAt).length > 0 ? (
          keys
            .filter((k) => !k.revokedAt)
            .map((k) => (
              <div key={k.id} style={{ marginBottom: "var(--s-2)" }}>
                <code className="doc-code">{k.label}</code>{" "}
                <span className="ds-hint">{k.tier}</span>{" "}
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

        {/* 免费档不提供 key。这里只是藏按钮 —— 真闸在 POST /api/me/keys
            (免费档 403),绕过前端直接请求同样被拒。
            已有的存量 key 仍然列出并可吊销:不主动打断可能在用的人。 */}
        {plan === "free" ? (
          <p className="ds-hint">
            {t("免费档不提供 API key，升级后可领取。")}
          </p>
        ) : (
          <button className="ds-btn ds-btn--sm" onClick={() => void issueKey()}>
            {t("签发新 key")}
          </button>
        )}
      </div>
    </main>
  );
}

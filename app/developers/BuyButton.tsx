"use client";

import { useRef, useState } from "react";
import { useLang } from "../i18n";

// 价格页的两种按钮(Y30,T23):买 API 套餐(和 /me 会员订单同一条接口 /api/me/billing),领免费 key
// (/api/me/keys/free)。没登录回 401 时提示去登录;免费 key 的明文只显示这一次。

async function post<T>(url: string, body: unknown): Promise<T> {
  const r = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const err = new Error(
      typeof j.error === "string" ? j.error : `HTTP ${r.status}`,
    ) as Error & { status?: number };
    err.status = r.status;
    throw err;
  }
  return j as T;
}

export function BuyButton({
  productId,
  providers,
}: {
  productId: string;
  providers: ("manual" | "stripe")[];
}) {
  const { t } = useLang();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const attempt = useRef<Record<string, string>>({});
  async function buy(provider: "manual" | "stripe") {
    setBusy(true);
    setMsg("");
    try {
      const requestId = (attempt.current[provider] ??= crypto.randomUUID());
      const r = await post<{ checkoutUrl?: string }>("/api/me/billing", {
        action: "order",
        productId,
        provider,
        requestId,
      });
      if (r.checkoutUrl) window.location.assign(r.checkoutUrl);
      else
        setMsg(
          t(
            "订单已创建：到个人页「会员与订单」按订单里的说明付款，到账后套餐生效。",
          ),
        );
    } catch (e) {
      const status = (e as { status?: number }).status;
      setMsg(
        status === 401
          ? t("先登录再购买（右上角「登录」）。")
          : e instanceof Error
            ? e.message
            : String(e),
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="dev-buy">
      {providers.map((p) => (
        <button
          key={p}
          className="ds-btn ds-btn--primary ds-btn--sm"
          disabled={busy}
          onClick={() => void buy(p)}
        >
          {p === "stripe" ? t("在线付款") : t("创建付款订单")}
        </button>
      ))}
      {msg ? <p className="ds-hint">{msg}</p> : null}
    </div>
  );
}

export function FreeKeyButton() {
  const { t } = useLang();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [key, setKey] = useState("");
  async function claim() {
    setBusy(true);
    setMsg("");
    try {
      const r = await post<{ key: string }>("/api/me/keys/free", {});
      setKey(r.key);
    } catch (e) {
      const status = (e as { status?: number }).status;
      setMsg(
        status === 401
          ? t("先登录再领（右上角「登录」）。")
          : e instanceof Error
            ? e.message
            : String(e),
      );
    } finally {
      setBusy(false);
    }
  }
  if (key) {
    return (
      <div className="ds-callout ds-callout--warn dev-buy">
        {t("请立即保存，这串明文只显示这一次：")}
        <code
          className="doc-code"
          style={{ display: "block", overflowWrap: "anywhere" }}
        >
          {key}
        </code>
      </div>
    );
  }
  return (
    <div className="dev-buy">
      <button
        className="ds-btn ds-btn--primary ds-btn--sm"
        disabled={busy}
        onClick={() => void claim()}
      >
        {t("领免费 key")}
      </button>
      {msg ? <p className="ds-hint">{msg}</p> : null}
    </div>
  );
}

"use client";

import { useCallback, useEffect, useState } from "react";
import type {
  MeGroupViewResponse,
  MeGroupsResponse,
} from "../api/me/groups/route";
import type { WalletGroupView } from "../../lib/walletGroups";
import { GroupView } from "../groups/GroupView";
import { useLang } from "../i18n";

// 个人页「监控规则」里的「钱包分组」（Y17 / T40，lib/walletGroups.ts）：自建钱包分组，按组看合计持仓、几个钱包都
// 持有的市场、最近的大单；监控规则里可以选一个分组（组里任何一个钱包命中就通知）。公开分享每组一个开关，默认关。

async function call<T>(url: string, body?: unknown): Promise<T> {
  const r = await fetch(
    url,
    body
      ? {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }
      : { cache: "no-store" },
  );
  const j = await r.json();
  if (!r.ok)
    throw new Error(typeof j.error === "string" ? j.error : `HTTP ${r.status}`);
  return j as T;
}

const short = (w: string) => `${w.slice(0, 6)}…${w.slice(-4)}`;

export function WalletGroupsPanel() {
  const { lang } = useLang();
  const zh = lang === "zh";
  const text = (a: string, b: string) => (zh ? a : b);
  const [data, setData] = useState<MeGroupsResponse | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState("");
  const [wallets, setWallets] = useState("");
  const [adding, setAdding] = useState<Record<number, string>>({});
  const [open, setOpen] = useState<number | null>(null);
  const [view, setView] = useState<WalletGroupView | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await call<MeGroupsResponse>("/api/me/groups"));
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const showView = useCallback(async (id: number | null) => {
    setOpen(id);
    setView(null);
    if (id == null) return;
    try {
      setView(
        (await call<MeGroupViewResponse>(`/api/me/groups?id=${id}`)).view,
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  async function act(body: Record<string, unknown>, after?: () => void) {
    setBusy(true);
    setError("");
    try {
      setData(await call<MeGroupsResponse>("/api/me/groups", body));
      after?.();
      if (open != null && body.id === open) void showView(open);
      window.dispatchEvent(new Event("wallet-groups-updated"));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  if (!data && !error) return null;
  const groups = data?.groups ?? [];
  const limits = data?.limits ?? { groups: 5, wallets: 50 };
  const origin = typeof window === "undefined" ? "" : window.location.origin;

  return (
    <section
      id="wallet-groups"
      className="ds-card"
      style={{ padding: "var(--s-4)" }}
    >
      <h3>{text("钱包分组", "Wallet groups")}</h3>
      <p className="ds-hint">
        {text(
          `把关心的钱包编成组（最多 ${limits.groups} 组，每组 ${limits.wallets} 个），按组看合计持仓、几个钱包都持有的市场和最近的大单。上面的监控规则里可以选一个分组：组里任何一个钱包命中就通知。公开分享默认关，打开后有一个只读链接，关掉后链接失效。`,
          `Group the wallets you follow (up to ${limits.groups} groups of ${limits.wallets}) and see combined holdings, markets several of them hold, and recent big trades. A monitoring rule above can point at a group: any wallet in it triggers the rule. Sharing is off by default; turning it on gives a read-only link that stops working when you turn it off.`,
        )}
      </p>
      {error && (
        <div className="ds-callout ds-callout--warn" role="alert">
          {error}
        </div>
      )}
      {groups.map((g) => (
        <div key={g.id} className="wallet-groups__item">
          <div className="wallet-groups__row">
            <strong>{g.name}</strong>
            <span className="muted">
              {text(
                `${g.wallets.length} 个钱包`,
                `${g.wallets.length} wallets`,
              )}
            </span>
            <button
              className="ds-btn ds-btn--sm"
              onClick={() => void showView(open === g.id ? null : g.id)}
            >
              {open === g.id ? text("收起", "Hide") : text("看这一组", "View")}
            </button>
            <label>
              <input
                type="checkbox"
                checked={g.public}
                disabled={busy}
                onChange={(e) =>
                  void act({ action: "public", id: g.id, on: e.target.checked })
                }
              />{" "}
              {text("公开分享", "Share publicly")}
            </label>
            <button
              className="ds-btn ds-btn--sm"
              disabled={busy}
              onClick={() => {
                const next = window.prompt(text("新名字", "New name"), g.name);
                if (next != null)
                  void act({ action: "rename", id: g.id, name: next });
              }}
            >
              {text("改名", "Rename")}
            </button>
            <button
              className="ds-btn ds-btn--sm"
              disabled={busy}
              onClick={() => {
                if (
                  window.confirm(
                    text(
                      `删掉分组「${g.name}」？`,
                      `Delete group “${g.name}”?`,
                    ),
                  )
                )
                  void act({ action: "delete", id: g.id });
              }}
            >
              {text("删除", "Delete")}
            </button>
          </div>
          {g.public && g.shareToken && (
            <p className="ds-hint" style={{ margin: "var(--s-1) 0" }}>
              {text("分享链接：", "Share link: ")}
              <a
                href={`/groups/${g.shareToken}`}
                style={{ wordBreak: "break-all" }}
              >
                {origin}/groups/{g.shareToken}
              </a>
            </p>
          )}
          <div className="wallet-groups__chips">
            {g.wallets.map((w) => (
              <span key={w} className="ds-tag">
                <a href={`/wallet/${w}`}>{short(w)}</a>{" "}
                <button
                  className="ds-btn ds-btn--sm"
                  style={{ padding: "0 4px", minHeight: 0 }}
                  aria-label={text("移出", "Remove")}
                  disabled={busy}
                  onClick={() =>
                    void act({ action: "remove", id: g.id, wallet: w })
                  }
                >
                  ×
                </button>
              </span>
            ))}
          </div>
          {g.wallets.length < limits.wallets && (
            <form
              className="wallet-groups__row"
              onSubmit={(e) => {
                e.preventDefault();
                void act(
                  { action: "add", id: g.id, wallets: adding[g.id] ?? "" },
                  () => setAdding((a) => ({ ...a, [g.id]: "" })),
                );
              }}
            >
              <input
                className="ds-input"
                style={{ flex: "1 1 260px" }}
                placeholder={text(
                  "粘贴钱包地址，可以一次几个",
                  "Paste wallet addresses, several at once",
                )}
                value={adding[g.id] ?? ""}
                onChange={(e) =>
                  setAdding((a) => ({ ...a, [g.id]: e.target.value }))
                }
              />
              <button
                className="ds-btn ds-btn--sm"
                disabled={busy || !(adding[g.id] ?? "").trim()}
              >
                {text("加进来", "Add")}
              </button>
            </form>
          )}
          {open === g.id &&
            (view ? (
              <div style={{ marginTop: "var(--s-3)" }}>
                <GroupView view={view} />
              </div>
            ) : (
              <p className="ds-empty">{text("加载中…", "Loading…")}</p>
            ))}
        </div>
      ))}
      {groups.length < limits.groups && (
        <form
          className="service-form"
          onSubmit={(e) => {
            e.preventDefault();
            void act({ action: "create", name, wallets }, () => {
              setName("");
              setWallets("");
            });
          }}
        >
          <label>
            {text("新分组名", "New group name")}
            <input
              className="ds-input"
              required
              maxLength={40}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <label>
            {text(
              "钱包地址（可留空，逗号或换行分开）",
              "Wallet addresses (optional, comma or newline separated)",
            )}
            <textarea
              className="ds-input"
              rows={3}
              value={wallets}
              onChange={(e) => setWallets(e.target.value)}
            />
          </label>
          <button className="ds-btn" disabled={busy || !name.trim()}>
            {text("建分组", "Create group")}
          </button>
        </form>
      )}
    </section>
  );
}

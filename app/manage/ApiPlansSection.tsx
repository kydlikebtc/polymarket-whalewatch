"use client";

import { useCallback, useEffect, useState } from "react";
import {
  API_PLAN_IDS,
  API_PLAN_LABEL,
  type ApiPlan,
  type ApiPlanId,
  type ApiPlans,
} from "../../lib/apiPlans";
import type { ApiSaleReadiness } from "../../lib/apiSale";
import type { ApiCustomerRow, UsagePlanSource } from "../../lib/apiUsageView";
import { authHeaders } from "./shared";

// /manage「会员账单」里的「API 套餐」(Y30,T21)。改五个套餐的限速、深度、能力和显示价位;
// 给一把 key 直接指定套餐(Business、Enterprise 这类面议客户走这条)。真正的售价是上面
// 「商品配置」里类别为「API 套餐」的商品。

const BOOLS: [keyof ApiPlan, string][] = [
  ["realtimeSignals", "实时信号"],
  ["stream", "实时流"],
  ["webhook", "Webhook"],
  ["walletIntel", "钱包情报"],
  ["commercial", "可商用"],
  ["attribution", "要求署名"],
];

const SOURCE_LABEL: Record<UsagePlanSource, string> = {
  key: "指定",
  grant: "购买",
  member: "会员折算",
};

type SwitchKey = "api_business_open" | "api_free_keys_open";

const SWITCHES: [SwitchKey, string, string][] = [
  [
    "api_business_open",
    "Business 套餐开卖",
    "介绍页上 Business 出现购买按钮（关着写「联系我们」）。条款页现在是草稿，站点所有者确认条款之前别开。",
  ],
  [
    "api_free_keys_open",
    "免费 API key",
    "登录用户在价格页和「我的 → API key」一人能领一把（延迟档，每分钟 30 次；所有免费 key 合起来每分钟 600 次）。默认开着；关掉后不再发新的，已经领的照用。",
  ],
];

export default function ApiPlansSection({ token }: { token: string }) {
  const [plans, setPlans] = useState<ApiPlans | null>(null);
  const [customers, setCustomers] = useState<ApiCustomerRow[] | null>(null);
  const [switches, setSwitches] = useState<Record<SwitchKey, boolean> | null>(
    null,
  );
  const [sale, setSale] = useState<ApiSaleReadiness | null>(null);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [keyId, setKeyId] = useState("");
  const [keyPlan, setKeyPlan] = useState<ApiPlanId | "">("");

  const load = useCallback(async () => {
    try {
      const r = await fetch("/api/admin/api-plans", {
        headers: authHeaders(token),
        cache: "no-store",
      });
      const v = await r.json();
      if (!r.ok) throw new Error(v.error || "加载失败");
      setPlans(v.plans);
      setCustomers(v.customers ?? []);
      setSwitches(v.switches ?? null);
      setSale(v.sale ?? null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "加载失败");
    }
  }, [token]);
  useEffect(() => {
    void load();
  }, [load]);

  async function post(body: unknown, done: string) {
    setBusy(true);
    setError("");
    setNote("");
    try {
      const r = await fetch("/api/admin/api-plans", {
        method: "POST",
        headers: { ...authHeaders(token), "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const v = await r.json();
      if (!r.ok) throw new Error(v.error || "操作失败");
      if (v.plans) setPlans(v.plans);
      if (v.switches) setSwitches(v.switches);
      setNote(done);
    } catch (e) {
      setError(e instanceof Error ? e.message : "操作失败");
    } finally {
      setBusy(false);
    }
  }

  const edit = (id: ApiPlanId, patch: Partial<ApiPlan>) =>
    plans && setPlans({ ...plans, [id]: { ...plans[id], ...patch } });

  return (
    <section className="ds-card" style={{ padding: "var(--s-4)" }}>
      <h3>API 套餐</h3>
      <p className="ds-hint">
        key 没有指定套餐、主人也没买 API
        套餐时，按老规则走（跟着主人的会员），一个字节都不变。指定成 Free 的
        key（自己领的也是）在主人买了更高的套餐以后按买的算。
      </p>
      {switches && (
        <div style={{ margin: "var(--s-3) 0" }}>
          {SWITCHES.map(([k, label, hint]) => (
            <label
              key={k}
              style={{ display: "block", marginBottom: "var(--s-2)" }}
            >
              <input
                type="checkbox"
                checked={switches[k]}
                disabled={busy}
                onChange={(e) =>
                  void post(
                    { action: "setSwitch", key: k, open: e.target.checked },
                    `${label}已${e.target.checked ? "打开" : "关闭"}`,
                  )
                }
              />{" "}
              {label}（{switches[k] ? "开" : "关"}）
              <span className="ds-hint"> · {hint}</span>
            </label>
          ))}
        </div>
      )}
      {sale && (
        <div className="ds-callout" style={{ marginBottom: "var(--s-3)" }}>
          <strong>
            {sale.onSale
              ? "$29 档已经在卖"
              : sale.ready
                ? "$29 档可以开卖了：在上面的商品配置里上架「API 套餐 · Hobby」，再开一种付款方式"
                : "$29 档什么时候开卖：下面三条都打勾的那天，运维消息会提醒你一次"}
          </strong>
          <ul
            style={{ margin: "var(--s-2) 0 0", padding: 0, listStyle: "none" }}
          >
            {sale.checks.map((c) => (
              <li key={c.id}>
                {c.ok ? "✓" : "○"} {c.label}
                <span className="ds-hint"> · {c.text}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {error && (
        <div className="ds-callout ds-callout--warn" role="alert">
          {error}
        </div>
      )}
      {note && <p className="ds-callout">{note}</p>}
      {plans && (
        <div className="ds-table-wrap">
          <table className="ds-table">
            <thead>
              <tr>
                <th>套餐</th>
                <th className="is-right">每分钟</th>
                <th>历史深度</th>
                <th className="is-right">流连接</th>
                {BOOLS.map(([, label]) => (
                  <th key={label}>{label}</th>
                ))}
                <th className="is-right">显示价位 $/月</th>
              </tr>
            </thead>
            <tbody>
              {API_PLAN_IDS.map((id) => {
                const p = plans[id];
                return (
                  <tr key={id}>
                    <td>{API_PLAN_LABEL[id]}</td>
                    <td className="is-right">
                      <input
                        className="ds-input"
                        style={{ width: 90 }}
                        type="number"
                        min={1}
                        value={p.ratePerMin}
                        onChange={(e) =>
                          edit(id, { ratePerMin: Number(e.target.value) })
                        }
                      />
                    </td>
                    <td>
                      <select
                        className="ds-input"
                        value={p.dataDepth}
                        onChange={(e) =>
                          edit(id, {
                            dataDepth: e.target.value as ApiPlan["dataDepth"],
                          })
                        }
                      >
                        <option value="free">日线 7 天</option>
                        <option value="paid">小时线 90 天</option>
                        <option value="dev">5 分钟线 全部</option>
                      </select>
                    </td>
                    <td className="is-right">
                      <input
                        className="ds-input"
                        style={{ width: 64 }}
                        type="number"
                        min={0}
                        value={p.streamConnections}
                        onChange={(e) =>
                          edit(id, {
                            streamConnections: Number(e.target.value),
                          })
                        }
                      />
                    </td>
                    {BOOLS.map(([k, label]) => (
                      <td key={label}>
                        <input
                          type="checkbox"
                          aria-label={`${API_PLAN_LABEL[id]} ${label}`}
                          checked={Boolean(p[k])}
                          onChange={(e) => edit(id, { [k]: e.target.checked })}
                        />
                      </td>
                    ))}
                    <td className="is-right">
                      <input
                        className="ds-input"
                        style={{ width: 90 }}
                        type="number"
                        min={0}
                        placeholder="面议"
                        value={p.listPriceUsd ?? ""}
                        onChange={(e) =>
                          edit(id, {
                            listPriceUsd:
                              e.target.value === ""
                                ? null
                                : Number(e.target.value),
                          })
                        }
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <div className="service-links" style={{ marginTop: "var(--s-3)" }}>
        <button
          className="ds-btn ds-btn--primary"
          disabled={busy || !plans}
          onClick={() =>
            void post({ action: "savePlans", plans }, "套餐已保存")
          }
        >
          保存套餐
        </button>
        <button className="ds-btn" disabled={busy} onClick={() => void load()}>
          放弃改动
        </button>
      </div>
      <form
        className="service-grid"
        style={{ marginTop: "var(--s-4)" }}
        onSubmit={(e) => {
          e.preventDefault();
          void post(
            {
              action: "setKeyPlan",
              keyId: Number(keyId),
              apiPlan: keyPlan || null,
            },
            keyPlan
              ? `key #${keyId} 指定为 ${API_PLAN_LABEL[keyPlan]}`
              : `key #${keyId} 的指定已清掉`,
          );
        }}
      >
        <label>
          key 编号
          <input
            className="ds-input"
            required
            type="number"
            min={1}
            value={keyId}
            onChange={(e) => setKeyId(e.target.value)}
          />
        </label>
        <label>
          指定套餐
          <select
            className="ds-input"
            value={keyPlan}
            onChange={(e) => setKeyPlan(e.target.value as ApiPlanId | "")}
          >
            <option value="">不指定（看购买 / 老规则）</option>
            {API_PLAN_IDS.map((id) => (
              <option key={id} value={id}>
                {API_PLAN_LABEL[id]}
              </option>
            ))}
          </select>
        </label>
        <button className="ds-btn" disabled={busy || !keyId}>
          保存
        </button>
      </form>
      <h3 style={{ marginTop: "var(--s-5)" }}>API 客户</h3>
      <p className="ds-hint">
        每把没吊销的 key 一行，30 天调用多的在前。套餐来源：指定 =
        上面这张表直接给的；购买 = 主人买的 API 套餐；会员折算 = 老 key
        按主人的会员档折算（只用于钱包情报这类新能力，老接口照旧）。
        调用数每分钟写一次库。
      </p>
      {customers && customers.length === 0 && (
        <p className="ds-empty">还没有 key。</p>
      )}
      {customers && customers.length > 0 && (
        <div className="ds-table-wrap">
          <table className="ds-table">
            <thead>
              <tr>
                <th>key</th>
                <th>主人</th>
                <th>套餐</th>
                <th className="num">30 天调用</th>
                <th>最后使用</th>
                <th>商用</th>
                <th>Webhook</th>
              </tr>
            </thead>
            <tbody>
              {customers.map((c) => (
                <tr key={c.id}>
                  <td>
                    #{c.id} <code className="doc-code">{c.label}</code>
                  </td>
                  <td>
                    {c.ownerName ?? "—"}
                    {c.ownerUserId != null ? (
                      <span className="ds-hint"> · 用户 {c.ownerUserId}</span>
                    ) : null}
                  </td>
                  <td>
                    {c.plan ? (
                      <>
                        {API_PLAN_LABEL[c.plan.id]}{" "}
                        <span className="ds-hint">
                          {SOURCE_LABEL[c.plan.source]}
                          {c.plan.until != null
                            ? ` · 到 ${new Date(c.plan.until * 1000).toISOString().slice(0, 10)}`
                            : ""}
                        </span>
                      </>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="num">{c.calls30d.toLocaleString("en-US")}</td>
                  <td>
                    {c.lastUsedAt != null
                      ? new Date(c.lastUsedAt * 1000)
                          .toISOString()
                          .slice(0, 16)
                          .replace("T", " ")
                      : "—"}
                  </td>
                  <td>{c.plan?.commercial ? "是" : "否"}</td>
                  <td>
                    {c.webhooks > 0 ? c.webhooks : "—"}
                    {c.webhookBlockedByPlan ? (
                      <span className="ds-hint"> · 套餐不含，投递时跳过</span>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

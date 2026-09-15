"use client";

import { useCallback, useEffect, useState } from "react";
import type { TgKinds } from "../../lib/tgTargets";
import type { Plan, UserStatus } from "../../lib/users";
import { SectionHead } from "./bits";
import { authHeaders, timeText } from "./shared";
import { clipError, sectionView } from "./sectionGate";

// 区块:👤 订阅者(2026-09-15 用户体系批次 4)。
//
// **没有这个区块,批次 1-3 的三个能力就不可达**:createDevUser 没有入口、
// plan 与 status 改不动、免费层白名单永远停在默认的「全关」。
// 「改动必须同步 /manage」这条纪律说的正是这种情况。
//
// 三档 plan 的来源刻意不同:free 只能由 TG 登录自助产生;paid / dev 只能从
// 这里写入。页面上因此没有「新建免费用户」这种按钮 —— 那条路径不该存在。

interface UserRow {
  id: number;
  tgChatId: string | null;
  tgUsername: string | null;
  label: string | null;
  plan: Plan;
  status: UserStatus;
  createdAt: number;
  lastLoginAt: number | null;
  keyCount: number;
}

interface Payload {
  users: UserRow[];
  freeKinds: TgKinds;
}

/** 免费层白名单里可勾的类型。ops 不在此列 —— 它对任何 plan 都封禁。 */
const FREE_KIND_CHOICES: { kind: keyof TgKinds; label: string }[] = [
  { kind: "large", label: "大额成交" },
  { kind: "consensus", label: "聪明钱共识" },
  { kind: "cohort", label: "同批新钱包" },
  { kind: "strategy", label: "策略信号" },
  { kind: "pulse", label: "市场脉搏日榜" },
  { kind: "scorecard", label: "每日战报" },
  { kind: "weekly", label: "周报成绩单" },
];

const PLAN_TEXT: Record<Plan, string> = {
  free: "免费",
  paid: "付费",
  dev: "开发者",
};

export default function UsersSection({ token }: { token: string }) {
  const [data, setData] = useState<Payload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [devLabel, setDevLabel] = useState("");

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/users", {
        headers: authHeaders(token),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error ?? `HTTP ${res.status}`);
      setData(j);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  const post = async (body: Record<string, unknown>, okMsg?: string) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/admin/users", {
        method: "POST",
        headers: { ...authHeaders(token), "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error ?? `HTTP ${res.status}`);
      if (okMsg) setNotice(okMsg);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const view = sectionView(data, error);

  return (
    <section>
      <SectionHead
        title="👤 订阅者"
        hint="免费档只能由 Telegram 登录自助产生；付费与开发者档只能从这里写入。"
      />

      {notice ? <div className="ds-callout">{notice}</div> : null}
      {error ? (
        <div className="ds-callout ds-callout--error">{clipError(error)}</div>
      ) : null}

      {view.kind === "loading" ? (
        <div className="ds-empty">加载中…</div>
      ) : view.kind === "error" ? (
        <div className="ds-empty">读取失败</div>
      ) : (
        <>
          {/* --- 免费层白名单 ------------------------------------------- */}
          <div
            className="ds-card"
            style={{ padding: "var(--s-4)", marginBottom: "var(--s-3)" }}
          >
            <div className="ds-label">免费档可自助订阅的类型</div>
            <p className="ds-hint">
              默认全关 —— 免费档只通过公开频道收信号。在这里打开某一类，免费用户
              才能在「我的账号」里自行勾选它。运维通知（ops）对任何档位都不开放。
            </p>
            {FREE_KIND_CHOICES.map((c) => (
              <label
                key={c.kind}
                style={{ marginRight: "var(--s-3)", display: "inline-block" }}
              >
                <input
                  type="checkbox"
                  disabled={busy}
                  checked={view.data.freeKinds[c.kind] === true}
                  onChange={(e) =>
                    void post(
                      {
                        action: "freeKinds",
                        kinds: { [c.kind]: e.target.checked },
                      },
                      "免费层白名单已更新",
                    )
                  }
                />{" "}
                {c.label}
              </label>
            ))}
          </div>

          {/* --- 新建 dev 用户 ------------------------------------------ */}
          <div
            className="ds-card"
            style={{ padding: "var(--s-4)", marginBottom: "var(--s-3)" }}
          >
            <div className="ds-label">新建开发者账号</div>
            <p className="ds-hint">
              给程序化消费者用（如 mm-mobile 后端）。没有 Telegram，投递权限等同
              付费档，名下可持有 API key。
            </p>
            <input
              className="ds-input"
              placeholder="名称，如 mm-mobile"
              value={devLabel}
              onChange={(e) => setDevLabel(e.target.value)}
            />{" "}
            <button
              className="ds-btn ds-btn--sm"
              disabled={busy || !devLabel.trim()}
              onClick={() =>
                void post(
                  { action: "createDev", label: devLabel.trim() },
                  `已创建开发者账号 ${devLabel.trim()}`,
                ).then(() => setDevLabel(""))
              }
            >
              创建
            </button>
          </div>

          {/* --- 用户列表 ----------------------------------------------- */}
          <div className="ds-table-wrap">
            <table className="ds-table ds-table--compact">
              <thead>
                <tr>
                  <th>#</th>
                  <th>身份</th>
                  <th>档位</th>
                  <th>状态</th>
                  <th>key</th>
                  <th>注册</th>
                  <th>最近登录</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {view.data.users.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="ds-empty">
                      还没有订阅者
                    </td>
                  </tr>
                ) : (
                  view.data.users.map((u) => (
                    <tr key={u.id}>
                      <td>{u.id}</td>
                      <td className="cell-wrap">
                        {u.tgUsername ? `@${u.tgUsername}` : (u.label ?? "—")}
                        {u.tgChatId ? (
                          <div className="ds-hint">chat {u.tgChatId}</div>
                        ) : null}
                      </td>
                      <td>
                        <select
                          className="ds-input"
                          value={u.plan}
                          disabled={busy}
                          onChange={(e) =>
                            void post(
                              {
                                action: "plan",
                                id: u.id,
                                plan: e.target.value,
                              },
                              `#${u.id} 档位已改为 ${PLAN_TEXT[e.target.value as Plan]}`,
                            )
                          }
                        >
                          <option value="free">免费</option>
                          <option value="paid">付费</option>
                          <option value="dev">开发者</option>
                        </select>
                      </td>
                      <td>{u.status === "active" ? "正常" : "已封禁"}</td>
                      <td>{u.keyCount}</td>
                      <td className="ds-hint">{timeText(u.createdAt)}</td>
                      <td className="ds-hint">
                        {u.lastLoginAt ? timeText(u.lastLoginAt) : "—"}
                      </td>
                      <td>
                        <button
                          className="ds-btn ds-btn--sm"
                          disabled={busy}
                          onClick={() =>
                            void post(
                              {
                                action: "status",
                                id: u.id,
                                status:
                                  u.status === "active"
                                    ? "suspended"
                                    : "active",
                              },
                              u.status === "active"
                                ? `#${u.id} 已封禁（停推，订阅偏好保留）`
                                : `#${u.id} 已解封`,
                            )
                          }
                        >
                          {u.status === "active" ? "封禁" : "解封"}
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          <p className="ds-hint">
            封禁与降级只停推，不删订阅偏好 —— 解封或复购后原样恢复。
          </p>
        </>
      )}
    </section>
  );
}

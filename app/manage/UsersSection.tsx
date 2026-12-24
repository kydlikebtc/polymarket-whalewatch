"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { TgKinds } from "../../lib/tgTargets";
import type { Plan, UserStatus } from "../../lib/users";
import type {
  Entitlement,
  PlanEntitlements,
  ViewerTier,
} from "../../lib/planEntitlements";
import { Dot, SectionHead } from "./bits";
import { authHeaders, timeText } from "./shared";
import { clipError, sectionView } from "./sectionGate";

// 区块:👤 订阅者(2026-09-15 用户体系批次 4;2026-09-17 批次 1 加授予表单、
// 到期列与档位权益编辑)。
//
// **没有这个区块,相应批次的能力就不可达**:createDevUser 没有入口、grant
// 与 status 改不动、免费层白名单永远停在默认的「全关」、entitlements 配额表
// 改不动。「改动必须同步 /manage」这条纪律说的正是这种情况 —— 一条已经写好、
// 测过、部署了的能力,没有勾选框或表单就等于运营者摸不到它。
//
// 三档 plan 的来源刻意不同:free 只能由 TG 登录自助产生;paid / dev 只能从
// 这里写入。页面上因此没有「新建免费用户」这种按钮 —— 那条路径不该存在。
//
// 档位权益(keyLimit / webhookLimit / historyDays / budgetMultiplier)是四档
// 独立的配额表,写入口是 setEntitlements,与 grantPlan(改单个用户的档位)是
// 两件事:前者回答「paid 档整体能拿多少」,后者回答「这个用户现在是不是
// paid」。批次 1 之前两者都只能改代码常量再发版 —— 这正是策略页给免费用户
// 的提示、以及本批次文档里「运营可以不发版撤销配额」这句承诺所依赖的入口。

interface UserRow {
  id: number;
  tgChatId: string | null;
  tgUsername: string | null;
  label: string | null;
  /** 绑了邮箱的账户才有(R18)。 */
  email: string | null;
  plan: Plan;
  status: UserStatus;
  createdAt: number;
  lastLoginAt: number | null;
  keyCount: number;
  /** 到期时刻(秒)。NULL = 不到期;plan 为 free 时恒 NULL。 */
  planUntil: number | null;
  /** 最近一次授予/到期台账行。note 可能含付款凭据,仅这条 admin 路由返回。 */
  lastGrant: {
    action: "grant" | "expire";
    toPlan: Plan;
    untilTs: number | null;
    note: string | null;
    createdAt: number;
  } | null;
}

interface Payload {
  users: UserRow[];
  freeKinds: TgKinds;
  entitlements: PlanEntitlements;
}

/** 免费层白名单里可勾的类型。ops 不在此列 —— 它对任何 plan 都封禁。 */
const FREE_KIND_CHOICES: { kind: keyof TgKinds; label: string }[] = [
  { kind: "large", label: "大额成交" },
  { kind: "consensus", label: "聪明钱共识" },
  { kind: "cohort", label: "同批新钱包" },
  { kind: "accumulation", label: "拆单累计" },
  { kind: "strategy", label: "策略信号" },
  { kind: "pulse", label: "市场脉搏日榜" },
  { kind: "scorecard", label: "每日战报" },
  { kind: "weekly", label: "周报成绩单" },
  { kind: "moves", label: "聪明钱动向" },
  { kind: "overview", label: "全站总览" },
];

const PLAN_TEXT: Record<Plan, string> = {
  free: "免费",
  paid: "付费",
  dev: "开发者",
};

/** 授予时长选项。null = 不到期(dev 与手工长期档)。 */
const GRANT_DAYS: { value: number | null; label: string }[] = [
  { value: 30, label: "30 天" },
  { value: 90, label: "90 天" },
  { value: 365, label: "365 天" },
  { value: null, label: "不到期" },
];

/** 档位权益编辑器的行序与中文标签。tier 字面量是 entitlementsParity 的判定材料 —— 四档缺一,守卫测试就红。 */
const TIER_ROWS: { tier: ViewerTier; label: string }[] = [
  { tier: "anon", label: "匿名" },
  { tier: "free", label: "免费" },
  { tier: "paid", label: "付费" },
  { tier: "dev", label: "开发者 / 商用" },
];

const ENT_FIELDS: {
  key: keyof Entitlement;
  label: string;
  nullable?: boolean;
}[] = [
  { key: "keyLimit", label: "key 上限" },
  { key: "webhookLimit", label: "端点上限" },
  { key: "historyDays", label: "仓位历史(天,空=全量)", nullable: true },
  { key: "budgetMultiplier", label: "预算倍率" },
];

export default function UsersSection({ token }: { token: string }) {
  const [data, setData] = useState<Payload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [devLabel, setDevLabel] = useState("");
  // 每个用户一份待提交的授予草稿,键是 user id —— 没编辑过的用户不占状态。
  const [grant, setGrant] = useState<
    Record<number, { plan: Plan; days: number | null; note: string }>
  >({});
  // 档位权益的编辑草稿;null = 还没从服务端拿到过。
  const [ent, setEnt] = useState<PlanEntitlements | null>(null);
  // ent 的种子快照(模式同 XAccountsSection 的 seededFrom):记的是「上一次
  // 真正被拿来播种 ent 的服务端值」,不是「上一次收到的响应」。
  const seededEnt = useRef<string>("");

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/users", {
        headers: authHeaders(token),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error ?? `HTTP ${res.status}`);
      setData(j);
      // 授予、封禁/解封、freeKinds 勾选……本区块几乎每个操作都经同一个
      // post() 收尾调 load() 刷新整页,权益编辑器对此一无所知。如果这里
      // 无条件 setEnt(j.entitlements),运营者刚在权益表里改了一个数字、
      // 还没点「保存权益」,楼下随手点一次「授予」就会把这份草稿静默替换
      // 成服务端旧值,而且不会留下任何痕迹——这正是本轮要堵的洞。只有
      // 服务端值相对上次播种的快照真的变了(保存成功、或另一个操作员改过)
      // 才重新播种;草稿脏着的时候,这次刷新只更新页面其余部分,不碰 ent。
      const ej = JSON.stringify(j.entitlements);
      if (seededEnt.current !== ej) {
        seededEnt.current = ej;
        setEnt(j.entitlements);
      }
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  // 返回是否成功(2026-09-17 最终评审 M2):授予表单要在成功后清空该用户的
  // 草稿(note 可能是付款凭据,续费是叠加的,留着误点第二次会多算天数、多
  // 写一行台账),但失败时必须原样保留草稿供重试——不能像 createDev 那样
  // 用"then 无条件清空"应付,那样连失败也会清掉输入,逼人重打一遍。
  const post = async (
    body: Record<string, unknown>,
    okMsg?: string,
  ): Promise<boolean> => {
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
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const view = sectionView(data, error);
  // 有未保存改动才提示:草稿和「服务端最近一次返回的值」不一致就是脏 ——
  // 与 load() 里挡刷新用的判据同源,这里只用来点亮下面那颗提示点。
  const entDirty =
    !!data &&
    !!ent &&
    JSON.stringify(ent) !== JSON.stringify(data.entitlements);

  return (
    <section>
      <SectionHead
        title="👤 订阅者"
        hint="用户可通过 Telegram、Discord 或邮箱登录创建免费账户；会员权益由订单、兑换或管理员授予，并在绑定的平台间共用。"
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
                  <th>授予</th>
                  <th>到期</th>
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
                    <td colSpan={9} className="ds-empty">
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
                        {u.email ? (
                          <div className="ds-hint">{u.email}</div>
                        ) : null}
                        <div className="ds-hint">当前：{PLAN_TEXT[u.plan]}</div>
                      </td>
                      <td>
                        {(() => {
                          const g = grant[u.id] ?? {
                            plan: u.plan,
                            days: 30,
                            note: "",
                          };
                          const set = (patch: Partial<typeof g>) =>
                            setGrant((prev) => ({
                              ...prev,
                              [u.id]: { ...g, ...patch },
                            }));
                          return (
                            <div>
                              <select
                                className="ds-input"
                                value={g.plan}
                                disabled={busy}
                                onChange={(e) =>
                                  set({ plan: e.target.value as Plan })
                                }
                              >
                                <option value="free">免费</option>
                                <option value="paid">付费</option>
                                <option value="dev">开发者</option>
                              </select>{" "}
                              <select
                                className="ds-input"
                                value={g.days ?? "none"}
                                disabled={busy || g.plan === "free"}
                                onChange={(e) =>
                                  set({
                                    days:
                                      e.target.value === "none"
                                        ? null
                                        : Number(e.target.value),
                                  })
                                }
                              >
                                {GRANT_DAYS.map((d) => (
                                  <option
                                    key={d.label}
                                    value={d.value ?? "none"}
                                  >
                                    {d.label}
                                  </option>
                                ))}
                              </select>{" "}
                              <input
                                className="ds-input"
                                placeholder="备注/付款凭据"
                                value={g.note}
                                disabled={busy}
                                onChange={(e) => set({ note: e.target.value })}
                              />{" "}
                              <button
                                className="ds-btn ds-btn--sm"
                                disabled={busy}
                                onClick={() =>
                                  void post(
                                    {
                                      action: "grant",
                                      id: u.id,
                                      plan: g.plan,
                                      days: g.plan === "free" ? null : g.days,
                                      note: g.note || undefined,
                                    },
                                    `#${u.id} 已授予 ${PLAN_TEXT[g.plan]}${
                                      g.plan !== "free" && g.days
                                        ? `，${g.days} 天`
                                        : ""
                                    }`,
                                  ).then((ok) => {
                                    // 仅成功时清草稿(M2):note 可能是付款
                                    // 凭据,续费是叠加的,留着误点第二次会
                                    // 多算天数、多写一行台账;失败时保留,
                                    // 不然要重打一遍备注才能重试。
                                    if (ok) {
                                      setGrant((prev) => {
                                        const next = { ...prev };
                                        delete next[u.id];
                                        return next;
                                      });
                                    }
                                  })
                                }
                              >
                                授予
                              </button>
                            </div>
                          );
                        })()}
                      </td>
                      <td className="ds-hint">
                        {u.plan === "free"
                          ? "—"
                          : u.planUntil
                            ? timeText(u.planUntil)
                            : "不到期"}
                        {u.lastGrant ? (
                          <div>
                            {u.lastGrant.action === "expire"
                              ? "到期降级"
                              : `授予 ${PLAN_TEXT[u.lastGrant.toPlan]}`}
                            {" · "}
                            {timeText(u.lastGrant.createdAt)}
                            {u.lastGrant.note ? ` · ${u.lastGrant.note}` : ""}
                          </div>
                        ) : null}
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

          {/* --- 档位权益 ------------------------------------------------ */}
          <div
            className="ds-card"
            style={{ padding: "var(--s-4)", marginTop: "var(--s-4)" }}
          >
            <div className="ds-label">档位权益</div>
            <p className="ds-hint">
              改动立即生效，不用重新部署。出厂值与上线前的常量相同（免费不发
              key、付费 5 把、端点 5）。仓位历史留空 = 全量；匿名 0 = 不给数组。
            </p>
            {ent ? (
              <div className="ds-table-wrap">
                <table className="ds-table ds-table--compact">
                  <thead>
                    <tr>
                      <th>档位</th>
                      {ENT_FIELDS.map((f) => (
                        <th key={f.key}>{f.label}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {TIER_ROWS.map((row) => (
                      <tr key={row.tier}>
                        <td>{row.label}</td>
                        {ENT_FIELDS.map((f) => (
                          <td key={f.key}>
                            <input
                              className="ds-input"
                              type="number"
                              step={f.key === "budgetMultiplier" ? 0.1 : 1}
                              value={ent[row.tier][f.key] ?? ""}
                              disabled={busy}
                              onChange={(e) => {
                                const raw = e.target.value;
                                const v =
                                  raw === ""
                                    ? f.nullable
                                      ? null
                                      : 0
                                    : Number(raw);
                                setEnt({
                                  ...ent,
                                  [row.tier]: { ...ent[row.tier], [f.key]: v },
                                });
                              }}
                            />
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
            <button
              className="ds-btn ds-btn--sm"
              disabled={busy || !ent}
              style={{ marginTop: "var(--s-3)" }}
              onClick={() =>
                void post(
                  { action: "entitlements", entitlements: ent },
                  "档位权益已保存",
                )
              }
            >
              保存权益
            </button>{" "}
            {/* 唯一的「未保存」信号:load() 那边已经护住了草稿不被冲掉,
                但运营者要能不看代码就知道这份改动还没落盘。 */}
            {entDirty ? (
              <Dot tone="warn">有未保存的改动，尚未点击「保存权益」</Dot>
            ) : null}
          </div>
        </>
      )}
    </section>
  );
}

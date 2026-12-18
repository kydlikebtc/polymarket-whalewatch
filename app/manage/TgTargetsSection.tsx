"use client";

import type { TgKinds } from "../../lib/tgTargets";

import { useCallback, useEffect, useState } from "react";
import { Tag } from "../ui";
import { SectionHead } from "./bits";
import { agoText, authHeaders, timeText } from "./shared";
import { clipError, sectionView } from "./sectionGate";

// 区块:📣 TG 推送目标(bot + 频道 的可管理组合)。
//
// 语义(与 𝕏 播报账号的关键差异):X 一次只能用一个账号发,所以那边是
// 「多账号、一个使用中」;TG 可以同时发多个频道,所以这里是「多目标各自
// 独立开关」—— 没有「使用中」,只有暂停。
//
// bot token 只进不出:新增时填一次写库,此后列表只显示尾部指纹(…AAA)。

interface TargetRow {
  id: number;
  label: string;
  chatId: string;
  kinds: TgKinds;
  delayMin: number;
  paused: boolean;
  createdAt: number;
  lastOkAt: number | null;
  lastError: string | null;
  lastErrorAt: number | null;
  consecutiveFailures: number;
  botHint: string;
}

interface Payload {
  targets: TargetRow[];
  active: {
    label: string;
    chatId: string;
    kinds: TgKinds;
    delayMin: number;
    /** 空 = 广播频道；非空 = 该用户的私聊订阅。 */
    ownerUserId: number | null;
  }[];
}

// 展示名镜像 lib/tgTargets.TG_KINDS(那边的标签带编号分组,给的是数据层视角;
// 这里要短)。**类型不再镜像** —— `import type` 在编译期就被抹掉,不会把碰
// DB 的模块拖进客户端 bundle,而各写一份 interface 正是漂移的来源:`cohort`
// 2026-08-28 上线后一直没进这张表,运营页上勾不到,于是那个能力实际不可达。
// kindsParity.test.ts 现在钉着这份清单 ⊇ DEFAULT_TG_KINDS。
const KINDS: { kind: keyof TgKinds; label: string; hint: string }[] = [
  { kind: "large", label: "🐳 大额成交", hint: "量最大的一类" },
  { kind: "consensus", label: "🔥 聪明钱共识", hint: "稀有且独家" },
  { kind: "cohort", label: "🐣 同批新钱包", hint: "灵敏度随年龄缓存增长；默认关" },
  { kind: "accumulation", label: "🧩 拆单累计", hint: "拆单买入的留存成本过档才推，研究读数不进战绩；默认关" },
  { kind: "strategy", label: "📡 策略信号", hint: "可配延迟做分层" },
  { kind: "pulse", label: "📊 市场脉搏日榜", hint: "每日一条汇总，不是信号；默认关" },
  { kind: "scorecard", label: "📋 每日战报", hint: "昨日结算的告警，赢输都列；默认关" },
  { kind: "weekly", label: "📊 周报成绩单", hint: "每周一一条纸面战绩；默认关" },
  { kind: "moves", label: "🧭 聪明钱动向", hint: "每日一条研究读数：持仓变动、新钱、组合单、大赢家；默认关" },
  { kind: "overview", label: "🛰 全站总览", hint: "每 4 小时一条行情读数：全站指标、4 小时异动前五、大单净流向前五；默认关" },
  { kind: "perps_whale", label: "🐋 永续大户动作", hint: "永续大户开仓、加仓、减仓、平仓、反手，每 5 分钟一轮、≥ $250k 的前 10 条合成一条；站点开关 perps_whale_alerts 也要开着；默认关" },
  { kind: "perps_liquidation", label: "💥 永续爆仓", hint: "上游标出的爆仓（下限），同一品种同一方向一串 ≥ $250k 或 5 分钟 ≥ $1M 记一条、15 分钟冷却，每 2 分钟合成一条；站点开关 perps_liq_alerts 也要开着；默认关" },
  { kind: "ops", label: "🩺 运维通知", hint: "自检/断更/熔断，建议只发给自己" },
];

export default function TgTargetsSection({ token }: { token: string }) {
  const [data, setData] = useState<Payload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({
    label: "",
    botToken: "",
    chatId: "",
    delayMin: 0,
    kinds: {
      large: true,
      consensus: true,
      strategy: false,
      ops: false,
    } as TgKinds,
  });

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await fetch("/api/admin/tg-targets", {
        headers: authHeaders(token),
      });
      const j = (await res.json()) as Payload & { error?: string };
      if (j.error) {
        setError(j.error);
        setData(null);
        return;
      }
      setData(j);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [token]);

  useEffect(() => {
    // 不按本地 token 拦 —— 能不能读由服务端说了算(见 ./sectionGate)。
    void load();
  }, [load]);

  const view = sectionView(data, error);

  const post = async (body: Record<string, unknown>, okMsg?: string) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/admin/tg-targets", {
        method: "POST",
        headers: { ...authHeaders(token), "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const j = (await res.json()) as { ok?: boolean; error?: string };
      if (j.error) {
        setError(j.error);
        return false;
      }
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

  const toggleKind = (t: TargetRow, kind: keyof TgKinds) =>
    void post({
      action: "update",
      id: t.id,
      kinds: { [kind]: !t.kinds[kind] },
    });

  return (
    <section
      className="ds-card"
      style={{ padding: "var(--s-5)", marginBottom: "var(--s-5)" }}
    >
      <SectionHead
        title="🅐 Telegram · 推送目标"
        // 「改完 ≤60s 生效」挪进表底说明条(它就在那排类型钮旁边),不说两遍。
        hint="一条 = 一个 bot 发到一个频道/群,各自决定收哪些信号。"
        aside={
          <button
            className={`ds-btn ds-btn--sm${adding ? " ds-btn--active" : ""}`}
            aria-expanded={adding}
            disabled={busy || !token}
            onClick={() => setAdding((v) => !v)}
          >
            {adding ? "取消" : "新增目标"}
          </button>
        }
      />

      {notice ? (
        <div className="ds-callout" style={{ marginBottom: "var(--s-3)" }}>
          {notice}
        </div>
      ) : null}
      {error ? (
        <div
          className="ds-callout ds-callout--error"
          style={{ marginBottom: "var(--s-3)" }}
        >
          {error}
        </div>
      ) : null}

      {/* 当前实际生效的解析结果。迁移后 .env 的两条通道已是普通库行
          （lib/tgTargets.migrateEnvTargets），不再有「回退」这回事；这里改为
          点出其中有多少条是用户自助订阅来的私聊 —— 那部分不由运营者维护，
          随用户升降级自动进出。 */}
      {data && data.active.some((a) => a.ownerUserId != null) ? (
        <div
          className="ds-callout"
          style={{ marginBottom: "var(--s-3)" }}
        >
          当前生效的 {data.active.length} 条投递目标中，有{" "}
          <b>{data.active.filter((a) => a.ownerUserId != null).length}</b>{" "}
          条是订阅者的私聊（付费 / dev 用户自助勾选，降级或封禁后自动停推，
          行仍保留）。下方列表可管理的是运营者建的广播频道。
        </div>
      ) : null}

      {adding ? (
        <div
          className="ds-card"
          style={{ padding: "var(--s-4)", marginBottom: "var(--s-3)" }}
        >
          <div
            style={{
              display: "grid",
              gap: "var(--s-3)",
              gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
            }}
          >
            <label>
              <div className="ds-label" style={{ marginBottom: "var(--s-1)" }}>
                名称（自己看的）
              </div>
              <input
                className="ds-input"
                style={{ width: "100%" }}
                value={form.label}
                placeholder="公开频道 / VIP 群"
                onChange={(e) => setForm({ ...form, label: e.target.value })}
              />
            </label>
            <label>
              <div className="ds-label" style={{ marginBottom: "var(--s-1)" }}>
                Bot Token（@BotFather 获取，只进不出）
              </div>
              <input
                className="ds-input ds-input--mono"
                style={{ width: "100%" }}
                type="password"
                value={form.botToken}
                placeholder="123456:ABC-DEF..."
                onChange={(e) => setForm({ ...form, botToken: e.target.value })}
              />
            </label>
            <label>
              <div className="ds-label" style={{ marginBottom: "var(--s-1)" }}>
                Chat ID（@频道名 或 -100 开头的群 id）
              </div>
              <input
                className="ds-input ds-input--mono"
                style={{ width: "100%" }}
                value={form.chatId}
                placeholder="@mychannel"
                onChange={(e) => setForm({ ...form, chatId: e.target.value })}
              />
            </label>
            <label>
              <div className="ds-label" style={{ marginBottom: "var(--s-1)" }}>
                策略信号延迟（分钟，0 = 实时）
              </div>
              <input
                className="ds-input ds-input--mono"
                style={{ width: "100%" }}
                type="number"
                min={0}
                value={form.delayMin}
                onChange={(e) =>
                  setForm({ ...form, delayMin: Number(e.target.value) || 0 })
                }
              />
            </label>
          </div>
          <div
            className="ds-label"
            style={{ margin: "var(--s-4) 0 var(--s-2)" }}
          >
            收哪些信号（任选，可多选）
          </div>
          {/* 任选子集 —— 一排描边钮 + 选中态蓝描边，不用互斥控件。 */}
          <div className="filter-bar">
            {KINDS.map((k) => {
              const on = form.kinds[k.kind];
              return (
                <button
                  key={k.kind}
                  type="button"
                  aria-pressed={on}
                  title={k.hint}
                  className={`ds-btn ds-btn--sm${on ? " ds-btn--active" : ""}`}
                  onClick={() =>
                    setForm({
                      ...form,
                      kinds: { ...form.kinds, [k.kind]: !on },
                    })
                  }
                >
                  {k.label}
                </button>
              );
            })}
          </div>
          {/* 描边白底 —— 页头的「刷新」是全页唯一的蓝底主按钮,同屏可见。 */}
          <button
            className="ds-btn ds-btn--sm"
            disabled={busy || !form.botToken.trim() || !form.chatId.trim()}
            onClick={async () => {
              const ok = await post(
                { action: "add", ...form },
                "已添加。建议点「测试」确认 bot 有权限发消息。",
              );
              if (ok) {
                setAdding(false);
                setForm({ ...form, label: "", botToken: "", chatId: "" });
              }
            }}
          >
            添加
          </button>
          <div className="ds-hint" style={{ marginTop: "var(--s-2)" }}>
            bot 必须是该频道/群的管理员，否则发送失败。
          </div>
        </div>
      ) : null}

      {view.kind === "error" ? (
        <div className="ds-empty">
          {view.message}
          <div className="ds-hint" style={{ marginTop: "var(--s-2)" }}>
            通常是管理令牌失效;换令牌后自动重试。
          </div>
        </div>
      ) : view.kind === "loading" ? (
        <div className="ds-empty">正在读取推送目标…</div>
      ) : data!.targets.length === 0 ? (
        <div className="ds-empty">
          尚无目标。
          <div className="ds-hint" style={{ marginTop: "var(--s-2)" }}>
            {"点右上角「新增目标」;在此之前引擎用 .env 里的 TG 配置发送。"}
          </div>
        </div>
      ) : (
        <div className="ds-table-wrap">
          <table className="ds-table">
            <thead>
              <tr>
                <th>目标</th>
                <th>信号类型</th>
                <th>延迟</th>
                <th>状态</th>
                <th className="is-right">操作</th>
              </tr>
            </thead>
            <tbody>
              {/* 行没有任何行级强调：暂停不调暗整行,只靠状态徽章分轻重。 */}
              {view.data.targets.map((t) => (
                <tr key={t.id}>
                  <td data-label="目标" className="cell-wrap">
                    <div>{t.label}</div>
                    <div className="ds-hint">
                      {t.chatId} · bot {t.botHint}
                    </div>
                  </td>
                  <td data-label="信号类型">
                    {/* 任选子集 —— 一排描边钮 + 选中态蓝描边。 */}
                    <div
                      style={{
                        display: "flex",
                        gap: "var(--s-1)",
                        flexWrap: "wrap",
                      }}
                    >
                      {KINDS.map((k) => {
                        const on = t.kinds[k.kind];
                        return (
                          <button
                            key={k.kind}
                            type="button"
                            aria-pressed={on}
                            title={k.hint}
                            disabled={busy}
                            className={`ds-btn ds-btn--sm${on ? " ds-btn--active" : ""}`}
                            onClick={() => toggleKind(t, k.kind)}
                          >
                            {k.label}
                          </button>
                        );
                      })}
                    </div>
                  </td>
                  <td data-label="延迟">
                    {t.delayMin > 0 ? `${t.delayMin} 分钟` : "实时"}
                  </td>
                  <td data-label="状态" className="cell-wrap">
                    {/* 「已暂停」= 这个目标当前收不到任何推送,是需留神的状态,
                        走琥珀 —— 灰底是名称标签,不表状态。 */}
                    {t.paused ? (
                      <Tag variant="warn">⏸ 已暂停</Tag>
                    ) : t.consecutiveFailures > 0 ? (
                      <Tag variant="down">连续失败 {t.consecutiveFailures}</Tag>
                    ) : (
                      <Tag variant="up">✅ 正常</Tag>
                    )}
                    <div className="ds-hint" style={{ marginTop: 2 }}>
                      {t.lastOkAt
                        ? `最近成功 ${agoText(t.lastOkAt)}`
                        : "尚未发过"}
                    </div>
                    {/* 沉默是最贵的故障形态:最后一条错误必须看得见。 */}
                    {t.lastError ? (
                      <div
                        className="ds-hint"
                        style={{ color: "var(--ww-down)", marginTop: 2 }}
                        title={`${timeText(t.lastErrorAt ?? 0)}\n${t.lastError}`}
                      >
                        {clipError(t.lastError)}
                      </div>
                    ) : null}
                  </td>
                  <td
                    className="is-right"
                    data-label="操作"
                    style={{ whiteSpace: "nowrap" }}
                  >
                    <button
                      className="ds-btn ds-btn--sm"
                      disabled={busy || t.paused}
                      onClick={() =>
                        void post(
                          { action: "test", id: t.id },
                          "测试消息已发出",
                        )
                      }
                    >
                      测试
                    </button>{" "}
                    <button
                      className="ds-btn ds-btn--sm"
                      disabled={busy}
                      onClick={() =>
                        void post({
                          action: "pause",
                          id: t.id,
                          paused: !t.paused,
                        })
                      }
                    >
                      {t.paused ? "恢复" : "暂停"}
                    </button>{" "}
                    <button
                      className="ds-btn ds-btn--danger ds-btn--sm"
                      disabled={busy}
                      onClick={() => {
                        // 删掉最后一个目标会回退到 .env（可能是完全不同的频道），
                        // 与全站危险操作一致地二次确认。
                        const last = view.data.targets.length === 1;
                        const msg = last
                          ? `这是最后一个目标，删除后将回退到 .env 里的 TG 配置（若未配置则完全停推）。确认删除「${t.label}」？`
                          : `确认删除「${t.label}」（${t.chatId}）？`;
                        if (window.confirm(msg)) {
                          void post({ action: "delete", id: t.id });
                        }
                      }}
                    >
                      删除
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {/* 「删掉最后一个会回退到 .env」已在删除确认框里逐字说过。 */}
          <div className="note-strip">
            {
              "「信号类型」点亮即收,改完立刻写库,引擎下一轮(≤60s)生效。「暂停」只停投,「删除」不可恢复。"
            }
          </div>
        </div>
      )}
    </section>
  );
}

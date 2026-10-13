"use client";

import { useCallback, useEffect, useState } from "react";
import type { UpdownSettings } from "../../lib/updown/settings";
import type { RecorderStatus } from "../../lib/updown/store";
import type { Variant } from "../../lib/updown/types";
import { Tag } from "../ui";
import { SectionHead } from "./bits";
import { agoText, authHeaders, timeText } from "./shared";

// 区块:涨跌模拟单(/updown)的录制开关、参数与录制器健康。
// 配置本身走 /api/admin/updown;战绩不在这里再聚合 —— 「全量预览」按钮带令牌打开
// /updown?preview=admin(与策略中心的预览入口同一条纪律:入口只在管理页)。

interface SessionRow {
  id: number;
  window_start: number;
  opened_at: number;
  closed_at: number | null;
  assets: number;
  msgs: number;
  reconnects: number;
  downtime_ms: number;
  error: string | null;
}

interface Payload {
  settings: UpdownSettings;
  defaults: UpdownSettings;
  variants: Variant[];
  status: RecorderStatus | null;
  overview: {
    byStatus: Record<string, number>;
    settled24h: number;
    void24h: number;
    sessions: SessionRow[];
  };
}

export default function UpdownSection({ token }: { token: string }) {
  const [data, setData] = useState<Payload | null>(null);
  const [draft, setDraft] = useState<UpdownSettings | null>(null);
  const [coinsText, setCoinsText] = useState("");
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/updown", {
        headers: authHeaders(token),
      });
      const body = (await res.json()) as Payload & { error?: string };
      if (!res.ok) {
        setLoadErr(body.error ?? `HTTP ${res.status}`);
        return;
      }
      setLoadErr(null);
      setData(body);
      setDraft(body.settings);
      setCoinsText(body.settings.coins.join(", "));
    } catch (e) {
      setLoadErr(e instanceof Error ? e.message : String(e));
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async () => {
    if (!draft) return;
    setSaving(true);
    setNote(null);
    try {
      const coins = coinsText
        .split(/[\s,]+/)
        .map((c) => c.trim().toLowerCase())
        .filter(Boolean);
      const res = await fetch("/api/admin/updown", {
        method: "POST",
        headers: { ...authHeaders(token), "content-type": "application/json" },
        body: JSON.stringify({ ...draft, coins }),
      });
      const body = (await res.json()) as Payload & { error?: string };
      if (!res.ok || !body.settings) {
        setNote(body.error ?? "保存失败");
        return;
      }
      setData(body);
      setDraft(body.settings);
      setCoinsText(body.settings.coins.join(", "));
      setNote("已保存");
    } catch (e) {
      // 网络失败 / 非 JSON 响应(反代 5xx 页)也要在按钮旁说出来,不能只在控制台留一条未处理的 rejection。
      setNote(`保存失败:${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setSaving(false);
    }
  };

  if (!data || !draft) {
    return (
      <section
        className="ds-card"
        style={{ padding: "var(--s-5)", marginBottom: "var(--s-5)" }}
      >
        <SectionHead title="🧪 涨跌模拟单" />
        {loadErr && (
          <div
            className="ds-callout ds-callout--error"
            style={{ marginBottom: "var(--s-3)" }}
          >
            {loadErr}
          </div>
        )}
        <div className="ds-empty">
          {loadErr ? "读不到涨跌模拟配置。" : "正在读取涨跌模拟配置…"}
        </div>
      </section>
    );
  }

  const st = data.status;
  // 状态行可能来自旧版本引擎:sessions 不是数组时按空处理,别让运营页崩。
  const sessions = Array.isArray(st?.sessions) ? st.sessions : [];
  const connected = sessions.filter((s) => s.connected).length;
  const num = (
    key: "execDelayMs" | "pathRetentionDays" | "cycleRetentionDays",
    v: string,
  ) => setDraft({ ...draft, [key]: Number(v) });
  // 会话行的消息 / 重连 / 断线只在关连接时写入(store.closeSessionRow),未关闭的行里还是建表默认的 0 ——
  // 直接显示会把每条在线连接读成「0 消息」。引擎没有优雅退出钩子(runner.shutdown 未接),重启遗留的行永远不会关闭。
  const unwritten = (
    <span className="muted" title="连接关闭时才落库">
      —
    </span>
  );

  return (
    <section
      id="updown"
      className="ds-card"
      style={{
        padding: "var(--s-5)",
        marginBottom: "var(--s-5)",
        scrollMarginTop: "var(--s-6)",
      }}
    >
      <SectionHead
        title="🧪 涨跌模拟单"
        aside={
          st?.enabled ? (
            connected > 0 ? (
              <Tag variant="up">
                录制中 · {st.liveMarkets} 市场 · {st.msgsPerSec} 条/秒
              </Tag>
            ) : (
              <Tag variant="down">已启用但无连接</Tag>
            )
          ) : (
            <Tag>未启用</Tag>
          )
        }
        hint="加密 5m / 15m Up or Down 的拆分 + 止损纸面模拟。「启用录制」管录制器整条链路(连接、发现、挂起、结算、裁剪),关掉时在录窗口整窗剔除;循环本身始终每 10 秒跳动,健康度页显示为「涨跌模拟录制」(updown_sim)。"
      />

      {loadErr && (
        <div
          className="ds-callout ds-callout--error"
          style={{ marginBottom: "var(--s-3)" }}
        >
          {loadErr}
        </div>
      )}

      <div
        className="ds-callout ds-callout--warn"
        style={{ marginBottom: "var(--s-4)" }}
      >
        <b>本金与延迟只影响之后开的轮</b>
        {
          "：每轮开轮时把本金记进行里、按当时的延迟撮合,改参数不会重写历史;但 /updown 页头的本金与免责声明里的延迟读的是当前设置,保存后立即显示新值。断线超过 2 秒的窗口整窗剔除(void),这是诚实而非故障;重启引擎会让当窗全部剔除。"
        }
      </div>

      <div className="ds-label" style={{ marginBottom: "var(--s-3)" }}>
        开关
      </div>
      <div
        className="filter-row"
        role="group"
        aria-label="涨跌模拟开关"
        style={{ marginBottom: "var(--s-4)" }}
      >
        {(
          [
            ["enabled", "启用录制(开 WebSocket、挂起各轮、结算)"],
            [
              "publicVisible",
              "对公众可见(/updown 页面及其 API 对匿名访客开放)",
            ],
            [
              "showControlGroup",
              "对照组对公众可见(第二阶段的 cancel 变体;注册表里还没有对照变体时不起作用)",
            ],
          ] as const
        ).map(([key, label]) => (
          <label
            key={key}
            className="ds-btn ds-btn--sm"
            style={{ cursor: "pointer", fontWeight: 400 }}
          >
            <input
              type="checkbox"
              checked={draft[key]}
              onChange={(e) => setDraft({ ...draft, [key]: e.target.checked })}
            />
            {label}
          </label>
        ))}
      </div>

      <div className="ds-label" style={{ marginBottom: "var(--s-3)" }}>
        参数
      </div>
      <div
        className="filter-row"
        style={{
          marginBottom: "var(--s-4)",
          gap: "var(--s-3)",
          flexWrap: "wrap",
        }}
      >
        <label className="ds-hint">
          币种(逗号分隔)
          <input
            className="ds-input"
            style={{ marginLeft: 6, minWidth: 320 }}
            value={coinsText}
            onChange={(e) => setCoinsText(e.target.value)}
          />
        </label>
        <label className="ds-hint">
          5m 本金 $
          <input
            className="ds-input"
            type="number"
            min={1}
            style={{ marginLeft: 6, width: 90 }}
            value={draft.notional["5m"]}
            onChange={(e) =>
              setDraft({
                ...draft,
                notional: { ...draft.notional, "5m": Number(e.target.value) },
              })
            }
          />
        </label>
        <label className="ds-hint">
          15m 本金 $
          <input
            className="ds-input"
            type="number"
            min={1}
            style={{ marginLeft: 6, width: 90 }}
            value={draft.notional["15m"]}
            onChange={(e) =>
              setDraft({
                ...draft,
                notional: { ...draft.notional, "15m": Number(e.target.value) },
              })
            }
          />
        </label>
        <label className="ds-hint">
          执行延迟 ms
          <input
            className="ds-input"
            type="number"
            min={0}
            max={5000}
            style={{ marginLeft: 6, width: 90 }}
            value={draft.execDelayMs}
            onChange={(e) => num("execDelayMs", e.target.value)}
          />
        </label>
        <label className="ds-hint">
          路径保留天
          <input
            className="ds-input"
            type="number"
            min={1}
            max={365}
            style={{ marginLeft: 6, width: 80 }}
            value={draft.pathRetentionDays}
            onChange={(e) => num("pathRetentionDays", e.target.value)}
          />
        </label>
        <label className="ds-hint">
          轮明细保留天
          <input
            className="ds-input"
            type="number"
            min={1}
            max={3650}
            style={{ marginLeft: 6, width: 80 }}
            value={draft.cycleRetentionDays}
            onChange={(e) => num("cycleRetentionDays", e.target.value)}
          />
        </label>
      </div>

      <div className="filter-row" style={{ marginBottom: "var(--s-5)" }}>
        <button
          className="ds-btn"
          onClick={() => void save()}
          disabled={saving}
        >
          {saving ? "保存中…" : "保存"}
        </button>
        {note && <span className="ds-hint">{note}</span>}
        <a
          className="ds-btn"
          href="/updown?preview=admin"
          target="_blank"
          rel="noopener"
          title="以管理身份打开 /updown(需要本浏览器已验证过管理令牌)"
        >
          打开 /updown 全量预览 ↗
        </a>
      </div>

      <div className="ds-label" style={{ marginBottom: "var(--s-3)" }}>
        变体(第一阶段固定在代码里)
      </div>
      <div className="filter-row" style={{ marginBottom: "var(--s-4)" }}>
        {data.variants.map((v) => (
          <Tag key={v.code} variant={v.primary ? "brand" : "default"}>
            {v.code} · 止损 {v.stopPrice} ·{" "}
            {v.policy === "keep" ? "第二止损保留" : "第二止损撤销"}
          </Tag>
        ))}
      </div>

      <div className="ds-label" style={{ marginBottom: "var(--s-3)" }}>
        录制器
      </div>
      <div className="ds-table-wrap" style={{ marginBottom: "var(--s-4)" }}>
        <table className="ds-table">
          <thead>
            <tr>
              <th>状态写入</th>
              <th className="is-right">连接</th>
              <th className="is-right">在录市场</th>
              <th className="is-right">待结算</th>
              <th
                className="is-right"
                title="发现层连续找不到市场的停滞秒数 / 批次数;停滞 ≥600 秒引擎扣心跳,再过 5 分钟健康度页判红"
              >
                发现停滞
              </th>
              <th className="is-right">市场状态计数</th>
              <th className="is-right">24h 结算 / 剔除</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td data-label="状态写入">{st ? agoText(st.updatedAt) : "—"}</td>
              <td className="is-right" data-label="连接">
                {connected} / {sessions.length}
              </td>
              <td className="is-right" data-label="在录市场">
                {st?.liveMarkets ?? 0}
              </td>
              <td className="is-right" data-label="待结算">
                {st?.pendingSettlement ?? 0}
              </td>
              <td className="is-right" data-label="发现停滞">
                {(st?.discoveryStallSec ?? 0) > 0 ? (
                  <span className="down">
                    {st?.discoveryStallSec}s / {st?.discoveryFailStreak ?? 0} 批
                  </span>
                ) : (
                  <span className="muted">正常</span>
                )}
              </td>
              <td className="is-right" data-label="市场状态计数">
                {Object.entries(data.overview.byStatus)
                  .map(([k, n]) => `${k}:${n}`)
                  .join(" · ") || "—"}
              </td>
              <td className="is-right" data-label="24h 结算 / 剔除">
                {data.overview.settled24h} / {data.overview.void24h}
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <div className="ds-label" style={{ marginBottom: "var(--s-3)" }}>
        最近连接会话
      </div>
      <div className="ds-table-wrap">
        <table className="ds-table">
          <thead>
            <tr>
              <th>窗口</th>
              <th>打开</th>
              <th>关闭</th>
              <th className="is-right">订阅</th>
              <th className="is-right">消息</th>
              <th className="is-right">重连</th>
              <th className="is-right">断线 ms</th>
            </tr>
          </thead>
          <tbody>
            {data.overview.sessions.map((s) => (
              <tr key={s.id}>
                <td data-label="窗口">{timeText(s.window_start)}</td>
                <td data-label="打开">{timeText(s.opened_at)}</td>
                <td data-label="关闭">
                  {s.closed_at ? (
                    timeText(s.closed_at)
                  ) : (
                    <span
                      className="faint"
                      title="连接还开着,或引擎重启时没来得及收尾(引擎退出不会关闭连接行)"
                    >
                      未关闭
                    </span>
                  )}
                </td>
                <td className="is-right" data-label="订阅">
                  {s.assets}
                </td>
                <td className="is-right" data-label="消息">
                  {s.closed_at ? s.msgs : unwritten}
                </td>
                <td className="is-right" data-label="重连">
                  {s.closed_at ? s.reconnects : unwritten}
                </td>
                <td className="is-right" data-label="断线 ms">
                  {s.closed_at ? s.downtime_ms : unwritten}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="note-strip">
          每个 5 分钟窗口一条连接,提前 30 秒打开、结束后 30 秒关闭;断线毫秒是该
          5 分钟窗口内没有可用连接的时间(静默超过 15 秒也算)。消息 / 重连 /
          断线在连接关闭时才落库,未关闭的行显示「—」;引擎重启时开着的连接不会被收尾,那几行会一直停在「未关闭」。
        </div>
      </div>
    </section>
  );
}

"use client";

import { useCallback, useEffect, useState } from "react";
import {
  allStrategiesOff,
  type UpdownSettings,
} from "../../lib/updown/settings";
import type { RecorderStatus } from "../../lib/updown/store";
import type { Variant } from "../../lib/updown/types";
import { Tag } from "../ui";
import { SectionHead } from "./bits";
import { agoText, authHeaders, timeText } from "./shared";
import { lastCloseView, sessionMarketName } from "./updownSessionView";
import {
  offKeysFor,
  parseCoinsText,
  setCoinSwitches,
  switchMatrix,
  switchSummary,
  toggleSwitch,
} from "./updownSwitchView";

// 区块:涨跌模拟单(/updown)的录制开关、参数与录制器健康。
// 配置本身走 /api/admin/updown;战绩不在这里再聚合 —— 「全量预览」按钮带令牌打开
// /updown?preview=admin(与策略中心的预览入口同一条纪律:入口只在管理页)。

// 录制器每拍(10 秒)写一次状态行。超过 60 秒没更新 = 引擎没在跳(或这份快照读得太久),不能再报「录制中」。
const STATUS_STALE_SEC = 60;
// 重启扫尾写进会话行 error 的原因码(lib/updown/loop.ts 调 store.closeStaleSessions 时传的同一个字面量)。
// 这类行的计数从没落库;closeSessionRow 允许 error 与真实计数同在,所以只认这个码,不看 error 是否为空。
const RESTART_REASON = "engine_restart";

interface SessionRow {
  id: number;
  /** 所属市场(每个市场一条连接);旧版按 5 分钟窗口开的行为 null。 */
  condition_id: string | null;
  /** 所属市场的 slug(LEFT JOIN updown_markets);旧版按窗口的行为 null。 */
  slug: string | null;
  /** 所属市场的窗口起点(旧版行是那个 5 分钟窗口的起点)。 */
  window_start: number;
  opened_at: number;
  closed_at: number | null;
  assets: number;
  msgs: number;
  reconnects: number;
  downtime_ms: number;
  /** 录制器错误数 / 预筛跳过数(关连接时落库;本分支早期的行与重启扫尾行为 0)。 */
  errors: number;
  skipped: number;
  error: string | null;
  /** 最近一次断线「<code> <reason>」(关连接时落库;整段没断过线、旧版行为 null)。 */
  last_close: string | null;
  /** 盘口编号漏更新 / 丢掉的过期消息 / 等全量毫秒(Y3,关连接时落库;旧行 0)。 */
  seq_gaps?: number;
  seq_stale?: number;
  resync_ms?: number;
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
    /** 路径 gzip 后的总字节数 / 还存着路径的市场数(/api/admin/updown 的 overview)。 */
    pathBytes: number;
    pathMarkets: number;
    /** 近 24 小时关掉的连接的盘口编号合计(旧版接口没有)。 */
    seq24h?: { sessions: number; gaps: number; stale: number; resyncMs: number; gapSessions: number };
    sessions: SessionRow[];
  };
}

/**
 * 字节 → 「N MB」(1 MB = 10^6 字节,与设计 §7 实测表同一口径);不足 100 MB 保留两位小数,
 * 有数据但不足 0.01 MB 写「<0.01 MB」(刚启用录制的头几分钟不显示成「0.00」,免得读成没存)。
 */
const fmtMB = (bytes: number): string => {
  const mb = bytes / 1e6;
  if (bytes > 0 && mb < 0.01) return "<0.01 MB";
  return `${mb >= 100 ? mb.toFixed(0) : mb.toFixed(2)} MB`;
};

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
      // 币种与「策略开关」矩阵的行同一份解析;录制关掉的键与不露出的键都只发还在币种列表里的
      // (删掉的币,它的两组键随之丢掉)。
      const coins = parseCoinsText(coinsText);
      const res = await fetch("/api/admin/updown", {
        method: "POST",
        headers: { ...authHeaders(token), "content-type": "application/json" },
        body: JSON.stringify({
          ...draft,
          coins,
          disabledKeys: offKeysFor(coins, draft.disabledKeys),
          hiddenKeys: offKeysFor(coins, draft.hiddenKeys),
        }),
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
  const stale =
    st != null &&
    Math.floor(Date.now() / 1000) - st.updatedAt > STATUS_STALE_SEC;
  // 状态行里的速率是按秒取整的整数,×60 换成每分钟(页头 Tag 与录制器表同一个数)。
  const msgsPerMin = Math.round((st?.msgsPerSec ?? 0) * 60);
  const lastMsgMs = sessions.reduce<number | null>(
    (m, s) =>
      s.lastMsgMs != null && (m == null || s.lastMsgMs > m) ? s.lastMsgMs : m,
    null,
  );
  const stuck = data.overview.byStatus.stuck ?? 0;
  const num = (
    key: "execDelayMs" | "pathRetentionDays" | "cycleRetentionDays",
    v: string,
  ) => setDraft({ ...draft, [key]: Number(v) });
  // 「策略开关」矩阵:行跟着币种输入框走(改币种不必先保存),新加的币录制与露出都默认开;每格两个开关
  // (录制 → disabledKeys,露出 → hiddenKeys)互相独立,勾选只改草稿,随「保存」一起提交。
  const switchCoins = parseCoinsText(coinsText);
  const switchRows = switchMatrix(
    switchCoins,
    draft.disabledKeys,
    draft.hiddenKeys,
  );
  const recordingCount = switchSummary(switchCoins, draft.disabledKeys);
  const hiddenCount = switchSummary(switchCoins, draft.hiddenKeys);
  const setDisabledKeys = (disabledKeys: string[]) =>
    setDraft({ ...draft, disabledKeys });
  const setHiddenKeys = (hiddenKeys: string[]) =>
    setDraft({ ...draft, hiddenKeys });
  // 会话行的消息 / 重连 / 断线只在关连接时写入(store.closeSessionRow),未关闭的行里还是建表默认的 0 ——
  // 直接显示会把每条在线连接读成「0 消息」。引擎没有优雅退出钩子,上个进程遗留的行由重启后的扫尾
  // (store.closeStaleSessions)补上关闭时刻与 error = engine_restart,计数仍是从没落库的 0。
  const countsWritten = (s: SessionRow) =>
    s.closed_at != null && s.error !== RESTART_REASON;
  const unwritten = (
    <span className="muted" title="连接关闭时才落库">
      —
    </span>
  );
  // 每个市场一条连接(2026-10-14 起):「市场」列 = 币种 + 周期 + 窗口开始时间;旧版按窗口开的行只有窗口时间。
  const marketCell = (s: SessionRow) => {
    const market = sessionMarketName(s.slug);
    return market ? (
      <>
        <b>{market}</b> · {timeText(s.window_start)}
      </>
    ) : (
      <span title="旧版会话行(每 5 分钟窗口一条连接):只记了窗口开始时间">
        {timeText(s.window_start)}
      </span>
    );
  };
  // 「最近关闭」= 这条连接最后一次被断开的 code 与原因,和其它计数一样关连接时才落库;1013 慢消费者标红。
  const lastCloseCell = (s: SessionRow) => {
    if (!countsWritten(s)) return unwritten;
    if (s.condition_id == null) {
      return (
        <span className="muted" title="旧版会话行(每 5 分钟窗口一条连接)不记最近一次断线">
          —
        </span>
      );
    }
    const lc = lastCloseView(s.last_close);
    if (lc == null) {
      return (
        <span className="muted" title="这条连接整段没有断过线">
          —
        </span>
      );
    }
    return lc.slowConsumer ? (
      <span className="down" title="服务端判定慢消费者">
        {lc.text}
      </span>
    ) : (
      lc.text
    );
  };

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
          // 先判陈旧再看 enabled:引擎在录制关着时死掉,运营勾「启用录制」保存后回包带回的还是那条
          // 陈旧状态行 —— 先看 enabled 会让 Tag 永远停在「未启用」。没有状态行与「未启用」也分开说。
          st == null ? (
            <Tag>无状态</Tag>
          ) : stale ? (
            <Tag variant="down">状态陈旧 · {agoText(st.updatedAt)}</Tag>
          ) : st.enabled ? (
            connected > 0 ? (
              <Tag variant="up">
                录制中 · {st.liveMarkets} 市场 · {msgsPerMin} 条/分
              </Tag>
            ) : allStrategiesOff(data.settings) ? (
              // 总开关开着、每条策略都单独关掉:合法状态,不是故障(引擎此时也不开任何连接)。
              <Tag>全部策略已关闭</Tag>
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
          // 按钮样式默认不换行：390 宽时最长那句把整页撑出 149px。这里允许折行，
          // 高度随内容，单行时和原来一样高。
          <label
            key={key}
            className="ds-btn ds-btn--sm"
            style={{
              cursor: "pointer",
              fontWeight: 400,
              whiteSpace: "normal",
              height: "auto",
              minHeight: "var(--h-btn-s)",
              padding: "2px var(--s-2)",
              maxWidth: "100%",
              justifyContent: "flex-start",
              textAlign: "left",
            }}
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

      <div
        className="filter-row"
        style={{
          marginBottom: "var(--s-2)",
          justifyContent: "space-between",
        }}
      >
        <span className="ds-label">策略开关（录制 / 露出，勾选 = 开）</span>
        <span className="ds-hint">
          录制已关 {recordingCount.off} · 未露出 {hiddenCount.off} / 共{" "}
          {recordingCount.total} 条
        </span>
      </div>
      <div className="ds-hint" style={{ marginBottom: "var(--s-3)" }}>
        录制：关掉只停止该策略的发现、录制与开新轮，在跑窗口按 disabled
        剔除；历史与统计保留。总开关关闭时全部停止。露出：露出关掉的策略对公众整条消失（列表
        / 卡片 / 详情 / 曲线 / 轮明细 / 导出 / KPI
        汇总都不含它），管理预览全量；与「录制」互相独立。
      </div>
      <div className="ds-table-wrap" style={{ marginBottom: "var(--s-4)" }}>
        <table className="ds-table">
          <thead>
            <tr>
              <th title="行跟着下方「币种」输入框走;改了币种不必先保存">
                币种
              </th>
              <th title="每格两个开关:录制 / 露出">5m</th>
              <th title="每格两个开关:录制 / 露出">15m</th>
            </tr>
          </thead>
          <tbody>
            {switchRows.map((r) => (
              <tr key={r.coin}>
                <td data-label="币种">
                  <span
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "var(--s-2)",
                      flexWrap: "wrap",
                    }}
                  >
                    <b>{r.coin.toUpperCase()}</b>
                    <button
                      type="button"
                      className="ds-btn ds-btn--sm"
                      onClick={() =>
                        setDisabledKeys(
                          setCoinSwitches(draft.disabledKeys, r.coin, true),
                        )
                      }
                      title={`${r.coin.toUpperCase()} 的 5m 与 15m 都录制`}
                    >
                      录制全开
                    </button>
                    <button
                      type="button"
                      className="ds-btn ds-btn--sm"
                      onClick={() =>
                        setDisabledKeys(
                          setCoinSwitches(draft.disabledKeys, r.coin, false),
                        )
                      }
                      title={`${r.coin.toUpperCase()} 的 5m 与 15m 都停止录制`}
                    >
                      录制全关
                    </button>
                    <button
                      type="button"
                      className="ds-btn ds-btn--sm"
                      onClick={() =>
                        setHiddenKeys(
                          setCoinSwitches(draft.hiddenKeys, r.coin, true),
                        )
                      }
                      title={`${r.coin.toUpperCase()} 的 5m 与 15m 都对公众露出`}
                    >
                      露出全开
                    </button>
                    <button
                      type="button"
                      className="ds-btn ds-btn--sm"
                      onClick={() =>
                        setHiddenKeys(
                          setCoinSwitches(draft.hiddenKeys, r.coin, false),
                        )
                      }
                      title={`${r.coin.toUpperCase()} 的 5m 与 15m 都不对公众露出`}
                    >
                      露出全关
                    </button>
                  </span>
                </td>
                {r.cells.map((c) => (
                  <td key={c.key} data-label={c.duration}>
                    <span
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: "var(--s-3)",
                        flexWrap: "wrap",
                      }}
                    >
                      <label
                        style={{
                          cursor: "pointer",
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 6,
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={c.recording}
                          aria-label={`${r.coin.toUpperCase()} ${c.duration} 录制`}
                          onChange={(e) =>
                            setDisabledKeys(
                              toggleSwitch(
                                draft.disabledKeys,
                                c.key,
                                e.target.checked,
                              ),
                            )
                          }
                        />
                        {c.recording ? (
                          "录制"
                        ) : (
                          <span className="down">录制已关</span>
                        )}
                      </label>
                      <label
                        style={{
                          cursor: "pointer",
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 6,
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={c.visible}
                          aria-label={`${r.coin.toUpperCase()} ${c.duration} 露出`}
                          onChange={(e) =>
                            setHiddenKeys(
                              toggleSwitch(
                                draft.hiddenKeys,
                                c.key,
                                e.target.checked,
                              ),
                            )
                          }
                        />
                        {c.visible ? (
                          "露出"
                        ) : (
                          <span className="muted">未露出</span>
                        )}
                      </label>
                    </span>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        <div className="note-strip">
          录制：勾选只改草稿，随下方「保存」一起提交；保存后引擎下一拍（每 10
          秒一拍）生效。生效那一拍，窗口还没结束的在跑市场（含已提前挂起、尚未开始的）整窗按
          disabled 剔除、计入剔除；窗口已经结束、正在等收尾评估（结束后约 15–25
          秒收尾）的照常收尾，按真实结果计入。关闭期间不再发现新窗口；关闭前已发现、还没开始的窗口（至多
          2 个）到挂起时刻不挂起、不开轮、直接收档，不计入剔除。重新打开后，关闭期间已收档或已剔除的窗口不会补录：下一拍发现层只补还没发现过的窗口，录制从第一个没在关闭期间被收档或剔除的窗口恢复；当前窗口若是这时才补上的，会中途挂起，挂起前那段按断线计（超过
          2 秒即整窗剔除），它之后的窗口完整录制。新加的币默认启用；从币种里删掉的币视同关闭（在跑窗口剔除、已发现的窗口到点收档），它的开关随之清掉，再加回来默认启用。/updown
          上关掉的策略挂琥珀色「已停用」标签（与策略中心一致）、不参与「领先」评定，战绩照常显示；全部策略都关掉时，这里与
          /updown 的录制状态显示「全部策略已关闭」，不再标红；露出全部关掉（/updown
          上一条策略都没有）时，公众看到的录制状态只是中性的「—」，不报「全部策略已关闭」、不报停用或在线，也不标红。
        </div>
        <div className="note-strip">
          露出：同样随「保存」提交，保存后 /updown
          的下一次请求即按新配置（不经引擎）。未露出的策略在匿名访客拿到的
          /api/updown 响应里整条不存在——列表行、卡片、格与曲线、轮明细、单轮详情（404）、KPI
          汇总（已记录窗口 / 已结算 · 剔除 / 累计净盈亏 /
          反转率）都不含它；导出 CSV 不含它的轮，点名它的币种 +
          周期返回 404；它的「已停用」状态也不出现在公开响应里。例外：响应里的
          recorder
          整块是录制器全局口径（连接、在录市场、每秒消息、最后消息距今、待结算、stuck、发现停滞），不按策略拆，仍含未露出策略的市场——页面上就是
          KPI「录制状态」一格。/updown
          分组头的「n 条」只数露出的，一组全部未露出时整组不显示。管理预览（下方「打开
          /updown 全量预览」）照常显示全部策略，未露出的挂灰色「未露出」标签、不参与「领先」评定（预览里的领先与公众看到的一致）。与录制互相独立：不露出照常录制，关掉录制也不影响露出（露出的已停用策略照常挂「已停用」）。新加的币默认露出；从币种里删掉的币对公众同样不露出（它的历史不再计入公开的
          KPI 汇总），再加回来默认露出。
        </div>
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
            max={10000}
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
            max={10000}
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
        变体(固定在代码里)
      </div>
      <div className="filter-row" style={{ marginBottom: "var(--s-4)" }}>
        {data.variants.map((v) => (
          <Tag key={v.code} variant={v.primary ? "brand" : "default"}>
            {v.code} · 止损 {v.stopPrice} ·{" "}
            {v.policy === "keep" ? "第二止损保留" : "第二止损撤销"}
            {v.execDelayMs != null && ` · 执行延迟 ${v.execDelayMs} 毫秒(对照)`}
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
              <th
                className="is-right"
                title="当前会话里最近一帧的时间(状态行列出的全部会话,含暂时断线的;引擎每拍写一次)"
              >
                最后消息
              </th>
              <th
                className="is-right"
                title="上一拍到这一拍的消息速率;状态行按每秒取整,这里 ×60"
              >
                每分钟消息
              </th>
              <th className="is-right">在录市场</th>
              <th className="is-right">待结算</th>
              <th
                className="is-right"
                title="结不了算的市场:窗口结束 24 小时后 gamma 仍无终局,或终局价无法判定胜负;非 0 要人工查看"
              >
                stuck
              </th>
              <th
                className="is-right"
                title="发现层连续找不到市场的停滞秒数 / 批次数;停滞 ≥600 秒引擎扣心跳,再过 5 分钟健康度页判红"
              >
                发现停滞
              </th>
              <th className="is-right">市场状态计数</th>
              <th className="is-right">24h 结算 / 剔除</th>
              <th
                className="is-right"
                title="库里每秒路径(gzip)的总体积 / 还存着路径的市场数;超过「路径保留天」的路径每小时裁剪"
              >
                路径存储
              </th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td data-label="状态写入">{st ? agoText(st.updatedAt) : "—"}</td>
              <td className="is-right" data-label="连接">
                {connected} / {sessions.length}
              </td>
              <td className="is-right" data-label="最后消息">
                {lastMsgMs != null
                  ? agoText(Math.floor(lastMsgMs / 1000))
                  : "—"}
              </td>
              <td className="is-right" data-label="每分钟消息">
                {st ? `${msgsPerMin} 条/分` : "—"}
              </td>
              <td className="is-right" data-label="在录市场">
                {st?.liveMarkets ?? 0}
              </td>
              <td className="is-right" data-label="待结算">
                {st?.pendingSettlement ?? 0}
              </td>
              <td className="is-right" data-label="stuck">
                {stuck > 0 ? (
                  <span className="down">{stuck}</span>
                ) : (
                  <span className="muted">0</span>
                )}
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
              <td className="is-right" data-label="路径存储">
                {fmtMB(data.overview.pathBytes ?? 0)} /{" "}
                {data.overview.pathMarkets ?? 0} 市场
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <div className="ds-label" style={{ marginBottom: "var(--s-3)" }}>
        最近连接会话
      </div>
      {data.overview.seq24h && (
        <p className="muted" style={{ marginBottom: "var(--s-3)" }} title="上游盘口消息带 epoch + seq(同一资产逐条 +1)。跳号、换代、或者跟过编号后来了不带编号的消息,都算一次漏更新:丢掉这个资产的本地盘口,退订再订阅,等新的全量 book。等全量期间模拟器停在最后一份可信盘口上">
          近 24 小时盘口漏更新:{data.overview.seq24h.sessions} 条连接里{" "}
          {data.overview.seq24h.gaps > 0 ? (
            <span className="down">
              {data.overview.seq24h.gapSessions} 条漏过,共 {data.overview.seq24h.gaps} 次
            </span>
          ) : (
            "没有漏过"
          )}
          ;等全量合计 {(data.overview.seq24h.resyncMs / 1000).toFixed(1)} 秒;丢掉的过期消息{" "}
          {data.overview.seq24h.stale} 条
        </p>
      )}
      <div className="ds-table-wrap">
        <table className="ds-table">
          <thead>
            <tr>
              <th title="这条连接所属的市场(币种 + 周期)与该市场的窗口开始时间;旧版每 5 分钟窗口一条连接时的行只有窗口时间">
                市场
              </th>
              <th>打开</th>
              <th>关闭</th>
              <th className="is-right">订阅</th>
              <th className="is-right">消息</th>
              <th className="is-right">重连</th>
              <th className="is-right">断线 ms</th>
              <th
                className="is-right"
                title="录制器在这条连接上计的错误数(连接失败、非 JSON 帧、消息处理 / 落库抛错);同类告警日志每 60 秒至多一行,这里是全数。非 0 去日志查 [updown] ws … 行"
              >
                错误
              </th>
              <th
                className="is-right"
                title="盘口编号漏更新次数(跳号 / 换代 / 编号缺失),括号里是等全量的毫秒;0 显示灰色"
              >
                漏更新
              </th>
              <th title="这条连接最后一次被断开的 code 与原因(1013 = 服务端判定慢消费者,标红;- silent = 静默超过 15 秒判死);整段没断过线为「—」">
                最近关闭
              </th>
            </tr>
          </thead>
          <tbody>
            {data.overview.sessions.map((s) => (
              <tr key={s.id}>
                <td data-label="市场">{marketCell(s)}</td>
                <td data-label="打开">{timeText(s.opened_at)}</td>
                <td data-label="关闭">
                  {s.closed_at ? (
                    <>
                      {timeText(s.closed_at)}
                      {s.error === RESTART_REASON && (
                        <span
                          className="muted"
                          title="上个引擎进程没来得及关闭这条连接,由引擎重启后的第一拍收尾;计数没有落库"
                        >
                          {" "}
                          · {s.error}
                        </span>
                      )}
                    </>
                  ) : (
                    <span
                      className="faint"
                      title="连接还开着(上个引擎进程遗留的行会在引擎重启后的第一拍收尾)"
                    >
                      未关闭
                    </span>
                  )}
                </td>
                <td className="is-right" data-label="订阅">
                  {s.assets}
                </td>
                <td className="is-right" data-label="消息">
                  {countsWritten(s) ? s.msgs : unwritten}
                </td>
                <td className="is-right" data-label="重连">
                  {countsWritten(s) ? s.reconnects : unwritten}
                </td>
                <td className="is-right" data-label="断线 ms">
                  {countsWritten(s) ? s.downtime_ms : unwritten}
                </td>
                <td className="is-right" data-label="错误">
                  {!countsWritten(s) ? (
                    unwritten
                  ) : (s.errors ?? 0) > 0 ? (
                    <span className="down">{s.errors}</span>
                  ) : (
                    <span className="muted">0</span>
                  )}
                </td>
                <td className="is-right" data-label="漏更新">
                  {!countsWritten(s) ? (
                    unwritten
                  ) : (s.seq_gaps ?? 0) > 0 ? (
                    <span className="down">
                      {s.seq_gaps}
                      <span className="muted"> ({s.resync_ms ?? 0} ms)</span>
                    </span>
                  ) : (
                    <span className="muted">0</span>
                  )}
                </td>
                <td data-label="最近关闭">{lastCloseCell(s)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="note-strip">
          每个市场一条连接(只订阅它的 Up / Down 两个 token),挂起时开(窗口开始前约 15–25
          秒)、结束评估后关(窗口结束后约 15–25 秒,评估完覆盖率即关);断线后第一次立即重连,每次连上不满
          5 秒又被断开才逐级退避(0.5 → 1 → 2 → 4 → 8 秒),存活满 5 秒的连接再断开又从立即重连开始。断线毫秒是该市场窗口内没有可用连接的时间(静默超过
          15 秒也算),窗口剔除只看这个市场自己的连接。消息 / 重连 / 断线 / 错误 / 最近关闭在连接关闭时才落库,未关闭的行显示「—」;引擎重启时上个进程开着的连接来不及落库,引擎重启后的第一拍把这些行收尾(关闭列标
          engine_restart),计数同样显示「—」。表里列最近 40 条。
        </div>
      </div>
    </section>
  );
}

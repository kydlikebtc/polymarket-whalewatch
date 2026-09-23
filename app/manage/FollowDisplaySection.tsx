"use client";

import { useCallback, useEffect, useState } from "react";
import {
  IDENTITY_T,
  fmtUsd0,
  paramsHint,
  type ParamsView,
} from "../../lib/followParamsHint";
import { PREVIEW_HREF } from "../follow/previewMode";
import { Tag } from "../ui";
import { SectionHead } from "./bits";
import { authHeaders } from "./shared";

// 区块:策略中心(/follow)的对外展示面。
//
// 这一页要回答运营的两个问题:「公众现在看得到什么」与「我想让他们看到什么」。
// 所以结构是「开关在上,全量在下」—— 下面那张表**永远显示全部档**(含
// 被藏起来的档与被藏起来的参数),它就是运营用来核对自己藏了什么的底稿。
// 藏起来的东西如果在管理页也看不见,这个开关就没法被验证。
//
// 数据来自两个接口,职责分开:
//   · /api/admin/follow-display —— 配置本身(开关 + 白名单 + 档位清单);
//   · /api/follow(带管理令牌)—— 全量战绩与参数。那条路由对 admin 返全量,
//     这里直接复用,不在管理端再实现一遍同样的聚合(两份聚合必然漂移)。

interface Settings {
  cards: boolean;
  curve: boolean;
  matrix: boolean;
  positions: boolean;
  showParams: boolean;
  visibleCodes: string[] | null;
}

interface StrategyMeta {
  name: string;
  code: string | null;
  key: string;
  enabled: boolean;
  visible: boolean;
}

interface AdminPayload {
  settings: Settings;
  defaults: Settings;
  strategies: StrategyMeta[];
}

/** /api/follow 里本区块要用的那一小块(带令牌时为全量)。 */
interface FollowStrategy {
  id: number;
  name: string;
  params: ParamsView;
  metrics: {
    totalRealized: number;
    settledCount: number;
    openCount: number;
    winRate: number | null;
    maxDrawdown: number;
  };
}

const MODULES: { key: keyof Settings; label: string; hint: string }[] = [
  {
    key: "cards",
    label: "策略卡片（含详情）",
    hint: "卡片/列表两种视图与详情弹窗。关掉时连「列表/卡片」切换器一起收起",
  },
  {
    key: "curve",
    label: "结算净值曲线",
    hint: "累计已实现盈亏的阶梯曲线",
  },
  {
    key: "matrix",
    label: "赛道 × 策略优势矩阵",
    hint: "哪类信号在哪个赛道有 edge 的透视表",
  },
  {
    key: "positions",
    label: "仓位明细",
    hint: "已结算/持有中的逐仓表,含页面级深度分析入口",
  },
];

const MINUS = "−"; // U+2212,与全站一致(不用 ASCII 连字符)

function signedUsd(n: number): string {
  return `${n < 0 ? MINUS : "+"}$${fmtUsd0(Math.abs(n))}`;
}

/**
 * 回撤专用:永远是「跌了多少」,所以只有负号或零,没有正号。
 *
 * 不能直接写 signedUsd(-x):回撤为 0 时 `-0 < 0` 是 false,会渲染成「+$0」——
 * 一个带正号的回撤读起来像「涨了 0」,是错的读数。
 */
function drawdownUsd(n: number): string {
  const v = Math.abs(n);
  return v === 0 ? "$0" : `${MINUS}$${fmtUsd0(v)}`;
}

export default function FollowDisplaySection({ token }: { token: string }) {
  const [data, setData] = useState<AdminPayload | null>(null);
  const [draft, setDraft] = useState<Settings | null>(null);
  const [rows, setRows] = useState<FollowStrategy[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  // 读取失败与保存回执分开存(与 MarketCardSection 同一理由:save 后会 void
  // load(),共用一个状态会让「已保存」被随后的加载结果冲掉)。
  const [loadErr, setLoadErr] = useState<string | null>(null);
  // 战绩镜像单独记错:配置读到了但战绩没读到时,开关照样该能用。
  const [rowsErr, setRowsErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/follow-display", {
        headers: authHeaders(token),
      });
      const body = (await res.json()) as AdminPayload & { error?: string };
      if (!res.ok) {
        setLoadErr(body.error ?? `HTTP ${res.status}`);
        return;
      }
      setLoadErr(null);
      setData(body);
      setDraft(body.settings);
    } catch (e) {
      setLoadErr(e instanceof Error ? e.message : String(e));
    }
    // 战绩镜像:带令牌打公开路由,拿到的是未经投影的全量(参数没被剥、
    // 未露出的档也在里面)—— 那正是这张表存在的意义。
    try {
      const res = await fetch("/api/follow", { headers: authHeaders(token) });
      const body = (await res.json()) as {
        strategies?: FollowStrategy[];
        error?: string;
      };
      if (!res.ok || body.error) {
        setRowsErr(body.error ?? `HTTP ${res.status}`);
        return;
      }
      setRowsErr(null);
      setRows(body.strategies ?? []);
    } catch (e) {
      setRowsErr(e instanceof Error ? e.message : String(e));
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
      const res = await fetch("/api/admin/follow-display", {
        method: "POST",
        headers: { ...authHeaders(token), "content-type": "application/json" },
        body: JSON.stringify(draft),
      });
      const body = (await res.json()) as {
        settings?: Settings;
        error?: string;
      };
      if (!res.ok || !body.settings) {
        setNote(body.error ?? "保存失败");
        return;
      }
      // 回读生效值:白名单的归一化(去空白/去重)在服务端做,提交什么不等于
      // 生效什么 —— 直接把生效值写回,不让两者分叉。
      setDraft(body.settings);
      setNote("已保存");
      void load();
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
        <SectionHead title="📈 策略中心（对外展示面）" />
        {loadErr && (
          <div
            className="ds-callout ds-callout--error"
            style={{ marginBottom: "var(--s-3)" }}
          >
            {loadErr}
          </div>
        )}
        <div className="ds-empty">
          {loadErr ? "读不到展示面配置。" : "正在读取展示面配置…"}
          {loadErr && (
            <div className="ds-hint" style={{ marginTop: "var(--s-2)" }}>
              通常是管理令牌失效;换令牌后自动重试。
            </div>
          )}
        </div>
      </section>
    );
  }

  // 战绩按档名 join 到档位清单上。清单是权威(它来自 follow_strategies),
  // 战绩缺失(接口失败/新档还没跑过)只让指标列显示「—」,不影响勾选。
  const byName = new Map((rows ?? []).map((r) => [r.name, r]));
  const visibleCount = data.strategies.filter((s) =>
    draft.visibleCodes == null ? true : draft.visibleCodes.includes(s.key),
  ).length;
  const total = data.strategies.length;

  const setVisible = (key: string, on: boolean) => {
    // null(全露出)被点掉任何一档时要先实体化成完整列表,否则「取消一档」
    // 会被记成「只留这一档」—— 这是白名单语义最容易写错的地方。
    const base = draft.visibleCodes ?? data.strategies.map((s) => s.key);
    const next = on
      ? [...new Set([...base, key])]
      : base.filter((k) => k !== key);
    setDraft({ ...draft, visibleCodes: next });
  };

  const allVisible = draft.visibleCodes == null;
  const dash = <span className="muted">—</span>;

  return (
    <section
      id="followdisplay"
      className="ds-card"
      style={{
        padding: "var(--s-5)",
        marginBottom: "var(--s-5)",
        scrollMarginTop: "var(--s-6)",
      }}
    >
      <SectionHead
        title="📈 策略中心（对外展示面）"
        aside={
          <span className="ds-hint">
            露出 {allVisible ? total : visibleCount} / {total} 档
          </span>
        }
        hint="管的是 /follow 对公众显示什么,露出白名单同时决定公开周报(X / TG / 图卡)统计哪些档;本区块自己始终显示全量。"
      />

      {loadErr && (
        <div
          className="ds-callout ds-callout--error"
          style={{ marginBottom: "var(--s-3)" }}
        >
          {loadErr}
        </div>
      )}

      {/* 口径先行:两类开关的作用层次不同,这是读这张表之前必须知道的事。 */}
      <div
        className="ds-callout ds-callout--warn"
        style={{ marginBottom: "var(--s-4)" }}
      >
        <b>「露出」与「参数」是真隐藏</b>
        {
          "：未露出的档、以及关掉参数后的阈值，在公开的 /api/follow 响应里根本不存在，curl 也拿不到。而四个"
        }
        <b>模块开关只管页面画不画</b>
        {
          "：数据照常下发（优势矩阵与仓位明细吃同一份仓位数组，按模块剥数据会互相打死）。未露出的档也不计入公开周报(X / TG / 图卡)的逐档行与合计。"
        }
      </div>

      <div className="ds-label" style={{ marginBottom: "var(--s-3)" }}>
        页面模块
      </div>
      <div
        className="filter-row"
        role="group"
        aria-label="页面模块开关"
        style={{ marginBottom: "var(--s-4)" }}
      >
        {MODULES.map((m) => (
          <label
            key={m.key}
            className="ds-btn ds-btn--sm"
            style={{ cursor: "pointer", fontWeight: 400 }}
            title={m.hint}
          >
            <input
              type="checkbox"
              checked={draft[m.key] as boolean}
              onChange={(e) =>
                setDraft({ ...draft, [m.key]: e.target.checked })
              }
            />
            {m.label}
          </label>
        ))}
      </div>

      <div className="ds-label" style={{ marginBottom: "var(--s-3)" }}>
        策略参数
      </div>
      <div className="filter-row" style={{ marginBottom: "var(--s-5)" }}>
        <label
          className="ds-btn ds-btn--sm"
          style={{ cursor: "pointer", fontWeight: 400 }}
          title="关 = 公开响应里不含任何阈值字段,页面上的门槛条/详情参数/悬停提示一并消失"
        >
          <input
            type="checkbox"
            checked={draft.showParams}
            onChange={(e) =>
              setDraft({ ...draft, showParams: e.target.checked })
            }
          />
          对外公开策略参数阈值
        </label>
        <span className="ds-hint">
          默认关。开了等于把「≥N 钱包 · 每钱包 ≥$X · $Y/信号 ·
          偏离≤N¢」这套配方公开。
        </span>
      </div>

      <div
        className="filter-row"
        style={{
          marginBottom: "var(--s-3)",
          justifyContent: "space-between",
        }}
      >
        <span className="ds-label">逐档露出 · 全量战绩</span>
        <span style={{ display: "flex", gap: "var(--s-2)" }}>
          <button
            type="button"
            className="ds-btn ds-btn--sm"
            onClick={() => setDraft({ ...draft, visibleCodes: null })}
            title="回到「全部露出」(白名单置空,新加的档会自动露出)"
          >
            全部露出
          </button>
          <button
            type="button"
            className="ds-btn ds-btn--sm"
            onClick={() => setDraft({ ...draft, visibleCodes: [] })}
            title="一档都不露出。策略中心会只剩一句「暂未开放」"
          >
            全部隐藏
          </button>
        </span>
      </div>

      {rowsErr && (
        <div
          className="ds-callout ds-callout--error"
          style={{ marginBottom: "var(--s-3)" }}
        >
          {`战绩读不到(${rowsErr})—— 勾选仍可用,指标列显示「—」。`}
        </div>
      )}

      <div className="ds-table-wrap">
        <table className="ds-table">
          <thead>
            <tr>
              <th>露出</th>
              <th>档位</th>
              <th title="订阅方按 code 认档;白名单也按它存,不按自增 id">
                档位码
              </th>
              <th>参数（完整）</th>
              <th className="is-right">结算净值</th>
              <th className="is-right">胜率</th>
              <th className="is-right" title="已结算 / 持有中">
                仓位
              </th>
              <th
                className="is-right"
                title="净值曲线从峰值到后续谷底的最大跌幅"
              >
                最大回撤
              </th>
            </tr>
          </thead>
          <tbody>
            {data.strategies.map((s) => {
              const r = byName.get(s.name);
              const on = allVisible || draft.visibleCodes!.includes(s.key);
              return (
                <tr key={s.key}>
                  <td data-label="露出">
                    <input
                      type="checkbox"
                      checked={on}
                      aria-label={`${s.name} 在策略中心露出`}
                      onChange={(e) => setVisible(s.key, e.target.checked)}
                    />
                  </td>
                  <td className="cell-wrap" data-label="档位">
                    {s.name} {!s.enabled && <Tag variant="down">策略停用</Tag>}
                  </td>
                  <td className="cell-wrap" data-label="档位码">
                    {s.code ?? (
                      <span
                        className="muted"
                        title="运营手工建的档没有对外码,白名单按档名点名"
                      >
                        无（按档名）
                      </span>
                    )}
                  </td>
                  {/* 参数在这里**永远**画出来,不看 showParams —— 这张表就是
                      用来核对「我藏起来的到底是什么」的。 */}
                  <td className="cell-wrap" data-label="参数">
                    {r ? paramsHint(r.params, IDENTITY_T) : dash}
                  </td>
                  <td
                    className="is-right"
                    style={{ whiteSpace: "nowrap" }}
                    data-label="结算净值"
                  >
                    {r ? (
                      <span
                        className={r.metrics.totalRealized >= 0 ? "up" : "down"}
                      >
                        {signedUsd(r.metrics.totalRealized)}
                      </span>
                    ) : (
                      dash
                    )}
                  </td>
                  <td className="is-right" data-label="胜率">
                    {r?.metrics.winRate != null
                      ? `${Math.round(r.metrics.winRate * 100)}%`
                      : dash}
                  </td>
                  <td
                    className="is-right"
                    style={{ whiteSpace: "nowrap" }}
                    data-label="仓位"
                  >
                    {r ? (
                      <>
                        {r.metrics.settledCount}
                        <span className="muted"> / {r.metrics.openCount}</span>
                      </>
                    ) : (
                      dash
                    )}
                  </td>
                  <td className="is-right" data-label="最大回撤">
                    {r ? drawdownUsd(r.metrics.maxDrawdown) : dash}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <div className="note-strip">
          {
            "「策略停用」的档连纸面开仓都不做,露出与否只影响它那份历史战绩还看不看得见。"
          }
        </div>
      </div>

      <div className="filter-row" style={{ marginTop: "var(--s-4)" }}>
        {/* 描边白底 —— 页头「刷新」是全页唯一的蓝底主按钮。 */}
        <button
          className="ds-btn"
          onClick={() => void save()}
          disabled={saving}
        >
          {saving ? "保存中…" : "保存"}
        </button>
        {note && <span className="ds-hint">{note}</span>}
        <span className="ds-hint">
          改动要点「保存」才生效;前台下一次拉数即按新配置渲染。
        </span>
      </div>

      {/* 全量预览入口。刻意**只在这里**存在 —— /follow 页面上不挂任何预览
          按钮或提示,免得把「还有一个管理视角」这件事白送给访客(与 /manage
          整页藏在令牌门后是同一条纪律)。
          进去要令牌:预览把本浏览器 localStorage 里的管理令牌发给
          /api/follow,服务端只认这个头;没验证过或已失效时那边给一道明确的
          门,而不是退回公众视图装作没事(见 app/follow/previewMode.ts)。
          新窗口打开:运营通常是「改一版 → 看一眼 → 回来再改」,不该把
          /manage 这一页顶掉。 */}
      <div className="filter-row" style={{ marginTop: "var(--s-3)" }}>
        <a
          className="ds-btn"
          href={PREVIEW_HREF}
          target="_blank"
          rel="noopener"
          title="以管理身份打开策略中心:忽略上面四个模块开关、显示全部档位与完整参数。需要本浏览器已验证过管理令牌"
        >
          全量预览策略中心 ↗
        </a>
        <span className="ds-hint">
          所见即所得地看前台那四块;预览页会同时标出公众此刻看到的是什么。
        </span>
      </div>
    </section>
  );
}

"use client";

import type { AdminSignalOverview } from "../../lib/adminOverview";
import { Tag } from "../ui";
import type { ReactNode } from "react";
import { busTypeEnabled, type BusDefLike } from "./routing";
import { pushTally } from "./shared";

// Overview tables live on dedicated submenu pages; their content stays visible.
function OverviewPanel({
  title,
  hint,
  children,
}: {
  title: string;
  hint: string;
  children: ReactNode;
}) {
  return (
    <section>
      <header className="manage-map__header">
        <h3>{title}</h3>
        <p>{hint}</p>
      </header>
      {children}
    </section>
  );
}

export function SignalLinesOverview({
  overview,
  onJump,
  active,
}: {
  overview: AdminSignalOverview | null;
  onJump: (section: string) => void;
  /** 当前展开的子 tab —— 表里高亮对应行,让地图和视口互相咬合。 */
  active?: string;
}) {
  // 影子档(拆单聚合 P23)不算可推送的档,分子分母都不含它。
  const tally = overview ? pushTally(overview.strategies) : null;
  const pushed = tally?.pushed ?? null;
  const total = tally?.total ?? null;
  const lines = [
    {
      no: "①",
      name: "原始事件信号",
      what: "大额成交 / 聪明钱共识 / 钱包发现(+待接入:分歧/拆单/赛前)",
      manage: "总线逐类型开关+阈值;大额/共识的进料闸在 🅐 告警条件",
      dest: "TG 告警 · 𝕏 大单/共识帖 · webhook · API bus[]",
      status: "事件:触发即发出,不可变,有稳定 id",
      jump: "events",
      isView: false,
    },
    {
      no: "②",
      name: "策略信号",
      what: "26 档纸面策略的买入/结算事件(strategy_signals 台账),另有 1 个只记台账、不推送的影子档",
      manage: "逐档推送开关(默认全关,按战绩放开)",
      dest: "TG 信号频道(付费+公开延迟) · API strategies 段 · webhook · 𝕏 战报",
      status:
        pushed != null && total != null
          ? `推送中 ${pushed} / ${total} 档`
          : "…",
      jump: "signals",
      isView: false,
    },
    {
      no: "👁",
      name: "视图",
      what: "active[]/settled[](① 的折叠) · record30d · strategies 段",
      manage: "无 —— 折叠规则是固定常量,数据请求时现算",
      dest: "不适用:视图无管线,想被推送订阅 ① 或 ②",
      status: "回答「现在该看什么」",
      jump: "views",
      isView: true,
    },
    {
      no: "🎯",
      name: "按需查询",
      what: "市场深度卡及其持仓/结算/复盘子段、钱包盈亏卡:调用方点名一个市场或钱包,现打上游(/api/market-card、/api/wallet-card)",
      manage: "深度卡的上游预算 / 新鲜期 / 陈旧闸 / 工作集上限(在 🚚 下游管线);子段与钱包卡按 key 限流,无旋钮",
      dest: "不适用:无管线可推 —— 它是拉取,不是推送",
      status: "对外端点里会按点名打上游的这一类,故有预算与 429 背压",
      jump: "card",
      isView: true,
    },
  ];
  return (
    <OverviewPanel
      title="信号、视图与按需查询"
      hint="选择产出查看详情；推送与接入配置位于左侧「下游管线」。"
    >
      <div style={{ overflowX: "auto" }}>
        <table className="ds-table">
          <thead>
            <tr>
              <th>产出</th>
              <th>是什么</th>
              <th>在这页管什么</th>
              <th>可达管线</th>
              <th>状态</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => (
              <tr
                key={l.no}
                role="button"
                tabIndex={0}
                style={{ cursor: "pointer" }}
                title="切换到该子模块"
                onClick={() => onJump(l.jump)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onJump(l.jump);
                  }
                }}
              >
                {/* 行级强调一律不要(没有整行染色、没有整行调暗、没有字号
                    跳档)—— 轻重只靠徽章:蓝=当前打开的那一档,灰底名称标签
                    =「非信号」这类分类事实。 */}
                <td style={{ whiteSpace: "nowrap" }}>
                  {l.no} {l.name} {l.isView && <Tag>非信号</Tag>}{" "}
                  {active === l.jump && <Tag variant="brand">当前</Tag>}
                </td>
                {/* data-label = 窄屏堆叠卡的行首标签(表头此时被隐藏)。
                    首列不带 label,它在堆叠态是卡头。 */}
                <td className="cell-wrap" data-label="是什么">
                  {l.what}
                </td>
                <td className="cell-wrap" data-label="在这页管什么">
                  {l.manage}
                </td>
                <td className="cell-wrap" data-label="可达管线">
                  {l.dest}
                </td>
                <td className="cell-wrap" data-label="状态">
                  {l.status}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {/* 说明条里不用粗体做强调 —— 层级来自 1px 分格线与小标,不来自字重
          跳档;要突出的那半句改用主文字色,与周围的 muted 分开。中文长句写成
          字符串表达式:JSX 文本被折行时,换行会渲染成一个空格,在汉字中间夹
          出一道缝(此前的「同一共识组 升级时」)。 */}
      <div className="note-strip">
        <span style={{ color: "var(--ww-text)" }}>触发后发出的才是信号</span>
        {
          ";视图是事件的折叠 —— 把每条共识升级事件当独立信号计数是唯一的坑,视图已替你折叠好。"
        }
      </div>
    </OverviewPanel>
  );
}

export function PipelinesOverview({
  overview,
  onJump,
  active,
}: {
  overview: AdminSignalOverview | null;
  onJump: (section: string) => void;
  active?: string;
}) {
  const keys = overview?.ops.activeKeys ?? null;
  const tgOk = overview?.ops.tg;
  const pipes = [
    {
      no: "🅐",
      name: "Telegram",
      carries:
        "① 告警频道(env) · ② 信号频道(付费实时 + 公开延迟) · 多目标(tg_targets,按类型分发)",
      manage: "bot+频道组合的增删改/暂停,按类型分发",
      // 状态是徽章不是句子:绿=正常、红=停跳/连败。灰底只给名称标签,不表
      // 状态 —— 所以「判不了」(从没发过任何一条)走 faint 文字而不是第五类
      // 徽章,与 KPI 条、健康度区块同一副面孔。
      status:
        tgOk == null ? (
          <span className="faint">无发送记录</span>
        ) : tgOk.failing ? (
          <Tag variant="down">连败 {tgOk.consecutiveSendFailures}</Tag>
        ) : (
          <Tag variant="up">正常</Tag>
        ),
      jump: "tg",
    },
    {
      no: "D",
      name: "Discord",
      carries: "事件与策略信号、市场榜单、战报和周报，按频道规则投递",
      manage: "频道、内容路由、会员角色与投递记录",
      status: "在模块中查看",
      jump: "discord",
    },
    {
      no: "🅑",
      name: "API key + webhook",
      carries:
        "拉取:①②③ 全部(按 key 订阅范围/tier) · webhook 推送:② 策略 + ③ 总线(端点勾选)",
      manage: "key 签发/吊销(范围+tier),端点登记/测试/熔断恢复",
      status: keys != null ? `有效 key ${keys}` : "…",
      jump: "keys",
    },
    {
      no: "🅒",
      name: "𝕏 播报",
      carries:
        "① 大单/共识帖 · ② 战报 + 每日战报榜 · 赛前聚合 · 周报(公共获客,非订阅方管线)",
      manage: "授权账号主备/内容类型开关/发帖历史",
      status: "见区块内",
      jump: "x",
    },
    {
      no: "🎯",
      name: "市场深度卡",
      carries: "按需读取市场全景与深度数据",
      manage: "查询预算、新鲜期与工作集上限",
      status: "按需查询",
      jump: "card",
    },
  ];
  return (
    <OverviewPanel
      title="对外投递与接入"
      hint="选择管线进入配置；各渠道的详细状态在对应模块中查看。"
    >
      <div style={{ overflowX: "auto" }}>
        <table className="ds-table">
          <thead>
            <tr>
              <th>管线</th>
              <th>承载哪些信号</th>
              <th>在这页管什么</th>
              <th>状态</th>
            </tr>
          </thead>
          <tbody>
            {pipes.map((p) => (
              <tr
                key={p.no}
                role="button"
                tabIndex={0}
                style={{ cursor: "pointer" }}
                title="切换到该子模块"
                onClick={() => onJump(p.jump)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onJump(p.jump);
                  }
                }}
              >
                <td style={{ whiteSpace: "nowrap" }}>
                  {p.no} {p.name}{" "}
                  {active === p.jump && <Tag variant="brand">当前</Tag>}
                </td>
                <td className="cell-wrap" data-label="承载哪些信号">
                  {p.carries}
                </td>
                <td className="cell-wrap" data-label="在这页管什么">
                  {p.manage}
                </td>
                <td className="cell-wrap" data-label="状态">
                  {p.status}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </OverviewPanel>
  );
}

/** /api/admin/signals GET 附带的路由开关态(见 route 的 buildRouting)。 */
export interface RoutingState {
  alertPush: boolean;
  /** 合单推送开着(引擎开着、push = on)。老版本的接口没有这一项。 */
  orderPush?: boolean;
  xKinds: Record<string, boolean>;
  tgTargetKinds: Record<string, number>;
  webhookTypes: Record<string, number>;
}

/**
 * 矩阵的列头 —— 表头与每格的 data-label 同源,窄屏堆叠时行首标签就是这几个。
 * 顺序即 rows[].cells 的顺序,改一处等于改两处。
 */
const MATRIX_COLS = ["🅐 Telegram", "🅑 API 拉取", "🅑 webhook", "🅒 𝕏"];

/**
 * 路由矩阵:信号线 × 管线,每格显示当前状态并点击直达**属主开关**所在的
 * 子模块。刻意不造第二套路由配置存储 —— 每个开关只有一个属主(告警总开关
 * 在 alert-config、𝕏 在 x_broadcast_kinds、总线在 bus_signal_settings、
 * webhook 在端点勾选),矩阵只是把它们拼成一张可导航的图。造第二套意味着
 * 两处状态互相追赶,那正是本次重排要消灭的「乱糟糟」。
 */
export function RoutingMatrix({
  routing,
  busDefs,
  channels,
  onJump,
}: {
  routing: RoutingState | null;
  /**
   * 信号定义 —— **唯一真相**。这里曾经收的是 legacy 的 busSettings,而那份
   * 配置早已「不再参与任何判定」,新 UI 的 defAction 也不回写它:启用了一档,
   * 矩阵却照旧显示「关」。见 ./routing.ts。
   */
  busDefs: BusDefLike[] | null;
  /** ops.channels(已配置的投递通道键:tg_paid/tg_public/webhook:N)。 */
  channels: { key: string }[] | null;
  onJump: (section: string) => void;
}) {
  // 空态不返回 null:这块默认展开,routing 还没回来时整张矩阵连同标题条
  // 一起消失,运营者看不出是「在加载」还是「这版接口没这块」,数据回来后
  // 卡片又突然长高一截。
  if (!routing) {
    return (
      <OverviewPanel
        title="信号与管线连接"
        hint="每格显示当前开关状态，点击进入对应配置。"
      >
        <div className="ds-empty">
          {"还没读到当前接线状态。"}
          <div className="ds-hint" style={{ marginTop: "var(--s-2)" }}>
            {
              "用页头「刷新总览」再取一次;取不到也不影响改开关,属主子模块照常可用。"
            }
          </div>
        </div>
      </OverviewPanel>
    );
  }
  const on = (b: boolean) => (b ? "开" : "关");
  const tgSignal =
    channels?.some((c) => c.key === "tg_paid" || c.key === "tg_public") ??
    false;
  const busOn = (t: string) => busTypeEnabled(busDefs, t);
  const wh = (t: string) => routing.webhookTypes[t] ?? 0;
  const tgt = (k: string) => routing.tgTargetKinds[k] ?? 0;
  const rows: {
    line: string;
    cells: { text: string; jump: string | null }[];
  }[] = [
    {
      line: "① 大额成交",
      cells: [
        {
          text: `告警 ${on(routing.alertPush)} · 目标 ${tgt("large")}`,
          jump: "rules",
        },
        { text: `bus[] ${on(busOn("large"))}`, jump: "events" },
        {
          text: `总线${on(busOn("large"))} · 端点 ${wh("large")}`,
          jump: "events",
        },
        { text: `大单帖 ${on(routing.xKinds.whale === true)}`, jump: "x" },
      ],
    },
    {
      line: "① 聪明钱共识",
      cells: [
        { text: `频道即发 · 目标 ${tgt("consensus")}`, jump: "tg" },
        { text: `bus[] ${on(busOn("consensus"))}`, jump: "events" },
        {
          text: `总线${on(busOn("consensus"))} · 端点 ${wh("consensus")}`,
          jump: "events",
        },
        {
          text: `共识帖 ${on(routing.xKinds.consensus === true)}`,
          jump: "x",
        },
      ],
    },
    {
      line: "① 钱包发现",
      cells: [
        { text: "不接 TG(设计如此)", jump: null },
        { text: `bus[] ${on(busOn("discovery"))}`, jump: "events" },
        {
          text: `总线${on(busOn("discovery"))} · 端点 ${wh("discovery")}`,
          jump: "events",
        },
        { text: "不接 𝕏(设计如此)", jump: null },
      ],
    },
    {
      // 合单事件(拆单聚合 S21):总线的 order 类型和 Telegram 的合单推送开关互相独立。
      line: "① 合单事件",
      cells: [
        {
          text: `合单推送 ${on(routing.orderPush === true)}`,
          jump: "order-engine",
        },
        { text: `bus[] ${on(busOn("order"))}`, jump: "events" },
        {
          text: `总线${on(busOn("order"))} · 端点 ${wh("order")}`,
          jump: "events",
        },
        routing.orderPush === true
          ? {
              text: `大单帖按链 ${on(routing.xKinds.whale === true)}`,
              jump: "x",
            }
          : { text: "不接(推送关着时大单帖照逐笔)", jump: null },
      ],
    },
    {
      line: "② 策略信号",
      cells: [
        {
          text: `信号频道 ${tgSignal ? "已配" : "未配"} · 目标 ${tgt("strategy")}`,
          jump: "tg",
        },
        { text: "恒开(strategies,按 key 范围)", jump: "keys" },
        { text: `端点 ${wh("strategy")} 个勾选`, jump: "keys" },
        {
          text: `战报 ${on(routing.xKinds.settled === true)} · 战报榜 ${on(
            routing.xKinds.scorecard === true,
          )}`,
          jump: "x",
        },
      ],
    },
  ];
  return (
    <OverviewPanel
      title="事件类型 × 管线"
      hint="每格显示当前开关状态，点击进入对应配置。"
    >
      <div style={{ overflowX: "auto" }}>
        <table className="ds-table">
          <thead>
            <tr>
              <th>信号线</th>
              {MATRIX_COLS.map((h) => (
                <th key={h}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.line}>
                <td style={{ whiteSpace: "nowrap" }}>{r.line}</td>
                {r.cells.map((c, i) => (
                  // 窄屏堆叠时表头被隐藏,每格靠 data-label 说清自己是哪条管线。
                  <td
                    key={i}
                    data-label={MATRIX_COLS[i]}
                    style={{ whiteSpace: "nowrap" }}
                  >
                    {c.jump ? (
                      // 可点即描边白底,不用灰底实心钮 —— 16 格灰底会把矩阵
                      // 压成一片色块,而这些格子读的是开关态,不是操作区。
                      <button
                        type="button"
                        className="ds-btn ds-btn--sm"
                        onClick={() => onJump(c.jump!)}
                        title="打开属主开关所在的子模块"
                      >
                        {c.text}
                      </button>
                    ) : (
                      <span className="muted">{c.text}</span>
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="note-strip">
        {
          "「不接」是设计如此,不是没配。矩阵不另存配置 —— 每个开关只有一个属主,格子点开即到。"
        }
      </div>
    </OverviewPanel>
  );
}

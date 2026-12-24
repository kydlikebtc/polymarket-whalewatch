"use client";

import { SiteA } from "../Link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SettlingPhase } from "../../lib/calendarRules";
import { siteFilterEntries, type FilterDim } from "../../lib/siteFilterRules";
import type { LadderInversionRow } from "../../lib/ladderBoard";
import { isoTime } from "../../lib/tableCsv";
import {
  HOLDING_REWARD_RATE,
  HOLDING_REWARD_RATE_SINCE,
  sumEdges,
  TAIL_DEPTH_CENTS,
  type RewardRow,
  type RewardSide,
  type SumRow,
  type TailRow,
  type TailSpan,
  type YieldBoard,
} from "../../lib/yieldRules";
import { FilterBar } from "../filters/FilterBar";
import { useSiteFilter } from "../filters/siteFilterStore";
import { count, DASH, priceCents, usdShort } from "../format";
import { useLang } from "../i18n";
import { agoText, Dash, num, untilText } from "../markets/marketColumns";
import { DataTable, type DataColumn } from "../table/DataTable";
import type { SortState } from "../table/tableModel";
import {
  CaveatChip,
  catLabelFineT,
  LoadError,
  PageHead,
  RefreshControl,
  Segmented,
  StatCard,
  Tag,
} from "../ui";
import { buildQueryString, replaceUrlQuery } from "../urlQuery";
import { useWatchlist } from "../watchlist";
import {
  bestSide,
  DEFAULT_REWARD_SORT,
  DEFAULT_SUM_SORT,
  DEFAULT_TAIL_SORT,
  DEFAULT_YIELD_QUERY,
  edgeCents,
  fastestPayback,
  feeCents,
  inRewardScope,
  inSumScope,
  inTailScope,
  inTailSpan,
  parseYieldQuery,
  paybackText,
  pctText,
  rewardSpread,
  yieldCategoryOptions,
  yieldKpis,
  yieldQueryEntries,
  type YieldQuery,
} from "./yieldView";
import { YieldCurve } from "./YieldCurve";

// 尾盘年化与加总偏离(Coinglass 方向第三期 ④ G16 + G17,2026-11-11):资金费率那一类表在
// 预测市场里的对应物。
//
// 上面一张是尾盘年化:领先一边已经在 90¢ 以上、写明了截止时间的市场,按那一边的卖一买进、
// 拿到结算能多拿几分,扣掉吃单手续费,再按离截止还有多久折成单利年化;旁边写结算进度、
// 是不是负风险盘、卖一挂了多少钱。默认只列离截止 1 天以上的(更短的,一点差价就折出几千 %
// 的年化),按年化从高到低。下面一张是加总偏离:负风险事件里每个结果的 Yes 按卖一买齐要
// 花多少、按买一卖齐能收多少,和 $1 差多少,扣过手续费。
//
// 数全部来自本地:/api/yield(lib/yieldBoard.ts)从行情快照和本站每 10 分钟读一次的负风险
// 加总、盘口现算,零上游。顶上的全局筛选条这一页只读品类和「只看自选」;自选只管尾盘表
// (加总是按事件的),两样都在浏览器里筛,自选的市场 id 不上传。
//
// 中间一张是持仓奖励(下一轮脑暴 W5,2026-12-11):开了 Holding Rewards 的市场,拿着仓位按
// 年化 5% 领奖励;每行写两边按卖一买、买一卖一来一回的成本要拿几天奖励才抵掉。尾盘表多一列
// 「持仓奖励」,下面一行是和尾盘年化加起来。
//
// 只展示:这里的数不是建议,不进告警、战绩、评分或信号总线。

const REFRESH_MS = 60_000;
/** 持仓奖励的年化写法(「5%」)和起始日,文案里照抄。 */
const RATE_TEXT = `${Math.round(HOLDING_REWARD_RATE * 1000) / 10}%`;
/** 这一页读全局筛选的哪几样。 */
const DIMS: readonly FilterDim[] = ["cat", "watch"];

type TFn = (zh: string, params?: Record<string, string | number>) => string;

function phaseTag(phase: SettlingPhase, t: TFn) {
  if (phase === "proposed") return <Tag>{t("挑战期")}</Tag>;
  if (phase === "challenged") {
    return <Tag variant="warn">{t("被质疑 · 等重新提议")}</Tag>;
  }
  return <Tag variant="warn">{t("UMA 投票中")}</Tag>;
}

/** 结算进度那几个标:阶段,和那份提议是不是领先的这一边(提议不是结果)。 */
function settleTags(r: TailRow, t: TFn) {
  const s = r.settle;
  if (!s) return null;
  const tip =
    s.source === "gamma"
      ? t(
          "行情快照里 gamma 给的结算状态；本站没有跟踪这个市场的结算进度，不知道那份提议说的是哪一边。",
        )
      : t("本站查的 UMA 结算记录。提议不是结果，挑战期内还能被质疑。");
  return (
    <span title={tip}>
      {phaseTag(s.phase, t)}{" "}
      {s.verdict === "split" ? (
        <Tag>{t("提议五五开")}</Tag>
      ) : s.verdict != null && s.verdict !== r.side ? (
        <Tag variant="warn">{t("提议的是另一边")}</Tag>
      ) : null}
    </span>
  );
}

export default function YieldPage() {
  const { t, lang } = useLang();
  const locale = lang === "en" ? "en-US" : "zh-CN";
  const [board, setBoard] = useState<YieldBoard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [auto, setAuto] = useState(true);
  const [query, setQuery] = useState<YieldQuery>(DEFAULT_YIELD_QUERY);
  // 地址栏读过一次之后才往回写,否则挂载时的回写会先把带来的参数抹掉。
  const [hydrated, setHydrated] = useState(false);
  const {
    ready,
    filter,
    patch: patchFilter,
    clear: clearFilter,
  } = useSiteFilter(DIMS);
  const watch = useWatchlist();
  const seq = useRef(0);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    setLoading(true);
    try {
      const res = await fetch("/api/yield");
      const j = (await res.json()) as YieldBoard & { error?: string };
      if (!res.ok || j.error) throw new Error(j.error ?? `HTTP ${res.status}`);
      if (mine !== seq.current) return;
      setBoard(j);
      setError(null);
      setUpdatedAt(new Date().toLocaleTimeString(locale, { hour12: false }));
    } catch (e) {
      if (mine !== seq.current) return;
      // 留着上一份数据,只把错误挂出来(DESIGN.md 的 keep-stale-on-error)。
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, [locale]);

  useEffect(() => {
    void load();
  }, [load]);

  // 快照 5 分钟一轮、那条循环 10 分钟一轮,接口缓存半分钟:一分钟拉一次足够。标签页在后台
  // 时不拉。
  useEffect(() => {
    if (!auto) return;
    const id = setInterval(() => {
      if (!document.hidden) void load();
    }, REFRESH_MS);
    return () => clearInterval(id);
  }, [auto, load]);

  useEffect(() => {
    setQuery(parseYieldQuery(window.location.search));
    setHydrated(true);
  }, []);
  // 这一页自己的参数在前,全局筛选的在后;等于默认的都不写。
  useEffect(() => {
    if (!hydrated || !ready) return;
    replaceUrlQuery(
      buildQueryString([
        ...yieldQueryEntries(query),
        ...siteFilterEntries(filter, DIMS),
      ]),
    );
  }, [query, filter, hydrated, ready]);

  const patch = useCallback(
    (p: Partial<YieldQuery>) => setQuery((q) => ({ ...q, ...p })),
    [],
  );

  const nowSec = board?.nowSec ?? Math.floor(Date.now() / 1000);
  const watchSet = useMemo(() => new Set(watch.list), [watch.list]);
  const scope = useMemo(
    () => ({ cat: filter.cat, watch: filter.watch ? watchSet : null }),
    [filter.cat, filter.watch, watchSet],
  );
  const tail = useMemo(
    () =>
      board
        ? board.tail.filter(
            (r) => inTailSpan(r, query.end) && inTailScope(r, scope),
          )
        : [],
    [board, query.end, scope],
  );
  const sums = useMemo(
    () => (board ? board.sums.filter((s) => inSumScope(s, scope)) : []),
    [board, scope],
  );
  const rewards = useMemo(
    () =>
      board?.rewards
        ? board.rewards.filter((r) => inRewardScope(r, scope))
        : [],
    [board, scope],
  );
  const cats = useMemo(
    () =>
      board
        ? yieldCategoryOptions(
            board.tail,
            board.sums,
            query.end,
            board.rewards ?? [],
          )
        : null,
    [board, query.end],
  );
  const kpis = useMemo(() => yieldKpis(tail, sums), [tail, sums]);

  // 不在今年的日期带上年份。按浏览器自己的时区写。
  const thisYear = new Date(nowSec * 1000).getFullYear();
  const dateTime = (sec: number): string => {
    const d = new Date(sec * 1000);
    return d.toLocaleString(locale, {
      ...(d.getFullYear() !== thisYear ? { year: "numeric" } : {}),
      month: "numeric",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  };

  const sort: SortState = query.sort ?? DEFAULT_TAIL_SORT;
  const sumSort: SortState = query.sumSort ?? DEFAULT_SUM_SORT;
  const rewardSort: SortState = query.rewardSort ?? DEFAULT_REWARD_SORT;

  const tailColumns = useMemo<DataColumn<TailRow>[]>(
    () => [
      {
        key: "title",
        label: t("市场"),
        locked: true,
        card: "head",
        wrap: true,
        minWidth: 260,
        firstDir: "asc",
        sortValue: (r) => r.title,
        csv: [
          { label: t("市场"), value: (r) => r.title || r.conditionId },
          { label: "conditionId", value: (r) => r.conditionId },
          { label: t("品类"), value: (r) => r.category },
          { label: t("事件"), value: (r) => r.eventTitle },
          { label: t("负风险盘"), value: (r) => (r.negRisk ? 1 : 0) },
        ],
        render: (r) => (
          <div className="mk-cell__body">
            <SiteA
              href={`/market/${r.conditionId}`}
              target="_blank"
              rel="noreferrer"
              title={t("新标签打开市场卡")}
            >
              {r.title || r.conditionId}
            </SiteA>
            {/* 各项之间的 {" "} 是折行的地方(见 globals.css 的 .mk-cell__sub)。 */}
            <div className="mk-cell__sub">
              <span>{catLabelFineT(t, r.category, r.subcategory)}</span>{" "}
              {r.eventSlug && r.eventTitle && r.eventTitle !== r.title ? (
                <>
                  <SiteA
                    className="mk-cell__event"
                    href={`/event/${encodeURIComponent(r.eventSlug)}`}
                    target="_blank"
                    rel="noreferrer"
                    title={t("新标签打开事件页")}
                  >
                    {r.eventTitle}
                  </SiteA>{" "}
                </>
              ) : null}
              {r.negRisk ? (
                <>
                  <span
                    title={t(
                      "负风险盘：一个事件下几个互斥的结果之一，至多一个是 Yes。",
                    )}
                  >
                    <Tag>{t("负风险")}</Tag>
                  </span>{" "}
                </>
              ) : null}
              {settleTags(r, t)}
            </div>
          </div>
        ),
      },
      {
        key: "lead",
        label: t("领先"),
        tip: t("价格高的那一边和它的展示价。"),
        wrap: true,
        minWidth: 120,
        sortValue: (r) => r.lead,
        csv: [
          { label: t("领先"), value: (r) => r.lead },
          { label: t("领先的结果"), value: (r) => r.outcome },
        ],
        render: (r) => (
          <span className="cell-stack cell-stack--start">
            <span>{priceCents(r.lead)}</span>
            {r.outcome ? (
              <span className="cell-sub yd-lead" title={r.outcome}>
                {r.outcome}
              </span>
            ) : null}
          </span>
        ),
      },
      {
        key: "entry",
        label: t("买进价"),
        tip: t(
          "领先那一边的卖一（第二个结果领先时是 1 减第一个结果的买一），行情快照里 Polymarket 给的。",
        ),
        align: "right",
        sortValue: (r) => r.entry,
        render: (r) => priceCents(r.entry),
      },
      {
        key: "ret",
        label: t("收益"),
        tip: t(
          "按买进价买一股、拿到结算的 $1 能多拿多少，扣过吃单手续费（一股 费率 × p × (1 − p)），除以买进花的钱。押错了一边就是几乎全亏，这个数不反映。",
        ),
        align: "right",
        sortValue: (r) => r.ret,
        csv: [
          { label: t("收益"), value: (r) => r.ret },
          { label: t("手续费/股"), value: (r) => r.fee },
        ],
        render: (r) => (
          <span className="cell-stack">
            <span>{num(pctText(r.ret))}</span>
            {r.fee == null ? (
              <span className="cell-sub">{t("手续费不明")}</span>
            ) : r.fee > 0 ? (
              <span className="cell-sub">
                {t("手续费 {fee}/股", { fee: feeCents(r.fee) })}
              </span>
            ) : null}
          </span>
        ),
      },
      {
        key: "secs",
        label: t("离截止"),
        tip: t(
          "离写明的截止时间还有多久，按你这台设备的时区写日期。结算可能比截止晚：截止以后要有人提交结果，过了挑战期才算数。",
        ),
        align: "right",
        firstDir: "asc",
        sortValue: (r) => r.secs,
        csv: [{ label: t("截止"), value: (r) => isoTime(r.endTs) }],
        render: (r) => {
          const u = untilText(r.endTs, nowSec, t);
          return (
            <span className="cell-stack" title={dateTime(r.endTs)}>
              <span>{u ? u.text : DASH}</span>
              {u?.past ? (
                <span className="cell-sub">{t("在等结算")}</span>
              ) : null}
            </span>
          );
        },
      },
      {
        key: "apr",
        label: t("年化"),
        tip: t(
          "收益 × 一年 ÷ 离截止还剩的时间（单利，不复投）。已经过了截止的没有年化。结算每晚一天，年化就低一截。",
        ),
        align: "right",
        sortValue: (r) => r.apr,
        render: (r) =>
          r.apr == null ? (
            <span
              title={
                r.secs <= 0
                  ? t("已经过了截止，在等结算：没有年化。")
                  : t("手续费不明：算不出年化。")
              }
            >
              <Dash />
            </span>
          ) : (
            <span className={r.apr >= 0.1 ? "yd-strong" : undefined}>
              {pctText(r.apr)}
            </span>
          ),
      },
      {
        key: "reward",
        label: t("持仓奖励"),
        tip: t(
          "开了持仓奖励的市场：拿着仓位，Polymarket 每小时抽一次持仓市值（按中间价），按年化 {rate} 发奖励（{since} 起，官方会调）。这里按买进价买、按领先一边的展示价拿着折成年化；下面一行是和尾盘年化加起来。",
          { rate: RATE_TEXT, since: HOLDING_REWARD_RATE_SINCE },
        ),
        align: "right",
        sortValue: (r) => r.reward,
        csv: [
          { label: t("持仓奖励"), value: (r) => r.reward },
          {
            label: t("开了持仓奖励"),
            value: (r) =>
              r.holdingRewards == null ? null : r.holdingRewards ? 1 : 0,
          },
        ],
        render: (r) => {
          if (r.reward != null) {
            return (
              <span className="cell-stack">
                <span>+{pctText(r.reward)}</span>
                {r.apr != null ? (
                  <span className="cell-sub">
                    {t("合计 {pct}", { pct: pctText(r.apr + r.reward) })}
                  </span>
                ) : null}
              </span>
            );
          }
          if (r.holdingRewards === false) {
            return <span className="yd-faint">{t("没开")}</span>;
          }
          return (
            <span title={t("行情快照看不出这个市场开没开持仓奖励。")}>
              <Dash />
            </span>
          );
        },
      },
      {
        key: "depth",
        label: t("卖一深度"),
        tip: t(
          "领先那一边从最优卖价往上 {c} 美分以内挂着多少钱（下面一行是最优卖价上的），本站每 10 分钟给年化最高的 300 个尾盘市场各读一次盘口。按这个价能买进的大概就这么多。",
          { c: TAIL_DEPTH_CENTS },
        ),
        align: "right",
        sortValue: (r) => r.book?.depthUsd ?? null,
        render: (r) => {
          const b = r.book;
          if (!b) {
            return (
              <span title={t("最近 30 分钟没读到这一边的盘口。")}>
                <Dash />
              </span>
            );
          }
          const tip = t("盘口读于 {time}，最优卖价 {ask}。", {
            time: dateTime(b.at),
            ask: priceCents(b.ask),
          });
          if (b.ask == null) {
            return (
              <span className="yd-faint" title={tip}>
                {t("没人挂卖单")}
              </span>
            );
          }
          return (
            <span className="cell-stack" title={tip}>
              <span>{num(usdShort(b.depthUsd))}</span>
              <span className="cell-sub">
                {t("最优价 {usd}", { usd: usdShort(b.askUsd) })}
              </span>
            </span>
          );
        },
      },
      {
        key: "vol24",
        label: t("24h 成交"),
        align: "right",
        sortValue: (r) => r.vol24,
        render: (r) => (r.vol24 == null ? <Dash /> : num(usdShort(r.vol24))),
      },
      {
        key: "liq",
        label: t("流动性"),
        align: "right",
        minor: true,
        sortValue: (r) => r.liq,
        render: (r) => (r.liq == null ? <Dash /> : num(usdShort(r.liq))),
      },
    ],
    // dateTime 只读 nowSec、locale。
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [t, nowSec, locale],
  );

  const sideLine = (name: string | null, side: RewardSide | null, k: 0 | 1) => (
    <span
      className={k === 0 ? undefined : "cell-sub"}
      title={
        side
          ? t(
              "按 {buy} 买、{sell} 卖，一来一回的成本 {cost}/股；按中间价 {mid} 拿着，奖励年化 {apr}。",
              {
                buy: priceCents(side.buy),
                sell: priceCents(side.sell),
                cost: feeCents(side.buy - side.sell + (side.fees ?? 0)),
                mid: priceCents(side.mid),
                apr: pctText(side.apr),
              },
            )
          : t("缺买一或卖一，算不出来。")
      }
    >
      {name ?? (k === 0 ? "Yes" : "No")} {paybackText(side?.payback, t)}
    </span>
  );

  const rewardColumns = useMemo<DataColumn<RewardRow>[]>(
    () => [
      {
        key: "title",
        label: t("市场"),
        locked: true,
        card: "head",
        wrap: true,
        minWidth: 260,
        firstDir: "asc",
        sortValue: (r) => r.title,
        csv: [
          { label: t("市场"), value: (r) => r.title || r.conditionId },
          { label: "conditionId", value: (r) => r.conditionId },
          { label: t("品类"), value: (r) => r.category },
          { label: t("事件"), value: (r) => r.eventTitle },
          { label: t("负风险盘"), value: (r) => (r.negRisk ? 1 : 0) },
        ],
        render: (r) => (
          <div className="mk-cell__body">
            <SiteA
              href={`/market/${r.conditionId}`}
              target="_blank"
              rel="noreferrer"
              title={t("新标签打开市场卡")}
            >
              {r.title || r.conditionId}
            </SiteA>
            <div className="mk-cell__sub">
              <span>{catLabelFineT(t, r.category, r.subcategory)}</span>{" "}
              {r.eventSlug && r.eventTitle && r.eventTitle !== r.title ? (
                <>
                  <SiteA
                    className="mk-cell__event"
                    href={`/event/${encodeURIComponent(r.eventSlug)}`}
                    target="_blank"
                    rel="noreferrer"
                    title={t("新标签打开事件页")}
                  >
                    {r.eventTitle}
                  </SiteA>{" "}
                </>
              ) : null}
              {r.negRisk ? <Tag>{t("负风险")}</Tag> : null}
            </div>
          </div>
        ),
      },
      {
        key: "price",
        label: t("价格"),
        tip: t("第一个结果的展示价（Polymarket 页面上的那个价）。"),
        align: "right",
        sortValue: (r) => r.price,
        csv: [
          { label: t("价格"), value: (r) => r.price },
          { label: t("结果"), value: (r) => r.outcome0 },
        ],
        render: (r) => (
          <span className="cell-stack">
            <span>{num(priceCents(r.price))}</span>
            {r.outcome0 ? (
              <span className="cell-sub yd-lead" title={r.outcome0}>
                {r.outcome0}
              </span>
            ) : null}
          </span>
        ),
      },
      {
        key: "spread",
        label: t("买卖价差"),
        tip: t("第一个结果的卖一减买一；两个结果的价差一样。"),
        align: "right",
        firstDir: "asc",
        sortValue: (r) => rewardSpread(r),
        csv: [
          { label: t("买一"), value: (r) => r.bid },
          { label: t("卖一"), value: (r) => r.ask },
        ],
        render: (r) => {
          const sp = rewardSpread(r);
          return sp == null ? (
            <span title={t("缺买一或卖一。")}>
              <Dash />
            </span>
          ) : (
            num(priceCents(sp))
          );
        },
      },
      {
        key: "payback",
        label: t("奖励抵掉价差"),
        tip: t(
          "按卖一买进、按买一卖掉一来一回的成本（价差加两边的吃单手续费），要拿多少天奖励才抵得掉；两个结果各一行。按现在的中间价算：价格越低的那一边，同样的钱拿到的奖励越少，要的天数越多。",
        ),
        align: "right",
        wrap: true,
        minWidth: 150,
        firstDir: "asc",
        sortValue: (r) => fastestPayback(r),
        csv: [
          {
            label: t("回本天数（第一个结果）"),
            value: (r) => r.sides[0]?.payback,
          },
          {
            label: t("回本天数（第二个结果）"),
            value: (r) => r.sides[1]?.payback,
          },
          { label: t("奖励年化（第一个结果）"), value: (r) => r.sides[0]?.apr },
          { label: t("奖励年化（第二个结果）"), value: (r) => r.sides[1]?.apr },
        ],
        render: (r) => (
          <span className="cell-stack">
            {sideLine(r.outcome0, r.sides[0], 0)}
            {sideLine(r.outcome1, r.sides[1], 1)}
          </span>
        ),
      },
      {
        key: "vol24",
        label: t("24h 成交"),
        align: "right",
        sortValue: (r) => r.vol24,
        render: (r) => (r.vol24 == null ? <Dash /> : num(usdShort(r.vol24))),
      },
      {
        key: "liq",
        label: t("流动性"),
        align: "right",
        minor: true,
        sortValue: (r) => r.liq,
        render: (r) => (r.liq == null ? <Dash /> : num(usdShort(r.liq))),
      },
      {
        key: "endTs",
        label: t("截止"),
        minor: true,
        firstDir: "asc",
        sortValue: (r) => r.endTs,
        csv: (r) => isoTime(r.endTs),
        render: (r) => (r.endTs == null ? <Dash /> : dateTime(r.endTs)),
      },
    ],
    // dateTime 只读 nowSec、locale;sideLine 只读 t。
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [t, nowSec, locale],
  );

  // 阶梯倒挂（Y12 / T35）：一条阈值阶梯一行，写扣费后差额最大的那一对。排序只在这一页记着，不进地址栏。
  const [ladderSort, setLadderSort] = useState<SortState>({
    key: "edge",
    dir: "desc",
  });
  const ladderRows = useMemo(
    () =>
      board?.ladders
        ? board.ladders.rows.filter((r) =>
            inSumScope({ category: r.category } as SumRow, scope),
          )
        : [],
    [board, scope],
  );
  const ladderColumns = useMemo<DataColumn<LadderInversionRow>[]>(
    () => [
      {
        key: "title",
        label: t("事件"),
        locked: true,
        card: "head",
        wrap: true,
        minWidth: 240,
        firstDir: "asc",
        sortValue: (r) => r.title ?? r.eventSlug,
        csv: [
          { label: t("事件"), value: (r) => r.title ?? r.eventSlug },
          { label: t("事件 slug"), value: (r) => r.eventSlug },
          { label: t("品类"), value: (r) => r.category },
          { label: t("方向"), value: (r) => r.kind },
          { label: t("格数"), value: (r) => r.rungs },
        ],
        render: (r) => (
          <div className="mk-cell__body">
            <SiteA
              href={`/event/${encodeURIComponent(r.eventSlug)}`}
              target="_blank"
              rel="noreferrer"
              title={t("新标签打开事件页")}
            >
              {r.title ?? r.eventSlug}
            </SiteA>
            <div className="mk-cell__sub">
              <span>{catLabelFineT(t, r.category, r.subcategory)}</span>{" "}
              <span>{r.kind === "up" ? t("向上的门槛") : t("向下的门槛")}</span>{" "}
              <span>{t("{n} 格", { n: count(r.rungs) })}</span>
            </div>
          </div>
        ),
      },
      {
        key: "pair",
        label: t("买哪格、卖哪格"),
        tip: t(
          "按逻辑更该贵的那格（买它的卖一），和更该便宜的那格（卖它的买一）。",
        ),
        wrap: true,
        minWidth: 200,
        csv: [
          { label: t("买"), value: (r) => r.best.buyLabel },
          { label: t("卖一"), value: (r) => r.best.ask },
          { label: t("卖"), value: (r) => r.best.sellLabel },
          { label: t("买一"), value: (r) => r.best.bid },
        ],
        render: (r) => (
          <span className="cell-stack cell-stack--start">
            <span>
              {t("买「{label}」{px}", {
                label: r.best.buyLabel,
                px: priceCents(r.best.ask),
              })}
            </span>
            <span className="cell-sub">
              {t("卖「{label}」{px}", {
                label: r.best.sellLabel,
                px: priceCents(r.best.bid),
              })}
            </span>
          </span>
        ),
      },
      {
        key: "edge",
        label: t("扣费后每股"),
        tip: t(
          "买一 − 卖一 − 两边的吃单手续费，每股多少。只看最优价，挂了多少这里不管。",
        ),
        align: "right",
        sortValue: (r) => r.best.edge,
        csv: [
          { label: t("扣费后每股"), value: (r) => r.best.edge },
          { label: t("手续费"), value: (r) => r.best.fees },
        ],
        render: (r) => (
          <span className="cell-stack">
            <span>+{priceCents(r.best.edge)}</span>
            <span className="cell-sub">
              {t("手续费 {fee}", { fee: priceCents(r.best.fees) })}
            </span>
          </span>
        ),
      },
      {
        key: "pairs",
        label: t("倒挂对数"),
        align: "right",
        sortValue: (r) => r.pairs,
        render: (r) => count(r.pairs),
      },
      {
        key: "vol24",
        label: t("24h 成交"),
        align: "right",
        minor: true,
        sortValue: (r) => r.vol24,
        render: (r) => (r.vol24 == null ? <Dash /> : usdShort(r.vol24)),
      },
      {
        key: "end",
        label: t("截止"),
        align: "right",
        minor: true,
        sortValue: (r) => r.endTs,
        csv: [
          {
            label: t("截止"),
            value: (r) => (r.endTs ? isoTime(r.endTs) : null),
          },
        ],
        render: (r) =>
          r.endTs == null ? (
            <Dash />
          ) : (
            (untilText(r.endTs, nowSec, t)?.text ?? <Dash />)
          ),
      },
    ],
    [t, nowSec],
  );
  const ladderEmpty =
    board?.ladders == null || board.ladders.readAt == null ? (
      <div>
        {t(
          "阶梯盘还没读过一轮：引擎启动后十来分钟出第一轮，之后每 10 分钟一轮，随加总偏离一起读。",
        )}
      </div>
    ) : (
      <div>
        {t(
          "最近 30 分钟读到 {n} 条门槛阶梯，扣过手续费后一对倒挂都没有。这是常态：倒挂一出现，做市的很快就会抹平。",
          { n: count(board.ladders.thresholdLadders) },
        )}
      </div>
    );

  const sumColumns = useMemo<DataColumn<SumRow>[]>(
    () => [
      {
        key: "title",
        label: t("事件"),
        locked: true,
        card: "head",
        wrap: true,
        minWidth: 240,
        firstDir: "asc",
        sortValue: (s) => s.title,
        csv: [
          { label: t("事件"), value: (s) => s.title },
          { label: t("事件 slug"), value: (s) => s.eventSlug },
          { label: t("品类"), value: (s) => s.category },
          { label: t("结果数"), value: (s) => s.markets },
        ],
        render: (s) => (
          <div className="mk-cell__body">
            <SiteA
              href={`/event/${encodeURIComponent(s.eventSlug)}`}
              target="_blank"
              rel="noreferrer"
              title={t("新标签打开事件页")}
            >
              {s.title}
            </SiteA>
            <div className="mk-cell__sub">
              <span>{catLabelFineT(t, s.category, s.subcategory)}</span>{" "}
              <span>{t("{n} 个结果", { n: count(s.markets) })}</span>{" "}
              {s.quoted < s.markets ? (
                <>
                  <span>
                    {t("{n} 个缺买一或卖一", {
                      n: count(s.markets - s.quoted),
                    })}
                  </span>{" "}
                </>
              ) : null}
              {s.inactive > 0 ? (
                <>
                  <span>
                    {t("另有 {n} 个还没开放", { n: count(s.inactive) })}
                  </span>{" "}
                </>
              ) : null}
              {s.augmented ? (
                <span
                  title={t(
                    "这个事件以后还能再加选项：加进来的选项赢了，现在这一套 Yes 就落空，一整套不一定值 $1。",
                  )}
                >
                  <Tag variant="warn">{t("可再加选项")}</Tag>
                </span>
              ) : null}
            </div>
          </div>
        ),
      },
      {
        key: "ask",
        label: t("卖一加总"),
        tip: t(
          "每个结果的 Yes 按卖一各买一股要花多少；下面一行是比 $1 少多少（买齐的偏离，没扣手续费）。有一个结果没有卖一就买不齐，是「—」。",
        ),
        align: "right",
        sortValue: (s) => s.ask,
        render: (s) =>
          s.ask == null ? (
            <Dash />
          ) : (
            <span className="cell-stack">
              <span>{priceCents(s.ask)}</span>
              <span className="cell-sub">
                {t("买齐 {edge}", { edge: edgeCents(1 - s.ask) })}
              </span>
            </span>
          ),
      },
      {
        key: "bid",
        label: t("买一加总"),
        tip: t(
          "每个结果的 Yes 按买一各卖一股能收多少；下面一行是比 $1 多多少（卖齐的偏离，没扣手续费）。没有买一的结果按 0 算，所以这是下限。",
        ),
        align: "right",
        sortValue: (s) => s.bid,
        render: (s) =>
          s.bid == null ? (
            <Dash />
          ) : (
            <span className="cell-stack">
              <span>{priceCents(s.bid)}</span>
              <span className="cell-sub">
                {t("卖齐 {edge}", { edge: edgeCents(s.bid - 1) })}
              </span>
            </span>
          ),
      },
      {
        key: "best",
        label: t("扣费后"),
        tip: t(
          "买齐、卖齐两边各扣掉每个结果的吃单手续费以后，大的那一个（一整套，1¢ = $0.01）。只看最优价，那一档的量可能很少。",
        ),
        align: "right",
        sortValue: (s) => sumEdges(s).best,
        // 以 0 为轴的灰色正负条:偏离不是涨跌,这一页不用涨跌色。
        bar: { kind: "signed", value: (s) => sumEdges(s).best, neutral: true },
        render: (s) => {
          const e = sumEdges(s);
          if (e.best == null) {
            return (
              <span title={t("报价不齐，或者有结果的手续费读不懂。")}>
                <Dash />
              </span>
            );
          }
          const side = bestSide(s);
          return (
            <span className="cell-stack">
              <span className={e.best > 0 ? "yd-strong" : "yd-faint"}>
                {edgeCents(e.best)}
              </span>
              <span className="cell-sub">
                {side === "buy" ? t("买齐") : t("卖齐")}
              </span>
            </span>
          );
        },
      },
      {
        key: "mid",
        label: t("展示价加总"),
        tip: t(
          "每个结果的展示价（Polymarket 页面上的那个价）加起来；不是能成交的价。",
        ),
        align: "right",
        minor: true,
        sortValue: (s) => s.mid,
        render: (s) => num(priceCents(s.mid)),
      },
      {
        key: "lead",
        label: t("领先"),
        tip: t("展示价最高的那个结果。"),
        wrap: true,
        minWidth: 140,
        sortValue: (s) => s.lead?.price ?? null,
        csv: [
          { label: t("领先"), value: (s) => s.lead?.price },
          { label: t("领先的结果"), value: (s) => s.lead?.label },
        ],
        render: (s) =>
          s.lead == null ? (
            <Dash />
          ) : (
            <span className="cell-stack cell-stack--start">
              <span>{priceCents(s.lead.price)}</span>
              <span className="cell-sub yd-lead" title={s.lead.label}>
                {s.lead.label}
              </span>
            </span>
          ),
      },
      {
        key: "vol24",
        label: t("24h 成交"),
        tip: t("整个事件的 24h 成交（Polymarket 给的）。"),
        align: "right",
        sortValue: (s) => s.vol24,
        render: (s) => (s.vol24 == null ? <Dash /> : num(usdShort(s.vol24))),
      },
      {
        key: "oi",
        label: t("未平仓量"),
        tip: t("整个事件的未平仓量（Polymarket 给的）。"),
        align: "right",
        minor: true,
        sortValue: (s) => s.oi,
        render: (s) => (s.oi == null ? <Dash /> : num(usdShort(s.oi))),
      },
      {
        key: "endTs",
        label: t("截止"),
        minor: true,
        firstDir: "asc",
        sortValue: (s) => s.endTs,
        csv: (s) => isoTime(s.endTs),
        render: (s) => (s.endTs == null ? <Dash /> : dateTime(s.endTs)),
      },
    ],
    // dateTime 只读 nowSec、locale。
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [t, nowSec, locale],
  );

  const scoped = filter.cat != null || filter.watch;
  const watchEmpty = filter.watch && watch.ready && watch.list.length === 0;
  const tailEmpty = watchEmpty ? (
    <>
      <div>
        {t(
          "还没有自选市场。先关掉「只看自选」，在总表里点市场名前面的 ☆ 把市场加进来。",
        )}
      </div>
      <button
        type="button"
        className="ds-btn ds-btn--sm"
        onClick={() => patchFilter({ watch: false })}
      >
        {t("看全部市场")}
      </button>
    </>
  ) : query.end !== "all" ? (
    <>
      <div>
        {query.end === "7d"
          ? t("离截止 7 天以上的尾盘市场里，没有符合这些条件的。")
          : t("离截止 1 天以上的尾盘市场里，没有符合这些条件的。")}
      </div>
      <button
        type="button"
        className="ds-btn ds-btn--sm"
        onClick={() => patch({ end: "all" })}
      >
        {t("看全部尾盘市场")}
      </button>
    </>
  ) : scoped ? (
    <>
      <div>{t("筛出来的市场里没有尾盘市场。")}</div>
      <button
        type="button"
        className="ds-btn ds-btn--sm"
        onClick={() => patchFilter({ cat: null, watch: false })}
      >
        {t("清除筛选")}
      </button>
    </>
  ) : (
    <div>{t("表里现在没有领先一边到了 90¢、还有卖一的市场。")}</div>
  );
  const rewardEmpty = !board?.rewardKnown ? (
    <div>
      {t(
        "行情快照里还看不出哪些市场开了持仓奖励：部署以后下一轮快照（5 分钟内）就有；一直没有，是 Polymarket 不再给这个标记了。",
      )}
    </div>
  ) : scoped ? (
    <>
      <div>{t("筛出来的市场里没有开了持仓奖励的。")}</div>
      <button
        type="button"
        className="ds-btn ds-btn--sm"
        onClick={() => patchFilter({ cat: null, watch: false })}
      >
        {t("清除筛选")}
      </button>
    </>
  ) : (
    <div>{t("行情快照里现在没有开了持仓奖励的市场。")}</div>
  );
  const sumEmpty =
    board?.passAt == null ? (
      <div>
        {t(
          "负风险事件的加总还没读过一轮：引擎启动后十来分钟出第一轮，之后每 10 分钟一轮。",
        )}
      </div>
    ) : filter.cat != null ? (
      <>
        <div>{t("这个品类里最近 30 分钟没有读到负风险事件的加总。")}</div>
        <button
          type="button"
          className="ds-btn ds-btn--sm"
          onClick={() => patchFilter({ cat: null })}
        >
          {t("看全部品类")}
        </button>
      </>
    ) : (
      <div>{t("最近 30 分钟没有读到负风险事件的加总。")}</div>
    );

  const spanOptions: { label: string; value: TailSpan }[] = [
    { label: t("1 天以上"), value: "1d" },
    { label: t("7 天以上"), value: "7d" },
    { label: t("全部"), value: "all" },
  ];

  const asOfTime =
    board?.asOf != null
      ? new Date(board.asOf * 1000).toLocaleTimeString(locale, {
          hour12: false,
        })
      : null;
  const passLine = (what: "books" | "sums") => {
    if (!board) return null;
    if (board.passAt == null) {
      return (
        <div>
          {what === "books"
            ? t("卖一深度：那条循环还没跑过一轮，这一列先是空的。")
            : t("加总：那条循环还没跑过一轮。")}
        </div>
      );
    }
    if (board.passStale) {
      return (
        <div style={{ color: "var(--ww-warn)" }}>
          {t(
            "那条循环上一次跑成是 {time}（{ago}），超过 40 分钟没更新；30 分钟以前的盘口和加总不再列。",
            {
              time: dateTime(board.passAt),
              ago: agoText(board.passAt, nowSec, t),
            },
          )}
        </div>
      );
    }
    return (
      <div>
        {what === "books"
          ? t("卖一深度：本站 {ago}读过一轮盘口（每 10 分钟一轮）。", {
              ago: agoText(board.passAt, nowSec, t),
            })
          : t(
              "加总：本站 {ago}读过一轮（成交最大的 150 个负风险事件，每 10 分钟一轮）。",
              { ago: agoText(board.passAt, nowSec, t) },
            )}
      </div>
    );
  };

  return (
    <>
      <FilterBar
        dims={DIMS}
        ready={ready}
        filter={filter}
        onChange={patchFilter}
        onClear={clearFilter}
        cats={cats}
        watchCount={watch.list.length}
        caveat={
          <>
            <li>
              {t(
                "品类：两张表和上面的指标只算这个品类的。品类下拉里的数是这一页列得出来的（这个离截止范围里的尾盘市场，加上负风险事件的组数）。",
              )}
            </li>
            <li>
              {t(
                "「只看自选」只管尾盘表：负风险的加总是按事件算的，自选的是一个个市场。",
              )}
            </li>
            <li>
              {t(
                "时间窗和最小金额这一页没有：年化看的是往后到截止，不是往回，也不按单笔金额筛。",
              )}
            </li>
          </>
        }
      />
      <main className="ds-main ds-main--wide">
        <PageHead
          title={t("尾盘年化与加总偏离")}
          aside={
            <CaveatChip label={t("研究读数 · 不是建议")}>
              <ul style={{ margin: 0, paddingLeft: "1.2em" }}>
                <li>
                  {t(
                    "尾盘年化：领先一边按卖一买进、拿到结算的收益率（扣过吃单手续费），乘一年、除以离写明的截止还剩的时间（单利）。结算可能比截止晚，晚一天年化就低一截；押错了一边会亏掉几乎全部本金，年化不反映这个风险。",
                  )}
                </li>
                <li>
                  {t(
                    "加总偏离：负风险事件（结果互斥、至多一个是 Yes）里每个结果的 Yes 按卖一买齐要花多少、按买一卖齐能收多少，和 $1 差多少，扣过手续费。只看最优价，那一档的量可能很少；能不能真按这个价成交，这一页不管。",
                  )}
                </li>
                <li>
                  {t(
                    "持仓奖励：开了 Holding Rewards 的市场，拿着仓位按年化 {rate} 领奖励（{since} 起，官方会调）。这里按公开的规则估，不是实际到账；奖励表写一来一回的成本要拿几天奖励才抵掉。",
                    { rate: RATE_TEXT, since: HOLDING_REWARD_RATE_SINCE },
                  )}
                </li>
                <li>
                  {t(
                    "尾盘表只算这一轮行情快照里的市场（24 小时成交最大的 1,000 个，每 5 分钟一轮，不含短周期盘）。卖一深度和负风险的加总是本站每 10 分钟读一次的。",
                  )}
                </li>
                <li>{t("这一页不发告警、不进战绩，也不改任何公开数字。")}</li>
              </ul>
            </CaveatChip>
          }
          desc={t(
            "快定局的市场按卖一买进、拿到结算还能多拿几分，折成年化是多少；负风险事件把每个结果买齐或卖齐，和 $1 差多少。",
          )}
          actions={
            <RefreshControl
              updatedAt={updatedAt}
              loading={loading}
              failed={error != null}
              auto={auto}
              onAutoChange={setAuto}
              intervalLabel={t("每 60 秒自动刷新")}
              onRefresh={() => void load()}
            />
          }
        />

        {error ? (
          <LoadError
            error={error}
            staleAt={board ? updatedAt : null}
            autoRetry={auto}
            onRetry={() => void load()}
          />
        ) : null}
        {!board && !error ? (
          <div className="ds-empty">{t("加载中…")}</div>
        ) : null}

        {board && board.asOf == null && board.sums.length === 0 ? (
          <div className="ds-empty">
            {t(
              "还没有行情快照。引擎启动后大约 5 分钟出第一轮，之后每 5 分钟一轮。",
            )}
          </div>
        ) : null}

        {board && (board.asOf != null || board.sums.length > 0) ? (
          <>
            {board.stale && board.asOf != null ? (
              <div
                className="ds-callout ds-callout--warn"
                style={{ marginBottom: "var(--s-4)" }}
              >
                {t(
                  "行情快照停在 {time}（{ago}），下面是那一刻的数。快照恢复之后这里会自己接上。",
                  {
                    time: asOfTime ?? DASH,
                    ago: agoText(board.asOf, nowSec, t),
                  },
                )}
              </div>
            ) : board.partial ? (
              <div
                className="ds-callout ds-callout--warn"
                style={{ marginBottom: "var(--s-4)" }}
              >
                {t(
                  "最近一轮快照没有读完（上游超时或报错），表里可能缺一部分市场，下一轮会补上。",
                )}
              </div>
            ) : null}

            <section
              className="kpi kpi--four"
              style={{ marginBottom: "var(--s-5)" }}
            >
              <StatCard label={t("尾盘市场")}>
                <div className="kpi-value">{count(kpis.tail)}</div>
                <div className="kpi-sub">
                  {t("其中 {n} 个在结算", { n: count(kpis.settling) })}
                </div>
              </StatCard>
              <StatCard label={t("年化 10% 以上")}>
                <div className="kpi-value">{count(kpis.apr10)}</div>
                <div className="kpi-sub">{t("扣过手续费，按卖一买进")}</div>
              </StatCard>
              <StatCard label={t("负风险加总")}>
                <div className="kpi-value">
                  {t("{n} 组", { n: count(kpis.sets) })}
                </div>
                <div className="kpi-sub">
                  {t("买一卖一都齐的 {n} 组", { n: count(kpis.complete) })}
                </div>
              </StatCard>
              <StatCard label={t("扣费后还有偏离")}>
                <div className="kpi-value">
                  {t("{n} 组", { n: count(kpis.edged) })}
                </div>
                <div className="kpi-sub">
                  {kpis.bestEdge != null && kpis.bestEdge > 0
                    ? t("最大 {edge}（一整套）", {
                        edge: edgeCents(kpis.bestEdge),
                      })
                    : t("扣掉手续费，偏离多半就没了")}
                </div>
              </StatCard>
            </section>

            <YieldCurve rows={tail} locale={locale} />

            <section className="yd-section">
              <DataTable<TailRow>
                id="yield-tail"
                ariaLabel={t("尾盘年化")}
                columns={tailColumns}
                rows={tail}
                rowKey={(r) => r.conditionId}
                sort={sort}
                onSort={(s) => patch({ sort: s })}
                empty={tailEmpty}
                cap={100}
                toolbar={
                  <>
                    <h2 className="ov-panel__title">{t("尾盘年化")}</h2>
                    <CaveatChip label={t("口径")}>
                      <p>
                        {t(
                          "领先一边的展示价不低于 90¢、在收单、写明了截止时间的市场。买进价是那一边的卖一；收益 =（$1 − 买进价 − 手续费）÷（买进价 + 手续费）；年化 = 收益 × 365 天 ÷ 离截止还剩的时间。",
                        )}
                      </p>
                      <p>
                        {t(
                          "默认只列离截止 1 天以上的：更短的，一点差价就折出几千 % 的年化，看不出什么。「全部」里有已经过了截止、在等结算的，它们没有年化，按收益排在后面。",
                        )}
                      </p>
                      <p>
                        {t(
                          "结算进度和日历同一套：本站查的 UMA 结算记录优先（能看出那份提议是不是领先的这一边），没有就看 Polymarket 给的状态。提议不是结果。",
                        )}
                      </p>
                    </CaveatChip>
                    <Segmented<TailSpan>
                      ariaLabel={t("离截止多久")}
                      options={spanOptions}
                      value={query.end}
                      onChange={(end) => patch({ end })}
                    />
                  </>
                }
                footer={
                  <div className="note-strip">
                    {board.tailNoQuote > 0 ? (
                      <div>
                        {t(
                          "另有 {n} 个市场领先一边到了 90¢，却没有能用的卖一（没人挂，或者已经是 $1），不列。",
                          { n: count(board.tailNoQuote) },
                        )}
                      </div>
                    ) : null}
                    {passLine("books")}
                  </div>
                }
              />
            </section>

            <section className="yd-section">
              <DataTable<RewardRow>
                id="yield-rewards"
                ariaLabel={t("持仓奖励")}
                columns={rewardColumns}
                rows={rewards}
                rowKey={(r) => r.conditionId}
                sort={rewardSort}
                onSort={(s) => patch({ rewardSort: s })}
                empty={rewardEmpty}
                cap={50}
                capNarrow={20}
                toolbar={
                  <>
                    <h2 className="ov-panel__title">{t("持仓奖励")}</h2>
                    <CaveatChip label={t("口径")}>
                      <p>
                        {t(
                          "开了持仓奖励（Holding Rewards）的市场：拿着仓位，Polymarket 每小时随机抽一次持仓市值（按中间价），按年化 {rate} 发奖励（{since} 起；之前是 3.25%，官方会调），每天发一次，没有门槛。哪些市场开了，看 Polymarket 给的标记，本站行情快照每 5 分钟读一次。",
                          { rate: RATE_TEXT, since: HOLDING_REWARD_RATE_SINCE },
                        )}
                      </p>
                      <p>
                        {t(
                          "「奖励抵掉价差」：按卖一买进、按买一卖掉一来一回的成本（价差加两边的吃单手续费），要拿多少天奖励才抵得掉，两个结果各一行。按现在的中间价算；价格越低的那一边奖励越少，要的天数越多。",
                        )}
                      </p>
                      <p>
                        {t(
                          "只列行情快照里的市场（24 小时成交最大的 1,000 个），冷门的选项不在里面。奖励是 Polymarket 发的，这里只按公开的规则估，不是实际到账。",
                        )}
                      </p>
                    </CaveatChip>
                  </>
                }
                footer={
                  <div className="note-strip">
                    <div>
                      {t(
                        "年化 {rate}（{since} 起）是 Polymarket 公布的，会调；尾盘表的「持仓奖励」一列是同一个数折到买进价上。",
                        { rate: RATE_TEXT, since: HOLDING_REWARD_RATE_SINCE },
                      )}
                    </div>
                  </div>
                }
              />
            </section>

            <section className="yd-section">
              <DataTable<SumRow>
                id="yield-sums"
                ariaLabel={t("加总偏离")}
                columns={sumColumns}
                rows={sums}
                rowKey={(s) => `${s.eventSlug}|${s.grp}`}
                sort={sumSort}
                onSort={(s) => patch({ sumSort: s })}
                empty={sumEmpty}
                cap={50}
                capNarrow={20}
                toolbar={
                  <>
                    <h2 className="ov-panel__title">{t("加总偏离")}</h2>
                    <CaveatChip label={t("口径")}>
                      <p>
                        {t(
                          "负风险事件：一个事件下几个互斥的结果，至多一个是 Yes；列出来的结果里有一个赢的话，一整套 Yes 到结算正好值 $1。买齐 = $1 − 卖一加总，卖齐 = 买一加总 − $1；「扣费后」再扣掉每个结果按自己费率的吃单手续费，取大的那一边。",
                        )}
                      </p>
                      <p>
                        {t(
                          "加进来的是没结束、已开放的结果；还没开放的占位选项不加。没有买一的结果按 0 算，所以卖齐是下限。允许以后再加选项的事件标了出来：一整套不一定值 $1。",
                        )}
                      </p>
                      <p>
                        {t(
                          "读的是行情快照里成交最大的 150 个负风险事件，本站每 10 分钟问一次 Polymarket，只用 30 分钟以内的读数。只看最优价，那一档挂了多少这里不管；同一个事件的详细报价在事件页上。",
                        )}
                      </p>
                    </CaveatChip>
                  </>
                }
                footer={<div className="note-strip">{passLine("sums")}</div>}
              />
            </section>

            <section className="yd-section">
              <DataTable<LadderInversionRow>
                id="yield-ladders"
                ariaLabel={t("阶梯倒挂")}
                columns={ladderColumns}
                rows={ladderRows}
                rowKey={(r) => `${r.eventSlug}|${r.kind}`}
                sort={ladderSort}
                onSort={setLadderSort}
                empty={ladderEmpty}
                cap={50}
                capNarrow={20}
                toolbar={
                  <>
                    <h2 className="ov-panel__title">{t("阶梯倒挂")}</h2>
                    <CaveatChip label={t("口径")}>
                      <p>
                        {t(
                          "阶梯盘：同一个问题问了几个门槛（「会不会涨到 X」「会不会跌到 X」）。向上的门槛越高越难到，价格应该越低；向下的反过来。按逻辑更该贵的那格，卖一反而低于更该便宜的那格的买一，买前一格、卖后一格，扣掉两边的吃单手续费每股还剩钱，才算倒挂。",
                        )}
                      </p>
                      <p>
                        {t(
                          "门槛从 Polymarket 的档位名里读（「↑ 100,000」「↓ 60,000」）；读不出、重复的格不算。读的是这一页负风险加总那一步已经读到的事件，加上行情快照里成交最大的 60 个非负风险、至少两个市场的事件，每 10 分钟一轮，只用 30 分钟以内的读数。区间盘没有倒挂这一说，它的偏离在上面的加总偏离表里。",
                        )}
                      </p>
                      <p>
                        {t(
                          "只看最优价，那一档挂了多少这里不管。两格的条件要真是包含关系（到了高的门槛一定也到了低的）两腿才没有风险；本站按档位名判断，结算条件以 Polymarket 市场规则为准。不是建议。",
                        )}
                      </p>
                    </CaveatChip>
                  </>
                }
                footer={
                  board.ladders && board.ladders.feeUnknown > 0 ? (
                    <div className="note-strip">
                      <div>
                        {t(
                          "另有 {n} 对价格倒着，但有一边的手续费读不懂，没算进来。",
                          { n: count(board.ladders.feeUnknown) },
                        )}
                      </div>
                    </div>
                  ) : undefined
                }
              />
            </section>

            <div className="note-strip">
              <div>
                {t(
                  "「—」是没有读数，不是 0。卖一深度：最近 30 分钟没读到那一边的盘口（只读年化最高的 300 个），或者领先的换了一边。加总：报价不齐，或者有结果的手续费读不懂。",
                )}
              </div>
              {board.asOf != null ? (
                <div>
                  {t("快照 {time}（{ago}）。", {
                    time: asOfTime ?? DASH,
                    ago: agoText(board.asOf, nowSec, t),
                  })}
                </div>
              ) : null}
            </div>
          </>
        ) : null}
      </main>
    </>
  );
}

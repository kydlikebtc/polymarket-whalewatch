"use client";

import { SiteA } from "../Link";
import type { ReactNode } from "react";
import { isNewListing, surgeRankable, surgeRatio } from "../../lib/boardLists";
import type { BoardRow } from "../../lib/marketsBoard";
import { isoTime } from "../../lib/tableCsv";
import { FLAT_PRICE_DIFF, SURGE_MIN_VOL24_USD } from "../../lib/overviewRules";
import {
  DEFAULT_FILTER_WINDOW,
  type FilterWindow,
} from "../../lib/siteFilterRules";
import { Sparkline } from "../charts/Sparkline";
import {
  agoParts,
  centsChange,
  count,
  DASH,
  pctChange,
  priceCents,
  signedUsdShort,
  timesText,
  TONE_COLOR,
  toneOf,
  untilParts,
  usdShort,
} from "../format";
import type { DataColumn } from "../table/DataTable";
import { catLabelFineT, MarketSlugActions, Tag } from "../ui";
import { WINDOW_CHANGE_COLUMN } from "./marketsView";

// 总表「按市场」那一套列(Coinglass 方向第二期,2026-11-10)。/markets 和首页仪表盘底下的
// 总表预览用的是同一份:同一列在两处是同一个写法、同一句悬停说明。每个读数的口径在
// lib/marketsBoard.ts 的文件头。
//
// 这里只有列和画格子用的几个小件;筛选、排序写进地址栏、合计条都在各自的页面里。
//
// 大单净流那一列看多久、单笔多少钱起,跟着全局筛选的时间窗和最小金额走(2026-11-11):
// 表头和悬停说明照这一份数据实际用的那两个数写(flowWindowHours、flowMinUsd),不照
// 筛选条上现在选的写。换了筛选、新的数还没回来的那一会儿,表头说的仍然是表里的数。
//
// 单元格图(图表化 V4,2026-11-13,DataColumn.bar):24h 成交、未平仓量是灰的金额条,大单
// 净流是正负条,聪明钱是两边对比条(第一个结果、第二个结果的持仓市值,身份色 1、2)。负风险
// 盘的未平仓量不画条,和它不参与排序是一个道理。

/** 涨跌以外带正负的数(净流、聪明钱差额)四舍五入到整美元以后是 0 就算持平。 */
const FLAT_USD = 0.5;
/** 未平仓量变化不到 0.05% 显示成「0.0%」,颜色也跟着持平。 */
const FLAT_PCT = 0.0005;
/** 迷你走势的读数是价格 × 10,000:首尾差不到 0.5¢ 算持平,纵轴至少撑开 2¢。 */
const SPARK_FLAT = 50;
const SPARK_MIN_RANGE = 200;

export type TFn = (
  zh: string,
  params?: Record<string, string | number>,
) => string;

export const Dash = () => <span className="faint">{DASH}</span>;

/** 一个写好的数:是「—」就画成浅灰。 */
export const num = (s: string): ReactNode => (s === DASH ? <Dash /> : s);

export function Toned({
  value,
  dead,
  text,
  title,
}: {
  value: number | null;
  dead: number;
  text: string;
  title?: string;
}) {
  return (
    <span style={{ color: TONE_COLOR[toneOf(value, dead)] }} title={title}>
      {text}
    </span>
  );
}

export function untilText(
  ts: number | null,
  nowSec: number,
  t: TFn,
): { text: string; past: boolean } | null {
  const u = untilParts(ts, nowSec);
  if (!u) return null;
  const span =
    u.unit === "d"
      ? t("{n} 天", { n: u.n })
      : u.unit === "h"
        ? t("{n} 小时", { n: u.n })
        : t("{n} 分钟", { n: u.n });
  return { text: u.past ? t("已过 {span}", { span }) : span, past: u.past };
}

export function agoText(ts: number, nowSec: number, t: TFn): string {
  const a = agoParts(ts, nowSec);
  if (a.unit === "s") return t("{n} 秒前", { n: a.n });
  if (a.unit === "m") return t("{n} 分钟前", { n: a.n });
  if (a.unit === "h") return t("{n} 小时前", { n: a.n });
  return t("{n} 天前", { n: a.n });
}

/** 价格下面要不要写结果名:绝大多数市场第一个结果是 Yes,只在不是的时候写。 */
export const namedOutcome = (o: string | null): string | null =>
  o && o.trim().toLowerCase() !== "yes" ? o : null;

/** 句子里的整美元:「$2,000」。 */
export const usdPlain = (v: number): string => "$" + count(v);

/**
 * 大单净流看的那一段在表头上怎么写:1h / 4h / 24h / 7 日(全局筛选的四档);别的小时数
 * 照写成「N h」。
 */
export function flowWindowLabel(hours: number, t: TFn): string {
  if (hours === 168) return t("7 日");
  return hours + "h";
}

export function PriceCell({ row }: { row: BoardRow }) {
  const name = namedOutcome(row.outcome0);
  if (row.price == null) return <Dash />;
  return (
    <span className="cell-stack">
      <span>{priceCents(row.price)}</span>
      {name ? <span className="cell-sub">{name}</span> : null}
    </span>
  );
}

/**
 * 「按市场」的列。nowSec 是这一次渲染的时刻(截止列用);sparkTotal 是走势横轴的格数
 * (接口给的 sparkSlots 再加一个现价的点);自选的两个函数来自页面自己的 useWatchlist;
 * flowWindowHours、flowMinUsd 是这一份数据的大单净流看了几个整点小时、单笔多少钱起
 * (接口给的)。
 *
 * win 是全局筛选条上现在选的时间窗:那一段的涨跌列默认显示(4h 平时默认不显示,1h 和
 * 7 日在手机卡片上平时默认不显示;24h 一直显示)。只是换了默认:访客在「列」里自己
 * 勾过的,以访客勾的为准。
 */
export function buildMarketColumns(
  t: TFn,
  deps: {
    nowSec: number;
    sparkTotal: number;
    isWatched: (conditionId: string) => boolean;
    toggleWatch: (conditionId: string) => void;
    flowWindowHours: number;
    flowMinUsd: number;
    win?: FilterWindow;
  },
): DataColumn<BoardRow>[] {
  const {
    nowSec,
    sparkTotal,
    isWatched,
    toggleWatch,
    flowWindowHours,
    flowMinUsd,
    win = DEFAULT_FILTER_WINDOW,
  } = deps;
  const change = (d: number | null): ReactNode => (
    <Toned value={d} dead={FLAT_PRICE_DIFF} text={centsChange(d)} />
  );
  const winCol = WINDOW_CHANGE_COLUMN[win];
  // 负风险盘(一个事件下几个互斥结果)的未平仓量读数会跟着价格动(lib/oiSnapshot.ts
  // 开头):照显示,但灰字、不上色、不参与排序,和 /pulse 的「不判读法、不排」一致。
  const negRiskTip = t(
    "负风险盘（一个事件下几个互斥的结果）：未平仓量的读数会跟着价格动，只作参考。看事件的未平仓量更准。",
  );
  const oiCell = (r: BoardRow, text: string): ReactNode =>
    text === DASH ? (
      <Dash />
    ) : r.negRisk ? (
      <span className="muted" title={negRiskTip}>
        {text}
      </span>
    ) : (
      text
    );
  const oiChange = (r: BoardRow, f: number | null): ReactNode =>
    r.negRisk ? (
      oiCell(r, pctChange(f))
    ) : (
      <Toned value={f} dead={FLAT_PCT} text={pctChange(f)} />
    );
  const changeTip = t(
    "价格差：+4.2¢ 就是价格涨了 4.2 美分，也就是概率涨了 4.2 个百分点，不是涨了 4.2%。±0.5¢ 以内显示成灰色。",
  );
  return [
    {
      key: "market",
      label: t("市场"),
      locked: true,
      card: "head",
      wrap: true,
      minWidth: 260,
      firstDir: "asc",
      sortValue: (r) => r.title,
      // 导出时市场名之外再给能拿去对数据接口的 conditionId,以及格子里第二行那几样。
      csv: [
        { label: t("市场"), value: (r) => r.title || r.slug || r.conditionId },
        { label: "conditionId", value: (r) => r.conditionId },
        { label: t("品类"), value: (r) => r.category },
        { label: t("二级品类"), value: (r) => r.subcategory },
        { label: t("事件"), value: (r) => r.eventTitle },
        { label: t("负风险盘"), value: (r) => (r.negRisk ? 1 : 0) },
        { label: t("短周期盘"), value: (r) => (r.shortWindow ? 1 : 0) },
      ],
      render: (r) => {
        const watched = isWatched(r.conditionId);
        const cat = catLabelFineT(t, r.category, r.subcategory);
        return (
          <div className="mk-cell">
            <button
              type="button"
              className="watch-star"
              aria-pressed={watched}
              aria-label={watched ? t("取消自选") : t("加入自选")}
              title={
                watched ? t("取消自选") : t("加入自选（只存在这台设备上）")
              }
              onClick={() => toggleWatch(r.conditionId)}
            >
              {watched ? "★" : "☆"}
            </button>
            <div className="mk-cell__body">
              <SiteA
                href={`/market/${r.conditionId}`}
                target="_blank"
                rel="noreferrer"
                title={t("新标签打开市场卡")}
              >
                {r.title || r.slug || r.conditionId}
              </SiteA>
              {/* 各项之间的 {" "} 是折行的地方(见 globals.css 的 .mk-cell__sub)。 */}
              <div className="mk-cell__sub">
                <span>{cat}</span>{" "}
                {r.eventSlug && r.eventTitle && r.eventTitle !== r.title ? (
                  <>
                    <SiteA
                      className="mk-cell__event"
                      href={`/event/${r.eventSlug}`}
                      target="_blank"
                      rel="noreferrer"
                      title={t("新标签打开事件页")}
                    >
                      {r.eventTitle}
                    </SiteA>{" "}
                  </>
                ) : null}
                {r.shortWindow ? (
                  <>
                    <Tag>{t("短周期盘")}</Tag>{" "}
                  </>
                ) : null}
                <span className="mk-cell__acts">
                  <MarketSlugActions slug={r.slug} eventSlug={r.eventSlug} />
                </span>
              </div>
            </div>
          </div>
        );
      },
    },
    {
      key: "price",
      label: t("价格"),
      tip: t(
        "第一个结果的价格（0–100¢，也就是市场给的概率）。多数市场第一个结果是 Yes；不是 Yes 的，价格下面写着是哪个结果。",
      ),
      align: "right",
      sortValue: (r) => r.price,
      csv: [
        { label: t("价格"), value: (r) => r.price },
        { label: t("价格对应的结果"), value: (r) => r.outcome0 },
      ],
      render: (r) => <PriceCell row={r} />,
    },
    {
      key: "ch1h",
      label: "1h",
      menuLabel: t("1h 涨跌"),
      tip: changeTip,
      align: "right",
      minor: winCol !== "ch1h",
      sortValue: (r) => r.ch1h,
      render: (r) => change(r.ch1h),
    },
    {
      key: "ch4h",
      label: "4h",
      menuLabel: t("4h 涨跌"),
      tip: t(
        "价格差，和 4 小时前本站拍的那一轮快照比（Polymarket 不给 4 小时的涨跌）。那一轮本站没拍到，或者那时候这个市场还不在表里，就是「—」。",
      ),
      align: "right",
      defaultHidden: winCol !== "ch4h",
      sortValue: (r) => r.ch4h,
      render: (r) => change(r.ch4h),
    },
    {
      key: "ch24h",
      label: "24h",
      menuLabel: t("24h 涨跌"),
      tip: changeTip,
      align: "right",
      sortValue: (r) => r.ch24h,
      render: (r) => change(r.ch24h),
    },
    {
      key: "ch7d",
      label: t("7 日"),
      menuLabel: t("7 日涨跌"),
      tip: changeTip,
      align: "right",
      minor: winCol !== "ch7d",
      sortValue: (r) => r.ch7d,
      render: (r) => change(r.ch7d),
    },
    {
      key: "vol24",
      label: t("24h 成交"),
      tip: t("过去 24 小时的成交额（Polymarket 给的数）。"),
      align: "right",
      sortValue: (r) => r.vol24,
      render: (r) => num(usdShort(r.vol24)),
      bar: { kind: "amount", value: (r) => r.vol24 },
    },
    {
      key: "vol1w",
      label: t("7 日成交"),
      tip: t("过去 7 天的成交额（Polymarket 给的数）。"),
      align: "right",
      defaultHidden: true,
      sortValue: (r) => r.vol1w,
      render: (r) => num(usdShort(r.vol1w)),
    },
    {
      key: "surge",
      label: t("量比"),
      menuLabel: t("量比（24h 成交 ÷ 7 日日均）"),
      tip: t(
        "24h 成交是 7 日日均（7 日成交 ÷ 7）的几倍，最大 7.0×。24h 成交不到 {usd} 的、上线不满 7 天的，灰字显示、不参与排序：前者的倍数说明不了什么，后者的日均偏小、倍数是虚高的。",
        { usd: usdShort(SURGE_MIN_VOL24_USD) },
      ),
      align: "right",
      defaultHidden: true,
      sortValue: (r) => (surgeRankable(r) ? surgeRatio(r) : null),
      // 灰字的倍数不参与排序,导出照样给原数。
      csv: (r) => surgeRatio(r),
      render: (r) => {
        const x = surgeRatio(r);
        if (x == null) return <Dash />;
        if (surgeRankable(r)) return timesText(x);
        return (
          <span
            className="muted"
            title={
              isNewListing(r)
                ? t(
                    "上线不满 7 天（7 日成交几乎就是它的全部成交）：日均偏小，倍数是虚高的，不参与排序。",
                  )
                : t("24h 成交不到 {usd}：倍数说明不了什么，不参与排序。", {
                    usd: usdShort(SURGE_MIN_VOL24_USD),
                  })
            }
          >
            {timesText(x)}
          </span>
        );
      },
    },
    {
      key: "volTotal",
      label: t("累计成交"),
      tip: t("这个市场开盘以来的成交额（Polymarket 给的数）。"),
      align: "right",
      defaultHidden: true,
      sortValue: (r) => r.volTotal,
      render: (r) => num(usdShort(r.volTotal)),
    },
    {
      key: "liq",
      label: t("流动性"),
      tip: t("盘口上挂着的流动性（Polymarket 给的数）。"),
      align: "right",
      minor: true,
      sortValue: (r) => r.liq,
      render: (r) => num(usdShort(r.liq)),
    },
    {
      key: "spread",
      label: t("价差"),
      tip: t("买一和卖一之间差多少。"),
      align: "right",
      defaultHidden: true,
      firstDir: "asc",
      sortValue: (r) => r.spread,
      render: (r) => num(priceCents(r.spread)),
    },
    {
      key: "oi",
      label: t("未平仓量"),
      tip: t(
        "还留在这个市场里的钱：没平掉的完整仓位有多少份，一份 $1。每小时读一次，只有成交前 500 名的市场有。负风险盘的读数会跟着价格动，灰字显示、不参与排序。",
      ),
      align: "right",
      sortValue: (r) => (r.negRisk ? null : r.oi),
      csv: (r) => r.oi,
      render: (r) => oiCell(r, usdShort(r.oi)),
      bar: { kind: "amount", value: (r) => (r.negRisk ? null : r.oi) },
    },
    {
      key: "oiCh1h",
      label: t("未平仓 1h"),
      menuLabel: t("未平仓量 1h 变化"),
      tip: t("未平仓量和 1 小时前那次读数比，变了百分之几。"),
      align: "right",
      defaultHidden: true,
      sortValue: (r) => (r.negRisk ? null : r.oiCh1h),
      csv: (r) => r.oiCh1h,
      render: (r) => oiChange(r, r.oiCh1h),
    },
    {
      key: "oiCh4h",
      label: t("未平仓 4h"),
      menuLabel: t("未平仓量 4h 变化"),
      tip: t("未平仓量和 4 小时前那次读数比，变了百分之几。"),
      align: "right",
      defaultHidden: true,
      sortValue: (r) => (r.negRisk ? null : r.oiCh4h),
      csv: (r) => r.oiCh4h,
      render: (r) => oiChange(r, r.oiCh4h),
    },
    {
      key: "oiCh24h",
      label: t("未平仓 24h"),
      menuLabel: t("未平仓量 24h 变化"),
      tip: t("未平仓量和 24 小时前那次读数比，变了百分之几。"),
      align: "right",
      minor: true,
      sortValue: (r) => (r.negRisk ? null : r.oiCh24h),
      csv: (r) => r.oiCh24h,
      render: (r) => oiChange(r, r.oiCh24h),
    },
    {
      key: "eventOi",
      label: t("事件未平仓量"),
      tip: t(
        "这个市场所属的整个事件的未平仓量（Polymarket 给的数）。负风险盘看这一列。",
      ),
      align: "right",
      defaultHidden: true,
      sortValue: (r) => r.eventOi,
      render: (r) => num(usdShort(r.eventOi)),
    },
    {
      key: "flow",
      label: t("大单净流 {win}", {
        win: flowWindowLabel(flowWindowHours, t),
      }),
      tip: t(
        "近 {h} 个整点小时里单笔 {usd} 以上的主动成交：买价格列那个结果、卖另一个结果算流入，反过来算流出。正数是净流向价格列那个结果。看多久、多少钱起，跟着顶上的筛选条走。",
        { h: flowWindowHours, usd: usdPlain(flowMinUsd) },
      ),
      align: "right",
      sortValue: (r) => r.flowNet,
      bar: { kind: "signed", value: (r) => r.flowNet },
      render: (r) =>
        r.flowNet == null ? (
          <Dash />
        ) : (
          <Toned
            value={r.flowNet}
            dead={FLAT_USD}
            text={signedUsdShort(r.flowNet)}
            title={t("买卖合计 {gross} · {n} 笔 · 覆盖 {h} 个整点小时", {
              gross: usdShort(r.flowGross),
              n: count(r.flowN),
              h: r.flowHours,
            })}
          />
        ),
    },
    {
      key: "smart",
      label: t("聪明钱"),
      tip: t(
        "本站聪明钱池里的钱包在这个市场两边的持仓市值之差（正数偏向价格列那个结果），后面是两边各有几个钱包。两边仓位差不多大的对冲钱包不计。",
      ),
      align: "right",
      sortValue: (r) => (r.smart ? r.smart.usd0 - r.smart.usd1 : null),
      bar: {
        kind: "split",
        value: (r) => (r.smart ? [r.smart.usd0, r.smart.usd1] : null),
      },
      csv: [
        {
          label: t("聪明钱净额"),
          value: (r) => (r.smart ? r.smart.usd0 - r.smart.usd1 : null),
        },
        {
          label: t("聪明钱钱包（第一个结果）"),
          value: (r) => r.smart?.w0,
        },
        {
          label: t("聪明钱钱包（第二个结果）"),
          value: (r) => r.smart?.w1,
        },
      ],
      render: (r) => {
        const s = r.smart;
        if (!s) return <Dash />;
        if (s.w0 + s.w1 === 0) return <span className="faint">0</span>;
        const net = s.usd0 - s.usd1;
        return (
          <span
            title={t("{o0}：{w0} 个钱包，{u0}；{o1}：{w1} 个钱包，{u1}", {
              o0: r.outcome0 ?? t("第一个结果"),
              w0: s.w0,
              u0: usdShort(s.usd0),
              o1: r.outcome1 ?? t("第二个结果"),
              w1: s.w1,
              u1: usdShort(s.usd1),
            })}
          >
            <Toned value={net} dead={FLAT_USD} text={signedUsdShort(net)} />
            <span className="muted">
              {" "}
              {s.w0}:{s.w1}
            </span>
          </span>
        );
      },
    },
    {
      key: "ends",
      label: t("截止"),
      tip: t("离市场写明的截止时间还有多久。结算可能比它晚。"),
      align: "right",
      firstDir: "asc",
      sortValue: (r) => r.endTs,
      csv: (r) => isoTime(r.endTs),
      render: (r) => {
        const u = untilText(r.endTs, nowSec, t);
        if (!u) return <Dash />;
        return u.past ? <span className="muted">{u.text}</span> : u.text;
      },
    },
    {
      key: "spark",
      label: t("7 日走势"),
      tip: t(
        "近 7 天的价格，每 4 小时一个点，最后一个点是现价。本站开始记录这个市场之前没有线；中间缺的时段画成断开。",
      ),
      align: "right",
      card: "wide",
      render: (r) => (
        <Sparkline
          points={r.spark}
          from={r.sparkFrom}
          total={sparkTotal}
          minRange={SPARK_MIN_RANGE}
          flatWithin={SPARK_FLAT}
          label={t("近 7 天价格走势")}
        />
      ),
    },
  ];
}

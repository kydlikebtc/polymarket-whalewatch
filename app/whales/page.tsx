"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { basisEntry } from "../../lib/flowBasisRules";
import { BOARD_PERIODS, type BoardPeriod } from "../../lib/officialBoards";
import { siteFilterEntries, type FilterDim } from "../../lib/siteFilterRules";
import { isoTime } from "../../lib/tableCsv";
import type {
  BoardWhaleRow,
  PoolWhaleRow,
  WhalesBoard,
  WhaleLocalStatus,
} from "../../lib/whalesBoard";
import { FilterBar } from "../filters/FilterBar";
import { Sparkline } from "../charts/Sparkline";
import { useFlowBasis } from "../filters/flowBasisStore";
import { useSiteFilter } from "../filters/siteFilterStore";
import { count, DASH, pctChange, signedUsdShort, usdShort } from "../format";
import { shortWallet } from "../home/overviewView";
import { useLang } from "../i18n";
import { agoText, Dash, num, Toned, type TFn } from "../markets/marketColumns";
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
  WalletLink,
} from "../ui";
import { buildQueryString, replaceUrlQuery } from "../urlQuery";
import { tagLabel, WalletTagChips } from "../walletTagChips";
import {
  followSortValue,
  followSub,
  retText,
  verdictLabel,
  verdictTag,
  verdictTip,
} from "../walletFollowView";
import { FlowPanels } from "./FlowPanels";
import { WalletScatter } from "./WalletScatter";
import {
  bestRank,
  boardKpis,
  DEFAULT_WHALES_QUERY,
  defaultSort,
  filterBoard,
  filterPool,
  FLAT_USD,
  isBoardView,
  isIdleBoardRow,
  parseWhalesQuery,
  poolCategoryOptions,
  poolKpis,
  QUERY_MAX_LEN,
  rankList,
  readAgeSec,
  whalesQueryEntries,
  type WhaleView,
  type WhalesQuery,
} from "./whalesView";

// 鲸鱼排行(Coinglass 方向第三期 ⑥ G19,2026-11-11)。
//
// 两样东西,一个切换:
//   - 池内钱包:本站聪明钱池里的每个钱包,按本站评分排。近 7 天、近 30 天是净盈亏这段
//     时间的变化(Polymarket 的盈亏曲线,和战绩同一次读数),当前敞口和主攻品类来自每小时
//     一拍的持仓快照。
//   - 官方榜:Polymarket 自己的日、周、月、总盈利榜前 100 名(本站每 10 分钟读一次存下来),
//     每行标出本站怎么看这个钱包:白名单、池内、候选还是没跟踪。
//
// 表上面是两块大单面板(第三期 ⑥b,./FlowPanels.tsx):大单金额分档(G22)和鲸鱼时段热力
// (G9),全站的,和钱包无关。再下面是钱包分布散点(图表化 V22,./WalletScatter.tsx):池内
// 钱包和官方周榜 / 月榜上的钱包,盈亏 × 胜率 × 敞口,整个池子和整张榜,不跟筛选走。
//
// 数全部来自本地:/api/whales(lib/whalesBoard.ts)零上游。顶上的全局筛选条这一页读三样:
// 品类只管池内钱包那一档(按主攻品类),官方榜和两块大单面板是全站的,不分品类;时间窗只管
// 大单金额分档;最小金额只管鲸鱼时段热力。搜索框、看哪一档、排序是这一页自己的,都在浏览器
// 里切。
//
// 池内钱包那张表每行有一条 30 日走势(图表化 V23):战绩那次读到的一个月盈亏曲线,存在
// wallet_stats.pnl_curve,读数和近 7 天、近 30 天同一次。
//
// 只展示:这里的数不进告警、战绩、评分或信号总线。

const REFRESH_MS = 60_000;
/**
 * 30 日走势(图表化 V23)的纵轴至少撑开这么多美元:一个月只动了几十块的钱包画成一条平线,
 * 不把小波动放大成大起大落。
 */
const PNL_SPARK_MIN_RANGE = 1_000;
/** 这一页读全局筛选的哪几样。 */
const DIMS: readonly FilterDim[] = ["cat", "win", "min"];

function boardName(p: BoardPeriod, t: TFn): string {
  // 逐个写成字面量:翻译覆盖率测试只认得 t("…") 字面量。
  switch (p) {
    case "day":
      return t("日榜");
    case "week":
      return t("周榜");
    case "month":
      return t("月榜");
    default:
      return t("总榜");
  }
}

function rankShort(p: BoardPeriod, rank: number, t: TFn): string {
  const n = String(rank);
  switch (p) {
    case "day":
      return t("日 #{n}", { n });
    case "week":
      return t("周 #{n}", { n });
    case "month":
      return t("月 #{n}", { n });
    default:
      return t("总 #{n}", { n });
  }
}

function statusText(status: WhaleLocalStatus, t: TFn): string {
  if (status === "whitelist") return t("白名单");
  if (status === "pool") return t("池内");
  if (status === "candidate") return t("候选");
  return t("没跟踪");
}

function StatusTag({ status, t }: { status: WhaleLocalStatus; t: TFn }) {
  // 灰底:这是「本站怎么看它」的名称标签,不是状态色(DESIGN.md 的颜色语义)。
  if (status === "none") {
    return <span className="muted">{statusText(status, t)}</span>;
  }
  return <Tag>{statusText(status, t)}</Tag>;
}

/** 导出时官方榜拆成四列:每张榜一个名次,没上榜是空格子。 */
function rankCsvLabel(p: BoardPeriod, t: TFn): string {
  switch (p) {
    case "day":
      return t("日榜名次");
    case "week":
      return t("周榜名次");
    case "month":
      return t("月榜名次");
    default:
      return t("总榜名次");
  }
}

/** 敞口是不是下限(仓太多只读到前 200 个);没有读数是 null。 */
const exposureLower = (exposure: number | null, full: boolean) =>
  exposure == null ? null : full ? 0 : 1;

const STATUS_ORDER: Record<WhaleLocalStatus, number> = {
  whitelist: 3,
  pool: 2,
  candidate: 1,
  none: 0,
};

/** 钱包那一格:名字(没有就是缩写地址),下面是缩写地址和标签。 */
function WalletCell({
  address,
  name,
  sub,
}: {
  address: string;
  name: string | null;
  sub?: ReactNode;
}) {
  return (
    <div className="mk-cell__body">
      <WalletLink address={address}>{name ?? shortWallet(address)}</WalletLink>
      {/* 各项之间的 {" "} 是折行的地方(见 globals.css 的 .mk-cell__sub)。 */}
      <div className="mk-cell__sub">
        {name ? <span className="mono">{shortWallet(address)}</span> : null}
        {name && sub ? " " : null}
        {sub}
      </div>
    </div>
  );
}

const signed = (v: number | null, title?: string) =>
  v == null ? (
    <span title={title}>
      <Dash />
    </span>
  ) : (
    <Toned value={v} dead={FLAT_USD} text={signedUsdShort(v)} />
  );

export default function WhalesPage() {
  const { t, lang } = useLang();
  const locale = lang === "en" ? "en-US" : "zh-CN";
  const [board, setBoard] = useState<WhalesBoard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [auto, setAuto] = useState(true);
  const [query, setQuery] = useState<WhalesQuery>(DEFAULT_WHALES_QUERY);
  // 地址栏读过一次之后才往回写,否则挂载时的回写会先把带来的参数抹掉。
  const [hydrated, setHydrated] = useState(false);
  const {
    ready,
    filter,
    patch: patchFilter,
    clear: clearFilter,
  } = useSiteFilter(DIMS);
  // 大单金额分档按单笔还是按合单(拆单聚合 S24):全站一份,地址栏的 basis 优先,本机记着
  // (和资金流向页共用)。认领之前不拉、不回写地址栏;换了就带着 basis 重拉。
  const { ready: basisReady, basis, setBasis } = useFlowBasis();
  const seq = useRef(0);

  const url = `/api/whales${buildQueryString([basisEntry(basis)])}`;
  const load = useCallback(async () => {
    const mine = ++seq.current;
    setLoading(true);
    try {
      const res = await fetch(url);
      const j = (await res.json()) as WhalesBoard & { error?: string };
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
  }, [url, locale]);

  useEffect(() => {
    if (basisReady) void load();
  }, [load, basisReady]);

  // 官方榜 10 分钟一轮、持仓一小时一拍,接口缓存半分钟:一分钟拉一次足够。标签页在后台
  // 时不拉。
  useEffect(() => {
    if (!auto || !basisReady) return;
    const id = setInterval(() => {
      if (!document.hidden) void load();
    }, REFRESH_MS);
    return () => clearInterval(id);
  }, [auto, load, basisReady]);

  useEffect(() => {
    setQuery(parseWhalesQuery(window.location.search));
    setHydrated(true);
  }, []);
  // 这一页自己的参数在前,口径和全局筛选的在后;等于默认的都不写。
  useEffect(() => {
    if (!hydrated || !ready || !basisReady) return;
    replaceUrlQuery(
      buildQueryString([
        ...whalesQueryEntries(query),
        basisEntry(basis),
        ...siteFilterEntries(filter, DIMS),
      ]),
    );
  }, [query, filter, basis, hydrated, ready, basisReady]);

  const patch = useCallback(
    (p: Partial<WhalesQuery>) => setQuery((q) => ({ ...q, ...p })),
    [],
  );
  // 换一档:排序回到那一档的默认(两种表的列不一样),搜索词留着。
  const setView = useCallback(
    (view: WhaleView) => setQuery((q) => ({ ...q, view, sort: null })),
    [],
  );

  const nowSec = board?.nowSec ?? Math.floor(Date.now() / 1000);
  const view = query.view;
  const period = isBoardView(view) ? view : null;
  const pool = useMemo(
    () => (board ? filterPool(board.pool, query.q, filter.cat) : []),
    [board, query.q, filter.cat],
  );
  const boardTable = period && board ? board.boards[period] : null;
  const boardRows = useMemo(
    () => (boardTable ? filterBoard(boardTable.rows, query.q) : []),
    [boardTable, query.q],
  );
  const cats = useMemo(
    () => (board ? poolCategoryOptions(board.pool) : null),
    [board],
  );
  const pk = useMemo(() => poolKpis(pool), [pool]);
  const bk = useMemo(() => boardKpis(boardRows), [boardRows]);
  // 还没读到过的榜没有数:KPI 写「—」,不写 0。
  const boardRead = boardTable?.readAt != null;
  const boardCount = (n: number) => (boardRead ? count(n) : DASH);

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

  const sort: SortState = query.sort ?? defaultSort(view);

  const exposureCell = (
    exposure: number | null,
    full: boolean,
    positions: number | null,
    noneTip: string,
  ) => {
    if (exposure == null) {
      return (
        <span title={noneTip}>
          <Dash />
        </span>
      );
    }
    const text = (full ? "" : "≥") + usdShort(exposure);
    const tip = full
      ? undefined
      : t("这个钱包的仓太多，只读到现值最大的 200 个，合计是下限。");
    return positions == null ? (
      <span title={tip}>{text}</span>
    ) : (
      <span className="cell-stack" title={tip}>
        <span>{text}</span>
        <span className="cell-sub">
          {t("{n} 个仓", { n: count(positions) })}
        </span>
      </span>
    );
  };

  const catCell = (cat: string | null, share: number | null, held: boolean) => {
    if (!cat) {
      return (
        <span
          title={
            held
              ? t("仓位所在的事件都还没查到品类。")
              : t("持仓快照里没有这个钱包的仓。")
          }
        >
          <Dash />
        </span>
      );
    }
    return share == null ? (
      catLabelFineT(t, cat, null)
    ) : (
      <span className="cell-stack cell-stack--start">
        <span>{catLabelFineT(t, cat, null)}</span>
        <span className="cell-sub">
          {t("占 {pct}", { pct: `${Math.round(share * 100)}%` })}
        </span>
      </span>
    );
  };

  // 战绩读数超过 36 小时:数下面写是什么时候读的(近 7 天、近 30 天按那一刻算)。
  const withReadAge = (cell: ReactNode, statsAt: number | null) => {
    const age = readAgeSec(statsAt, nowSec);
    if (age == null || statsAt == null) return cell;
    return (
      <span
        className="cell-stack"
        title={t("这一次读数是 {time}，近 7 天、近 30 天按那一刻算。", {
          time: dateTime(statsAt),
        })}
      >
        <span>{cell}</span>
        <span className="cell-sub">
          {t("{ago}读的", { ago: agoText(statsAt, nowSec, t) })}
        </span>
      </span>
    );
  };

  const noExposureTip = t(
    "持仓快照里没有这个钱包：做市商不拍，刚进池子的钱包要等下一拍。",
  );
  // 官方榜上这段时间没有成交的行(W1):盈利来自赎回旧仓或转入,不是这段时间押对了。
  const idleTip = t(
    "这段时间一笔都没成交（Polymarket 榜上的成交是 0）：盈利来自赎回早先的仓位或者转入，不是这段时间押对了。默认排在最后。",
  );

  const poolColumns = useMemo<DataColumn<PoolWhaleRow>[]>(
    () => [
      {
        key: "wallet",
        label: t("钱包"),
        locked: true,
        card: "head",
        wrap: true,
        minWidth: 200,
        firstDir: "asc",
        sortValue: (r) => (r.name ?? r.address).toLowerCase(),
        // 战绩读于跟着钱包这一列(它锁着、一定导出):近 7 天、近 30 天、净盈亏都按那一刻算。
        csv: [
          { label: t("钱包地址"), value: (r) => r.address },
          { label: t("钱包名"), value: (r) => r.name },
          {
            label: t("标签"),
            value: (r) => r.tags.map((x) => tagLabel(t, x.label)).join("; "),
          },
          { label: t("战绩读于"), value: (r) => isoTime(r.statsAt) },
        ],
        render: (r) => (
          <WalletCell
            address={r.address}
            name={r.name}
            sub={
              r.tags.length > 0 ? (
                <WalletTagChips tags={r.tags} max={2} />
              ) : null
            }
          />
        ),
      },
      {
        key: "score",
        label: t("评分"),
        tip: t(
          "本站给这个钱包的评分（0–100）：告警和信号按它挑钱包。没有评分是「—」。",
        ),
        align: "right",
        sortValue: (r) => r.score,
        bar: {
          kind: "share",
          value: (r) => (r.score == null ? null : r.score / 100),
        },
        render: (r) => (r.score == null ? <Dash /> : Math.round(r.score)),
      },
      {
        key: "pnl7d",
        label: t("近 7 天"),
        tip: t(
          "净盈亏这 7 天变了多少：Polymarket 盈亏曲线的最新一点减去 7 天前那一点，和战绩同一次读数。读数超过 36 小时的，下面写着是什么时候读的。",
        ),
        align: "right",
        sortValue: (r) => r.pnl7d,
        bar: { kind: "signed", value: (r) => r.pnl7d },
        render: (r) =>
          withReadAge(
            signed(r.pnl7d, t("战绩缓存里还没有这一段，下一次刷新补上。")),
            r.pnl7d == null ? null : r.statsAt,
          ),
      },
      {
        key: "pnl30d",
        label: t("近 30 天"),
        tip: t("净盈亏这 30 天变了多少（同上）。曲线不满 30 天的钱包是「—」。"),
        align: "right",
        sortValue: (r) => r.pnl30d,
        bar: { kind: "signed", value: (r) => r.pnl30d },
        render: (r) =>
          withReadAge(
            signed(r.pnl30d, t("战绩缓存里还没有这一段，或者曲线不满 30 天。")),
            r.pnl30d == null ? null : r.statsAt,
          ),
      },
      {
        key: "pnlSpark",
        label: t("30 日走势"),
        tip: t(
          "近 30 天的累计净盈亏，一天一个点，和战绩同一次读数（最后一个点是那次读到的最新一天）。线的首尾比：高了绿、低了红。每行各按自己的高低画，只看形状，不能拿两行的线比大小。战绩缓存里还没存这条曲线的钱包是「—」，下一次刷新补上。",
        ),
        align: "right",
        card: "wide",
        csv: false,
        render: (r) => (
          <Sparkline
            points={r.pnlSpark}
            minRange={PNL_SPARK_MIN_RANGE}
            flatWithin={1}
            label={t("近 30 天净盈亏走势")}
          />
        ),
      },
      {
        key: "netPnl",
        label: t("净盈亏"),
        tip: t(
          "历史净盈亏，和 Polymarket 个人主页的盈亏曲线是同一个数（不扣手续费）；读不到曲线时用已结算市场的合计。",
        ),
        align: "right",
        sortValue: (r) => r.netPnl,
        bar: { kind: "signed", value: (r) => r.netPnl },
        render: (r) => signed(r.netPnl),
      },
      {
        key: "economicPnl",
        label: t("全口径"),
        tip: t(
          "全口径盈亏：持仓的盈亏，加上返佣、奖励、收益和推荐收入。只展示，评分不看它。",
        ),
        align: "right",
        minor: true,
        sortValue: (r) => r.economicPnl,
        bar: { kind: "signed", value: (r) => r.economicPnl },
        render: (r) => signed(r.economicPnl),
      },
      {
        key: "winRate",
        label: t("胜率"),
        tip: t("已结算的市场里赚钱的比例，下面是已结算的市场数。"),
        align: "right",
        sortValue: (r) => r.winRate,
        csv: [
          { label: t("胜率"), value: (r) => r.winRate },
          { label: t("已结算的市场数"), value: (r) => r.settled },
        ],
        render: (r) =>
          r.winRate == null ? (
            <Dash />
          ) : (
            <span className="cell-stack">
              <span>{Math.round(r.winRate * 100)}%</span>
              {r.settled != null ? (
                <span className="cell-sub">
                  {t("{n} 个已结算", { n: count(r.settled) })}
                </span>
              ) : null}
            </span>
          ),
      },
      {
        key: "follow",
        label: t("跟得上"),
        minWidth: 170,
        tip: t(
          "看到它的大额买入晚几分钟再跟进去、扣掉吃单手续费，近 90 天平均每 1 美元赚多少（已结算的买入提醒）。合单推送打开、推送那一刻的读数够了以后按推送那一刻，之前按晚 5 分钟。跟不上 = 它自己赚、跟进去就不赚了；本身不赚 = 它自己也不赚。不到 10 条或不到 5 个市场不下结论。只是参考，不改评分。",
        ),
        align: "right",
        sortValue: (r) => followSortValue(r.follow),
        csv: [
          {
            label: t("跟得上"),
            value: (r) => (r.follow ? verdictLabel(r.follow.verdict, t) : null),
          },
          {
            label: t("跟单扣费后每 1 美元回报"),
            value: (r) => r.follow?.followRet ?? null,
          },
          { label: t("跟单样本条数"), value: (r) => r.follow?.n ?? null },
        ],
        render: (r) => {
          const f = r.follow;
          if (!f) return <Dash />;
          const tag = verdictTag(f.verdict);
          return (
            <span className="cell-stack" title={verdictTip(f.verdict, t)}>
              <span>
                {tag ? (
                  <Tag variant={tag}>{verdictLabel(f.verdict, t)}</Tag>
                ) : (
                  <span className="faint">{verdictLabel(f.verdict, t)}</span>
                )}{" "}
                {f.verdict === "thin" ? null : (
                  <Toned
                    value={f.followRet}
                    dead={0}
                    text={retText(f.followRet)}
                  />
                )}
              </span>
              <span className="cell-sub">{followSub(f, t)}</span>
            </span>
          );
        },
      },
      {
        key: "roi",
        label: "ROI",
        tip: t("已结算市场上的盈亏除以投入的成本。"),
        align: "right",
        minor: true,
        sortValue: (r) => r.roi,
        render: (r) => num(pctChange(r.roi)),
      },
      {
        key: "exposure",
        label: t("当前敞口"),
        tip: t(
          "最新一张持仓快照里，这个钱包还开着的仓的现值合计（每小时一拍）。仓太多、只读到前 200 个时写成「≥」。",
        ),
        align: "right",
        sortValue: (r) => r.exposure,
        // 仓太多、只读到前 200 个的是下限(写成「≥」):条画浅。
        bar: {
          kind: "amount",
          value: (r) => r.exposure,
          partial: (r) => !r.exposureFull,
        },
        csv: [
          { label: t("当前敞口"), value: (r) => r.exposure },
          {
            label: t("敞口是下限"),
            value: (r) => exposureLower(r.exposure, r.exposureFull),
          },
          {
            label: t("仓位数"),
            value: (r) => (r.exposure == null ? null : r.positions),
          },
        ],
        render: (r) =>
          exposureCell(r.exposure, r.exposureFull, r.positions, noExposureTip),
      },
      {
        key: "mainCat",
        label: t("主攻品类"),
        tip: t(
          "持仓现值最大的那个品类（按市场所在事件的品类），下面是它占全部现值的份额。",
        ),
        wrap: true,
        minWidth: 110,
        firstDir: "asc",
        sortValue: (r) =>
          r.mainCat ? catLabelFineT(t, r.mainCat, null) : null,
        csv: [
          { label: t("主攻品类"), value: (r) => r.mainCat },
          { label: t("主攻品类占比"), value: (r) => r.mainCatShare },
        ],
        render: (r) =>
          catCell(
            r.mainCat,
            r.mainCatShare,
            r.exposure != null && r.exposure > 0,
          ),
      },
      {
        key: "ranks",
        label: t("官方榜"),
        tip: t(
          "这个钱包在 Polymarket 日、周、月、总盈利榜前 100 名里排第几。按最好的那个名次排。",
        ),
        minor: true,
        firstDir: "asc",
        sortValue: (r) => bestRank(r.ranks),
        csv: BOARD_PERIODS.map((p) => ({
          label: rankCsvLabel(p, t),
          value: (r: PoolWhaleRow) => r.ranks[p],
        })),
        render: (r) => {
          const list = rankList(r.ranks);
          if (list.length === 0) return <Dash />;
          return (
            <span className="wh-ranks">
              {list.map((x) => (
                <Tag key={x.period}>{rankShort(x.period, x.rank, t)}</Tag>
              ))}
            </span>
          );
        },
      },
    ],
    // exposureCell / catCell / withReadAge 只读 t、nowSec、locale。
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [t, noExposureTip, nowSec, locale],
  );

  const boardColumns = useMemo<DataColumn<BoardWhaleRow>[]>(
    () => [
      {
        key: "rank",
        label: t("名次"),
        tip: t("Polymarket 给的名次，可以并列。"),
        align: "right",
        firstDir: "asc",
        sortValue: (r) => r.rank,
        render: (r) => `#${r.rank}`,
      },
      {
        key: "wallet",
        label: t("钱包"),
        locked: true,
        card: "head",
        wrap: true,
        minWidth: 180,
        firstDir: "asc",
        sortValue: (r) => (r.name ?? r.address).toLowerCase(),
        csv: [
          { label: t("钱包地址"), value: (r) => r.address },
          { label: t("钱包名"), value: (r) => r.name },
          { label: t("做市"), value: (r) => (r.isMarketMaker ? 1 : 0) },
        ],
        render: (r) => (
          <WalletCell
            address={r.address}
            name={r.name}
            sub={
              r.isMarketMaker || isIdleBoardRow(r) ? (
                <>
                  {r.isMarketMaker ? (
                    <span
                      title={t(
                        "交易过 1,000 个以上的市场：做市，不是方向判断。",
                      )}
                    >
                      <Tag variant="warn">{t("做市")}</Tag>
                    </span>
                  ) : null}
                  {r.isMarketMaker && isIdleBoardRow(r) ? " " : null}
                  {isIdleBoardRow(r) ? (
                    <span title={idleTip}>
                      <Tag>{t("未交易（赎回或转入）")}</Tag>
                    </span>
                  ) : null}
                </>
              ) : null
            }
          />
        ),
      },
      {
        key: "pnl",
        label: t("盈利"),
        tip:
          period === "all"
            ? t("历史已实现盈亏（Polymarket 总榜的口径，不含还开着的仓）。")
            : t(
                "这段时间的账面变化：已实现加浮动盈亏，扣掉出入金（Polymarket 日、周、月榜的口径）。",
              ),
        align: "right",
        sortValue: (r) => r.pnl,
        bar: { kind: "signed", value: (r) => r.pnl },
        render: (r) => signed(r.pnl),
      },
      {
        key: "volume",
        label: t("成交（份）"),
        tip: t("这段时间成交的份数，不是美元（Polymarket 榜上给的数）。"),
        align: "right",
        minor: true,
        sortValue: (r) => r.volume,
        render: (r) => (r.volume == null ? <Dash /> : count(r.volume)),
      },
      {
        key: "status",
        label: t("本站"),
        tip: t(
          "本站怎么看这个钱包：白名单（手工加的）、池内（聪明钱池里，告警和信号会看它）、候选（30 天内有候选证据，还没进池子）、没跟踪。下面是本站的评分。",
        ),
        sortValue: (r) => STATUS_ORDER[r.status] * 1000 + (r.score ?? 0),
        csv: [
          { label: t("本站"), value: (r) => statusText(r.status, t) },
          { label: t("评分"), value: (r) => r.score },
        ],
        render: (r) => (
          <span className="cell-stack cell-stack--start">
            <StatusTag status={r.status} t={t} />
            {r.score != null ? (
              <span className="cell-sub">
                {t("评分 {n}", { n: Math.round(r.score) })}
              </span>
            ) : null}
          </span>
        ),
      },
      {
        key: "exposure",
        label: t("当前敞口"),
        tip: t(
          "池内钱包才有：最新一张持仓快照里还开着的仓的现值合计（同池内钱包那一档）。",
        ),
        align: "right",
        sortValue: (r) => r.exposure,
        bar: {
          kind: "amount",
          value: (r) => r.exposure,
          partial: (r) => !r.exposureFull,
        },
        csv: [
          { label: t("当前敞口"), value: (r) => r.exposure },
          {
            label: t("敞口是下限"),
            value: (r) => exposureLower(r.exposure, r.exposureFull),
          },
        ],
        render: (r) =>
          exposureCell(
            r.exposure,
            r.exposureFull,
            null,
            r.status === "pool" || r.status === "whitelist"
              ? noExposureTip
              : t("不在本站池子里：本站不拍它的持仓。"),
          ),
      },
      {
        key: "mainCat",
        label: t("主攻品类"),
        tip: t("池内钱包才有：持仓现值最大的那个品类。"),
        wrap: true,
        minWidth: 100,
        firstDir: "asc",
        sortValue: (r) =>
          r.mainCat ? catLabelFineT(t, r.mainCat, null) : null,
        csv: (r) => r.mainCat,
        render: (r) =>
          catCell(r.mainCat, null, r.exposure != null && r.exposure > 0),
      },
    ],
    // exposureCell / catCell 只读 t;idleTip 只随 t 变。
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [t, period, noExposureTip],
  );

  const viewOptions = useMemo(
    () => [
      { value: "pool" as WhaleView, label: t("池内钱包") },
      { value: "day" as WhaleView, label: t("日榜") },
      { value: "week" as WhaleView, label: t("周榜") },
      { value: "month" as WhaleView, label: t("月榜") },
      { value: "all" as WhaleView, label: t("总榜") },
    ],
    [t],
  );

  const searchBox = (
    <input
      className="ds-input mk-search"
      type="search"
      value={query.q}
      maxLength={QUERY_MAX_LEN}
      placeholder={t("搜名字或 0x 开头的地址")}
      aria-label={t("搜名字或 0x 开头的地址")}
      onChange={(e) => patch({ q: e.target.value })}
    />
  );

  const poolEmpty =
    filter.cat != null || query.q.trim() !== "" ? (
      <>
        <div>{t("没有符合这些条件的钱包。")}</div>
        <button
          type="button"
          className="ds-btn ds-btn--sm"
          onClick={() => {
            patch({ q: "" });
            patchFilter({ cat: null });
          }}
        >
          {t("清除筛选")}
        </button>
      </>
    ) : (
      <div>
        {t(
          "聪明钱池里还没有钱包。引擎每天从官方盈利榜和分类榜补一次，候选满足准入条件也会进来。",
        )}
      </div>
    );

  const boardEmpty =
    boardTable && boardTable.readAt == null ? (
      <div>
        {t(
          "这张榜还没读到。引擎启动后十来分钟内读第一轮，之后每 10 分钟一轮。",
        )}
      </div>
    ) : query.q.trim() !== "" ? (
      <>
        <div>{t("榜上没有符合这个搜索词的钱包。")}</div>
        <button
          type="button"
          className="ds-btn ds-btn--sm"
          onClick={() => patch({ q: "" })}
        >
          {t("清除搜索")}
        </button>
      </>
    ) : (
      <div>{t("这张榜是空的。")}</div>
    );

  const holdingsLine = (() => {
    if (!board) return null;
    if (board.holdingsAt == null) {
      return (
        <div>
          {t("还没有持仓快照：当前敞口和主攻品类先是空的。快照每小时一拍。")}
        </div>
      );
    }
    return (
      <div>
        {t("持仓快照 {time}（{ago}），每小时一拍。", {
          time: dateTime(board.holdingsAt),
          ago: agoText(board.holdingsAt, nowSec, t),
        })}
      </div>
    );
  })();
  // 「跟得上」那一列(W7)算于什么时候:每 6 小时重算,13 小时没算标琥珀。
  const followLine = (() => {
    if (!board) return null;
    if (board.followAt == null) {
      return (
        <div>
          {t(
            "「跟得上」还没算过：引擎启动几分钟后第一次算，之后每 6 小时一次。",
          )}
        </div>
      );
    }
    const line = t("「跟得上」算于 {time}（{ago}），每 6 小时一次。", {
      time: dateTime(board.followAt),
      ago: agoText(board.followAt, nowSec, t),
    });
    return board.followStale ? (
      <div>
        <Tag variant="warn">{t("没按时重算")}</Tag> {line}
      </div>
    ) : (
      <div>{line}</div>
    );
  })();

  const pnlCaveat =
    period === "all"
      ? t(
          "总榜的盈利是历史已实现盈亏，不含还开着的仓；成交是份数，不是美元。名次可以并列。",
        )
      : t(
          "日、周、月榜的盈利是这段时间的账面变化（已实现加浮动，扣掉出入金）；成交是份数，不是美元。名次可以并列。",
        );

  return (
    <>
      <FilterBar
        dims={DIMS}
        ready={ready}
        filter={filter}
        onChange={patchFilter}
        onClear={clearFilter}
        cats={cats}
        watchCount={0}
        caveat={
          <>
            <li>
              {t(
                "品类：只管池内钱包那一档，按主攻品类（持仓现值最大的那个品类）筛；没有仓的钱包不算在任何一个品类里。下拉里的数是钱包个数。",
              )}
            </li>
            <li>
              {t(
                "官方榜是 Polymarket 全站的榜，不分品类：品类在日、周、月、总榜那几档不起作用。上面两块大单面板也是全站的，不分品类。",
              )}
            </li>
            <li>
              {t(
                "时间窗：只管大单金额分档（1h 是最近一个读全的整点小时）。钱包表里的近 7 天、近 30 天和四张榜各看各的一段，不跟它变。",
              )}
            </li>
            <li>
              {t(
                "最小金额：只管鲸鱼时段热力的格子；大单金额分档总是五档全列。",
              )}
            </li>
          </>
        }
      />
      <main className="ds-main ds-main--wide">
        <PageHead
          title={t("鲸鱼排行")}
          aside={
            <CaveatChip label={t("研究读数 · 不是信号")}>
              <ul style={{ margin: 0, paddingLeft: "1.2em" }}>
                <li>
                  {t(
                    "池内钱包：本站聪明钱池里的钱包，每天从官方盈利榜和分类榜补进来，候选满足准入条件也会进来。评分是本站的评分，告警和信号按它挑钱包。",
                  )}
                </li>
                <li>
                  {t(
                    "近 7 天、近 30 天：净盈亏这段时间变了多少，来自 Polymarket 的盈亏曲线，和战绩同一次读数；每天补池子时重读榜上的钱包，读数超过 36 小时的写着是什么时候读的。",
                  )}
                </li>
                <li>
                  {t(
                    "当前敞口和主攻品类：最新一张持仓快照（每小时一拍，做市商不拍）；仓太多只读到前 200 个时写成「≥」。",
                  )}
                </li>
                <li>
                  {t(
                    "官方榜：Polymarket 自己的日、周、月、总盈利榜前 100 名，本站每 10 分钟读一次。",
                  )}
                </li>
                <li>
                  {t(
                    "官方榜上成交是 0 的行标「未交易（赎回或转入）」，默认排在最后：这段时间没有买卖，盈利来自赎回早先的仓位或者转入。",
                  )}
                </li>
                <li>
                  {t(
                    "大单金额分档、鲸鱼时段热力：全站单笔 $2,000 以上的主动成交，来自本站的大单资金流小时桶，只算读全了的整点小时。",
                  )}
                </li>
                <li>{t("这一页不发告警、不进战绩，也不改任何公开数字。")}</li>
              </ul>
            </CaveatChip>
          }
          desc={t(
            "本站聪明钱池里的钱包按评分排：近 7 天、近 30 天赚了多少，现在押着多少钱，主攻哪个品类；也能看 Polymarket 自己的日、周、月、总盈利榜，榜上每个钱包本站跟没跟踪。上面两块看全站的大单：各金额档几笔、多少钱，一周里什么时候出手。",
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

        {board ? (
          <>
            {board.flow.stale && board.flow.end != null ? (
              <div
                className="ds-callout ds-callout--warn"
                style={{ marginBottom: "var(--s-4)" }}
              >
                {t(
                  "大单读数停在 {time}（{ago}）：大单金额分档和鲸鱼时段热力是到那一刻为止的。小时桶恢复之后这里会自己接上。",
                  {
                    time: dateTime(board.flow.end),
                    ago: agoText(board.flow.end, nowSec, t),
                  },
                )}
              </div>
            ) : null}
            <FlowPanels
              flow={board.flow}
              win={filter.win}
              min={filter.min}
              basis={basis}
              onBasis={setBasis}
              locale={locale}
            />
            <WalletScatter
              pool={board.pool}
              week={board.boards.week}
              month={board.boards.month}
            />

            <div className="wh-views">
              <Segmented<WhaleView>
                className="ds-segmented--wrap"
                options={viewOptions}
                value={view}
                onChange={setView}
                ariaLabel={t("看哪一档")}
              />
            </div>

            {/* 官方榜那几档里池内钱包的敞口也来自这张快照,所以每一档都提醒。 */}
            {board.holdingsStale && board.holdingsAt != null ? (
              <div
                className="ds-callout ds-callout--warn"
                style={{ marginBottom: "var(--s-4)" }}
              >
                {t(
                  "持仓快照停在 {time}（{ago}），当前敞口和主攻品类是那一刻的。快照恢复之后这里会自己接上。",
                  {
                    time: dateTime(board.holdingsAt),
                    ago: agoText(board.holdingsAt, nowSec, t),
                  },
                )}
              </div>
            ) : null}
            {boardTable?.stale && boardTable.readAt != null ? (
              <div
                className="ds-callout ds-callout--warn"
                style={{ marginBottom: "var(--s-4)" }}
              >
                {t(
                  "这张榜上一次读到是 {time}（{ago}），超过 40 分钟没再读到，下面是那一刻的榜。",
                  {
                    time: dateTime(boardTable.readAt),
                    ago: agoText(boardTable.readAt, nowSec, t),
                  },
                )}
              </div>
            ) : null}

            {period == null ? (
              <>
                <section
                  className="kpi kpi--four"
                  style={{ marginBottom: "var(--s-5)" }}
                >
                  <StatCard label={t("池内钱包")}>
                    <div className="kpi-value">{count(pk.wallets)}</div>
                    <div className="kpi-sub">
                      {t("其中白名单 {n} 个", { n: count(pk.whitelist) })}
                    </div>
                  </StatCard>
                  <StatCard label={t("当前敞口合计")}>
                    <div className="kpi-value">
                      {pk.exposure == null
                        ? DASH
                        : (pk.exposureLowerBound ? "≥" : "") +
                          usdShort(pk.exposure)}
                    </div>
                    <div className="kpi-sub">
                      {t("{n} 个钱包有持仓读数", {
                        n: count(pk.exposureWallets),
                      })}
                    </div>
                  </StatCard>
                  <StatCard label={t("近 7 天")}>
                    <div className="kpi-value">
                      {pk.known7d === 0
                        ? DASH
                        : t("{up} 赚 · {down} 亏", {
                            up: count(pk.up7d),
                            down: count(pk.down7d),
                          })}
                    </div>
                    <div className="kpi-sub">
                      {t("{n} 个钱包有这个读数", { n: count(pk.known7d) })}
                    </div>
                  </StatCard>
                  <StatCard label={t("上了官方榜")}>
                    <div className="kpi-value">{count(pk.onBoards)}</div>
                    <div className="kpi-sub">
                      {t("其中周榜前 100 名 {n} 个", { n: count(pk.onWeek) })}
                    </div>
                  </StatCard>
                </section>

                <DataTable<PoolWhaleRow>
                  id="whales-pool"
                  ariaLabel={t("池内钱包")}
                  columns={poolColumns}
                  rows={pool}
                  rowKey={(r) => r.address}
                  sort={sort}
                  onSort={(s) => patch({ sort: s })}
                  empty={poolEmpty}
                  cap={100}
                  capNarrow={30}
                  toolbar={searchBox}
                  footer={
                    <div className="note-strip">
                      {holdingsLine}
                      {followLine}
                    </div>
                  }
                />
              </>
            ) : (
              <>
                <section
                  className="kpi kpi--four"
                  style={{ marginBottom: "var(--s-5)" }}
                >
                  <StatCard label={t("榜上钱包")}>
                    <div className="kpi-value">{boardCount(bk.rows)}</div>
                    <div className="kpi-sub">
                      {t("Polymarket 这张榜的前 100 名")}
                    </div>
                    {bk.idle > 0 ? (
                      <div className="kpi-sub" title={idleTip}>
                        {t("其中 {n} 行这段时间没有成交", {
                          n: count(bk.idle),
                        })}
                      </div>
                    ) : null}
                  </StatCard>
                  <StatCard label={t("在本站池子里")}>
                    <div className="kpi-value">{boardCount(bk.inPool)}</div>
                    <div className="kpi-sub">
                      {t("其中白名单 {n} 个", { n: boardCount(bk.whitelist) })}
                    </div>
                  </StatCard>
                  <StatCard label={t("候选")}>
                    <div className="kpi-value">{boardCount(bk.candidates)}</div>
                    <div className="kpi-sub">
                      {t("30 天内有候选证据，还没进池子")}
                    </div>
                  </StatCard>
                  <StatCard label={t("盈利合计")}>
                    <div className="kpi-value">
                      {bk.pnlSum == null ? DASH : signedUsdShort(bk.pnlSum)}
                    </div>
                    <div className="kpi-sub">{t("表里这些钱包加起来")}</div>
                  </StatCard>
                </section>

                <DataTable<BoardWhaleRow>
                  id="whales-board"
                  ariaLabel={boardName(period, t)}
                  columns={boardColumns}
                  rows={boardRows}
                  rowKey={(r) => r.address}
                  sort={sort}
                  onSort={(s) => patch({ sort: s })}
                  sinkRow={query.idleInRank ? undefined : isIdleBoardRow}
                  empty={boardEmpty}
                  cap={100}
                  capNarrow={30}
                  toolbar={
                    <>
                      {searchBox}
                      {bk.idle > 0 ? (
                        <button
                          type="button"
                          className={
                            query.idleInRank
                              ? "ds-btn ds-btn--sm ds-btn--active"
                              : "ds-btn ds-btn--sm"
                          }
                          aria-pressed={query.idleInRank}
                          title={t(
                            "这段时间没有成交的行默认排在最后；按下就和别的行一起按名次排。",
                          )}
                          onClick={() =>
                            patch({ idleInRank: !query.idleInRank })
                          }
                        >
                          {t("未交易的按名次排")}
                        </button>
                      ) : null}
                      {filter.cat != null ? (
                        <span className="ds-hint">
                          {t("官方榜不分品类，品类筛选只管池内钱包。")}
                        </span>
                      ) : null}
                    </>
                  }
                  footer={
                    <div className="note-strip">
                      <div>{pnlCaveat}</div>
                      {bk.idle > 0 ? (
                        <div>
                          {query.idleInRank
                            ? t(
                                "标「未交易（赎回或转入）」的 {n} 行这段时间一笔都没成交，盈利来自赎回早先的仓位或者转入；现在和别的行一起按名次排。",
                                { n: count(bk.idle) },
                              )
                            : t(
                                "标「未交易（赎回或转入）」的 {n} 行这段时间一笔都没成交，盈利来自赎回早先的仓位或者转入，排在最后；工具条上「未交易的按名次排」切回官方顺序。",
                                { n: count(bk.idle) },
                              )}
                        </div>
                      ) : null}
                      {boardTable?.readAt != null ? (
                        <div>
                          {t("这张榜 {time}（{ago}）读到，每 10 分钟读一轮。", {
                            time: dateTime(boardTable.readAt),
                            ago: agoText(boardTable.readAt, nowSec, t),
                          })}
                        </div>
                      ) : null}
                    </div>
                  }
                />
              </>
            )}

            <div className="note-strip">
              <div>
                {t(
                  "「—」是没有读数，不是 0。近 7 天、近 30 天：这个钱包的战绩缓存还没有这一段，或者曲线不够长。当前敞口和主攻品类：持仓快照里没有这个钱包（做市商和池外的钱包不拍）。",
                )}
              </div>
            </div>
          </>
        ) : null}
      </main>
    </>
  );
}

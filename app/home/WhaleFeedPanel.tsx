"use client";

import Link, { SiteA } from "../Link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FeedView } from "../../lib/feedViewRules";
import {
  FEED_KIND_FILTERS,
  FEED_LIMIT,
  FEED_WIDE_LIMIT,
  type FeedKind,
  type FeedKindFilter,
} from "../../lib/overviewRules";
import {
  FILTER_WINDOW_HOURS,
  type FilterWindow,
  type SiteFilter,
} from "../../lib/siteFilterRules";
import type { RelativeSize } from "../../lib/orders/relativeSize";
import type { FeedItem, WhaleFeed } from "../../lib/whaleFeed";
import { count, priceCents, signedUsdShort, usdShort } from "../format";
import { kindName } from "../holdings/moveCells";
import { useLang } from "../i18n";
import { agoText, type TFn } from "../markets/marketColumns";
import CounterpartyPanel from "../CounterpartyPanel";
import { OrderFills } from "../OrderFills";
import { relativeCell } from "../relativeSizeView";
import {
  feedViewOptions,
  orderDurLabel,
  orderRuleLabel,
} from "../orderRowView";
import {
  InlineLoadError,
  Segmented,
  SoundToggle,
  Tag,
  WalletLink,
} from "../ui";
import { useNewRecordChime } from "../useNewRecordChime";
import { useSoundToggle } from "../useSound";
import {
  FEED_SOURCE,
  feedAction,
  feedHref,
  feedMatches,
  feedTone,
  shortWallet,
  watchedFeedItems,
  type FeedAction,
  type FeedWant,
  type PanelScope,
} from "./overviewView";
import { Panel, PanelEmpty } from "./Panel";

// 鲸鱼动作流(G20):大单、共识、池内钱包的持仓变动、组合单、拆单过档、大赢家并成一条。
// 它换得比仪表盘别的块快,所以自己拉自己的接口(/api/whale-feed,服务端缓存 15 秒),
// 半分钟一次;标签页在后台时不拉。
//
// 全局筛选在这一栏管四样:品类(只列这个品类的市场上的动作)、时间窗(往回看多久)、
// 最小金额(金额不小于它)、只看自选。前三样是接口的参数;自选只存在访客的浏览器里,
// 所以「只看自选」时多要一些(wide=1),在这里自己挑,市场 id 不上传。
// 种类是这一栏自己的筛选,不写进地址栏。
//
// 按成交、按订单(拆单聚合 S18):按订单时大单一行是一张合单,金额是合计(现切的写「≥」),
// 多笔的能点开看每一笔。选择和成交页共用一份(app/filters/feedViewStore.ts),由所在的页面
// 认领、写进地址栏,这里只管显示和切换。

const REFRESH_MS = 30_000;

// 逐个写成字面量:翻译覆盖率测试只认得 t("…") 字面量。
function kindLabel(kind: FeedKindFilter, t: TFn): string {
  switch (kind) {
    case "all":
      return t("全部");
    case "trade":
      return t("大单");
    case "consensus":
      return t("共识");
    case "move":
      return t("持仓变动");
    case "combo":
      return t("组合单");
    case "accum":
      return t("拆单累计");
    case "win":
      return t("大赢家");
  }
}

function sourceLabel(kind: FeedKind, t: TFn): string {
  switch (kind) {
    case "trade":
      return t("实时告警");
    case "consensus":
      return t("共识 / 分歧");
    case "move":
      return t("聪明钱持仓");
    case "combo":
      return t("组合单雷达");
    case "accum":
      return t("拆单累计");
    case "win":
      return t("发现页");
  }
}

function actionText(item: FeedItem, action: FeedAction, t: TFn): string {
  switch (action) {
    case "buy":
      return t("买入");
    case "sell":
      return t("卖出");
    case "trade":
      return t("成交");
    case "open":
    case "add":
    case "reduce":
    case "exit":
      return kindName(action, t);
    case "consensus":
    case "cohort":
      return t("净买入");
    case "accum":
      return t("累计买入过 {usd} 档", { usd: usdShort(item.tierUsd) });
    case "win":
      return t("结算盈利");
  }
}

function Who({ item, t }: { item: FeedItem; t: TFn }) {
  if (!item.wallet) {
    return (
      <span>
        {item.cohort
          ? t("{n} 个同批新钱包", { n: count(item.wallets) })
          : t("{n} 个聪明钱钱包", { n: count(item.wallets) })}
      </span>
    );
  }
  // 状态是读数不是按钮:灰标签(和发现页同一个写法);都不是的不标。
  const status =
    item.status === "whitelist" ? (
      <Tag>{t("🏆 手动白名单")}</Tag>
    ) : item.status === "pool" ? (
      <Tag>{t("在池")}</Tag>
    ) : item.status === "candidate" ? (
      <Tag>{t("候选中")}</Tag>
    ) : null;
  return (
    <>
      <WalletLink address={item.wallet}>
        {item.name || shortWallet(item.wallet)}
      </WalletLink>
      {status ? <> {status}</> : null}
    </>
  );
}

function FeedRow({
  item,
  nowSec,
  locale,
  open,
  onToggle,
  t,
}: {
  item: FeedItem;
  nowSec: number;
  locale: string;
  /** 按订单时:这张合单点开了没有。 */
  open: boolean;
  onToggle: (key: string) => void;
  t: TFn;
}) {
  const action = feedAction(item);
  const order = item.order ?? null;
  const fillsId = order ? `feed-fills-${item.key}` : undefined;
  const tone = feedTone(action);
  const href = feedHref(item);
  const title = item.title || t("未知市场");
  // 持仓变动的时刻是那一次快照的时刻,变动发生在它之前的一小时里;大赢家是本站看到的时刻。
  const whenTip =
    item.kind === "move"
      ? t("这是那一次持仓快照的时刻：变动发生在它之前的一小时里。")
      : item.kind === "win"
        ? t("这是本站第一次在大赢家榜上看到它的时刻，不是结算的时刻。")
        : undefined;
  return (
    <li
      className={
        order?.group && order.group !== item.key
          ? "feed-row feed-row--merged"
          : "feed-row"
      }
      title={
        order?.group && order.group !== item.key
          ? t(
              "同一钱包 10 秒内在同一事件里买入，和上面那一张算一组（只是页面上缩进，推送是否合并看合单推送的开关）",
            )
          : undefined
      }
    >
      <div className="feed-row__top">
        <Link
          className="ds-tag ds-tag--brand ds-tag--sm feed-row__kind"
          href={FEED_SOURCE[item.kind]}
          title={t("去「{page}」看全", { page: sourceLabel(item.kind, t) })}
        >
          {kindLabel(item.kind, t)}
        </Link>
        <span className="feed-row__who">
          <Who item={item} t={t} />
        </span>
        <span
          className="feed-row__usd"
          title={
            order?.atLeast
              ? t(
                  "这张合单是在页面上现切的，只看得到过门槛的成交，合计是下限。",
                )
              : undefined
          }
        >
          {item.kind === "win" ? (
            <span className="up">{signedUsdShort(item.usd)}</span>
          ) : order?.atLeast ? (
            `≥${usdShort(item.usd)}`
          ) : (
            usdShort(item.usd)
          )}
        </span>
      </div>
      <div className="feed-row__what">
        <span className={tone === "flat" ? "muted" : tone}>
          {actionText(item, action, t)}
        </span>
        {item.outcome ? <> {item.outcome}</> : null}
        {item.price != null ? (
          <span className="muted"> @ {priceCents(item.price)}</span>
        ) : null}
        <span className="muted"> · </span>
        {href ? (
          <SiteA
            href={href}
            target="_blank"
            rel="noreferrer"
            title={
              item.conditionId ? t("新标签打开市场卡") : t("新标签打开事件页")
            }
          >
            {title}
          </SiteA>
        ) : (
          <span>{title}</span>
        )}
      </div>
      <div className="feed-row__when" title={whenTip}>
        {agoText(item.ts, nowSec, t)}
      </div>
      {order?.relative ? <FeedRelative r={order.relative} t={t} /> : null}
      {order && order.fills > 1 ? (
        <div className="feed-row__order">
          <button
            type="button"
            className="order-toggle"
            aria-expanded={open}
            aria-controls={open ? fillsId : undefined}
            title={open ? t("收起每一笔") : t("展开每一笔")}
            onClick={() => onToggle(item.key)}
          >
            {t("{n} 笔", { n: order.fills })} ·{" "}
            {orderDurLabel(order.lastTs - order.firstTs, t)}
            <span className="ds-btn__caret" aria-hidden />
          </button>
          {open ? (
            <OrderFills
              id={fillsId}
              items={order.items}
              more={order.more}
              clock={(sec) =>
                new Date(sec * 1000).toLocaleTimeString(locale, {
                  hour12: false,
                })
              }
              price={priceCents}
            />
          ) : null}
          {open && order.id != null ? (
            <CounterpartyPanel
              orderId={order.id}
              fmtWhen={(sec) =>
                new Date(sec * 1000).toLocaleString(locale, {
                  hour12: false,
                })
              }
            />
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

/** 按订单时一张合单的相对大小（拆单聚合 S29）：一行小字，到 10 倍加粗，「—」的原因在悬停提示里。 */
function FeedRelative({ r, t }: { r: RelativeSize; t: TFn }) {
  const c = relativeCell(r, t);
  return (
    <div className="feed-row__rel" title={c.title}>
      {c.bold ? <strong>{c.wallet}</strong> : c.wallet}
      {c.walletNote ? t("（{note}）", { note: c.walletNote }) : null} ·{" "}
      {c.market}
    </div>
  );
}

export function WhaleFeedPanel({
  filter,
  ready,
  view,
  onView,
  watch,
  locale,
  scope,
}: {
  /** 全局筛选。在品类页上,品类是那一页的,「只看自选」是关着的。 */
  filter: SiteFilter;
  /** 筛选和视图都认领过没有;之前不拉(否则先按默认值白拉一次)。 */
  ready: boolean;
  /** 大单按成交还是按订单(所在的页面认领、写进地址栏)。 */
  view: FeedView;
  onView: (v: FeedView) => void;
  /** 访客的自选市场。 */
  watch: ReadonlySet<string>;
  locale: string;
  /** 在品类页上:口径换成那一页的说法(overviewView.ts 的 PanelScope)。 */
  scope?: PanelScope | null;
}) {
  const { t } = useLang();
  const [kind, setKind] = useState<FeedKindFilter>("all");
  const [feed, setFeed] = useState<WhaleFeed | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { soundOn, toggle } = useSoundToggle();
  // 点开了的合单;刷新之后还开着。
  const [openOrders, setOpenOrders] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const toggleOrder = useCallback((key: string) => {
    setOpenOrders((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);
  // 换了筛选之后,晚到的上一组筛选的响应不要盖掉新的。
  const seq = useRef(0);

  const { cat, win, min, watch: watchOnly } = filter;
  const want = useMemo<FeedWant>(
    () => ({
      kind,
      minUsd: min,
      cat,
      windowSec: FILTER_WINDOW_HOURS[win] * 3600,
      limit: watchOnly ? FEED_WIDE_LIMIT : FEED_LIMIT,
      view,
    }),
    [kind, min, cat, win, watchOnly, view],
  );
  const url =
    `/api/whale-feed?kind=${kind}&minUsd=${min}&win=${win}` +
    (cat == null ? "" : `&cat=${encodeURIComponent(cat)}`) +
    (watchOnly ? "&wide=1" : "") +
    (view === "order" ? "&view=order&relative=1&merge=1" : "");

  const load = useCallback(async () => {
    const mine = ++seq.current;
    try {
      const res = await fetch(url);
      const j = (await res.json()) as WhaleFeed & { error?: string };
      if (!res.ok || j.error) throw new Error(j.error ?? `HTTP ${res.status}`);
      if (mine !== seq.current) return;
      setFeed(j);
      setError(null);
    } catch (e) {
      if (mine !== seq.current) return;
      // 留着上一份,只把错误挂出来。
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [url]);

  useEffect(() => {
    if (!ready) return;
    void load();
    const id = setInterval(() => {
      if (!document.hidden) void load();
    }, REFRESH_MS);
    return () => clearInterval(id);
  }, [load, ready]);

  // 手上这一份是不是现在这组筛选的(换了筛选、新的还没回来时不是)。
  const current = feed != null && feedMatches(feed, want);
  const items = useMemo(
    () =>
      !current || feed == null
        ? []
        : watchOnly
          ? watchedFeedItems(feed.items, watch)
          : feed.items,
    [current, feed, watchOnly, watch],
  );
  // 同一组筛选里来了没见过的才响;换筛选不响(那是换了一个问法,不是来了新的)。加了或
  // 去了一个自选也算换了问法,换视图也是。按订单时一张合单一个键,长大了不再响。
  useNewRecordChime(
    current
      ? `${kind}:${min}:${win}:${cat ?? ""}:${watchOnly ? watch.size : "-"}:${view}`
      : null,
    items.map((i) => i.key),
    soundOn,
  );

  // 逐个写成字面量:翻译覆盖率测试只认得 t("…") 字面量。
  const winName: Record<FilterWindow, string> = {
    "1h": t("1 小时"),
    "4h": t("4 小时"),
    "24h": t("24 小时"),
    "7d": t("7 天"),
  };

  const nowSec = Math.floor(Date.now() / 1000);
  const movesAt =
    feed?.movesAt != null
      ? new Date(feed.movesAt * 1000).toLocaleTimeString(locale, {
          hour: "2-digit",
          minute: "2-digit",
          hour12: false,
        })
      : null;

  // 持仓变动这一类现在缺了什么(没比过、快照停了);平时不占地方。
  const movesGap =
    current && (kind === "all" || kind === "move")
      ? feed.movesAt == null
        ? t("持仓变动：聪明钱的持仓还没有比过，这一类现在是空的。")
        : feed.movesStale
          ? t("持仓变动：聪明钱的持仓快照停在 {time}，之后的变动还没有。", {
              time: movesAt ?? "",
            })
          : null
      : null;

  return (
    <Panel
      title={t("鲸鱼动作流")}
      className="ov-panel--tall"
      tools={<SoundToggle on={soundOn} onToggle={toggle} small />}
      caveat={
        <>
          <p>
            {t(
              "近 {win}、金额不小于 {usd} 的动作，新的在前，最多 {n} 条。金额：大单和组合单是成交额，共识是这批钱包的净买入，持仓变动是变动的金额，拆单累计是留存成本，大赢家是盈利。",
              { win: winName[win], usd: usdShort(min), n: FEED_LIMIT },
            )}
          </p>
          <p>
            {t(
              "大单只列引擎按告警门槛记下来的成交（默认单笔 $10,000 起）。最小金额调到这个门槛以下，多出来的是别的几类动作，不是更小的成交。",
            )}
          </p>
          {scope ? (
            <p>
              {t(
                "往回看多久、金额多少起跟着顶上的筛选条走，只列这个品类的市场上的动作。品类是行情快照给的，只认现在还在成交前 1,000 名里的市场；组合单跨好几个市场，没有品类，这里不列。",
              )}
            </p>
          ) : (
            <>
              <p>
                {t(
                  "往回看多久、金额多少起、只看哪个品类，都跟着顶上的筛选条走。品类是行情快照给的，只认现在还在成交前 1,000 名里的市场；组合单跨好几个市场，没有品类，选了品类就不列。",
                )}
              </p>
              <p>
                {t(
                  "「只看自选」是在你的浏览器里挑的：先取最近 {n} 条，再留下自选市场上的那些。自选的市场不会发给服务器。",
                  { n: FEED_WIDE_LIMIT },
                )}
              </p>
            </>
          )}
          <p>
            {movesAt
              ? t(
                  "持仓变动每小时比一次，最近比到 {time}；清仓要等下一次确认了才列。",
                  { time: movesAt },
                )
              : t("持仓变动每小时比一次；清仓要等下一次确认了才列。")}
          </p>
          <p>{t("点每一条前面的标签，去那一页看这一类的全部记录。")}</p>
          <p>
            {t(
              "按订单时，大单一行是一张合单：同一钱包、同一结果、同一方向的连续成交。合单引擎记过的，金额是它的合计，含抓取下限以下的小单和点名补读补上的成交，不含挂单成交；引擎没记过的（上线之前、关着或出错的时段）在页面上现切，只看得到过门槛的成交，金额前写「≥」。最小金额比的是合计，一行的时刻是最后一笔成交的时刻。",
            )}
          </p>
        </>
      }
      note={
        current && (feed.more || movesGap) ? (
          <>
            {feed.more ? (
              <div>
                {watchOnly
                  ? t(
                      "只从最近 {n} 条里挑了自选市场上的；更早的没有看：点每一条前面的标签，去那一页看全。",
                      { n: FEED_WIDE_LIMIT },
                    )
                  : t("更早的没有列出来：点每一条前面的标签，去那一页看全。")}
              </div>
            ) : null}
            {movesGap ? <div>{movesGap}</div> : null}
          </>
        ) : undefined
      }
    >
      <div className="ov-subbar">
        <label className="filter-row">
          <span className="filter-row__label">{t("种类")}</span>
          <select
            className="ds-input dt__select"
            value={kind}
            onChange={(e) => setKind(e.target.value as FeedKindFilter)}
          >
            {FEED_KIND_FILTERS.map((k) => (
              <option key={k} value={k}>
                {kindLabel(k, t)}
              </option>
            ))}
          </select>
        </label>
        <Segmented<FeedView>
          ariaLabel={t("按成交还是按订单")}
          value={view}
          onChange={onView}
          options={feedViewOptions(t)}
        />
        <span className="ov-subbar__end muted">
          {t("近 {win} · ≥ {usd}", { win: winName[win], usd: usdShort(min) })}
        </span>
      </div>
      {/* 按订单的口径标签:间隔读合单引擎的配置(接口带回来的)。 */}
      {current && feed.orderRule ? (
        <div className="feed-rule muted">
          {orderRuleLabel(feed.orderRule.gapSec, t)}
        </div>
      ) : null}
      {error ? (
        <InlineLoadError error={error} onRetry={() => void load()} />
      ) : null}
      {!current ? (
        error ? null : (
          <PanelEmpty>{t("加载中…")}</PanelEmpty>
        )
      ) : items.length === 0 ? (
        <PanelEmpty>
          {watchOnly && watch.size === 0
            ? t("还没有自选市场，所以这里是空的。")
            : watchOnly
              ? t(
                  "最近 {n} 条符合条件的动作里，没有自选市场上的。把时间窗放长、最小金额调低，或者换一个种类。",
                  { n: FEED_WIDE_LIMIT },
                )
              : cat != null
                ? t(
                    "近 {win}这个品类没有符合条件的动作。把时间窗放长、最小金额调低，或者换一个种类、换一个品类。",
                    { win: winName[win] },
                  )
                : t(
                    "近 {win}没有符合条件的动作。把时间窗放长、最小金额调低，或者换一个种类。",
                    { win: winName[win] },
                  )}
        </PanelEmpty>
      ) : (
        <ul className="feed-list" aria-label={t("鲸鱼动作流")}>
          {items.map((i) => (
            <FeedRow
              key={i.key}
              item={i}
              nowSec={nowSec}
              locale={locale}
              open={openOrders.has(i.key)}
              onToggle={toggleOrder}
              t={t}
            />
          ))}
        </ul>
      )}
    </Panel>
  );
}

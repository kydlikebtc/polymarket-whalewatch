"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  DEFAULT_FEED_MIN_USD,
  FEED_KIND_FILTERS,
  FEED_LIMIT,
  FEED_MIN_USD_CHOICES,
  type FeedKind,
  type FeedKindFilter,
} from "../../lib/overviewRules";
import type { FeedItem, WhaleFeed } from "../../lib/whaleFeed";
import { count, priceCents, signedUsdShort, usdShort } from "../format";
import { kindName } from "../holdings/moveCells";
import { useLang } from "../i18n";
import { agoText, type TFn } from "../markets/marketColumns";
import { InlineLoadError, SoundToggle, Tag, WalletLink } from "../ui";
import { useNewRecordChime } from "../useNewRecordChime";
import { useSoundToggle } from "../useSound";
import {
  FEED_SOURCE,
  feedAction,
  feedHref,
  feedTone,
  shortWallet,
  type FeedAction,
} from "./overviewView";
import { Panel, PanelEmpty } from "./Panel";

// 鲸鱼动作流(G20):大单、共识、池内钱包的持仓变动、组合单、拆单过档、大赢家并成一条。
// 它换得比仪表盘别的块快,所以自己拉自己的接口(/api/whale-feed,服务端缓存 15 秒),
// 半分钟一次;标签页在后台时不拉。种类和金额档只是这一栏的筛选,不写进地址栏。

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
  t,
}: {
  item: FeedItem;
  nowSec: number;
  t: TFn;
}) {
  const action = feedAction(item);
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
    <li className="feed-row">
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
        <span className="feed-row__usd">
          {item.kind === "win" ? (
            <span className="up">{signedUsdShort(item.usd)}</span>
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
          <a
            href={href}
            target="_blank"
            rel="noreferrer"
            title={
              item.conditionId ? t("新标签打开市场卡") : t("新标签打开事件页")
            }
          >
            {title}
          </a>
        ) : (
          <span>{title}</span>
        )}
      </div>
      <div className="feed-row__when" title={whenTip}>
        {agoText(item.ts, nowSec, t)}
      </div>
    </li>
  );
}

export function WhaleFeedPanel({ locale }: { locale: string }) {
  const { t } = useLang();
  const [kind, setKind] = useState<FeedKindFilter>("all");
  const [minUsd, setMinUsd] = useState<number>(DEFAULT_FEED_MIN_USD);
  const [feed, setFeed] = useState<WhaleFeed | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { soundOn, toggle } = useSoundToggle();
  // 换了筛选之后,晚到的上一组筛选的响应不要盖掉新的。
  const seq = useRef(0);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    try {
      const res = await fetch(`/api/whale-feed?kind=${kind}&minUsd=${minUsd}`);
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
  }, [kind, minUsd]);

  useEffect(() => {
    void load();
    const id = setInterval(() => {
      if (!document.hidden) void load();
    }, REFRESH_MS);
    return () => clearInterval(id);
  }, [load]);

  // 手上这一份是不是现在这组筛选的(换了筛选、新的还没回来时不是)。
  const current = feed != null && feed.kind === kind && feed.minUsd === minUsd;
  const items = current ? feed.items : [];
  // 同一组筛选里来了没见过的才响;换筛选不响(那是换了一个问法,不是来了新的)。
  useNewRecordChime(
    current ? `${kind}:${minUsd}` : null,
    items.map((i) => i.key),
    soundOn,
  );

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
              "近 24 小时、金额不小于所选那一档的动作，新的在前，最多 {n} 条。金额：大单和组合单是成交额，共识是这批钱包的净买入，持仓变动是变动的金额，拆单累计是留存成本，大赢家是盈利。",
              { n: FEED_LIMIT },
            )}
          </p>
          <p>
            {movesAt
              ? t(
                  "持仓变动每小时比一次，最近比到 {time}；清仓要等下一次确认了才列。",
                  { time: movesAt },
                )
              : t("持仓变动每小时比一次；清仓要等下一次确认了才列。")}
          </p>
          <p>{t("点每一条前面的标签，去那一页看这一类的全部记录。")}</p>
        </>
      }
      note={
        current && (feed.more || movesGap) ? (
          <>
            {feed.more ? (
              <div>
                {t("更早的没有列出来：点每一条前面的标签，去那一页看全。")}
              </div>
            ) : null}
            {movesGap ? <div>{movesGap}</div> : null}
          </>
        ) : undefined
      }
    >
      <div className="feed-filters">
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
        <label className="filter-row">
          <span className="filter-row__label">{t("金额")}</span>
          <select
            className="ds-input dt__select"
            value={minUsd}
            onChange={(e) => setMinUsd(Number(e.target.value))}
          >
            {FEED_MIN_USD_CHOICES.map((v) => (
              <option key={v} value={v}>
                ≥ {usdShort(v)}
              </option>
            ))}
          </select>
        </label>
      </div>
      {error ? (
        <InlineLoadError error={error} onRetry={() => void load()} />
      ) : null}
      {!current ? (
        error ? null : (
          <PanelEmpty>{t("加载中…")}</PanelEmpty>
        )
      ) : items.length === 0 ? (
        <PanelEmpty>
          {t(
            "近 24 小时没有符合这两个条件的动作。把金额档调低，或者换一个种类。",
          )}
        </PanelEmpty>
      ) : (
        <ul className="feed-list" aria-label={t("鲸鱼动作流")}>
          {items.map((i) => (
            <FeedRow key={i.key} item={i} nowSec={nowSec} t={t} />
          ))}
        </ul>
      )}
    </Panel>
  );
}

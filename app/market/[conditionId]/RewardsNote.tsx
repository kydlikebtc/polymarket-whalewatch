"use client";

import Link from "../../Link";
import { useEffect, useState } from "react";
import type { MarketRewardsResponse } from "../../api/market/[conditionId]/rewards/route";
import { count } from "../../format";
import { useLang } from "../../i18n";
import {
  aprText,
  centsText,
  compText,
  dailyUsd,
  isThinBook,
  shareText,
} from "../../rewards/rewardsView";
import { Tag } from "../../ui";

type Reward = NonNullable<MarketRewardsResponse["reward"]>;

// 市场卡的「流动性奖励」（Z4，2026-12-18）。引擎每 30 分钟读一轮 CLOB 的奖励列表，读一次每日奖励前 200 的
// 市场的盘口（lib/rewards.ts、lib/rewardsBooks.ts）；这里打开市场卡就读本地表。这个市场每天的奖励不到 $1（或
// 没有奖励）就什么都不画。写这个市场每天发多少、怎么才计分、上游说竞争有多激烈，以及门槛开着时按盘口估算
// 在中间价上下 1¢ 各挂 $500 每天大概分到多少。开了持仓奖励的市场在标题旁边标出来。
// 只是展示：不进告警、战绩、评分。
export function RewardsNote({ conditionId }: { conditionId: string }) {
  const { lang, t } = useLang();
  const [data, setData] = useState<Reward | null>(null);

  useEffect(() => {
    let alive = true;
    setData(null);
    fetch(`/api/market/${conditionId}/rewards`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j: MarketRewardsResponse | null) => {
        if (alive && j && typeof j === "object" && j.reward) setData(j.reward);
      })
      .catch(() => {
        // 读不到就不显示：这一块只是附注，不挡市场卡
      });
    return () => {
      alive = false;
    };
  }, [conditionId]);

  if (!data) return null;
  const dtLocale = lang === "en" ? "en-US" : "zh-CN";
  const when = (sec: number) =>
    new Date(sec * 1000).toLocaleString(dtLocale, {
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });

  const estimate = (): string => {
    if (data.estimateState === "shown" && data.est) {
      const line = t(
        "估算：在中间价上下 {off} 各挂 ${usd}，按 {time} 的盘口，每天约分到 {daily}（年化 {apr}）。",
        {
          off: centsText(data.estOffsetCents),
          usd: count(data.estSideUsd),
          time: when(data.est.bookAt),
          daily: dailyUsd(data.est.daily),
          apr: aprText(data.est.apr),
        },
      );
      // 中文句号后面不空格，英文要空一格。
      const gap = lang === "en" ? " " : "";
      const parts = [line];
      if (data.est.oneSided) {
        parts.push(t("只有一边够最小份数，按官方规则算三分之一。"));
      }
      parts.push(
        isThinBook(data.est.share)
          ? t(
              "这两张单会占全体计分的 {share}：够条件的挂单很少，别人一进来，估算会掉很多。",
              { share: shareText(data.est.share) },
            )
          : t("这两张单约占全体计分的 {share}。", {
              share: shareText(data.est.share),
            }),
      );
      return parts.join(gap);
    }
    if (data.estimateState === "unread") {
      return t(
        "估算：本站每轮只读每日奖励前 200 的市场的盘口，这个市场现在没有能用的读数。",
      );
    }
    return t(
      "估算暂不显示：用盘口算出的竞争度和官方竞争度对不上，原因写在流动性奖励页的页脚。",
    );
  };

  return (
    <div className="ds-callout" style={{ marginBottom: "var(--s-4)" }}>
      <div
        style={{
          fontWeight: 600,
          color: "var(--ww-text)",
          marginBottom: "var(--s-1)",
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          gap: "var(--s-2)",
        }}
      >
        <span>{t("流动性奖励")}</span>
        {data.holding ? (
          <span
            title={t(
              "这个市场也开了持仓奖励：按持仓市值给年化收益（Polymarket 12-09 起是 5%，会调整）。",
            )}
          >
            <Tag variant="brand">{t("持仓奖励")}</Tag>
          </span>
        ) : null}
        {data.readAt != null ? (
          <span style={{ fontWeight: 400, fontSize: "var(--t-sm)" }}>
            {t("{t} 读的", { t: when(data.readAt) })}
          </span>
        ) : null}
        {data.stale ? (
          <span
            style={{
              fontWeight: 400,
              fontSize: "var(--t-sm)",
              color: "var(--ww-warn)",
            }}
          >
            {t("奖励列表超过 100 分钟没更新")}
          </span>
        ) : null}
      </div>
      <div>
        {t(
          "每天 {usd}，挂单离中间价 {spread} 以内、每张至少 {size} 份才计分；在 {n} 个有奖励的市场里排第 {rank}。",
          {
            usd: dailyUsd(data.rate),
            spread: centsText(data.maxSpread),
            size: count(data.minSize),
            n: count(data.markets),
            rank: count(data.rank),
          },
        )}
      </div>
      <div>
        {data.competitiveness == null
          ? t("官方竞争度：上游没给。")
          : t(
              "官方竞争度 {comp}：数越大，中间价附近够格的挂单越多，越难分到。",
              { comp: compText(data.competitiveness) },
            )}
      </div>
      <div>{estimate()}</div>
      <div
        style={{
          fontSize: "var(--t-sm)",
          color: "var(--ww-text-muted)",
          marginTop: "var(--s-1)",
        }}
      >
        <Link href="/rewards">{t("看全部有奖励的市场")} →</Link>{" "}
        {t(
          "研究读数，不是做市建议：挂单会被成交，价格变动的亏损可能比奖励大得多。",
        )}
      </div>
    </div>
  );
}

import { SiteA } from "../../Link";
import type { Metadata } from "next";
import { TG_CHANNEL_URL } from "../../docs";
import { API_PLAN_LABEL, type ApiPlan } from "../../../lib/apiPlans";
import type { DataPlan } from "../../../lib/dataApiRules";
import { openDb } from "../../../lib/db";
import {
  readDeveloperPricing,
  type PricingAction,
} from "../../../lib/developerPricing";
import { PageHead } from "../../ui";
import { BuyButton, FreeKeyButton } from "../BuyButton";
import { DevNav, devLang, type DevT } from "../shared";
import { langMetadata } from "../../langMeta";

// API 价格页(Y30,T23):五个套餐此刻的值(管理页改的就是这一份),每个套餐一个按钮。按钮规则在
// lib/developerPricing.ts;Business 跟着条款闸 api_business_open(默认关,关着是「联系我们」)。
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return langMetadata({
    title: "API pricing — API 价格",
    description:
      "WhaleWatch API plans: Free, Hobby, Pro, Business and Enterprise — rate limits, data depth, realtime signals, live stream, webhooks and commercial use. 五个 API 套餐的限速、历史深度和能力。",
    alternates: { canonical: "/developers/pricing" },
  });
}

const DEPTH_TEXT: Record<DataPlan, string> = {
  free: "日线，近 7 天",
  paid: "小时线，近 90 天",
  dev: "5 分钟线，全部历史",
};

function money(amountMinor: number, currency: string, decimals: number) {
  const v = amountMinor / 10 ** decimals;
  return `${currency.toUpperCase() === "USD" ? "$" : `${currency.toUpperCase()} `}${v.toLocaleString("en-US", { maximumFractionDigits: decimals })}`;
}

function priceText(t: DevT, p: ApiPlan): string {
  if (p.listPriceUsd == null) return t("面议");
  if (p.listPriceUsd === 0) return t("免费");
  const v = `$${p.listPriceUsd.toLocaleString("en-US")}`;
  return p.priceFrom ? t("{v} 起 / 月", { v }) : t("{v} / 月", { v });
}

function Action({ t, a }: { t: DevT; a: PricingAction }) {
  if (a.kind === "buy") {
    return (
      <>
        <div className="ds-hint">
          {t("{price}，{days} 天", {
            price: money(a.amountMinor, a.currency, a.currencyDecimals),
            days: a.durationDays,
          })}
        </div>
        <BuyButton productId={a.productId} providers={a.providers} />
      </>
    );
  }
  if (a.kind === "free") return <FreeKeyButton />;
  if (a.kind === "contact") {
    return (
      <a className="ds-btn ds-btn--sm" href={TG_CHANNEL_URL} rel="noopener">
        {t("联系我们")}
      </a>
    );
  }
  return <span className="ds-hint">{t("即将开卖")}</span>;
}

export default async function Page() {
  const { t } = await devLang();
  const db = openDb(process.env.DASH_DB ?? "data.sqlite");
  let pricing;
  try {
    pricing = readDeveloperPricing(db);
  } finally {
    db.close();
  }
  // 买不了的付费套餐,给一条现在就能走的路:先领免费的。
  const upgradeLater =
    pricing.freeKeysOpen &&
    pricing.rows.some(
      (r) => (r.id === "hobby" || r.id === "pro") && r.action.kind === "none",
    );
  const yes = t("有");
  const no = "—";
  const rows: [string, (p: ApiPlan) => string][] = [
    [
      t("每分钟次数（所有接口合计）"),
      (p) => p.ratePerMin.toLocaleString("en-US"),
    ],
    [t("数据接口历史深度"), (p) => t(DEPTH_TEXT[p.dataDepth])],
    [t("信号"), (p) => (p.realtimeSignals ? t("实时") : t("延迟 30 分钟"))],
    [
      t("实时流"),
      (p) => (p.stream ? t("{n} 条连接", { n: p.streamConnections }) : no),
    ],
    ["Webhook", (p) => (p.webhook ? yes : no)],
    [t("钱包情报"), (p) => (p.walletIntel ? yes : no)],
    [t("商用"), (p) => (p.commercial ? t("可以") : t("不可以"))],
    [t("署名"), (p) => (p.attribution ? t("要求") : t("不要求"))],
  ];
  return (
    <main className="ds-main dev-page">
      <PageHead
        title={t("API 价格")}
        desc={t(
          "按月计。每把 key 属于一个套餐；限速是这把 key 所有接口合计的每分钟次数。数字是此刻的，以这一页为准。",
        )}
      />
      <DevNav t={t} active="/developers/pricing" />
      <div className="ds-card dev-card">
        <div className="dev-table-wrap">
          <table className="dev-price-table">
            <thead>
              <tr>
                <th />
                {pricing.rows.map((r) => (
                  <th key={r.id}>
                    <div className="dev-plan-name">{API_PLAN_LABEL[r.id]}</div>
                    <div className="dev-plan-price">{priceText(t, r.plan)}</div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map(([label, f]) => (
                <tr key={label}>
                  <th scope="row">{label}</th>
                  {pricing.rows.map((r) => (
                    <td key={r.id}>{f(r.plan)}</td>
                  ))}
                </tr>
              ))}
              <tr>
                <th scope="row" />
                {pricing.rows.map((r) => (
                  <td key={r.id}>
                    <Action t={t} a={r.action} />
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
      </div>
      <div className="ds-card dev-card">
        <ul className="dev-notes">
          {pricing.freeKeysOpen ? (
            <li>
              {t(
                "免费 key：登录后点「领免费 key」，一人一把，不用付款信息。所有免费 key 合起来每分钟 600 次，用满了会回 429，等一下再试。",
              )}
            </li>
          ) : null}
          {upgradeLater ? (
            <li>
              {t(
                "Hobby 和 Pro 即将开卖。可以先领免费 key 把程序接好，以后买了套餐，同一把 key 直接升级，代码不用改。",
              )}
            </li>
          ) : null}
          <li>
            {t(
              "Free 套餐的信号按延迟档给（晚 30 分钟），要实时的接口回 403 并写明要 Hobby。",
            )}
          </li>
          <li>
            {t(
              "商用（把数据放进卖给别人的产品里）要 Business 或 Enterprise；商用条款还在定稿，Business 暂时请联系我们。",
            )}
          </li>
          <li>
            {t(
              "已有的会员 key 不受影响：没有套餐的 key 照旧跟着会员走，没有总限速。",
            )}
          </li>
          <li>
            {t("限速、错误码和字段见完整文档的第 26 节。")}{" "}
            <SiteA href="/api-docs">/api-docs</SiteA>
          </li>
        </ul>
      </div>
    </main>
  );
}

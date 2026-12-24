import Link from "../Link";
import { getApiFreeKeysOpen } from "../../lib/apiPlanStore";
import { openDb } from "../../lib/db";
import { siteBase } from "../../lib/seo";
import { PageHead } from "../ui";
import { DevNav, devLang, EXAMPLES, readRepoFile } from "./shared";

// API 介绍页(Y30,T23):给要接数据的人看的第一页 —— 能拿到什么、三步接上、示例代码、去哪看价格和
// 完整文档。示例代码直接读 docs/examples/(仓库里那一份),不在页面里另抄一份。
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const OFFER: [string, string, string][] = [
  [
    "信号",
    "大单、聪明钱共识、聪明钱发现、策略信号，拉取或 Webhook 推送",
    "/api/signals",
  ],
  [
    "市场",
    "市场卡和子段：持有人、交易前一屏、结算、回放；未平仓量和持仓变动",
    "/api/market-card/{cid}",
  ],
  [
    "钱包",
    "钱包卡和按地址批量的钱包情报：战绩、是否在聪明钱池、标签、跟单结论",
    "/api/wallets/intel",
  ],
  [
    "数据接口",
    "全市场总表、市场和全站历史、品类、鲸鱼排行、每日指数、流动性奖励、永续爆仓，带 CSV",
    "/api/data/*",
  ],
  ["实时流", "大单和鲸鱼动作的 SSE 实时流，断线按事件编号续传", "/api/stream"],
];

export default async function Page() {
  const { t } = await devLang();
  const base = siteBase();
  const db = openDb(process.env.DASH_DB ?? "data.sqlite");
  let freeKeys = false;
  try {
    freeKeys = getApiFreeKeysOpen(db);
  } finally {
    db.close();
  }
  return (
    <main className="ds-main dev-page">
      <PageHead
        title="WhaleWatch API"
        desc={t(
          "Polymarket 的大单、聪明钱、市场和钱包读数：拉取、Webhook 推送和实时流。所有读数都是本站自己算的，口径写在文档里。",
        )}
      />
      <DevNav t={t} active="/developers" />

      <section className="ds-card dev-card">
        <h2>{t("能拿到什么")}</h2>
        <div className="dev-offer">
          {OFFER.map(([name, what, path]) => (
            <div key={name} className="dev-offer__item">
              <h3>{t(name)}</h3>
              <p>{t(what)}</p>
              <code className="doc-code">{path}</code>
            </div>
          ))}
        </div>
        <p className="ds-hint">
          {t(
            "还有给 AI 助手用的 MCP server（npm 包 whalewatch-mcp），读的是同一批接口。",
          )}
        </p>
      </section>

      <section className="ds-card dev-card">
        <h2>{t("三步接上")}</h2>
        <ol className="dev-steps">
          <li>
            {freeKeys
              ? t("登录后领一把免费的 API key，一人一把：")
              : t("选一个套餐，拿到 API key：")}{" "}
            <Link href="/developers/pricing">
              {freeKeys ? t("去领 key、看各档套餐") : t("看价格")}
            </Link>
          </li>
          <li>
            {t(
              "每个请求带上 key（请求头 x-feed-token，或 Authorization: Bearer）：",
            )}
            <pre className="dev-pre">
              <code>{`curl -H "x-feed-token: $WHALEWATCH_KEY" ${base}/api/signals`}</code>
            </pre>
          </li>
          <li>
            {t("字段、口径、限速和错误码都在完整文档里：")}{" "}
            <Link href="/api-docs">/api-docs</Link>
          </li>
        </ol>
        <p className="ds-hint">
          {t(
            "不想先写代码：在试用台选端点、填参数、直接发请求，看返回的 JSON 和同一个请求的 curl、TypeScript、Python 写法。",
          )}{" "}
          <Link href="/developers/playground">{t("打开试用台")}</Link>
        </p>
        <p className="ds-hint">
          {t(
            "超过套餐的每分钟次数回 429，正文里的 retryAfterSec 和响应头 Retry-After 是要等的秒数；套餐不含的能力回 403，正文写明要哪个套餐。",
          )}
        </p>
      </section>

      <section className="ds-card dev-card">
        <h2>{t("示例代码")}</h2>
        <p className="ds-hint">
          {t(
            "TypeScript 用 Node 22 自带的 fetch，Python 只用标准库，都不用装依赖。环境变量 WHALEWATCH_URL 是站点地址，WHALEWATCH_KEY 是你的 key。",
          )}
        </p>
        {EXAMPLES.map(([name, ts, py]) => (
          <details key={ts} className="dev-example">
            <summary>{t(name)}</summary>
            {[ts, py].map((f) => (
              <div key={f}>
                <div className="ds-hint">docs/examples/{f}</div>
                <pre className="dev-pre">
                  <code>
                    {readRepoFile("docs", "examples", f) ?? t("读不到这个文件")}
                  </code>
                </pre>
              </div>
            ))}
          </details>
        ))}
      </section>
    </main>
  );
}

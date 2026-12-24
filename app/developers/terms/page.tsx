import type { Metadata } from "next";
import { PageHead } from "../../ui";
import { DevNav, devLang } from "../shared";
import { langMetadata } from "../../langMeta";

// API 条款(Y30,T23):草稿。顶上一条醒目的说明 —— 站点所有者确认之前不是生效的条款,也不是法律意见。
// Business 套餐的购买按钮跟着开关 api_business_open(默认关),就是在等这一页定稿。
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return langMetadata({
    title: "API terms (draft) — API 条款（草稿）",
    description:
      "Draft terms for the WhaleWatch API: what each plan may do with the data, attribution, commercial use and limits. 草稿，站点所有者确认前不生效。",
    alternates: { canonical: "/developers/terms" },
    robots: { index: false, follow: false },
  });
}

const SECTIONS: [string, string[]][] = [
  [
    "1. 数据是什么",
    [
      "接口给的是本站根据 Polymarket 公开数据算出来的读数（大单、聪明钱、持仓、指数等），口径写在接口文档里。读数可能有错、有延迟、会中断，不构成投资建议。",
      "本站不托管资金、不代下单。",
    ],
  ],
  [
    "2. 每个套餐能做什么",
    [
      "Free、Hobby、Pro：个人和内部使用，可以自己看、自己的程序用、写进不收费的研究和文章。",
      "Business、Enterprise：可以商用，也就是把读数放进卖给别人的产品或服务里。",
      "不论哪个套餐，都不能把接口原样转卖或转发成另一个数据接口。",
    ],
  ],
  [
    "3. 署名",
    [
      "Free、Hobby、Pro 公开展示读数时要写明来源「WhaleWatch」并链接到本站。Business、Enterprise 不要求署名。",
    ],
  ],
  [
    "4. 限速和公平使用",
    [
      "每把 key 有每分钟次数（见价格页），超了回 429。不要用多把 key 绕开限速；发现了会停用这些 key。",
      "会打到上游的接口另有每把 key 的预算，护的是全站共用的上游配额。",
    ],
  ],
  [
    "5. 付款、到期和退款",
    [
      "套餐按购买的天数生效，到期后这把 key 回到没有套餐的状态。全额退款时套餐同时撤销。",
    ],
  ],
  [
    "6. 变更和停用",
    [
      "接口改动写在更新日志里；会破坏已有字段的改动提前在更新日志里说明。",
      "违反这些条款的 key 可以被停用。",
    ],
  ],
];

export default async function Page() {
  const { t } = await devLang();
  return (
    <main className="ds-main dev-page">
      <PageHead title={t("API 条款（草稿）")} />
      <DevNav t={t} active="/developers/terms" />
      <div className="ds-callout ds-callout--warn" role="note">
        <strong>
          {t("这一页是草稿，上线前要由站点所有者确认，不是法律意见。")}
        </strong>{" "}
        {t("确认之前，可商用的 Business 套餐不开放购买。")}
      </div>
      <div className="ds-card dev-card doc-prose">
        {SECTIONS.map(([h, ps]) => (
          <section key={h}>
            <h2>{t(h)}</h2>
            {ps.map((p) => (
              <p key={p}>{t(p)}</p>
            ))}
          </section>
        ))}
      </div>
    </main>
  );
}

"use client";

import { useLang } from "./i18n";

// 页面最上面的一条说明，只在两种部署上出现（下一轮优化 R16，2026-12-24）：
//   - 演示模式（WHALEWATCH_DEMO=1，lib/demo/）：市场、钱包、成交全是虚构的，每一页都写明；
//   - 刚部署的站点的首页：第一天里哪些数字还读不出来、什么时候会有，免得以为是坏了。

export function DemoNotice({ docsUrl }: { docsUrl: string }) {
  const { t } = useLang();
  return (
    <p className="site-notice" role="note">
      <strong>{t("演示数据")}</strong>
      <span>{t("这里的市场、钱包和成交全是虚构的，不联网，也不推送。")}</span>
      <a href={docsUrl} target="_blank" rel="noreferrer">
        {t("怎么换成真实数据")}
      </a>
    </p>
  );
}

export function FirstDayNotice() {
  const { t } = useLang();
  return (
    <p className="site-notice" role="note">
      <strong>{t("这个站点开始记录还不到一天")}</strong>
      <span>
        {t(
          "价格、成交额和大额成交几分钟内就有；24 小时涨跌要等满一天；信号战绩要等市场结算。想先看有数据的样子，在本机运行 npm run demo。",
        )}
      </span>
    </p>
  );
}

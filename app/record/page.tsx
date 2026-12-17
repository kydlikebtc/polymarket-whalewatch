"use client";

import { useEffect, useState } from "react";
import type { RecordFeed, RecordFeedStrategy } from "../../lib/recordFeed";
import { formatRecordLine, recordLineGraded } from "../../lib/signalRecord";
import { strategyEn } from "../../lib/xComposer";
import { useLang } from "../i18n";
import {
  CaveatChip,
  CopyButton,
  LoadError,
  PageHead,
  StatCard,
  Tag,
} from "../ui";
import AlertLayersPanel from "./AlertLayersPanel";
import FollowLivePanel from "./FollowLivePanel";
import LatencyPanel from "./LatencyPanel";
import { RecordCurve } from "./RecordCurve";
import SettlementRadarCard from "./SettlementRadar";
import VerifyBlock from "./VerifyBlock";

// 对外信号批次 3:公开信号战绩页。
// 口径与 /follow 的区别是本页的存在理由:这里只统计**公开发出过**的信号
// (strategy_signals × sent 投递),不是全部纸面历史 —— 拿全量纸面账给发布
// 记录背书,就是社会证明造假的软形态。战绩行文案直接复用 formatRecordLine
// (lib/signalRecord,全站唯一实现;该模块对 db 仅 type-import,client 安全)。

// 概率的裸值(不带 ¢)—— 只用在「进 → 结算」这种变化写法的左半边,
// 单位跟在末位一次:41.2 → 100¢(设计稿 §1 数字格式)。
const centsBare = (p: number | null): string =>
  p == null ? "—" : `${(p * 100).toFixed(1).replace(/\.0$/, "")}`;

const cents = (p: number | null): string =>
  p == null ? "—" : `${centsBare(p)}¢`;

// 负号用真减号 U+2212(与 signed1、设计稿的「−$4,390」一致);ASCII 连字符
// 在正文字体里比加号窄一截,整列右对齐时看得出参差。
const usdSigned = (n: number | null): string => {
  if (n == null) return "—";
  const s = `$${Math.abs(Math.round(n)).toLocaleString("en-US")}`;
  return n > 0 ? `+${s}` : n < 0 ? `−${s}` : s;
};

const signed1 = (n: number): string =>
  `${n >= 0 ? "+" : "−"}${Math.abs(n).toFixed(1)}`;

const timeText = (sec: number, lang: string): string =>
  new Date(sec * 1000).toLocaleString(lang === "en" ? "en-US" : "zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });

const SOURCE_LABEL: Record<string, string> = {
  consensus: "共识",
  heavy: "巨鲸单",
  lopsided: "一边倒分歧",
  resolved: "分歧解除",
  lone_wolf: "独狼",
  early_winner: "早期赢家",
  // 第五批两个新族(与 /manage 推送表 SignalsSection 同名)。本页只列推送过的
  // 档,新档推送关时不会出现;补上是为了开推送那天不回落成英文族名。
  confluence: "信号共振",
  cohort_follow: "同批新钱包",
};

function StrategyCard({ s }: { s: RecordFeedStrategy }) {
  const { t, lang } = useLang();
  const name = lang === "en" ? strategyEn(s.name) : s.name;
  const line = formatRecordLine(name, s.record, lang === "en" ? "en" : "zh");
  // implied vs wins 对比条:市场预期是基准刻度,超出/不足一眼可见。
  const denom = Math.max(s.record.settled, 1);
  const winsPct = Math.min(100, (s.record.wins / denom) * 100);
  const impliedPct = Math.min(100, (s.record.implied / denom) * 100);
  const settled = s.record.settled > 0;
  // 样本闸不在呈现层复算。formatRecordLine(lib/signalRecord,全站唯一实现)
  // 在 settled < MIN_RECORD_SAMPLE 时刻意只返回「N/M 中（样本不足）」——
  // 既不给 excess 也不给 ±2σ 判词,免得没有噪声底的数字被当成结论引用
  // (见该函数 wording rules 第 2、3 条)。这里只读它的结论、不自己定阈值:
  // 它没发判词,这一屏就不许把 excess 裸印成 18px 读数。
  // 「样本不足」只出现在短式那一支,长式必带判词。用 includes 而不是 endsWith:
  // 万一字面量将来变形,includes 的失手方向是「多藏一格」而不是「多给一个数」,
  // 而这一格宁可少说也不能虚报(代价:档位名里若含这四个字会误判成不足)。
  const graded = recordLineGraded(s.name, s.record);
  // 纸面盈亏与超额守同一道闸:样本不足就不给数(裁决 #4 ③)。数据层还会在
  // 「有行缺结算回填盈亏」时自己给 null —— 两道门都过了才印钱。
  const pnl = graded ? s.realizedPnl : null;
  return (
    <section style={{ marginBottom: "var(--s-10)" }}>
      {/* 档位标识行 —— 占设计稿的「筛选条」槽位:20px 区块标题 + 灰底来源
          名称标签,行里只留身份,不留说明。原来右侧挂着「已发布 N 条」,与
          紧邻其下的「已发布」KPI 格是同一个数的第二次印刷,已删。
          层级来自 12px 小标与 1px 分格线,不靠再加大字号。 */}
      <div className="filter-bar">
        <h2
          style={{
            margin: 0,
            fontSize: "var(--t-xl)",
            fontWeight: 600,
            lineHeight: "var(--lh-tight)",
          }}
        >
          {name}
        </h2>
        <Tag>
          {SOURCE_LABEL[s.source] ? t(SOURCE_LABEL[s.source]) : s.source}
        </Tag>
      </div>

      {/* 显著性判词 —— 统计声明放在数据前面,不放脚注(readme §1 口径先行)。
          「样本不足」/「仍在运气范围内」/「已超运气范围」这三句判词全站只有
          formatRecordLine 产出,是对下面整排 KPI 的定性;它排在读数之后就成了
          脚注,读者会先记住 18px 的百分数再决定要不要读它。 */}
      <div className="ds-callout" style={{ marginBottom: "var(--s-4)" }}>
        {line ?? t("尚无结算样本 —— 胜率与超额要等第一条结算判定落地。")}
      </div>

      {/* KPI 分格卡 —— 已发布 / 已结算 / 命中率(含市场预期基准线)/ 纸面盈亏。
          前两格只给数不给副行(设计稿 06 就是这样):原来的两条副行,「含未结算」
          进了值的 title,「平局不进分母」已由页首口径条 ② 统一说一次。 */}
      <section className="kpi">
        <StatCard label={t("已发布")}>
          <div
            className="kpi-value"
            title={t("经信号通道公开发出的信号条数,含尚未结算的")}
          >
            {s.pushedCount.toLocaleString("en-US")}
          </div>
        </StatCard>
        <StatCard label={t("已结算")}>
          <div
            className="kpi-value"
            title={t("近 30 天内有胜负判定的已发布信号;盈亏 $0 的平局不进分母")}
          >
            {s.record.settled.toLocaleString("en-US")}
          </div>
        </StatCard>
        <StatCard
          label={
            settled
              ? t("命中率 · 命中 {wins} vs 市场预期 {implied}", {
                  wins: s.record.wins,
                  implied: s.record.implied.toFixed(1),
                })
              : t("命中率")
          }
        >
          {/* 蓝色强调只给「读得动的读数」—— 样本不足时同一个百分数不过是
              原始计数的另一种写法(formatRecordLine 允许照实报计数,但不许
              把它打扮成结论),所以退回中性色 + 琥珀「样本不足」徽章。 */}
          <div
            className="kpi-value"
            title={t(
              "入场价本身就是市场给的概率,跑赢它才是本事 —— 所以命中数旁必印市场同价位预期;基准% = 市场预期命中数 ÷ 已结算数",
            )}
            style={graded ? { color: "var(--ww-link)" } : undefined}
          >
            {settled ? (
              <>
                {winsPct.toFixed(1)}%{" "}
                <span
                  style={{
                    fontSize: "var(--t-base)",
                    color: "var(--ww-text-muted)",
                  }}
                >
                  {t("基准 {pct}%", { pct: impliedPct.toFixed(1) })}
                </span>
              </>
            ) : (
              <span className="faint">—</span>
            )}
          </div>
          {settled && !graded ? (
            <div style={{ marginTop: "var(--s-2)" }}>
              <Tag variant="warn">
                {t("样本不足 · {n} 仓", { n: s.record.settled })}
              </Tag>
            </div>
          ) : null}
          {settled ? (
            <>
              <div
                title={t("命中 {wins} · 市场同价位预期 {implied}", {
                  wins: s.record.wins,
                  implied: s.record.implied.toFixed(1),
                })}
                style={{
                  position: "relative",
                  marginTop: "var(--s-2)",
                  height: 6,
                  borderRadius: "var(--r-pill)",
                  background: "var(--ww-border)",
                }}
              >
                <span
                  style={{
                    position: "absolute",
                    left: 0,
                    top: 0,
                    bottom: 0,
                    width: `${winsPct}%`,
                    minWidth: 2,
                    borderRadius: "var(--r-pill)",
                    background: "var(--ww-link)",
                  }}
                />
                <span
                  style={{
                    position: "absolute",
                    left: `${impliedPct}%`,
                    top: -3,
                    bottom: -3,
                    width: 2,
                    background: "var(--ww-text)",
                  }}
                />
              </div>
              <div className="kpi-sub">{t("黑线 = 市场预期基准")}</div>
            </>
          ) : (
            <div className="kpi-sub">{t("尚无结算样本")}</div>
          )}
        </StatCard>
        {/* 裁决 #4:第 4 格按设计稿 06 改成「纸面盈亏」,原来的超额读数降为
            副行。两个数守同一道样本闸 —— 一个没过闸的 +$18,420 正是社会
            证明造假的标准形状,而这页存在的理由恰恰是不做那件事。
            没过闸时值走「—」(判不了,不是零),成因由副行给。 */}
        <StatCard label={t("纸面盈亏")}>
          <div
            className="kpi-value"
            title={t(
              "已结算信号的模拟跟单盈亏合计,不含真实执行成本;任一行缺结算回填盈亏则整格不给数",
            )}
            style={
              pnl == null
                ? undefined
                : pnl > 0
                  ? { color: "var(--ww-up)" }
                  : pnl < 0
                    ? { color: "var(--ww-down)" }
                    : undefined
            }
          >
            {pnl == null ? <span className="faint">—</span> : usdSigned(pnl)}
          </div>
          <div
            className="kpi-sub"
            title={t(
              "超额 = 命中 − 市场同价位预期;1σ 是效率市场零假设下的运气尺度,±2σ 判词见本档上方的声明行",
            )}
          >
            {graded
              ? `${t("超额 {x}", { x: signed1(s.record.excess) })} · ${
                  s.record.sd > 0
                    ? `1σ ${s.record.sd.toFixed(1)}`
                    : t("1σ 算不出")
                }`
              : settled
                ? t("样本不足 · {n} 仓", { n: s.record.settled })
                : t("尚无结算样本")}
          </div>
        </StatCard>
      </section>

      {/* 主表卡 —— 卡内标题条 → 判定徽章表 → 灰色说明条 */}
      <div className="ds-table-wrap" style={{ marginTop: "var(--s-4)" }}>
        <div className="card-bar">
          <span className="ds-label">{t("已结算明细")}</span>
          {/* 「平局不入分母」原来挂在这条的右端,与页首口径条 ②、以及行内的
              「平局 · 不入分母」徽章是同一句话的第三次印刷,已删。 */}
          <span className="ds-hint">
            {t("最近 {n} 条", { n: s.settledRecent.length })}
          </span>
        </div>
        {s.settledRecent.length > 0 ? (
          <table className="ds-table">
            <thead>
              <tr>
                {/* 有口径的列头把口径写在自己的 title 里(设计系统 §6),
                    不再往表下堆段落。 */}
                <th>{t("市场 / 结果")}</th>
                <th
                  className="is-right"
                  title={t(
                    "进 = 信号发出时的成交价,结算 = 结算回填价(单位 ¢);老仓没有形成价、或结算价未回填时印「—」",
                  )}
                >
                  {t("进 → 结算")}
                </th>
                <th
                  title={t(
                    "命中 / 未中按结算价与开仓侧判定;盈亏 $0 的平局不入分母",
                  )}
                >
                  {t("判定")}
                </th>
                <th
                  className="is-right"
                  title={t(
                    "模拟跟单盈亏,不含真实执行成本;缺结算回填盈亏的行印「—」",
                  )}
                >
                  {t("纸面盈亏")}
                </th>
                <th className="is-right">{t("结算时间")}</th>
              </tr>
            </thead>
            <tbody>
              {s.settledRecent.map((r) => (
                <tr key={r.id}>
                  <td className="cell-wrap">
                    <span style={{ display: "block" }}>{r.title}</span>
                    <span
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: "var(--s-2)",
                        marginTop: "var(--s-1)",
                      }}
                    >
                      <Tag>{r.outcome}</Tag>
                    </span>
                  </td>
                  <td className="is-right" data-label={t("进 → 结算")}>
                    {centsBare(r.entryPrice)} → {cents(r.exitPrice)}
                  </td>
                  <td data-label={t("判定")}>
                    {r.won === true ? (
                      <Tag variant="up">✅ {t("命中")}</Tag>
                    ) : r.won === false ? (
                      <Tag variant="down">❌ {t("未中")}</Tag>
                    ) : (
                      <Tag>{t("平局 · 不入分母")}</Tag>
                    )}
                  </td>
                  <td
                    className="is-right"
                    data-label={t("纸面盈亏")}
                    style={
                      r.realizedPnl == null
                        ? { color: "var(--ww-text-faint)" }
                        : r.realizedPnl > 0
                          ? { color: "var(--ww-up)" }
                          : r.realizedPnl < 0
                            ? { color: "var(--ww-down)" }
                            : undefined
                    }
                  >
                    {usdSigned(r.realizedPnl)}
                  </td>
                  <td className="is-right muted" data-label={t("结算时间")}>
                    {timeText(r.settledAt, lang)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <div className="ds-empty" style={{ border: 0, borderRadius: 0 }}>
            {/* 空态给内容也给出路 —— 一行说完:是什么状态、去哪儿看 */}
            <div>
              {t("尚无结算样本 —— 结算回填后此表开始记账;全量纸面履历见")}{" "}
              <a href="/follow">{t("策略中心")}</a>
              {t("。")}
            </div>
          </div>
        )}
        {/* 读表前必看的唯一一条:「—」的成因。三种成因用最短句式列全,
            不写成一段;其余口径已进各列表头的 title。 */}
        {s.settledRecent.length > 0 && (
          <div className="note-strip">
            {t(
              "表内「—」是判不了,不是零:老仓无成交价 / 结算价未回填 / 盈亏未回填,三者都不计命中也不计未中。",
            )}
          </div>
        )}
      </div>
    </section>
  );
}

export default function RecordPage() {
  const { t } = useLang();
  const [feed, setFeed] = useState<RecordFeed | null>(null);
  const [error, setError] = useState<string | null>(null);
  // 嵌入代码要绝对地址,SSR 阶段没有 window —— 挂载后再补,避免水合错位。
  const [origin, setOrigin] = useState("");
  useEffect(() => setOrigin(window.location.origin), []);
  const embedSnippet = `<iframe src="${origin}/embed/record" width="440" height="340" style="border:0" loading="lazy" title="WhaleWatch record"></iframe>`;
  useEffect(() => {
    fetch("/api/record")
      .then((r) => r.json())
      .then((j) => {
        if (j.error) setError(String(j.error));
        setFeed(j as RecordFeed);
      })
      .catch((e) => setError(String(e)));
  }, []);

  return (
    <main className="ds-main">
      {/* 页头 —— 一句话说清「这页是什么」:与 /follow 的分家是本页的存在
          理由,少这句就会把发布记录当成全量纸面账读。
          口径三声明是「不读就会把数字读错」的三句(不是真钱 / 分母怎么数 /
          不可相加)。2026-10-30 起三句的要点常驻在标题旁的口径标签上(战绩
          数字不脱离测量条件出现),全文点开看;原来是一条常驻琥珀框 + 一颗
          跳到它的锚点钮,琥珀从此只留给运行时的真异常。 */}
      <PageHead
        title={t("公开信号战绩")}
        aside={
          <CaveatChip
            label={t("纸面 · 只计已结算 · 不可跨档相加")}
            heading={t("口径三声明")}
          >
            <ol style={{ margin: 0, paddingLeft: "1.2em" }}>
              <li>{t("纸面:入场与盈亏是模拟跟单数字,不含真实执行成本;")}</li>
              <li>{t("分母:只含已结算信号,盈亏 $0 的平局不入;")}</li>
              <li>
                {t("各档独立:同一市场常被多档重叠开仓,战绩不可跨档相加。")}
              </li>
            </ol>
            <p style={{ marginTop: "var(--s-2)" }}>
              {t("研究用途 · 非投资建议 · 只读非托管。")}
            </p>
          </CaveatChip>
        }
        desc={t(
          "只统计经信号通道公开发出过的买入信号 —— 全量纸面履历见策略中心。",
        )}
      />

      {error && (
        <div style={{ marginBottom: "var(--s-4)" }}>
          <LoadError error={error} />
        </div>
      )}
      {!feed && !error && <div className="ds-empty">{t("加载中…")}</div>}
      {feed && feed.strategies.length === 0 && (
        <div className="ds-empty">
          <div>
            {t("尚无公开发布的信号 —— 台账静默积累中;全量纸面履历见")}{" "}
            <a href="/follow">{t("策略中心")}</a>
            {t("。")}
          </div>
        </div>
      )}
      {/* 战绩曲线(图表化 V28):各档累计等额纸面盈亏和挑中那一档的每月命中率。自己单独取数,
          失败只影响这一块。 */}
      {feed && feed.strategies.length > 0 && <RecordCurve />}
      {feed?.strategies.map((s) => (
        <StrategyCard key={s.id} s={s} />
      ))}

      {/* 大额提醒战绩 · 三层并排(拆单聚合 S23):提醒的战绩,不是策略信号;不管上面「尚无公开发布的
          信号」的空态,有提醒就显示。自己单独取数,失败只影响这一块。 */}
      {(feed != null || error != null) && <AlertLayersPanel />}

      {/* 看到消息时跟单(拆单聚合 S26):按合单推送首发时读到的卖一价买入的命中率和回报。也不管上面的
          空态,合单推送没开过时只写一句话。自己单独取数,失败只影响这一块。 */}
      {(feed != null || error != null) && <FollowLivePanel />}
      {(feed != null || error != null) && <LatencyPanel />}

      {/* 结算雷达 —— 战绩只算已结算的,这张卡交代还没结算的那些走到了哪一步。
          自己单独取数(要打上游),失败只影响这一张卡。 */}
      {feed && feed.strategies.length > 0 && <SettlementRadarCard />}

      {feed?.digest.day && (
        <div
          className="ds-card"
          style={{ marginTop: "var(--s-5)", overflow: "hidden" }}
        >
          <div className="card-bar">
            <span
              className="ds-label"
              title={t(
                "链式 sha256:每条摘要都把前一日链尾算进去,消息带 Telegram 官方时间戳、不可编辑;任何人可按 CSV 明细逐条复算",
              )}
            >
              {t("存证链")}
            </span>
            <span>{t("最近存证 {day}", { day: feed.digest.day })}</span>
            {/* 链尾框 —— 沉底 #f1f3f5 的短哈希槽(--ww-surface-sunken 就是
                为它留的)。字体继承正文:这套皮里等宽只出现在代码面板。 */}
            <span
              className="ds-hint"
              style={{
                marginLeft: "auto",
                display: "inline-flex",
                alignItems: "center",
                gap: "var(--s-1)",
              }}
            >
              {t("链尾")}
              <code
                style={{
                  fontFamily: "inherit",
                  fontSize: "var(--t-base)",
                  color: "var(--ww-text)",
                  background: "var(--ww-surface-sunken)",
                  padding: "2px 6px",
                  borderRadius: "var(--r-sm)",
                }}
              >
                {feed.digest.tail?.slice(0, 16)}…
              </code>
            </span>
          </div>
          {/* 「消息不可编辑、可逐条复算」这些实现细节移进了 🔏 的 title;
              这里只留一句读者据以判断可信度的:改一条,摘要必变。 */}
          <div className="note-strip">
            {t(
              "每 UTC 日向公开 TG 频道发布昨日已发布信号的摘要 —— 事后删改任何一条,摘要必变。摘要在 06:00 UTC 结算,此时昨日的投递补发窗口已关闭,成员集不会再变。",
            )}
          </div>
        </div>
      )}

      {/* 复算入口紧跟存证卡:一句「可以验证」的旁边就该是那个按钮,
          否则它仍然只是一句话。 */}
      <VerifyBlock digests={feed?.digests ?? []} />

      <div
        className="ds-card"
        style={{ marginTop: "var(--s-4)", overflow: "hidden" }}
      >
        <div className="card-bar">
          <span
            className="ds-label"
            title={t("CSV 是便利导出,不是存证载体 —— 防篡改校验走上方存证链")}
          >
            {t("数据出口")}
          </span>
          <a className="ds-btn ds-btn--sm" href="/api/dataset/record.csv">
            {t("下载全量 CSV 数据集")}
          </a>
          <span className="ds-hint" style={{ marginLeft: "auto" }}>
            {t("CC BY 4.0 · 署名 whalewatch.wired.fund")}
          </span>
        </div>
        {/* 「CSV 不是存证载体」是防误用,不是防误读 —— 已进 📦 的 title。
            留下来的是唯一会改变读数的那句:导出含未结算行。 */}
        <div className="note-strip">
          {t("已发布信号逐行台账,含未结算行 —— 分母诚实。")}
        </div>
      </div>

      {origin && (
        <details
          className="ds-card"
          style={{
            marginTop: "var(--s-4)",
            padding: "var(--s-3) var(--s-4)",
          }}
        >
          <summary style={{ cursor: "pointer", fontSize: "var(--t-md)" }}>
            {t("嵌入此战绩卡")}
          </summary>
          <div className="embed-snippet">
            <code>{embedSnippet}</code>
            <CopyButton text={embedSnippet} />
          </div>
          <div className="ds-hint">
            {t("60 秒缓存 · 无脚本 · 自带署名回链 · 加 ?theme=dark 得深色版")}
          </div>
        </details>
      )}
    </main>
  );
}

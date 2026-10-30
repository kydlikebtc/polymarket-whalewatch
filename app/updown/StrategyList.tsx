"use client";

import { useLang } from "../i18n";
import { Tag } from "../ui";
import { fmtPct, fmtSignedUsd, fmtUsd, toneOf } from "./format";
import { reversalTooltip, type StrategyRow } from "./strategyRows";

/**
 * 策略标签,列表 / 卡片 / 详情弹窗标题同一套。身份标签(对照组)在前、状态标签在后,
 * 同策略中心「反向对照」先于「领先 / 样本不足」、「已停用」随后的顺序。领先与样本不足互斥(领先只在
 * n ≥ 10 里评),样本不足与等待首轮互斥(n > 0 才算样本不足),领先与已停用、未露出都互斥(都不参选)。
 * 已停用 = 运营在 /manage 单独关掉了这条策略:词条与颜色都同策略中心(琥珀 warn —— 运行状态,不是名称)。
 * 未露出 = 运营设为不对公众露出:只在管理预览里出现(匿名响应里这条策略整条不存在),灰色默认样式。
 */
export function StrategyTags({
  row,
  omitEmpty = false,
}: {
  row: StrategyRow;
  // 全部策略都还没结算时(见 StrategyList 的 condensed),「等待首轮」已由表上方的
  // 说明块统一说过,不再每行挂一遍。
  omitEmpty?: boolean;
}) {
  const { t } = useLang();
  return (
    <>
      {row.control ? <Tag>{t("对照组")}</Tag> : null}
      {row.leading ? <Tag variant="brand">{t("领先")}</Tag> : null}
      {row.lowSample ? (
        <Tag variant="warn">{t("样本不足 · {n} 轮", { n: row.n })}</Tag>
      ) : null}
      {row.empty && !omitEmpty ? <Tag>{t("等待首轮")}</Tag> : null}
      {row.disabled ? <Tag variant="warn">{t("已停用")}</Tag> : null}
      {row.hidden ? <Tag>{t("未露出")}</Tag> : null}
    </>
  );
}

/**
 * 列表视图(默认):一组(同一周期)一张表,一条策略一行。与策略中心列表同一套约定 ——
 * 不提供点列头排序(小样本下按净盈亏排序会让运气好的格窜到第一);每个 td 带
 * data-label,窄屏按 globals.css 的约定折成「标签 · 值」卡片行。
 */
export function StrategyList({
  rows,
  onOpen,
  condensed = false,
}: {
  rows: StrategyRow[];
  onOpen: (key: string) => void;
  // 全部策略都还没有一轮结算(2026-10-30 UI 评审):只留「策略 / 已结算·剔除 / 详情」
  // 三列,五个战绩列的「—」与每行的「等待首轮」由页面上方的说明块(StateBlock)
  // 一处说清。只要有一条策略结算过一轮,就回到完整对比表。
  condensed?: boolean;
}) {
  const { t } = useLang();
  if (condensed) {
    return (
      <div className="ds-table-wrap">
        <table className="ds-table">
          <thead>
            <tr>
              <th>{t("策略")}</th>
              <th className="is-right">{t("已结算 / 剔除")}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.key}>
                <td data-label={t("策略")}>
                  <StrategyName row={row} omitEmpty />
                </td>
                <td className="is-right" data-label={t("已结算 / 剔除")}>
                  {row.n} / {row.nVoid}
                </td>
                <td className="is-right" data-label={t("操作")}>
                  <button
                    type="button"
                    className="ds-linkbtn"
                    onClick={() => onOpen(row.key)}
                  >
                    {t("详情")}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }
  return (
    <div className="ds-table-wrap">
      <table className="ds-table">
        <thead>
          <tr>
            <th>{t("策略")}</th>
            <th className="is-right">{t("净盈亏")}</th>
            <th className="is-right">{t("反转率")}</th>
            <th className="is-right">{t("触发率")}</th>
            <th className="is-right">{t("平均每轮")}</th>
            <th className="is-right">{t("平均滑点")}</th>
            <th className="is-right">{t("已结算 / 剔除")}</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <StrategyListRow key={row.key} row={row} onOpen={onOpen} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

// 策略格:币种 + 周期 + 标签。完整表与窄表共用。
function StrategyName({
  row,
  omitEmpty = false,
}: {
  row: StrategyRow;
  omitEmpty?: boolean;
}) {
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: "var(--s-2)",
        flexWrap: "wrap",
      }}
    >
      <span style={{ fontWeight: 600 }}>{row.coin.toUpperCase()}</span>
      <Tag>{row.duration}</Tag>
      <StrategyTags row={row} omitEmpty={omitEmpty} />
    </span>
  );
}

function StrategyListRow({
  row,
  onOpen,
}: {
  row: StrategyRow;
  onOpen: (key: string) => void;
}) {
  const { t } = useLang();
  // 还没有一轮结算:五个战绩列各给「—」(判不了,不是 0),成因由「等待首轮」标签承担,
  // 整行降一档(同策略中心空档行)。「已结算 / 剔除」是运行状态,照常显示真实数字。
  const s = row.empty ? null : row.stats;
  const dash = <span className="muted">—</span>;
  return (
    <tr className={row.empty ? "muted" : undefined}>
      <td data-label={t("策略")}>
        <StrategyName row={row} />
      </td>
      <td className="is-right" data-label={t("净盈亏")}>
        {s ? (
          <span className={toneOf(s.pnlNet)}>{fmtSignedUsd(s.pnlNet)}</span>
        ) : (
          dash
        )}
      </td>
      {/* 反转率一格一行:百分数 + 括号里的触发轮数(反转率的分母,不是已结算轮数),
          样本不足(按已结算轮数判)前加 ⚠;「触发 n 轮中反转 r · 95%CI」挤不进一行,放
          title。同策略中心胜率格的写法。 */}
      <td
        className="is-right"
        data-label={t("反转率")}
        title={s ? (reversalTooltip(s, t) ?? undefined) : undefined}
      >
        {s && s.reversalRate != null ? (
          // 包一层:窄屏 td 是 space-between 的 flex,文字与括号分成两个子项会被拉到两头。
          <span>
            {fmtPct(s.reversalRate)}{" "}
            <span className="muted">
              ({row.lowSample ? `⚠ ${s.nTrigger}` : s.nTrigger})
            </span>
          </span>
        ) : (
          dash
        )}
      </td>
      <td className="is-right" data-label={t("触发率")}>
        {s ? fmtPct(s.triggerRate) : dash}
      </td>
      <td className="is-right" data-label={t("平均每轮")}>
        {s && s.avgPnl != null ? (
          <span className={toneOf(s.avgPnl)}>{fmtSignedUsd(s.avgPnl)}</span>
        ) : (
          dash
        )}
      </td>
      <td className="is-right" data-label={t("平均滑点")}>
        {s && s.avgSlippage != null ? fmtUsd(s.avgSlippage, 3) : dash}
      </td>
      <td className="is-right" data-label={t("已结算 / 剔除")}>
        {row.n} / {row.nVoid}
      </td>
      <td className="is-right" data-label={t("操作")}>
        {/* 行尾「详情」与策略中心同一个 .ds-linkbtn(2026-10-30 起):蓝字入口,
            不是每行一颗描边钮 —— 一列按钮墙会把表的轻重打乱。 */}
        <button
          type="button"
          className="ds-linkbtn"
          onClick={() => onOpen(row.key)}
        >
          {t("详情")}
        </button>
      </td>
    </tr>
  );
}

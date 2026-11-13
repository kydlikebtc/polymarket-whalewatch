// 市场卡 01 复盘的告警标记编码(从 MarketCardClient.tsx 拆出来,价格曲线和 K 线(V8)共用)。

// 标记点编码 —— 四类信号的分类编码(不是状态)。一律走 --ww-* 令牌,不写死点值:
// 令牌一调,曲线上的点跟着走(全站其余 SVG 图表都是这么写的)。
// 绿/红这里一个都不用:同一屏内绿=买/涨、红=卖/跌(07 告警史的方向列就是),
// 画在价格曲线上的绿点红点会被直接读成「这里涨了/跌了」。改成三色 + 半径:
//   灰 = 大单(中性)· 琥珀 = 同批新钱包(需留神的口径,与表内 🆕 徽章同色)
//   蓝 = 聪明钱系,共识是「多个聪明钱同向」→ 同色更大的点(半径承担第四类)
//   紫 = 拆单累计过档(只在 K 线上标,系列色第三个;不是告警表里的一类)
export const MARKER_COLOR: Record<string, string> = {
  large: "var(--ww-text-muted)",
  smart: "var(--ww-link)",
  consensus: "var(--ww-link)",
  cohort: "var(--ww-warn)",
  accum: "var(--ww-series-3)",
};
// 半径是编码的一部分,图例的色点直径必须跟着走(2r),否则图上的大点在图例里
// 找不到对应项 —— 那正是这次改色要修的「颜色无从解码」。
export const MARKER_RADIUS: Record<string, number> = {
  large: 4,
  smart: 4,
  consensus: 5.5,
  cohort: 4,
  accum: 4,
};
export const MARKER_FALLBACK = "var(--ww-text-faint)";
export const MARKER_RADIUS_FALLBACK = 4;

// 卡底图例的一枚:色点 + 类型名。名字不带 emoji —— 正文句子里不放 emoji
// (readme §1),这里要的是「这个颜色是哪一类」,emoji 帮不上忙。
export function MarkerKey({ type, label }: { type: string; label: string }) {
  const d = (MARKER_RADIUS[type] ?? MARKER_RADIUS_FALLBACK) * 2;
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: "var(--s-1)",
      }}
    >
      <span
        aria-hidden
        style={{
          width: d,
          height: d,
          borderRadius: 99,
          flex: "0 0 auto",
          background: MARKER_COLOR[type] ?? MARKER_FALLBACK,
        }}
      />
      {label}
    </span>
  );
}

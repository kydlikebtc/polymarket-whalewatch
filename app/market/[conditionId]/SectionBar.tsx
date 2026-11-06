// 市场卡各段共用的标题条(从 MarketCardClient.tsx 拆出来,04 段也要用)。

// 卡内标题条 —— 「段号 段名」（14/600 主文字色，段号与段名同级）+ 口径后缀
// （14/400 muted，带「·」前导）。各段共用一个,编号沿用设计稿「五段式信号卡」
// 的骨架(2026-11-03 加了 03 持仓透视,11-04 加了 04 未平仓量走势,11-06 加了 08 组合单,成了八段):
// 读者数得清自己看到第几段。设计稿 12 第 77/85/91/96 行是一整串 600
// 的「02 聪明钱留存敞口」,只有口径后缀嵌套成 400 muted —— 段号不压暗,压暗
// 会把一个标题读成「灰 02」+「黑 段名」两级。
// 口径不并进段名:段名是这一段叫什么,口径是它按什么口径算,两件事在设计稿里
// 就是 600 与 400 两个字重(层级不靠字号跳档)。
// 段名不带 emoji —— emoji 只收在灰底名称标签 / KPI 图标位 / 12px 小标前缀
// 三处(readme §1),14px 标题条不在其中;这五段的 emoji 在落地页的 KPI 图标位。
export function SectionBar({
  n,
  title,
  note,
}: {
  n: string;
  title: string;
  note?: string;
}) {
  // 手机宽度下口径后缀单起一行、不带「·」(globals.css .section-bar):
  // 挤不下时它会整段折下去,行首留一个孤儿分隔符。
  return (
    <div className="card-bar section-bar" style={{ gap: "var(--s-2)" }}>
      <span style={{ fontWeight: 600 }}>
        {n} {title}
      </span>
      {note ? (
        <span className="muted section-bar__note">
          <span className="section-bar__dot">· </span>
          {note}
        </span>
      ) : null}
    </div>
  );
}

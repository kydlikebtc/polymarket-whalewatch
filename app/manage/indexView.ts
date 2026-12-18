// 「指数」卡的格子文字（Y27，T16）。纯函数，测试在 indexView.test.ts。值怎么写和指数页共用一份
// （app/indices/indexView.ts）。
export { indexValueText, type IndexValueStyle } from "../indices/indexView";

/** 「定稿到哪天」那一格：游标在最晚能定稿的那天就写「最新」，落后几天写几天，没开始写「还没开始」。 */
export function indexCursorText(
  cursor: string | null,
  lastFreezable: string,
): string {
  if (cursor == null) return "还没开始（等数据）";
  if (cursor >= lastFreezable) return `${cursor}（最新）`;
  const behind = Math.round(
    (Date.parse(`${lastFreezable}T00:00:00Z`) -
      Date.parse(`${cursor}T00:00:00Z`)) /
      86_400_000,
  );
  return `${cursor}（还差 ${behind} 天）`;
}

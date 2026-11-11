"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { cutGroups, groupedTreemapLayout } from "./groupedTreemapLayout";
import { TreemapCell, type TreemapItem } from "./Treemap";

// 分组的方块树图(热力图页 /heatmap 的市场热力图):一组一个品类(选了品类就是一个二级
// 品类),组里一块一个市场。摆法在 ./groupedTreemapLayout(纯函数,有测试),块的样子和
// 首页那张(./Treemap)是同一个 TreemapCell。
//
// 画几块看地方有多大(maxItems):手机上一百多块挤在一起,大多数只剩一道颜色。量出大小
// 之后把画了几块告诉页面(onShown),页面写进卡底那一条。
//
// 组的标题条够大才有(写着组名和这一组的合计);点了做什么由页面给(热力图页是「只看这个
// 品类」)。没有标题条的小组,组名在每一块的悬停说明里。

export interface TreemapGroup {
  key: string;
  /** 标题条上的名字(已经过 t())。 */
  label: string;
  /** 标题条右边的数(已经格式化好)。 */
  sub: string;
  /** 点标题条做什么;没有就只是一行字。 */
  onPick?: () => void;
  /** 标题条的悬停说明(已经过 t())。 */
  pickTitle?: string;
  items: TreemapItem[];
}

const LAYOUT = { header: 20, gap: 1, minHeaderW: 72, minHeaderH: 52 };

export function GroupedTreemap({
  groups,
  ariaLabel,
  maxItems,
  onShown,
}: {
  groups: readonly TreemapGroup[];
  /** 给读屏的图名(已经过 t())。 */
  ariaLabel: string;
  /** 这么大的地方最多画几块。 */
  maxItems: (w: number, h: number) => number;
  onShown?: (n: number) => void;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [box, setBox] = useState<{ w: number; h: number } | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = (): void => {
      const w = Math.round(el.clientWidth);
      const h = Math.round(el.clientHeight);
      setBox((prev) =>
        prev && prev.w === w && prev.h === h ? prev : { w, h },
      );
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const cut = useMemo(
    () => (box ? cutGroups(groups, maxItems(box.w, box.h)) : []),
    [groups, box, maxItems],
  );
  const shown = cut.reduce((a, g) => a + g.items.length, 0);
  useEffect(() => {
    if (box) onShown?.(shown);
  }, [box, shown, onShown]);

  const layout = box
    ? groupedTreemapLayout(
        cut.map((g) => g.items.map((i) => i.value)),
        box.w,
        box.h,
        LAYOUT,
      )
    : { groups: [], items: [] };

  return (
    <div ref={ref} className="heat heat--grouped" role="list" aria-label={ariaLabel}>
      {layout.groups.map((gr) => {
        const g = cut[gr.index];
        const style: CSSProperties = {
          left: gr.x,
          top: gr.y,
          width: gr.w,
          height: gr.h,
        };
        return (
          <div
            key={g.key}
            role="listitem"
            className="heat__group"
            aria-label={g.label}
            style={style}
          >
            {gr.header ? (
              g.onPick ? (
                <button
                  type="button"
                  className="heat__group-head"
                  title={g.pickTitle}
                  onClick={g.onPick}
                >
                  <span className="heat__group-name">{g.label}</span>
                  <span className="heat__group-sub">{g.sub}</span>
                </button>
              ) : (
                <div className="heat__group-head" title={g.pickTitle}>
                  <span className="heat__group-name">{g.label}</span>
                  <span className="heat__group-sub">{g.sub}</span>
                </div>
              )
            ) : null}
            <div role="list" aria-label={g.label}>
              {layout.items
                .filter((it) => it.group === gr.index)
                .map((it) => {
                  const item = g.items[it.index];
                  return (
                    <TreemapCell
                      key={item.key}
                      item={item}
                      rect={{
                        x: it.x - gr.x,
                        y: it.y - gr.y,
                        w: it.w,
                        h: it.h,
                      }}
                    />
                  );
                })}
            </div>
          </div>
        );
      })}
    </div>
  );
}

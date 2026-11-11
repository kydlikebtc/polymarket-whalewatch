"use client";

import { usePathname } from "next/navigation";
import { PageSkeleton } from "../PageSkeleton";

// 品类看板的两页都是宽页面:骨架也用宽的,免得顶栏和页面先窄后宽地跳一下。品类表那一页
// 没有全局筛选条(数都是固定口径),品类页有,指标条是六格。
export default function Loading() {
  const index = usePathname() === "/category";
  return index ? (
    <PageSkeleton wide filterBar={false} />
  ) : (
    <PageSkeleton wide kpi={6} />
  );
}

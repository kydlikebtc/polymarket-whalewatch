import { PageSkeleton } from "../PageSkeleton";

// 指标条、一张走势图、两张小表和一张宽表:骨架也用宽的,免得顶栏和页面先窄后宽地跳一下。
export default function Loading() {
  return <PageSkeleton wide />;
}

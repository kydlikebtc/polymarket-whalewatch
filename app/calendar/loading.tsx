import { PageSkeleton } from "../PageSkeleton";

// 日历是宽页面:骨架也用宽的,免得顶栏和页面先窄后宽地跳一下。
export default function Loading() {
  return <PageSkeleton wide />;
}

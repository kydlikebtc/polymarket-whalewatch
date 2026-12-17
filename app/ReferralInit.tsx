"use client";

import { setReferralParams, type ReferralParams } from "../lib/polymarketLinks";

// 把服务端渲染时读到的推荐参数写进浏览器里的 lib/polymarketLinks.ts（Y26，T5）。根布局把它放在
// 页面内容前面，React 先渲染它再渲染后面的页面，所以页面里的 marketUrl / profileUrl 首帧就带上
// 参数，服务端和浏览器的结果一致，不另发请求。参数是全站同一份公开值，不分访客。
export function ReferralInit({ params }: { params: ReferralParams }) {
  setReferralParams(params);
  return null;
}

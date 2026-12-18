import type { PerpsEventType } from "../../lib/perps/events";
import { DASH } from "../format";

// 永续大户仓位页（/perps/whales，T29）的字：动作名、数量、杠杆。页面只摆。

/** 动作 → 字典里的中文键（颜色在页面上按方向给）。 */
export const PERPS_EVENT_LABEL: Record<PerpsEventType, string> = {
  open: "开仓",
  add: "加仓",
  reduce: "减仓",
  close: "平仓",
  flip: "反手",
};

const MINUS = "−";

/** 合约数：≥1,000 不带小数，≥1 两位，更小四位有效数字。带符号的时候负号用 −。 */
export function contractsText(
  v: number | null | undefined,
  signed = false,
): string {
  if (v == null || !Number.isFinite(v)) return DASH;
  const a = Math.abs(v);
  const body =
    a >= 1000
      ? Math.round(a).toLocaleString("en-US")
      : a >= 1
        ? a.toFixed(2)
        : a === 0
          ? "0"
          : String(Number(a.toPrecision(4)));
  if (!signed || a === 0) return body;
  return `${v < 0 ? MINUS : "+"}${body}`;
}

/** 「多 12.50 → 空 3.00」那种：事件前后的净数量，带符号（多正空负）。 */
export function eventSizeText(
  before: number | null,
  after: number | null,
): string {
  return `${contractsText(before, true)} → ${contractsText(after, true)}`;
}

/** 杠杆：「10×」，一位小数去掉末尾的 0；读不到是「—」。 */
export function leverageText(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v) || v <= 0) return DASH;
  return `${Number(v.toFixed(1))}×`;
}

/** 浮盈相对名义价值：用来给浮盈上色和排序时不需要它，表里作第二行。 */
export function pnlShare(
  pnl: number | null | undefined,
  notional: number | null | undefined,
): number | null {
  if (pnl == null || notional == null || !(notional > 0)) return null;
  return pnl / notional;
}

export const shortAddr = (a: string) =>
  a.length > 12 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a;

/** 永续钱包页的路径（T32）；不是 0x + 40 位十六进制的账户没有钱包页，给 null。 */
export function perpsWalletHref(account: string): string | null {
  return /^0x[0-9a-fA-F]{40}$/.test(account)
    ? `/perps/wallet/${account.toLowerCase()}`
    : null;
}

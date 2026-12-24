import { FULL_DICT } from "./fullDict";
import type { Lang, TParams } from "./core";
import { interpolate } from "./core";

// 英文译文从哪里来(下一轮优化 R12,2026-12-24)。
//
// 服务端:整本字典都在(./fullDict)。浏览器:每个模块执行时把自己用到的译文登记进来
// (scripts/i18n/client-dict-loader.cjs 在构建时加上的),所以只有这一页用到的那些。
// 登记过的里面没有的中文,页面叫 loadFullDict() 把整本字典补拉一次,拉到之前先显示中文。

const registered: Record<string, string> = Object.create(null);

/** 装载器在每个浏览器模块末尾加的那一行调的就是它。 */
export function registerText(entries: Record<string, string>): void {
  Object.assign(registered, entries);
}

const HAN = /[\u3400-\u9fff]/;

/** 这句中文的英文;没有是 undefined。 */
const english = (zh: string): string | undefined =>
  FULL_DICT ? FULL_DICT[zh] : registered[zh];

const reported = new Set<string>();
/** 开发时在控制台写出缺的是哪一句:接口给的话该加进 ./serverText,界面上的话该写译文。 */
function reportMiss(zh: string): void {
  if (process.env.NODE_ENV === "production" || reported.has(zh)) return;
  reported.add(zh);
  console.warn(`[i18n] not in this page's dictionary: ${zh}`);
}

/**
 * 翻一句。英文没有时原样返回中文,并且(只在浏览器里)告诉 onMiss:可能是没登记过,值得补拉整本字典。
 */
export function translateText(
  lang: Lang,
  zh: string,
  params: TParams | undefined,
  onMiss: () => void,
): string {
  if (lang !== "en") return interpolate(zh, params);
  const en = english(zh);
  if (en == null && !FULL_DICT && HAN.test(zh)) {
    reportMiss(zh);
    onMiss();
  }
  return interpolate(en ?? zh, params);
}

let full: Promise<boolean> | null = null;

/** 补拉整本字典(只拉一次)。拉到了是 true;失败是 false,下次缺译时再试。 */
export function loadFullDict(): Promise<boolean> {
  full ??= import("./dict").then(
    (m) => {
      registerText(m.DICT);
      return true;
    },
    () => {
      full = null;
      return false;
    },
  );
  return full;
}

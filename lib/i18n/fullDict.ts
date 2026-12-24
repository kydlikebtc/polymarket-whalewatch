import { DICT } from "./dict";

// 整本字典,给服务端渲染(和测试)用。浏览器构建时装载器把这个文件换成 null
// (scripts/i18n/client-dict-loader.cjs),浏览器只有 ./registry 里登记过的那些。
export const FULL_DICT: Record<string, string> | null = DICT;

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { LOAD_ERROR_TITLE, classifyLoadError } from "./loadError";

describe("classifyLoadError", () => {
  it("浏览器三家的网络失败都归 network(各页原样摆出来的就是这几句)", () => {
    expect(classifyLoadError("TypeError: Failed to fetch")).toBe("network");
    expect(classifyLoadError("Load failed")).toBe("network");
    expect(
      classifyLoadError("NetworkError when attempting to fetch resource."),
    ).toBe("network");
  });

  it("服务端写进 JSON 的上游网络失败(Node undici / DNS)也归 network", () => {
    // 2026-10-30 云端实测 /consensus 的原文:上游域名解析失败时 API 回的就是它
    expect(classifyLoadError("fetch failed")).toBe("network");
    expect(
      classifyLoadError("getaddrinfo ENOTFOUND data-api.polymarket.com"),
    ).toBe("network");
    expect(classifyLoadError("read ECONNRESET")).toBe("network");
  });

  it("超时优先于网络:同时带 abort 与 timeout 的串是超时", () => {
    expect(classifyLoadError("The operation was aborted due to timeout")).toBe(
      "timeout",
    );
    expect(classifyLoadError("HTTP 408")).toBe("timeout");
    expect(classifyLoadError("upstream 504 Gateway Timeout")).toBe("timeout");
    expect(classifyLoadError("connect ETIMEDOUT 1.2.3.4:443")).toBe("timeout");
  });

  it("带前缀的 4xx/5xx 状态码归 upstream", () => {
    expect(classifyLoadError("HTTP 502")).toBe("upstream");
    expect(classifyLoadError("Request failed with status code 503")).toBe(
      "upstream",
    );
    expect(classifyLoadError("upstream: 500")).toBe("upstream");
  });

  it("裸三位数不算状态码 —— JSON 解析错误里的 position 512 不能被认成 5xx", () => {
    expect(classifyLoadError("Unexpected token '<' at position 512")).toBe(
      "unknown",
    );
  });

  it("空串 / null 不抛错,归 unknown", () => {
    expect(classifyLoadError("")).toBe("unknown");
    expect(classifyLoadError(null)).toBe("unknown");
    expect(classifyLoadError(undefined)).toBe("unknown");
  });

  it("四类都有标题,且标题里不夹原始英文串(原文进「技术细节」)", () => {
    for (const title of Object.values(LOAD_ERROR_TITLE)) {
      expect(title).toMatch(/[一-鿿]/);
      expect(title).not.toMatch(/fetch|error/i);
    }
  });
});

// 公开页面不直接印原始报错(N6,2026-11-06)。原始串只进 LoadError /
// InlineLoadError 的「技术细节」:访客读不懂「加载失败：fetch failed」,也
// 判断不了该等、该重试还是该走。/manage 是运营后台,看原文正好,不在此列。
describe("公开页面的加载失败不印原始串", () => {
  const APP_DIR = join(__dirname);
  const walk = (dir: string, out: string[] = []): string[] => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) {
        if (p === join(APP_DIR, "manage")) continue;
        walk(p, out);
      } else if (/\.tsx$/.test(name)) {
        out.push(p);
      }
    }
    return out;
  };
  // 三种此前出现过的写法:「加载失败：{err}」这样的键、「{t("加载失败")}:
  // {error}」、键以冒号收尾(「加载失败：」后面紧跟原始串)。
  const RAW = [
    /加载失败[：:]\s*\{\w+\}/,
    /t\(\s*["']加载失败[：:]?["']\s*\)\s*\}\s*[：:]?\s*\{/,
    /t\(\s*["']加载失败[：:]["']\s*\)/,
  ];

  it("扫到了页面源文件", () => {
    expect(walk(APP_DIR).length).toBeGreaterThan(50);
  });

  it("三种写法都认得出来,不带原始串的句子不误报(闸本身不空转)", () => {
    for (const bad of [
      '{t("加载失败：{err}", { err: state.error })}',
      '{t("加载失败")}: {error}',
      '{t("加载失败：")}',
    ]) {
      expect(RAW.some((re) => re.test(bad))).toBe(true);
    }
    expect(
      RAW.some((re) => re.test('setMsg(t("加载失败，请刷新重试"));')),
    ).toBe(false);
  });

  it("除 /manage 外没有一处把原始错误串拼在「加载失败」后面", () => {
    const hits: string[] = [];
    for (const f of walk(APP_DIR)) {
      const src = readFileSync(f, "utf8");
      src.split("\n").forEach((line, i) => {
        if (RAW.some((re) => re.test(line))) {
          hits.push(`${f.replace(APP_DIR, "app")}:${i + 1}: ${line.trim()}`);
        }
      });
    }
    expect(hits).toEqual([]);
  });
});

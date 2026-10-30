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

import { describe, expect, it } from "vitest";
import { upstreamAlarmLine, upstreamAlarmLines } from "./upstreamAlarmView";

const NOW = 1_765_454_400;

const window = {
  label: "priceHistory",
  calls: 40,
  clientErrors: 38,
  rateLimited: 0,
  transient: 0,
  errors: 0,
  lastClientStatus: 410,
};

describe("upstreamAlarmLine", () => {
  it("占比、次数、最近状态码、持续时长、通知过", () => {
    expect(
      upstreamAlarmLine(
        {
          label: "priceHistory",
          since: NOW - 7800,
          notifiedAt: NOW - 7800,
          window,
        },
        NOW,
      ),
    ).toBe(
      "priceHistory · 4xx 占 95%(38/40) · 最近答 410 · 已 2 小时 10 分 · 已通知",
    );
  });
  it("这一窗口没有请求:不读成恢复", () => {
    expect(
      upstreamAlarmLine(
        {
          label: "fetchTrades",
          since: NOW - 600,
          notifiedAt: null,
          window: null,
        },
        NOW,
      ),
    ).toBe(
      "fetchTrades · 近 1 小时没有请求 · 已 10 分钟 · 未通知(没配运维出口)",
    );
  });
  it("旧接口(没有这个字段)读成空", () => {
    expect(upstreamAlarmLines(undefined, NOW)).toEqual([]);
    expect(upstreamAlarmLines([], NOW)).toEqual([]);
  });
});

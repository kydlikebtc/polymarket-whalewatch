import { describe, expect, it } from "vitest";
import { refreshState } from "./refreshState";

const base = { loading: false, failed: false, hasData: true, auto: true };

describe("refreshState", () => {
  it("有数据 + 自动刷新开 = live;关 = paused(数字停在那一刻,不能亮绿)", () => {
    expect(refreshState(base)).toBe("live");
    expect(refreshState({ ...base, auto: false })).toBe("paused");
  });

  it("正在拉压过一切 —— 包括上一次失败(重试中不该继续亮红)", () => {
    expect(refreshState({ ...base, loading: true, failed: true })).toBe(
      "loading",
    );
  });

  it("失败压过「有数据」:页上还挂着旧数也必须报失败,不能因为有数就亮绿", () => {
    expect(refreshState({ ...base, failed: true })).toBe("failed");
    expect(refreshState({ ...base, failed: true, auto: false })).toBe("failed");
  });

  it("从没拉成功过 = idle,不论自动刷新开没开", () => {
    expect(refreshState({ ...base, hasData: false })).toBe("idle");
    expect(refreshState({ ...base, hasData: false, auto: false })).toBe("idle");
  });
});

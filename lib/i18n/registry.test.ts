import { describe, expect, it, vi } from "vitest";
import { DICT } from "./dict";

// 浏览器里的查法(整本字典是 null):只有登记过的有英文,缺了叫一声,补拉以后都有。

vi.mock("./fullDict", () => ({ FULL_DICT: null }));
const { loadFullDict, registerText, translateText } =
  await import("./registry");

describe("registry(浏览器)", () => {
  it("登记过的翻,没登记过的先给中文并且叫一声", async () => {
    const onMiss = vi.fn();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    registerText({ "登记过 {n}": "Registered {n}" });
    expect(translateText("en", "登记过 {n}", { n: 2 }, onMiss)).toBe(
      "Registered 2",
    );
    expect(onMiss).not.toHaveBeenCalled();
    expect(translateText("en", "总览", undefined, onMiss)).toBe("总览");
    expect(onMiss).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledTimes(1);

    expect(await loadFullDict()).toBe(true);
    expect(translateText("en", "总览", undefined, onMiss)).toBe(DICT["总览"]);
    expect(onMiss).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it("中文界面和不含汉字的原文不叫", () => {
    const onMiss = vi.fn();
    expect(translateText("zh", "随便一句 {n}", { n: 1 }, onMiss)).toBe(
      "随便一句 1",
    );
    expect(translateText("en", "NBA", undefined, onMiss)).toBe("NBA");
    expect(onMiss).not.toHaveBeenCalled();
  });
});

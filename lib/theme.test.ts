import { describe, expect, it } from "vitest";
import {
  THEME_COOKIE,
  THEME_PREFS,
  cookieValue,
  pickTheme,
  themeAttr,
  themeCookie,
} from "./theme";

describe("pickTheme", () => {
  it("只认 light 和 dark", () => {
    expect(pickTheme("light")).toBe("light");
    expect(pickTheme("dark")).toBe("dark");
  });

  it("没有 cookie、空串、乱写的值都是跟随系统", () => {
    for (const v of [undefined, null, "", "system", "Dark", "auto", "1"]) {
      expect(pickTheme(v)).toBe("system");
    }
  });
});

describe("themeAttr", () => {
  it("跟随系统时不写 data-theme,交给媒体查询", () => {
    expect(themeAttr("system")).toBeUndefined();
    expect(themeAttr("light")).toBe("light");
    expect(themeAttr("dark")).toBe("dark");
  });
});

describe("themeCookie", () => {
  it("选了主题就存一年", () => {
    expect(themeCookie("dark")).toBe(
      `${THEME_COOKIE}=dark; path=/; max-age=31536000; samesite=lax`,
    );
    expect(themeCookie("light")).toContain(`${THEME_COOKIE}=light;`);
  });

  it("选回跟随系统是删掉 cookie,不是存一个 system", () => {
    const c = themeCookie("system");
    expect(c).toContain(`${THEME_COOKIE}=;`);
    expect(c).toContain("max-age=0");
    expect(c).not.toContain("system");
  });

  it("写下去的值读回来是同一个偏好", () => {
    for (const pref of THEME_PREFS) {
      const value = themeCookie(pref).split(";")[0].split("=")[1];
      expect(pickTheme(value)).toBe(pref);
    }
  });
});

describe("cookieValue", () => {
  it("从整串里取出指定的那个", () => {
    const jar = "ww_lang=en; ww_theme=dark; other=1";
    expect(cookieValue(jar, "ww_theme")).toBe("dark");
    expect(cookieValue(jar, "ww_lang")).toBe("en");
    expect(cookieValue(jar, "other")).toBe("1");
  });

  it("没有这个 cookie 是 undefined", () => {
    expect(cookieValue("", "ww_theme")).toBeUndefined();
    expect(cookieValue("ww_lang=en", "ww_theme")).toBeUndefined();
  });

  it("名字要整个相等,不是前缀或后缀碰上", () => {
    expect(cookieValue("x_ww_theme=dark", "ww_theme")).toBeUndefined();
    expect(cookieValue("ww_theme_old=dark", "ww_theme")).toBeUndefined();
  });

  it("取到的值交给 pickTheme:乱写的值仍然是跟随系统", () => {
    expect(pickTheme(cookieValue("ww_theme=purple", THEME_COOKIE))).toBe(
      "system",
    );
    expect(pickTheme(cookieValue("ww_theme=", THEME_COOKIE))).toBe("system");
  });
});

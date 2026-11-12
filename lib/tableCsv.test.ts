import { describe, expect, it } from "vitest";
import {
  buildCsv,
  CSV_BOM,
  csvCell,
  csvExportAllowed,
  csvFileName,
  isoTime,
} from "./tableCsv";

describe("csvCell", () => {
  it("数字原样,不是有限数和没有读数留空(不写成 0)", () => {
    expect(csvCell(0.5734)).toBe("0.5734");
    expect(csvCell(-0.042)).toBe("-0.042");
    expect(csvCell(0)).toBe("0");
    expect(csvCell(Number.NaN)).toBe("");
    expect(csvCell(Number.POSITIVE_INFINITY)).toBe("");
    expect(csvCell(null)).toBe("");
    expect(csvCell(undefined)).toBe("");
  });

  it("小数留 12 位有效数字:去掉浮点尾巴,不动正常的数", () => {
    expect(csvCell(258316.63 - 187243.17)).toBe("71073.46");
    expect(csvCell(0.1 + 0.2)).toBe("0.3");
    expect(csvCell(0.9351280790753662)).toBe("0.935128079075");
    expect(csvCell(3021456789.12)).toBe("3021456789.12");
    expect(csvCell(36984047)).toBe("36984047");
    expect(csvCell(-0.0043)).toBe("-0.0043");
  });

  it("含逗号、引号、换行的文本加引号,引号翻倍", () => {
    expect(csvCell("Texans vs. Rams")).toBe("Texans vs. Rams");
    expect(csvCell("Will BTC hit $100k, or not?")).toBe(
      '"Will BTC hit $100k, or not?"',
    );
    expect(csvCell('say "yes"')).toBe('"say ""yes"""');
    expect(csvCell("a\nb")).toBe('"a\nb"');
  });

  it("挡公式:以 = + - @ 制表符开头的文本前面加单引号(数字不动)", () => {
    expect(csvCell('=HYPERLINK("http://x")')).toBe(
      '"\'=HYPERLINK(""http://x"")"',
    );
    expect(csvCell("+1 more")).toBe("'+1 more");
    expect(csvCell("-crash")).toBe("'-crash");
    expect(csvCell("@whale")).toBe("'@whale");
    expect(csvCell("\tx")).toBe("'\tx");
    expect(csvCell(-5)).toBe("-5");
    expect(csvCell("0x00ab")).toBe("0x00ab");
  });
});

describe("buildCsv", () => {
  it("BOM + 表头 + 每行,CRLF 换行,末尾一个换行", () => {
    const text = buildCsv(
      ["市场", "价格", "24h 成交"],
      [
        ["A, B", 0.5, 1200],
        ["C", null, 0],
      ],
    );
    expect(text.startsWith(CSV_BOM)).toBe(true);
    expect(text.slice(1)).toBe(
      '市场,价格,24h 成交\r\n"A, B",0.5,1200\r\nC,,0\r\n',
    );
  });

  it("没有行也有表头", () => {
    expect(buildCsv(["a"], [])).toBe(CSV_BOM + "a\r\n");
  });
});

describe("isoTime / csvFileName", () => {
  it("unix 秒 → UTC ISO,到秒", () => {
    expect(isoTime(1794441600)).toBe("2026-11-12T00:00:00Z");
    expect(isoTime(null)).toBeNull();
    expect(isoTime(Number.NaN)).toBeNull();
  });

  it("文件名带表名和 UTC 时刻;表名只留小写字母数字和连字符", () => {
    const at = Date.UTC(2026, 10, 12, 3, 7, 30);
    expect(csvFileName("markets", at)).toBe(
      "whalewatch-markets-20261112-0307Z.csv",
    );
    expect(csvFileName("Yield Tail/v2", at)).toBe(
      "whalewatch-yield-tail-v2-20261112-0307Z.csv",
    );
    expect(csvFileName("—", at)).toBe("whalewatch-table-20261112-0307Z.csv");
  });
});

describe("csvExportAllowed", () => {
  it("公开部署:付费和 dev 能导出,匿名和免费不能", () => {
    expect(csvExportAllowed("paid", true)).toBe(true);
    expect(csvExportAllowed("dev", true)).toBe(true);
    expect(csvExportAllowed("free", true)).toBe(false);
    expect(csvExportAllowed("anon", true)).toBe(false);
  });

  it("本地开发一律能", () => {
    expect(csvExportAllowed("anon", false)).toBe(true);
  });
});

import { describe, expect, it } from "vitest";
import {
  contractsText,
  eventSizeText,
  leverageText,
  pnlShare,
  shortAddr,
} from "./whalesView";

describe("perps whales view text", () => {
  it("writes contract sizes", () => {
    expect(contractsText(12345.6)).toBe("12,346");
    expect(contractsText(12.5)).toBe("12.50");
    expect(contractsText(0.0012346)).toBe("0.001235");
    expect(contractsText(null)).toBe("—");
    expect(contractsText(-3, true)).toBe("−3.00");
    expect(contractsText(0, true)).toBe("0");
  });
  it("writes an event's before and after", () => {
    expect(eventSizeText(-5, 5)).toBe("−5.00 → +5.00");
    expect(eventSizeText(0, 2)).toBe("0 → +2.00");
  });
  it("writes leverage", () => {
    expect(leverageText(10)).toBe("10×");
    expect(leverageText(2.25)).toBe("2.3×");
    expect(leverageText(null)).toBe("—");
    expect(leverageText(0)).toBe("—");
  });
  it("shares and addresses", () => {
    expect(pnlShare(5, 100)).toBe(0.05);
    expect(pnlShare(5, 0)).toBeNull();
    expect(shortAddr(`0x${"ab".repeat(20)}`)).toBe("0xabab…abab");
  });
});

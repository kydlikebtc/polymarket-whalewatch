import { describe, expect, it } from "vitest";
import { accountErrorMessage } from "./accountMessages";

describe("account error presentation", () => {
  it.each(["<script>alert(1)</script>", "upstream token=private-value", "constructor", "__proto__"])("does not expose an unrecognized error: %s", code => {
    for (const lang of ["zh", "en"] as const) {
      const message = accountErrorMessage(code, lang);
      expect(typeof message).toBe("string");
      expect(message.length).toBeGreaterThan(10);
      expect(message).not.toContain(code);
    }
  });
});

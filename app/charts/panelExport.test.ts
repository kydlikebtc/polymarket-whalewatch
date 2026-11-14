import { describe, expect, it } from "vitest";
import { embedSnippet, exportFileName } from "./panelExport";

describe("exportFileName", () => {
  const at = new Date(2026, 10, 13, 9, 5);
  it("names the page, keeps the title's ASCII words and stamps local time", () => {
    expect(exportFileName("钱包分布", at, "/whales")).toBe(
      "whalewatch-whales-20261113-0905.png",
    );
    expect(exportFileName("Wallet map", at, "/whales")).toBe(
      "whalewatch-whales-Wallet-map-20261113-0905.png",
    );
    expect(exportFileName("全站走势", at, "/")).toBe(
      "whalewatch-home-20261113-0905.png",
    );
    expect(exportFileName("Price change × OI / 24h", at, "/market/0xabc")).toBe(
      "whalewatch-market-Price-change-OI-24h-20261113-0905.png",
    );
  });

  it("keeps the title part short", () => {
    expect(exportFileName("a".repeat(80), at, "/oi")).toBe(
      `whalewatch-oi-${"a".repeat(40)}-20261113-0905.png`,
    );
  });
});

describe("embedSnippet", () => {
  it("writes the same iframe as the page's embed box", () => {
    expect(
      embedSnippet("https://example.test", {
        path: "/embed/oi",
        title: "WhaleWatch · Polymarket open interest",
        width: 600,
        height: 400,
      }),
    ).toBe(
      '<iframe src="https://example.test/embed/oi" width="600" height="400" style="border:0;max-width:100%" loading="lazy" title="WhaleWatch · Polymarket open interest"></iframe>',
    );
  });
});

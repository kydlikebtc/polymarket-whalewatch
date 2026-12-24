import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { releaseNotes } from "./release-notes.mjs";

const LOG = `# Changelog

## 1.10.0 (2027-02-01)

Ten.

## 1.1.0 (2027-01-15)

One.

### Detail

More.

## Batches

- old
`;

test("takes one version's section, sub-headings included", () => {
  expect(releaseNotes(LOG, "1.1.0")).toBe("One.\n\n### Detail\n\nMore.");
  expect(releaseNotes(LOG, "1.10.0")).toBe("Ten.");
});

test("a version without a section, or only a prefix of one, has no notes", () => {
  expect(releaseNotes(LOG, "1.1")).toBeNull();
  expect(releaseNotes(LOG, "2.0.0")).toBeNull();
});

test("the version in package.json has notes to publish", () => {
  const { version } = JSON.parse(readFileSync("package.json", "utf8")) as {
    version: string;
  };
  expect(
    releaseNotes(readFileSync("CHANGELOG.md", "utf8"), version),
  ).toBeTruthy();
});

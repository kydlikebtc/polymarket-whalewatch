// Prints the section of one version from CHANGELOG.md, for the GitHub release.
// Usage: node scripts/release-notes.mjs 1.0.0
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

/** The body under "## 1.0.0 (…)", up to the next "## " heading; null = no such section. */
export function releaseNotes(changelog, version) {
  const lines = changelog.split("\n");
  const start = lines.findIndex(
    (l) => l === `## ${version}` || l.startsWith(`## ${version} `),
  );
  if (start < 0) return null;
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => l.startsWith("## "));
  return (end < 0 ? rest : rest.slice(0, end)).join("\n").trim();
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const version = process.argv[2] ?? "";
  const notes = releaseNotes(readFileSync("CHANGELOG.md", "utf8"), version);
  if (!notes) {
    console.error(`CHANGELOG.md has no section "## ${version}"`);
    process.exit(1);
  }
  console.log(notes);
}

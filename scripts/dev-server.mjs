// Dashboard launcher — lets the server port come from an env var / .env file.
//
// Why a launcher instead of plain `next dev`: Next resolves its listen port from
// the `-p` flag or the PORT env var present AT LAUNCH; the `.env` it auto-loads
// for the app is NOT used for the server port. So we load `.env` first (via
// dotenv, already a dependency — same convention as worker/index.ts), resolve
// the port, and forward it to next with `-p`.
//
// Usage (wired in package.json):
//   node scripts/dev-server.mjs dev              → next dev          (Turbopack)
//   node scripts/dev-server.mjs dev --webpack    → next dev --webpack
//   node scripts/dev-server.mjs start            → next start
//   node scripts/dev-server.mjs demo             → next dev on invented data
//
// WHALEWATCH_DEMO=1 turns the demo on in any mode (lib/demo/mode.ts). DASH_DB is
// pointed at the demo's own file here, before next starts: next dev restores the
// environment it was launched with, so it cannot be done from inside.
//
// Port precedence: an existing shell PORT wins (dotenv doesn't override), else
// .env's PORT, else 3000. Pass your own -p to override entirely.
import "dotenv/config";
import { spawn } from "node:child_process";
import { lstatSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(import.meta.url);

const DEFAULT_PORT = "3000";

function resolvePort() {
  const raw = process.env.PORT;
  if (raw == null || raw.trim() === "") return DEFAULT_PORT;
  const n = Number(raw);
  if (Number.isInteger(n) && n > 0 && n < 65536) return String(n);
  console.warn(`[dev-server] ignoring invalid PORT="${raw}", using ${DEFAULT_PORT}`);
  return DEFAULT_PORT;
}

// Turbopack refuses a `node_modules` symlink that resolves outside the project
// root ("Symlink [project]/node_modules is invalid, it points out of the
// filesystem root") — which is exactly what a git worktree sharing another
// checkout's install looks like. Webpack resolves through the link fine, so in
// dev we fall back to it automatically unless the caller picked a bundler.
function nodeModulesEscapesProject() {
  try {
    const nm = path.resolve("node_modules");
    if (!lstatSync(nm).isSymbolicLink()) return false;
    const target = realpathSync(nm);
    const root = realpathSync(process.cwd());
    return !target.startsWith(root + path.sep);
  } catch {
    return false; // no node_modules at all — let next report that itself
  }
}

const mode = process.argv[2] === "start" ? "start" : "dev";
if (process.argv[2] === "demo") process.env.WHALEWATCH_DEMO = "1";
if (/^(1|true|yes|on)$/i.test((process.env.WHALEWATCH_DEMO ?? "").trim())) {
  const dir = path.dirname(process.env.DASH_DB || "data.sqlite");
  process.env.DASH_DB = path.join(dir, "whalewatch-demo.sqlite");
}
const extra = process.argv.slice(3); // forwarded to next, e.g. --webpack
const port = resolvePort();

const bundlerChosen = extra.some(
  (a) => a === "--webpack" || a === "--turbopack" || a === "--turbo",
);
const bundlerArgs =
  mode === "dev" && !bundlerChosen && nodeModulesEscapesProject() ? ["--webpack"] : [];
if (bundlerArgs.length > 0) {
  console.log(
    "[dev-server] node_modules is a symlink outside the project (git worktree?) — " +
      "Turbopack rejects that, falling back to --webpack",
  );
}

// Respect a caller-supplied -p/--port instead of double-adding one.
const callerSetPort = extra.some(
  (a) => a === "-p" || a === "--port" || a.startsWith("--port="),
);
const nextArgs = [mode, ...bundlerArgs, ...extra, ...(callerSetPort ? [] : ["-p", port])];

console.log(
  `[dev-server] next ${nextArgs.join(" ")}` +
    (callerSetPort ? "" : `  (port from ${process.env.PORT ? "env" : "default"})`),
);

// Run Next's own entry file with the Node that is already running, instead of
// routing through npx: on Windows `npx` is npx.cmd, which spawn cannot launch
// without a shell, so the old form died with spawn ENOENT (#288). Going
// straight to the file also skips one extra npm startup on every platform.
const nextBin = require.resolve("next/dist/bin/next");

const child = spawn(process.execPath, [nextBin, ...nextArgs], {
  stdio: "inherit",
  env: process.env,
});
child.on("exit", (code) => process.exit(code ?? 0));
process.on("SIGINT", () => child.kill("SIGINT"));
process.on("SIGTERM", () => child.kill("SIGTERM"));

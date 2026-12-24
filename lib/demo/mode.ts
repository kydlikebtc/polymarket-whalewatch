import path from "path";

// Demo mode: WHALEWATCH_DEMO=1 serves an invented world instead of recording the
// real one. It is for a first look at a fresh checkout and for working on the
// site without waiting days for data.
//
// Three rules keep it away from anything real:
//   - it has its own database file next to DASH_DB, never DASH_DB itself;
//   - the engine does not start, so nothing is collected and nothing is sent;
//   - no request leaves the machine (lib/demo/offlineFetch.ts).

type Env = Record<string, string | undefined>;

export const DEMO_DB_NAME = "whalewatch-demo.sqlite";
/** Config key every demo database carries. A file without it is not ours to delete. */
export const DEMO_MARKER = "demo_database";

export function demoEnabled(env: Env = process.env): boolean {
  return /^(1|true|yes|on)$/i.test((env.WHALEWATCH_DEMO ?? "").trim());
}

/**
 * The demo's own file. scripts/dev-server.mjs, which `npm run dev`, `npm start`
 * and the image all go through, has already pointed DASH_DB at it. A server
 * started any other way still has the real database there, so refuse.
 */
export function demoDbPath(env: Env = process.env): string {
  const file = env.DASH_DB ?? "";
  if (path.basename(file) !== DEMO_DB_NAME)
    throw new Error(
      `[demo] WHALEWATCH_DEMO=1 needs the launcher: use "npm run demo", or scripts/dev-server.mjs start (DASH_DB is ${file || "unset"})`,
    );
  return file;
}

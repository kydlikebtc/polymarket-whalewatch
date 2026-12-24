// Next auto-loads this file once per server process. We start the embedded alert
// engine here so it runs automatically with `npm run dev` / `npm run start` —
// no separate worker terminal needed. Guard against the edge runtime (better-sqlite3
// is a native node module) and only start on the nodejs runtime.
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  // WHALEWATCH_DEMO=1: an invented, offline data set instead of the engine.
  const { demoEnabled } = await import("./lib/demo/mode");
  if (demoEnabled()) {
    const { startDemo } = await import("./lib/demo/run");
    startDemo();
    return;
  }
  const { startAlertEngine } = await import("./worker/embeddedEngine");
  startAlertEngine();
}

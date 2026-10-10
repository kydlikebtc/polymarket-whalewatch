import "dotenv/config";
import { openDb } from "../lib/db";
import { initializeDiscordSchema } from "../lib/discordSchema";
import { checkDiscordGuild, setupDiscordGuild } from "../lib/discordSetup";
import { safeDiscordError } from "../lib/discordClient";
const args = new Set(process.argv.slice(2));
if ([...args].some(a => !["--apply", "--check"].includes(a)) || (args.has("--apply") && args.has("--check")))
    throw new Error("Usage: tsx scripts/discord-setup.ts [--apply | --check]");
const db = openDb(process.env.DASH_DB ?? "data.sqlite");
try {
    initializeDiscordSchema(db);
    const result = args.has("--check") ? await checkDiscordGuild(db) : await setupDiscordGuild(db, { apply: args.has("--apply") });
    console.log(JSON.stringify(result, null, 2));
}
catch (e) {
    console.error(safeDiscordError(e));
    process.exitCode = 1;
}
finally {
    db.close();
}

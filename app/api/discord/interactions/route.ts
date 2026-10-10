import { openDb } from "../../../../lib/db";
import { handleDiscordInteraction, verifyDiscordSignature } from "../../../../lib/discordInteractions";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function POST(req: Request): Promise<Response> {
    const publicKey = process.env.DISCORD_PUBLIC_KEY ?? "";
    if (!/^[\da-f]{64}$/i.test(publicKey))
        return Response.json({ error: "Discord interactions are not configured" }, { status: 503 });
    if (Number(req.headers.get("content-length")) > 32768)
        return Response.json({ error: "Request too large" }, { status: 413 });
    const raw = await req.text();
    if (Buffer.byteLength(raw) > 32768)
        return Response.json({ error: "Request too large" }, { status: 413 });
    if (!verifyDiscordSignature(raw, req.headers.get("x-signature-ed25519") ?? "", req.headers.get("x-signature-timestamp") ?? "", publicKey))
        return Response.json({ error: "Invalid interaction signature" }, { status: 401 });
    let input: unknown;
    try {
        input = JSON.parse(raw);
    }
    catch {
        return Response.json({ error: "Invalid JSON" }, { status: 400 });
    }
    const db = openDb(process.env.DASH_DB ?? "data.sqlite");
    try {
        return Response.json(handleDiscordInteraction(db, input));
    }
    finally {
        db.close();
    }
}

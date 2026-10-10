import { openDb } from "../../../../../lib/db";
import { handleStripeWebhook } from "../../../../../lib/billingProviders";
import { billingErrorResponse,billingJson } from "../../../../../lib/billingHttp";

export const runtime="nodejs";
export const dynamic="force-dynamic";
export async function POST(req:Request) {
  const db=openDb(process.env.DASH_DB || "data.sqlite");
  try {
    // Do not JSON-parse or normalize the body before signature verification.
    const raw=await req.text();
    if (raw.length>1_000_000) return billingJson({error:"Webhook body too large"},413);
    return billingJson(await handleStripeWebhook(db,raw,req.headers.get("stripe-signature") || ""));
  } catch (error) {return billingErrorResponse(error);}
  finally {db.close();}
}

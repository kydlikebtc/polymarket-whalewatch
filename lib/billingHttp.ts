import { z } from "zod";
import { BillingError } from "./billing";

export function billingJson(value:unknown,status=200) {
  return Response.json(value,{status,headers:{"Cache-Control":"no-store"}});
}
export function billingErrorResponse(error:unknown) {
  if (error instanceof BillingError) return billingJson({error:error.message},error.status);
  if (error instanceof z.ZodError || error instanceof SyntaxError) return billingJson({error:"Invalid billing request"},400);
  // DB/provider exceptions can include private values. Keep the public boundary generic.
  return billingJson({error:"Billing operation failed"},500);
}
export function checkBillingWriteOrigin(req:Request) {
  if(req.headers.get("sec-fetch-site")?.toLowerCase() === "cross-site") {
    throw new BillingError("Cross-site billing writes are not allowed",403);
  }
  let expectedOrigin=new URL(req.url).origin;
  try {
    const configured=new URL(process.env.PUBLIC_URL || "");
    if(["https:","http:"].includes(configured.protocol) && !configured.username && !configured.password) {
      expectedOrigin=configured.origin;
    }
  } catch { /* An absent/invalid server setting falls back to the actual request origin. */ }
  const origin=req.headers.get("origin");
  if (origin && origin !== expectedOrigin) throw new BillingError("Cross-origin billing writes are not allowed",403);
  if (!(req.headers.get("content-type") || "").toLowerCase().startsWith("application/json")) {
    throw new BillingError("JSON request required",415);
  }
}

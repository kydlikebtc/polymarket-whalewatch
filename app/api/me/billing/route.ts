import { z } from "zod";
import { openDb } from "../../../../lib/db";
import { requireUserId } from "../../../../lib/actor";
import { createBillingOrder,getBillingOverview,publicBillingOrder,redeemCode } from "../../../../lib/billing";
import { cancelBillingOrder,createStripeCheckout,createStripePortal } from "../../../../lib/billingProviders";
import { billingErrorResponse,billingJson,checkBillingWriteOrigin } from "../../../../lib/billingHttp";

export const runtime="nodejs";
export const dynamic="force-dynamic";
const Body=z.discriminatedUnion("action",[
  z.object({action:z.literal("order"),productId:z.string().min(1).max(64),provider:z.enum(["manual","stripe"]),
    requestId:z.string().min(12).max(100).regex(/^[A-Za-z0-9_-]+$/)}).strict(),
  z.object({action:z.literal("redeem"),code:z.string().min(1).max(200)}).strict(),
  z.object({action:z.literal("portal"),orderId:z.string().min(1).max(200).optional()}).strict(),
  z.object({action:z.literal("cancelOrder"),orderId:z.string().min(1).max(200)}).strict(),
]);
export async function GET(req:Request) {
  const db=openDb(process.env.DASH_DB || "data.sqlite");
  try {
    const userId=requireUserId(req,db);
    if (!userId) return billingJson({error:"需要登录"},401);
    return billingJson(getBillingOverview(db,userId));
  } catch (error) { return billingErrorResponse(error); }
  finally {db.close();}
}
export async function POST(req:Request) {
  const db=openDb(process.env.DASH_DB || "data.sqlite");
  try {
    const userId=requireUserId(req,db);
    if (!userId) return billingJson({error:"需要登录"},401);
    checkBillingWriteOrigin(req);
    const body=Body.parse(await req.json());
    if (body.action === "redeem") return billingJson(redeemCode(db,userId,body.code));
    if (body.action === "portal") return billingJson({ok:true,...await createStripePortal(db,userId,body.orderId)});
    if (body.action === "cancelOrder") return billingJson({ok:true,...await cancelBillingOrder(db,body.orderId,userId)});
    const order=createBillingOrder(db,{userId,productId:body.productId,provider:body.provider,requestId:body.requestId});
    if (body.provider === "stripe" && order.status === "pending") return billingJson({ok:true,...await createStripeCheckout(db,order.id,userId)});
    return billingJson({ok:true,order:publicBillingOrder(order)});
  } catch (error) {return billingErrorResponse(error);}
  finally {db.close();}
}

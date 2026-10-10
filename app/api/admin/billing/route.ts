import { z } from "zod";
import { openDb } from "../../../../lib/db";
import { requireAdmin } from "../../../../lib/actor";
import {
  BillingProductInput,RedeemCodeInput,confirmManualOrder,createRedeemCode,getAdminBillingOverview,
  publicBillingOrder,refundManualOrder,revokeMembershipGrant,revokeRedeemCode,saveBillingProduct,
} from "../../../../lib/billing";
import { billingErrorResponse,billingJson,checkBillingWriteOrigin } from "../../../../lib/billingHttp";

export const runtime="nodejs";
export const dynamic="force-dynamic";
const identifier=z.string().min(1).max(200);
const note=z.string().max(500).optional();
const amount=z.number().int().min(1).max(1_000_000_000_000);
const Body=z.discriminatedUnion("action",[
  z.object({action:z.literal("saveProduct"),product:BillingProductInput}).strict(),
  z.object({action:z.literal("confirmOrder"),orderId:identifier,transactionId:identifier,amountMinor:amount,currency:z.string().regex(/^[a-z]{3,6}$/),note}).strict(),
  z.object({action:z.literal("refundOrder"),orderId:identifier,refundId:identifier,amountMinor:amount,note}).strict(),
  RedeemCodeInput.extend({action:z.literal("createCode")}).strict(),
  z.object({action:z.literal("revokeCode"),codeId:identifier}).strict(),
  z.object({action:z.literal("revokeGrant"),grantId:identifier,note}).strict(),
]);
export async function GET(req:Request) {
  const db=openDb(process.env.DASH_DB || "data.sqlite");
  try {
    if (!requireAdmin(req,db)) return billingJson({error:"需要管理令牌"},401);
    return billingJson(getAdminBillingOverview(db));
  } catch (error) {return billingErrorResponse(error);}
  finally {db.close();}
}
export async function POST(req:Request) {
  const db=openDb(process.env.DASH_DB || "data.sqlite");
  try {
    if (!requireAdmin(req,db)) return billingJson({error:"需要管理令牌"},401);
    checkBillingWriteOrigin(req);
    const body=Body.parse(await req.json());
    switch (body.action) {
      case "saveProduct":return billingJson({ok:true,product:saveBillingProduct(db,body.product)});
      case "confirmOrder":return billingJson({ok:true,order:publicBillingOrder(confirmManualOrder(db,body))});
      case "refundOrder":return billingJson({ok:true,...refundManualOrder(db,body)});
      case "createCode": {
        const {action,...input}=body;
        void action;
        return billingJson({ok:true,...createRedeemCode(db,input)});
      }
      case "revokeCode":return billingJson(revokeRedeemCode(db,body.codeId));
      case "revokeGrant":return billingJson(revokeMembershipGrant(db,body.grantId,body.note));
    }
  } catch (error) {return billingErrorResponse(error);}
  finally {db.close();}
}

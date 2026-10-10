import { describe,expect,it,vi } from "vitest";
import { mkdtempSync,rmSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { openDb,type DB } from "./db";
import { expirePlans,getUser,grantPlan,upsertUserByTgChat } from "./users";
import { confirmManualOrder,createBillingOrder,reconcileBillingMembership,saveBillingProduct } from "./billing";

const NOW=1_800_000_000;
const DAY=86400;
function fixture() {
  const dir=mkdtempSync(join(tmpdir(),"billing-concurrency-"));
  const db=openDb(join(dir,"test.sqlite"));
  const other=openDb(join(dir,"test.sqlite"));
  other.pragma("busy_timeout=1");
  const userId=upsertUserByTgChat(db,{chatId:"concurrent"},NOW).id;
  saveBillingProduct(db,{id:"member",name:"Member",plan:"paid",durationDays:30,amountMinor:100,currency:"usd",currencyDecimals:2,
    active:true,manualEnabled:true,manualInstructions:"Operator confirmation",stripePriceId:null,billingMode:"prepaid"},NOW);
  const makeOrder=(requestId:string)=>createBillingOrder(db,{userId,productId:"member",provider:"manual",requestId},NOW);
  const first=makeOrder("request-first-1");
  confirmManualOrder(db,{orderId:first.id,transactionId:"tx_one",amountMinor:100,currency:"usd"},NOW);
  const second=makeOrder("request-second-2");
  const pay=(at:number)=>confirmManualOrder(other,{orderId:second.id,transactionId:"tx_two",amountMinor:100,currency:"usd"},at);
  return {db,other,userId,pay,close(){vi.restoreAllMocks();db.close();other.close();rmSync(dir,{recursive:true,force:true});}};
}
function injectAfterRead(db:DB,pattern:RegExp,method:"get"|"all",attempt:()=>void) {
  const prepare=db.prepare.bind(db);
  let injected=false;
  return vi.spyOn(db,"prepare").mockImplementation(((sql:string)=>{
    const stmt=prepare(sql);
    if(!injected && pattern.test(sql)) {
      const read=stmt[method].bind(stmt);
      vi.spyOn(stmt,method).mockImplementation((...params:unknown[])=>{
        const result=read(...params);
        if(!injected){injected=true;attempt();}
        return result;
      });
    }
    return stmt;
  }) as typeof db.prepare);
}
describe("billing and legacy membership concurrent writers",()=>{
  it("serializes the manual read/calculate/write with a payment on a second connection",()=>{
    vi.stubEnv("BILLING_MANUAL_ENABLED","1");
    const f=fixture();let retry=false;
    try {
      const hook=injectAfterRead(f.db,/FROM users WHERE id = \?/,"get",()=>{
        try{f.pay(NOW+DAY);}catch(error){
          if((error as {code?:string}).code!=="SQLITE_BUSY")throw error;
          retry=true;
        }
      });
      grantPlan(f.db,{id:f.userId,plan:"paid",days:5},NOW+DAY);
      hook.mockRestore();
      if(retry)f.pay(NOW+DAY);
      reconcileBillingMembership(f.db,f.userId,NOW+DAY);
      expect(getUser(f.db,f.userId)?.planUntil).toBe(NOW+65*DAY);
      expect(f.db.prepare("SELECT COUNT(*) AS n FROM billing_membership_grants WHERE source_type='payment' AND revoked_at IS NOT NULL").get()).toEqual({n:0});
    }finally{f.close();vi.unstubAllEnvs();}
  });
  it("does not expire a payment that races with the expiration scan",()=>{
    vi.stubEnv("BILLING_MANUAL_ENABLED","1");
    const f=fixture();let retry=false;
    try {
      const hook=injectAfterRead(f.db,/SELECT id, plan, plan_until FROM users/,"all",()=>{
        try{f.pay(NOW+31*DAY);}catch(error){
          if((error as {code?:string}).code!=="SQLITE_BUSY")throw error;
          retry=true;
        }
      });
      expirePlans(f.db,NOW+31*DAY);
      hook.mockRestore();
      if(retry)f.pay(NOW+31*DAY);
      expect(getUser(f.db,f.userId)).toMatchObject({plan:"paid",planUntil:NOW+61*DAY});
    }finally{f.close();vi.unstubAllEnvs();}
  });
});

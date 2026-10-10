import { afterEach,describe,expect,it,vi } from "vitest";
import { checkBillingWriteOrigin } from "./billingHttp";

afterEach(()=>vi.unstubAllEnvs());
const post=(origin?:string,site?:string)=>new Request("http://localhost:3000/api/me/billing",{
  method:"POST",headers:{"content-type":"application/json",...(origin?{origin}:{}),...(site?{"sec-fetch-site":site}:{})},body:"{}",
});
describe("billing writes behind the configured reverse proxy",()=>{
  it("accepts configured public-origin browser writes when the server request uses localhost",()=>{
    vi.stubEnv("PUBLIC_URL","https://members.example.com/base");
    expect(()=>checkBillingWriteOrigin(post("https://members.example.com","same-origin"))).not.toThrow();
  });
  it("rejects cross-site fetches even without Origin and ignores untrusted forwarded headers",()=>{
    vi.stubEnv("PUBLIC_URL","https://members.example.com");
    expect(()=>checkBillingWriteOrigin(post(undefined,"cross-site"))).toThrow(/origin|site/i);
    expect(()=>checkBillingWriteOrigin(post("https://attacker.example","same-origin"))).toThrow(/origin/i);
    expect(()=>checkBillingWriteOrigin(post("http://localhost:3000","same-origin"))).toThrow(/origin/i);
  });
  it("uses request origin only if PUBLIC_URL is absent or invalid",()=>{
    vi.stubEnv("PUBLIC_URL","javascript:alert(1)");
    expect(()=>checkBillingWriteOrigin(post("http://localhost:3000","same-origin"))).not.toThrow();
    vi.stubEnv("PUBLIC_URL","https://user:password@members.example.com");
    expect(()=>checkBillingWriteOrigin(post("https://members.example.com","same-origin"))).toThrow(/origin/i);
  });
});

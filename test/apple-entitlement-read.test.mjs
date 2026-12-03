import test from 'node:test';
import assert from 'node:assert/strict';
import worker,{BillingAccount} from '../src/worker.mjs';
const endpoint='https://jusspay.internal/entitlements/promptos/apple';
const token='a'.repeat(64),subject='https://appleid.apple.com#fixture';
const until=()=>Math.floor(Date.now()/1000)+120;
const plan=(priceId,entitlements)=>({approved:true,priceId,unitAmount:1000,currency:'usd',interval:'month',termsUrl:'https://merchant.example/terms',entitlements});
function fixture({existing=subject,rows=true,suspended=false}={}){
 const data=new Map();const writes=[],calls=[],accountIds=[];
 if(existing!==null)data.set('subject',existing);
 if(rows){data.set('subscription:promptos',{product:'promptos',priceId:'price_promptosFixture',active:true,until:until()});data.set('subscription:chief',{product:'chief',priceId:'price_chiefFixture',active:true,until:until()});}
 if(suspended)data.set('suspended',{reason:'refund'});
 const storage={get:async k=>structuredClone(data.get(k)),put:async(k,v)=>{writes.push(k);data.set(k,structuredClone(v));},list:async({prefix})=>new Map([...data].filter(([k])=>k.startsWith(prefix)))};
 const env={STRIPE_LIVE:'false',STRIPE_SECRET_KEY:'sk_test_fixture',STRIPE_WEBHOOK_SECRET:'fixture',STRIPE_API_VERSION:'fixture',APP_ORIGIN:'https://merchant.example',TEST_STRIPE_CONFIG:JSON.stringify({approved:true,accountId:'acct_1U4xNyRs4gw4sfJH',verificationReceipt:'fixture only',products:{promptos:'prod_fixture',chief:'prod_fixture2'}}),APPROVED_PLANS:JSON.stringify({promptos:plan('price_promptosFixture',['promptos.personal_prompts']),chief:plan('price_chiefFixture',['chief.private'])}),JUSSPAY_PROMPTOS_APPLE_IDENTITY_ENABLED:'true',JUSSPAY_PROMPTOS_APPLE_ENTITLEMENTS_ENABLED:'true',PROMPTOS_APPLE_AUTH:{fetch:async req=>{calls.push(req.url);return Response.json({subject,audience:'jusspay',product:'promptos',expiresAt:until()});}},AUTH:{fetch:async()=>Response.json({error:'invalid_token'},{status:401})},STRIPE_FETCH:async()=>{assert.fail('entitlement read must not call Stripe');}};
 const account=new BillingAccount({storage},env);
 env.BILLING={idFromName:id=>{accountIds.push(id);return id;},get:()=>account};
 const read=(url=endpoint,method='GET',headers={})=>worker.fetch(new Request(url,{method,headers:{authorization:'Bearer '+token,...headers}}),env);
 return {env,read,data,writes,calls,accountIds,account};
}
test('Apple identity reads only PromptOS entitlements from existing JussPay account',async()=>{const f=fixture();const r=await f.read();assert.equal(r.status,200);assert.equal(r.headers.get('cache-control'),'no-store');const body=await r.json();assert.deepEqual(body.entitlements.map(x=>x.product),['promptos']);assert.deepEqual(body.entitlements[0].entitlements,['promptos.personal_prompts']);assert.deepEqual(f.accountIds,['test:'+subject]);assert.deepEqual(f.writes,[]);});
test('unknown account receives no entitlement and is not created on read',async()=>{const f=fixture({existing:null,rows:false});const r=await f.read();assert.equal(r.status,200);assert.deepEqual(await r.json(),{entitlements:[]});assert.deepEqual(f.writes,[]);});
test('owner mismatch denies read without changing stored owner',async()=>{const f=fixture({existing:'https://appleid.apple.com#other'});assert.equal((await f.read()).status,403);assert.deepEqual(f.writes,[]);});
test('refund suspension, catalog removal and expired subscription deny access',async()=>{const f=fixture({suspended:true});assert.deepEqual(await (await f.read()).json(),{entitlements:[]});const g=fixture();g.env.APPROVED_PLANS='{}';assert.deepEqual(await (await g.read()).json(),{entitlements:[]});const h=fixture();h.data.get('subscription:promptos').until=1;assert.deepEqual(await (await h.read()).json(),{entitlements:[]});});
test('explicit flag, exact private URL and GET required before verifier or storage',async()=>{const f=fixture();f.env.JUSSPAY_PROMPTOS_APPLE_ENTITLEMENTS_ENABLED='false';assert.equal((await f.read()).status,503);f.env.JUSSPAY_PROMPTOS_APPLE_ENTITLEMENTS_ENABLED='true';for(const url of ['https://billing.example/entitlements/promptos/apple',endpoint+'?product=chief'])assert.equal((await f.read(url)).status,404);assert.equal((await f.read(endpoint,'POST')).status,405);assert.deepEqual(f.calls,[]);assert.deepEqual(f.accountIds,[]);});
test('invalid or revoked Apple identity never reaches billing account',async()=>{const f=fixture();assert.equal((await f.read(endpoint,'GET',{authorization:'Bearer invalid'})).status,401);f.env.PROMPTOS_APPLE_AUTH.fetch=async()=>Response.json({error:'revoked'},{status:401});assert.equal((await f.read()).status,401);assert.deepEqual(f.accountIds,[]);assert.deepEqual(f.writes,[]);});
test('opaque Apple session cannot access ordinary billing or another product route',async()=>{const f=fixture();for(const [url,method] of [['https://jusspay.internal/entitlements','GET'],['https://jusspay.internal/portal','POST'],['https://jusspay.internal/checkout','POST']]){const r=await f.read(url,method);assert.ok([401,503].includes(r.status));}assert.deepEqual(f.accountIds,[]);assert.deepEqual(f.calls,[]);});

test('missing identity flag and orphaned rows fail closed without owner creation',async()=>{
 const f=fixture();delete f.env.JUSSPAY_PROMPTOS_APPLE_IDENTITY_ENABLED;
 assert.equal((await f.read()).status,503);assert.deepEqual(f.accountIds,[]);assert.deepEqual(f.calls,[]);
 const g=fixture({existing:null,rows:true});
 assert.deepEqual(await (await g.read()).json(),{entitlements:[]});assert.deepEqual(g.writes,[]);
});
test('caller cancellation stops a stalled verification without reaching billing storage',async()=>{
 const f=fixture();const controller=new AbortController();
 f.env.PROMPTOS_APPLE_AUTH.fetch=async()=>new Promise(()=>{});
 const pending=worker.fetch(new Request(endpoint,{headers:{authorization:'Bearer '+token},signal:controller.signal}),f.env);
 await new Promise(resolve=>setImmediate(resolve));controller.abort();
 const response=await pending;assert.equal(response.status,503);
 assert.deepEqual(f.accountIds,[]);assert.deepEqual(f.writes,[]);
});
test('internal scoped read rejects expired identity without touching account data',async()=>{
 const f=fixture();
 const r=await f.account.fetch(new Request('https://billing.internal/entitlements/promptos/apple',{method:'POST',body:JSON.stringify({subject,expiresAt:1})}));
 assert.equal(r.status,401);assert.deepEqual(f.writes,[]);
});

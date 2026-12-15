import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker.mjs';
const founder='https://identity.example/auth/v1#founder';
const customer='https://identity.example/auth/v1#customer';
const expiry=()=>Math.floor(Date.now()/1000)+60;
function envFor(identity){
 return {FOUNDER_SUBJECT:founder, AUTH:{fetch:async req=>{
  assert.equal(req.url,'https://auth.internal/verify');
  assert.deepEqual(await req.json(),{audience:'jusspay'});
  return Response.json(identity);
 }}};
}
function request(headers={},query=''){
 return new Request('https://jusspay.jussco.company/account/session'+query,{headers});
}
test('guest and spoofed identity headers cannot access session',async()=>{
 const r=await worker.fetch(request({'x-user-id':founder,'x-role':'founder'}),envFor({}));
 assert.equal(r.status,401);
});
test('verified customer cannot claim founder or read founder data',async()=>{
 const r=await worker.fetch(request({authorization:'Bearer customer','x-role':'founder','x-user-id':founder},'?role=founder'),envFor({subject:customer,audience:'jusspay',expiresAt:expiry(),assurance:'aal2',role:'founder',balance:100}));
 assert.equal(r.status,200);
 assert.deepEqual(await r.json(),{authenticated:true,role:'customer'});
 assert.equal(r.headers.get('cache-control'),'private, no-store');
});
test('founder requires configured immutable subject and verified MFA',async()=>{
 for(const assurance of [undefined,'aal1']){
  const r=await worker.fetch(request({authorization:'Bearer founder'}),envFor({subject:founder,audience:'jusspay',expiresAt:expiry(),assurance}));
  assert.equal(r.status,403);
 }
 const identity={subject:founder,audience:'jusspay',expiresAt:expiry(),assurance:'aal2'};
 const r=await worker.fetch(request({authorization:'Bearer founder'}),envFor(identity));
 assert.equal(r.status,200);
 assert.deepEqual(await r.json(),{authenticated:true,role:'founder'});
 const unconfigured=envFor(identity); delete unconfigured.FOUNDER_SUBJECT;
 assert.deepEqual(await (await worker.fetch(request({authorization:'Bearer founder'}),unconfigured)).json(),{authenticated:true,role:'customer'});
});
test('expired, wrong audience, malformed and unavailable identities fail closed',async()=>{
 for(const identity of [{subject:customer,audience:'other',expiresAt:expiry()},{subject:customer,audience:'jusspay',expiresAt:1},{subject:'',audience:'jusspay',expiresAt:expiry()}]){
  assert.equal((await worker.fetch(request({authorization:'Bearer customer'}),envFor(identity))).status,401);
 }
 assert.equal((await worker.fetch(request({authorization:'Bearer customer'}),{})).status,503);
 assert.equal((await worker.fetch(request({authorization:'Bearer customer'}),{AUTH:{fetch:async()=>{throw Error('provider unavailable')}}})).status,503);
});
test('session is read-only and never accessible through ambient cookies',async()=>{
 assert.equal((await worker.fetch(new Request('https://jusspay.jussco.company/account/session',{method:'POST'}),envFor({}))).status,405);
 assert.equal((await worker.fetch(request({cookie:'session=founder'}),envFor({}))).status,401);
});

test('sandbox billing bridge remains isolated from the read-only founder session probe', async()=>{
 const env={...envFor({subject:customer,audience:'jusspay',expiresAt:expiry()}),SITE_BILLING_MODE:'sandbox',BILLING_API:{fetch:async request=>Response.json({path:new URL(request.url).pathname})}};
 const s=await worker.fetch(request({authorization:'Bearer customer'}),env);
 assert.equal(s.status,200);
 assert.deepEqual(await s.json(),{authenticated:true,role:'customer'});
 const bridge=await worker.fetch(new Request('https://jusspay.jussco.company/api/account/catalog'),env);
 assert.equal(bridge.status,200);
 assert.deepEqual(await bridge.json(),{path:'/site-sandbox/catalog'});
 const forbidden=await worker.fetch(new Request('https://jusspay.jussco.company/account/session',{method:'POST',headers:{authorization:'Bearer customer'}}),env);
 assert.equal(forbidden.status,405);
});

test('production Cloudflare account mode verifies the Access assertion, not a caller-selected bearer identity',async()=>{
 const assertion='header.payload.signature';
 let calls=0;
 const env={SITE_ACCOUNT_ACCESS_ENABLED:'true',AUTH:{fetch:async req=>{
  calls++;assert.equal(req.headers.get('authorization'),'Bearer '+assertion);
  return Response.json({subject:'https://fixture.cloudflareaccess.com#customer-one',audience:'jusspay',expiresAt:expiry()});
 }}};
 assert.equal((await worker.fetch(request({authorization:'Bearer forged'}),env)).status,401);
 assert.equal(calls,0);
 const verified=await worker.fetch(request({'cf-access-jwt-assertion':assertion,authorization:'Bearer forged'}),env);
 assert.equal(verified.status,200);
 assert.deepEqual(await verified.json(),{authenticated:true,role:'customer'});
 const account=await worker.fetch(new Request('https://jusspay.jussco.company/account',{headers:{'cf-access-jwt-assertion':assertion}}),env);
 assert.equal(account.status,200);
 assert.match(await account.text(),/Verified account/);
 assert.equal((await worker.fetch(new Request('https://jusspay.jussco.company/account'),env)).status,401);
 assert.equal((await worker.fetch(new Request('https://jusspay.jussco.company/api/account/checkout',{method:'POST'}),env)).status,404);
});

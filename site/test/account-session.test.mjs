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

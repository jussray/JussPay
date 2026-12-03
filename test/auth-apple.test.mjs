import test from 'node:test';
import assert from 'node:assert/strict';
import {verifyPromptosAppleIdentity} from '../src/auth-apple.mjs';
const token='a'.repeat(64),subject='https://appleid.apple.com#fixture',now=1800000000;
const context={product:'promptos',operation:'read_entitlements',clock:()=>now};
const identity={subject,audience:'jusspay',product:'promptos',expiresAt:now+300};
function fixture(response=()=>Response.json(identity)){
  const calls=[];
  const env={JUSSPAY_PROMPTOS_APPLE_IDENTITY_ENABLED:'true',PROMPTOS_APPLE_AUTH:{fetch:async request=>{calls.push(request);return response(request);}}};
  return {env,calls};
}
test('disabled or unbound verifier fails closed without contacting service',async()=>{const f=fixture();for(const env of [{...f.env,JUSSPAY_PROMPTOS_APPLE_IDENTITY_ENABLED:'false'},{JUSSPAY_PROMPTOS_APPLE_IDENTITY_ENABLED:'true'}])assert.equal((await verifyPromptosAppleIdentity(token,env,context)).status,503);assert.equal(f.calls.length,0);});
test('only the PromptOS read-entitlements scope is accepted',async()=>{const f=fixture();for(const ctx of [{...context,product:'chief'},{...context,operation:'checkout'},{...context,operation:'portal'},{...context,operation:'refund'}])assert.equal((await verifyPromptosAppleIdentity(token,f.env,ctx)).status,403);assert.equal(f.calls.length,0);});
test('private verifier request and response preserve scoped identity only',async()=>{const f=fixture();const r=await verifyPromptosAppleIdentity(token,f.env,context);assert.equal(r.status,200);assert.deepEqual(await r.json(),identity);assert.equal(r.headers.get('cache-control'),'no-store');assert.equal(f.calls[0].url,'https://promptos-apple-auth.internal/verify');assert.equal(f.calls[0].method,'POST');assert.equal(f.calls[0].headers.get('authorization'),'Bearer '+token);assert.equal(f.calls[0].redirect,'manual');assert.deepEqual(await f.calls[0].json(),{audience:'jusspay',product:'promptos'});});
test('invalid token cannot reach upstream',async()=>{const f=fixture();for(const invalid of ['bad','a'.repeat(65),'a.b.c',null])assert.equal((await verifyPromptosAppleIdentity(invalid,f.env,context)).status,401);assert.equal(f.calls.length,0);});
test('wrong audience, product, issuer, expiry or extra authority fails closed',async()=>{for(const changes of [{audience:'other'},{product:'chief'},{subject:'https://accounts.google.com#fixture'},{expiresAt:now},{expiresAt:now+901},{paid:true}]){const f=fixture(()=>Response.json({...identity,...changes}));assert.equal((await verifyPromptosAppleIdentity(token,f.env,context)).status,401);}});
test('upstream denial, outage and redirect grant no identity or entitlements',async()=>{for(const status of [401,403,503,302]){const f=fixture(()=>new Response(null,{status}));const r=await verifyPromptosAppleIdentity(token,f.env,context);assert.equal(r.status,status===401||status===403?401:503);assert.equal((await r.json()).subject,undefined);}const f=fixture(()=>{throw Error('sensitive provider details')});const r=await verifyPromptosAppleIdentity(token,f.env,context);assert.equal(r.status,503);assert.doesNotMatch(await r.text(),/sensitive provider details/);});

test('a stalled verifier cannot leave a billing identity decision pending', {timeout:120}, async()=>{
  const controller=new AbortController();
  const f=fixture(()=>new Promise(()=>{}));
  const pending=verifyPromptosAppleIdentity(token,f.env,{...context,deadline:controller.signal});
  await new Promise(resolve=>setImmediate(resolve));
  controller.abort();
  const result=await pending;
  assert.equal(result.status,503);
  assert.deepEqual(await result.json(),{error:'identity_unavailable'});
  assert.equal(f.calls[0].signal.aborted,true);
});

test('a response whose body never finishes is cancelled and never grants identity', {timeout:250}, async()=>{
  const controller=new AbortController();
  let cancelled=false;
  const f=fixture(()=>new Response(new ReadableStream({cancel(){cancelled=true;}})));
  const pending=verifyPromptosAppleIdentity(token,f.env,{...context,deadline:controller.signal});
  await new Promise(resolve=>setImmediate(resolve));
  controller.abort();
  const result=await pending;
  assert.equal(result.status,503);
  assert.deepEqual(await result.json(),{error:'identity_unavailable'});
  assert.equal(cancelled,true);
});

test('private binding compatible redirect mode and all redirect statuses fail closed',async()=>{
  const compatible=fixture(request=>{
    if(request.redirect!=='manual')throw Error('Unsupported service binding redirect mode');
    return Response.json(identity);
  });
  assert.equal((await verifyPromptosAppleIdentity(token,compatible.env,context)).status,200);
  for(const status of [301,302,303,307,308]){
    const f=fixture(()=>new Response(null,{status,headers:{location:'https://untrusted.invalid/verify'}}));
    const result=await verifyPromptosAppleIdentity(token,f.env,context);
    assert.equal(result.status,503);
    assert.deepEqual(await result.json(),{error:'identity_unavailable'});
    assert.equal(f.calls.length,1);
    assert.equal(f.calls[0].redirect,'manual');
  }
});

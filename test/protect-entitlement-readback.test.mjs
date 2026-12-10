import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/worker.mjs';
const issuer='https://fixture.supabase.co/auth/v1';
const subject=issuer+'#aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const until=Math.floor(Date.now()/1000)+3600;
function fixture(rows,verified=subject){
  const calls=[];
  const env={STRIPE_LIVE:'true',PROTECT_ENTITLEMENT_ENABLED:'true',PROTECT_ENTITLEMENT_ISSUER:issuer,
    AUTH:{fetch:async req=>{assert.equal(req.headers.get('authorization'),'Bearer fixture-token');return Response.json({subject:verified,audience:'jusspay',expiresAt:until});}},
    BILLING:{idFromName(name){calls.push(name);return name;},get(){return {fetch:async req=>{
      assert.equal((await req.json()).subject,subject);return Response.json({entitlements:rows});}};}}};
  return {env,calls};
}
function req(path='/entitlements/protect-one',token='fixture-token',method='GET'){
  return new Request('https://billing.example'+path,{method,headers:token?{authorization:'Bearer '+token}:{}});
}
test('Protect readback is live, subject-scoped, and model-specific',async()=>{
  for(const [path,product,code] of [['/entitlements/protect-one','protect_one','protect.one'],['/entitlements/protect-two','protect_two_business','protect.two']]){
    const {env,calls}=fixture([{product,entitlements:[code],until}]);
    const res=await worker.fetch(req(path),env);
    assert.equal(res.status,200);
    assert.equal((await res.json()).status,'active');
    assert.equal(res.headers.get('cache-control'),'no-store');
    assert.deepEqual(calls,['live:'+subject]);
  }
});
test('wrong model, expired access and wrong entitlement remain inactive',async()=>{
  for(const row of [{product:'protect_two',entitlements:['protect.one'],until},{product:'protect_one',entitlements:['protect.two'],until},{product:'protect_one',entitlements:['protect.one'],until:1}]){
    const {env}=fixture([row]);const res=await worker.fetch(req(),env);
    assert.equal(res.status,200);assert.equal((await res.json()).status,'inactive');
  }
});
test('disabled, test-mode, unauthenticated and wrong-issuer requests cannot read ledger',async()=>{
  for(const [request,verified,overrides] of [[req(),subject,{PROTECT_ENTITLEMENT_ENABLED:'false'}],[req(),subject,{STRIPE_LIVE:'false'}],[req(undefined,null),subject,{}],[req(), 'https://other.supabase.co/auth/v1#aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',{}],[req('/entitlements/protect-one?subject=other'),subject,{}],[req(undefined,'fixture-token','POST'),subject,{}]]){
    const {env,calls}=fixture([],verified);
    assert.ok((await worker.fetch(request,{...env,...overrides})).status>=400);assert.deepEqual(calls,[]);
  }
});
test('malformed ledger fails closed',async()=>{
  const {env}=fixture(null);assert.equal((await worker.fetch(req(),env)).status,503);
});

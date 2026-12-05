import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/worker.mjs';
const issuer='https://fixture.supabase.co/auth/v1';
const userId='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const subject=issuer+'#'+userId;
const code='thinktank.fixture_access';
const until=Math.floor(Date.now()/1000)+3600;
function fixture(rows=[{product:'thinktank',entitlements:[code],until}],verified=subject){
  const calls=[];
  const env={STRIPE_LIVE:'true',THINK_TANK_ENTITLEMENT_ENABLED:'true',
    THINK_TANK_ENTITLEMENT_ISSUER:issuer,THINK_TANK_ENTITLEMENT_CODE:code,
    AUTH:{fetch:async req=>{
      assert.equal(req.headers.get('authorization'),'Bearer fixture-token');
      assert.deepEqual(await req.json(),{audience:'jusspay'});
      return Response.json({subject:verified,audience:'jusspay',expiresAt:until});
    }},
    BILLING:{idFromName(name){calls.push(name);return name;},get(){return {fetch:async req=>{
      assert.equal((await req.json()).subject,subject);
      return Response.json({entitlements:rows});
    }};}}
  };return {env,calls};
}
function req(path='/entitlements/thinktank',method='GET',token='fixture-token'){
  return new Request('https://billing.example'+path,{method,headers:token?{authorization:'Bearer '+token}:{}});
}
test('Think Tank readback uses only a verified visitor subject and the configured live product',async()=>{
  const {env,calls}=fixture();
  const res=await worker.fetch(req(),env);
  assert.equal(res.status,200);
  assert.deepEqual(await res.json(),{subject,product:'thinktank',entitlement:code,mode:'live',status:'active',paidThrough:until});
  assert.deepEqual(calls,['live:'+subject]);
  assert.equal(res.headers.get('cache-control'),'no-store');
});
test('wrong issuer, unverified subject, disabled bridge and test mode cannot read the ledger',async()=>{
  for(const [request,verified,overrides] of [
    [req(), 'https://other.supabase.co/auth/v1#'+userId, {}],
    [req(), 'sites:thinktank:'+userId, {}],
    [req(), issuer+'#invalid', {}],
    [req(), subject, {STRIPE_LIVE:'false'}],
    [req(), subject, {THINK_TANK_ENTITLEMENT_ENABLED:'false'}],
    [req('/entitlements/thinktank?userId=other'),subject,{}],
    [req('/entitlements/thinktank','GET',null),subject,{}],
  ]){
    const {env,calls}=fixture(undefined,verified);
    assert.ok((await worker.fetch(request,{...env,...overrides})).status>=400);
    assert.deepEqual(calls,[]);
  }
});
test('another product, expired access and a wrong entitlement never grant Think Tank access',async()=>{
  for(const rows of [[],[{product:'chief',entitlements:[code],until}],[{product:'thinktank',entitlements:['thinktank.other'],until}],[{product:'thinktank',entitlements:[code],until:1}]]){
    const {env}=fixture(rows);
    const res=await worker.fetch(req(),env);
    assert.equal(res.status,200);
    assert.equal((await res.json()).status,'inactive');
  }
});

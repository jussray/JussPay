import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/worker.mjs';
import {combinedEnv} from './harness.mjs';

const issuer='https://fixture.supabase.co/auth/v1';
const userId='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const key='fixture_only_not_a_real_secret_0123456789abcdefghij';
const entitlement='fcr.fixture_access';
const until=Math.floor(Date.now()/1000)+3600;
const endpoint='https://billing.example/entitlements/fcr';
function fixture(rows=[{product:'fcr',entitlements:[entitlement],until}]){
  const calls=[];
  const env={
    STRIPE_LIVE:'true',
    FCR_ENTITLEMENT_BRIDGE_ENABLED:'true',
    FCR_ENTITLEMENT_BRIDGE_KEY:key,
    FCR_ENTITLEMENT_ISSUER:issuer,
    FCR_ENTITLEMENT_CODE:entitlement,
    BILLING:{idFromName(name){calls.push(name);return name;},get(){return {fetch:async request=>{
      calls.push(new URL(request.url).pathname);
      const body=await request.json();
      assert.equal(body.subject,issuer+'#'+userId);
      return Response.json({entitlements:rows});
    }};}}
  };
  return {env,calls};
}
function req(body={issuer,userId},token=key,method='POST'){
  return new Request(endpoint,{method,headers:{authorization:'Bearer '+token,'content-type':'application/json'},...(method==='POST'?{body:JSON.stringify(body)}:{})});
}
test('FCR readback authenticates the scoped server and resolves only the issuer-qualified live subject',async()=>{
  const {env,calls}=fixture();
  const res=await worker.fetch(req(),env);
  assert.equal(res.status,200);
  assert.deepEqual(await res.json(),{issuer,userId,product:'fcr',entitlement,mode:'live',status:'active',paidThrough:until});
  assert.deepEqual(calls,['live:'+issuer+'#'+userId,'/entitlements']);
  assert.equal(res.headers.get('cache-control'),'no-store');
});
test('wrong key, wrong issuer, invalid ID, caller product and non-live mode cannot reach billing storage',async()=>{
  for(const [request,overrides] of [
    [req({issuer,userId},'wrong'),{}],
    [req({issuer:'https://other.supabase.co/auth/v1',userId}),{}],
    [req({issuer,userId:'wrong'}),{}],
    [req({issuer,userId,product:'chief'}),{}],
    [req(),{STRIPE_LIVE:'false'}],
    [req(),{FCR_ENTITLEMENT_BRIDGE_ENABLED:'false'}],
    [req(),{FCR_ENTITLEMENT_CODE:'chief.fixture_access'}],
    [req(undefined,key,'GET'),{}]
  ]){
    const {env,calls}=fixture();
    assert.ok((await worker.fetch(request,{...env,...overrides})).status>=400);
    assert.deepEqual(calls,[]);
  }
});
test('expired, wrong product and wrong entitlement never grant paid access',async()=>{
  for(const rows of [[],[{product:'chief',entitlements:[entitlement],until}],[{product:'fcr',entitlements:['fcr.other'],until}],[{product:'fcr',entitlements:[entitlement],until:1}]]){
    const {env}=fixture(rows);
    const res=await worker.fetch(req(),env);
    assert.equal(res.status,200);
    assert.equal((await res.json()).status,'inactive');
  }
});
test('billing storage error fails closed rather than returning inactive or active',async()=>{
  const {env}=fixture();
  env.BILLING.get=()=>({fetch:async()=>new Response('unavailable',{status:503})});
  assert.equal((await worker.fetch(req(),env)).status,503);
});

test('live FCR standard row cannot establish paid membership without provider receipt evidence',async()=>{
  const subject=issuer+'#'+userId;
  const {env,state,billing}=combinedEnv({subject});
  Object.assign(env,{STRIPE_LIVE:'true',FCR_STANDARD_SANDBOX_ENABLED:'false',
    FCR_ENTITLEMENT_BRIDGE_ENABLED:'true',FCR_ENTITLEMENT_BRIDGE_KEY:key,
    FCR_ENTITLEMENT_ISSUER:issuer,FCR_ENTITLEMENT_CODE:entitlement,
    APPROVED_PLANS:JSON.stringify({fcr:{approved:true,priceId:'price_liveFixture',unitAmount:1500,currency:'usd',interval:'month',termsUrl:'https://fixture.example/terms',entitlements:[entitlement]}})});
  const inactive=await worker.fetch(req(),env);
  assert.equal(inactive.status,200);
  assert.equal((await inactive.json()).status,'inactive');
  await state.storage.put('subscription:sub_unpaid',{product:'fcr',active:true,priceId:'price_liveFixture',until});
  // Generic user readback must also suppress unverified live FCR rows.
  assert.deepEqual(await billing.readEntitlements(false),[]);
  const res=await worker.fetch(req(),env);
  assert.equal(res.status,503);
  assert.equal((await res.json()).error,'membership_unavailable');
});

test('legacy live FCR introductory receipt cannot establish a verified paid entitlement',async()=>{
  const subject=issuer+'#'+userId;
  const {env,state,billing}=combinedEnv({subject});
  Object.assign(env,{STRIPE_LIVE:'true',FCR_STANDARD_SANDBOX_ENABLED:'false',
    FCR_ENTITLEMENT_BRIDGE_ENABLED:'true',FCR_ENTITLEMENT_BRIDGE_KEY:key,
    FCR_ENTITLEMENT_ISSUER:issuer,FCR_ENTITLEMENT_CODE:entitlement,
    APPROVED_PLANS:JSON.stringify({fcr:{approved:true,priceId:'price_liveFixture',unitAmount:1500,currency:'usd',interval:'month',termsUrl:'https://fixture.example/terms',entitlements:[entitlement],intro:{approved:true,firstInvoiceAmountMinor:100,couponId:'coupon_fixture',renewalConsentRequired:true,tax:{behavior:'inclusive',productCode:'txcd_12345678'}}}})});
  await state.storage.put('customer','cus_fixture');
  await state.storage.put('subscription:sub_legacy',{product:'fcr',active:true,priceId:'price_liveFixture',until});
  await state.storage.put('introVerified:sub_legacy',{customer:'cus_fixture',priceId:'price_liveFixture',couponId:'coupon_fixture',amountPaid:100,taxCode:'txcd_12345678'});
  assert.deepEqual(await billing.readEntitlements(false),[]);
  const res=await worker.fetch(req(),env);
  assert.equal(res.status,503);
  assert.equal((await res.json()).error,'membership_unavailable');
});

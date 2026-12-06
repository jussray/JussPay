import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/worker.mjs';
import {combinedEnv} from './harness.mjs';

const plan={approved:true,priceId:'price_fixture',unitAmount:499,currency:'usd',interval:'month',
  termsUrl:'https://merchant.example/terms',entitlements:['protect.fixture'],
  intro:{approved:true,firstInvoiceAmountMinor:100,couponId:'coupon_fixture',renewalConsentRequired:true,
    tax:{behavior:'inclusive',productCode:'txcd_10105001'}}};
const consent={acceptsTerms:true,acceptsAutomaticRenewal:true,firstInvoiceAmountMinor:100,
  renewalAmountMinor:499,interval:'month',termsUrl:plan.termsUrl};
function fixture(){
  const h=combinedEnv({subject:'mapping-fixture'});
  Object.assign(h.env,{STRIPE_LIVE:'true',STRIPE_SECRET_KEY:'rk_live_fixture',LIVE_INTRODUCTORY_OFFERS_ENABLED:'true',
    APPROVED_PLANS:JSON.stringify({protect_one:plan})});
  const calls=[];
  h.env.STRIPE_FETCH=async(url)=>{calls.push(url);throw Error('unexpected provider call');};
  return {...h,calls};
}
test('catalog never advertises an unmapped live product as purchasable',async()=>{
  const h=fixture();
  const r=await worker.fetch(new Request('https://app.example/catalog'),h.env);
  assert.equal(r.status,200);
  const row=(await r.json()).find(x=>x.id==='protect_one');
  assert.equal(row.offerConfigured,true);
  assert.equal(row.purchaseStatus,'unavailable');
  assert.equal(row.providerAvailabilityVerified,false);
  assert.deepEqual(h.calls,[]);
});
test('unmapped live product cannot create a provider customer or checkout',async()=>{
  const h=fixture();
  const r=await worker.fetch(new Request('https://app.example/checkout',{method:'POST',
    headers:{authorization:'Bearer fixture','content-type':'application/json'},
    body:JSON.stringify({product:'protect_one',introConsent:consent})}),h.env);
  assert.equal(r.status,503);
  assert.equal((await r.json()).error,'product_mapping_required');
  assert.deepEqual(h.calls,[]);
  assert.equal(await h.state.storage.get('customer'),undefined);
});

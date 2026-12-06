import test from 'node:test';
import assert from 'node:assert/strict';
import worker,{catalogOfferAvailable,siteSandboxOfferAvailable} from '../src/worker.mjs';
import {combinedEnv} from './harness.mjs';

const plan={approved:true,priceId:'price_chief_test',unitAmount:2900,currency:'usd',
  interval:'month',termsUrl:'https://merchant.example/terms',entitlements:['chief.personal']};
function fixture(){
 const h=combinedEnv({subject:'site-user'});
 const mappings=JSON.parse(h.env.TEST_STRIPE_CONFIG);
 mappings.products.chief='prod_chief_sandbox_test';
 h.env.TEST_STRIPE_CONFIG=JSON.stringify(mappings);
 h.env.APPROVED_PLANS=JSON.stringify({chief:plan});
 h.env.INTRODUCTORY_OFFERS_ENABLED='false';
 let providerCalls=0;
 h.env.STRIPE_FETCH=async()=>{providerCalls++;throw Error('Provider must not be called');};
 return {env:h.env,providerCalls:()=>providerCalls};
}
const incoming=(path,method='GET',body)=>new Request('https://sandbox.example'+path,{
 method,headers:{authorization:'Bearer verified.site.user',...(body?{'content-type':'application/json'}:{})},
 ...(body?{body:JSON.stringify(body)}:{})
});
test('customer-facing site cannot advertise an ordinary non-$1 subscription',async()=>{
 const {env,providerCalls}=fixture();
 assert.equal(catalogOfferAvailable('chief',plan,env),true,'legacy direct sandbox testing is unaffected');
 assert.equal(siteSandboxOfferAvailable('chief',plan,env),false);
 const direct=await worker.fetch(incoming('/catalog'),env);
 const site=await worker.fetch(incoming('/site-sandbox/catalog'),env);
 assert.equal(direct.status,200);
 assert.equal(site.status,200);
 assert.equal((await direct.json()).find(x=>x.id==='chief').purchaseStatus,'requires_provider_validation');
 assert.equal((await site.json()).find(x=>x.id==='chief').purchaseStatus,'unavailable');
 assert.equal(providerCalls(),0);
});
test('site sandbox checkout without an approved $1 intro cannot create Stripe customer or session',async()=>{
 const {env,providerCalls}=fixture();
 const res=await worker.fetch(incoming('/site-sandbox/checkout','POST',{product:'chief'}),env);
 assert.equal(res.status,503);
 assert.equal((await res.json()).error,'introductory_offer_required');
 assert.equal(providerCalls(),0);
});
test('site sandbox rejects missing/disabled introductory tax configuration before provider',async()=>{
 const {env,providerCalls}=fixture();
 const intro={approved:true,firstInvoiceAmountMinor:100,couponId:'coupon_once',
  renewalConsentRequired:true,tax:{behavior:'inclusive',productCode:'txcd_10105001'}};
 env.APPROVED_PLANS=JSON.stringify({chief:{...plan,intro}});
 assert.equal(siteSandboxOfferAvailable('chief',{...plan,intro},env),false);
 const res=await worker.fetch(incoming('/site-sandbox/checkout','POST',{product:'chief'}),env);
 assert.equal(res.status,503);
 assert.equal((await res.json()).error,'introductory_offer_required');
 assert.equal(providerCalls(),0);
});

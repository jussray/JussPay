import test from 'node:test';
import assert from 'node:assert/strict';
import worker,{plans,catalogOfferAvailable,siteSandboxOfferAvailable} from '../src/worker.mjs';
import {combinedEnv} from './harness.mjs';

const plan={approved:true,priceId:'price_chieftest',unitAmount:2900,currency:'usd',
  interval:'month',termsUrl:'https://merchant.example/terms',entitlements:['chief.personal']};
function fixture(){
 const h=combinedEnv({subject:'site-user'});
 const mappings=JSON.parse(h.env.TEST_STRIPE_CONFIG);
 mappings.products.chief='prod_chiefSandbox01';
 h.env.TEST_STRIPE_CONFIG=JSON.stringify(mappings);
 h.env.APPROVED_PLANS=JSON.stringify({chief:plan});
 h.env.INTRODUCTORY_OFFERS_ENABLED='false';
 assert.deepEqual(plans(h.env).chief,plan,'fixture must satisfy the existing catalog contract before testing introductory eligibility');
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

test('approved $1 introduction is offered and forwarded to billing without a provider call',async()=>{
 const {env,providerCalls}=fixture();
 const intro={approved:true,firstInvoiceAmountMinor:100,couponId:'coupon_once',
   renewalConsentRequired:true,tax:{behavior:'inclusive',productCode:'txcd_10105001'}};
 const approved={...plan,intro};
 env.APPROVED_PLANS=JSON.stringify({chief:approved});
 env.INTRODUCTORY_OFFERS_ENABLED='true';
 const forwarded=[];
 env.BILLING={idFromName:key=>key,get:()=>({fetch:async request=>{
   forwarded.push({path:new URL(request.url).pathname,body:await request.json()});
   return Response.json({testOnly:true});
 }})};
 assert.equal(siteSandboxOfferAvailable('chief',approved,env),true);
 const catalog=await worker.fetch(incoming('/site-sandbox/catalog'),env);
 assert.equal(catalog.status,200);
 assert.equal((await catalog.json()).find(x=>x.id==='chief').purchaseStatus,'requires_provider_validation');
 const consent={acceptsTerms:true,acceptsAutomaticRenewal:true,firstInvoiceAmountMinor:100,
   renewalAmountMinor:2900,interval:'month',termsUrl:plan.termsUrl};
 const res=await worker.fetch(incoming('/site-sandbox/checkout','POST',{product:'chief',introConsent:consent}),env);
 assert.equal(res.status,200);
 assert.equal((await res.json()).testOnly,true);
 assert.deepEqual(forwarded,[{path:'/checkout',body:{product:'chief',introConsent:consent,subject:'site-user'}}]);
 assert.equal(providerCalls(),0);
});

test('sandbox catalog still denies an approved $1 offer without a Stripe product mapping',async()=>{
 const {env,providerCalls}=fixture();
 const mappings=JSON.parse(env.TEST_STRIPE_CONFIG);
 delete mappings.products.chief;
 env.TEST_STRIPE_CONFIG=JSON.stringify(mappings);
 env.APPROVED_PLANS=JSON.stringify({chief:{...plan,intro:{approved:true,firstInvoiceAmountMinor:100,couponId:'coupon_once',
   renewalConsentRequired:true,tax:{behavior:'inclusive',productCode:'txcd_10105001'}}}});
 env.INTRODUCTORY_OFFERS_ENABLED='true';
 const response=await worker.fetch(incoming('/site-sandbox/catalog'),env);
 assert.equal(response.status,200);
 assert.equal((await response.json()).find(x=>x.id==='chief').purchaseStatus,'unavailable');
 assert.equal(providerCalls(),0);
});

test('site checkout rejects a missing provider mapping before touching the billing ledger',async()=>{
 const {env,providerCalls}=fixture();
 const mappings=JSON.parse(env.TEST_STRIPE_CONFIG);
 delete mappings.products.chief;
 env.TEST_STRIPE_CONFIG=JSON.stringify(mappings);
 env.APPROVED_PLANS=JSON.stringify({chief:{...plan,intro:{approved:true,firstInvoiceAmountMinor:100,couponId:'coupon_once',
   renewalConsentRequired:true,tax:{behavior:'inclusive',productCode:'txcd_10105001'}}}});
 env.INTRODUCTORY_OFFERS_ENABLED='true';
 let ledgerCalls=0;
 env.BILLING={idFromName:key=>key,get:()=>{ledgerCalls++;return {fetch:async()=>Response.json({unexpected:true})};}};
 const response=await worker.fetch(incoming('/site-sandbox/checkout','POST',{product:'chief'}),env);
 assert.equal(response.status,503);
 assert.equal((await response.json()).error,'product_mapping_required');
 assert.equal(ledgerCalls,0);
 assert.equal(providerCalls(),0);
});

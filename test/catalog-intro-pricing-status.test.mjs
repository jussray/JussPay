import test from 'node:test';
import assert from 'node:assert/strict';
import worker,{PRODUCT_IDS,catalogOfferAvailable} from '../src/worker.mjs';
import {combinedEnv} from './harness.mjs';

const termsUrl='https://foundercontrolroom.org/fixture-terms';
const generic={approved:true,priceId:'price_fixture',unitAmount:1900,currency:'usd',interval:'month',termsUrl,entitlements:['promptos.personal_prompts'],intro:{approved:true,firstInvoiceAmountMinor:100,couponId:'coupon_fixture',renewalConsentRequired:true,tax:{behavior:'inclusive',productCode:'txcd_10105001'}}};
const exclusive={...generic,unitAmount:1500,entitlements:['fcr.fixture_access'],intro:{...generic.intro,tax:{behavior:'exclusive',productCode:'txcd_10105001'}}};
async function get({product='promptos',live=false,plan=generic,flags={},route='/catalog'}={}){
 const {env}=combinedEnv({subject:'fixture'});
 Object.assign(env,{STRIPE_LIVE:String(live),STRIPE_SECRET_KEY:live?'sk_live_fixture':'sk_test_fixture',PAYMENTS_ENABLED:'true',APPROVED_REFUND_POLICY:'account_hold',INTRODUCTORY_OFFERS_ENABLED:'true',APPROVED_PLANS:JSON.stringify({[product]:plan}),...flags});
 let reads=0;env.STRIPE_FETCH=async()=>{reads++;throw Error('catalog cannot call provider');};
 const r=await worker.fetch(new Request('https://billing.example'+route),env);
 assert.equal(r.status,200);
 const row=(await r.json()).find(x=>x.id===product);assert.equal(reads,0);return {row,env};
}
function assertPricing(row,expected){
 assert.equal(row.purchaseStatus,expected);
 assert.equal(row.providerAvailabilityVerified,false);
 assert.equal(row.offerConfigured,true);
 assert.equal(row.introOffer!==undefined,expected==='requires_provider_validation','unavailable configured terms must not appear as executable introOffer');
 assert.equal(row.introPricing.configuredPricingApproved,true);
 assert.equal(row.introPricing.purchaseStatus,expected);
 assert.equal(row.introPricing.providerAvailabilityVerified,false);
 assert.equal(row.introPricing.checkoutReady,false);
}
test('paused approved sandbox pricing remains visible as configured terms, never as executable introOffer',async()=>{
 for(const flags of [{PAYMENTS_ENABLED:'false'},{INTRODUCTORY_OFFERS_ENABLED:'false'},{APPROVED_REFUND_POLICY:'pending'}]){
  const {row}=await get({flags});assertPricing(row,'unavailable');
  assert.equal(row.introPricing.firstInvoiceAmountMinor,100);assert.equal(row.introPricing.renewalAmountMinor,1900);
 }
});
test('eligible sandbox keeps introOffer compatibility but not provider proof',async()=>{
 const {row}=await get();assertPricing(row,'requires_provider_validation');
 assert.equal(row.introOffer.firstInvoiceAmountMinor,100);assert.equal(row.introOffer.billingMode,'test');
});
const fcrFlags={FCR_INTRO_EXCLUSIVE_ENABLED:'true',FCR_INTRO_EXCLUSIVE_MODE:'live',FCR_INTRO_EXCLUSIVE_TERMS_URL:termsUrl,FCR_INTRO_EXCLUSIVE_TAX_CODE:'txcd_10105001',FCR_INTRO_EXCLUSIVE_TAX_REGISTRATION_ID:'taxreg_fixture',FCR_ENTITLEMENT_CODE:'fcr.fixture_access',FCR_ENTITLEMENT_ISSUER:'https://fixture.supabase.co/auth/v1',FCR_ENTITLEMENT_BRIDGE_ENABLED:'true',FCR_ENTITLEMENT_BRIDGE_KEY:'x'.repeat(48),LIVE_INTRODUCTORY_OFFERS_ENABLED:'false',INTRODUCTORY_OFFERS_ENABLED:'false'};
test('separate existing FCR exclusive terms preserve subtotal and product-specific authority',async()=>{
 const {row,env}=await get({product:'fcr',live:true,plan:exclusive,flags:fcrFlags});assert.equal(catalogOfferAvailable('fcr',exclusive,env),true);
 assertPricing(row,'requires_provider_validation');
 assert.equal(row.introPricing.firstInvoiceSubtotalMinor,100);assert.equal(row.introPricing.taxAddedAtCheckout,true);assert.equal(row.introPricing.totalKnown,false);assert.equal(row.introPricing.firstInvoiceAmountMinor,undefined);
});
test('disabled FCR product-specific gate never exposes executable introOffer',async()=>{
 const {row}=await get({product:'fcr',live:true,plan:exclusive,flags:{...fcrFlags,FCR_INTRO_EXCLUSIVE_ENABLED:'false'}});
 assertPricing(row,'unavailable');assert.equal(row.introPricing.firstInvoiceSubtotalMinor,100);
});
test('generic live flag alone never exposes an executable introductory offer',async()=>{
 const {row}=await get({live:true,flags:{LIVE_INTRODUCTORY_OFFERS_ENABLED:'true'}});assertPricing(row,'unavailable');
});
test('unconfigured entries never invent pricing',async()=>{
 const {row}=await get({flags:{APPROVED_PLANS:'{}'}});
 assert.equal(row.offerConfigured,false);assert.equal(row.purchaseStatus,'unavailable');assert.equal(row.introOffer,undefined);assert.equal(row.introPricing,undefined);
});

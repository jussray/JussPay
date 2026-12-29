import test from 'node:test';
import assert from 'node:assert/strict';
import {auditJussPayProduction} from '../scripts/production-readiness.mjs';

const text=(name,value='true')=>({name,type:'plain_text',text:value});
const secret=name=>({name,type:'secret_text'});
const svc=(name,service)=>({name,type:'service',service});
const durable=name=>({name,type:'durable_object_namespace'});
const routes=['/health*','/webhook*','/portal*','/entitlements*','/jbh/*','/subscriptions/*','/truthweaver/*','/orders/*','/version*','/catalog*','/checkout*','/offer*','/v1/*'];
function legacyFixture(){return {
  core:[text('RELEASE_SHA','a'.repeat(40)),text('STRIPE_LIVE'),text('PAYMENTS_ENABLED'),text('LIVE_INTRODUCTORY_OFFERS_ENABLED','false'),text('APPROVED_REFUND_POLICY','account_hold'),text('APP_ORIGIN','https://jusspay.jussco.company'),text('APPROVED_PLANS',JSON.stringify({chief:{approved:true,priceId:'price_fixture',unitAmount:1000,currency:'usd',interval:'month',termsUrl:'https://merchant.example/terms',entitlements:['chief']},fcr:{approved:true,priceId:'price_fcrfixture',unitAmount:1900,currency:'usd',interval:'month',termsUrl:'https://merchant.example/terms',entitlements:['fcr.member']}})),text('FCR_ENTITLEMENT_BRIDGE_ENABLED'),secret('FCR_ENTITLEMENT_BRIDGE_KEY'),text('FCR_ENTITLEMENT_ISSUER','https://fcr-project.supabase.co/auth/v1'),text('FCR_ENTITLEMENT_CODE','fcr.member'),secret('STRIPE_SECRET_KEY'),secret('STRIPE_WEBHOOK_SECRET'),secret('STRIPE_API_VERSION'),svc('AUTH','jusspay-auth'),durable('BILLING'),durable('JBH_ORDERS'),svc('JBH_PRIVATE_WORKER','jbh-private-payment-control'),text('JBH_STRIPE_LIVE'),text('JBH_ORDERS_ENABLED'),text('JBH_LIVE_CHARGES_APPROVED','false'),secret('JBH_FOUNDER_LIVE_APPROVAL'),secret('JBH_LIVE_EMERGENCY_STATE'),text('JBH_PERSISTENT_PRICES_ENABLED'),text('JBH_AUTOMATIC_TAX_ENABLED'),secret('JBH_CATALOG'),secret('JBH_STRIPE_PRICE_MAP'),secret('JBH_SHIPPING'),secret('JBH_VENDOR_SALES_AUTHORITY'),secret('JBH_STOREFRONT_KEY'),secret('JBH_OWNER_KEY'),secret('JBH_STRIPE_SECRET_KEY'),secret('JBH_STRIPE_WEBHOOK_SECRET'),secret('JBH_STRIPE_API_VERSION'),text('JBH_PRIVATE_LIVE_RECEIPTS_ENABLED'),secret('JBH_PRIVATE_LIVE_RECEIPT_SECRET')],
  site:[svc('AUTH','jusspay-auth')],auth:[text('PROMPTOS_GOOGLE_CLIENT_ID','google-client-id')],
  receiver:[text('JBH_JUSSPAY_LIVE_RECEIPTS_ENABLED'),secret('JBH_JUSSPAY_LIVE_RECEIPT_SECRET'),secret('DATABASE_URL'),secret('JBH_LIVE_AUTHORITY_DATABASE_URL'),svc('JUSSPAY','jusspay')],
  storefront:[text('JBH_COMMERCE_PROVIDER','jusspay'),text('JBH_JUSSPAY_LIVE_ENABLED'),svc('JBH_JUSSPAY','jusspay'),secret('JBH_JUSSPAY_VARIANT_SKUS'),secret('JBH_JUSSPAY_STOREFRONT_KEY'),secret('JBH_STRIPE_APPROVED_OFFERS'),secret('JBH_STRIPE_COMMERCE_MODE')],
  routes:[{pattern:'jusspay.jussco.company/*',script:'jusspay-public'},...routes.map(r=>({pattern:'jusspay.jussco.company'+r,script:'jusspay'}))],
  deployed:{jusspay:true,'jusspay-public':true,'jusspay-auth':true,'jbh-private-payment-control':true,'jussbeautifulhair-site':true}
};}

test('all missing resources fail closed without leaking secret values',()=>{
  const report=auditJussPayProduction({});
  assert.equal(report.configurationReady,false);
  assert.equal(report.liveChargingVerified,false);
  assert.equal(report.billingStatusVerified,false);
  assert.ok(report.blockers.length>10);
  assert.ok(!JSON.stringify(report).includes('sk_live_'));
});
test('complete configuration is NOT proof of provider, billing, checkout or vendor readiness',()=>{
  const report=auditJussPayProduction(complete());
  assert.equal(report.configurationReady,true,JSON.stringify(report.checks));
  assert.deepEqual(report.blockers,[]);
  assert.equal(report.liveChargingVerified,false);
  assert.equal(report.billingStatusVerified,false);
  assert.equal(report.providerVerified,false);
  assert.equal(report.customerCheckoutVerified,false);
  assert.equal(report.supplierHandoffVerified,false);
});
test('missing private receipt storage and disabled charge gate are explicit blockers',()=>{
  const v=complete();
  v.receiver=v.receiver.filter(x=>x.name!=='DATABASE_URL');
  v.core=v.core.filter(x=>x.name!=='JBH_FOUNDER_LIVE_APPROVAL');
  const r=auditJussPayProduction(v);
  assert.ok(r.blockers.includes('beauty_founder_approval_binding_missing'));
  assert.ok(r.blockers.includes('private_receiver_database_unconfigured'));
  assert.equal(r.beautyConfigurationReady,false);
});
test('empty catalog, misrouted checkout and spoofed service binding fail',()=>{
  const v=complete();
  v.core=v.core.map(x=>x.name==='APPROVED_PLANS'?text(x.name,'{}'):x);
  v.routes=v.routes.map(x=>x.pattern.endsWith('/checkout*')?{...x,script:'jusspay-public'}:x);
  v.core=v.core.map(x=>x.name==='AUTH'?svc('AUTH','untrusted-service'):x);
  const r=auditJussPayProduction(v);
  assert.ok(r.blockers.includes('subscription_catalog_empty'));
  assert.ok(r.blockers.includes('api_route_checkout_misconfigured'));
  assert.ok(r.blockers.includes('core_auth_service_missing'));
});
test('duplicate bindings are not trusted and arbitrary binding values never appear in report',()=>{
  const v=complete();
  v.core.push(secret('STRIPE_SECRET_KEY'));
  v.core.push(text('TOKEN_EXFIL','SUPER_SECRET_TOKEN_123'));
  const r=auditJussPayProduction(v);
  assert.ok(r.blockers.includes('subscription_stripe_key_missing'));
  assert.ok(!JSON.stringify(r).includes('SUPER_SECRET_TOKEN_123'));
});

test('metadata cannot establish effective authority and legacy approval cannot be enabled',()=>{const v=complete();assert.equal(auditJussPayProduction(v).effectiveAuthorityVerified,false);v.core=v.core.map(x=>x.name==='JBH_LIVE_CHARGES_APPROVED'?text(x.name,'true'):x);assert.ok(auditJussPayProduction(v).blockers.includes('beauty_legacy_approval_not_disabled'));v.receiver=v.receiver.filter(x=>x.name!=='JBH_LIVE_AUTHORITY_DATABASE_URL');assert.ok(auditJussPayProduction(v).blockers.includes('private_receiver_authority_database_unconfigured'));});

test('portfolio audit cannot call Beauty ready without literal automatic tax opt-in',()=>{
  const v=complete();
  v.core=v.core.filter(b=>b.name!=='JBH_AUTOMATIC_TAX_ENABLED');
  const r=auditJussPayProduction(v);
  assert.ok(r.blockers.includes('beauty_automatic_tax_off'));
  assert.equal(r.beautyConfigurationReady,false);
  assert.equal(r.taxPolicyVerified,false);
});

test('readiness rejects incomplete, malformed and unmapped recurring catalogs',()=>{
  const valid={approved:true,priceId:'price_fixture',unitAmount:1000,currency:'usd',interval:'month',termsUrl:'https://merchant.example/terms',entitlements:['chief']};
  for(const catalog of [{chief:{approved:true}},{chief:null},{chief:{...valid,priceId:'placeholder'}},{chief:{...valid,unitAmount:0}},{chief:{...valid,entitlements:[]}},{unknown:valid},{protect_one:{...valid,unitAmount:499,entitlements:['protect_one']}}]){
    const v=complete();
    v.core=v.core.map(b=>b.name==='APPROVED_PLANS'?text(b.name,JSON.stringify(catalog)):b);
    const report=auditJussPayProduction(v);
    assert.equal(report.subscriptionConfigurationReady,false);
    assert.ok(report.blockers.includes('subscription_catalog_empty'));
    assert.equal(report.liveChargingVerified,false);
  }
});

test('subscription configuration readiness fails when required serving infrastructure is missing',()=>{
  const mutations=[
    v=>{v.deployed.jusspay=false;},
    v=>{v.deployed['jusspay-public']=false;},
    v=>{v.deployed['jusspay-auth']=false;},
    v=>{v.routes=v.routes.filter(r=>r.pattern!=='jusspay.jussco.company/*');},
    ...['health*','webhook*','portal*','entitlements*','version*','catalog*','checkout*','offer*'].map(path=>v=>{v.routes=v.routes.filter(r=>r.pattern!=='jusspay.jussco.company/'+path);}),
    v=>{v.core=v.core.filter(b=>b.name!=='RELEASE_SHA');},
    v=>{v.core.push(text('RELEASE_SHA','b'.repeat(40)));},
    v=>{v.core=v.core.map(b=>b.name==='STRIPE_API_VERSION'?text(b.name,''):b);}
  ];
  for(const mutate of mutations){
    const v=complete();
    mutate(v);
    const report=auditJussPayProduction(v);
    assert.equal(report.subscriptionConfigurationReady,false);
    assert.equal(report.liveChargingVerified,false);
  }
});

const monthlyPlan={approved:true,priceId:'price_fixture',unitAmount:1900,currency:'usd',interval:'month',termsUrl:'https://merchant.example/terms',entitlements:['chief']};
const sandboxIntro={approved:true,firstInvoiceAmountMinor:100,renewalConsentRequired:true,couponId:'coupon_fixture',tax:{behavior:'inclusive',productCode:'txcd_10000000'}};

test('a sandbox-only intro offer cannot make production subscription configuration ready',()=>{
  const v=complete();
  v.core=v.core.map(b=>b.name==='APPROVED_PLANS'?text(b.name,JSON.stringify({chief:{...monthlyPlan,intro:sandboxIntro}})):b);
  v.core=v.core.filter(b=>b.name!=='LIVE_INTRODUCTORY_OFFERS_ENABLED');
  v.core.push(text('INTRODUCTORY_OFFERS_ENABLED'));
  const r=auditJussPayProduction(v);
  assert.equal(r.subscriptionConfigurationReady,false);
  assert.ok(r.blockers.includes('subscription_catalog_empty'));
});

test('PromptOS without an approved live-eligible offer cannot make production subscription configuration ready',()=>{
  const v=complete();
  v.core=v.core.map(b=>b.name==='APPROVED_PLANS'?text(b.name,JSON.stringify({promptos:{...monthlyPlan,intro:sandboxIntro}})):b);
  const r=auditJussPayProduction(v);
  assert.equal(r.subscriptionConfigurationReady,false);
  assert.ok(r.blockers.includes('subscription_catalog_empty'));
});

test('an approved full-price plan counts while a separate introductory plan remains ineligible',()=>{
  const v=complete();
  v.core=v.core.map(b=>b.name==='APPROVED_PLANS'?text(b.name,JSON.stringify({promptos:monthlyPlan,chief:{...monthlyPlan,intro:sandboxIntro}})):b);
  const r=auditJussPayProduction(v);
  assert.equal(r.subscriptionConfigurationReady,true);
  assert.equal(r.liveChargingVerified,false);
});

test('FCR paid-access readiness requires its exact live offer and dedicated bridge bindings',()=>{
  const baseline=complete();
  const ready=auditJussPayProduction(baseline);
  assert.equal(ready.fcrConfigurationReady,true,JSON.stringify(ready.checks));
  assert.equal(ready.liveChargingVerified,false);

  const mutations=[
    v=>{v.core=v.core.filter(b=>b.name!=='FCR_ENTITLEMENT_BRIDGE_ENABLED');},
    v=>{v.core=v.core.filter(b=>b.name!=='FCR_ENTITLEMENT_BRIDGE_KEY');},
    v=>{v.core=v.core.filter(b=>b.name!=='FCR_ENTITLEMENT_ISSUER');},
    v=>{v.core=v.core.filter(b=>b.name!=='FCR_ENTITLEMENT_CODE');},
    v=>{v.core=v.core.map(b=>b.name==='FCR_ENTITLEMENT_CODE'?text(b.name,'chief.member'):b);},
    v=>{v.core=v.core.map(b=>b.name==='FCR_ENTITLEMENT_ISSUER'?text(b.name,'https://attacker.example/auth/v1'):b);},
    v=>{v.core=v.core.map(b=>b.name==='APPROVED_PLANS'?text(b.name,JSON.stringify({chief:{approved:true,priceId:'price_fixture',unitAmount:1000,currency:'usd',interval:'month',termsUrl:'https://merchant.example/terms',entitlements:['chief'],intro:sandboxIntro}})):b);}
  ];
  for(const mutate of mutations){
    const v=complete();
    mutate(v);
    const report=auditJussPayProduction(v);
    assert.equal(report.fcrConfigurationReady,false);
    assert.equal(report.liveChargingVerified,false);
  }
});


test('REST v1 requires an unambiguous route to the billing Worker, not the site or sandbox',()=>{
  const route='jusspay.jussco.company/v1/*';
  assert.equal(auditJussPayProduction(complete()).restV1RouteConfigured,true);
  for(const scripts of [[],['jusspay-public'],['jusspay-jbh-sandbox'],['jusspay','jusspay-public']]){
    const input=complete();
    input.routes=input.routes.filter(r=>r.pattern!==route);
    input.routes.push(...scripts.map(script=>({pattern:route,script})));
    const report=auditJussPayProduction(input);
    assert.equal(report.restV1RouteConfigured,false);
    assert.ok(report.blockers.includes('api_route_v1_misconfigured'));
    assert.equal(report.subscriptionConfigurationReady,true);
    assert.equal(report.liveChargingVerified,false);
  }
});

test('configured marker must equal the exact intended release when pinned', () => {
  const observed = 'a'.repeat(40);
  const expected = 'b'.repeat(40);
  const good = auditJussPayProduction(complete(), {expectedReleaseSha: observed});
  assert.equal(good.releaseShaMatch, true);
  assert.equal(good.configurationReady, true);
  const mismatch = auditJussPayProduction(complete(), {expectedReleaseSha: expected});
  assert.equal(mismatch.releaseShaMatch, false);
  assert.ok(mismatch.blockers.includes('release_sha_mismatch'));
  for (const key of ['configurationReady','subscriptionConfigurationReady','beautyConfigurationReady','fcrConfigurationReady']) {
    assert.equal(mismatch[key], false, key);
  }
  assert.equal(mismatch.liveChargingVerified, false);
  const missing = complete();
  missing.core = missing.core.filter(b => b.name !== 'RELEASE_SHA');
  assert.equal(auditJussPayProduction(missing, {expectedReleaseSha: observed}).releaseShaMatch, false);
  const duplicate = complete();
  duplicate.core.push(text('RELEASE_SHA', observed));
  assert.equal(auditJussPayProduction(duplicate, {expectedReleaseSha: observed}).releaseShaMatch, false);
  assert.equal(auditJussPayProduction(complete()).releaseShaMatch, null);
  assert.throws(() => auditJussPayProduction(complete(), {expectedReleaseSha: 'main'}), /exact expected release SHA/i);
});

function complete(){return exclusiveFixture();}
function exclusiveFixture(){
 const v=legacyFixture();
 const terms='https://foundercontrolroom.org/terms';
 v.core=v.core.map(b=>b.name==='APPROVED_PLANS'?text(b.name,JSON.stringify({chief:{approved:true,priceId:'price_fixture',unitAmount:1000,currency:'usd',interval:'month',termsUrl:'https://merchant.example/terms',entitlements:['chief']},fcr:{...monthlyPlan,unitAmount:1500,termsUrl:terms,entitlements:['fcr.member'],intro:{...sandboxIntro,tax:{behavior:'exclusive',productCode:'txcd_10000000'}}}})):b);
 v.core.push(text('FCR_INTRO_EXCLUSIVE_ENABLED'),text('FCR_INTRO_EXCLUSIVE_MODE','live'),text('FCR_INTRO_EXCLUSIVE_TERMS_URL',terms),text('FCR_INTRO_EXCLUSIVE_TAX_CODE','txcd_10000000'),text('FCR_INTRO_EXCLUSIVE_TAX_REGISTRATION_ID','taxreg_fixture'));
 return v;
}
test('FCR exclusive approved serving metadata passes configuration-only checks, not provider proof',()=>{
 const r=auditJussPayProduction(exclusiveFixture());
 assert.equal(r.fcrConfigurationReady,true,JSON.stringify(r.checks));
 assert.equal(r.subscriptionConfigurationReady,true);
 for(const name of ['providerVerified','liveChargingVerified','taxPolicyVerified','customerCheckoutVerified','billingStatusVerified']) assert.equal(r[name],false);
});
test('exclusive FCR checks reject missing, duplicate, wrong-type or mismatched serving bindings',()=>{
 const names=['FCR_INTRO_EXCLUSIVE_ENABLED','FCR_INTRO_EXCLUSIVE_MODE','FCR_INTRO_EXCLUSIVE_TERMS_URL','FCR_INTRO_EXCLUSIVE_TAX_CODE','FCR_INTRO_EXCLUSIVE_TAX_REGISTRATION_ID','FCR_ENTITLEMENT_BRIDGE_KEY','STRIPE_SECRET_KEY','FCR_ENTITLEMENT_CODE','FCR_ENTITLEMENT_ISSUER'];
 for(const name of names){
  for(const mutation of ['missing','duplicate','wrongType','mismatch']){
   const v=exclusiveFixture();const original=v.core.find(x=>x.name===name);
   if(mutation==='missing')v.core=v.core.filter(x=>x.name!==name);
   else if(mutation==='duplicate')v.core.push({...original});
   else if(mutation==='wrongType')v.core=v.core.map(x=>x.name===name?(x.type==='plain_text'?secret(name):text(name,'not-secret')):x);
   else if(original.type==='plain_text')v.core=v.core.map(x=>x.name===name?text(name,'wrong'):x);
   else continue;
   const r=auditJussPayProduction(v);
   assert.equal(r.fcrConfigurationReady,false,`${name} ${mutation}`);
   assert.equal(r.providerVerified,false);
  }
 }
});

test('legacy FCR configuration rejects malformed or ambiguous explicit exclusive flag',()=>{
 const absent=auditJussPayProduction(legacyFixture());
 assert.equal(absent.fcrConfigurationReady,false);
 const disabled=legacyFixture();disabled.core.push(text('FCR_INTRO_EXCLUSIVE_ENABLED','false'));
 assert.equal(auditJussPayProduction(disabled).fcrConfigurationReady,false);
 for(const bindings of [[text('FCR_INTRO_EXCLUSIVE_ENABLED','yes')],[secret('FCR_INTRO_EXCLUSIVE_ENABLED')],[text('FCR_INTRO_EXCLUSIVE_ENABLED','true'),text('FCR_INTRO_EXCLUSIVE_ENABLED','false')],[text('FCR_INTRO_EXCLUSIVE_ENABLED','false'),text('FCR_INTRO_EXCLUSIVE_ENABLED','false')]]){
  const v=legacyFixture();v.core.push(...bindings);
  const r=auditJussPayProduction(v);
  assert.equal(r.fcrConfigurationReady,false);
  assert.equal(r.configurationReady,false);
  assert.ok(r.blockers.includes('fcr_entitlement_exclusive_flag_invalid'));
  assert.equal(r.providerVerified,false);
  assert.equal(r.liveChargingVerified,false);
 }
});

test('standard FCR sandbox flags cannot confer live readiness or alter other product metadata',()=>{
  for(const bindings of [[text('FCR_STANDARD_SANDBOX_ENABLED','true')],[text('FCR_STANDARD_SANDBOX_ENABLED','yes')],[secret('FCR_STANDARD_SANDBOX_ENABLED')],[text('FCR_STANDARD_SANDBOX_ENABLED','false'),text('FCR_STANDARD_SANDBOX_ENABLED','false')]]){
    const v=legacyFixture();v.core.push(...bindings);
    const r=auditJussPayProduction(v);
    assert.equal(r.fcrConfigurationReady,false);
    assert.equal(r.subscriptionConfigurationReady,true);
    assert.equal(r.liveChargingVerified,false);
  }
  const off=legacyFixture();off.core.push(text('FCR_STANDARD_SANDBOX_ENABLED','false'));
  assert.equal(auditJussPayProduction(off).fcrConfigurationReady,false);
});

test('legacy live configuration with exclusive selection rejects standard FCR readiness',()=>{
  for(const sandbox of [undefined,'false']){
    const v=legacyFixture();v.core.push(text('FCR_INTRO_EXCLUSIVE_ENABLED','true'));
    if(sandbox!==undefined)v.core.push(text('FCR_STANDARD_SANDBOX_ENABLED',sandbox));
    const r=auditJussPayProduction(v);
    assert.equal(r.fcrConfigurationReady,false);
    assert.equal(r.checks.fcr_entitlement_offer_eligible,false);
    assert.equal(r.subscriptionConfigurationReady,true);
    assert.equal(r.liveChargingVerified,false);
  }
});

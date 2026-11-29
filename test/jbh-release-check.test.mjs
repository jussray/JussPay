import test from 'node:test';
import assert from 'node:assert/strict';
import { checkRelease, storefrontWorkerName } from '../scripts/check-jbh-release.mjs';
const sha='a'.repeat(40);
const p=(name,text)=>({name,type:'plain_text',text});
const s=name=>({name,type:'secret_text',text:'DO_NOT_REPORT'});
const svc=(name,service)=>({name,type:'service',service,environment:'production'});
const core=[p('RELEASE_SHA',sha),p('JBH_ORDERS_ENABLED','true'),p('JBH_STRIPE_LIVE','true'),p('JBH_LIVE_CHARGES_APPROVED','false'),s('JBH_FOUNDER_LIVE_APPROVAL'),s('JBH_LIVE_EMERGENCY_STATE'),p('JBH_PERSISTENT_PRICES_ENABLED','true'),p('JBH_AUTOMATIC_TAX_ENABLED','true'),p('JBH_PRIVATE_LIVE_RECEIPTS_ENABLED','true'),svc('JBH_PRIVATE_WORKER','jbh-private-payment-control'),...['JBH_CATALOG','JBH_STRIPE_PRICE_MAP','JBH_VENDOR_SALES_AUTHORITY','JBH_STRIPE_WEBHOOK_SECRET','JBH_PRIVATE_LIVE_RECEIPT_SECRET'].map(s)];
const store=[p('JBH_COMMERCE_PROVIDER','jusspay'),p('JBH_JUSSPAY_LIVE_ENABLED','true'),s('JBH_JUSSPAY_VARIANT_SKUS'),s('JBH_JUSSPAY_STOREFRONT_KEY'),s('JBH_STRIPE_COMMERCE_MODE'),s('JBH_STRIPE_APPROVED_OFFERS'),svc('JBH_JUSSPAY','jusspay')];
const receiver=[p('JBH_JUSSPAY_LIVE_RECEIPTS_ENABLED','true'),s('JBH_JUSSPAY_LIVE_RECEIPT_SECRET'),s('DATABASE_URL'),s('JBH_LIVE_AUTHORITY_DATABASE_URL'),svc('JUSSPAY','jusspay')];
test('complete configuration is not provider proof',()=>{const r=checkRelease(core,store,sha,receiver);assert.equal(r.configurationComplete,true);assert.equal(r.providerVerified,false);assert.ok(!JSON.stringify(r).includes('DO_NOT_REPORT'));});
test('disabled approval and missing supplier mapping fail closed',()=>{const r=checkRelease(core.filter(b=>!['JBH_VENDOR_SALES_AUTHORITY','JBH_FOUNDER_LIVE_APPROVAL'].includes(b.name)),store,sha,receiver);assert.equal(r.configurationComplete,false);assert.equal(r.checks.founderApprovalBinding,false);assert.equal(r.checks.vendorAuthorityBinding,false);});
test('release mismatch and duplicate bindings fail closed',()=>{assert.equal(checkRelease(core,store,'b'.repeat(40),receiver).checks.releaseMatches,false);assert.equal(checkRelease([...core,core[0]],store,sha,receiver).checks.releaseMatches,false);});
test('missing live private receipt controls fail closed',()=>{for(const name of ['JBH_PRIVATE_LIVE_RECEIPTS_ENABLED','JBH_PRIVATE_LIVE_RECEIPT_SECRET','JBH_PRIVATE_WORKER']){const r=checkRelease(core.filter(b=>b.name!==name),store,sha,receiver);assert.equal(r.configurationComplete,false,name);}});
test('storefront worker identity is explicit and safe',()=>{assert.equal(storefrontWorkerName(undefined),null);assert.equal(storefrontWorkerName('../wrong'),null);assert.equal(storefrontWorkerName('jussbeautifulhair-site'),'jussbeautifulhair-site');});
test('unavailable storefront does not leak bindings or report ready',()=>{const r=checkRelease(core,[],sha,receiver);assert.equal(r.configurationComplete,false);assert.equal(r.checks.storefrontLive,false);assert.ok(!JSON.stringify(r).includes('DO_NOT_REPORT'));});
test('absent receiver configuration fails closed',()=>{const r=checkRelease(core,store,sha);assert.equal(r.configurationComplete,false);assert.equal(r.checks.privateReceiverDatabaseBinding,false);});
test('receiver must have separate live receipt key, database, enablement and service',()=>{for(const name of ['JBH_JUSSPAY_LIVE_RECEIPTS_ENABLED','JBH_JUSSPAY_LIVE_RECEIPT_SECRET','DATABASE_URL','JUSSPAY']){const r=checkRelease(core,store,sha,receiver.filter(b=>b.name!==name));assert.equal(r.configurationComplete,false,name);}});
test('disabled or duplicate receiver secret rejects readiness and never claims schema proof',()=>{const r=checkRelease(core,store,sha,receiver.map(b=>b.name==='JBH_JUSSPAY_LIVE_RECEIPTS_ENABLED'?p(b.name,'false'):b));assert.equal(r.checks.privateReceiverEnabled,false);assert.equal(checkRelease(core,store,sha,[...receiver,receiver[1]]).checks.privateReceiverSecretBinding,false);assert.equal(checkRelease(core,store,sha,receiver).receiptSchemaVerified,false);});
test('every service must point to the expected production Worker',()=>{
  for(const [rows,field,name,target] of [[core,'privateWorkerBinding','JBH_PRIVATE_WORKER','jbh-private-payment-control'],[receiver,'privateReceiverServiceBinding','JUSSPAY','jusspay'],[store,'storefrontServiceBinding','JBH_JUSSPAY','jusspay']]){
    const wrong=rows.map(b=>b.name===name?{...b,service:'unrelated-worker'}:b);
    const args=[core,store,sha,receiver];
    args[rows===core?0:rows===store?1:3]=wrong;
    const result=checkRelease(...args);
    assert.equal(result.checks[field],false,name);
    assert.equal(result.configurationComplete,false,name);
    const duplicated=[...rows,svc(name,target)];
    args[rows===core?0:rows===store?1:3]=duplicated;
    assert.equal(checkRelease(...args).checks[field],false,'duplicate '+name);
  }
});
test('storefront requires credential, approved offer, commerce mode and JussPay service binding',()=>{
  for(const [name,field] of [['JBH_JUSSPAY_STOREFRONT_KEY','storefrontCredentialBinding'],['JBH_STRIPE_APPROVED_OFFERS','storefrontApprovedOffersBinding'],['JBH_STRIPE_COMMERCE_MODE','storefrontCommerceModeBinding'],['JBH_JUSSPAY','storefrontServiceBinding']]){
    const result=checkRelease(core,store.filter(b=>b.name!==name),sha,receiver);
    assert.equal(result.checks[field],false,name);
    assert.equal(result.configurationComplete,false,name);
  }
  assert.equal(checkRelease(core,store,sha,receiver).storefrontModeVerified,false);
});
test('production service bindings reject preview or missing environment',()=>{for(const [rows,field,name,index] of [[core,'privateWorkerBinding','JBH_PRIVATE_WORKER',0],[store,'storefrontServiceBinding','JBH_JUSSPAY',1],[receiver,'privateReceiverServiceBinding','JUSSPAY',3]]){for(const environment of ['preview',undefined]){const args=[core,store,sha,receiver];args[index]=rows.map(b=>b.name===name?{...b,environment}:b);const r=checkRelease(...args);assert.equal(r.checks[field],false,name);assert.equal(r.configurationComplete,false,name);}}});

test('authority binding presence is not runtime approval and legacy true is rejected',()=>{const r=checkRelease(core,store,sha,receiver);assert.equal(r.effectiveAuthorityVerified,false);for(const name of ['JBH_FOUNDER_LIVE_APPROVAL','JBH_LIVE_EMERGENCY_STATE']){assert.equal(checkRelease(core.filter(b=>b.name!==name),store,sha,receiver).configurationComplete,false);assert.equal(checkRelease(core.map(b=>b.name===name?p(name,'true'):b),store,sha,receiver).configurationComplete,false);}assert.equal(checkRelease(core.map(b=>b.name==='JBH_LIVE_CHARGES_APPROVED'?p(b.name,'true'):b),store,sha,receiver).checks.legacyApprovalDisabled,false);assert.equal(checkRelease(core,store,sha,receiver.filter(b=>b.name!=='JBH_LIVE_AUTHORITY_DATABASE_URL')).configurationComplete,false);});

// These protect the explicit customer tax requirement without turning on live charging.
test('missing or disabled automatic tax keeps checkout release configuration incomplete',()=>{
  for(const variant of ['missing','false','unexpected']){
    const altered=variant==='missing'?core.filter(b=>b.name!=='JBH_AUTOMATIC_TAX_ENABLED'):core.map(b=>b.name==='JBH_AUTOMATIC_TAX_ENABLED'?p('JBH_AUTOMATIC_TAX_ENABLED',variant):b);
    const result=checkRelease(altered,store,sha,receiver);
    assert.equal(result.checks.automaticTaxEnabled,false,variant);
    assert.equal(result.configurationComplete,false,variant);
  }
});
test('tax flag presence alone never claims Stripe registration or catalog tax-code proof',()=>{
  const result=checkRelease(core,store,sha,receiver);
  assert.equal(result.checks.automaticTaxEnabled,true);
  assert.equal(result.taxPolicyVerified,false);
  assert.equal(result.providerVerified,false);
});

test('duplicate automatic-tax bindings cannot pass or establish real approval',()=>{
  const result=checkRelease([...core,p('JBH_AUTOMATIC_TAX_ENABLED','true')],store,sha,receiver);
  assert.equal(result.checks.automaticTaxEnabled,false);
  assert.equal(result.configurationComplete,false);
  assert.equal(result.effectiveAuthorityVerified,false);
  assert.equal(result.taxPolicyVerified,false);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {jbhConfigurationReview} from '../src/jbh-preflight.mjs';
const checks={ready:()=>{},catalog:()=>({'JBH-TEST':{vendor:'dsers'}}),shipping:()=>{},owner:()=>{},authority:()=>{}};
test('reports disabled live approval without calling providers',()=>{const r=jbhConfigurationReview({JBH_LIVE_CHARGES_APPROVED:'false',JBH_STRIPE_LIVE:'true'},checks);assert.ok(r.blockers.includes('live_approval_missing'));assert.equal(r.ready,false);assert.equal(r.chargesCollected,false);});
test('empty catalog and failing validations are blocked',()=>{const r=jbhConfigurationReview({},{...checks,ready:()=>{throw Error('SECRET')},catalog:()=>({}),shipping:()=>{throw Error('SECRET')}});assert.deepEqual(r.blockers,['live_mode_not_selected','live_approval_missing','runtime_configuration_invalid','catalog_empty','shipping_invalid','vendor_authority_unverified']);assert.ok(!JSON.stringify(r).includes('SECRET'));});
test('all structural checks cannot confer provider readiness',()=>{const r=jbhConfigurationReview({JBH_FOUNDER_LIVE_APPROVAL:'approved-v1',JBH_LIVE_EMERGENCY_STATE:'clear-v1',JBH_STOREFRONT_ORIGIN:'https://jussbeautifulhair.com',JBH_STRIPE_LIVE:'true'},checks);assert.deepEqual(r.blockers,[]);assert.equal(r.configurationValid,true);assert.equal(r.ready,false);assert.equal(r.providerVerified,false);assert.equal(r.orderDispatched,false);});
test('fails closed on unavailable authority and owner queue',()=>{const r=jbhConfigurationReview({JBH_FOUNDER_LIVE_APPROVAL:'approved-v1',JBH_LIVE_EMERGENCY_STATE:'clear-v1',JBH_STOREFRONT_ORIGIN:'https://jussbeautifulhair.com',JBH_STRIPE_LIVE:'true'},{...checks,owner:()=>{throw Error()},authority:()=>{throw Error()}});assert.deepEqual(r.blockers,['owner_queue_invalid','vendor_authority_unverified']);});
test('malformed catalog entries produce a blocked diagnostic without calling vendor authority',()=>{for(const value of [null,[],{'JBH-TEST':null},{'JBH-TEST':{}}]){let calls=0;const r=jbhConfigurationReview({JBH_FOUNDER_LIVE_APPROVAL:'approved-v1',JBH_LIVE_EMERGENCY_STATE:'clear-v1',JBH_STOREFRONT_ORIGIN:'https://jussbeautifulhair.com',JBH_STRIPE_LIVE:'true'},{...checks,catalog:()=>value,authority:()=>{calls++;}});assert.equal(r.configurationValid,false);assert.ok(r.blockers.includes('catalog_invalid'));assert.ok(r.blockers.includes('vendor_authority_unverified'));assert.equal(calls,0);}});
test('a deferred validator cannot certify synchronous configuration',()=>{for(const key of ['ready','shipping','owner','authority']){const r=jbhConfigurationReview({JBH_FOUNDER_LIVE_APPROVAL:'approved-v1',JBH_LIVE_EMERGENCY_STATE:'clear-v1',JBH_STOREFRONT_ORIGIN:'https://jussbeautifulhair.com',JBH_STRIPE_LIVE:'true'},{...checks,[key]:()=>Promise.resolve()});assert.equal(r.configurationValid,false);assert.equal(r.providerVerified,false);}});

test('sandbox preflight blocks when its private receipt receiver is not configured',()=>{
  const r=jbhConfigurationReview({JBH_STRIPE_LIVE:'false',JBH_LIVE_CHARGES_APPROVED:'false'},{...checks,privateReceiver:()=>{throw Error('missing sandbox receipt configuration');}});
  assert.ok(r.blockers.includes('private_receipt_configuration_invalid'));
  assert.equal(r.ready,false);
  assert.equal(r.chargesCollected,false);
});

test('legacy approval flag is reported as obsolete, not as checkout authority',()=>{
  for(const value of ['false','true',undefined,'sensitive-unexpected-value']){
    const r=jbhConfigurationReview({JBH_LIVE_CHARGES_APPROVED:value,JBH_STRIPE_LIVE:'true'},checks);
    assert.deepEqual(r.paymentStatus,{stripeMode:'live',legacyFlagRole:'deprecated_not_authority',liveAuthorizationVerified:false});
    assert.ok(r.blockers.includes('live_approval_missing'));
    assert.equal(r.ready,false);
    assert.equal(r.chargesCollected,false);
    assert.ok(!JSON.stringify(r).includes('sensitive-unexpected-value'));
  }
});
test('sandbox mode is distinguished from production and invalid mode is unknown',()=>{
  for(const [value,expected] of [['false','sandbox'],[undefined,'unknown']]){
    const r=jbhConfigurationReview({JBH_STRIPE_LIVE:value},checks);
    assert.equal(r.paymentStatus.stripeMode,expected);
    assert.equal(r.paymentStatus.liveAuthorizationVerified,false);
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {stripeConfiguration,PRODUCTS} from '../src/worker.mjs';
import {jbhReady,JBH_LIVE_ACCOUNT} from '../src/jbh-orders.mjs';

const CORE='acct_1U4xNyRs4gw4sfJH';
const HAIR='acct_1TfbELRp7J40bCrl';
const CORE_FIXTURE='acct_CoreSandboxFixture';
const HAIR_FIXTURE='acct_HairSandboxFixture';
const coreEnv=accountId=>({STRIPE_LIVE:'false',TEST_STRIPE_CONFIG:JSON.stringify({
  approved:true,accountId,verificationReceipt:'synthetic-test',products:{promptos:'prod_Test'}
})});
const hairEnv=id=>({JBH_ORDERS_ENABLED:'true',JBH_STRIPE_LIVE:'false',JBH_STRIPE_SECRET_KEY:'sk_test_fixture',
  JBH_STRIPE_API_VERSION:'fixture',JBH_STRIPE_WEBHOOK_SECRET:'fixture',JBH_ORDERS:{},JBH_TEST_ACCOUNT_ID:id});

test('core configuration cannot use the known Hair merchant even in test mode',()=>{
  assert.equal(stripeConfiguration(coreEnv(CORE)).accountId,CORE);
  assert.throws(()=>stripeConfiguration(coreEnv(HAIR)),/stripe_merchant_lane_conflict/);
});
test('Hair service cannot use the known Juss and Co merchant even in test mode',()=>{
  assert.doesNotThrow(()=>jbhReady(hairEnv(HAIR),true));
  assert.throws(()=>jbhReady(hairEnv(CORE),true),/stripe_merchant_lane_conflict/);
});
test('two explicit test configurations cannot claim one account in the same worker',()=>{
  const mixed={...coreEnv(CORE_FIXTURE),...hairEnv(CORE_FIXTURE)};
  assert.throws(()=>stripeConfiguration(mixed),/stripe_merchant_lane_conflict/);
  assert.throws(()=>jbhReady(mixed,true),/stripe_merchant_lane_conflict/);
  const split={...coreEnv(CORE_FIXTURE),...hairEnv(HAIR_FIXTURE)};
  assert.equal(stripeConfiguration(split).accountId,CORE_FIXTURE);
  assert.doesNotThrow(()=>jbhReady(split,true));
});
test('existing production merchant pins remain unchanged',()=>{
  assert.equal(stripeConfiguration({STRIPE_LIVE:'true'}).accountId,CORE);
  assert.equal(JBH_LIVE_ACCOUNT,HAIR);
  assert.notEqual(CORE,HAIR);
});

import {merchantRoute} from '../src/merchant-routes.mjs';
test('existing products stay on core and reserved routes grant no activation',()=>{
  for(const product of Object.keys(PRODUCTS))assert.equal(merchantRoute(product).merchant,'jussco');
  assert.deepEqual(merchantRoute('jbh'),{merchant:'jbh',lane:'isolated-hair',activationAuthorized:false});
  assert.equal(merchantRoute('storyengine').lane,'mapping-only');
  assert.equal(merchantRoute('truthweaver').lane,'sandbox-proof-only');
  for(const project of ['bip','parent_bridge','jbh_original','jbh_possible_duplicate']){
    assert.equal(merchantRoute(project).lane,'hold-unverified');
    assert.equal(merchantRoute(project).activationAuthorized,false);
  }
  for(const project of ['point_pickup','github_sponsors','constructor','__proto__','JBH','']){
    assert.equal(merchantRoute(project),null);
  }
});

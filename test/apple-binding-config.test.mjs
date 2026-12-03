import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const load=name=>JSON.parse(readFileSync(new URL('../'+name,import.meta.url),'utf8'));
const base=()=>load('wrangler.promptos-sandbox.jsonc');
const candidate=()=>load('wrangler.promptos-apple.candidate.jsonc');
test('candidate is a distinct private sandbox Worker with the exact service bindings',()=>{
  const c=candidate(),b=base();
  assert.equal(c.name,'jusspay-promptos-apple-candidate');
  assert.notEqual(c.name,b.name);
  assert.equal(c.main,b.main);
  assert.equal(c.compatibility_date,b.compatibility_date);
  assert.deepEqual(c.services,[...b.services,{binding:'PROMPTOS_APPLE_AUTH',service:'promptos-apple-verifier-sandbox'}]);
  assert.equal(c.workers_dev,false);
  assert.equal(c.preview_urls,false);
  assert.deepEqual(c.routes,[]);
  assert.deepEqual(c.observability,{enabled:false});
});
test('candidate leaves all payment and identity activation off and preserves the sandbox storage schema',()=>{
  const c=candidate(),b=base();
  assert.deepEqual(c.vars,{...b.vars,JUSSPAY_PROMPTOS_APPLE_IDENTITY_ENABLED:'false',JUSSPAY_PROMPTOS_APPLE_ENTITLEMENTS_ENABLED:'false'});
  for(const key of ['STRIPE_LIVE','PAYMENTS_ENABLED','INTRODUCTORY_OFFERS_ENABLED','JBH_STRIPE_LIVE','JBH_ORDERS_ENABLED','JBH_LIVE_CHARGES_APPROVED','JBH_PERSISTENT_PRICES_ENABLED','SUBSCRIPTIONS_TEST_ENABLED','JUSSPAY_PROMPTOS_APPLE_IDENTITY_ENABLED','JUSSPAY_PROMPTOS_APPLE_ENTITLEMENTS_ENABLED'])assert.equal(c.vars[key],'false');
  assert.equal(c.vars.APPROVED_PLANS,'{}');
  assert.deepEqual(c.durable_objects,b.durable_objects);
  assert.deepEqual(c.migrations,b.migrations);
  assert.ok(c.durable_objects.bindings.every(binding=>!Object.hasOwn(binding,'script_name')));
});

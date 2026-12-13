import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const config=JSON.parse(readFileSync(new URL('../wrangler.woocommerce-sandbox.jsonc',import.meta.url),'utf8')
  .replace(/^\s*\/\/.*$/gm,''));

test('Woo sandbox is isolated, routable and fail-closed by default',()=>{
  assert.equal(config.name,'jusspay-woocommerce-sandbox');
  assert.equal(config.main,'src/worker.mjs');
  assert.equal(config.workers_dev,true);
  assert.equal(config.preview_urls,false);
  assert.equal(config.vars.STRIPE_LIVE,'false');
  assert.equal(config.vars.PAYMENTS_ENABLED,'false');
  assert.equal(config.vars.INTRODUCTORY_OFFERS_ENABLED,'false');
  assert.equal(config.vars.WOOCOMMERCE_BRIDGE_ENABLED,'false');
  assert.equal(Object.hasOwn(config.vars,'WOOCOMMERCE_BRIDGE_KEY'),false);
  assert.equal(Object.hasOwn(config.vars,'WOOCOMMERCE_RECEIPT_KEY'),false);
  assert.equal(config.vars.APPROVED_PLANS,'{}');
  assert.equal(config.vars.JBH_ORDERS_ENABLED,'false');
  assert.equal(config.vars.JBH_STRIPE_LIVE,'false');
  assert.equal(config.vars.JBH_LIVE_CHARGES_APPROVED,'false');
});

test('Woo sandbox owns a separate BillingAccount namespace and no production service bindings',()=>{
  assert.deepEqual(config.durable_objects.bindings,[{name:'BILLING',class_name:'BillingAccount'}]);
  assert.deepEqual(config.migrations,[{tag:'v1',new_sqlite_classes:['BillingAccount']}]);
  assert.equal(Object.hasOwn(config,'services'),false);
  assert.equal(JSON.stringify(config).includes('jbh-private-payment-control'),false);
  assert.equal(JSON.stringify(config).includes('jusspay-auth'),false);
});

test('Woo sandbox contains no credentials or live activation material',()=>{
  const raw=JSON.stringify(config);
  assert.doesNotMatch(raw,/sk_(?:live|test)_|rk_(?:live|test)_|whsec_|api[_-]?key|secret/i);
  assert.equal(config.observability.enabled,false);
});

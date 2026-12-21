import {readFileSync} from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { stampReleaseConfig } from '../scripts/stamp-release.mjs';

const SAMPLE = JSON.stringify({
  name:'jusspay',keep_vars:true,
  services:[{binding:'AUTH',service:'jusspay-auth'},{binding:'JBH_PRIVATE_WORKER',service:'jbh-private-payment-control'}],
  vars:{INTRODUCTORY_OFFERS_ENABLED:'false',LIVE_INTRODUCTORY_OFFERS_ENABLED:'false',APPROVED_PLANS:'{}',JBH_ORDERS_ENABLED:'true',JBH_STRIPE_LIVE:'true',JBH_LIVE_CHARGES_APPROVED:'false',RELEASE_SHA:'f8872857fc6f020580d0a3b71b02a9b5d45c6ece'},
  previews:{vars:{STRIPE_LIVE:'false',PAYMENTS_ENABLED:'false',JBH_ORDERS_ENABLED:'false',JBH_STRIPE_LIVE:'false',JBH_LIVE_CHARGES_APPROVED:'false',JBH_PRIVATE_RECEIPTS_ENABLED:'false',INTRODUCTORY_OFFERS_ENABLED:'false',LIVE_INTRODUCTORY_OFFERS_ENABLED:'false',PROMPTOS_SITE_BILLING_ENABLED:'false',RELEASE_SHA:'preview-not-production'},durable_objects:{bindings:[{name:'JBH_ORDERS',class_name:'JbhOrderBook'}]}}
});
const SHA='7519f3231f567d6aac5cae6beb6abc2097a13152';

test('stamps exact build commit but preserves bindings, payment locks and isolated preview',()=>{
  const before=JSON.parse(SAMPLE);
  const stamped=JSON.parse(stampReleaseConfig(SAMPLE,SHA));
  assert.equal(stamped.vars.RELEASE_SHA,SHA);
  stamped.vars.RELEASE_SHA=before.vars.RELEASE_SHA;
  assert.deepEqual(stamped,before);
});
test('rejects missing, abbreviated, malformed or forged commit ids',()=>{
  for(const id of ['',undefined,'abc',SHA.toUpperCase(),'0'.repeat(39)+'z'])
    assert.throws(()=>stampReleaseConfig(SAMPLE,id),/WORKERS_CI_COMMIT_SHA/);
});
test('refuses a production config with live charging enabled',()=>{
  const config=JSON.parse(SAMPLE);config.vars.JBH_LIVE_CHARGES_APPROVED='true';
  assert.throws(()=>stampReleaseConfig(JSON.stringify(config),SHA),/payment/);
});
test('refuses a preview with live payments enabled or production services',()=>{
  const config=JSON.parse(SAMPLE);config.previews.vars.JBH_STRIPE_LIVE='true';
  assert.throws(()=>stampReleaseConfig(JSON.stringify(config),SHA),/preview/);
  config.previews.vars.JBH_STRIPE_LIVE='false';config.previews.services=[{binding:'JBH_PRIVATE_WORKER',service:'jbh-private-payment-control'}];
  assert.throws(()=>stampReleaseConfig(JSON.stringify(config),SHA),/preview/);
});
test('stamping cannot overwrite independently administered payment secrets',()=>{
  for(const name of ['JBH_FOUNDER_LIVE_APPROVAL','JBH_LIVE_EMERGENCY_STATE']){
    const config=JSON.parse(SAMPLE);
    config.vars[name]='false';
    assert.throws(()=>stampReleaseConfig(JSON.stringify(config),SHA),/Runtime payment authority/);
    delete config.vars[name];
    config.previews.vars[name]='false';
    assert.throws(()=>stampReleaseConfig(JSON.stringify(config),SHA),/Runtime payment authority/);
  }
});

test('nested bindings and name references cannot declare payment authority',()=>{for(const name of ['JBH_FOUNDER_LIVE_APPROVAL','JBH_LIVE_EMERGENCY_STATE']){const cfg=JSON.parse(SAMPLE);cfg.env={nested:{bindings:[{name}]}};assert.throws(()=>stampReleaseConfig(JSON.stringify(cfg),SHA),/Runtime payment authority/);cfg.env={nested:{bindings:[{[name]:'false'}]}};assert.throws(()=>stampReleaseConfig(JSON.stringify(cfg),SHA),/Runtime payment authority/);}});

test('release stamp refuses source overrides of dashboard-owned switches in either direction',()=>{
  for(const key of ['STRIPE_LIVE','PAYMENTS_ENABLED','PROMPTOS_SITE_BILLING_ENABLED']){
    for(const value of ['false','true','']){
      const config=JSON.parse(SAMPLE);config.vars[key]=value;
      assert.throws(()=>stampReleaseConfig(JSON.stringify(config),SHA),/dashboard-owned payment/);
    }
  }
  const config=JSON.parse(SAMPLE);delete config.keep_vars;
  assert.throws(()=>stampReleaseConfig(JSON.stringify(config),SHA),/dashboard-owned payment/);
});
test('release stamp preserves the empty production catalog and explicit preview locks',()=>{
  for(const key of ['PAYMENTS_ENABLED','PROMPTOS_SITE_BILLING_ENABLED','INTRODUCTORY_OFFERS_ENABLED']){
    const config=JSON.parse(SAMPLE);delete config.previews.vars[key];
    assert.throws(()=>stampReleaseConfig(JSON.stringify(config),SHA),/preview/i);
  }
  const config=JSON.parse(SAMPLE);config.vars.APPROVED_PLANS='{"test":{}}';
  assert.throws(()=>stampReleaseConfig(JSON.stringify(config),SHA),/production payment/);
});
test('checked-in config passes release stamping without changing unowned values',()=>{
  const config=readFileSync(new URL('../wrangler.jsonc',import.meta.url),'utf8');
  const result=JSON.parse(stampReleaseConfig(config,SHA));
  assert.equal(result.vars.RELEASE_SHA,SHA);
  assert.equal(result.vars.PAYMENTS_ENABLED,undefined);
  assert.equal(result.previews.vars.PAYMENTS_ENABLED,'false');
});

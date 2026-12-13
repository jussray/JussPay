import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateDomains } from '../scripts/verify-worker-domain-isolation.mjs';
const production = { hostname: 'jusspay.jussco.company', service: 'jusspay', environment: 'production' };
const observedSandbox = { hostname: 'www.jusspay.jussco.company', service: 'jusspay-jbh-sandbox' };
test('rejects observed public sandbox custom domain', () => {
  const r = evaluateDomains([production, observedSandbox]);
  assert.equal(r.ok, false);
  assert.deepEqual(r.violations.map(x => x.code), ['PUBLIC_SANDBOX_DOMAIN']);
});
test('accepts complete inventory with canonical production binding and no sandbox domain', () => {
  assert.equal(evaluateDomains([production]).ok, true);
});
test('rejects missing production binding', () => {
  assert.equal(evaluateDomains([]).ok, false);
});
test('rejects wrong production binding', () => {
  assert.equal(evaluateDomains([{...production, service:'other'}]).ok, false);
});
test('rejects malformed data rather than falsely passing', () => {
  assert.throws(() => evaluateDomains([production, null]));
  assert.throws(() => evaluateDomains({}));
});
test('rejects unexpected www destination and case variants of sandbox service', () => {
  assert.equal(evaluateDomains([production,{hostname:'WWW.JUSSPAY.JUSSCO.COMPANY',service:'other'}]).ok,false);
  assert.equal(evaluateDomains([production,{hostname:'other.example',service:'JUSSPAY-JBH-SANDBOX'}]).ok,false);
});

const { evaluateProviderResponse } = await import('../scripts/verify-worker-domain-isolation.mjs');
test('fails closed on incomplete provider pagination or unsuccessful response', () => {
  assert.throws(() => evaluateProviderResponse({success:true,result:[production],result_info:{total_count:2}}));
  assert.throws(() => evaluateProviderResponse({success:false,result:[production],result_info:{total_count:1}}));
  assert.equal(evaluateProviderResponse({success:true,result:[production],result_info:{total_count:1}}).ok,true);
});
test('rejects duplicate hostname evidence', () => {
  assert.throws(() => evaluateDomains([production,production]));
});

test('rejects canonical binding to a same-named nonproduction service', () => {
  assert.equal(evaluateDomains([{...production, environment:'staging'}]).ok, false);
});
test('rejects canonical binding without environment evidence', () => {
  assert.equal(evaluateDomains([{hostname:production.hostname, service:production.service}]).ok, false);
});
test('requires production environment for a public www alias when present', () => {
  const alias = {...production, hostname:'www.jusspay.jussco.company'};
  assert.equal(evaluateDomains([production, alias]).ok, true);
  assert.equal(evaluateDomains([production, {...alias, environment:'preview'}]).ok, false);
});

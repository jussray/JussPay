import test from 'node:test';
import assert from 'node:assert/strict';
import { gatewayPrice, gatewayPriceCatalog, planGatewayRules, assertVerifiedGatewayPrice } from '../src/gateway-pricing.mjs';

const wallet = '0x' + '1'.repeat(40);
const resource = { path: '/api/gateway/resources/design-export', tier: 'basic' };

test('approved paid-only USD tiers are fixed and use exact six-decimal amounts', () => {
  const c = gatewayPriceCatalog();
  assert.equal(c.freeTier, false);
  assert.equal(c.minimumCents, 25);
  assert.equal(c.maximumCents, 100);
  assert.deepEqual(c.tiers.map(t => [t.cents, t.atomicUnits]), [[25,'250000'],[50,'500000'],[75,'750000'],[100,'1000000']]);
});
test('free, custom, variable and unknown tiers are refused', () => {
  for (const invalid of ['free','enterprise','custom','0.25','upto',0,25,null,undefined])
    assert.throws(() => gatewayPrice(invalid), /Unknown paid tier/);
});
test('provider rules use exact price, exact host, method, resource, no query; disabled by default', () => {
  const { rules } = planGatewayRules({wallet, resources:[resource]});
  assert.deepEqual(rules, [{enabled:false, scheme:'exact', address:wallet, price:'250000',
    expression:'(http.host eq "paid.jussco.company" and http.request.method eq "GET" and http.request.uri.path eq "/api/gateway/resources/design-export" and http.request.uri.query eq "")',
    description:'Juss & Co Gateway: basic (25 cents USD)'}]);
});
test('no wallet, zero address, missing resources, duplicated resources or existing routes', () => {
  for (const a of [undefined, '', '0x'+'0'.repeat(40), 'not-a-wallet']) assert.throws(() => planGatewayRules({wallet:a,resources:[resource]}));
  for (const resources of [[],undefined,[resource,resource], ['/'], [null], ...['/','/api/checkout','/api/premium/example','/api/gateway/resources/*','/api/gateway/resources/../admin','/api/gateway/resources/x?free=1','/api/gateway/resources/x" or true','/api/gateway/resources/a%2fb'].map(path=>[{path,tier:'basic'}])])
    assert.throws(()=>planGatewayRules({wallet,resources}));
});
test('a sparse resource list is rejected instead of emitting a null rule', () => {
  assert.throws(() => planGatewayRules({wallet, resources: new Array(1)}), /Resource must be unique/);
  assert.throws(() => planGatewayRules({wallet, resources: [resource, , {...resource, path: resource.path + '-second'}]}), /Resource must be unique/);
});
test('verified claims must match exact resource and price; no zero or partial settlement', () => {
  const claims = {scheme:'exact',amount:'250000',aud:'https://paid.jussco.company'+resource.path};
  assert.equal(assertVerifiedGatewayPrice(claims,resource).cents,25);
  for (const bad of [{amount:'0'},{amount:'249999'},{amount:'1000001'},{amount:250000},{scheme:'upto'},{aud:'https://jussco.company'+resource.path},{aud:claims.aud+'?x=1'}])
    assert.throws(()=>assertVerifiedGatewayPrice({...claims,...bad},resource));
  assert.throws(()=>assertVerifiedGatewayPrice(null,resource));
});

import worker from '../src/worker.mjs';
test('pricing metadata is not a paid resource or activation; unmounted paid paths return 404', async () => {
 const response=await worker.fetch(new Request('https://paid.jussco.company/api/gateway/pricing'),{});
 assert.equal(response.status,200);
 const p=await response.json();
 assert.equal(p.activation,'not_active'); assert.equal(p.freeTier,false);
 const paid=await worker.fetch(new Request('https://paid.jussco.company'+resource.path,{headers:{'PAYMENT-CONTEXT':'forged'}}),{});
 assert.equal(paid.status,404);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {handleBilling} from '../site/billing.mjs';
import worker from '../src/worker.mjs';
const origin='https://preview.example';
const req=(path,init={})=>new Request(origin+path,init);
const env={SITE_BILLING_MODE:'sandbox',SITE_AUTH_MODE:'cloudflare-access',AUTH:{fetch:async()=>Response.json({subject:'https://fixture.cloudflareaccess.com#test-user',audience:'jusspay',expiresAt:Date.now()/1000+60})},BILLING_API:{fetch:async r=>Response.json({path:new URL(r.url).pathname,auth:r.headers.get('authorization')})}};
const token={'cf-access-jwt-assertion':'test.token.value'};
test('disabled bridge fails closed',async()=>assert.equal((await handleBilling(req('/api/account/catalog'),{})).status,503));
test('catalog uses fixed sandbox path and requires Access identity',async()=>{assert.equal((await handleBilling(req('/api/account/catalog'),env)).status,401);assert.deepEqual(await (await handleBilling(req('/api/account/catalog',{headers:token}),env)).json(),{path:'/site-sandbox/catalog',auth:'Bearer test.token.value'});});
test('entitlements require a visitor token',async()=>assert.equal((await handleBilling(req('/api/account/entitlements'),env)).status,401));
test('visitor token forwarded to private billing worker',async()=>assert.deepEqual(await (await handleBilling(req('/api/account/entitlements',{headers:token}),env)).json(),{path:'/site-sandbox/entitlements',auth:'Bearer test.token.value'}));
test('unknown routes cannot proxy webhooks or other paths',async()=>assert.equal((await handleBilling(req('/api/account/webhook',{headers:token}),env)).status,404));
test('cross origin checkout denied',async()=>assert.equal((await handleBilling(req('/api/account/checkout',{method:'POST',headers:{...token,origin:'https://other.example','content-type':'application/json'},body:'{"product":"chief"}'}),env)).status,403));
test('client price injection rejected',async()=>assert.equal((await handleBilling(req('/api/account/checkout',{method:'POST',headers:{...token,origin,'content-type':'application/json'},body:'{"product":"chief","priceId":"price_bad"}'}),env)).status,400));
test('checkout forwards only product and returns a safe provider URL',async()=>{let seen;const e={...env,BILLING_API:{fetch:async r=>{seen=await r.json();assert.equal(new URL(r.url).pathname,'/site-sandbox/checkout');return Response.json({url:'https://checkout.stripe.com/c/pay/cs_test_123'});}}};const r=await handleBilling(req('/api/account/checkout',{method:'POST',headers:{...token,origin,'content-type':'application/json'},body:'{"product":"chief"}'}),e);assert.equal(r.status,200);assert.deepEqual(seen,{product:'chief'});assert.equal(r.headers.get('cache-control'),'no-store');});
test('unsafe provider URL blocked',async()=>{const e={...env,BILLING_API:{fetch:async()=>Response.json({url:'https://checkout.stripe.com.evil.example/'})}};assert.equal((await handleBilling(req('/api/account/portal',{method:'POST',headers:{...token,origin,'content-type':'application/json'},body:'{}'}),e)).status,502);});
test('sandbox aliases refuse live mode even with a test key',async()=>assert.equal((await worker.fetch(req('/site-sandbox/catalog'),{STRIPE_LIVE:'true',STRIPE_SECRET_KEY:'rk_test_fixture'})).status,503));
test('sandbox aliases refuse live credentials even in test mode',async()=>assert.equal((await worker.fetch(req('/site-sandbox/catalog'),{STRIPE_LIVE:'false',STRIPE_SECRET_KEY:'rk_live_fixture'})).status,503));
test('sandbox alias cannot dispatch arbitrary routes',async()=>assert.equal((await worker.fetch(req('/site-sandbox/webhook'),{STRIPE_LIVE:'false',STRIPE_SECRET_KEY:'rk_test_fixture'})).status,404));

test('browser-supplied bearer token is not accepted in Access mode',async()=>assert.equal((await handleBilling(req('/api/account/entitlements',{headers:{authorization:'Bearer forged.value.token'}}),env)).status,401));
test('config discloses no identity credentials',async()=>assert.deepEqual(await (await handleBilling(req('/api/account/config',{headers:token}),env)).json(),{provider:'cloudflare-access'}));

test('Access mode does not fall back to Supabase or accept an unverified assertion',async()=>{
  const r=req('/api/account/catalog',{headers:token});
  assert.equal((await handleBilling(r,{...env,AUTH:undefined})).status,503);
  assert.equal((await handleBilling(r,{...env,AUTH:{fetch:async()=>new Response(null,{status:401})}})).status,401);
  assert.equal((await handleBilling(r,{...env,AUTH:{fetch:async()=>Response.json({subject:'test',audience:'jusspay',expiresAt:1})}})).status,401);
  assert.equal((await handleBilling(r,{...env,SITE_AUTH_MODE:'unknown'})).status,503);
});

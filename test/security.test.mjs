import test from 'node:test';
import assert from 'node:assert/strict';
import worker,{BillingAccount,verifySignature,plans,stripeConfiguration} from '../src/worker.mjs';
const encoder=new TextEncoder();
async function signature(raw,secret,t){const k=await crypto.subtle.importKey('raw',encoder.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);const s=await crypto.subtle.sign('HMAC',k,encoder.encode(`${t}.${raw}`));return `t=${t},v1=${Buffer.from(s).toString('hex')}`;}
const sandbox=JSON.stringify({approved:true,accountId:'acct_1U4xNyRs4gw4sfJH',verificationReceipt:'unit-test fixture, not deployed',products:{promptos:'prod_VZSVPKfsqwNYrQ'}});
const plan={approved:true,priceId:'price_approved',unitAmount:1000,currency:'usd',interval:'month',termsUrl:'https://merchant.example/terms',entitlements:['example:feature']};
function storage(){let db=new Map();return {async get(k){return structuredClone(db.get(k));},async put(k,v){db.set(k,structuredClone(v));},async list({prefix}){return new Map([...db].filter(([k])=>k.startsWith(prefix)));},async transaction(fn){const before=structuredClone(db);try{return await fn(this);}catch(e){db=before;throw e;}}};}
function context(){const state={storage:storage(),blockConcurrencyWhile:fn=>fn()};let current={id:'sub_one',customer:'cus_one',metadata:{jusspay_subject:'user-one',jusspay_product:'promptos'},status:'active',items:{data:[{quantity:1,price:{id:'price_approved'},current_period_end:Math.floor(Date.now()/1000)+3600}]}};let calls=0;const env={APPROVED_PLANS:JSON.stringify({promptos:plan}),STRIPE_FETCH:async url=>{calls++;assert.match(url,/subscriptions\/sub_one$/);return Response.json(current);}};return {state,env,billing:new BillingAccount(state,env),set:s=>{current=s;},get:()=>structuredClone(current),calls:()=>calls};}
function event(id,type='customer.subscription.updated'){return {event:{id,type,data:{object:{id:'sub_one'}}},customerId:'cus_one',subject:'user-one'};}
test('raw-body signatures reject altered content, expired/future signatures, duplicate timestamps and wrong secrets',async()=>{const raw='{"id":"evt_signed"}',t=1700000000,h=await signature(raw,'secret',t);assert.equal(await verifySignature(raw,h,'secret',t),true);assert.equal(await verifySignature(raw+' ',h,'secret',t),false);assert.equal(await verifySignature(raw,h,'other',t),false);assert.equal(await verifySignature(raw,h,'secret',t+301),false);assert.equal(await verifySignature(raw,h,'secret',t-301),false);assert.equal(await verifySignature(raw,h+',t='+t,'secret',t),false);});
test('JussPay release identity route is exact-SHA-only and does not activate payments', async () => {
  const url='https://billing.example/version';
  const sha='0123456789abcdef0123456789abcdef01234567';
  const missing=await worker.fetch(new Request(url),{});
  assert.equal(missing.status,503);
  assert.deepEqual(await missing.json(),{ok:false,sha:null,error:'release_sha_unconfigured'});
  const invalid=await worker.fetch(new Request(url),{RELEASE_SHA:'dev'});
  assert.equal(invalid.status,503);
  const live=await worker.fetch(new Request(url),{RELEASE_SHA:sha,STRIPE_LIVE:'false',JBH_STRIPE_LIVE:'false'});
  assert.equal(live.status,200);
  assert.deepEqual(await live.json(),{ok:true,sha,service:'JussPay'});
  assert.equal(live.headers.get('cache-control'),'no-store');
  assert.equal((await worker.fetch(new Request(url,{method:'POST'}),{RELEASE_SHA:sha})).status,405);
  assert.equal((await worker.fetch(new Request('https://billing.example/checkout',{method:'POST'}),{RELEASE_SHA:sha})).status,503);
});

test('unconfigured runtime fails closed and unknown products never get fabricated prices',async()=>{assert.equal((await worker.fetch(new Request('https://billing.example/health'),{})).status,503);assert.equal((await worker.fetch(new Request('https://billing.example/checkout',{method:'POST'}),{})).status,503);const catalog=await (await worker.fetch(new Request('https://billing.example/catalog'),{})).json();assert.equal(catalog.length,Object.keys((await import('../src/worker.mjs')).PRODUCTS).length - 1);assert.ok(catalog.every(x=>x.purchaseStatus==='unavailable' && !('unitAmount' in x)));assert.throws(()=>plans({APPROVED_PLANS:JSON.stringify({promptos:{...plan,approved:false}})}));});
test('live /checkout reconciliation rejects a metered price the way the sandbox matcher does',async()=>{const metered={id:'price_approved',product:{id:'prod_VZSVPKfsqwNYrQ',active:true,livemode:false},active:true,livemode:false,type:'recurring',currency:'usd',unit_amount:1000,recurring:{interval:'month',interval_count:1,usage_type:'metered'}};const run=async price=>{const calls=[];const env={STRIPE_SECRET_KEY:'sk_test_unit',STRIPE_WEBHOOK_SECRET:'whsec_unit',STRIPE_API_VERSION:'2025-01-27.acacia',STRIPE_LIVE:'false',TEST_STRIPE_CONFIG:sandbox,APPROVED_PLANS:JSON.stringify({promptos:plan}),APPROVED_REFUND_POLICY:'account_hold',PAYMENTS_ENABLED:'true',APP_ORIGIN:'https://merchant.example',AUTH:{fetch:async()=>Response.json({subject:'user-one',audience:'jusspay',expiresAt:Math.floor(Date.now()/1000)+600})},STRIPE_FETCH:async url=>{const p=new URL(url).pathname;calls.push(p);if(p==='/v1/account')return Response.json({id:'acct_1U4xNyRs4gw4sfJH',charges_enabled:true,details_submitted:true});if(p==='/v1/customers')return Response.json({id:'cus_one',livemode:false,metadata:{}});if(p==='/v1/prices/price_approved')return Response.json(price);if(p==='/v1/checkout/sessions')return Response.json({id:'cs_unit',url:'https://checkout.stripe.com/c/unit',customer:'cus_one',client_reference_id:'user-one',metadata:{jusspay_product:'promptos'},mode:'subscription',livemode:false,status:'open',automatic_tax:{enabled:true,status:'requires_location_inputs'},billing_address_collection:'required'});throw new Error('unexpected '+p);}};const inst=new BillingAccount({storage:storage()},env);env.BILLING={idFromName:n=>n,get:()=>({fetch:req=>inst.fetch(req)})};const r=await worker.fetch(new Request('https://billing.example/checkout',{method:'POST',headers:{authorization:'Bearer unit-token','content-type':'application/json'},body:JSON.stringify({product:'promptos'})}),env);return {status:r.status,body:await r.json(),calls};};const licensed=await run({...metered,recurring:{...metered.recurring,usage_type:'licensed'}});assert.equal(licensed.status,200);const blocked=await run(metered);assert.equal(blocked.status,503);assert.equal(blocked.body.error,'price_configuration_mismatch');assert.ok(!blocked.calls.includes('/v1/checkout/sessions'));});
test('visitor identity is taken only from trusted AUTH binding; forged user header is rejected',async()=>{const env={STRIPE_SECRET_KEY:'not-a-real-key',STRIPE_WEBHOOK_SECRET:'not-a-real-secret',STRIPE_API_VERSION:'test-only',STRIPE_LIVE:'false',APPROVED_REFUND_POLICY:'account_hold',PAYMENTS_ENABLED:'true',TEST_STRIPE_CONFIG:sandbox,APP_ORIGIN:'https://merchant.example',BILLING:{},AUTH:{fetch:()=>{throw Error('must not be reached');}}};const r=await worker.fetch(new Request('https://billing.example/entitlements',{headers:{'x-user-id':'victim'}}),env);assert.equal(r.status,401);});
test('webhook processing is durable-idempotent and fetches present state instead of replayed snapshots',async()=>{const c=context();await c.billing.event(event('evt_one'));assert.equal((await c.billing.readEntitlements()).length,1);await c.billing.event(event('evt_one'));assert.equal(c.calls(),1);const cancelled=c.get();cancelled.status='canceled';c.set(cancelled);await c.billing.event(event('evt_old'));assert.deepEqual(await c.billing.readEntitlements(),[]);});
test('foreign subscription never grants access or records event success',async()=>{const c=context();const foreign=c.get();foreign.customer='cus_victim';c.set(foreign);await assert.rejects(c.billing.event(event('evt_foreign')),/subscription_identity_mismatch/);assert.equal(await c.state.storage.get('event:evt_foreign'),undefined);assert.deepEqual(await c.billing.readEntitlements(),[]);});
test('unknown price and unpaid subscription do not grant features',async()=>{for(const modify of [s=>{s.items.data[0].price.id='price_unapproved';},s=>{s.status='past_due';},s=>{s.items.data[0].current_period_end=1;}]){const c=context();const s=c.get();modify(s);c.set(s);await c.billing.event(event('evt_no_access'));assert.deepEqual(await c.billing.readEntitlements(),[]);}});
test('refund or dispute suspends all account delivery and subsequent renewal cannot restore it',async()=>{for(const type of ['charge.refunded','charge.dispute.created']){const c=context();await c.billing.event(event('evt_active'));await c.billing.event(event('evt_revoke',type));await c.billing.event(event('evt_later'));assert.deepEqual(await c.billing.readEntitlements(),[]);assert.equal((await c.state.storage.get('suspended')).reason,type);}});
test('browser return cannot provision access',async()=>{assert.equal((await worker.fetch(new Request('https://billing.example/success?session_id=forged'),{})).status,503);const c=context();assert.deepEqual(await c.billing.readEntitlements(),[]);});
test('checkout uses approved server price, fixed return URLs and customer owned by authenticated subject',async()=>{
  const calls=[];const state={storage:storage(),blockConcurrencyWhile:fn=>fn()};
  const env={APPROVED_PLANS:JSON.stringify({promptos:plan}),STRIPE_SECRET_KEY:'unit-test-only',STRIPE_WEBHOOK_SECRET:'unit-test-only',STRIPE_API_VERSION:'unit-test-only',STRIPE_LIVE:'false',APPROVED_REFUND_POLICY:'account_hold',PAYMENTS_ENABLED:'true',TEST_STRIPE_CONFIG:sandbox,APP_ORIGIN:'https://merchant.example',AUTH:{fetch:async r=>{assert.equal(r.headers.get('authorization'),'Bearer valid-user-token');return Response.json({subject:'user-one',audience:'jusspay',expiresAt:Date.now()/1000+60});}},STRIPE_FETCH:async(url,init)=>{
    calls.push({url,init});const path=new URL(url).pathname;
    if(path==='/v1/account')return Response.json({id:'acct_1U4xNyRs4gw4sfJH',charges_enabled:true,details_submitted:true});
    if(path==='/v1/customers'){assert.equal(init.body.get('metadata[jusspay_subject]'),'user-one');return Response.json({id:'cus_one'});}
    if(path==='/v1/prices/price_approved')return Response.json({active:true,livemode:false,product:{id:'prod_VZSVPKfsqwNYrQ',active:true,livemode:false},unit_amount:1000,currency:'usd',recurring:{interval:'month',interval_count:1}});
    if(path==='/v1/checkout/sessions'){assert.equal(init.body.get('automatic_tax[enabled]'),'true');assert.equal(init.body.get('billing_address_collection'),'required');assert.equal(init.body.get('customer_update[address]'),'auto');assert.equal(init.body.get('line_items[0][price]'),'price_approved');assert.equal(init.body.get('customer'),'cus_one');assert.equal(init.body.get('success_url'),'https://merchant.example/account?checkout=processing');assert.equal(init.body.get('subscription_data[metadata][jusspay_subject]'),'user-one');return Response.json({id:'cs_one',url:'https://checkout.stripe.com/unit-test',customer:'cus_one',client_reference_id:'user-one',metadata:{jusspay_product:'promptos'},mode:'subscription',livemode:false,status:'open',automatic_tax:{enabled:true,status:'requires_location_inputs'},billing_address_collection:'required'});}
    throw Error(`unexpected ${path}`);
  }};
  const billing=new BillingAccount(state,env);env.BILLING={idFromName:s=>{assert.equal(s,'test:user-one');return s;},get:()=>billing};
  const r=await worker.fetch(new Request('https://billing.example/checkout',{method:'POST',headers:{authorization:'Bearer valid-user-token'},body:JSON.stringify({product:'promptos',priceId:'price_attacker',subject:'victim',success_url:'https://evil.example'})}),env);
  assert.equal(r.status,200);assert.equal((await r.json()).url,'https://checkout.stripe.com/unit-test');assert.equal(await state.storage.get('customer'),'cus_one');assert.deepEqual(await billing.readEntitlements(),[]);
});
test('catalog withdrawal removes previously recorded access immediately',async()=>{const c=context();await c.billing.event(event('evt_paid'));assert.equal((await c.billing.readEntitlements()).length,1);c.env.APPROVED_PLANS='{}';assert.deepEqual(await c.billing.readEntitlements(),[]);});
test('signed webhook from the wrong Stripe mode is rejected before any provider call',async()=>{const raw=JSON.stringify({id:'evt_wrong_mode',livemode:true,type:'checkout.session.completed',data:{object:{customer:'cus_one'}}});const t=Math.floor(Date.now()/1000);const env={STRIPE_SECRET_KEY:'unit-test-only',STRIPE_WEBHOOK_SECRET:'secret',STRIPE_API_VERSION:'unit-test-only',STRIPE_LIVE:'false',APPROVED_REFUND_POLICY:'account_hold',PAYMENTS_ENABLED:'true',TEST_STRIPE_CONFIG:sandbox,APP_ORIGIN:'https://merchant.example',BILLING:{},AUTH:{},STRIPE_FETCH:()=>{throw Error('must not call provider');}};const r=await worker.fetch(new Request('https://billing.example/webhook',{method:'POST',headers:{'stripe-signature':await signature(raw,'secret',t)},body:raw}),env);assert.equal(r.status,400);assert.equal((await r.json()).error,'wrong_event_context');});
test('prototype-shaped unknown catalog keys cannot become approved products',()=>{assert.throws(()=>plans({APPROVED_PLANS:'{"__proto__":{"approved":true}}'}),/unapproved_catalog/);});
function endpointFixture(){
  const state={storage:storage(),blockConcurrencyWhile:fn=>fn()};
  const calls=[];let status='canceled';let sessionStatus='complete';let sequence=0;let chargesEnabled=true;let productActive=true;
  const env={APPROVED_PLANS:JSON.stringify({promptos:plan}),APPROVED_REFUND_POLICY:'account_hold',PAYMENTS_ENABLED:'true',STRIPE_SECRET_KEY:'unit-test-only',STRIPE_WEBHOOK_SECRET:'secret',STRIPE_API_VERSION:'unit-test-only',STRIPE_LIVE:'false',TEST_STRIPE_CONFIG:sandbox,APP_ORIGIN:'https://merchant.example',AUTH:{fetch:async()=>Response.json({subject:'user-one',audience:'jusspay',expiresAt:Date.now()/1000+60})},STRIPE_FETCH:async(url,init)=>{
    const path=new URL(url).pathname;calls.push({path,method:init.method,key:init.headers['Idempotency-Key']});
    if(path==='/v1/account')return Response.json({id:'acct_1U4xNyRs4gw4sfJH',charges_enabled:chargesEnabled,details_submitted:chargesEnabled});
    if(path==='/v1/customers/cus_one')return Response.json({id:'cus_one',livemode:false,metadata:{jusspay_subject:'user-one'}});
    if(path==='/v1/checkout/sessions/cs_old')return Response.json({id:'cs_old',customer:'cus_one',status:sessionStatus,subscription:'sub_one',url:'https://checkout.stripe.com/stale'});
    if(path==='/v1/checkout/sessions/cs_old/expire')return Response.json({id:'cs_old',status:'expired'});
    if(path==='/v1/subscriptions/sub_one')return Response.json({id:'sub_one',customer:'cus_one',metadata:{jusspay_subject:'user-one',jusspay_product:'promptos'},status,items:{data:[{quantity:1,price:{id:'price_approved'},current_period_end:Date.now()/1000+3600}]}});
    if(path.startsWith('/v1/prices/')){assert.equal(new URL(url).searchParams.get('expand[]'),'product');const p=JSON.parse(env.APPROVED_PLANS).promptos;return Response.json({active:true,livemode:false,product:{id:'prod_VZSVPKfsqwNYrQ',active:productActive,livemode:false},unit_amount:p.unitAmount,currency:p.currency,recurring:{interval:p.interval,interval_count:1}});}
    if(path==='/v1/checkout/sessions')return Response.json({id:`cs_new${++sequence}`,url:'https://checkout.stripe.com/fresh',customer:'cus_one',client_reference_id:'user-one',metadata:{jusspay_product:'promptos'},mode:'subscription',livemode:false,status:'open',automatic_tax:{enabled:true,status:'requires_location_inputs'},billing_address_collection:'required'});
    throw Error(`unexpected ${path}`);
  }};
  const billing=new BillingAccount(state,env);env.BILLING={idFromName:s=>{calls.push({namespace:s});return s;},get:()=>billing};
  return {env,state,billing,calls,setStatus:s=>{status=s;},setSession:s=>{sessionStatus=s;},disableCharges:()=>{chargesEnabled=false;},archiveProduct:()=>{productActive=false;},checkout:()=>worker.fetch(new Request('https://billing.example/checkout',{method:'POST',headers:{authorization:'Bearer valid'},body:'{"product":"promptos"}'}),env)};
}
test('canceled and incomplete-expired subscriptions can resubscribe using a new persisted checkout attempt',async()=>{for(const status of ['canceled','incomplete_expired']){const f=endpointFixture();f.setStatus(status);await f.state.storage.put('customer','cus_one');await f.state.storage.put('checkout:promptos',{id:'cs_old',key:'previous-attempt',fingerprint:'old'});const r=await f.checkout();assert.equal(r.status,200);assert.equal((await r.json()).url,'https://checkout.stripe.com/fresh');const receipt=await f.state.storage.get('checkout:promptos');assert.notEqual(receipt.key,'previous-attempt');assert.equal(receipt.id,'cs_new1');assert.ok(f.calls.some(x=>x.namespace==='test:user-one'));}});
test('nonterminal subscription states never permit a duplicate purchase',async()=>{for(const status of ['active','past_due','unpaid','paused','incomplete']){const f=endpointFixture();f.setStatus(status);await f.state.storage.put('customer','cus_one');await f.state.storage.put('checkout:promptos',{id:'cs_old',key:'previous',fingerprint:'old'});const r=await f.checkout();assert.equal(r.status,409);assert.ok(!f.calls.some(x=>x.path==='/v1/checkout/sessions'));}});
test('suspended accounts cannot start or reuse a checkout and make no Stripe calls',async()=>{const f=endpointFixture();await f.state.storage.put('suspended',{reason:'refund'});assert.equal((await f.checkout()).status,409);assert.ok(!f.calls.some(x=>x.path));});
test('changed price or terms expires stale open checkout before issuing its replacement',async()=>{for(const change of [p=>{p.priceId='price_changed';p.unitAmount=1200;},p=>{p.termsUrl='https://merchant.example/new-terms';}]){const f=endpointFixture();f.setSession('open');await f.state.storage.put('customer','cus_one');await f.state.storage.put('checkout:promptos',{id:'cs_old',key:'old',fingerprint:'previous-approved-offer'});const p=structuredClone(plan);change(p);f.env.APPROVED_PLANS=JSON.stringify({promptos:p});const r=await f.checkout();assert.equal(r.status,200);const paths=f.calls.filter(x=>x.path).map(x=>x.path);assert.ok(paths.indexOf(`/v1/prices/${p.priceId}`)<paths.indexOf('/v1/checkout/sessions/cs_old'));assert.ok(paths.indexOf('/v1/checkout/sessions/cs_old/expire')<paths.indexOf('/v1/checkout/sessions'));assert.equal((await r.json()).url,'https://checkout.stripe.com/fresh');}});
test('withdrawn plan cannot reuse an open checkout; missing refund policy cannot accept payment',async()=>{for(const alter of [f=>{f.env.APPROVED_PLANS='{}';},f=>{delete f.env.APPROVED_REFUND_POLICY;}]){const f=endpointFixture();f.setSession('open');await f.state.storage.put('checkout:promptos',{id:'cs_old',key:'old'});alter(f);assert.ok((await f.checkout()).status>=400);assert.ok(!f.calls.some(x=>x.path));}});
test('signed cancellation/refund still processes when charging and sales configuration are disabled',async()=>{for(const type of ['customer.subscription.deleted','charge.refunded']){const f=endpointFixture();f.disableCharges();delete f.env.AUTH;delete f.env.APP_ORIGIN;delete f.env.APPROVED_REFUND_POLICY;f.env.APPROVED_PLANS='invalid sales config';await f.state.storage.put('customer','cus_one');const raw=JSON.stringify({id:`evt_${type}`,livemode:false,type,data:{object:{id:'sub_one',customer:'cus_one'}}});const t=Math.floor(Date.now()/1000);const r=await worker.fetch(new Request('https://billing.example/webhook',{method:'POST',headers:{'stripe-signature':await signature(raw,'secret',t)},body:raw}),f.env);assert.equal(r.status,200);assert.ok(await f.state.storage.get(`event:evt_${type}`));if(type==='charge.refunded')assert.ok(await f.state.storage.get('suspended'));else assert.equal((await f.state.storage.get('subscription:sub_one')).active,false);}});
test('sandbox requires explicit separately approved mapping; live defaults to verified live catalog',()=>{assert.throws(()=>stripeConfiguration({STRIPE_LIVE:'false'}),/sandbox_mapping_required/);assert.equal(stripeConfiguration({STRIPE_LIVE:'false',TEST_STRIPE_CONFIG:sandbox}).products.promptos,'prod_VZSVPKfsqwNYrQ');assert.equal(stripeConfiguration({STRIPE_LIVE:'true'}).accountId,'acct_1U4xNyRs4gw4sfJH');});
test('unknown provider result never changes idempotency identity after catalog drift or retention timeout',async()=>{for(const kind of ['changed','expired']){const f=endpointFixture();await f.state.storage.put('customer','cus_one');const fingerprint=await (await import('../src/worker.mjs')).digest(JSON.stringify([plan.priceId,plan.unitAmount,plan.currency,plan.interval,plan.entitlements,plan.termsUrl,f.env.APP_ORIGIN,'automatic_tax_v1']));await f.state.storage.put('checkout:promptos',{key:'pending-unknown',fingerprint:kind==='changed'?'old-offer':fingerprint,createdAt:kind==='expired'?Date.now()-24*60*60*1000:Date.now()});const r=await f.checkout();assert.equal(r.status,409);assert.equal((await r.json()).error,'checkout_reconciliation_required');assert.ok(!f.calls.some(x=>x.method==='POST'));assert.equal((await f.state.storage.get('checkout:promptos')).key,'pending-unknown');}});

test('archived Stripe product blocks even reuse of an existing open checkout',async()=>{const f=endpointFixture();f.archiveProduct();f.setSession('open');await f.state.storage.put('customer','cus_one');await f.state.storage.put('checkout:promptos',{id:'cs_old',key:'old'});const r=await f.checkout();assert.equal(r.status,503);assert.equal((await r.json()).error,'price_configuration_mismatch');assert.ok(!f.calls.some(x=>x.path==='/v1/checkout/sessions/cs_old'));});

test('live purchase preflight requires active live Stripe Tax before customer creation; portal remains independent',async()=>{
  for(const [status,livemode,expected] of [['pending',true,503],['active',false,503],['active',true,502]]){
    const calls=[];
    const env={STRIPE_LIVE:'true',LIVE_INTRODUCTORY_OFFERS_ENABLED:'false',APPROVED_PLANS:JSON.stringify({chief:plan}),APPROVED_REFUND_POLICY:'account_hold',STRIPE_FETCH:async(url,init)=>{
      const path=new URL(url).pathname;calls.push({path,method:init.method});
      if(path==='/v1/account')return Response.json({id:stripeConfiguration({STRIPE_LIVE:'true'}).accountId,charges_enabled:true,details_submitted:true});
      if(path==='/v1/tax/settings')return Response.json({status,livemode});
      if(path==='/v1/customers')return new Response(null,{status:503});
      throw Error('unexpected '+path);
    }};
    const billing=new BillingAccount({storage:storage()},env);
    const r=await billing.fetch(new Request('https://billing.internal/checkout',{method:'POST',body:JSON.stringify({subject:'unit-user',product:'chief'})}));
    assert.equal(r.status,expected);
    assert.equal((await r.json()).error,expected===503?'stripe_tax_not_ready':'stripe_unavailable');
    assert.deepEqual(calls.map(x=>x.path),expected===503?['/v1/account','/v1/tax/settings']:['/v1/account','/v1/tax/settings','/v1/customers']);
    if(expected===503)assert.ok(calls.every(x=>x.method==='GET'));
    calls.length=0;
    const portal=await billing.fetch(new Request('https://billing.internal/portal',{method:'POST',body:JSON.stringify({subject:'unit-user'})}));
    assert.equal(portal.status,404);
    assert.deepEqual(calls.map(x=>x.path),['/v1/account']);
  }
});

// Only synthetic Stripe responses are used; no provider calls or charges.
function overrideCheckoutReply(f,path,changes){
  const original=f.env.STRIPE_FETCH;
  f.env.STRIPE_FETCH=async(url,options)=>{
    const response=await original(url,options);
    if(new URL(url).pathname!==path)return response;
    return Response.json({...await response.json(),...changes});
  };
}
async function seedOpenCheckout(f){
  const fingerprint=await (await import('../src/worker.mjs')).digest(JSON.stringify([plan.priceId,plan.unitAmount,plan.currency,plan.interval,plan.entitlements,plan.termsUrl,f.env.APP_ORIGIN,'automatic_tax_v1']));
  await f.state.storage.put('customer','cus_one');
  await f.state.storage.put('checkout:promptos',{id:'cs_old',key:'prior-attempt',fingerprint,createdAt:Date.now()});
  f.setSession('open');
}
test('standard checkout never returns an untrusted provider destination or malformed session ID',async()=>{
  for(const change of [{url:'https://checkout.stripe.com.evil.example/c/fixture'},
    {url:'https://checkout.stripe.com@evil.example/c/fixture'}, {url:'http://checkout.stripe.com/c/fixture'},
    {url:null},{id:'not_a_checkout_session'},{id:null}]){
    const f=endpointFixture();await f.state.storage.put('customer','cus_one');
    overrideCheckoutReply(f,'/v1/checkout/sessions',change);
    for(let i=0;i<2;i++){
      const r=await f.checkout();assert.equal(r.status,503);
      assert.deepEqual(await r.json(),{error:'checkout_destination_invalid'});
      const attempt=await f.state.storage.get('checkout:promptos');assert.ok(attempt.key);assert.equal(attempt.id,undefined);
      assert.deepEqual(await f.billing.readEntitlements(),[]);
    }
    const keys=f.calls.filter(x=>x.path==='/v1/checkout/sessions').map(x=>x.key);
    assert.equal(keys.length,2);assert.equal(keys[0],keys[1]);
  }
});
test('open checkout reuse rejects a wrong destination without replacing the existing attempt',async()=>{
  const f=endpointFixture();await seedOpenCheckout(f);
  overrideCheckoutReply(f,'/v1/checkout/sessions/cs_old',{url:'https://evil.example/c/fixture',automatic_tax:{enabled:true,status:'requires_location_inputs'},billing_address_collection:'required'});
  const r=await f.checkout();assert.equal(r.status,503);assert.deepEqual(await r.json(),{error:'checkout_destination_invalid'});
  assert.equal((await f.state.storage.get('checkout:promptos')).id,'cs_old');
  assert.ok(!f.calls.some(x=>x.method==='POST'));assert.deepEqual(await f.billing.readEntitlements(),[]);
});
test('open checkout reuse rejects a provider reply for a different session',async()=>{
  const f=endpointFixture();await seedOpenCheckout(f);
  overrideCheckoutReply(f,'/v1/checkout/sessions/cs_old',{id:'cs_other',url:'https://checkout.stripe.com/c/fixture',automatic_tax:{enabled:true,status:'requires_location_inputs'},billing_address_collection:'required'});
  const r=await f.checkout();assert.equal(r.status,503);assert.deepEqual(await r.json(),{error:'checkout_session_mismatch'});
  assert.equal((await f.state.storage.get('checkout:promptos')).id,'cs_old');
  assert.ok(!f.calls.some(x=>x.method==='POST'));
});
test('open checkout reuse preserves the exact approved Stripe-hosted URL and session',async()=>{
  const f=endpointFixture();await seedOpenCheckout(f);
  const url='https://checkout.stripe.com/c/pay/cs_old#hosted-fragment';
  overrideCheckoutReply(f,'/v1/checkout/sessions/cs_old',{url,automatic_tax:{enabled:true,status:'requires_location_inputs'},billing_address_collection:'required'});
  const r=await f.checkout();assert.equal(r.status,200);assert.deepEqual(await r.json(),{url,checkoutSessionId:'cs_old'});
  assert.ok(!f.calls.some(x=>x.method==='POST'));assert.deepEqual(await f.billing.readEntitlements(),[]);
});

test('new checkout response is bound to the authenticated customer, product, mode and open state',async()=>{
  const expected={customer:'cus_one',client_reference_id:'user-one',metadata:{jusspay_product:'promptos'},mode:'subscription',livemode:false,status:'open'};
  for(const [change,status,error] of [
    [{customer:'cus_other'},403,'checkout_identity_mismatch'],
    [{customer:undefined},403,'checkout_identity_mismatch'],
    [{client_reference_id:'another-user'},403,'checkout_identity_mismatch'],
    [{client_reference_id:undefined},403,'checkout_identity_mismatch'],
    [{metadata:{jusspay_product:'chief'}},503,'checkout_context_mismatch'],
    [{metadata:undefined},503,'checkout_context_mismatch'],
    [{mode:'payment'},503,'checkout_context_mismatch'],
    [{mode:undefined},503,'checkout_context_mismatch'],
    [{livemode:true},503,'checkout_context_mismatch'],
    [{livemode:undefined},503,'checkout_context_mismatch'],
    [{status:'complete'},503,'checkout_context_mismatch'],
    [{status:undefined},503,'checkout_context_mismatch']
  ]){
    const f=endpointFixture();await f.state.storage.put('customer','cus_one');
    overrideCheckoutReply(f,'/v1/checkout/sessions',{...expected,...change});
    for(let i=0;i<2;i++){
      const r=await f.checkout();assert.equal(r.status,status);assert.deepEqual(await r.json(),{error});
      const attempt=await f.state.storage.get('checkout:promptos');assert.ok(attempt.key);assert.equal(attempt.id,undefined);
      assert.deepEqual(await f.billing.readEntitlements(),[]);
    }
    const keys=f.calls.filter(x=>x.path==='/v1/checkout/sessions').map(x=>x.key);assert.equal(keys.length,2);assert.equal(keys[0],keys[1]);
  }
  const f=endpointFixture();await f.state.storage.put('customer','cus_one');
  overrideCheckoutReply(f,'/v1/checkout/sessions',expected);
  const r=await f.checkout();assert.equal(r.status,200);assert.deepEqual(await r.json(),{url:'https://checkout.stripe.com/fresh',checkoutSessionId:'cs_new1'});
  assert.equal((await f.state.storage.get('checkout:promptos')).id,'cs_new1');assert.deepEqual(await f.billing.readEntitlements(),[]);
});

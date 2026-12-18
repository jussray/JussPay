import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/worker.mjs';

const key='tw-sandbox-fixture-'+ 'x'.repeat(40);
const deepDiveOrigin='https://truthweaver-sandbox.jussco.company';
const account='acct_1U4xNyRs4gw4sfJH';
const claim={offerKey:'snapshot',userId:'11111111-1111-4111-8111-111111111111',
  analysisId:'22222222-2222-4222-8222-222222222222',claimNonce:'a'.repeat(43)};
const session={id:'cs_test_fixture',url:'https://checkout.stripe.com/c/pay/cs_test_fixture#opaque',mode:'payment',
  livemode:false,automatic_tax:{enabled:true,status:'requires_location_inputs'},currency:'usd',amount_subtotal:1000,amount_total:1000};
function fixture(patch={},acct={id:account,charges_enabled:true}){
 const calls=[];
 const env={STRIPE_LIVE:'false',TW_SANDBOX_CHECKOUT_ENABLED:'true',TW_SANDBOX_CHECKOUT_SERVICE_KEY:key,
   TW_SANDBOX_STRIPE_KEY:'rk_test_fixture',TW_STRIPE_API_VERSION:'fixture',
   TW_DEEP_DIVE_SANDBOX_RETURN_ORIGIN:deepDiveOrigin,
   STRIPE_FETCH:async(url,init)=>{
    const path=new URL(url).pathname;
    calls.push({path,...init});
    if(path==='/v1/account')return Response.json(acct);
    const metadata=Object.fromEntries([...init.body].filter(([k])=>k.startsWith('metadata[')).map(([k,v])=>[k.slice(9,-1),v]));
    return Response.json({...session,metadata,...patch});
   }};

 const request=(body=claim,auth=key)=>new Request('https://pay.example/truthweaver/sandbox/checkout',{method:'POST',
   headers:{'x-tw-sandbox-checkout-key':auth,'content-type':'application/json'},body:JSON.stringify(body)});
 return {env,request,calls};
}
test('JussPay creates only the exact USD sandbox Snapshot, with automatic tax and a stable retry idempotency key',async()=>{
 const h=fixture();
 for(let i=0;i<2;i++){
  const r=await worker.fetch(h.request(),h.env);
  assert.equal(r.status,200);
  assert.deepEqual(await r.json(),{schema:'jusspay/truthweaver-sandbox-checkout@v1',sessionId:session.id,url:session.url});
 }
 assert.deepEqual(h.calls.map(x=>[x.path,x.method]),[['/v1/account','GET'],['/v1/checkout/sessions','POST'],['/v1/account','GET'],['/v1/checkout/sessions','POST']]);
 const a=h.calls[1],b=h.calls[3];
 assert.match(a.headers['Idempotency-Key'],/^tw-snapshot-sandbox:[a-f0-9]{64}$/);
 assert.equal(a.headers['Idempotency-Key'],b.headers['Idempotency-Key']);
 assert.equal(a.body.get('automatic_tax[enabled]'),'true');
 assert.equal(a.body.get('line_items[0][price_data][unit_amount]'),'1000');
 assert.equal(a.body.get('line_items[0][price_data][tax_behavior]'),'inclusive');
 assert.equal(a.body.get('metadata[claimNonce]'),claim.claimNonce);
 assert.equal(a.body.get('customer_email'),null);
});
test('wrong secret, cross-purpose secret, unset gate, live environment, live key and extra fields do not contact Stripe',async()=>{
 const h=fixture();
 assert.equal((await worker.fetch(h.request(claim,'wrong'),h.env)).status,401);
 for(const [patch,status] of [[{TW_REPORT_SERVICE_KEY:key},401],[{TW_SANDBOX_CHECKOUT_ENABLED:'false'},503],
 [{STRIPE_LIVE:'true'},503],[{TW_SANDBOX_STRIPE_KEY:'rk_live_fixture'},503]]){
  assert.equal((await worker.fetch(h.request(),{...h.env,...patch})).status,status);
 }
 for(const bad of [{...claim,offerKey:'bundle'},{...claim,successUrl:'https://other.example/'},{...claim,claimNonce:'bad'},{...claim,amount:1}]){
  assert.equal((await worker.fetch(h.request(bad),h.env)).status,400);
 }
 assert.equal(h.calls.length,0);
});
test('wrong merchant cannot create; live, off-origin or wrongly priced responses are not returned',async()=>{
 const wrong=fixture({}, {id:'acct_wrong',charges_enabled:true});
 assert.equal((await worker.fetch(wrong.request(),wrong.env)).status,503);
 assert.deepEqual(wrong.calls.map(x=>x.method),['GET']);
 for(const override of [{livemode:true},{url:'https://other.example/c/pay/cs_test_fixture'},{url:'https://checkout.stripe.com/c/pay/cs_test_another'},
 {amount_total:1040},{automatic_tax:{enabled:false}}]){
  const h=fixture(override);assert.equal((await worker.fetch(h.request(),h.env)).status,502);
 }
});

test('sandbox Deep Dive only uses its server-owned SKU, inclusive $29 and stable distinct idempotency namespace',async()=>{
 const h=fixture({amount_subtotal:2900,amount_total:2900});
 const body={...claim,offerKey:'deepDive'};
 for(let i=0;i<2;i++){
  const r=await worker.fetch(h.request(body),h.env);
  assert.equal(r.status,200);
  assert.deepEqual(await r.json(),{schema:'jusspay/truthweaver-sandbox-checkout@v1',sessionId:session.id,url:session.url});
 }
 const a=h.calls[1],b=h.calls[3];
 assert.equal(a.method,'POST');
 assert.equal(a.body.get('metadata[offerKey]'),'deepDive');
 assert.equal(a.body.get('success_url'),deepDiveOrigin+'/fulfillment');
 assert.equal(a.body.get('cancel_url'),deepDiveOrigin+'/shop');
 assert.equal(a.body.get('metadata[sku]'),'TW-DEEPDIVE-ONE');
 assert.equal(a.body.get('line_items[0][price_data][unit_amount]'),'2900');
 assert.equal(a.body.get('line_items[0][price_data][tax_behavior]'),'inclusive');
 assert.equal(a.body.get('line_items[0][price_data][product_data][name]'),'TruthWeaver Notice Deep Dive (sandbox)');
 assert.match(a.headers['Idempotency-Key'],/^tw-deepDive-sandbox:[a-f0-9]{64}$/);
 assert.equal(a.headers['Idempotency-Key'],b.headers['Idempotency-Key']);
 const snapshot=fixture();
 await worker.fetch(snapshot.request(),snapshot.env);
 assert.notEqual(a.headers['Idempotency-Key'],snapshot.calls[1].headers['Idempotency-Key']);
});
test('Deep Dive rejects price injection, other offers, and wrong amount or live response',async()=>{
 const body={...claim,offerKey:'deepDive'};
 const negatives=fixture();
 for(const bad of [{...body,amount:2900},{...body,offerKey:'premium'},{...body,offerKey:'__proto__'}]){
  assert.equal((await worker.fetch(negatives.request(bad),negatives.env)).status,400);
 }
 assert.equal(negatives.calls.length,0);
 for(const patch of [{amount_subtotal:1000,amount_total:2900},{amount_subtotal:2900,amount_total:1000},
                     {amount_subtotal:2900,amount_total:2900,livemode:true}]){
  const h=fixture(patch);
  assert.equal((await worker.fetch(h.request(body),h.env)).status,502);
 }
});

test('Deep Dive rejects missing, live, or lookalike return origins before contacting Stripe',async()=>{
 const h=fixture({amount_subtotal:2900,amount_total:2900});
 const body={...claim,offerKey:'deepDive'};
 for(const origin of [undefined,'https://truthweaver.jussco.company',
                      deepDiveOrigin+'.example.net',deepDiveOrigin+'/shop',
                      'http://truthweaver-sandbox.jussco.company']){
  const r=await worker.fetch(h.request(body),{...h.env,TW_DEEP_DIVE_SANDBOX_RETURN_ORIGIN:origin});
  assert.equal(r.status,503);
  assert.equal((await r.json()).error,'sandbox_return_origin_unavailable');
 }
 assert.equal(h.calls.length,0);
});

test('sandbox never returns a Stripe URL for missing or mismatched current-claim metadata',async()=>{
 const expected={...claim,sku:'TW-SNAPSHOT-ONE',stripeAccount:account};
 for(const metadata of [undefined,...Object.keys(expected).flatMap(key=>{
   const missing={...expected};delete missing[key];
   return [missing,{...expected,[key]:'wrong'}];
 })]){
  const h=fixture({metadata});
  const result=await worker.fetch(h.request(),h.env);
  assert.equal(result.status,502);
  assert.deepEqual(await result.json(),{error:'sandbox_session_unverified'});
 }
});

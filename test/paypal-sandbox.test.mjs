import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {preparePayPalReservation,createPayPalSandboxCheckout,capturePayPalSandboxCheckout} from '../src/paypal-sandbox.mjs';

const api='https://api-m.sandbox.paypal.com', id='5O190127TN364715T', captureId='3C679366HH908993F', merchantId='QYR5Z8XDVJNXQ';
const subject='https://issuer.example#customer-1', now=1798170000000;
const cfg={approved:true,verificationReceipt:'fixture_only',merchantId,offers:{fixture_product:{approved:true,kind:'one_time_web',merchant:'jussco',currency:'usd',amountMinor:99,entitlement:'fixture.product'}}};
const env={PAYPAL_MODE:'sandbox',PAYPAL_SANDBOX_ENABLED:'true',PAYPAL_SANDBOX_CONFIG:JSON.stringify(cfg),PAYPAL_SANDBOX_CLIENT_ID:'fixture-client',PAYPAL_SANDBOX_CLIENT_SECRET:'fixture-secret'};
const order={id:'purchase_fixture',product_id:'fixture_product',merchant_id:'jussco',provider:'paypal',customer_id:subject,status:'pending',plan:null,session_id:null,amount_total:99,currency:'usd'};
const approvalUrl='https://www.sandbox.paypal.com/checkoutnow?token='+id;
const createInput={order,subject,now};
const authPayload={access_token:'fixture-oauth-token',token_type:'Bearer'};
const clean=(x)=>structuredClone(x);
async function harness({patchCreate,patchGet,patchCapture,state='PAYER_ACTION_REQUIRED'}={}){
  let saved=await preparePayPalReservation(env,order,subject,now),status=state,captured=false;
  const calls=[];
  const unit={reference_id:saved.binding,custom_id:saved.binding,payee:{merchant_id:merchantId},amount:{currency_code:'USD',value:'0.99'}};
  const details=()=>({id,intent:'CAPTURE',status,purchase_units:[{...clean(unit),...(captured?{payments:{captures:[{id:captureId,status:'COMPLETED',final_capture:true,amount:{currency_code:'USD',value:'0.99'}}]}}:{})}]});
  const loadReservation=async (orderId,s)=>{assert.equal(orderId,order.id);assert.equal(s,subject);return clean(saved);};
  const fake=async(url,opts)=>{
    const u=new URL(url),method=opts.method;
    assert.equal(u.origin,api);
    assert.equal(opts.redirect,'error');assert.equal(opts.credentials,'omit');
    assert(opts.signal);
    calls.push({path:u.pathname,method,headers:opts.headers,body:opts.body});
    if(u.pathname==='/v1/oauth2/token'){
      assert.equal(method,'POST');assert.equal(opts.headers.authorization,'Basic '+btoa('fixture-client:fixture-secret'));
      assert.equal(opts.body,'grant_type=client_credentials');return Response.json(authPayload);
    }
    assert.equal(opts.headers.authorization,'Bearer '+authPayload.access_token);
    if(u.pathname==='/v2/checkout/orders'&&method==='POST'){
      const b=JSON.parse(opts.body);
      assert.equal(opts.headers.Prefer,'return=representation');
      assert.equal(opts.headers['PayPal-Request-Id'],saved.createRequestId);
      assert.equal(b.intent,'CAPTURE');assert.deepEqual(b.purchase_units,[unit]);
      assert.equal(b.payment_source.paypal.experience_context.shipping_preference,'NO_SHIPPING');
      assert.equal(b.payment_source.paypal.experience_context.return_url,'https://checkout.jussco.company/payment/paypal/return');
      assert.equal(JSON.stringify(b).includes(subject),false);
      return Response.json({id,status:'PAYER_ACTION_REQUIRED',links:[{rel:'payer-action',method:'GET',href:approvalUrl}],...patchCreate});
    }
    if(u.pathname==='/v2/checkout/orders/'+id&&method==='GET'){
      return Response.json(patchGet?patchGet(details(),captured):details());
    }
    if(u.pathname==='/v2/checkout/orders/'+id+'/capture'&&method==='POST'){
      assert.equal(opts.headers['PayPal-Request-Id'],saved.captureRequestId);
      assert.notEqual(saved.captureRequestId,saved.createRequestId);
      assert.deepEqual(JSON.parse(opts.body),{});
      assert.equal(status,'APPROVED');
      captured=true;status='COMPLETED';
      if(patchCapture==='timeout')throw new Error('provider timeout including sensitive diagnostic');
      return Response.json({id,status,...patchCapture});
    }
    throw new Error('unexpected provider call');
  };
  return {
    calls,loadReservation,fake,unit,
    reserve:(patch={})=>{saved={...saved,paypalOrderId:id,state:'capture_reserved',captureRequestedAt:now,...patch};status='APPROVED';},
    setStatus:s=>{status=s;}, setCaptured:(v)=>{captured=v;}, setSaved:patch=>{saved={...saved,...patch};},
    create:(opts={},e=env)=>createPayPalSandboxCheckout(e,{...createInput,loadReservation,...opts},fake),
    capture:(opts={},e=env)=>capturePayPalSandboxCheckout(e,{...createInput,loadReservation,callbackOrderId:id,...opts},fake),
    mutations:()=>calls.filter(c=>c.method==='POST'&&c.path!=='/v1/oauth2/token'),
  };
}
test('source adapter is unmounted; production/approval env flags are not present',async()=>{
  for(const file of ['src/worker.mjs','site/worker.mjs','wrangler.jsonc']){
    const source=await readFile(new URL('../'+file,import.meta.url),'utf8');
    assert(!source.includes('paypal-sandbox.mjs'));assert(!source.includes('PAYPAL_SANDBOX_ENABLED'));
  }
});
test('create uses only approved immutable server offer and a verified PayPal approval link; no payment or entitlement',async()=>{
  const h=await harness();const r=await h.create();
  assert.deepEqual(r,{provider:'paypal',mode:'sandbox',merchantId,orderId:order.id,paypalOrderId:id,approvalUrl,providerPaymentVerified:false,entitlementsGranted:[]});
  assert.deepEqual(h.calls.map(c=>[c.method,c.path]),[['POST','/v1/oauth2/token'],['POST','/v2/checkout/orders'],['GET','/v2/checkout/orders/'+id]]);
  assert(!JSON.stringify(r).includes('fixture-oauth-token'));
  assert(!JSON.stringify(r).includes(subject));
});
test('same trusted reservation produces stable distinct idempotency keys; changed subject or offer cannot reuse it',async()=>{
  const h=await harness();
  await h.create();await h.create();
  const keys=h.mutations().map(c=>c.headers['PayPal-Request-Id']);assert.equal(keys[0],keys[1]);assert.equal(keys[0].length,36);
  const changed=await preparePayPalReservation(env,{...order,id:'purchase_other'},subject,now);
  assert.notEqual(changed.createRequestId,keys[0]);assert.notEqual(changed.createRequestId,changed.captureRequestId);
});
test('invalid mode, disabled sandbox, offer, credentials, subject, Stripe-bound order or stale reservation makes zero network requests',async()=>{
  for(const [opts,e,error] of [
    [{},{...env,PAYPAL_MODE:'live'},'paypal_sandbox_disabled'],
    [{},{...env,PAYPAL_SANDBOX_ENABLED:'false'},'paypal_sandbox_disabled'],
    [{},{...env,PAYPAL_SANDBOX_CLIENT_SECRET:''},'paypal_credentials_missing'],
    [{order:{...order,amount_total:100}},env,'paypal_offer_not_approved'],
    [{order:{...order,plan:'fcr'}},env,'paypal_order_not_authorized'],
    [{order:{...order,merchant_id:'jbh'}},env,'paypal_order_not_authorized'],
    [{order:{...order,session_id:'cs_test_fixture'}},env,'paypal_order_not_authorized'],
    [{subject:'someone-else'},env,'paypal_order_not_authorized'],
    [{now:now+5*60*60*1000},env,'paypal_create_reservation_expired'],
    [{loadReservation:async()=>null},env,'paypal_reservation_mismatch'],
  ]){
    const h=await harness();await assert.rejects(h.create(opts,e),new RegExp(error));assert.equal(h.calls.length,0);
  }
});
test('reject wrong approval origin, order token, duplicate token, extra redirect, wrong method, invalid ID and multiple links',async()=>{
  for(const link of [
    {href:'https://www.paypal.com/checkoutnow?token='+id},
    {href:'https://www.sandbox.paypal.com.evil.invalid/checkoutnow?token='+id},
    {href:'https://www.sandbox.paypal.com/checkoutnow?token=WRONG'},
    {href:approvalUrl+'&token='+id},{href:approvalUrl+'&redirect=https://other.invalid'},
    {href:approvalUrl+'#ignore'},{method:'POST'},
  ]){
    const h=await harness({patchCreate:{links:[{rel:'payer-action',method:'GET',href:approvalUrl,...link}]}});
    await assert.rejects(h.create(),/paypal_approval_url_invalid/);
  }
  for(const patchCreate of [{id:'../other'},{status:'COMPLETED'},{links:[{rel:'approve',method:'GET',href:approvalUrl},{rel:'payer-action',method:'GET',href:approvalUrl}]}]){
    const h=await harness({patchCreate});await assert.rejects(h.create(),/paypal_order_creation_unverified|paypal_approval_url_invalid/);
  }
});
test('create and pre-capture reject wrong merchant, amount, currency, intent, binding or unit count; no capture',async()=>{
  for(const transform of [
    v=>({...v,intent:'AUTHORIZE'}),v=>({...v,id:'WRONG'}),v=>({...v,purchase_units:[...v.purchase_units,...v.purchase_units]}),
    v=>({...v,purchase_units:[{...v.purchase_units[0],payee:{merchant_id:'WRONG'}}]}),
    v=>({...v,purchase_units:[{...v.purchase_units[0],amount:{currency_code:'USD',value:'1.00'}}]}),
    v=>({...v,purchase_units:[{...v.purchase_units[0],amount:{currency_code:'EUR',value:'0.99'}}]}),
    v=>({...v,purchase_units:[{...v.purchase_units[0],custom_id:'wrong'}]}),
    v=>({...v,purchase_units:[{...v.purchase_units[0],reference_id:'wrong'}]}),
  ]){
    const create=await harness({patchGet:transform});await assert.rejects(create.create(),/paypal_order_proof_mismatch/);
    const h=await harness({patchGet:transform});h.reserve();await assert.rejects(h.capture(),/paypal_order_proof_mismatch/);assert.equal(h.mutations().length,0);
  }
});
test('capture requires trusted durable capture reservation and exact callback ID, not callback alone',async()=>{
  const h=await harness();await assert.rejects(h.capture(),/paypal_callback_order_mismatch/);
  h.reserve();await assert.rejects(h.capture({callbackOrderId:'WRONG'}),/paypal_callback_order_mismatch/);
  assert.equal(h.calls.length,0);
  h.setStatus('CREATED');await assert.rejects(h.capture(),/paypal_order_not_approved/);assert.equal(h.mutations().length,0);
});
test('capture only after verified approved GET; independent final readback yields receipt but no entitlement',async()=>{
  const h=await harness();h.reserve();
  const receipt=await h.capture();
  assert.deepEqual(receipt,{provider:'paypal',mode:'sandbox',merchantId,orderId:order.id,paypalOrderId:id,paypalCaptureId:captureId,productId:order.product_id,amountMinor:99,currency:'USD',eligibleEntitlement:'fixture.product',providerPaymentVerified:true,entitlementsGranted:[]});
  assert.deepEqual(h.calls.map(c=>[c.method,c.path]),[['POST','/v1/oauth2/token'],['GET','/v2/checkout/orders/'+id],['POST','/v2/checkout/orders/'+id+'/capture'],['GET','/v2/checkout/orders/'+id]]);
  const again=await h.capture();assert.deepEqual(again,receipt);assert.equal(h.mutations().length,1);
});
test('capture timeout is not success; same reservation retry reads completed proof without second capture',async()=>{
  const h=await harness({patchCapture:'timeout'});h.reserve();
  await assert.rejects(h.capture(),/paypal_provider_unavailable/);
  const receipt=await h.capture();assert.equal(receipt.providerPaymentVerified,true);assert.equal(h.mutations().length,1);
});
test('provider completion claims with missing or wrong capture, partial/refunded or wrong final payee proof never grant receipt',async()=>{
  for(const transform of [
    v=>({...v,status:'APPROVED'}),v=>({...v,purchase_units:[{...v.purchase_units[0],payments:{captures:[]}}]}),
    v=>({...v,purchase_units:[{...v.purchase_units[0],payments:{captures:[{...v.purchase_units[0].payments.captures[0],final_capture:false}]}}]}),
    v=>({...v,purchase_units:[{...v.purchase_units[0],payments:{captures:[{...v.purchase_units[0].payments.captures[0],status:'REFUNDED'}]}}]}),
    v=>({...v,purchase_units:[{...v.purchase_units[0],payments:{captures:[{...v.purchase_units[0].payments.captures[0],amount:{currency_code:'USD',value:'0.50'}}]}}]}),
    v=>({...v,purchase_units:[{...v.purchase_units[0],payments:{...v.purchase_units[0].payments,refunds:[{id:'refund_fixture'}]}}]}),
    v=>({...v,purchase_units:[{...v.purchase_units[0],payee:{merchant_id:'OTHER'}}]}),
  ]){
    const h=await harness({patchGet:(v,captured)=>captured?transform(v):v});h.reserve();
    await assert.rejects(h.capture(),/paypal_capture_unverified|paypal_order_proof_mismatch/);
    assert.equal(h.mutations().length,1);
  }
});
test('OAuth denial or malformed token never proceeds to order creation or leaks provider details',async()=>{
  for(const reply of [
    new Response('secret-provider-message',{status:403}),
    Response.json({access_token:'bad token',token_type:'Bearer'}),
    Response.json({access_token:'fixture-token',token_type:'Unknown'}),
  ]){
    const h=await harness();let calls=0;
    await assert.rejects(createPayPalSandboxCheckout(env,{...createInput,loadReservation:h.loadReservation},
      async url=>{calls++;assert.equal(url,api+'/v1/oauth2/token');return reply;}),
      err=>/^paypal_provider_unavailable$|^paypal_token_invalid$/.test(err.message));
    assert.equal(calls,1);
  }
});
test('capture response with wrong ID is not proof; next same reservation can only reconcile actual provider readback',async()=>{
  const h=await harness({patchCapture:{id:'WRONG'}});h.reserve();
  await assert.rejects(h.capture(),/paypal_capture_unverified/);
  const r=await h.capture();assert.equal(r.providerPaymentVerified,true);assert.equal(h.mutations().length,1);
});
test('capture reservation must remain inside bounded idempotency age before emitting POST; stale approval only reads',async()=>{
  for (const age of [5*60*60*1000,24*60*60*1000]){
    const h=await harness();h.reserve();
    await assert.rejects(h.capture({now:now+age}),/paypal_capture_reservation_expired/);
    assert.deepEqual(h.calls.map(c=>[c.method,c.path]),[['POST','/v1/oauth2/token'],['GET','/v2/checkout/orders/'+id]]);
    assert.equal(h.mutations().length,0);
  }
  const fresh=await harness();fresh.reserve();
  const receipt=await fresh.capture({now:now+4*60*60*1000});assert.equal(receipt.providerPaymentVerified,true);
  assert.equal(fresh.mutations().length,1);
});
test('expired capture reservation still reconciles a completed payment via GET without another capture',async()=>{
  const h=await harness({patchCapture:'timeout'});h.reserve();
  await assert.rejects(h.capture(),/paypal_provider_unavailable/);
  const prior=h.calls.length;
  const receipt=await h.capture({now:now+24*60*60*1000});
  assert.equal(receipt.providerPaymentVerified,true);assert.equal(h.mutations().length,1);
  assert.deepEqual(h.calls.slice(prior).map(c=>[c.method,c.path]),[['POST','/v1/oauth2/token'],['GET','/v2/checkout/orders/'+id]]);
});
test('invalid, pre-reservation or future capture time never calls PayPal',async()=>{
  for(const captureRequestedAt of [null,undefined,NaN,now+1,now-1,'1798170000000']){
    const h=await harness();h.reserve({captureRequestedAt});
    await assert.rejects(h.capture(),/paypal_reservation_mismatch/);assert.equal(h.calls.length,0);
  }
});

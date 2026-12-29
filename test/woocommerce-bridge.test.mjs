import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import worker,{introOffer,catalogOfferAvailable} from '../src/worker.mjs';
import {createWooCommerceBridge} from '../src/woocommerce-bridge.mjs';

const KEY='w'.repeat(48);
const RECEIPT_KEY='r'.repeat(48);
const CUSTOMER='c'.repeat(43);
const plan={
  approved:true,
  priceId:'price_fixture',
  unitAmount:2900,
  currency:'usd',
  interval:'month',
  termsUrl:'https://merchant.example/terms',
  entitlements:['chief.personal'],
  intro:{
    approved:true,
    firstInvoiceAmountMinor:100,
    renewalConsentRequired:true,
    tax:{behavior:'inclusive',productCode:'txcd_10105001'}
  }
};
const consent={
  acceptsTerms:true,
  acceptsAutomaticRenewal:true,
  firstInvoiceAmountMinor:100,
  renewalAmountMinor:2900,
  interval:'month',
  termsUrl:plan.termsUrl
};
const json=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{'content-type':'application/json'}});
const fail=(status,code)=>{throw Object.assign(new Error(code),{status});};
const digest=async value=>createHash('sha256').update(String(value)).digest('hex');
const boundedText=async request=>request.text();
function environment(overrides={}){
  return {
    WOOCOMMERCE_BRIDGE_ENABLED:'true',
    WOOCOMMERCE_BRIDGE_KEY:KEY,
    WOOCOMMERCE_RECEIPT_KEY:RECEIPT_KEY,
    WOOCOMMERCE_STORE_ID:'jussco-store',
    WOOCOMMERCE_ORIGIN:'https://store.example',
    WOOCOMMERCE_RETURN_PATH:'/checkout/jusspay',
    WOOCOMMERCE_PRODUCTS:'["chief"]',
    PAYMENTS_ENABLED:'true',
    APPROVED_REFUND_POLICY:'account_hold',
    STRIPE_LIVE:'false',
    ...overrides
  };
}
function request(operation,body,key=KEY){
  return new Request('https://pay.example/v1/woocommerce/'+operation,{
    method:'POST',
    headers:{authorization:'Bearer '+key,'content-type':'application/json'},
    body:JSON.stringify(body)
  });
}
function fixture(overrides={}){
  const calls=[];
  const routeUser=async(env,subject,path,input)=>{
    calls.push({subject,path,input});
    if(path==='/checkout-proof')return json({product:'chief',checkoutSessionId:input.checkoutSessionId,status:'active',entitlements:['chief.personal'],until:Math.floor(Date.now()/1000)+3600});
    if(path==='/checkout')return json({url:'https://checkout.stripe.com/c/pay/cs_test_fixture',checkoutSessionId:'cs_test_fixture'});
    throw new Error('unexpected route '+path);
  };
  const handle=createWooCommerceBridge({
    boundedText,digest,fail,json,introOffer,catalogOfferAvailable,
    introEnabled:()=>true,
    plans:()=>({chief:plan}),
    routeUser,
    ...overrides
  });
  return {handle,calls};
}

test('bridge is disabled by default and never reaches billing',async()=>{
  const h=fixture();
  const response=await h.handle(request('offer',{product:'chief',customerRef:CUSTOMER}),environment({WOOCOMMERCE_BRIDGE_ENABLED:'false'}),'offer');
  assert.equal(response.status,503);
  assert.equal((await response.json()).error,'woocommerce_bridge_unavailable');
  assert.deepEqual(h.calls,[]);
});

test('bridge requires the exact server-held bearer key',async()=>{
  const h=fixture();
  const response=await h.handle(request('offer',{product:'chief',customerRef:CUSTOMER},'x'.repeat(48)),environment(),'offer');
  assert.equal(response.status,401);
  assert.equal((await response.json()).error,'authentication_required');
  assert.deepEqual(h.calls,[]);
});

test('offer uses only the server-approved product plan and rejects caller price fields',async()=>{
  const h=fixture();
  const ok=await h.handle(request('offer',{product:'chief',customerRef:CUSTOMER}),environment(),'offer');
  assert.equal(ok.status,200);
  const expected=JSON.parse(readFileSync(new URL('./fixtures/woocommerce-offer.json',import.meta.url),'utf8'));
  assert.deepEqual(await ok.json(),expected);
  const injected=await h.handle(request('offer',{product:'chief',customerRef:CUSTOMER,unitAmount:1}),environment(),'offer');
  assert.equal(injected.status,400);
  assert.equal((await injected.json()).error,'invalid_request');
  assert.deepEqual(h.calls,[]);
});

test('checkout rejects altered or extended renewal consent before billing',async()=>{
  for(const changed of [
    {...consent,renewalAmountMinor:1},
    {...consent,termsUrl:'https://attacker.example/terms'},
    {...consent,extra:'smuggled'}
  ]){
    const h=fixture();
    const response=await h.handle(request('checkout',{product:'chief',customerRef:CUSTOMER,orderId:'123',introConsent:changed}),environment(),'checkout');
    assert.equal(response.status,400);
    assert.equal((await response.json()).error,'invalid_renewal_consent');
    assert.deepEqual(h.calls,[]);
  }
});

test('checkout binds identity and return URL to trusted configuration, not request input',async()=>{
  const h=fixture();
  const response=await h.handle(request('checkout',{
    product:'chief',
    customerRef:CUSTOMER,
    orderId:'123',
    introConsent:consent
  }),environment(),'checkout');
  assert.equal(response.status,200);
  const body=await response.json();
  assert.equal(body.product,'chief');
  assert.equal(body.orderId,'123');
  assert.equal(body.url,'https://checkout.stripe.com/c/pay/cs_test_fixture');
  assert.equal(body.checkoutSessionId,'cs_test_fixture');
  assert.match(body.checkoutReceipt,/^[A-Za-z0-9_-]{43}$/);
  assert.equal(h.calls.length,1);
  assert.deepEqual(h.calls[0],{
    subject:'woo:jussco-store:'+CUSTOMER,
    path:'/checkout',
    input:{
      product:'chief',
      introConsent:consent,
      returnAccountUrl:'https://store.example/checkout/jusspay/123'
    }
  });
});

test('membership requires the exact order-bound Stripe checkout session proof',async()=>{
  const h=fixture();
  const checkout=await h.handle(request('checkout',{product:'chief',customerRef:CUSTOMER,orderId:'123',introConsent:consent}),environment(),'checkout');
  const started=await checkout.json();
  h.calls.length=0;
  const proof={product:'chief',customerRef:CUSTOMER,orderId:'123',checkoutSessionId:started.checkoutSessionId,checkoutReceipt:started.checkoutReceipt};
  const response=await h.handle(request('membership',proof),environment(),'membership');
  assert.equal(response.status,200);
  const body=await response.json();
  assert.equal(body.product,'chief');
  assert.equal(body.status,'active');
  assert.match(body.paidThrough,/^\d{4}-\d{2}-\d{2}T/);
  assert.equal(h.calls.length,1);
  assert.equal(h.calls[0].path,'/checkout-proof');
  assert.deepEqual(h.calls[0].input,{product:'chief',checkoutSessionId:'cs_test_fixture'});

  const replay=await h.handle(request('membership',{...proof,orderId:'124'}),environment(),'membership');
  assert.equal(replay.status,403);
  assert.equal((await replay.json()).error,'checkout_receipt_mismatch');

  const sessionSwap=await h.handle(request('membership',{...proof,checkoutSessionId:'cs_test_other'}),environment(),'membership');
  assert.equal(sessionSwap.status,403);
  assert.equal((await sessionSwap.json()).error,'checkout_receipt_mismatch');
});

test('bridge rejects unapproved products and unsafe configured return origins',async()=>{
  const h=fixture();
  const denied=await h.handle(request('offer',{product:'promptos',customerRef:CUSTOMER}),environment(),'offer');
  assert.equal(denied.status,404);
  assert.equal((await denied.json()).error,'product_not_available');
  const unsafe=await h.handle(request('offer',{product:'chief',customerRef:CUSTOMER}),environment({WOOCOMMERCE_ORIGIN:'http://store.example'}),'offer');
  assert.equal(unsafe.status,503);
  assert.equal((await unsafe.json()).error,'woocommerce_bridge_unavailable');
  assert.deepEqual(h.calls,[]);
});


test('bridge auth and checkout receipt signing keys must be distinct',async()=>{
  const h=fixture();
  const response=await h.handle(request('offer',{product:'chief',customerRef:CUSTOMER}),environment({WOOCOMMERCE_RECEIPT_KEY:KEY}),'offer');
  assert.equal(response.status,503);
  assert.equal((await response.json()).error,'woocommerce_bridge_unavailable');
  assert.deepEqual(h.calls,[]);
});

test('Woo offer and checkout cannot drift from the live FCR catalog gate',async()=>{
  const h=fixture({catalogOfferAvailable,plans:()=>({fcr:{...plan,entitlements:['fcr.member']}})});
  const env=environment({STRIPE_LIVE:'true',WOOCOMMERCE_PRODUCTS:'["fcr"]'});
  const offer=await h.handle(request('offer',{product:'fcr',customerRef:CUSTOMER}),env,'offer');
  assert.equal(offer.status,503);
  const checkout=await h.handle(request('checkout',{product:'fcr',customerRef:CUSTOMER,orderId:'123',introConsent:consent}),env,'checkout');
  assert.equal(checkout.status,503);
  assert.deepEqual(h.calls,[]);
});

test('native Woo routes deny legacy live FCR and keep configured sandbox offer available',async()=>{
  const env=environment({WOOCOMMERCE_PRODUCTS:'["fcr","chief"]',
    APPROVED_PLANS:JSON.stringify(Object.fromEntries(['fcr','chief'].map(product=>[product,{...plan,
      entitlements:[product+'.member'],intro:{...plan.intro,couponId:'coupon_fixture'}}]))),
    STRIPE_SECRET_KEY:'sk_test_FIXTURE',INTRODUCTORY_OFFERS_ENABLED:'true'});
  for(const product of ['fcr','chief']){
    assert.equal((await worker.fetch(request('offer',{product,customerRef:CUSTOMER}),env)).status,200);
  }
  const live={...env,STRIPE_LIVE:'true',STRIPE_SECRET_KEY:'sk_live_FIXTURE',LIVE_INTRODUCTORY_OFFERS_ENABLED:'true'};
  assert.equal((await worker.fetch(request('offer',{product:'fcr',customerRef:CUSTOMER}),live)).status,503);
  assert.equal((await worker.fetch(request('checkout',{product:'fcr',customerRef:CUSTOMER,orderId:'123',introConsent:consent}),live)).status,503);
});

test('blocked live FCR offers do not block reconciliation of an existing Woo receipt',async()=>{
  const session='cs_live_fixture';
  const calls=[];
  const h=fixture({plans:()=>({fcr:{...plan,entitlements:['fcr.member']}}),
    routeUser:async(_env,subject,path,input)=>{
      calls.push({subject,path,input});
      return json({product:'fcr',checkoutSessionId:session,status:'processing',entitlements:[],until:0});
    }});
  const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(RECEIPT_KEY),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  const payload=JSON.stringify(['jusspay-woocommerce-checkout-v2','jussco-store',CUSTOMER,'fcr','123',session]);
  const receipt=Buffer.from(await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(payload))).toString('base64url');
  const env=environment({STRIPE_LIVE:'true',WOOCOMMERCE_PRODUCTS:'["fcr"]'});
  const proof={product:'fcr',customerRef:CUSTOMER,orderId:'123',checkoutSessionId:session,checkoutReceipt:receipt};
  const response=await h.handle(request('membership',proof),env,'membership');
  assert.equal(response.status,200);
  assert.deepEqual(await response.json(),{product:'fcr',status:'processing'});
  assert.deepEqual(calls,[{subject:'woo:jussco-store:'+CUSTOMER,path:'/checkout-proof',input:{product:'fcr',checkoutSessionId:session}}]);
});

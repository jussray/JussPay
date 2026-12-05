import test from 'node:test';
import assert from 'node:assert/strict';
import worker, {stripeConfiguration} from '../src/worker.mjs';
import {combinedEnv, WEBHOOK_SECRET} from './harness.mjs';

const origin='https://billing.example';
const plan={approved:true,priceId:'price_fixture',unitAmount:1000,currency:'usd',
  interval:'month',termsUrl:'https://merchant.example/terms',entitlements:['chief:fixture'],
  intro:{approved:true,firstInvoiceAmountMinor:100,couponId:'coupon_first',renewalConsentRequired:true,tax:{behavior:'inclusive',productCode:'txcd_10105001'}}};

function fixture(tax,accountStatus={}){
  const {env,state,billing}=combinedEnv({subject:'fixture-buyer'});
  Object.assign(env,{STRIPE_LIVE:'true',STRIPE_SECRET_KEY:'rk_live_fixture_not_a_credential',LIVE_INTRODUCTORY_OFFERS_ENABLED:'true',
    APPROVED_PLANS:JSON.stringify({chief:plan})});
  const config=stripeConfiguration(env), calls=[], namespaces=[];
  env.BILLING.idFromName=id=>{namespaces.push(id);return id;};
  env.AUTH.fetch=async request=>{
    assert.equal(new URL(request.url).host,'auth.internal');
    assert.deepEqual(await request.json(),{audience:'jusspay'});
    if(request.headers.get('authorization')!=='Bearer fixture-token')return new Response(null,{status:401});
    return Response.json({subject:'fixture-buyer',audience:'jusspay',expiresAt:Date.now()/1000+60});
  };
  env.STRIPE_FETCH=async (url,init)=>{
    const path=new URL(url).pathname;
    calls.push([init.method,path]);
    if(path==='/v1/account')return Response.json({id:config.accountId,charges_enabled:true,details_submitted:true,...accountStatus});
    if(path==='/v1/tax/settings')return tax instanceof Response?tax:Response.json(tax);
    if(path==='/v1/customers')return Response.json({id:'cus_fixture'});
    if(path==='/v1/customers/cus_fixture')return Response.json({id:'cus_fixture',livemode:true,metadata:{jusspay_subject:'fixture-buyer'}});
    if(path==='/v1/prices/price_fixture')return Response.json({active:true,livemode:true,unit_amount:1000,currency:'usd',tax_behavior:'inclusive',
      recurring:{interval:'month',interval_count:1,usage_type:'licensed'},product:{id:config.products.chief,active:true,livemode:true,tax_code:'txcd_10105001'}});
    if(path==='/v1/coupons/coupon_first')return Response.json({id:'coupon_first',valid:true,livemode:true,duration:'once',currency:'usd',amount_off:900,applies_to:{products:[config.products.chief]}});
    if(path==='/v1/checkout/sessions'){
      assert.equal(init.body.get('automatic_tax[enabled]'),'true');
      assert.equal(init.body.get('billing_address_collection'),'required');
      assert.equal(init.body.get('line_items[0][price]'),plan.priceId);
      return Response.json({id:'cs_fixture',url:'https://checkout.stripe.com/c/fixture',mode:'subscription',livemode:true,amount_total:100,
        automatic_tax:{enabled:true,status:'requires_location_inputs'},billing_address_collection:'required'});
    }
    assert.fail('unexpected Stripe path: '+path);
  };
  return {env,state,billing,calls,namespaces,checkout:(token='fixture-token')=>worker.fetch(new Request(origin+'/checkout',{
    method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},
    body:JSON.stringify({product:'chief',subject:'ignore-caller-supplied-identity',introConsent:{acceptsTerms:true,acceptsAutomaticRenewal:true,firstInvoiceAmountMinor:100,renewalAmountMinor:1000,interval:'month',termsUrl:plan.termsUrl}})
  }),env)};
}

test('public live checkout authenticates before the merchant and tax readbacks',async()=>{
  const f=fixture({status:'pending',livemode:true});
  assert.equal((await f.checkout('wrong-token')).status,401);
  assert.deepEqual(f.calls,[]);
  assert.deepEqual(f.namespaces,[]);
  const r=await f.checkout();
  assert.equal(r.status,503);
  assert.equal((await r.json()).error,'stripe_tax_not_ready');
  assert.deepEqual(f.namespaces,['live:fixture-buyer']);
  assert.deepEqual(f.calls,[['GET','/v1/account'],['GET','/v1/tax/settings']]);
  assert.equal(await f.state.storage.get('customer'),undefined);
  assert.equal(await f.state.storage.get('checkout:chief'),undefined);
});

test('public live checkout does not proceed with unverified merchant, wrong tax mode or unavailable tax API',async()=>{
  for(const [tax,accountStatus,status,error] of [
    [{status:'active',livemode:true},{charges_enabled:false,details_submitted:false},503,'stripe_account_not_ready'],
    [{status:'active',livemode:false},{},503,'stripe_tax_not_ready'],
    [new Response(null,{status:403}),{},502,'stripe_unavailable']
  ]){
    const f=fixture(tax,accountStatus),r=await f.checkout();
    assert.equal(r.status,status);
    assert.equal((await r.json()).error,error);
    assert.deepEqual(f.calls,accountStatus.charges_enabled===false?[['GET','/v1/account']]:[['GET','/v1/account'],['GET','/v1/tax/settings']]);
  }
});

test('verified live merchant and active tax produce a hosted checkout without granting access',async()=>{
  const f=fixture({status:'active',livemode:true}),r=await f.checkout();
  assert.equal(r.status,200);
  assert.equal((await r.json()).url,'https://checkout.stripe.com/c/fixture');
  assert.deepEqual(f.calls,[['GET','/v1/account'],['GET','/v1/tax/settings'],['POST','/v1/customers'],
    ['GET','/v1/prices/price_fixture'],['GET','/v1/coupons/coupon_first'],['POST','/v1/checkout/sessions']]);
  assert.deepEqual(await f.billing.readEntitlements(),[]);
});

test('signed refund still records once when checkout and tax setup are unavailable',async()=>{
  const f=fixture({status:'pending',livemode:true},{charges_enabled:false,details_submitted:false});
  f.env.PAYMENTS_ENABLED='false';
  const raw=JSON.stringify({id:'evt_fixture_refund',type:'charge.refunded',livemode:true,
    data:{object:{customer:'cus_fixture',id:'ch_fixture'}}});
  const t=Math.floor(Date.now()/1000),enc=new TextEncoder();
  const k=await crypto.subtle.importKey('raw',enc.encode(WEBHOOK_SECRET),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  const mac=Buffer.from(await crypto.subtle.sign('HMAC',k,enc.encode(t+'.'+raw))).toString('hex');
  const post=()=>worker.fetch(new Request(origin+'/webhook',{method:'POST',
    headers:{'stripe-signature':'t='+t+',v1='+mac},body:raw}),f.env);
  const first=await post();
  assert.equal(first.status,200);
  const receipt=await f.state.storage.get('event:evt_fixture_refund');
  assert.equal(receipt.type,'charge.refunded');
  assert.equal((await f.state.storage.get('suspended')).reason,'charge.refunded');
  assert.deepEqual(await (await post()).json(),{received:true,duplicate:true});
  assert.deepEqual(await f.state.storage.get('event:evt_fixture_refund'),receipt);
  assert.ok(f.calls.every(([method,path])=>method==='GET'&&path!=='/v1/tax/settings'));
});

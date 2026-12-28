import test from 'node:test';
import assert from 'node:assert/strict';
import worker, { plans, PRODUCT_IDS } from '../src/worker.mjs';
import { combinedEnv } from './harness.mjs';

const product='promptos';
const plan=Object.freeze({
  approved:true,priceId:'price_introrenewal',unitAmount:1900,currency:'usd',
  interval:'month',termsUrl:'https://merchant.example/promptos-terms',
  entitlements:['promptos.personal_prompts'],
  intro:{approved:true,firstInvoiceAmountMinor:100,couponId:'coupon_intro_once',renewalConsentRequired:true,tax:{behavior:'inclusive',productCode:'txcd_10105001'}}
});
const consent=Object.freeze({
  acceptsTerms:true,acceptsAutomaticRenewal:true,firstInvoiceAmountMinor:100,
  renewalAmountMinor:1900,interval:'month',termsUrl:plan.termsUrl
});

function scenario({intro=plan.intro,introEnabled=true,liveIntroEnabled=true,renewalConsent=consent,invalidCoupon=false,firstInvoicePaid=true,
  sessionTotal=100,invoiceTotal=100,invoicePrice=plan.priceId,wrongMode=false,live=false,
  app=product,sku=app,renewal=plan.unitAmount,entitlements=sku==='exact_match'?['exact_match.membership']:plan.entitlements,
  sharedCoupon=false,renewalOverrides={}}={}) {
  const {env,billing,state}=combinedEnv({subject:'person-a'});
  const exact=sku==='exact_match';
  const protectSandbox=!live&&sku.startsWith('protect_');
  const stripeProduct=exact?'prod_exactmatchsandbox':protectSandbox?'prod_'+sku.replaceAll('_','')+'fixture':PRODUCT_IDS[sku];
  const config={...plan,intro:intro??undefined,unitAmount:renewal,entitlements};
  env.APPROVED_PLANS=JSON.stringify({[sku]:config});
  if(exact){
    env.EXACT_MATCH_SANDBOX_ENABLED='true';
    env.EXACT_MATCH_SANDBOX_CHECKOUT_ENABLED='true';
    const mapping=JSON.parse(env.TEST_STRIPE_CONFIG);
    mapping.products[sku]=stripeProduct;
    env.TEST_STRIPE_CONFIG=JSON.stringify(mapping);
  }
  if(protectSandbox){
    const mapping=JSON.parse(env.TEST_STRIPE_CONFIG);
    mapping.products[sku]=stripeProduct;
    env.TEST_STRIPE_CONFIG=JSON.stringify(mapping);
  }
  env.INTRODUCTORY_OFFERS_ENABLED=introEnabled?'true':'false';
  if(live){env.STRIPE_LIVE='true';env.LIVE_INTRODUCTORY_OFFERS_ENABLED=liveIntroEnabled?'true':'false';env.STRIPE_SECRET_KEY='sk_live_FIXTURE';}
  env.APP_ORIGIN='https://merchant.example';
  const calls=[];
  let latestInvoice='in_first';
  const firstEnd=Math.floor(Date.now()/1000)+3600, renewalEnd=firstEnd+3600;
  env.STRIPE_FETCH=async (url,options={})=>{
    const path=new URL(url).pathname;const method=options.method||'GET';
    const params=options.body||new URLSearchParams();
    calls.push({path,method,params});
    if(path==='/v1/account')return Response.json({id:'acct_1U4xNyRs4gw4sfJH',charges_enabled:true,details_submitted:true});
    if(path==='/v1/tax/settings')return Response.json({status:'active',livemode:live});
    if(path==='/v1/customers')return Response.json({id:'cus_persona'});
    if(path==='/v1/customers/cus_persona')return Response.json({id:'cus_persona',livemode:live,metadata:{jusspay_subject:'person-a'}});
    if(path==='/v1/prices/price_introrenewal')return Response.json({
      id:plan.priceId,active:true,livemode:live,unit_amount:renewal,currency:'usd',
      tax_behavior:'inclusive',product:{id:stripeProduct,active:true,livemode:live,tax_code:'txcd_10105001'},
      recurring:{interval:'month',interval_count:1,usage_type:'licensed'}
    });
    if(path==='/v1/coupons/coupon_intro_once')return Response.json({
      id:'coupon_intro_once',valid:true,livemode:live,duration:invalidCoupon?'forever':'once',
      amount_off:renewal-100,currency:'usd',percent_off:null,
      applies_to:{products:sharedCoupon?[stripeProduct,'prod_other']:[stripeProduct]}
    });
    if(path==='/v1/checkout/sessions/cs_intro')return Response.json({
      id:'cs_intro',customer:'cus_persona',status:'open',mode:'subscription',
      livemode:live,amount_total:100,automatic_tax:{enabled:true,status:'requires_location_inputs'},billing_address_collection:'required',url:'https://checkout.stripe.com/c/test_intro'
    });
    if(path==='/v1/checkout/sessions')return Response.json({id:'cs_intro',mode:'subscription',customer:'cus_persona',status:'open',client_reference_id:params.get('client_reference_id'),metadata:{jusspay_product:sku},
      livemode:live,amount_total:sessionTotal,automatic_tax:{enabled:true,status:'requires_location_inputs'},billing_address_collection:'required',url:'https://checkout.stripe.com/c/test_intro'});
    if(path==='/v1/subscriptions/sub_intro')return Response.json({
      id:'sub_intro',customer:'cus_persona',status:'active',latest_invoice:latestInvoice,automatic_tax:{enabled:true},
      metadata:{jusspay_subject:'person-a',jusspay_product:sku,...(intro?{jusspay_intro:'usd_100_first_month_v1'}:{})},
      items:{data:[{quantity:1,price:{id:plan.priceId},current_period_end:latestInvoice==='in_first'?firstEnd:renewalEnd}]}
    });
    if(path==='/v1/invoices/in_first')return Response.json({
      id:'in_first',customer:'cus_persona',subscription:wrongMode?'sub_other':'sub_intro',
      livemode:live,status:firstInvoicePaid?'paid':'open',billing_reason:'subscription_create',
      currency:'usd',total:invoiceTotal,amount_paid:firstInvoicePaid?invoiceTotal:0,
      amount_remaining:firstInvoicePaid?0:invoiceTotal,automatic_tax:{enabled:true,status:'complete'},
      lines:{has_more:false,data:[{quantity:1,price:{id:invoicePrice},period:{end:firstEnd}}]}
    });
    if(path==='/v1/invoices/in_renewal')return Response.json({
      id:'in_renewal',customer:'cus_persona',parent:{subscription_details:{subscription:'sub_intro'}},
      livemode:false,status:'paid',billing_reason:'subscription_cycle',
      currency:'usd',total:renewal,amount_paid:renewal,amount_remaining:0,automatic_tax:{enabled:true,status:'complete'},
      lines:{has_more:false,data:[{quantity:1,pricing:{price_details:{price:plan.priceId}},period:{end:renewalEnd}}]},
      ...renewalOverrides
    });
    throw new Error('Unexpected provider call '+path);
  };
  const checkout=()=>worker.fetch(new Request('https://billing.example/checkout',{
    method:'POST',headers:{authorization:'Bearer person-a','Content-Type':'application/json'},
    body:JSON.stringify({product:sku,...(config.intro?{introConsent:renewalConsent}:{}),unitAmount:1,priceId:'price_attacker'})
  }),env);
  const ev=(id='evt_first')=>billing.event({event:{id,type:'invoice.paid',data:{object:{
    customer:'cus_persona',subscription:'sub_intro'
  }}},customerId:'cus_persona',subject:'person-a'});
  return {env,billing,state,calls,checkout,ev,paidInvoice:()=>{latestInvoice='in_first';},
    renew:()=>{latestInvoice='in_renewal';}};
}

test('optional introductory contract must be exact, approved and first USD $1',()=>{
  for(const invalid of [
    {approved:false}, {firstInvoiceAmountMinor:99}, {couponId:'bad_coupon'},
    {renewalConsentRequired:false}
  ])assert.throws(()=>plans({APPROVED_PLANS:JSON.stringify({promptos:{...plan,intro:{...plan.intro,...invalid}}})}),/unapproved_intro_offer/);
  assert.equal(plans({APPROVED_PLANS:JSON.stringify({promptos:plan})}).promptos.intro.firstInvoiceAmountMinor,100);
});

for(const [app,renewal] of Object.entries({chief:2900,thinktank:2100,sol:1600})){
  test(`${app} standard recurring offer grants only its own paid entitlement`,async()=>{
    const entitlements=[`${app}.fixture_access`];
    const s=scenario({app,renewal,entitlements,live:true,liveIntroEnabled:false,intro:null,introEnabled:false,
      sessionTotal:renewal,invoiceTotal:renewal});
    const offer=await worker.fetch(new Request(`https://billing.example/offer?product=${app}`,{headers:{authorization:'Bearer person-a'}}),s.env);
    assert.equal(offer.status,200);
    assert.deepEqual(await offer.json(),{product:app,billingMode:'live',recurringAmountMinor:renewal,
      currency:'usd',interval:'month',termsUrl:plan.termsUrl,providerAvailabilityVerified:false});
    assert.deepEqual(s.calls,[]);
    assert.equal((await s.checkout()).status,200);
    const readRights=async()=>{
      const response=await worker.fetch(new Request('https://billing.example/entitlements',{
        headers:{authorization:'Bearer person-a'}
      }),s.env);
      assert.equal(response.status,200);
      return (await response.json()).entitlements;
    };
    assert.deepEqual(await readRights(),[]);
    const invoice={id:'in_first',customer:'cus_persona',subscription:'sub_intro'};
    assert.equal((await signedEvent(s.env,'evt_paid','invoice.paid',invoice)).status,200);
    const rights=await readRights();
    assert.deepEqual(rights.map(row=>({product:row.product,entitlements:row.entitlements})),[{product:app,entitlements}]);
    const repeat=await s.checkout();
    assert.equal(repeat.status,409);
    assert.equal((await repeat.json()).error,'already_subscribed');
  });
}

test('portfolio offers require an account and approved mapped terms, with storefronts outside the catalog',async()=>{
  const s=scenario({live:true});
  const offer=(query,auth=true)=>worker.fetch(new Request('https://billing.example/offer?'+query,{
    headers:auth?{authorization:'Bearer person-a'}:{}
  }),s.env);
  assert.equal((await offer('product=promptos',false)).status,401);
  for(const id of ['jbh','sweat','sync_party_game','truthweaver','bip','parent_bridge']){
    assert.equal((await offer('product='+id)).status,404);
  }
  assert.equal((await offer('product=storyengine')).status,503,'mapped-only product cannot offer checkout');
  assert.equal((await offer('product=promptos&product=chief')).status,404);
  assert.equal((await offer('product=chief')).status,503);
  s.env.APPROVED_PLANS=JSON.stringify({protect_one:plan});
  assert.equal((await offer('product=protect_one')).status,503);
  s.env.LIVE_INTRODUCTORY_OFFERS_ENABLED='false';
  assert.equal((await offer('product=promptos')).status,503);
  assert.deepEqual(s.calls,[]);
});

test('live introductory pricing remains unavailable even when the live flag is on',async()=>{
 const s=scenario({live:true,liveIntroEnabled:true});
 const offer=await worker.fetch(new Request('https://billing.example/offer?product=promptos',{
   headers:{authorization:'Bearer person-a'}
 }),s.env);
 assert.equal(offer.status,503);
 assert.equal((await offer.json()).error,'checkout_unavailable');
 const response=await s.checkout();
 assert.equal(response.status,503);
 assert.equal((await response.json()).error,'introductory_offer_disabled');
 assert(!s.calls.some(x=>x.path==='/v1/checkout/sessions'));
});

test('Sites billing serves standard recurring terms without a live introductory offer',async()=>{
 const s=scenario({live:true,liveIntroEnabled:false,intro:null,introEnabled:false,sessionTotal:1900,invoiceTotal:1900});
 const key='k'.repeat(48), subject='sites-fixture';
 Object.assign(s.env,{PROMPTOS_SITE_BILLING_KEY:key,PROMPTOS_SITE_BILLING_ENABLED:'true',PROMPTOS_SITE_BILLING_ORIGIN:'https://promptos.foundercontrolroom.org'});
 const request=(operation,auth=key,extra={})=>worker.fetch(new Request('https://billing.example/v1/promptos/'+operation,{method:'POST',headers:{authorization:'Bearer '+auth},body:JSON.stringify({product:'promptos',subject,...extra})}),s.env);
 assert.equal((await request('offer','v'.repeat(48))).status,401);
 const offer=await request('offer');
 assert.equal(offer.status,200);
 assert.equal((await offer.json()).recurringAmountMinor,1900);
 assert.equal((await request('membership')).status,200);
 const checkout=await request('checkout',key);
 assert.equal(checkout.status,200);
 const create=s.calls.find(x=>x.path==='/v1/checkout/sessions');
 assert.equal(create.params.get('client_reference_id'),'sites:promptos:'+subject);
 assert.equal(create.params.get('success_url'),'https://promptos.foundercontrolroom.org/account?checkout=processing');
 assert.equal((await request('membership',key,{subject:'other'})).status,503);
});

test('Chief Sites uses its own credential, billable entitlement and return path',async()=>{
 const subject='fixture-chief';
 const s=scenario({app:'chief',live:true,liveIntroEnabled:false,renewal:2900,entitlements:['chief.subscription'],intro:null,introEnabled:false,sessionTotal:2900,invoiceTotal:2900});
 const chiefKey='c'.repeat(48), promptosKey='p'.repeat(48);
 Object.assign(s.env,{CHIEF_SITE_BILLING_KEY:chiefKey,CHIEF_SITE_BILLING_ENABLED:'true',
   CHIEF_SITE_BILLING_ORIGIN:'https://chief.jussco.chatgpt.site',CHIEF_SITE_BILLING_ENTITLEMENT:'chief.subscription',
   PROMPTOS_SITE_BILLING_KEY:promptosKey,PROMPTOS_SITE_BILLING_ENABLED:'true',PROMPTOS_SITE_BILLING_ORIGIN:'https://promptos.foundercontrolroom.org'});
 const call=(op,key=chiefKey,extra={},product='chief')=>worker.fetch(new Request('https://billing.example/v1/'+product+'/'+op,{
   method:'POST',headers:{authorization:'Bearer '+key},body:JSON.stringify({product,subject,...extra})
 }),s.env);
 assert.equal((await call('offer',promptosKey)).status,401);
 assert.equal((await call('offer',chiefKey,{},'promptos')).status,401);
 assert.equal((await call('offer',chiefKey,{product:'promptos'})).status,400);
 assert.equal((await call('membership')).status,200);
 assert.equal((await (await call('offer')).json()).recurringAmountMinor,2900);
 assert.equal((await call('checkout',chiefKey,{returnAccountUrl:'https://bad.example'})).status,200);
 const session=s.calls.find(x=>x.path==='/v1/checkout/sessions');
 assert.equal(session.params.get('client_reference_id'),'sites:chief:'+subject);
 assert.equal(session.params.get('success_url'),'https://chief.jussco.chatgpt.site/app/billing?checkout=processing');
 s.env.PROMPTOS_SITE_BILLING_KEY=chiefKey;
 assert.equal((await call('offer')).status,503);
 delete s.env.PROMPTOS_SITE_BILLING_KEY;
 s.env.CHIEF_SITE_BILLING_ENTITLEMENT='promptos.personal_prompts';
 assert.equal((await call('offer')).status,503);
});

test('no live or unapproved introductory activation; no checkout without renewal consent',async()=>{
  for(const change of [
    s=>{s.env.INTRODUCTORY_OFFERS_ENABLED='false'},
    s=>{s.env.STRIPE_LIVE='true'},
    s=>{s.env.APPROVED_PLANS=JSON.stringify({promptos:{...plan,intro:undefined}})}
  ]){
    const s=scenario();change(s);const r=await s.checkout();
    assert.equal(r.status,503);
    assert(!s.calls.some(x=>x.path==='/v1/checkout/sessions'));
  }
  for(const denied of [null,{...consent,renewalAmountMinor:900},{...consent,acceptsAutomaticRenewal:false},
    {...consent,termsUrl:'https://attacker.example/terms'}]){
    const s=scenario({renewalConsent:denied});const r=await s.checkout();
    assert.equal(r.status,409);
    assert.equal((await r.json()).error,'renewal_consent_required');
    assert(!s.calls.some(x=>x.path==='/v1/checkout/sessions'));
  }
});

test('provider discount must be once-only and reconcile to exactly USD $1',async()=>{
  const s=scenario({invalidCoupon:true});const r=await s.checkout();
  assert.equal(r.status,503);
  assert.equal((await r.json()).error,'introductory_discount_mismatch');
  assert(!s.calls.some(x=>x.path==='/v1/checkout/sessions'));
  const wrong=scenario({sessionTotal:500});const rr=await wrong.checkout();
  assert.equal(rr.status,503);
  assert.equal((await rr.json()).error,'introductory_checkout_total_mismatch');
});

test('valid sandbox introduction creates a single provider-priced checkout with $1 total',async()=>{
  const s=scenario();const r=await s.checkout();
  assert.equal(r.status,200);
  const body=await r.json();assert.equal(body.firstInvoiceAmountMinor,100);
  assert.equal(body.renewalAmountMinor,1900);
  assert.equal(body.termsUrl,plan.termsUrl);
  const create=s.calls.find(x=>x.path==='/v1/checkout/sessions');
  assert.equal(create.params.get('discounts[0][coupon]'),'coupon_intro_once');
  assert.equal(create.params.get('automatic_tax[enabled]'),'true');
  assert.equal(create.params.get('customer_update[address]'),'auto');
  assert.equal(create.params.get('line_items[0][price]'),plan.priceId);
  assert.equal(create.params.get('subscription_data[metadata][jusspay_intro]'),'usd_100_first_month_v1');
  assert.equal(create.params.get('client_reference_id'),'person-a');
  assert.deepEqual(await s.billing.readEntitlements(),[]);
  const recorded=await s.state.storage.get('introConsent:promptos');
  assert.equal(recorded.firstInvoiceAmountMinor,100);
  assert.equal(recorded.renewalAmountMinor,1900);
  assert.equal(recorded.session,'cs_intro');
  const reused=await s.checkout();
  assert.equal(reused.status,200);
  assert.equal((await reused.json()).renewalAmountMinor,1900);
  assert.equal(s.calls.filter(x=>x.path==='/v1/checkout/sessions').length,1);
});

test('active subscription cannot grant access before verified first paid invoice',async()=>{
  for(const cfg of [{firstInvoicePaid:false},{invoiceTotal:110},{invoicePrice:'price_wrong'},{wrongMode:true}]){
    const s=scenario(cfg);await s.state.storage.put('customer','cus_persona');
    assert.equal((await s.ev()).status,200);
    assert.deepEqual(await s.billing.readEntitlements(),[]);
    assert.equal(await s.state.storage.get('introRedeemed:promptos'),undefined);
  }
});

test('paid first invoice grants entitlement, persists redemption and blocks another $1 after cancel',async()=>{
  const s=scenario();await s.state.storage.put('customer','cus_persona');
  assert.equal((await s.ev()).status,200);
  const rows=await s.billing.readEntitlements();
  assert.equal(rows.length,1);assert.equal(rows[0].product,'promptos');
  assert.deepEqual(rows[0].entitlements,['promptos.personal_prompts']);
  assert.equal((await s.state.storage.get('introVerified:sub_intro')).amountPaid,100);
  assert.equal((await s.state.storage.get('introRedeemed:promptos')).invoiceId,'in_first');
  const replay=await s.ev('evt_second');assert.equal(replay.status,200);
  assert.equal((await s.billing.readEntitlements()).length,1);
  const again=await s.checkout();assert.equal(again.status,409);
  assert.equal((await again.json()).error,'introductory_offer_already_redeemed');
  assert(!s.calls.some(x=>x.path==='/v1/checkout/sessions'));
});

async function signedEvent(env,id,type,object){
    const event={id,livemode:env.STRIPE_LIVE==='true',type,data:{object}};
    const raw=JSON.stringify(event),t=Math.floor(Date.now()/1000);
    const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(env.STRIPE_WEBHOOK_SECRET),
      {name:'HMAC',hash:'SHA-256'},false,['sign']);
    const digest=await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(`${t}.${raw}`));
    const signature=`t=${t},v1=${Buffer.from(digest).toString('hex')}`;
    return worker.fetch(new Request('https://billing.example/webhook',{method:'POST',
      headers:{'stripe-signature':signature,'content-type':'application/json'},body:raw}),env);
}

test('signed Stripe invoice webhook verifies the $1 and refund revokes access without checkout redirect',async()=>{
  const s=scenario();
  const invoice={id:'in_first',customer:'cus_persona',subscription:'sub_intro'};
  const bad=await worker.fetch(new Request('https://billing.example/webhook',{method:'POST',
    headers:{'stripe-signature':'invalid'},body:JSON.stringify({id:'evt_invalid',livemode:false,
      type:'invoice.paid',data:{object:invoice}})}),s.env);
  assert.equal(bad.status,400);
  assert.equal((await s.billing.readEntitlements()).length,0);
  const paid=await signedEvent(s.env,'evt_signed_intro','invoice.paid',invoice);
  assert.equal(paid.status,200);
  assert.equal((await s.billing.readEntitlements()).length,1);
  const replay=await signedEvent(s.env,'evt_signed_intro','invoice.paid',invoice);
  assert.equal(replay.status,200);
  assert.equal((await s.billing.readEntitlements()).length,1);
  const refunded=await signedEvent(s.env,'evt_refund_intro','charge.refunded',{
    id:'ch_refunded',customer:'cus_persona'
  });
  assert.equal(refunded.status,200);
  assert.deepEqual(await s.billing.readEntitlements(),[]);
});

test('catalog never advertises checkout while the payment switch is off',async()=>{
  for(const flag of [undefined,'false','true']){
    const s=scenario();
    if(flag===undefined)delete s.env.PAYMENTS_ENABLED;else s.env.PAYMENTS_ENABLED=flag;
    const response=await worker.fetch(new Request('https://billing.example/catalog'),s.env);
    assert.equal(response.status,200);
    const offer=(await response.json()).find(x=>x.id==='promptos');
    assert.equal(offer.purchaseStatus,flag==='true'?'requires_provider_validation':'unavailable');
    assert.equal(offer.providerAvailabilityVerified,false);
    assert.equal(offer.offerConfigured,true);
    assert.equal(s.calls.length,0);
    if(flag!=='true'){
      const checkout=await s.checkout();
      assert.equal(checkout.status,503);
      assert.equal((await checkout.json()).error,'payments_disabled');
      assert.equal(s.calls.length,0);
    }
  }
});

test('a submitted introductory consent must never fall back to an ordinary PromptOS checkout',async()=>{
  const s=scenario();
  s.env.INTRODUCTORY_OFFERS_ENABLED='false';
  s.env.APPROVED_PLANS=JSON.stringify({promptos:{...plan,intro:undefined}});
  const r=await s.checkout();
  assert.equal(r.status,503);
  assert.equal((await r.json()).error,'introductory_offer_required');
  assert.equal(s.calls.length,0);
});

test('eligible introductory catalog and checkout receipts explicitly identify sandbox mode',async()=>{
  const s=scenario();
  const offer=(await (await worker.fetch(new Request('https://billing.example/catalog'),s.env)).json()).find(x=>x.id==='promptos');
  assert.equal(offer.introOffer.billingMode,'test');
  const response=await s.checkout();
  assert.equal(response.status,200);
  assert.equal((await response.json()).billingMode,'test');
  const reused=await s.checkout();
  assert.equal(reused.status,200);
  assert.equal((await reused.json()).billingMode,'test');
});


test('introductory checkout without approved inclusive tax cannot create a session',async()=>{
  const s=scenario({intro:{...plan.intro,tax:undefined}});
  const response=await s.checkout();
  assert.equal(response.status,503);
  assert.equal((await response.json()).error,'introductory_tax_configuration_required');
  assert.equal(s.calls.length,0);
});

test('Exact Match never opens checkout without the explicit sandbox enable and approved intro',async()=>{
  for(const change of [
    s=>{delete s.env.EXACT_MATCH_SANDBOX_ENABLED;},
    s=>{s.env.STRIPE_LIVE='true';},
    s=>{s.env.APPROVED_PLANS=JSON.stringify({exact_match:{...plan,intro:undefined,entitlements:['exact_match.membership']}});},
    s=>{s.env.APPROVED_PLANS=JSON.stringify({exact_match:{...plan,entitlements:['reconciliation.reviewer']}});},
  ]){
    const s=scenario({sku:'exact_match'});
    change(s);
    assert.ok((await s.checkout()).status>=400);
    assert.equal(s.calls.length,0);
  }
});

test('Exact Match requires its own Stripe product and a once-only single-product coupon',async()=>{
  const s=scenario({sku:'exact_match'});
  const mapping=JSON.parse(s.env.TEST_STRIPE_CONFIG);
  mapping.products.exact_match=mapping.products.promptos;
  s.env.TEST_STRIPE_CONFIG=JSON.stringify(mapping);
  assert.equal((await s.checkout()).status,503);
  assert.equal(s.calls.length,0);
  const shared=scenario({sku:'exact_match',sharedCoupon:true});
  assert.equal((await shared.checkout()).status,503);
  assert.ok(!shared.calls.some(x=>x.path==='/v1/checkout/sessions'));
});

test('Exact Match mocked Stripe lifecycle grants only membership after exact first invoice',async()=>{
  const s=scenario({sku:'exact_match'});
  const start=await s.checkout();
  assert.equal(start.status,200);
  const offer=await start.json();
  assert.deepEqual([offer.billingMode,offer.firstInvoiceAmountMinor,offer.renewalAmountMinor],['test',100,1900]);
  assert.deepEqual(await s.billing.readEntitlements(),[]);
  await s.ev();
  const rows=await s.billing.readEntitlements();
  assert.equal(rows.length,1);
  assert.deepEqual(rows[0].entitlements,['exact_match.membership']);
  s.renew();
  assert.equal((await s.ev('evt_exact_renewal')).status,200);
  assert.ok((await s.billing.readEntitlements())[0].until>rows[0].until);
  assert.equal(s.calls.filter(x=>x.path==='/v1/checkout/sessions').length,1);
  assert.equal((await s.checkout()).status,409);
  const refund={id:'evt_exact_refund',type:'charge.refunded',data:{object:{customer:'cus_persona'}}};
  assert.equal((await s.billing.event({event:refund,customerId:'cus_persona',subject:'person-a'})).status,200);
  await s.ev('evt_exact_retry');
  assert.deepEqual(await s.billing.readEntitlements(),[]);
});

test('pause stops new Exact Match checkout but preserves verified membership and renewal processing',async()=>{
  const s=scenario({sku:'exact_match'});
  assert.equal((await s.checkout()).status,200);
  await s.ev();
  const existing=(await s.billing.readEntitlements())[0];
  assert.ok(existing);
  s.env.EXACT_MATCH_SANDBOX_CHECKOUT_ENABLED='false';
  assert.equal((await s.checkout()).status,503);
  s.renew();
  assert.equal((await s.ev('evt_exact_paused_renewal')).status,200);
  assert.ok((await s.billing.readEntitlements())[0].until>existing.until);
  assert.equal(s.calls.filter(x=>x.path==='/v1/checkout/sessions').length,1);
});


test('Exact Match refuses a live key in sandbox before any Stripe call',async()=>{
  const s=scenario({sku:'exact_match'});
  s.env.STRIPE_SECRET_KEY=['sk','live','fixture'].join('_');
  assert.ok((await s.checkout()).status>=400);
  assert.equal(s.calls.length,0);
});

test('Exact Match does not increase paid-through time for unpaid, discounted or unrelated renewal invoices',async()=>{
  for(const renewalOverrides of [
    {status:'open',amount_paid:0,amount_remaining:1900},
    {amount_paid:1,total:1},
    {livemode:true},
    {billing_reason:'subscription_update'},
    {parent:{subscription_details:{subscription:'sub_other'}}},
    {automatic_tax:{enabled:true,status:'requires_location_inputs'}},
    {lines:{has_more:false,data:[{quantity:1,price:{id:plan.priceId},period:{end:1}}]}},
  ]){
    const s=scenario({sku:'exact_match',renewalOverrides});
    assert.equal((await s.checkout()).status,200);
    assert.equal((await s.ev()).status,200);
    const [{until}]=await s.billing.readEntitlements();
    s.renew();
    assert.equal((await s.ev('evt_renewal_rejected')).status,200);
    assert.equal((await s.billing.readEntitlements())[0].until,until);
  }
});

test('a paused Exact Match sandbox keeps the offer listed but never advertises checkout',async()=>{
  const s=scenario({sku:'exact_match'});
  s.env.EXACT_MATCH_SANDBOX_CHECKOUT_ENABLED='false';
  const r=await worker.fetch(new Request('https://billing.example/catalog'),s.env);
  const row=(await r.json()).find(item=>item.id==='exact_match');
  assert.equal(row.offerConfigured,true);
  assert.equal(row.purchaseStatus,'unavailable');
  const offer=await worker.fetch(new Request('https://billing.example/offer?product=exact_match',{headers:{authorization:'Bearer person-a'}}),s.env);
  assert.equal(offer.status,503);
  assert.equal((await s.checkout()).status,503);
  assert.deepEqual(s.calls,[]);
});

test('intro offer with a non-test key fails closed before any payment provider request',async()=>{
  const s=scenario();
  s.env.STRIPE_SECRET_KEY=['sk','live','fixture'].join('_');
  const r=await worker.fetch(new Request('https://billing.example/catalog'),s.env);
  assert.equal((await r.json()).find(item=>item.id==='promptos').purchaseStatus,'unavailable');
  assert.equal((await s.checkout()).status,503);
  assert.deepEqual(s.calls,[]);
});

test('introductory coupons with multiple product scopes cannot create a checkout',async()=>{
  const s=scenario({sharedCoupon:true});
  const r=await s.checkout();
  assert.equal(r.status,503);
  assert.equal((await r.json()).error,'introductory_discount_mismatch');
  assert.ok(!s.calls.some(x=>x.path==='/v1/checkout/sessions'));
});

test('catalog does not advertise an intro that is missing approved tax configuration',async()=>{
  const intro={...plan.intro};
  delete intro.tax;
  const s=scenario({intro});
  const r=await worker.fetch(new Request('https://billing.example/catalog'),s.env);
  assert.equal((await r.json()).find(item=>item.id==='promptos').purchaseStatus,'unavailable');
  assert.equal((await s.checkout()).status,503);
  assert.deepEqual(s.calls,[]);
});

 
// These tests exercise the Worker with simulated provider responses only.
for(const [sku,renewal] of Object.entries({protect_one:499,protect_two:1900,protect_one_business:999,protect_two_business:2900})){
  const options={sku,renewal,entitlements:[sku+'.fixture_access'],renewalConsent:{...consent,renewalAmountMinor:renewal}};
  test(sku+' sandbox: exact $1 checkout and signed paid invoice grant only its own entitlement',async()=>{
    const s=scenario(options);
    const offer=await worker.fetch(new Request('https://billing.example/offer?product='+sku,{headers:{authorization:'Bearer person-a'}}),s.env);
    assert.equal(offer.status,200);
    const quote=await offer.json();
    assert.equal(quote.firstInvoiceAmountMinor,100);
    assert.equal(quote.renewalAmountMinor,renewal);
    assert.equal(quote.billingMode,'test');
    const checkout=await s.checkout();
    assert.equal(checkout.status,200);
    assert.equal((await checkout.json()).firstInvoiceAmountMinor,100);
    assert.deepEqual(await s.billing.readEntitlements(),[]);
    const event={id:'in_first',customer:'cus_persona',subscription:'sub_intro'};
    assert.equal((await signedEvent(s.env,'evt_protect_paid','invoice.paid',event)).status,200);
    assert.deepEqual((await s.billing.readEntitlements()).map(({product,entitlements})=>({product,entitlements})),[{product:sku,entitlements:options.entitlements}]);
    assert.equal((await signedEvent(s.env,'evt_protect_paid','invoice.paid',event)).status,200);
    assert.equal((await s.billing.readEntitlements()).length,1);
    const repeat=await s.checkout();
    assert.equal(repeat.status,409);
    assert.equal((await repeat.json()).error,'introductory_offer_already_redeemed');
  });
  test(sku+' sandbox: bad consent, discount or invoice cannot unlock access',async()=>{
    for(const overrides of [{renewalConsent:{...options.renewalConsent,renewalAmountMinor:renewal+1}},{invalidCoupon:true},{sharedCoupon:true}]){
      const s=scenario({...options,...overrides});
      assert.ok([409,503].includes((await s.checkout()).status));
      assert.ok(!s.calls.some(x=>x.path==='/v1/checkout/sessions'));
      assert.deepEqual(await s.billing.readEntitlements(),[]);
    }
    for(const overrides of [{firstInvoicePaid:false},{invoiceTotal:101},{invoicePrice:'price_wrong'},{wrongMode:true}]){
      const s=scenario({...options,...overrides});
      assert.equal((await s.checkout()).status,200);
      assert.equal((await signedEvent(s.env,'evt_protect_invalid','invoice.paid',{id:'in_first',customer:'cus_persona',subscription:'sub_intro'})).status,200);
      assert.deepEqual(await s.billing.readEntitlements(),[]);
    }
  });
}

for(const [sku,renewal] of Object.entries({protect_one:499,protect_two:1900,protect_one_business:999,protect_two_business:2900})){
  test(sku+' keeps access bounded by verified paid invoices',async()=>{
    for(const renewalOverrides of [{},{status:'open',amount_paid:0,amount_remaining:renewal},{total:1,amount_paid:1},{livemode:true},{parent:{subscription_details:{subscription:'sub_other'}}}]){
      const s=scenario({sku,renewal,renewalConsent:{...consent,renewalAmountMinor:renewal},renewalOverrides});
      assert.equal((await s.checkout()).status,200);
      assert.equal((await s.ev()).status,200);
      const [{until}]=await s.billing.readEntitlements();
      s.renew();
      assert.equal((await s.ev('evt_protect_renew')).status,200);
      const [next]=await s.billing.readEntitlements();
      if(Object.keys(renewalOverrides).length===0)assert.ok(next.until>until);
      else assert.equal(next.until,until);
    }
  });
}

test('Sites membership selects only the latest valid unexpired entitlement for the verified subject',async()=>{
  for(const [product,origin,entitlement] of [
    ['promptos','https://promptos.foundercontrolroom.org','promptos.personal_prompts'],
    ['chief','https://chief.jussco.chatgpt.site','chief.subscription']
  ]){
    const key='k'.repeat(48),subject='fixture-member',prefix=product.toUpperCase()+'_SITE_BILLING';
    const s=scenario({live:true,liveIntroEnabled:false});
    const now=Math.floor(Date.now()/1000);
    const row=(until,code=entitlement,name=product)=>({product:name,entitlements:[code],until});
    let ledger=Response.json({entitlements:[row(now-90),null,{product,entitlements:null,until:now+120},row(now+5),row(now+70),row(now+800,'wrong'),row(now+900,entitlement,'other'),row(''+(now+600)),row(1e16)]});
    Object.assign(s.env,{[prefix+'_KEY']:key,[prefix+'_ENABLED']:'true',[prefix+'_ORIGIN']:origin,[prefix+'_ENTITLEMENT']:entitlement,
      BILLING:{idFromName(name){assert.equal(name,'live:sites:'+product+':'+subject);return name},get(){return {fetch:async request=>{
        assert.equal(new URL(request.url).pathname,'/entitlements');
        assert.deepEqual(await request.json(),{subject:'sites:'+product+':'+subject});
        return ledger;
      }}}},
      STRIPE_FETCH:async()=>{assert.fail('membership must not call Stripe')}
    });
    const read=()=>worker.fetch(new Request('https://billing.example/v1/'+product+'/membership',{method:'POST',
      headers:{authorization:'Bearer '+key},body:JSON.stringify({product,subject})}),s.env);
    const verified=await read();
    assert.equal(verified.status,200);
    assert.deepEqual(await verified.json(),{subject,product,mode:'live',status:'active',paidThrough:new Date((now+70)*1000).toISOString()});
    ledger=Response.json({entitlements:[row(now),row(now-5),row(now+400,'wrong'),row(now+500,entitlement,'other')]});
    assert.deepEqual(await (await read()).json(),{subject,product,mode:'live',status:'inactive'});
    for(const bad of [Response.json({entitlements:{}}),new Response('not json'),new Response(null,{status:503})]){
      ledger=bad;
      const unavailable=await read();
      assert.equal(unavailable.status,503);
      assert.equal((await unavailable.json()).error,'membership_unavailable');
    }
  }
});

for(const intro of [null,plan.intro]){
  test(`legacy live FCR ${intro?'introductory':'standard'} checkout cannot charge before paid-access proof is supported`,async()=>{
    const s=scenario({app:'fcr',renewal:1900,entitlements:['fcr.fixture_access'],live:true,intro});
    const offer=await worker.fetch(new Request('https://billing.example/offer?product=fcr',{headers:{authorization:'Bearer person-a'}}),s.env);
    const catalog=await worker.fetch(new Request('https://billing.example/catalog'),s.env);
    assert.equal(offer.status,503);
    assert.equal((await catalog.json()).find(row=>row.id==='fcr').purchaseStatus,'unavailable');
    const checkout=await s.checkout();
    assert.equal(checkout.status,503);
    assert.deepEqual(s.calls,[]);
  });
}

import test from 'node:test';
import assert from 'node:assert/strict';
import worker, { plans } from '../src/worker.mjs';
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

function scenario({intro=plan.intro,renewalConsent=consent,invalidCoupon=false,firstInvoicePaid=true,
  sessionTotal=100,invoiceTotal=100,invoicePrice=plan.priceId,wrongMode=false,sku=product,sharedCoupon=false,renewalOverrides={},renewalMinor=1900}={}) {
  const {env,billing,state}=combinedEnv({subject:'person-a'});
  const exact=sku==='exact_match';
  const stripeProduct=exact?'prod_exactmatchsandbox':sku===product?'prod_VZSVPKfsqwNYrQ':'prod_otherfixture';
  const config={...plan,unitAmount:renewalMinor,intro,...(exact?{entitlements:['exact_match.membership']}:{})};
  env.APPROVED_PLANS=JSON.stringify({[sku]:config});
  if(exact){
    env.EXACT_MATCH_SANDBOX_ENABLED='true';
    env.EXACT_MATCH_SANDBOX_CHECKOUT_ENABLED='true';
  }
  const mapping=JSON.parse(env.TEST_STRIPE_CONFIG);
  mapping.products[sku]=stripeProduct;
  env.TEST_STRIPE_CONFIG=JSON.stringify(mapping);
  env.INTRODUCTORY_OFFERS_ENABLED='true';
  env.APP_ORIGIN='https://merchant.example';
  const calls=[];
  let latestInvoice='in_first';
  const firstEnd=Math.floor(Date.now()/1000)+3600, renewalEnd=firstEnd+3600;
  env.STRIPE_FETCH=async (url,options={})=>{
    const path=new URL(url).pathname;const method=options.method||'GET';
    const params=options.body||new URLSearchParams();
    calls.push({path,method,params});
    if(path==='/v1/account')return Response.json({id:'acct_1U4xNyRs4gw4sfJH',charges_enabled:true,details_submitted:true});
    if(path==='/v1/customers')return Response.json({id:'cus_persona'});
    if(path==='/v1/customers/cus_persona')return Response.json({id:'cus_persona',livemode:false,metadata:{jusspay_subject:'person-a'}});
    if(path==='/v1/prices/price_introrenewal')return Response.json({
      id:plan.priceId,active:true,livemode:false,unit_amount:renewalMinor,currency:'usd',
      tax_behavior:'inclusive',product:{id:stripeProduct,active:true,livemode:false,tax_code:'txcd_10105001'},
      recurring:{interval:'month',interval_count:1,usage_type:'licensed'}
    });
    if(path==='/v1/coupons/coupon_intro_once')return Response.json({
      id:'coupon_intro_once',valid:true,livemode:false,duration:invalidCoupon?'forever':'once',
      amount_off:renewalMinor-100,currency:'usd',percent_off:null,
      applies_to:{products:sharedCoupon?[stripeProduct,'prod_other']:[stripeProduct]}
    });
    if(path==='/v1/checkout/sessions/cs_intro')return Response.json({
      id:'cs_intro',customer:'cus_persona',status:'open',mode:'subscription',
      livemode:false,amount_total:100,automatic_tax:{enabled:true,status:'requires_location_inputs'},billing_address_collection:'required',url:'https://checkout.stripe.com/c/test_intro'
    });
    if(path==='/v1/checkout/sessions')return Response.json({id:'cs_intro',mode:'subscription',
      livemode:false,amount_total:sessionTotal,automatic_tax:{enabled:true,status:'requires_location_inputs'},billing_address_collection:'required',url:'https://checkout.stripe.com/c/test_intro'});
    if(path==='/v1/subscriptions/sub_intro')return Response.json({
      id:'sub_intro',customer:'cus_persona',status:'active',latest_invoice:latestInvoice,automatic_tax:{enabled:true},
      metadata:{jusspay_subject:'person-a',jusspay_product:sku,jusspay_intro:'usd_100_first_month_v1'},
      items:{data:[{quantity:1,price:{id:plan.priceId},current_period_end:latestInvoice==='in_first'?firstEnd:renewalEnd}]}
    });
    if(path==='/v1/invoices/in_first')return Response.json({
      id:'in_first',customer:'cus_persona',subscription:wrongMode?'sub_other':'sub_intro',
      livemode:false,status:firstInvoicePaid?'paid':'open',billing_reason:'subscription_create',
      currency:'usd',total:invoiceTotal,amount_paid:firstInvoicePaid?invoiceTotal:0,
      amount_remaining:firstInvoicePaid?0:invoiceTotal,automatic_tax:{enabled:true,status:'complete'},
      lines:{has_more:false,data:[{quantity:1,price:{id:invoicePrice},period:{end:firstEnd}}]}
    });
    if(path==='/v1/invoices/in_renewal')return Response.json({
      id:'in_renewal',customer:'cus_persona',parent:{subscription_details:{subscription:'sub_intro'}},
      livemode:false,status:'paid',billing_reason:'subscription_cycle',
      currency:'usd',total:renewalMinor,amount_paid:renewalMinor,amount_remaining:0,automatic_tax:{enabled:true,status:'complete'},
      lines:{has_more:false,data:[{quantity:1,pricing:{price_details:{price:plan.priceId}},period:{end:renewalEnd}}]},
      ...renewalOverrides
    });
    throw new Error('Unexpected provider call '+path);
  };
  const checkout=()=>worker.fetch(new Request('https://billing.example/checkout',{
    method:'POST',headers:{authorization:'Bearer person-a','Content-Type':'application/json'},
    body:JSON.stringify({product:sku,introConsent:renewalConsent,unitAmount:1,priceId:'price_attacker'})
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

test('signed Stripe invoice webhook verifies the $1 and refund revokes access without checkout redirect',async()=>{
  const s=scenario();
  async function signedEvent(id,type,object){
    const event={id,livemode:false,type,data:{object}};
    const raw=JSON.stringify(event),t=Math.floor(Date.now()/1000);
    const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(s.env.STRIPE_WEBHOOK_SECRET),
      {name:'HMAC',hash:'SHA-256'},false,['sign']);
    const digest=await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(`${t}.${raw}`));
    const signature=`t=${t},v1=${Buffer.from(digest).toString('hex')}`;
    return worker.fetch(new Request('https://billing.example/webhook',{method:'POST',
      headers:{'stripe-signature':signature,'content-type':'application/json'},body:raw}),s.env);
  }
  const invoice={id:'in_first',customer:'cus_persona',subscription:'sub_intro'};
  const bad=await worker.fetch(new Request('https://billing.example/webhook',{method:'POST',
    headers:{'stripe-signature':'invalid'},body:JSON.stringify({id:'evt_invalid',livemode:false,
      type:'invoice.paid',data:{object:invoice}})}),s.env);
  assert.equal(bad.status,400);
  assert.equal((await s.billing.readEntitlements()).length,0);
  const paid=await signedEvent('evt_signed_intro','invoice.paid',invoice);
  assert.equal(paid.status,200);
  assert.equal((await s.billing.readEntitlements()).length,1);
  const replay=await signedEvent('evt_signed_intro','invoice.paid',invoice);
  assert.equal(replay.status,200);
  assert.equal((await s.billing.readEntitlements()).length,1);
  const refunded=await signedEvent('evt_refund_intro','charge.refunded',{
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

test('portfolio enrollment advertises no full-price fallback and rejects it without contacting Stripe',async()=>{
  for(const sku of ['fcr','chief','sol','thinktank','protect_one']){
    const s=scenario({sku});
    s.env.PORTFOLIO_FIRST_MONTH_POLICY='sandbox_required';
    const applied=JSON.parse(s.env.APPROVED_PLANS);
    delete applied[sku].intro;
    s.env.APPROVED_PLANS=JSON.stringify(applied);
    const cat=await worker.fetch(new Request('https://billing.example/catalog'),s.env);
    assert.equal((await cat.json()).find(row=>row.id===sku).purchaseStatus,'unavailable');
    const denied=await s.checkout();
    assert.equal(denied.status,503);
    assert.equal((await denied.json()).error,'portfolio_intro_offer_required');
    assert.equal(s.calls.length,0);
  }
});

test('portfolio enrollment requires a test key and rejects coupons scoped to multiple products',async()=>{
  const badKey=scenario({sku:'chief'});
  badKey.env.PORTFOLIO_FIRST_MONTH_POLICY='sandbox_required';
  badKey.env.STRIPE_SECRET_KEY=['sk','live','fixture'].join('_');
  const denied=await badKey.checkout();
  assert.equal(denied.status,503);
  assert.equal((await denied.json()).error,'portfolio_intro_sandbox_required');
  assert.deepEqual(badKey.calls,[]);
  const shared=scenario({sharedCoupon:true});
  shared.env.PORTFOLIO_FIRST_MONTH_POLICY='sandbox_required';
  assert.equal((await shared.checkout()).status,503);
  assert.ok(!shared.calls.some(x=>x.path==='/v1/checkout/sessions'));
});

test('portfolio enrollment keeps the canonical offer and closes only legacy subscription writes',async()=>{
  const s=scenario();
  s.env.PORTFOLIO_FIRST_MONTH_POLICY='sandbox_required';
  const send=(path)=>worker.fetch(new Request('https://billing.example'+path,{
    method:'POST',headers:{authorization:'Bearer person-a','Content-Type':'application/json'},body:'{}'
  }),s.env);
  for(const path of ['/subscriptions/orders','/subscriptions/checkout']){
    const denied=await send(path);
    assert.equal(denied.status,503);
    assert.equal((await denied.json()).error,'use_portfolio_intro_checkout');
  }
  const retail=await send('/orders/checkout');
  assert.notEqual((await retail.json()).error,'use_portfolio_intro_checkout');
  const s2=scenario({sku:'exact_match'});
  s2.env.PORTFOLIO_FIRST_MONTH_POLICY='sandbox_required';
  const good=await s2.checkout();
  assert.equal(good.status,200);
  assert.equal((await good.json()).firstInvoiceAmountMinor,100);
});


test('portfolio checkout uses each app renewal price and still requires a real account',async()=>{
  const s=scenario({sku:'chief',renewalMinor:749,renewalConsent:{...consent,renewalAmountMinor:749}});
  s.env.PORTFOLIO_FIRST_MONTH_POLICY='sandbox_required';
  const guest=await worker.fetch(new Request('https://billing.example/checkout',{
    method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({product:'chief'})
  }),s.env);
  assert.equal(guest.status,401);
  assert.deepEqual(s.calls,[]);
  const r=await s.checkout();
  assert.equal(r.status,200);
  const purchase=await r.json();
  assert.deepEqual([purchase.firstInvoiceAmountMinor,purchase.renewalAmountMinor],[100,749]);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import worker,{plans,PRODUCT_IDS} from '../src/worker.mjs';
import {FCR_EXCLUSIVE_MARKER} from '../src/fcr-exclusive-intro.mjs';
import {STRIPE_MERCHANTS} from '../src/merchant-routes.mjs';
import {combinedEnv,WEBHOOK_SECRET} from './harness.mjs';

const issuer='https://fixture.supabase.co/auth/v1', userId='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',subject=issuer+'#'+userId;
const termsUrl='https://foundercontrolroom.org/fixture-terms',taxCode='txcd_10103001',entitlement='fcr.fixture_access';
const plan={approved:true,priceId:'price_fcrfixture',unitAmount:1500,currency:'usd',interval:'month',termsUrl,entitlements:[entitlement],
  intro:{approved:true,firstInvoiceAmountMinor:100,couponId:'coupon_fcrfixture',renewalConsentRequired:true,tax:{behavior:'exclusive',productCode:taxCode}}};
const consent={acceptsTerms:true,acceptsAutomaticRenewal:true,firstInvoiceSubtotalMinor:100,renewalSubtotalMinor:1500,interval:'month',termsUrl,taxBehavior:'exclusive',acceptsTaxAdded:true};
const key='fixture_not_real_bridge_key_0123456789abcdefghij';
const firstStart=Math.floor(Date.now()/1000)-60,firstEnd=firstStart+31*86400,renewalEnd=firstEnd+31*86400;
function scenario({live=true,who=subject,planOverride={},envOverride={},sessionPatch={},pricePatch={},couponPatch={},invoicePatch={},renewalPatch={},subscriptionPatch={},registrationPatch={},intentPatch={},paymentPatch={},legacy=false,legacyPaymentIntent=legacy}={}){
  const h=combinedEnv({subject:who}),env=h.env;
  const config={...plan,...planOverride};
  const product=live?PRODUCT_IDS.fcr:'prod_fcrsandboxfixture';
  const account=live?STRIPE_MERCHANTS.jussco.accountId:'acct_fcrsandboxfixture';
  Object.assign(env,{APPROVED_PLANS:JSON.stringify({fcr:config}),STRIPE_LIVE:String(live),STRIPE_SECRET_KEY:live?'sk_live_fixture':'sk_test_fixture',
    TEST_STRIPE_CONFIG:JSON.stringify({approved:true,accountId:account,verificationReceipt:'fixture',products:{fcr:product}}),
    FCR_INTRO_EXCLUSIVE_ENABLED:'true',FCR_INTRO_EXCLUSIVE_MODE:live?'live':'test',
    FCR_INTRO_EXCLUSIVE_TERMS_URL:termsUrl,FCR_INTRO_EXCLUSIVE_TAX_CODE:taxCode,FCR_INTRO_EXCLUSIVE_TAX_REGISTRATION_ID:'taxreg_fcrfixture',
    FCR_ENTITLEMENT_CODE:entitlement,FCR_ENTITLEMENT_ISSUER:issuer,FCR_ENTITLEMENT_BRIDGE_ENABLED:'true',
    FCR_ENTITLEMENT_BRIDGE_KEY:key,INTRODUCTORY_OFFERS_ENABLED:'false',...envOverride});
  const calls=[];
  const sessionId=live?'cs_live_fcrfixture':'cs_test_fcrfixture';
  let paid=false,renewal=false,canceled=false,sequence=0;
  const session=()=>({id:sessionId,status:paid?'complete':'open',payment_status:paid?'paid':'unpaid',mode:'subscription',
    customer:'cus_fcrfixture',client_reference_id:who,metadata:{jusspay_product:'fcr',jusspay_intro:FCR_EXCLUSIVE_MARKER},
    livemode:live,currency:'usd',amount_subtotal:1500,amount_total:paid?106:100,
    total_details:{amount_discount:1400,amount_tax:paid?6:0,amount_shipping:0},
    billing_address_collection:'required',automatic_tax:{enabled:true,status:paid?'complete':'requires_location_inputs'},
    ...(paid?{subscription:'sub_fcrfixture'}:{url:'https://checkout.stripe.com/'+(live?'c':'g')+'/pay/'+sessionId+'#fixture%2Fhash'}),...sessionPatch});
  const invoice=()=>({id:renewal?'in_fcrrenewal':'in_fcrfirst',customer:'cus_fcrfixture',subscription:'sub_fcrfixture',livemode:live,status:'paid',
    billing_reason:renewal?'subscription_cycle':'subscription_create',currency:'usd',subtotal:1500,subtotal_excluding_tax:1500,total_excluding_tax:renewal?1500:100,
    total:renewal?1590:106,amount_due:renewal?1590:106,amount_paid:renewal?1590:106,amount_remaining:0,starting_balance:0,ending_balance:0,
    pre_payment_credit_notes_amount:0,post_payment_credit_notes_amount:0,collection_method:'charge_automatically',
    ...(legacyPaymentIntent?{payment_intent:renewal?'pi_fcrrenewal':'pi_fcrfirst'}:{}),
    total_discount_amounts:renewal?[]:[{discount:'di_fcrfixture',amount:1400}],
    discounts:renewal?[]:[{id:'di_fcrfixture',coupon:{id:plan.intro.couponId,amount_off:1400,duration:'once',currency:'usd',percent_off:null},source:{type:'coupon',coupon:plan.intro.couponId}}],
    period_start:renewal?firstEnd:firstStart,period_end:renewal?firstEnd:firstStart,
    total_taxes:[{amount:renewal?90:6,tax_behavior:'exclusive',taxability_reason:'standard_rated',taxable_amount:renewal?1500:100,type:'tax_rate_details'}],automatic_tax:{enabled:true,status:'complete'},
    lines:{has_more:false,data:[{quantity:1,currency:'usd',amount:1500,
      pricing:{type:'price_details',price_details:{price:plan.priceId,product},unit_amount_decimal:'1500'},
      discount_amounts:renewal?[]:[{amount:1400,discount:'di_fcrfixture',source:'group'}],
      ...(legacy?{tax_amounts:[{amount:renewal?90:6,inclusive:false}]}:{taxes:[{amount:renewal?90:6,tax_behavior:'exclusive',taxability_reason:'standard_rated',taxable_amount:renewal?1500:100,type:'tax_rate_details'}]}),
      period:{start:renewal?firstEnd:firstStart,end:renewal?renewalEnd:firstEnd}}]},
    ...(renewal?renewalPatch:invoicePatch)});
  env.STRIPE_FETCH=async(url,opts={})=>{
    const {pathname,searchParams}=new URL(url),method=opts.method||'GET';
    calls.push({pathname,method,form:opts.body,searchParams});
    if(pathname==='/v1/account')return Response.json({id:account,charges_enabled:true,details_submitted:true});
    if(pathname==='/v1/tax/settings')return Response.json({livemode:live,status:'active'});
    if(pathname==='/v1/tax/registrations/taxreg_fcrfixture')return Response.json({id:'taxreg_fcrfixture',object:'tax.registration',status:'active',livemode:live,country:'US',country_options:{us:{state:'PA',type:'state_sales_tax'}},active_from:firstStart,expires_at:null,...registrationPatch});
    if(pathname==='/v1/customers')return Response.json({id:'cus_fcrfixture'});
    if(pathname==='/v1/customers/cus_fcrfixture')return Response.json({id:'cus_fcrfixture',livemode:live,metadata:{jusspay_subject:who}});
    if(pathname==='/v1/prices/'+plan.priceId)return Response.json({id:plan.priceId,active:true,livemode:live,unit_amount:1500,currency:'usd',
      tax_behavior:'exclusive',product:{id:product,active:true,livemode:live,tax_code:taxCode},
      recurring:{interval:'month',interval_count:1,usage_type:'licensed'},...pricePatch});
    if(pathname==='/v1/coupons/'+plan.intro.couponId)return Response.json({id:plan.intro.couponId,valid:true,livemode:live,
      duration:'once',currency:'usd',amount_off:1400,percent_off:null,applies_to:{products:[product]},...couponPatch});
    if(pathname==='/v1/checkout/sessions'&&method==='POST'){
      assert.equal(opts.body.get('line_items[0][price]'),plan.priceId);assert.equal(opts.body.get('discounts[0][coupon]'),plan.intro.couponId);
      assert.equal(opts.body.has('allow_promotion_codes'),false);
      assert.equal(opts.body.get('metadata[jusspay_intro]'),FCR_EXCLUSIVE_MARKER);
      assert.equal(opts.body.get('subscription_data[metadata][jusspay_intro]'),FCR_EXCLUSIVE_MARKER);
      assert.equal(opts.body.get('automatic_tax[enabled]'),'true');assert.equal(opts.body.get('billing_address_collection'),'required');
      return Response.json(session());
    }
    if(pathname==='/v1/checkout/sessions/'+sessionId)return Response.json(session());
    if(pathname==='/v1/subscriptions/sub_fcrfixture')return Response.json({id:'sub_fcrfixture',customer:'cus_fcrfixture',livemode:live,status:canceled?'canceled':'active',
      latest_invoice:renewal?'in_fcrrenewal':'in_fcrfirst',automatic_tax:{enabled:true},
      metadata:{jusspay_subject:who,jusspay_product:'fcr',jusspay_intro:FCR_EXCLUSIVE_MARKER},
      items:{has_more:false,data:[{quantity:1,price:{id:plan.priceId,product,unit_amount:1500,currency:'usd',tax_behavior:'exclusive',recurring:{interval:'month',interval_count:1,usage_type:'licensed'}},current_period_start:renewal?firstEnd:firstStart,current_period_end:renewal?renewalEnd:firstEnd}]},...subscriptionPatch});
    if(pathname==='/v1/invoice_payments'){
      assert.equal(searchParams.get('invoice'),renewal?'in_fcrrenewal':'in_fcrfirst');
      return Response.json({has_more:false,data:[{id:'inpay_fcrfixture',object:'invoice_payment',invoice:renewal?'in_fcrrenewal':'in_fcrfirst',livemode:live,
        status:'paid',currency:'usd',amount_paid:renewal?1590:106,amount_requested:renewal?1590:106,payment:{type:'payment_intent',payment_intent:renewal?'pi_fcrrenewal':'pi_fcrfirst'},...paymentPatch}]});
    }
    if(pathname==='/v1/payment_intents/'+(renewal?'pi_fcrrenewal':'pi_fcrfirst'))return Response.json({
      id:renewal?'pi_fcrrenewal':'pi_fcrfirst',customer:'cus_fcrfixture',livemode:live,currency:'usd',status:'succeeded',
      amount:renewal?1590:106,amount_received:renewal?1590:106,latest_charge:'ch_fcrfixture',...intentPatch});
    if(pathname==='/v1/invoices/'+(renewal?'in_fcrrenewal':'in_fcrfirst')){
      assert.deepEqual(searchParams.getAll('expand[]'),['discounts']);return Response.json(invoice());
    }
    throw Error('unexpected provider request '+pathname);
  };
  const checkout=(c=consent)=>worker.fetch(new Request('https://billing.example/checkout',{method:'POST',headers:{authorization:'Bearer fixture','content-type':'application/json'},body:JSON.stringify({product:'fcr',introConsent:c,unitAmount:1,priceId:'price_attacker'})}),env);
  const offer=()=>worker.fetch(new Request('https://billing.example/offer?product=fcr',{headers:{authorization:'Bearer fixture'}}),env);
  const bridge=()=>worker.fetch(new Request('https://billing.example/entitlements/fcr',{method:'POST',headers:{authorization:'Bearer '+key,'content-type':'application/json'},body:JSON.stringify({issuer,userId})}),env);
  const ev=()=>{const raw=JSON.stringify({id:'evt_fcr'+(++sequence),livemode:live,type:'invoice.paid',data:{object:{customer:'cus_fcrfixture',parent:{subscription_details:{subscription:'sub_fcrfixture'}}}}});
    const t=Math.floor(Date.now()/1000),sig=createHmac('sha256',WEBHOOK_SECRET).update(t+'.'+raw).digest('hex');
    return worker.fetch(new Request('https://billing.example/webhook',{method:'POST',headers:{'stripe-signature':'t='+t+',v1='+sig},body:raw}),env);};
  return {...h,calls,checkout,offer,bridge,ev,paid:()=>{paid=true;},renew:()=>{renewal=true;},cancel:()=>{canceled=true;},sessionId};
}
test('FCR exclusive plan allowed only at exact approved $15 monthly and matching configured FCR tax, entitlement and terms; other product still denied',()=>{
  const h=scenario();
  assert.equal(plans(h.env).fcr.unitAmount,1500);
  for(const planOverride of [{unitAmount:1400},{termsUrl:'https://other.invalid/terms'},{entitlements:['chief.fixture']},{intro:{...plan.intro,tax:{behavior:'exclusive',productCode:'txcd_10105001'}}}]){
    const s=scenario({planOverride});assert.throws(()=>plans(s.env),/unapproved_intro_tax/);
  }
  assert.throws(()=>plans({...h.env,APPROVED_PLANS:JSON.stringify({chief:plan})}),/unapproved_intro_tax/);
  assert.throws(()=>plans({...h.env,FCR_INTRO_EXCLUSIVE_TERMS_URL:''}),/unapproved_intro_tax/);
});
test('FCR disclosure names taxable base, not total; explicit tax and renewal consent required, no payment or entitlement yet',async()=>{
  for(const live of [true,false]){
    const s=scenario({live}),offer=await s.offer();assert.equal(offer.status,200);
    const o=await offer.json();assert.equal(o.firstInvoiceSubtotalMinor,100);assert.equal(o.renewalSubtotalMinor,1500);
    assert.equal(o.taxAddedAtCheckout,true);assert.equal(o.totalKnown,false);assert.equal(o.firstInvoiceAmountMinor,undefined);
    const bad=await s.checkout({...consent,acceptsTaxAdded:false});assert.equal(bad.status,409);assert.equal(s.calls.length,0);
    const response=await s.checkout();assert.equal(response.status,200);assert.equal((await response.json()).taxBehavior,'exclusive');
    assert.deepEqual(await s.billing.readEntitlements(),[]);
    const receipt=await s.state.storage.get('introConsent:fcr');assert.equal(receipt.taxBehavior,'exclusive');assert.equal(receipt.subject,subject);
    assert.equal((await s.checkout()).status,200);assert.equal(s.calls.filter(x=>x.pathname==='/v1/checkout/sessions'&&x.method==='POST').length,1);
  }
});
test('FCR live activation is separate: flag, mode, bridge, issuer subject and actual provider price/coupon block checkout',async()=>{
  for(const envOverride of [{FCR_INTRO_EXCLUSIVE_ENABLED:'false'},{FCR_INTRO_EXCLUSIVE_MODE:'test'},{FCR_ENTITLEMENT_BRIDGE_ENABLED:'false'},{FCR_ENTITLEMENT_BRIDGE_KEY:''},{FCR_INTRO_EXCLUSIVE_TAX_REGISTRATION_ID:''}]){
    const s=scenario({envOverride});assert.equal((await s.checkout()).status,503);assert.equal(s.calls.length,0);
  }
  const wrong=scenario({who:'wrong-subject'});assert.equal((await wrong.checkout()).status,403);assert.equal(wrong.calls.length,0);
  for(const options of [{pricePatch:{active:false}},{pricePatch:{tax_behavior:'inclusive'}},{couponPatch:{amount_off:1399}},{couponPatch:{duration:'forever'}},{registrationPatch:{status:'expired'}},{registrationPatch:{livemode:false}},{registrationPatch:{country_options:{us:{state:'OH',type:'state_sales_tax'}}}}]){
    const s=scenario(options);assert.equal((await s.checkout()).status,503);assert(!s.calls.some(c=>c.pathname==='/v1/checkout/sessions'));
  }
});
test('FCR checkout receives authenticated Stripe pre-address subtotal/discount/tax, rejects wrong breakdown and URL',async()=>{
  for(const sessionPatch of [
    {amount_subtotal:1400},{amount_total:99},{currency:'eur'},{total_details:{amount_tax:0,amount_discount:1399,amount_shipping:0}},
    {automatic_tax:{enabled:true,status:'failed'}},{status:'complete'},{url:'https://checkout.stripe.com/c/pay/cs_live_wrong'}
  ]){
    const s=scenario({sessionPatch});const r=await s.checkout();
    assert.equal(r.status,503);assert.equal(await s.state.storage.get('introConsent:fcr'),undefined);
  }
});
test('FCR paid $1.00 + 6 cents tax and $15 + 90 cents renewal require signed event, provider checkout and exact invoice readback',async()=>{
  // Actual provider-observed hybrid schema: modern tax/line pricing with
  // invoice.payment_intent populated, provider checkout session PI null.
  const s=scenario({legacyPaymentIntent:true});assert.equal((await s.checkout()).status,200);assert.equal((await (await s.bridge()).json()).status,'inactive');
  s.paid();assert.equal((await s.ev()).status,200);
  const proof=await s.state.storage.get('introVerified:sub_fcrfixture');
  assert.equal(proof.firstSubtotalPaid,100);assert.equal(proof.firstTaxPaid,6);assert.equal(proof.amountPaid,106);assert.equal(proof.paidUntil,firstEnd);
  assert.equal((await (await s.bridge()).json()).paidThrough,firstEnd);
  const duplicate=await s.checkout();assert.equal(duplicate.status,409);assert.equal((await duplicate.json()).error,'introductory_offer_already_redeemed');
  s.renew();assert.equal((await s.ev()).status,200);
  const renewalProof=await s.state.storage.get('introVerified:sub_fcrfixture');assert.equal(renewalProof.renewalSubtotalPaid,1500);
  assert.equal(renewalProof.renewalTaxPaid,90);assert.equal(renewalProof.renewalAmountPaid,1590);assert.equal(renewalProof.paidUntil,renewalEnd);
  assert.equal((await (await s.bridge()).json()).paidThrough,renewalEnd);
});
test('FCR initial paid receipt cannot be manufactured without checkout consent, exact coupon, provider amount or completed tax',async()=>{
  for(const invoicePatch of [{subtotal:1499},{total_excluding_tax:99},{amount_paid:100},{amount_due:100},{total_taxes:[{amount:5,tax_behavior:'exclusive'}]},{total_taxes:[{amount:6,tax_behavior:'inclusive'}]},
    {discounts:[{id:'di_fcrfixture',source:{type:'coupon',coupon:'coupon_other'}}]},
    {discounts:[{id:'di_fcrfixture',source:{type:'coupon',coupon:plan.intro.couponId},coupon:{id:'coupon_other',amount_off:1400,duration:'once',currency:'usd'}}]},
    {discounts:[{id:'di_fcrfixture',source:{type:'coupon',coupon:plan.intro.couponId},coupon:{id:plan.intro.couponId,amount_off:1300,duration:'once',currency:'usd'}}]},{automatic_tax:{enabled:true,status:'requires_location_inputs'}},{starting_balance:-6},{paid_out_of_band:true},{pre_payment_credit_notes_amount:6},{post_payment_credit_notes_amount:6}]){
    const s=scenario({invoicePatch});assert.equal((await s.checkout()).status,200);s.paid();await s.ev();
    assert.deepEqual(await s.billing.readEntitlements(),[]);assert.equal(await s.state.storage.get('introRedeemed:fcr'),undefined);
  }
  const noConsent=scenario();await noConsent.state.storage.put('customer','cus_fcrfixture');noConsent.paid();await noConsent.ev();
  assert.deepEqual(await noConsent.billing.readEntitlements(),[]);
  const noSession=scenario();await noSession.checkout();noSession.paid();await noSession.state.storage.put('introConsent:fcr',{subject:'other'});await noSession.ev();
  assert.deepEqual(await noSession.billing.readEntitlements(),[]);
});
test('FCR renewal requires contiguous fully paid pre-tax $15 and reconciled tax; wrong renewal cannot extend paid period',async()=>{
  for(const renewalPatch of [{total:1500},{amount_paid:1500},{total_excluding_tax:100},{total_discount_amounts:[{amount:1}]},
    {total_taxes:[{amount:89,tax_behavior:'exclusive'}]},{lines:{has_more:false,data:[{quantity:1,currency:'usd',amount:1500,price:{id:plan.priceId},period:{start:firstEnd+1,end:renewalEnd}}]}}]){
    const s=scenario({renewalPatch});await s.checkout();s.paid();await s.ev();s.renew();await s.ev();
    assert.equal((await s.state.storage.get('introVerified:sub_fcrfixture')).paidUntil,firstEnd);
    assert.equal((await (await s.bridge()).json()).paidThrough,firstEnd);
  }
});
test('completed/canceled first checkout without a reconciled invoice never creates a second intro',async()=>{
  const s=scenario();await s.checkout();s.paid();s.cancel();
  const r=await s.checkout();assert.equal(r.status,409);assert.equal((await r.json()).error,'introductory_offer_reconciliation_required');
  assert.equal(s.calls.filter(x=>x.pathname==='/v1/checkout/sessions'&&x.method==='POST').length,1);
});


test('legacy provider PaymentIntent and tax amount format supported; current marked-paid invoice without exact captured intent never grants',async()=>{
  const legacy=scenario({legacy:true,invoicePatch:{total_taxes:null,total_tax_amounts:[{amount:6,inclusive:false}]}});
  await legacy.checkout();legacy.paid();await legacy.ev();
  assert.equal((await legacy.state.storage.get('introVerified:sub_fcrfixture')).firstPaymentIntentId,'pi_fcrfirst');
  assert.equal((await (await legacy.bridge()).json()).paidThrough,firstEnd);
  for(const options of [{intentPatch:{status:'processing'}},{intentPatch:{customer:'cus_other'}},{intentPatch:{amount_received:100}},{paymentPatch:{amount_paid:100}},{paymentPatch:{payment:{type:'payment_record',payment_record:'other'}}}]){
    const s=scenario(options);await s.checkout();s.paid();await s.ev();assert.deepEqual(await s.billing.readEntitlements(),[]);
  }
});

test('FCR receipt binds exact provider account, product and mode; current config drift never grants it',async()=>{
  const s=scenario({live:false});await s.checkout();s.paid();await s.ev();
  const receipt=await s.state.storage.get('introVerified:sub_fcrfixture');
  assert.equal(receipt.stripeAccountId,'acct_fcrsandboxfixture');
  assert.equal(receipt.stripeProductId,'prod_fcrsandboxfixture');
  assert.equal(receipt.stripeLivemode,false);
  const cfg=JSON.parse(s.env.TEST_STRIPE_CONFIG);
  for(const changed of [{...cfg,accountId:'acct_otherfixture'},{...cfg,products:{fcr:'prod_otherfixture'}}]){
    s.env.TEST_STRIPE_CONFIG=JSON.stringify(changed);
    assert.deepEqual(await s.billing.readEntitlements(),[]);
  }
  s.env.TEST_STRIPE_CONFIG=JSON.stringify(cfg);
  assert.equal((await s.billing.readEntitlements()).length,1);
});


const stripContext=r=>{const copy={...r};for(const k of ['stripeAccountId','stripeProductId','stripeLivemode'])delete copy[k];return copy;};
test('current credential authenticating another merchant, wrong mode or contradictory receipt context denies FCR',async()=>{
  const s=scenario();await s.checkout();s.paid();await s.ev();
  const receipt=await s.state.storage.get('introVerified:sub_fcrfixture');
  const original=s.env.STRIPE_FETCH;
  s.env.STRIPE_FETCH=async(url,init)=>new URL(url).pathname==='/v1/account'?
    Response.json({id:'acct_otherfixture',charges_enabled:true,details_submitted:true}):original(url,init);
  assert.deepEqual(await s.billing.readEntitlements(),[]);assert.equal((await s.bridge()).status,503);
  s.env.STRIPE_FETCH=original;
  for(const patch of [{stripeLivemode:false},{stripeAccountId:'acct_otherfixture'},{stripeProductId:'prod_otherfixture'}]){
    await s.state.storage.put('introVerified:sub_fcrfixture',{...receipt,...patch});
    assert.deepEqual(await s.billing.readEntitlements(),[]);
    await s.ev();
    const persisted=await s.state.storage.get('introVerified:sub_fcrfixture');
    assert.deepEqual(persisted,{...receipt,...patch});
    assert.deepEqual(await s.billing.readEntitlements(),[]);
  }
});
test('entirely unbound legacy receipt first denies access, then can requalify only via exact original authenticated provider proof',async()=>{
  const s=scenario();await s.checkout();s.paid();await s.ev();
  const original=await s.state.storage.get('introVerified:sub_fcrfixture');
  const consent=await s.state.storage.get('introConsent:fcr');
  await s.state.storage.put('introVerified:sub_fcrfixture',stripContext(original));
  await s.state.storage.put('introConsent:fcr',stripContext(consent));
  assert.deepEqual(await s.billing.readEntitlements(),[]);
  const before=s.calls.length;await s.ev();
  const checks=s.calls.slice(before).map(c=>c.pathname);
  for(const path of ['/v1/account','/v1/checkout/sessions/'+s.sessionId,'/v1/invoices/in_fcrfirst','/v1/payment_intents/pi_fcrfirst'])assert(checks.includes(path),path);
  assert.deepEqual(await s.state.storage.get('introVerified:sub_fcrfixture'),original);
  assert.deepEqual(await s.state.storage.get('introConsent:fcr'),consent);
  assert.equal((await (await s.bridge()).json()).paidThrough,firstEnd);
});
test('partial legacy context, missing proof or unverified later renewal history never rebinds',async()=>{
  for(const defect of ['partial','wrong intent','renewal history','wrong consent context']){
    const s=scenario();await s.checkout();s.paid();await s.ev();
    const original=await s.state.storage.get('introVerified:sub_fcrfixture');
    const consent=await s.state.storage.get('introConsent:fcr');
    const legacy=stripContext(original);
    if(defect==='partial')legacy.stripeAccountId=original.stripeAccountId;
    if(defect==='wrong intent')legacy.firstPaymentIntentId='pi_other';
    if(defect==='renewal history'){legacy.paidUntil=renewalEnd;legacy.renewalInvoiceId='in_fcrrenewal';}
    await s.state.storage.put('introVerified:sub_fcrfixture',legacy);
    await s.state.storage.put('introConsent:fcr',defect==='wrong consent context'?{...consent,stripeProductId:'prod_other'}:stripContext(consent));
    await s.ev();assert.deepEqual(await s.state.storage.get('introVerified:sub_fcrfixture'),legacy);
    assert.deepEqual(await s.billing.readEntitlements(),[]);
  }
});

test('legacy active FCR billing record blocks exclusive replacement without granting paid access',async()=>{
  const s=scenario();
  await s.state.storage.put('subscription:sub_legacy',{product:'fcr',active:true,priceId:'price_legacy',until:Math.floor(Date.now()/1000)+3600});
  assert.deepEqual(await s.billing.readEntitlements(),[]);
  const response=await s.checkout();
  assert.equal(response.status,409);
  assert.equal((await response.json()).error,'already_subscribed');
  assert.equal(s.calls.filter(c=>c.pathname==='/v1/checkout/sessions'&&c.method==='POST').length,0);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import worker from '../src/worker.mjs';
import {combinedEnv,WEBHOOK_SECRET} from './harness.mjs';
const issuer='https://fixture.supabase.co/auth/v1',subject=issuer+'#aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const terms='https://foundercontrolroom.org/fixture-terms',product='prod_fcr_pro_sandbox_v1',account='acct_sandboxfixture',entitlement='fcr.fixture_access';
const plan={approved:true,priceId:'price_fcrstandardfixture',unitAmount:1500,currency:'usd',interval:'month',termsUrl:terms,entitlements:[entitlement]};
const consent={acceptsTerms:true,acceptsAutomaticRenewal:true,acceptsTaxAdded:true,recurringSubtotalMinor:1500,currency:'usd',interval:'month',termsUrl:terms};
function fixture({enabled=true,invoicePatch={},intentPatch={},subscriptionPatch={},sessionPatch={},pricePatch={},accountPatch={},who=subject}={}){
  const h=combinedEnv({subject:who}),{env,billing}=h,calls=[];
  const start=Math.floor(Date.now()/1000)-60,end=start+31*86400,nextEnd=end+31*86400;
  let paid=false,renew=false,n=0,receiptMissing=false,reusePayment=false,reuseInvoice=false;
  Object.assign(env,{APPROVED_PLANS:JSON.stringify({fcr:plan}),TEST_STRIPE_CONFIG:JSON.stringify({approved:true,accountId:account,verificationReceipt:'synthetic fixture only—not provider proof',products:{fcr:product}}),
    FCR_STANDARD_SANDBOX_ENABLED:String(enabled),FCR_STANDARD_SANDBOX_TERMS_URL:terms,FCR_ENTITLEMENT_ISSUER:issuer,FCR_ENTITLEMENT_CODE:entitlement,
    INTRODUCTORY_OFFERS_ENABLED:'false',FCR_INTRO_EXCLUSIVE_ENABLED:'false',LIVE_INTRODUCTORY_OFFERS_ENABLED:'false'});
  const sess=()=>({id:'cs_test_fcrstandard',status:paid?'complete':'open',payment_status:paid?'paid':'unpaid',mode:'subscription',livemode:false,currency:'usd',
    customer:'cus_fcrfixture',client_reference_id:who,metadata:{jusspay_product:'fcr'},amount_subtotal:1500,amount_total:paid?1590:1500,
    total_details:{amount_discount:0,amount_tax:paid?90:0,amount_shipping:0},automatic_tax:{enabled:true,status:paid?'complete':'requires_location_inputs'},
    billing_address_collection:'required',...(paid?{subscription:'sub_fcrfixture'}:{url:'https://checkout.stripe.com/c/pay/cs_test_fcrstandard'}),...sessionPatch});
  const inv=()=>({id:renew&&!reuseInvoice?'in_renew':'in_first',customer:'cus_fcrfixture',subscription:'sub_fcrfixture',livemode:false,status:'paid',
    billing_reason:renew?'subscription_cycle':'subscription_create',currency:'usd',subtotal:1500,subtotal_excluding_tax:1500,total_excluding_tax:1500,
    total:1590,amount_due:1590,amount_paid:1590,amount_remaining:0,starting_balance:0,ending_balance:0,pre_payment_credit_notes_amount:0,post_payment_credit_notes_amount:0,
    paid_out_of_band:false,collection_method:'charge_automatically',payment_intent:renew&&!reusePayment?'pi_renew':'pi_first',total_discount_amounts:[],discounts:[],
    total_taxes:[{amount:90,tax_behavior:'exclusive'}],automatic_tax:{enabled:true,status:'complete'},
    lines:{has_more:false,data:[{quantity:1,currency:'usd',amount:1500,pricing:{price_details:{price:plan.priceId,product}},discount_amounts:[],taxes:[{amount:90,tax_behavior:'exclusive'}],period:{start:renew?end:start,end:renew?nextEnd:end}}]},...invoicePatch});
  env.STRIPE_FETCH=async(url,opts={})=>{
    const p=new URL(url).pathname;calls.push(p);
    if(p==='/v1/account')return Response.json({id:account,charges_enabled:true,details_submitted:true,...accountPatch});
    if(p==='/v1/customers')return Response.json({id:'cus_fcrfixture'});
    if(p==='/v1/customers/cus_fcrfixture')return Response.json({id:'cus_fcrfixture',livemode:false,metadata:{jusspay_subject:who}});
    if(p==='/v1/prices/'+plan.priceId)return Response.json({id:plan.priceId,active:true,livemode:false,unit_amount:1500,currency:'usd',tax_behavior:'exclusive',product:{id:product,active:true,livemode:false},recurring:{interval:'month',interval_count:1,usage_type:'licensed'},...pricePatch});
    if(p==='/v1/checkout/sessions'){
      assert.equal(opts.body.get('line_items[0][price]'),plan.priceId);assert.equal(opts.body.has('discounts[0][coupon]'),false);
      assert.equal(opts.body.get('automatic_tax[enabled]'),'true');assert.equal(opts.body.get('client_reference_id'),who);return Response.json(sess());
    }
    if(p==='/v1/checkout/sessions/cs_test_fcrstandard')return Response.json(sess());
    if(p==='/v1/subscriptions/sub_fcrfixture')return Response.json({id:'sub_fcrfixture',customer:'cus_fcrfixture',livemode:false,status:'active',metadata:{jusspay_subject:who,jusspay_product:'fcr'},
      automatic_tax:{enabled:true},...(paid&&!receiptMissing?{latest_invoice:renew&&!reuseInvoice?'in_renew':'in_first'}:{}),
      items:{has_more:false,data:[{quantity:1,price:{id:plan.priceId,product,unit_amount:1500,currency:'usd',tax_behavior:'exclusive',recurring:{interval:'month',interval_count:1,usage_type:'licensed'}},current_period_end:renew?nextEnd:end}]},...subscriptionPatch});
    if(p==='/v1/invoices/'+(renew&&!reuseInvoice?'in_renew':'in_first'))return Response.json(inv());
    if(p==='/v1/payment_intents/'+(renew&&!reusePayment?'pi_renew':'pi_first'))return Response.json({id:renew&&!reusePayment?'pi_renew':'pi_first',customer:'cus_fcrfixture',livemode:false,currency:'usd',status:'succeeded',amount:1590,amount_received:1590,latest_charge:'ch_fixture',...intentPatch});
    throw Error('Unexpected synthetic provider call');
  };
  const checkout=(c=consent,path='/checkout')=>worker.fetch(new Request('https://billing.example'+path,{method:'POST',headers:{authorization:'Bearer fixture','content-type':'application/json'},body:JSON.stringify({product:'fcr',standardConsent:c,unitAmount:1,priceId:'price_attacker'})}),env);
  const evt=(type='customer.subscription.updated',id='evt_standard'+(++n))=>{const raw=JSON.stringify({id,livemode:false,type,data:{object:{id:type==='charge.refunded'?'ch_fixture':'sub_fcrfixture',customer:'cus_fcrfixture',...(type.startsWith('invoice.')?{subscription:'sub_fcrfixture'}:{})}}});const t=Math.floor(Date.now()/1000),sig=createHmac('sha256',WEBHOOK_SECRET).update(t+'.'+raw).digest('hex');return worker.fetch(new Request('https://billing.example/webhook',{method:'POST',headers:{'stripe-signature':'t='+t+',v1='+sig},body:raw}),env);};
  const offer=()=>worker.fetch(new Request('https://billing.example/offer?product=fcr',{headers:{authorization:'Bearer fixture'}}),env);
  const bridge=()=>worker.fetch(new Request('https://billing.example/entitlements/fcr',{method:'POST',headers:{authorization:'Bearer '+'k'.repeat(48),'content-type':'application/json'},body:JSON.stringify({issuer,userId:subject.split('#')[1]})}),env);
  return {...h,calls,checkout,evt,offer,bridge,paid:()=>{paid=true;},renew:()=>{renew=true;},reusePayment:()=>{reusePayment=true;},reuseInvoice:()=>{reuseInvoice=true;},missing:()=>{receiptMissing=true;},end,nextEnd};
}
test('standard FCR sandbox is default-off; no $1 or live bridge activation, explicit consent required',async()=>{
  const disabled=fixture({enabled:false});assert.equal((await disabled.checkout()).status,503);assert.equal(disabled.calls.length,0);
  const f=fixture();assert.equal((await f.offer()).status,200);assert.deepEqual(await (await f.offer()).json(),{product:'fcr',billingMode:'test',recurringAmountMinor:1500,currency:'usd',interval:'month',termsUrl:terms,taxAddedAtCheckout:true,totalKnown:false,renewalConsentRequired:true,providerAvailabilityVerified:false});
  assert.equal((await f.checkout({...consent,acceptsTaxAdded:false})).status,409);assert.equal(f.calls.length,0);
  assert.equal((await f.checkout(consent,'/site-sandbox/checkout')).status,503);
  assert.equal((await f.bridge()).status,503);
});
test('synthetic standard $15 checkout never grants access from active subscription status alone',async()=>{
  const f=fixture();assert.equal((await f.checkout()).status,200);
  assert.deepEqual(await f.billing.readEntitlements(),[]);
  assert.equal((await f.evt()).status,200);assert.deepEqual(await f.billing.readEntitlements(),[]);
  f.paid();assert.equal((await f.evt()).status,200);assert.deepEqual(await f.billing.readEntitlements(),[{product:'fcr',entitlements:[entitlement],until:f.end}]);
  const proof=await f.state.storage.get('standardVerified:sub_fcrfixture');assert.equal(proof.paymentIntentId,'pi_first');assert.equal(proof.paidUntil,f.end);assert.equal(proof.stripeLivemode,false);assert.equal(proof.stripeProductId,product);assert.equal(proof.amountPaid,1590);assert.equal(proof.subtotalPaid,1500);assert.equal(proof.taxPaid,90);
  f.renew();f.missing();await f.evt();assert.equal((await f.billing.readEntitlements())[0].until,f.end);
  const renewal=fixture();await renewal.checkout();renewal.paid();await renewal.evt();renewal.renew();await renewal.evt();assert.equal((await renewal.billing.readEntitlements())[0].until,renewal.nextEnd);
  assert.equal((await f.bridge()).status,503);
});
test('standard FCR sandbox rejects missing consent, wrong invoice/intent, account/mode drift and legacy active-only row',async()=>{
  for(const opts of [{invoicePatch:{status:'open'}},{invoicePatch:{amount_paid:0}},{invoicePatch:{amount_paid:1500}},{invoicePatch:{currency:'eur'}},{invoicePatch:{paid_out_of_band:true}},{intentPatch:{status:'processing'}},{intentPatch:{currency:'eur'}},{subscriptionPatch:{livemode:true}},{subscriptionPatch:{items:{has_more:false,data:[{quantity:1,price:{id:plan.priceId,product:'prod_wrong'}}]}}}]){
    const f=fixture(opts);assert.equal((await f.checkout()).status,200);f.paid();await f.evt();assert.deepEqual(await f.billing.readEntitlements(),[]);
  }
  const wrongPrice=fixture({pricePatch:{id:'price_wrong'}});assert.equal((await wrongPrice.checkout()).status,503);assert.ok(!wrongPrice.calls.includes('/v1/checkout/sessions'));
  const f=fixture();f.paid();await f.evt();assert.deepEqual(await f.billing.readEntitlements(),[]);
  await f.state.storage.put('subscription:sub_fcrfixture',{product:'fcr',priceId:plan.priceId,active:true,until:f.end});
  assert.deepEqual(await f.billing.readEntitlements(),[]);
  const g=fixture();await g.checkout();g.paid();await g.evt();assert.equal((await g.billing.readEntitlements()).length,1);
  const stored=await g.state.storage.get('standardVerified:sub_fcrfixture');await g.state.storage.put('standardVerified:sub_fcrfixture',{...stored,amountPaid:1});assert.deepEqual(await g.billing.readEntitlements(),[]);await g.state.storage.put('standardVerified:sub_fcrfixture',stored);
  g.env.TEST_STRIPE_CONFIG=JSON.stringify({approved:true,accountId:account,verificationReceipt:'different product fixture',products:{fcr:'prod_otherfixture'}});
  assert.deepEqual(await g.billing.readEntitlements(),[]);
});

test('standard sandbox paid receipt stays scoped, replay-safe, and refund-suspended',async()=>{
  const wrong=fixture({accountPatch:{id:'acct_other'}});assert.equal((await wrong.checkout()).status,503);assert.ok(!wrong.calls.includes('/v1/checkout/sessions'));
  const failed=fixture();await failed.checkout();assert.equal((await failed.evt('invoice.payment_failed')).status,200);assert.deepEqual(await failed.billing.readEntitlements(),[]);
  const f=fixture();await f.checkout();f.paid();
  assert.equal((await f.evt('invoice.paid','evt_replay_test')).status,200);
  const receipt=await f.state.storage.get('standardVerified:sub_fcrfixture');assert.equal(receipt.amountPaid,1590);
  assert.equal((await f.evt('invoice.paid','evt_replay_test')).status,200);
  assert.deepEqual(await f.state.storage.get('standardVerified:sub_fcrfixture'),receipt);
  assert.equal((await f.evt('charge.refunded')).status,200);assert.deepEqual(await f.billing.readEntitlements(),[]);
  const live=fixture();live.env.STRIPE_LIVE='true';assert.equal((await live.checkout()).status,503);assert.equal(live.calls.length,0);
});
test('independent: paid receipt copied under another subscription key must not grant',async()=>{
 const f=fixture();await f.checkout();f.paid();await f.evt();
 const proof=await f.state.storage.get('standardVerified:sub_fcrfixture');
 const row=await f.state.storage.get('subscription:sub_fcrfixture');
 await f.state.storage.put('subscription:sub_fcrfixture',{...row,active:false});
 await f.state.storage.put('subscription:sub_other',{...row,active:true});
 await f.state.storage.put('standardVerified:sub_other',proof);
 assert.deepEqual(await f.billing.readEntitlements(),[]);
});
test('independent: malformed consent capture time must not grant',async()=>{
 const f=fixture();await f.checkout();
 const receipt=await f.state.storage.get('standardConsent:fcr');
 await f.state.storage.put('standardConsent:fcr',{...receipt,capturedAt:null});
 f.paid();await f.evt();assert.deepEqual(await f.billing.readEntitlements(),[]);
});

test('immutable first paid receipt and disjoint renewal invoice/payment claims',async()=>{
  for(const reuse of ['reuseInvoice','reusePayment']){
    const f=fixture();await f.checkout();f.paid();await f.evt();
    const first=await f.state.storage.get('standardFirst:sub_fcrfixture');
    assert.equal(first.subscription,'sub_fcrfixture');assert.equal(first.consentSession,'cs_test_fcrstandard');
    f.renew();f[reuse]();await f.evt();
    assert.equal((await f.billing.readEntitlements())[0].until,f.end);
    assert.deepEqual(await f.state.storage.get('standardFirst:sub_fcrfixture'),first);
  }
  const f=fixture();await f.checkout();f.paid();await f.evt();
  const first=await f.state.storage.get('standardFirst:sub_fcrfixture');
  f.renew();await f.evt();const latest=await f.state.storage.get('standardVerified:sub_fcrfixture');
  assert.equal(latest.periodStart,first.paidUntil);assert.equal(latest.consentDigest,first.consentDigest);
  await f.evt();assert.deepEqual(await f.state.storage.get('standardVerified:sub_fcrfixture'),latest);
  assert.deepEqual(await f.state.storage.get('standardFirst:sub_fcrfixture'),first);
  await f.state.storage.put('standardPayment:pi_renew',{subscription:'sub_other'});
  assert.deepEqual(await f.billing.readEntitlements(),[]);
});
test('consent content/time and immutable session and first receipt anchors fail closed',async()=>{
  for(const patch of [{capturedAt:null},{capturedAt:Date.now()+86400000},{acceptance:{...consent,acceptsTerms:false}},{consentDigest:'a'.repeat(64)}]){
    const f=fixture();await f.checkout();const stored=await f.state.storage.get('standardConsent:fcr');
    await f.state.storage.put('standardConsent:fcr',{...stored,...patch});f.paid();await f.evt();
    assert.deepEqual(await f.billing.readEntitlements(),[]);
  }
  const f=fixture();await f.checkout();f.paid();await f.evt();
  const stored=await f.state.storage.get('standardConsentSession:cs_test_fcrstandard');
  await f.state.storage.put('standardConsentSession:cs_test_fcrstandard',{...stored,capturedAt:null});
  assert.deepEqual(await f.billing.readEntitlements(),[]);
});

test('standard sandbox receipts and explicit consent cannot be promoted to live by mode drift',async()=>{
  const f=fixture();await f.checkout();f.paid();await f.evt();
  assert.equal((await f.billing.readEntitlements()).length,1);
  f.env.STRIPE_LIVE='true';
  assert.deepEqual(await f.billing.readEntitlements(),[]);
  f.env.FCR_STANDARD_SANDBOX_ENABLED='false';
  assert.deepEqual(await f.billing.readEntitlements(),[]);
  // An accepted sandbox consent must never fall through to legacy live checkout.
  f.env.STRIPE_SECRET_KEY='sk_live_SYNTHETIC_FIXTURE';
  const before=f.calls.length;
  const refused=await f.billing.fetch(new Request('https://billing-internal.invalid/checkout',{method:'POST',body:JSON.stringify({subject,product:'fcr',standardConsent:consent})}));
  assert.equal(refused.status,503);
  assert.equal((await refused.json()).error,'fcr_standard_sandbox_unavailable');
  assert.equal(f.calls.length,before);
});

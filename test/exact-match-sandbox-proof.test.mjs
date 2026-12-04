import test from 'node:test';
import assert from 'node:assert/strict';
import {verifySandboxInvoices} from '../scripts/verify-exact-match-sandbox-invoices.mjs';
import {STRIPE_MERCHANTS} from '../src/merchant-routes.mjs';

const input={key:['rk','test','fixture'].join('_'),apiVersion:'2025-06-30.basil',
  subscriptionId:'sub_fixture',firstInvoiceId:'in_first',renewalInvoiceId:'in_renew',
  priceId:'price_isolated',productId:'prod_isolated'};

function fixture(){
  const invoice=(name,section,amount,start,end)=>({id:name,livemode:false,customer:'cus_fixture',
    parent:{subscription_details:{subscription:'sub_fixture'}},currency:'usd',
    status:'paid',billing_reason:'subscription_'+section,total:amount,amount_paid:amount,amount_remaining:0,
    automatic_tax:{enabled:true,status:'complete'},
    lines:{has_more:false,data:[{quantity:1,pricing:{price_details:{price:'price_isolated'}},period:{start,end}}]}});
  return {
    '/v1/account':{id:STRIPE_MERCHANTS.jussco.accountId},
    '/v1/subscriptions/sub_fixture':{id:'sub_fixture',livemode:false,customer:'cus_fixture',test_clock:'clock_fixture',
      metadata:{jusspay_product:'exact_match',jusspay_intro:'usd_100_first_month_v1'},
      items:{has_more:false,data:[{quantity:1,price:{id:'price_isolated'}}]}},
    '/v1/prices/price_isolated':{id:'price_isolated',livemode:false,product:'prod_isolated',
      unit_amount:1900,currency:'usd',tax_behavior:'inclusive',recurring:{interval:'month',interval_count:1,usage_type:'licensed'}},
    '/v1/invoices/in_first':invoice('in_first','create',100,1,3),
    '/v1/invoices/in_renew':invoice('in_renew','cycle',1900,3,5),
    '/v1/customers/cus_fixture':{id:'cus_fixture',livemode:false,test_clock:'clock_fixture'},
    '/v1/test_helpers/test_clocks/clock_fixture':{id:'clock_fixture',livemode:false,status:'ready',frozen_time:4}
  };
}
function provider(db,calls=[]){
  return async (url,options)=>{
    const u=new URL(url);
    assert.equal(u.origin,'https://api.stripe.com');
    assert.equal(options.method,'GET');
    assert.equal(options.redirect,'error');
    assert.equal(options.headers.authorization,'Bearer '+input.key);
    calls.push(u.pathname);
    return Object.hasOwn(db,u.pathname)?Response.json(db[u.pathname]):new Response(null,{status:404});
  };
}
test('only read calls and only minimized, non-authorizing sandbox evidence',async()=>{
  const calls=[];
  const proof=await verifySandboxInvoices(input,provider(fixture(),calls));
  assert.equal(calls.length,7);
  assert.equal(proof.providerInvoicePairVerified,true);
  assert.equal(proof.runtimeEntitlementVerified,false);
  assert.equal(proof.checkoutJourneyVerified,false);
  assert.equal(proof.liveChargingVerified,false);
  assert.equal(proof.authorizationGranted,false);
  assert.match(proof.fingerprint,/^[a-f0-9]{64}$/);
  assert.doesNotMatch(JSON.stringify(proof),/cus_fixture|in_first|rk_test/);
});
test('no network reads from live key, bad IDs, or duplicate invoice IDs',async()=>{
  for(const args of [{key:['sk','live','fixture'].join('_')},{subscriptionId:'sub_x?expand[]=x'},{renewalInvoiceId:'in_first'}]){
    const calls=[];
    await assert.rejects(verifySandboxInvoices({...input,...args},provider(fixture(),calls)),/test_key_required|invalid_proof_inputs/);
    assert.deepEqual(calls,[]);
  }
});
test('cross-merchant account stops before any invoice or customer read',async()=>{
  const db=fixture(),calls=[];
  db['/v1/account'].id='acct_other';
  await assert.rejects(verifySandboxInvoices(input,provider(db,calls)),/wrong_stripe_merchant/);
  assert.deepEqual(calls,['/v1/account']);
});
test('rejects wrong product, unpaid or partial renewal, mismatched clock, nonconsecutive periods',async()=>{
  for(const [change,why] of [
    [d=>{d['/v1/prices/price_isolated'].product='prod_other';},/wrong_sandbox_price/],
    [d=>{d['/v1/invoices/in_renew'].amount_paid=1899;},/unverified_renewal_invoice/],
    [d=>{d['/v1/invoices/in_renew'].status='open';},/unverified_renewal_invoice/],
    [d=>{d['/v1/invoices/in_first'].total=99;},/unverified_initial_invoice/],
    [d=>{d['/v1/invoices/in_renew'].lines.data[0].period.start=4;},/nonconsecutive_periods/],
    [d=>{d['/v1/test_helpers/test_clocks/clock_fixture'].status='advancing';},/wrong_test_clock/],
    [d=>{d['/v1/customers/cus_fixture'].test_clock='clock_other';},/wrong_test_clock/],
  ]){
    const db=fixture();
    change(db);
    await assert.rejects(verifySandboxInvoices(input,provider(db)),why);
  }
});

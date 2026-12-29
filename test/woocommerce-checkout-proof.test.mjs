import test from 'node:test';
import assert from 'node:assert/strict';
import {BillingAccount} from '../src/worker.mjs';
import {memoryStorage} from './harness.mjs';

const subject='woo:jussco-store:customer_fixture';
const product='chief';
const sessionId='cs_test_woo_fixture';
const subscriptionId='sub_woo_fixture';
const customerId='cus_woo_fixture';
const priceId='price_woofixture';
const invoiceId='in_woo_fixture';
const until=Math.floor(Date.now()/1000)+3600;
const plan={
  approved:true,
  priceId,
  unitAmount:2900,
  currency:'usd',
  interval:'month',
  termsUrl:'https://merchant.example/terms',
  entitlements:['chief.personal'],
  intro:{
    approved:true,
    firstInvoiceAmountMinor:100,
    couponId:'coupon_woo_fixture',
    renewalConsentRequired:true,
    tax:{behavior:'inclusive',productCode:'txcd_10105001'}
  }
};

function fixture(overrides={}){
  const product=overrides.product??'chief';
  const sessionId=overrides.live?'cs_live_woo_fixture':'cs_test_woo_fixture';
  const storage=memoryStorage();
  const state={storage,blockConcurrencyWhile:fn=>fn()};
  const calls=[];
  const env={
    APPROVED_PLANS:JSON.stringify({[product]:{...plan,entitlements:[product+'.personal'],priceId:overrides.catalogPriceId??plan.priceId}}),
    STRIPE_LIVE:overrides.live?'true':'false',
    STRIPE_SECRET_KEY:overrides.live?'sk_live_FIXTURE':'sk_test_FIXTURE',
    STRIPE_API_VERSION:'test-only',
    STRIPE_FETCH:async url=>{
      const path=new URL(url).pathname;
      calls.push(path);
      if(path===`/v1/checkout/sessions/${sessionId}`)return Response.json({
        id:sessionId,
        customer:customerId,
        status:overrides.sessionStatus??'complete',
        payment_status:overrides.paymentStatus??'paid',
        mode:'subscription',
        livemode:Boolean(overrides.live),
        amount_total:100,
        client_reference_id:subject,
        metadata:{jusspay_product:product},
        automatic_tax:{enabled:true,status:'complete'},
        billing_address_collection:'required',
        subscription:subscriptionId
      });
      if(path===`/v1/subscriptions/${subscriptionId}`)return Response.json({
        id:subscriptionId,
        customer:customerId,
        status:'active',
        latest_invoice:invoiceId,
        automatic_tax:{enabled:true},
        metadata:{jusspay_subject:subject,jusspay_product:product,jusspay_intro:'usd_100_first_month_v1'},
        items:{data:[{quantity:1,price:{id:priceId},current_period_end:until}]}
      });
      if(path===`/v1/invoices/${invoiceId}`)return Response.json({
        id:invoiceId,
        customer:customerId,
        subscription:subscriptionId,
        livemode:Boolean(overrides.live),
        status:'paid',
        billing_reason:'subscription_create',
        currency:'usd',
        total:100,
        amount_paid:100,
        amount_remaining:0,
        automatic_tax:{enabled:true,status:'complete'},
        lines:{has_more:false,data:[{quantity:1,price:{id:priceId},period:{end:until}}]}
      });
      throw new Error('unexpected provider path '+path);
    }
  };
  const billing=new BillingAccount(state,env);
  const seed=async()=>{
    await storage.put('subject',subject);
    await storage.put('customer',customerId);
    await storage.put(`checkout:${product}`,{id:sessionId,key:'checkout-key',fingerprint:'fixture',createdAt:Date.now()});
  };
  const prove=async(id=sessionId)=>billing.fetch(new Request('https://billing.internal/checkout-proof',{
    method:'POST',
    headers:{'content-type':'application/json'},
    body:JSON.stringify({subject,product,checkoutSessionId:id})
  }));
  return {storage,calls,seed,prove};
}

test('exact Woo checkout proof verifies the exact paid Stripe session and subscription',async()=>{
  const f=fixture();
  await f.seed();
  const response=await f.prove();
  const diagnostic=await response.clone().text();
  assert.equal(response.status,200,diagnostic);
  const body=await response.json();
  assert.equal(body.product,product);
  assert.equal(body.checkoutSessionId,sessionId);
  assert.equal(body.status,'active');
  assert.deepEqual(body.entitlements,['chief.personal']);
  assert.equal(body.until,until);
  assert.deepEqual(f.calls,[
    `/v1/checkout/sessions/${sessionId}`,
    `/v1/subscriptions/${subscriptionId}`,
    `/v1/invoices/${invoiceId}`
  ]);
  const row=await f.storage.get(`subscription:${subscriptionId}`);
  assert.equal(row.active,true);
  assert.equal(row.product,product);
});

test('a different checkout session cannot borrow another session receipt',async()=>{
  const f=fixture();
  await f.seed();
  const response=await f.prove('cs_test_other');
  const diagnostic=await response.clone().text();
  assert.equal(response.status,403,diagnostic);
  assert.equal((await response.json()).error,'checkout_session_mismatch');
  assert.deepEqual(f.calls,[]);
});

test('completed but unpaid checkout remains processing and never writes entitlement',async()=>{
  const f=fixture({paymentStatus:'unpaid'});
  await f.seed();
  const response=await f.prove();
  const diagnostic=await response.clone().text();
  assert.equal(response.status,200,diagnostic);
  assert.deepEqual(await response.json(),{
    product,
    checkoutSessionId:sessionId,
    status:'processing',
    entitlements:[],
    until:0
  });
  assert.deepEqual(f.calls,[`/v1/checkout/sessions/${sessionId}`]);
  assert.equal(await f.storage.get(`subscription:${subscriptionId}`),undefined);
});

test('malformed catalog price ID fails closed before any provider call',async()=>{
  const f=fixture({catalogPriceId:'price_woo_fixture'});
  await f.seed();
  const response=await f.prove();
  assert.equal(response.status,503);
  assert.equal((await response.json()).error,'unapproved_catalog');
  assert.deepEqual(f.calls,[]);
  assert.equal(await f.storage.get(`subscription:${subscriptionId}`),undefined);
});

test('suspended billing accounts cannot request Woo checkout proof',async()=>{
  const f=fixture();
  await f.seed();
  await f.storage.put('suspended',{reason:'charge.refunded',event:'evt_test_hold'});
  const response=await f.prove();
  assert.equal(response.status,409);
  assert.equal((await response.json()).error,'billing_account_suspended');
  assert.deepEqual(f.calls,[]);
  assert.equal(await f.storage.get(`subscription:${subscriptionId}`),undefined);
});

test('legacy live FCR checkout proof never exposes paid access even after reconciliation',async()=>{
  const f=fixture({product:'fcr',live:true});
  await f.seed();
  const response=await f.prove();
  assert.equal(response.status,200);
  assert.deepEqual(await response.json(),{
    product:'fcr',checkoutSessionId:'cs_live_woo_fixture',status:'processing',entitlements:[],until:0
  });
  // Keep the provider subscription ledger for reconciliation and duplicate billing.
  assert.equal((await f.storage.get(`subscription:${subscriptionId}`)).active,true);
});

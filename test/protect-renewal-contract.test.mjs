import test from 'node:test';
import assert from 'node:assert/strict';
import { plans } from '../src/worker.mjs';

const amounts = {protect_one:499,protect_two:1900,protect_one_business:999,protect_two_business:2900};
const approved = amount => ({
  approved:true,priceId:'price_protectfixture',unitAmount:amount,currency:'usd',
  interval:'month',termsUrl:'https://merchant.example/terms',entitlements:['protect.fixture'],
  intro:{approved:true,firstInvoiceAmountMinor:100,couponId:'coupon_fixture',
    renewalConsentRequired:true,tax:{behavior:'inclusive',productCode:'txcd_10105001'}}
});
const parse = (key,plan) => plans({APPROVED_PLANS:JSON.stringify({[key]:plan})});

for (const [key,amount] of Object.entries(amounts)) {
  test(key+' accepts its exact approved renewal and $1 introduction',()=>{
    assert.deepEqual(parse(key,approved(amount))[key],approved(amount));
  });
  test(key+' rejects a different renewal amount, currency or interval',()=>{
    const base=approved(amount);
    for(const override of [{unitAmount:amount+1},{unitAmount:amount-1},{currency:'eur',intro:undefined},{interval:'year',intro:undefined}]){
      assert.throws(()=>parse(key,{...base,...override}),/invalid_protect_subscription/);
    }
  });
}

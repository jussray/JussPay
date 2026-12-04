import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {STRIPE_MERCHANTS} from '../src/merchant-routes.mjs';

const id=(value,prefix)=>typeof value==='string'&&new RegExp('^'+prefix+'[A-Za-z0-9_]{1,90}$').test(value);
const ref=value=>typeof value==='string'?value:value?.id;
const minor={initial:100,renewal:1900};
const fail=code=>{throw new Error(code);};
const flow='exact_match';

function paidPeriod(invoice,expected,customer,sub,price,kind){
  const line=invoice?.lines?.data?.[0];
  const subscription=ref(invoice?.parent?.subscription_details?.subscription)||ref(invoice?.subscription);
  const amount=minor[kind];
  const billingReason=kind==='initial'?'subscription_create':'subscription_cycle';
  if(invoice?.id!==expected||invoice.livemode!==false||ref(invoice.customer)!==customer||
    subscription!==sub||invoice.currency!=='usd'||invoice.status!=='paid'||
    invoice.billing_reason!==billingReason||invoice.total!==amount||invoice.amount_paid!==amount||
    invoice.amount_remaining!==0||invoice.automatic_tax?.enabled!==true||invoice.automatic_tax.status!=='complete'||
    invoice.lines?.has_more!==false||invoice.lines?.data?.length!==1||line?.quantity!==1||
    (ref(line?.price)||ref(line?.pricing?.price_details?.price))!==price||
    !Number.isSafeInteger(line?.period?.start)||!Number.isSafeInteger(line?.period?.end)||
    line.period.start<=0||line.period.end<=line.period.start) fail('unverified_'+kind+'_invoice');
  return line.period;
}

export async function verifySandboxInvoices(input,fetchImpl=fetch){
  const {key,apiVersion,subscriptionId,firstInvoiceId,renewalInvoiceId,priceId,productId}=input;
  if(typeof key!=='string'||! /^(?:sk|rk)_test_[A-Za-z0-9_]+$/.test(key))fail('test_key_required');
  if(typeof apiVersion!=='string'||!/^\d{4}-\d{2}-\d{2}(?:\.[a-z]+)?$/.test(apiVersion)||
    !id(subscriptionId,'sub_')||!id(firstInvoiceId,'in_')||!id(renewalInvoiceId,'in_')||
    firstInvoiceId===renewalInvoiceId||!id(priceId,'price_')||!id(productId,'prod_'))fail('invalid_proof_inputs');
  async function get(path){
    const response=await fetchImpl('https://api.stripe.com/v1/'+path,{method:'GET',redirect:'error',
      headers:{authorization:'Bearer '+key,'Stripe-Version':apiVersion},signal:AbortSignal.timeout(8000)});
    if(!response.ok||response.redirected)fail('stripe_read_failed');
    return response.json();
  }
  const account=await get('account');
  if(account?.id!==STRIPE_MERCHANTS.jussco.accountId)fail('wrong_stripe_merchant');
  const [subscription,price,first,renewal]=await Promise.all([
    get('subscriptions/'+subscriptionId),get('prices/'+priceId),
    get('invoices/'+firstInvoiceId),get('invoices/'+renewalInvoiceId),
  ]);
  const customerId=ref(subscription?.customer), clockId=ref(subscription?.test_clock);
  const items=subscription?.items;
  if(subscription?.id!==subscriptionId||subscription.livemode!==false||!id(customerId,'cus_')||
    !id(clockId,'clock_')||subscription?.metadata?.jusspay_product!==flow||
    subscription?.metadata?.jusspay_intro!=='usd_100_first_month_v1'||
    items?.has_more!==false||items.data?.length!==1||items.data[0]?.quantity!==1||
    ref(items.data[0]?.price)!==priceId)fail('unverified_test_subscription');
  if(price?.id!==priceId||price.livemode!==false||ref(price.product)!==productId||
    price.unit_amount!==1900||price.currency!=='usd'||price.tax_behavior!=='inclusive'||
    price.recurring?.interval!=='month'||price.recurring?.interval_count!==1||
    price.recurring?.usage_type!=='licensed')fail('wrong_sandbox_price');
  const initialPeriod=paidPeriod(first,firstInvoiceId,customerId,subscriptionId,priceId,'initial');
  const renewalPeriod=paidPeriod(renewal,renewalInvoiceId,customerId,subscriptionId,priceId,'renewal');
  if(renewalPeriod.start!==initialPeriod.end)fail('nonconsecutive_periods');
  const [customer,clock]=await Promise.all([get('customers/'+customerId),get('test_helpers/test_clocks/'+clockId)]);
  if(customer?.id!==customerId||customer.livemode!==false||ref(customer.test_clock)!==clockId||
    clock?.id!==clockId||clock.livemode!==false||clock.status!=='ready'||
    !Number.isSafeInteger(clock.frozen_time)||clock.frozen_time<renewalPeriod.start)fail('wrong_test_clock');
  const fingerprint=createHash('sha256').update(JSON.stringify([
    account.id,subscriptionId,productId,priceId,firstInvoiceId,renewalInvoiceId,initialPeriod,renewalPeriod,
  ])).digest('hex');
  return {schema:'jusspay/exact-match-sandbox-invoices@v1',environment:'sandbox',
    providerInvoicePairVerified:true,initialPaidMinor:100,renewalPaidMinor:1900,currency:'usd',fingerprint,
    runtimeEntitlementVerified:false,checkoutJourneyVerified:false,liveChargingVerified:false,authorizationGranted:false};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const e=process.env;
  try{
    const result=await verifySandboxInvoices({key:e.EXACT_MATCH_STRIPE_TEST_READ_KEY,apiVersion:e.STRIPE_API_VERSION,
      subscriptionId:e.EXACT_MATCH_TEST_SUBSCRIPTION,firstInvoiceId:e.EXACT_MATCH_TEST_FIRST_INVOICE,
      renewalInvoiceId:e.EXACT_MATCH_TEST_RENEWAL_INVOICE,priceId:e.EXACT_MATCH_TEST_PRICE,productId:e.EXACT_MATCH_TEST_PRODUCT});
    console.log(JSON.stringify(result,null,2));
  }catch(error){
    const code=/^(?:test_key_required|invalid_proof_inputs|wrong_stripe_merchant|stripe_read_failed|unverified_(?:test_subscription|initial_invoice|renewal_invoice)|wrong_sandbox_price|nonconsecutive_periods|wrong_test_clock)$/.test(error?.message)?error.message:'provider_evidence_unavailable';
    console.error(JSON.stringify({providerInvoicePairVerified:false,error:code}));
    process.exitCode=1;
  }
}

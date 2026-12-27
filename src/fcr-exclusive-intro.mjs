// FCR-only approved $1 + applicable tax first month, $15 + tax renewal.
// No product/price/coupon IDs or live credentials are embedded here.
export const FCR_EXCLUSIVE_MARKER='usd_100_plus_tax_first_month_v1';
export const isFcrExclusive=(product,p)=>product==='fcr'&&p?.intro?.tax?.behavior==='exclusive';
export const FCR_STANDARD_SANDBOX_PRODUCT='prod_fcr_pro_sandbox_v1';
const minor=x=>Number.isSafeInteger(x)&&x>=0;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const issuerPattern=/^https:\/\/[a-z0-9-]+\.supabase\.co\/auth\/v1$/;
function approvedTerms(url,env){
  if(typeof url!=='string'||url!==env.FCR_INTRO_EXCLUSIVE_TERMS_URL)return false;
  try{const u=new URL(url);return u.protocol==='https:'&&!u.username&&!u.password&&!u.hash&&!u.port&&
    ['foundercontrolroom.org','www.foundercontrolroom.org','jussco.company','www.jussco.company'].includes(u.hostname)&&u.pathname!=='/';}catch{return false;}
}
export function validFcrExclusivePlan(product,p,env){
  return isFcrExclusive(product,p)&&p.unitAmount===1500&&p.currency==='usd'&&p.interval==='month'&&
    p.intro?.approved===true&&p.intro.firstInvoiceAmountMinor===100&&
    p.intro.renewalConsentRequired===true&&/^txcd_[0-9]{8}$/.test(p.intro.tax.productCode||'')&&
    p.intro.tax.productCode===env.FCR_INTRO_EXCLUSIVE_TAX_CODE&&
    /^fcr\.[a-z0-9_.-]{1,95}$/.test(env.FCR_ENTITLEMENT_CODE||'')&&
    p.entitlements?.length===1&&p.entitlements[0]===env.FCR_ENTITLEMENT_CODE&&approvedTerms(p.termsUrl,env);
}
export function validFcrSubject(subject,env){
  const issuer=env.FCR_ENTITLEMENT_ISSUER;
  return issuerPattern.test(issuer||'')&&typeof subject==='string'&&subject.startsWith(issuer+'#')&&uuid.test(subject.slice(issuer.length+1));
}
// Read-only control-plane metadata can validate the plan and mode, but cannot
// establish the secret value, provider account, or active tax registration.
export function fcrExclusiveMetadataEnabled(product,p,env){
  if(!validFcrExclusivePlan(product,p,env)||env.FCR_INTRO_EXCLUSIVE_ENABLED!=='true'||
     !issuerPattern.test(env.FCR_ENTITLEMENT_ISSUER||'')||!/^taxreg_[A-Za-z0-9]+$/.test(env.FCR_INTRO_EXCLUSIVE_TAX_REGISTRATION_ID||''))return false;
  if(env.STRIPE_LIVE==='true')return env.FCR_INTRO_EXCLUSIVE_MODE==='live'&&env.FCR_ENTITLEMENT_BRIDGE_ENABLED==='true';
  return env.STRIPE_LIVE==='false'&&env.FCR_INTRO_EXCLUSIVE_MODE==='test';
}
export function fcrExclusiveCheckoutEnabled(product,p,env){
  if(!fcrExclusiveMetadataEnabled(product,p,env))return false;
  if(env.STRIPE_LIVE==='true')return /^(sk|rk)_live_/.test(env.STRIPE_SECRET_KEY||'')&&
    /^[A-Za-z0-9_-]{43,128}$/.test(env.FCR_ENTITLEMENT_BRIDGE_KEY||'');
  return /^(sk|rk)_test_/.test(env.STRIPE_SECRET_KEY||'');
}
// The owner-approved PA state-sales-tax registration is a separate provider
// readiness gate, not a claim about the buyer's final taxable jurisdiction.
export function validFcrTaxRegistration(r,env,now=Math.floor(Date.now()/1000)){
  return r?.id===env.FCR_INTRO_EXCLUSIVE_TAX_REGISTRATION_ID&&r.object==='tax.registration'&&
    r.status==='active'&&r.livemode===(env.STRIPE_LIVE==='true')&&r.country==='US'&&
    r.country_options?.us?.state==='PA'&&r.country_options.us.type==='state_sales_tax'&&
    Number.isSafeInteger(r.active_from)&&r.active_from<=now&&
    (r.expires_at===null||Number.isSafeInteger(r.expires_at)&&r.expires_at>now);
}
export function fcrExclusiveOffer(p,env){
  return {billingMode:env.STRIPE_LIVE==='true'?'live':'test',firstInvoiceSubtotalMinor:100,
    renewalSubtotalMinor:p.unitAmount,currency:'usd',interval:'month',termsUrl:p.termsUrl,
    taxBehavior:'exclusive',taxAddedAtCheckout:true,totalKnown:false,providerAvailabilityVerified:false};
}
export function validFcrExclusiveConsent(value,p){
  const fields=['acceptsTerms','acceptsAutomaticRenewal','firstInvoiceSubtotalMinor','renewalSubtotalMinor','interval','termsUrl','taxBehavior','acceptsTaxAdded'];
  return value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===fields.length&&
    fields.every(k=>Object.hasOwn(value,k))&&value.acceptsTerms===true&&value.acceptsAutomaticRenewal===true&&
    value.firstInvoiceSubtotalMinor===100&&value.renewalSubtotalMinor===1500&&value.interval==='month'&&
    value.termsUrl===p.termsUrl&&value.taxBehavior==='exclusive'&&value.acceptsTaxAdded===true;
}
// These fields are derived only from the authenticated provider account and
// explicitly approved product mapping, never from customer request input.
export function validFcrProviderContext(c){
  return !!c&&/^acct_[A-Za-z0-9]+$/.test(c.stripeAccountId||'')&&
    (typeof c.stripeProductId==='string'&&(/^prod_[A-Za-z0-9]+$/.test(c.stripeProductId)||
      c.stripeLivemode===false&&c.stripeProductId===FCR_STANDARD_SANDBOX_PRODUCT))&&typeof c.stripeLivemode==='boolean';
}
export function fcrContextUnbound(r){
  return !!r&&['stripeAccountId','stripeProductId','stripeLivemode'].every(k=>!Object.hasOwn(r,k));
}
export function fcrContextMatches(r,c){
  return validFcrProviderContext(c)&&validFcrProviderContext(r)&&r.stripeAccountId===c.stripeAccountId&&
    r.stripeProductId===c.stripeProductId&&r.stripeLivemode===c.stripeLivemode;
}
export function fcrConsentReceipt(s,p,customer,subject,context){
  return {session:s.id,customer,subject,priceId:p.priceId,couponId:p.intro.couponId,...context,
    firstInvoiceSubtotalMinor:100,renewalSubtotalMinor:1500,currency:'usd',interval:'month',
    termsUrl:p.termsUrl,taxBehavior:'exclusive',taxCode:p.intro.tax.productCode,acceptsTaxAdded:true,capturedAt:Date.now()};
}
export function fcrConsentMatches(c,p,customer,subject,context,{allowLegacy=false}={}){
  return c&&(fcrContextMatches(c,context)||allowLegacy&&fcrContextUnbound(c))&&typeof c.session==='string'&&/^cs_(?:test|live)_[A-Za-z0-9_]+$/.test(c.session)&&
    c.customer===customer&&c.subject===subject&&c.priceId===p.priceId&&c.couponId===p.intro.couponId&&
    c.firstInvoiceSubtotalMinor===100&&c.renewalSubtotalMinor===1500&&c.currency==='usd'&&c.interval==='month'&&
    c.termsUrl===p.termsUrl&&c.taxBehavior==='exclusive'&&c.taxCode===p.intro.tax.productCode&&
    c.acceptsTaxAdded===true&&Number.isSafeInteger(c.capturedAt)&&c.capturedAt>=0&&c.capturedAt<=Date.now();
}
export function validFcrExclusiveCheckout(s,env,{paid=false}={}){
  const d=s?.total_details;
  if(!s||s.mode!=='subscription'||s.livemode!==(env.STRIPE_LIVE==='true')||s.currency!=='usd'||
    s.amount_subtotal!==1500||d?.amount_discount!==1400||d.amount_shipping!==0||
    !minor(d.amount_tax)||s.amount_total!==100+d.amount_tax||s.automatic_tax?.enabled!==true||
    s.billing_address_collection!=='required'||s.metadata?.jusspay_intro!==FCR_EXCLUSIVE_MARKER)return false;
  if(paid)return s.status==='complete'&&s.payment_status==='paid'&&s.automatic_tax.status==='complete';
  return s.status==='open'&&s.payment_status==='unpaid'&&['complete','requires_location_inputs'].includes(s.automatic_tax.status);
}
export function validFcrHostedDestination(s){
  if(typeof s?.id!=='string'||!/^cs_(?:test|live)_[A-Za-z0-9_]{1,256}$/.test(s.id)||
    typeof s.url!=='string'||/[\x00-\x20\x7f]/.test(s.url))return false;
  try{const u=new URL(s.url);
    return u.origin==='https://checkout.stripe.com'&&!u.username&&!u.password&&['c','g'].some(group=>{
      const path='/'+group+'/pay/'+s.id;
      return u.pathname===path&&s.url.split(/[?#]/,1)[0]==='https://checkout.stripe.com'+path;});}catch{return false;}
}
function discountId(v){return typeof v==='string'?v:v?.id;}
function couponId(discount){
  const source=discount?.source,legacy=discount?.coupon;
  const id=v=>typeof v==='string'?v:v?.id;
  if(source&&source.type!=='coupon'||source?.coupon&&legacy&&id(source.coupon)!==id(legacy))return null;
  if(legacy&&typeof legacy==='object'&&(legacy.amount_off!==1400||legacy.duration!=='once'||
      legacy.currency!=='usd'||legacy.percent_off!=null))return null;
  return id(source?.coupon??legacy);
}
function taxSum(rows,modern){
  if(!Array.isArray(rows))return null;
  let sum=0;for(const x of rows){
    if(!minor(x?.amount)||(modern?x.tax_behavior!=='exclusive':x.inclusive!==false))return null;
    sum+=x.amount;if(!minor(sum))return null;
  }return sum;
}
function taxBreakdown(modernRows,legacyRows){
  const modern=modernRows!=null?taxSum(modernRows,true):null;
  const legacy=legacyRows!=null?taxSum(legacyRows,false):null;
  if(modernRows!=null&&modern===null||legacyRows!=null&&legacy===null||
    modern!==null&&legacy!==null&&modern!==legacy)return null;
  return modern??legacy;
}
export function verifyFcrExclusiveInvoice(i,{invoiceId,customer,subscription,plan,productId,until,livemode,renewal=false,previousUntil=null,standardSandbox=false}){
  if(standardSandbox&&livemode!==false)return null;
  const tax=taxBreakdown(i?.total_taxes,i?.total_tax_amounts),net=renewal||standardSandbox?1500:100,discount=renewal||standardSandbox?0:1400;
  const sub=typeof i?.subscription==='string'?i.subscription:i?.parent?.subscription_details?.subscription;
  const lines=i?.lines?.data,line=Array.isArray(lines)&&lines.length===1?lines[0]:null;
  const price=line?.price?.id||line?.pricing?.price_details?.price;
  const product=line?.pricing?.price_details?.product??line?.price?.product;
  const lineTax=taxBreakdown(line?.taxes,line?.tax_amounts);
  const discounts=i?.total_discount_amounts,expanded=i?.discounts,lineDiscount=line?.discount_amounts;
  if(!i||i.id!==invoiceId||i.customer!==customer||sub!==subscription||i.livemode!==livemode||
    i.status!=='paid'||i.billing_reason!==(renewal?'subscription_cycle':'subscription_create')||i.currency!=='usd'||
    i.subtotal!==1500||i.subtotal_excluding_tax!==1500||i.total_excluding_tax!==net||
    tax===null||i.total!==net+tax||i.amount_due!==i.total||i.amount_paid!==i.total||i.amount_remaining!==0||
    i.starting_balance!==0||i.ending_balance!==0||i.pre_payment_credit_notes_amount!==0||i.post_payment_credit_notes_amount!==0||
    i.paid_out_of_band===true||i.collection_method!=='charge_automatically'||i.automatic_tax?.enabled!==true||i.automatic_tax.status!=='complete'||
    i.lines?.has_more!==false||!line||line.quantity!==1||line.currency!=='usd'||line.amount!==1500||
    price!==plan.priceId||(typeof product==='string'?product:product?.id)!==productId||lineTax!==tax||line.period?.end!==until||!Number.isSafeInteger(line.period?.start)||line.period.start>=until||
    renewal&&line.period.start!==previousUntil||!Array.isArray(expanded))return null;
  if(renewal||standardSandbox){
    if(discounts!==null&&(!Array.isArray(discounts)||discounts.length)||expanded.length||lineDiscount!==null&&(!Array.isArray(lineDiscount)||lineDiscount.length))return null;
  }else{
    if(!Array.isArray(discounts)||discounts.length!==1||discounts[0]?.amount!==discount||expanded.length!==1||
      !Array.isArray(lineDiscount)||lineDiscount.length!==1||lineDiscount[0]?.amount!==discount||
      discountId(lineDiscount[0].discount)!==discountId(expanded[0])||
      !/^di_[A-Za-z0-9_]+$/.test(discountId(expanded[0])||'')||
      discountId(discounts[0].discount)!==discountId(expanded[0])||couponId(expanded[0])!==plan.intro.couponId)return null;
  }
  return {subtotalMinor:1500,discountMinor:discount,taxMinor:tax,totalMinor:i.total};
}
export function fcrExclusiveReceiptMatches(r,p,customer,subject,context,{allowLegacy=false}={}){
  return r&&(fcrContextMatches(r,context)||allowLegacy&&fcrContextUnbound(r))&&r.customer===customer&&r.subject===subject&&r.priceId===p.priceId&&r.couponId===p.intro.couponId&&
    r.taxCode===p.intro.tax.productCode&&r.taxBehavior==='exclusive'&&r.termsUrl===p.termsUrl&&r.firstSubtotalPaid===100&&
    minor(r.firstTaxPaid)&&r.amountPaid===100+r.firstTaxPaid&&
    Number.isSafeInteger(r.paidUntil)&&r.paidUntil>0&&typeof r.consentSession==='string'&&/^pi_[A-Za-z0-9_]+$/.test(r.firstPaymentIntentId||'');
}


// Stripe's newer InvoicePayment object binds the invoice to the PaymentIntent.
// Legacy invoice versions expose payment_intent directly. A merely marked-paid
// invoice or an unlinked/manual/partial payment is not sufficient for FCR.
const intentId=v=>typeof v==='string'?v:v?.id;
export function fcrInvoicePaymentIntent(i,payments,livemode,total){
  if(i?.payment_intent!==undefined&&i.payment_intent!==null){
    const id=intentId(i.payment_intent);return /^pi_[A-Za-z0-9_]+$/.test(id||'')?id:null;
  }
  const list=payments?.data,record=Array.isArray(list)&&list.length===1?list[0]:null;
  if(payments?.has_more!==false||!record||record.object!=='invoice_payment'||
    !/^inpay_[A-Za-z0-9_]+$/.test(record.id||'')||record.invoice!==i.id||record.livemode!==livemode||
    record.status!=='paid'||record.currency!=='usd'||record.amount_paid!==total||record.amount_requested!==total||
    record.payment?.type!=='payment_intent')return null;
  const id=intentId(record.payment.payment_intent);return /^pi_[A-Za-z0-9_]+$/.test(id||'')?id:null;
}
export function validFcrPaymentIntent(p,{id,customer,livemode,total}){
  return p?.id===id&&p.customer===customer&&p.livemode===livemode&&p.currency==='usd'&&
    p.status==='succeeded'&&p.amount===total&&p.amount_received===total&&
    /^ch_[A-Za-z0-9_]+$/.test(intentId(p.latest_charge)||'');
}

// Standard FCR proof is source preparation for the isolated test merchant only.
// Existing live and introductory lanes are not activated by this contract.
export function validFcrStandardSandboxPlan(p,env){
  let mapping;try{mapping=JSON.parse(env.TEST_STRIPE_CONFIG||'null');}catch{return false;}
  return mapping?.approved===true&&mapping.products?.fcr===FCR_STANDARD_SANDBOX_PRODUCT&& env.STRIPE_LIVE==='false'&&env.FCR_STANDARD_SANDBOX_ENABLED==='true'&&
    /^(sk|rk)_test_/.test(env.STRIPE_SECRET_KEY||'')&&env.INTRODUCTORY_OFFERS_ENABLED!=='true'&&
    env.FCR_INTRO_EXCLUSIVE_ENABLED!=='true'&&p?.approved===true&&p.intro===undefined&&
    p.unitAmount===1500&&p.currency==='usd'&&p.interval==='month'&&
    /^fcr\.[a-z0-9_.-]{1,95}$/.test(env.FCR_ENTITLEMENT_CODE||'')&&p.entitlements?.length===1&&
    p.entitlements[0]===env.FCR_ENTITLEMENT_CODE&&issuerPattern.test(env.FCR_ENTITLEMENT_ISSUER||'')&&
    approvedTerms(p.termsUrl,{FCR_INTRO_EXCLUSIVE_TERMS_URL:env.FCR_STANDARD_SANDBOX_TERMS_URL});
}
export function validFcrStandardConsent(c,p){
  return !!c&&typeof c==='object'&&!Array.isArray(c)&&Object.keys(c).sort().join(',')===
    'acceptsAutomaticRenewal,acceptsTaxAdded,acceptsTerms,currency,interval,recurringSubtotalMinor,termsUrl'&&
    c.acceptsTerms===true&&c.acceptsAutomaticRenewal===true&&c.acceptsTaxAdded===true&&
    c.recurringSubtotalMinor===1500&&c.currency==='usd'&&c.interval==='month'&&c.termsUrl===p.termsUrl;
}
export function validFcrStandardCheckout(s,{paid=false}={}){
  const d=s?.total_details;
  return !!s&&s.mode==='subscription'&&s.livemode===false&&s.currency==='usd'&&s.amount_subtotal===1500&&
    d?.amount_discount===0&&d.amount_shipping===0&&minor(d.amount_tax)&&s.amount_total===1500+d.amount_tax&&
    s.automatic_tax?.enabled===true&&s.billing_address_collection==='required'&&s.metadata?.jusspay_intro===undefined&&
    (paid?s.status==='complete'&&s.payment_status==='paid'&&s.automatic_tax.status==='complete':
      s.status==='open'&&s.payment_status==='unpaid'&&['complete','requires_location_inputs'].includes(s.automatic_tax.status));
}
export function fcrStandardSandboxBinding(p,customer,subject,context){
  return {customer,subject,priceId:p.priceId,termsUrl:p.termsUrl,entitlement:p.entitlements[0],...context};
}
export function fcrStandardSandboxMatches(receipt,p,customer,subject,context){
  if(!receipt||!fcrContextMatches(receipt,context)||!customer||!subject)return false;
  const binding=fcrStandardSandboxBinding(p,customer,subject,context);
  return Object.entries(binding).every(([key,value])=>receipt[key]===value);
}
export function validFcrStandardConsentReceipt(r,p,customer,subject,context){
  return fcrStandardSandboxMatches(r,p,customer,subject,context)&&
    /^cs_test_[A-Za-z0-9_]+$/.test(r.session||'')&&
    Number.isSafeInteger(r.attemptCreatedAt)&&r.attemptCreatedAt>0&&
    Number.isSafeInteger(r.capturedAt)&&r.capturedAt>=r.attemptCreatedAt&&
    r.capturedAt-r.attemptCreatedAt<=23*60*60*1000&&r.capturedAt<=Date.now()&&
    validFcrStandardConsent(r.acceptance,p)&&/^[a-f0-9]{64}$/.test(r.consentDigest||'');
}
export function fcrStandardConsentDigestInput(r){
  return JSON.stringify(['fcr-standard-consent-v2',r.session,r.customer,r.subject,r.priceId,r.termsUrl,r.entitlement,
    r.stripeAccountId,r.stripeProductId,r.stripeLivemode,r.attemptCreatedAt,r.capturedAt,
    r.acceptance?.acceptsTerms,r.acceptance?.acceptsAutomaticRenewal,r.acceptance?.acceptsTaxAdded,
    r.acceptance?.recurringSubtotalMinor,r.acceptance?.currency,r.acceptance?.interval,r.acceptance?.termsUrl]);
}
export function validFcrStandardPaidReceipt(r,p,customer,subject,context,subscription){
  return fcrStandardSandboxMatches(r,p,customer,subject,context)&&
    /^sub_[A-Za-z0-9_]+$/.test(subscription||'')&&r.subscription===subscription&&
    /^cs_test_[A-Za-z0-9_]+$/.test(r.consentSession||'')&&/^[a-f0-9]{64}$/.test(r.consentDigest||'')&&
    Number.isSafeInteger(r.periodStart)&&r.periodStart>0&&
    typeof r.invoiceId==='string'&&/^in_[A-Za-z0-9_]+$/.test(r.invoiceId)&&
    typeof r.paymentIntentId==='string'&&/^pi_[A-Za-z0-9_]+$/.test(r.paymentIntentId)&&
    Number.isSafeInteger(r.paidUntil)&&r.paidUntil>r.periodStart&&r.subtotalPaid===1500&&minor(r.taxPaid)&&
    r.amountPaid===1500+r.taxPaid&&r.currency==='usd'&&r.interval==='month'&&r.taxBehavior==='exclusive';
}

import {FCR_EXCLUSIVE_MARKER,isFcrExclusive,validFcrExclusivePlan,validFcrSubject,fcrExclusiveCheckoutEnabled,validFcrTaxRegistration,fcrExclusiveOffer,validFcrExclusiveConsent,fcrConsentReceipt,fcrConsentMatches,validFcrExclusiveCheckout,validFcrHostedDestination,verifyFcrExclusiveInvoice,fcrExclusiveReceiptMatches,fcrInvoicePaymentIntent,validFcrPaymentIntent,validFcrProviderContext,fcrContextUnbound,FCR_STANDARD_SANDBOX_PRODUCT,validFcrStandardSandboxPlan,validFcrStandardConsent,validFcrStandardCheckout,fcrStandardSandboxBinding,validFcrStandardPaidReceipt,validFcrStandardConsentReceipt,fcrStandardConsentDigestInput} from './fcr-exclusive-intro.mjs';
import {createTestOrder,planEntitlement,orderStatus,checkoutTestSubscription,checkoutOneTimeOrder,orderWebhook,validatePurchase,testKey} from './subscriptions.mjs';
import {handleJbh,JbhOrderBook} from './jbh-orders.mjs';
import {handleTruthWeaverProof} from './truthweaver-proof.mjs';
import {handleTruthWeaverSandboxCheckout} from './truthweaver-sandbox-checkout.mjs';
import {merchantRoute, sandboxAccountConflicts, STRIPE_MERCHANTS} from './merchant-routes.mjs';
import {createWooCommerceBridge} from './woocommerce-bridge.mjs';
export {validatePurchase,JbhOrderBook};
const ACCOUNT = STRIPE_MERCHANTS.jussco.accountId;
const SITE_BILLING = Object.freeze({
  promptos: {prefix:'PROMPTOS_SITE_BILLING', origin:'https://promptos.foundercontrolroom.org', path:'/account', entitlement:'promptos.personal_prompts'},
  chief: {prefix:'CHIEF_SITE_BILLING', origin:'https://chief.jussco.chatgpt.site', path:'/app/billing'},
});
const EXACT_MATCH='exact_match';
const EXACT_MATCH_ENTITLEMENT='exact_match.membership';
const exactSandbox=env=>env.STRIPE_LIVE==='false'&&testKey(env)&&env.EXACT_MATCH_SANDBOX_ENABLED==='true';
export const PRODUCTS = Object.freeze({promptos:'PromptOS',chief:'Chief',thinktank:'Think Tank',sol:'SolContinuity',fcr:'Founder Control Room',exact_match:'Exact Match Engine',protect_one:'Juss Protect Me — Model One',protect_two:'Juss Protect Me 2 — Model Two',protect_one_business:'Juss Protect Me — Model One (Business)',protect_two_business:'Juss Protect Me 2 — Model Two (Business)',storyengine:'StoryEngine',medusa:'Medusa / Athena',gridproof:'GRIDPROOF',watertruth:'WaterTruth'});
export const PRODUCT_IDS=Object.freeze({promptos:'prod_VZSVPKfsqwNYrQ',chief:'prod_VZSVv3oRoIAd8k',thinktank:'prod_VZSV48t06PDhP6',sol:'prod_VZSVrCa3mDPDtl',fcr:'prod_VZSVoNjmYqE90K'});
// Protect live plans, prepared for the Juss & Co merchant account (ACCOUNT
// above) by the founder pricing decision of 2026-11-28: everyday
// (protect_one / protect_two) and business (protect_one_business /
// protect_two_business) tiers, mirroring the TEST_PLANS amounts in
// src/subscriptions.mjs. Preparation only, and fail-closed: no live Stripe
// products or prices exist for these keys yet, so they deliberately have no
// PRODUCT_IDS entry and no APPROVED_PLANS entry; /catalog lists them
// unavailable and /checkout refuses them with product_not_available. The
// gated publish step creates the live products/prices under ACCOUNT, records
// the product IDs in PRODUCT_IDS and catalog-receipt.json, and only then adds
// APPROVED_PLANS entries carrying exactly these amounts.
export const PROTECT_LIVE_PLANS=Object.freeze({
  protect_one:Object.freeze({unitAmount:499,currency:'usd',interval:'month'}),
  protect_two:Object.freeze({unitAmount:1900,currency:'usd',interval:'month'}),
  protect_one_business:Object.freeze({unitAmount:999,currency:'usd',interval:'month'}),
  protect_two_business:Object.freeze({unitAmount:2900,currency:'usd',interval:'month'})
});
export function stripeConfiguration(env){
  if(env.STRIPE_LIVE==='true')return {accountId:ACCOUNT,products:PRODUCT_IDS};
  let config;try{config=JSON.parse(env.TEST_STRIPE_CONFIG||'null');}catch{fail(503,'sandbox_mapping_required');}
  if(!config || config.approved!==true || !/^acct_[a-zA-Z0-9]+$/.test(config.accountId||'') || typeof config.verificationReceipt!=='string' || !config.verificationReceipt.length || !config.products || Object.entries(config.products).some(([key,id])=>!Object.hasOwn(PRODUCTS,key)||merchantRoute(key)?.lane!=='core'||!(typeof id==='string'&&(/^prod_[a-zA-Z0-9]+$/.test(id)||key==='fcr'&&id===FCR_STANDARD_SANDBOX_PRODUCT))))fail(503,'sandbox_mapping_required');
  const exact=config.products[EXACT_MATCH];
  if(exactSandbox(env)&&exact&&(
    Object.values(PRODUCT_IDS).includes(exact) ||
    Object.entries(config.products).some(([sku,id])=>sku!==EXACT_MATCH&&id===exact)
  ))fail(503,'exact_match_product_not_isolated');
  if(sandboxAccountConflicts('jussco',config.accountId,env))fail(503,'stripe_merchant_lane_conflict');
  return config;
}
function fcrBillingContext(env){
  const config=stripeConfiguration(env);
  if(!['true','false'].includes(env.STRIPE_LIVE)||
     !(env.STRIPE_LIVE==='true'?/^(sk|rk)_live_/:/^(sk|rk)_test_/).test(env.STRIPE_SECRET_KEY||''))
    fail(503,'fcr_provider_context_unverified');
  const context={stripeAccountId:config.accountId,stripeProductId:config.products.fcr,stripeLivemode:env.STRIPE_LIVE==='true'};
  if(!validFcrProviderContext(context))fail(503,'fcr_provider_context_unverified');
  return context;
}
const EVENTS = new Set(['checkout.session.completed','checkout.session.async_payment_succeeded','customer.subscription.created','customer.subscription.updated','customer.subscription.deleted','invoice.paid','invoice.payment_failed','charge.refunded','charge.dispute.created']);
export const json = (value,status=200) => new Response(JSON.stringify(value),{status,headers:{'content-type':'application/json','cache-control':'no-store','x-content-type-options':'nosniff','x-robots-tag':'noindex'}});
export const fail = (status,code) => { throw Object.assign(new Error(code),{status}); };
const enc = new TextEncoder();
export async function digest(value){return [...new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(value)))].map(x=>x.toString(16).padStart(2,'0')).join('');}
export async function verifySignature(raw,header,secret,now=Math.floor(Date.now()/1000)){
  if(!secret || !header) return false;
  const parts=header.split(',').map(x=>x.split('='));
  const timestamps=parts.filter(([k])=>k==='t');
  if(timestamps.length!==1 || !/^\d+$/.test(timestamps[0][1])) return false;
  const t=Number(timestamps[0][1]);
  if(Math.abs(now-t)>300) return false;
  const key=await crypto.subtle.importKey('raw',enc.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['verify']);
  for(const [k,v] of parts){
    if(k==='v1' && /^[0-9a-f]{64}$/.test(v) && await crypto.subtle.verify('HMAC',key,Uint8Array.from(v.match(/../g),h=>parseInt(h,16)),enc.encode(`${t}.${raw}`))) return true;
  }
  return false;
}
export function plans(env){
  let values;
  try{values=JSON.parse(env.APPROVED_PLANS || '{}');}catch{fail(503,'invalid_catalog');}
  if(!values || Array.isArray(values) || typeof values!=='object') fail(503,'invalid_catalog');
  if(!exactSandbox(env))delete values[EXACT_MATCH];
  for(const [product,p] of Object.entries(values)){
    if(!Object.hasOwn(PRODUCTS,product) || merchantRoute(product)?.lane!=='core' || p.approved!==true || !/^price_[a-zA-Z0-9]+$/.test(p.priceId || '') || !Array.isArray(p.entitlements) || !p.entitlements.length || p.entitlements.some(x=>typeof x!=='string'||!x.length||x.length>100) || !Number.isSafeInteger(p.unitAmount) || p.unitAmount<1 || !/^[a-z]{3}$/.test(p.currency || '') || !['month','year'].includes(p.interval) || typeof p.termsUrl!=='string' || !p.termsUrl.startsWith('https://')) fail(503,'unapproved_catalog');
    const protectPlan=Object.hasOwn(PROTECT_LIVE_PLANS,product)?PROTECT_LIVE_PLANS[product]:null;
    if(protectPlan&&(p.unitAmount!==protectPlan.unitAmount||p.currency!==protectPlan.currency||p.interval!==protectPlan.interval))fail(503,'invalid_protect_subscription');
    if(product===EXACT_MATCH&&(p.unitAmount!==1900||p.currency!=='usd'||p.interval!=='month'||
       p.entitlements.length!==1||p.entitlements[0]!==EXACT_MATCH_ENTITLEMENT||
       !p.intro?.tax))fail(503,'invalid_exact_match_subscription');
    if(p.intro!==undefined && (
      typeof p.intro!=='object' || p.intro===null || Array.isArray(p.intro) ||
      p.intro.approved!==true || p.intro.firstInvoiceAmountMinor!==100 ||
      p.currency!=='usd' || p.interval!=='month' || p.unitAmount<=100 ||
      !/^coupon_[A-Za-z0-9_]+$/.test(p.intro.couponId||'') ||
      p.intro.renewalConsentRequired!==true)) fail(503,'unapproved_intro_offer');
    if(p.intro?.tax!==undefined && (!p.intro.tax ||
      (p.intro.tax.behavior!=='inclusive'&&!validFcrExclusivePlan(product,p,env)) ||
      !/^txcd_[0-9]{8}$/.test(p.intro.tax.productCode||''))) fail(503,'unapproved_intro_tax');
  }
  return values;
}
// The new standard FCR proof is a separate test-only lane. Existing live
// eligibility is retained only with the sandbox flag absent or exactly false;
// no sandbox consent or paid ledger may be interpreted as live authority.
const fcrStandardSandboxPolicy=env=>env.STRIPE_LIVE!=='true'||
  (env.FCR_STANDARD_SANDBOX_ENABLED!==undefined&&env.FCR_STANDARD_SANDBOX_ENABLED!=='false');
// Live FCR access requires the provider-bound exclusive paid receipt.
const unverifiedLiveFcrPlan=(product,plan,env)=>product==='fcr'&&env.STRIPE_LIVE==='true'&&!isFcrExclusive(product,plan);
// Plan eligibility only; this does not prove provider or checkout readiness.
export function catalogOfferAvailable(product,plan,env){
  if(!plan || !Object.hasOwn(PRODUCTS,product) || (product===EXACT_MATCH&&(!exactSandbox(env)||env.EXACT_MATCH_SANDBOX_CHECKOUT_ENABLED!=='true')))return false;
  if(unverifiedLiveFcrPlan(product,plan,env))return false;
  if(!plan.intro)return product==='fcr'&&fcrStandardSandboxPolicy(env)?validFcrStandardSandboxPlan(plan,env):!requiresIntro(env)&&!(product==='fcr'&&env.FCR_INTRO_EXCLUSIVE_ENABLED==='true');
  return Boolean(plan.intro.tax&&(isFcrExclusive(product,plan)?fcrExclusiveCheckoutEnabled(product,plan,env):introEnabled(env)));
}
// The account-facing sandbox must never advertise a regular-price signup.
// Direct sandbox billing tests remain available only outside the site bridge.
export function siteSandboxOfferAvailable(product,plan,env){
  return Boolean(plan?.intro)&&!isFcrExclusive(product,plan)&&catalogOfferAvailable(product,plan,env);
}
function ready(env,webhook=false){stripeConfiguration(env);if(!env.STRIPE_SECRET_KEY || !env.STRIPE_WEBHOOK_SECRET || !env.STRIPE_API_VERSION || !env.BILLING || !['true','false'].includes(env.STRIPE_LIVE))fail(503,'billing_not_configured');if(!webhook&&(!env.AUTH || !env.APP_ORIGIN || !env.APP_ORIGIN.startsWith('https://') || new URL(env.APP_ORIGIN).origin!==env.APP_ORIGIN)) fail(503,'billing_not_configured');}
function validAutomaticTax(session){
  return session.automatic_tax?.enabled===true && session.billing_address_collection==='required' && session.automatic_tax.status!=='failed';
}
function introEnabled(env){
  return env.STRIPE_LIVE==='false'&&env.INTRODUCTORY_OFFERS_ENABLED==='true'&&testKey(env);
}
function requiresIntro(env){
  // Intro pricing is opt-in only; live standard plans must not inherit a $1 trial requirement.
  return introEnabled(env);
}
export function introOffer(plan,env){
  if(plan.intro?.tax?.behavior==='exclusive')return fcrExclusiveOffer(plan,env);
  return {billingMode:env.STRIPE_LIVE==='true'?'live':'test',firstInvoiceAmountMinor:100,renewalAmountMinor:plan.unitAmount,currency:'usd',interval:'month',termsUrl:plan.termsUrl,providerAvailabilityVerified:false};
}
// Both a newly created session and a reused open session must be a
// real Stripe-hosted destination before it is returned to the caller.
function validCheckoutDestination(session){
  if(typeof session?.id!=='string'||!/^cs_[A-Za-z0-9_]{1,256}$/.test(session.id)||
     typeof session.url!=='string'||!session.url.startsWith('https://checkout.stripe.com/')||
     /[\x00-\x20\x7f]/.test(session.url))return false;
  try{
    const url=new URL(session.url);
    return url.origin==='https://checkout.stripe.com'&&!url.username&&!url.password&&url.pathname!=='/';
  }catch{return false;}
}
function validIntroCheckout(session,env){
  return session.mode==='subscription' && session.livemode===(env.STRIPE_LIVE==='true') &&
    session.amount_total===100 && typeof session.url==='string' &&
    session.url.startsWith('https://checkout.stripe.com/') &&
    validAutomaticTax(session);
}
// The latest subscription period is not payment evidence. An Exact Match renewal
// can extend access only through its fully paid, same-subscription sandbox invoice.
function verifiedIntroRenewal(invoice,invoiceId,customerId,subscription,plan,until,livemode){
  const parent=typeof invoice.subscription==='string'?invoice.subscription:invoice.parent?.subscription_details?.subscription;
  const lines=invoice.lines?.data;
  const line=Array.isArray(lines)&&lines.length===1?lines[0]:null;
  const price=line?.price?.id||line?.pricing?.price_details?.price;
  return invoice.id===invoiceId&&invoice.customer===customerId&&parent===subscription&&
    invoice.livemode===livemode&&invoice.status==='paid'&&invoice.billing_reason==='subscription_cycle'&&
    invoice.currency==='usd'&&invoice.total===plan.unitAmount&&invoice.amount_paid===plan.unitAmount&&
    invoice.amount_remaining===0&&invoice.automatic_tax?.enabled===true&&invoice.automatic_tax.status==='complete'&&
    invoice.lines?.has_more===false&&line?.quantity===1&&price===plan.priceId&&line.period?.end===until;
}
export async function stripe(env,path,method='GET',data,key){
  const headers={'authorization':`Bearer ${env.STRIPE_SECRET_KEY}`,'Stripe-Version':env.STRIPE_API_VERSION};
  if(key) headers['Idempotency-Key']=key;
  if(data) headers['Content-Type']='application/x-www-form-urlencoded';
  const r=await (env.STRIPE_FETCH || fetch)(`https://api.stripe.com/v1/${path}`,{method,headers,body:data?new URLSearchParams(data):undefined,signal:AbortSignal.timeout(8000)});
  if(!r.ok) fail(502,'stripe_unavailable');
  return r.json();
}
async function account(env,forPurchase=false){const a=await stripe(env,'account');if(a.id!==stripeConfiguration(env).accountId)fail(503,'stripe_account_mismatch');if(forPurchase&&(!a.charges_enabled||!a.details_submitted))fail(503,'stripe_account_not_ready');if(forPurchase&&env.STRIPE_LIVE==='true'){const tax=await stripe(env,'tax/settings');if(tax?.livemode!==true||tax?.status!=='active')fail(503,'stripe_tax_not_ready');}}
async function identity(request,env){
  const token=request.headers.get('authorization');
  if(!token?.startsWith('Bearer ') || token.length>8192) fail(401,'authentication_required');
  // AUTH is a private Cloudflare service binding, never a caller-selected URL.
  const r=await env.AUTH.fetch(new Request('https://auth.internal/verify',{method:'POST',headers:{authorization:token,'content-type':'application/json'},body:JSON.stringify({audience:'jusspay'})}));
  if(!r.ok) fail(401,'authentication_required');
  const u=await r.json();
  if(typeof u.subject!=='string'||!u.subject.length||u.subject.length>200||u.subject.startsWith('sites:')||u.audience!=='jusspay'||!Number.isFinite(u.expiresAt)||u.expiresAt<=Date.now()/1000) fail(401,'invalid_identity');
  return u.subject;
}
export async function boundedText(request,limit){
  if(Number(request.headers.get('content-length')||0)>limit)fail(413,'payload_too_large');
  const reader=request.body?.getReader();if(!reader)return '';
  const chunks=[];let size=0;
  try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>limit){await reader.cancel();fail(413,'payload_too_large');}chunks.push(value);}}finally{reader.releaseLock();}
  const bytes=new Uint8Array(size);let offset=0;for(const c of chunks){bytes.set(c,offset);offset+=c.byteLength;}
  return new TextDecoder('utf-8',{fatal:true}).decode(bytes);
}
async function routeUser(env,subject,path,body){return env.BILLING.get(env.BILLING.idFromName(`${env.STRIPE_LIVE==='true'?'live':'test'}:${subject}`)).fetch(new Request(`https://billing.internal${path}`,{method:'POST',body:JSON.stringify({...body,subject})}));}
async function siteBillingRequest(request,env,product,operation){
  const site=SITE_BILLING[product];
  const key=env[site.prefix+'_KEY'];
  const supplied=request.headers.get('authorization')?.match(/^Bearer ([^\s]{32,256})$/)?.[1];
  if(!key||key.length<32||key.length>256||!supplied)fail(401,'authentication_required');
  const [expected,actual]=await Promise.all([digest(key),digest(supplied)]);
  let difference=0;for(let i=0;i<expected.length;i++)difference|=expected.charCodeAt(i)^actual.charCodeAt(i);
  if(difference)fail(401,'authentication_required');
  if(request.method!=='POST')fail(405,'method_not_allowed');
  const entitlement=site.entitlement || env[site.prefix+'_ENTITLEMENT'];
  if(env[site.prefix+'_ENABLED']!=='true'||env.STRIPE_LIVE!=='true'||
     env[site.prefix+'_ORIGIN']!==site.origin||
     (!site.entitlement&&!/^chief\.[a-z0-9_.-]{1,94}$/.test(entitlement||''))||
     Object.entries(SITE_BILLING).some(([name,other])=>name!==product&&env[other.prefix+'_KEY']===key))fail(503,'site_billing_unavailable');
  ready(env);
  const raw=await boundedText(request,4096);let input;
  try{input=JSON.parse(raw);}catch{fail(400,'invalid_json');}
  if(input?.product!==product||typeof input.subject!=='string'||! /^[A-Za-z0-9_:@.-]{1,180}$/.test(input.subject))fail(400,'invalid_site_account');
  const subject=`sites:${product}:${input.subject}`;
  if(operation==='membership'){
    const response=await routeUser(env,subject,'/entitlements',{});
    if(!response.ok)fail(503,'membership_unavailable');
    const ledger=await response.json().catch(()=>null);
    if(!Array.isArray(ledger?.entitlements))fail(503,'membership_unavailable');
    const now=Math.floor(Date.now()/1000);
    let paidThrough=0;
    for(const row of ledger.entitlements){
      if(row?.product!==product||!Array.isArray(row.entitlements)||!row.entitlements.includes(entitlement)||
         !Number.isSafeInteger(row.until)||row.until<=now||row.until>253402300799)continue;
      paidThrough=Math.max(paidThrough,row.until);
    }
    return json({subject:input.subject,product,mode:'live',status:paidThrough?'active':'inactive',
      ...(paidThrough?{paidThrough:new Date(paidThrough*1000).toISOString()}:{})});
  }
  if(env.PAYMENTS_ENABLED!=='true'||env.APPROVED_REFUND_POLICY!=='account_hold')fail(503,'checkout_unavailable');
  const plan=plans(env)[product];
  if(!catalogOfferAvailable(product,plan,env)||!plan.entitlements.includes(entitlement)||
     !Object.hasOwn(stripeConfiguration(env).products,product))fail(503,'checkout_unavailable');
  if(operation==='offer')return json({subject:input.subject,product,...(plan.intro?introOffer(plan,env):{
    billingMode:'live',recurringAmountMinor:plan.unitAmount,currency:plan.currency,
    interval:plan.interval,termsUrl:plan.termsUrl,providerAvailabilityVerified:false})});
  const response=await routeUser(env,subject,'/checkout',{product,
    ...(input.introConsent!==undefined?{introConsent:input.introConsent}:{}),returnAccountUrl:site.origin+site.path});
  if(!response.ok)return response;
  return json({...await response.json(),subject:input.subject,product});
}
// Dedicated read-only product bridge. This is a trusted server-to-server
// assertion, not a browser login, checkout, or substitute for issuer verification.
async function fcrEntitlementReadback(request,env){
  if(request.method!=='POST')fail(405,'method_not_allowed');
  if(new URL(request.url).search)fail(400,'invalid_request');
  const key=env.FCR_ENTITLEMENT_BRIDGE_KEY;
  const provided=request.headers.get('authorization')?.match(/^Bearer ([A-Za-z0-9_-]{43,128})$/)?.[1];
  const issuer=env.FCR_ENTITLEMENT_ISSUER;
  const entitlement=env.FCR_ENTITLEMENT_CODE;
  if(env.FCR_ENTITLEMENT_BRIDGE_ENABLED!=='true'||env.STRIPE_LIVE!=='true'||
     typeof key!=='string'||! /^[A-Za-z0-9_-]{43,128}$/.test(key)||
     typeof issuer!=='string'||! /^https:\/\/[a-z0-9-]+\.supabase\.co\/auth\/v1$/.test(issuer)||
     typeof entitlement!=='string'||! /^fcr\.[a-z0-9_.-]{1,95}$/.test(entitlement)||!env.BILLING)fail(503,'membership_unavailable');
  if(!provided)fail(401,'authentication_required');
  const encoder=new TextEncoder();
  const [a,b]=await Promise.all([key,provided].map(value=>crypto.subtle.digest('SHA-256',encoder.encode(value))));
  const first=new Uint8Array(a),second=new Uint8Array(b);let difference=0;
  for(let i=0;i<first.length;i++)difference|=first[i]^second[i];
  if(difference)fail(401,'authentication_required');
  let input;try{input=JSON.parse(await boundedText(request,1024));}catch(e){if(e.status)throw e;fail(400,'invalid_request');}
  if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).length!==2||
     input.issuer!==issuer||typeof input.userId!=='string'||
     ! /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(input.userId))fail(400,'invalid_identity');
  try{
    const response=await routeUser(env,issuer+'#'+input.userId,'/entitlements',{requireVerifiedFcr:true});
    if(!response.ok)fail(503,'membership_unavailable');
    const payload=await response.json();
    if(!Array.isArray(payload?.entitlements))fail(503,'membership_unavailable');
    const now=Math.floor(Date.now()/1000);
    const valid=payload.entitlements.filter(row=>row?.product==='fcr'&&Array.isArray(row.entitlements)&&
      row.entitlements.includes(entitlement)&&Number.isSafeInteger(row.until)&&row.until>now);
    const paidThrough=valid.reduce((max,row)=>Math.max(max,row.until),0);
    return json({issuer,userId:input.userId,product:'fcr',entitlement,mode:'live',
      status:paidThrough?'active':'inactive',...(paidThrough?{paidThrough}:{})});
  }catch{fail(503,'membership_unavailable');}
}
// Visitor-token readback: independent identity verification, no trusted caller ID.
async function thinkTankEntitlementReadback(request,env){
  if(request.method!=='GET')fail(405,'method_not_allowed');
  if(new URL(request.url).search)fail(400,'invalid_request');
  const issuer=env.THINK_TANK_ENTITLEMENT_ISSUER;
  const entitlement=env.THINK_TANK_ENTITLEMENT_CODE;
  if(env.THINK_TANK_ENTITLEMENT_ENABLED!=='true'||env.STRIPE_LIVE!=='true'||
     typeof issuer!=='string'||! /^https:\/\/[a-z0-9-]+\.supabase\.co\/auth\/v1$/.test(issuer)||
     typeof entitlement!=='string'||! /^thinktank\.[a-z0-9_.-]{1,90}$/.test(entitlement)||!env.AUTH||!env.BILLING)fail(503,'membership_unavailable');
  const subject=await identity(request,env);
  const userId=subject.startsWith(issuer+'#')?subject.slice(issuer.length+1):'';
  if(! /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(userId))fail(403,'invalid_identity');
  try{
    const response=await routeUser(env,subject,'/entitlements',{});
    if(!response.ok)fail(503,'membership_unavailable');
    const payload=await response.json();
    if(!Array.isArray(payload?.entitlements))fail(503,'membership_unavailable');
    const now=Math.floor(Date.now()/1000);
    const paidThrough=payload.entitlements.filter(row=>row?.product==='thinktank'&&Array.isArray(row.entitlements)&&
      row.entitlements.includes(entitlement)&&Number.isSafeInteger(row.until)&&row.until>now)
      .reduce((max,row)=>Math.max(max,row.until),0);
    return json({subject,product:'thinktank',entitlement,mode:'live',
      status:paidThrough?'active':'inactive',...(paidThrough?{paidThrough}:{})});
  }catch{fail(503,'membership_unavailable');}
}
const wooCommerceBridge=createWooCommerceBridge({boundedText,digest,fail,json,introOffer,introEnabled,catalogOfferAvailable,plans,routeUser});

// Public contract for app-server integrations; legacy routes remain authoritative.
// Do not alias provider callbacks, JBH, sandbox-only or merchant-specific routes.
const REST_V1_METHODS=Object.freeze({
  '/version':'GET','/health':'GET','/catalog':'GET','/offer':'GET',
  '/checkout':'POST','/portal':'POST','/entitlements':'GET',
  '/subscriptions/orders':'POST','/subscriptions/checkout':'POST',
  '/subscriptions/status':'GET','/subscriptions/entitlement':'GET',
  '/orders/checkout':'POST'
});
export default {async fetch(request,env){try{
  const url=new URL(request.url);
  const siteSandboxRoute=url.pathname.startsWith('/site-sandbox/');
  if(url.pathname==='/entitlements/thinktank')return await thinkTankEntitlementReadback(request,env);
  if(url.pathname==='/entitlements/fcr')return await fcrEntitlementReadback(request,env);
  const siteBilling=url.pathname.match(/^\/v1\/(promptos|chief)\/(membership|offer|checkout)$/);
  if(siteBilling)return await siteBillingRequest(request,env,siteBilling[1],siteBilling[2]);
  const wooCommerce=url.pathname.match(/^\/v1\/woocommerce\/(offer|checkout|membership)$/);
  if(wooCommerce)return await wooCommerceBridge(request,env,wooCommerce[1]);
  if(url.pathname==='/v1'||url.pathname.startsWith('/v1/')){
    const target=url.pathname.slice(3);
    if(!Object.hasOwn(REST_V1_METHODS,target))return json({error:'not_found'},404);
    const method=REST_V1_METHODS[target];
    if(request.method!==method){
      const response=json({error:'method_not_allowed'},405);
      response.headers.set('allow',method);
      return response;
    }
    // Only rewrite the routing URL. Preserve the original body, headers and query.
    url.pathname=target;
  }
  // Site bridge is deliberately sandbox-only, including when bound to the wrong worker.
  if(siteSandboxRoute){
    if(env.STRIPE_LIVE!=='false'||! /^(?:sk|rk)_test_/.test(env.STRIPE_SECRET_KEY||''))return json({error:'sandbox_only'},503);
    const target=url.pathname.slice('/site-sandbox'.length);
    if(!['/catalog','/entitlements','/checkout','/portal'].includes(target)||url.search)return json({error:'not_found'},404);
    url.pathname=target;
  }
  // A deploy receipt is independent of Stripe merchant/payment readiness.
  if(url.pathname==='/version'){
    if(request.method!=='GET')return json({error:'method_not_allowed'},405);
    const sha=env.RELEASE_SHA;
    if(typeof sha!=='string' || !/^[0-9a-f]{40}$/i.test(sha)){
      return json({ok:false,sha:null,error:'release_sha_unconfigured'},503);
    }
    return json({ok:true,sha,service:'JussPay'});
  }
  if(url.pathname==='/health' && request.method==='GET'){
    let configured=true;try{ready(env);if(env.APPROVED_REFUND_POLICY!=='account_hold'||!Object.keys(plans(env)).length)fail(503,'no_approved_offers');}catch{configured=false;}
    return json({service:'JussPay',configured,livePaymentsVerified:false},configured?200:503);
  }
  if(url.pathname==='/catalog' && request.method==='GET'){
    const catalog=plans(env);let operational=true;
    try{ready(env);if(env.APPROVED_REFUND_POLICY!=='account_hold')fail(503,'refund_policy_not_approved');}catch{operational=false;}
    return json(Object.entries(PRODUCTS).filter(([id])=>id!==EXACT_MATCH||Object.hasOwn(catalog,id)).map(([id,name])=>{
      const plan=catalog[id];
      const purchaseStatus=operational&&env.PAYMENTS_ENABLED==='true'&&Object.hasOwn(stripeConfiguration(env).products,id)&&(siteSandboxRoute?siteSandboxOfferAvailable(id,plan,env):catalogOfferAvailable(id,plan,env))
        ?'requires_provider_validation':'unavailable';
      // Configured pricing is separate from a checkout-capable offer. Retain
      // the approved terms on a paused lane without exposing an actionable
      // introOffer. Neither state establishes provider or settlement proof.
      const intro=plan?.intro?(isFcrExclusive(id,plan)?fcrExclusiveOffer(plan,env):{firstInvoiceAmountMinor:100,
        renewalAmountMinor:plan.unitAmount,renewalInterval:'month',
        billingMode:env.STRIPE_LIVE==='false'?'test':env.STRIPE_LIVE==='true'?'live':'unknown',
        approved:plan.intro.approved}):null;
      return {id,name,purchaseStatus,providerAvailabilityVerified:false,offerConfigured:Boolean(plan),
        ...(plan?{unitAmount:plan.unitAmount,currency:plan.currency,interval:plan.interval,termsUrl:plan.termsUrl,entitlements:plan.entitlements,
          ...(intro?{introPricing:{...intro,configuredPricingApproved:plan.intro.approved,purchaseStatus,providerAvailabilityVerified:false,checkoutReady:false},
            ...(purchaseStatus==='requires_provider_validation'?{introOffer:intro}:{})}:{})}:{})};
    }));
  }
  if(url.pathname==='/truthweaver/sandbox/checkout')return await handleTruthWeaverSandboxCheckout(request,env);
  if(url.pathname==='/truthweaver/verify-paid')return await handleTruthWeaverProof(request,env);
  // JBH hair orders: own gate, keys, account and Durable Object (src/jbh-orders.mjs).
  if(url.pathname.startsWith('/jbh/'))return await handleJbh(request,env);
  const ORDER_PATHS=['/subscriptions/orders','/subscriptions/checkout','/subscriptions/status','/subscriptions/entitlement','/orders/checkout'];
  if((ORDER_PATHS.includes(url.pathname)||url.pathname==='/checkout') && env.PAYMENTS_ENABLED!=='true')return json({error:'payments_disabled'},503);
  ready(env,url.pathname==='/webhook');
  if(url.pathname==='/offer'){
    if(request.method!=='GET')fail(405,'method_not_allowed');
    await identity(request,env);
    const products=url.searchParams.getAll('product');
    if(products.length!==1||!Object.hasOwn(PRODUCTS,products[0]))fail(404,'product_not_available');
    const [product]=products;
    const plan=plans(env)[product];
    if(env.PAYMENTS_ENABLED!=='true'||env.APPROVED_REFUND_POLICY!=='account_hold'||
       !catalogOfferAvailable(product,plan,env)||!Object.hasOwn(stripeConfiguration(env).products,product)){
      fail(503,'checkout_unavailable');
    }
    return json({product,...(plan.intro?introOffer(plan,env):{
      billingMode:env.STRIPE_LIVE==='true'?'live':'test',recurringAmountMinor:plan.unitAmount,
      currency:plan.currency,interval:plan.interval,termsUrl:plan.termsUrl,
      ...(product==='fcr'&&fcrStandardSandboxPolicy(env)?{taxAddedAtCheckout:true,totalKnown:false,renewalConsentRequired:true}:{}),providerAvailabilityVerified:false})});
  }
  if(url.pathname==='/webhook' && request.method==='POST'){
    const raw=await boundedText(request,262144);
    if(!await verifySignature(raw,request.headers.get('stripe-signature'),env.STRIPE_WEBHOOK_SECRET)) fail(400,'invalid_signature');
    let event;try{event=JSON.parse(raw);}catch{fail(400,'invalid_event');}
    if(!/^evt_/.test(event.id||'') || event.livemode!==(env.STRIPE_LIVE==='true') || (event.account && event.account!==stripeConfiguration(env).accountId)) fail(400,'wrong_event_context');
    if(!EVENTS.has(event.type))return json({received:true,ignored:true});
    let object=event.data?.object;
    if(event.type==='charge.dispute.created'){
      const chargeId=typeof object?.charge==='string'?object.charge:object?.charge?.id;
      if(!/^ch_/.test(chargeId||''))fail(400,'missing_charge');
      object=await stripe(env,`charges/${encodeURIComponent(chargeId)}`);
    }
    const customerId=typeof object?.customer==='string'?object.customer:object?.customer?.id;
    if(!/^cus_/.test(customerId||'')) fail(400,'missing_customer');
    await account(env);
    const customer=await stripe(env,`customers/${encodeURIComponent(customerId)}`);
    if(customer.livemode!==(env.STRIPE_LIVE==='true'))fail(400,'wrong_customer_mode');
    const subject=customer.metadata?.jusspay_subject||(typeof object?.metadata?.jusspay_subject==='string' && object?.metadata?.purchase_id ? object.metadata.jusspay_subject : undefined);
    // Unrelated account activity is acknowledged without exposing or assigning access.
    if(typeof subject!=='string'||!subject.length)return json({received:true,ignored:true});
    return routeUser(env,subject,'/event',{event,customerId});
  }
  if(ORDER_PATHS.includes(url.pathname)){
    const wantMethod=(url.pathname==='/subscriptions/status'||url.pathname==='/subscriptions/entitlement')?'GET':'POST';
    if(request.method!==wantMethod)return json({error:'method_not_allowed'},405);
    const subject=await identity(request,env);
    const query=Object.fromEntries(url.searchParams);
    if(request.method==='POST'){const raw=await boundedText(request,4096);return routeUser(env,subject,url.pathname,{raw,query});}
    return routeUser(env,subject,url.pathname,{query});
  }
  if(!['/checkout','/portal','/entitlements'].includes(url.pathname))return json({error:'not_found'},404);
  if(request.method!==(url.pathname==='/entitlements'?'GET':'POST'))return json({error:'method_not_allowed'},405);
  // No ambient cookies, no CORS: app servers call this with a visitor-scoped token.
  const subject=await identity(request,env);
  let input={};if(request.method==='POST'){const text=await boundedText(request,4096);try{input=JSON.parse(text);if(!input || Array.isArray(input) || typeof input!=='object')fail(400,'invalid_json');}catch{fail(400,'invalid_json');}}
  // Mapping-only listings must not initialize a visitor billing account.
  if(url.pathname==='/checkout'&&merchantRoute(input.product)?.lane==='mapping-only')
    return json({error:'product_not_available'},409);
  if(siteSandboxRoute&&url.pathname==='/checkout'){
    const catalog=plans(env);
    if(typeof input.product!=='string'||!Object.hasOwn(catalog,input.product))
      return json({error:'product_not_available'},409);
    if(!siteSandboxOfferAvailable(input.product,catalog[input.product],env))
      return json({error:'introductory_offer_required'},503);
    if(!Object.hasOwn(stripeConfiguration(env).products,input.product))
      return json({error:'product_mapping_required'},503);
  }
  return routeUser(env,subject,url.pathname,{product:input.product,introConsent:input.introConsent,standardConsent:input.standardConsent});
}catch(e){
  // D1 observability receipt: metadata only (stage/route-class/status).
  // Never log secret, body, query, headers, or PII. Fail-closed response
  // unchanged; no payment state changes on catch.
  const status=e.status||500;
  if(status>=500){
    let routeClass='unknown';
    try{routeClass=new URL(request.url).pathname.split('/').filter(Boolean)[0]?.replace(/[^a-z0-9_-]/gi,'').slice(0,32)||'root';}catch{}
    console.error(JSON.stringify({event:'jusspay_fetch_error',stage:'fetch',routeClass,status,errorClass:e.status?'known':'unexpected'}));
  }
  return json({error:e.status?e.message:'internal_error'},status);
}}};

export class BillingAccount {
  constructor(state,env){this.state=state;this.env=env;this.tail=Promise.resolve();}
  fetch(request){const run=this.tail.then(()=>this.handle(request));this.tail=run.catch(()=>{});return run;}
  async handle(request){try{
    const input=await request.json();const path=new URL(request.url).pathname;
    const existing=await this.state.storage.get('subject');
    if(existing && existing!==input.subject) fail(403,'identity_mismatch');
    if(!existing)await this.state.storage.put('subject',input.subject);
    if(path==='/event')return await this.event(input);
    if(path==='/entitlements')return json({entitlements:await this.readEntitlements(input.requireVerifiedFcr===true)});
    if(path==='/checkout-proof')return await this.checkoutProof(input);
    if(path.startsWith('/subscriptions/')||path==='/orders/checkout')return await this.orderRoute(path,input);
    if(!['/checkout','/portal'].includes(path))fail(404,'not_found');
    const catalog=plans(this.env);
    const selectedPlan=path==='/checkout'&&Object.hasOwn(catalog,input.product)?catalog[input.product]:null;
    if(path==='/checkout'&&!selectedPlan)fail(409,'product_not_available');
    if(path==='/checkout'&&input.product===EXACT_MATCH&&this.env.EXACT_MATCH_SANDBOX_CHECKOUT_ENABLED!=='true')fail(503,'exact_match_sandbox_checkout_paused');
    if(path==='/checkout'&&this.env.APPROVED_REFUND_POLICY!=='account_hold')fail(503,'refund_policy_not_approved');
    if(path==='/checkout'&&await this.isSuspended())fail(409,'billing_account_suspended');
    const standardFcr=path==='/checkout'&&input.product==='fcr'&&!selectedPlan.intro&&fcrStandardSandboxPolicy(this.env);
    if(path==='/checkout'&&input.product==='fcr'&&input.standardConsent!==undefined&&!standardFcr)fail(503,'fcr_standard_sandbox_unavailable');
    if(standardFcr){
      if(!validFcrStandardSandboxPlan(selectedPlan,this.env))fail(503,'fcr_standard_sandbox_unavailable');
      if(!validFcrSubject(input.subject,this.env))fail(403,'invalid_identity');
      if(!validFcrStandardConsent(input.standardConsent,selectedPlan))fail(409,'renewal_consent_required');
    }
    if(path==='/checkout'&&unverifiedLiveFcrPlan(input.product,selectedPlan,this.env))fail(503,'fcr_provider_context_unverified');
    // A promised $1 first month must never silently turn into regular-price checkout.
    if(path==='/checkout'&&!selectedPlan.intro&&(input.introConsent!==undefined||requiresIntro(this.env)||(input.product==='fcr'&&this.env.FCR_INTRO_EXCLUSIVE_ENABLED==='true')))fail(503,'introductory_offer_required');
    if(path==='/checkout'&&selectedPlan.intro){
      const p=selectedPlan,c=input.introConsent;
      if(!p.intro.tax)fail(503,'introductory_tax_configuration_required');
      if(isFcrExclusive(input.product,p)){
        if(!fcrExclusiveCheckoutEnabled(input.product,p,this.env))fail(503,'introductory_offer_disabled');
        if(!validFcrSubject(input.subject,this.env))fail(403,'invalid_identity');
        if(!validFcrExclusiveConsent(c,p))fail(409,'renewal_consent_required');
      }else{
        if(!introEnabled(this.env))fail(503,'introductory_offer_disabled');
        if(!c || c.acceptsTerms!==true || c.acceptsAutomaticRenewal!==true ||
           c.firstInvoiceAmountMinor!==100 || c.renewalAmountMinor!==p.unitAmount ||
           c.interval!=='month' || c.termsUrl!==p.termsUrl)fail(409,'renewal_consent_required');
      }
      if(await this.state.storage.get(`introRedeemed:${input.product}`))fail(409,'introductory_offer_already_redeemed');
    }
    if(path==='/checkout'&&!Object.hasOwn(stripeConfiguration(this.env).products,input.product))fail(503,'product_mapping_required');
    await account(this.env,path==='/checkout');
    if(path==='/checkout'&&isFcrExclusive(input.product,selectedPlan)){
      const registration=await stripe(this.env,`tax/registrations/${encodeURIComponent(this.env.FCR_INTRO_EXCLUSIVE_TAX_REGISTRATION_ID)}`);
      if(!validFcrTaxRegistration(registration,this.env))fail(503,'fcr_tax_registration_unverified');
    }
    let customer=await this.state.storage.get('customer');
    if(!customer){
      if(path==='/portal')fail(404,'no_billing_account');
      const c=await stripe(this.env,'customers','POST',{'metadata[jusspay_subject]':input.subject},`customer-${await digest(input.subject)}`);
      customer=c.id;await this.state.storage.put('customer',customer);
    }
    if(path==='/portal'){
      const s=await stripe(this.env,'billing_portal/sessions','POST',{customer,return_url:`${this.env.APP_ORIGIN}/account`});return json({url:s.url});
    }
    const p=selectedPlan;const exclusiveFcr=isFcrExclusive(input.product,p);
    const fcrContext=exclusiveFcr||standardFcr?fcrBillingContext(this.env):null;
    // Unverified live FCR subscriptions are not access rights, but still
    // block duplicate billing until the existing subscription is reconciled.
    if(input.product==='fcr'&&this.env.STRIPE_LIVE==='true'){
      const rows=await this.state.storage.list({prefix:'subscription:'});
      if([...rows.values()].some(row=>row?.product==='fcr'&&row.active&&row.until>Date.now()/1000))fail(409,'already_subscribed');
    }
    const rights=await this.readEntitlements();if(rights.some(x=>x.product===input.product))fail(409,'already_subscribed');
    const price=await stripe(this.env,`prices/${encodeURIComponent(p.priceId)}?expand%5B%5D=product`);
    if(!price.product?.active || price.product.livemode!==(this.env.STRIPE_LIVE==='true') || price.product?.id!==stripeConfiguration(this.env).products[input.product] || !price.active || price.livemode!==(this.env.STRIPE_LIVE==='true') || price.unit_amount!==p.unitAmount || price.currency!==p.currency || price.recurring?.interval!==p.interval || price.recurring?.interval_count!==1 || price.recurring?.usage_type==='metered')fail(503,'price_configuration_mismatch');
    if(standardFcr&&(price.id!==p.priceId||price.tax_behavior!=='exclusive'))fail(503,'price_configuration_mismatch');
    const introTax=p.intro?.tax;
    if(introTax && (price.tax_behavior!==introTax.behavior ||
       price.product.tax_code!==introTax.productCode)) fail(503,'introductory_tax_configuration_mismatch');
    let coupon=null;
    if(p.intro){
      // Stripe prices and discounts are provider-owned; never accept IDs or amounts from the client.
      coupon=await stripe(this.env,`coupons/${encodeURIComponent(p.intro.couponId)}?expand%5B%5D=applies_to`);
      const allowedProducts=coupon.applies_to?.products;
      if(coupon.id!==p.intro.couponId || coupon.valid!==true ||
         coupon.livemode!==(this.env.STRIPE_LIVE==='true') || coupon.duration!=='once' ||
         coupon.currency!=='usd' || coupon.amount_off!==p.unitAmount-100 ||
         coupon.percent_off!=null ||
         !Array.isArray(allowedProducts)||allowedProducts.length!==1||allowedProducts[0]!==price.product.id)
         fail(503,'introductory_discount_mismatch');
    }
    const returnAccountUrl=input.returnAccountUrl||`${this.env.APP_ORIGIN}/account`;
    // Preserve existing checkout attempt fingerprints for the original return path.
    const returnTarget=returnAccountUrl.endsWith('/account')?returnAccountUrl.slice(0,-8):returnAccountUrl;
    const fingerprint=await digest(JSON.stringify([p.priceId,p.unitAmount,p.currency,p.interval,p.entitlements,p.termsUrl,returnTarget,'automatic_tax_v1',...(p.intro?[p.intro]:[]),...(standardFcr?[fcrContext,'fcr_standard_sandbox_v1']:[])]));
    let attempt=await this.state.storage.get(`checkout:${input.product}`);
    // Upgrade any pre-release string receipt to an explicit attempt record.
    if(typeof attempt==='string')attempt={id:attempt};
    if(attempt&&!attempt.id&&(!attempt.key||attempt.fingerprint!==fingerprint||!Number.isSafeInteger(attempt.createdAt)||Date.now()-attempt.createdAt>23*60*60*1000||attempt.createdAt>Date.now()))fail(409,'checkout_reconciliation_required');
    if(attempt?.id){
      const session=await stripe(this.env,`checkout/sessions/${encodeURIComponent(attempt.id)}`);
      if(session.id!==attempt.id)fail(503,'checkout_session_mismatch');
      if(session.customer!==customer)fail(403,'checkout_identity_mismatch');
      if(session.status==='open'){
        if(attempt.fingerprint===fingerprint){
          if(p.intro&&!(exclusiveFcr?validFcrExclusiveCheckout(session,this.env):validIntroCheckout(session,this.env)))
            fail(503,'introductory_checkout_total_mismatch');
          if(exclusiveFcr){
            const consent=await this.state.storage.get('introConsent:fcr');
            if(!fcrConsentMatches(consent,p,customer,input.subject,fcrContext)||consent.session!==session.id||
              session.client_reference_id!==input.subject||session.metadata?.jusspay_product!=='fcr'||
              !validFcrHostedDestination(session))fail(503,'checkout_context_mismatch');
          }
          if(standardFcr){
            const consent=await this.state.storage.get('standardConsent:fcr');
            if(!await this.standardConsentMatches(consent,p,customer,input.subject,fcrContext)||consent.session!==session.id||
               session.client_reference_id!==input.subject||session.metadata?.jusspay_product!=='fcr'||
               !validFcrStandardCheckout(session)||!validFcrHostedDestination(session))fail(503,'checkout_context_mismatch');
          }
          if(!validAutomaticTax(session))fail(503,'checkout_tax_configuration_mismatch');
          if(!validCheckoutDestination(session))fail(503,'checkout_destination_invalid');
          return json({url:session.url,checkoutSessionId:session.id,...(p.intro?introOffer(p,this.env):{})});
        }
        await stripe(this.env,`checkout/sessions/${encodeURIComponent(attempt.id)}/expire`,'POST',{},`expire-${attempt.key||attempt.id}`);
      }
      if(session.status==='complete'){
        const subscription=typeof session.subscription==='string'?session.subscription:session.subscription?.id;
        if(!subscription)fail(409,'payment_processing');
        const {row,status}=await this.subscriptionRow(subscription,customer,input.subject);
        if(row.product!==input.product)fail(403,'checkout_product_mismatch');
        await this.state.storage.put(`subscription:${subscription}`,row);
        if(row.active)fail(409,'already_subscribed');
        if(exclusiveFcr)fail(409,'introductory_offer_reconciliation_required');
        if(!['canceled','incomplete_expired'].includes(status))fail(409,status==='incomplete'?'payment_processing':'billing_attention_required');
      }else if(!['expired','open'].includes(session.status))fail(503,'unknown_checkout_state');
      attempt=null;
    }
    // The previous session may have consumed the introductory offer while
    // being reconciled above; never issue a replacement after redemption.
    if(exclusiveFcr&&await this.state.storage.get('introRedeemed:fcr'))fail(409,'introductory_offer_already_redeemed');
    if(!attempt){attempt={key:crypto.randomUUID(),fingerprint,createdAt:Date.now()};await this.state.storage.put(`checkout:${input.product}`,attempt);}
    const sessionForm={mode:'subscription',customer,
      'line_items[0][price]':p.priceId,'line_items[0][quantity]':'1',
      success_url:`${returnAccountUrl}?checkout=processing`,
      cancel_url:`${returnAccountUrl}?checkout=cancelled`,
      client_reference_id:input.subject,'metadata[jusspay_product]':input.product,
      'subscription_data[metadata][jusspay_subject]':input.subject,
      'subscription_data[metadata][jusspay_product]':input.product};
    if(p.intro){
      sessionForm['discounts[0][coupon]']=coupon.id;
      sessionForm['metadata[jusspay_intro]']=exclusiveFcr?FCR_EXCLUSIVE_MARKER:'usd_100_first_month_v1';
      sessionForm['subscription_data[metadata][jusspay_intro]']=exclusiveFcr?FCR_EXCLUSIVE_MARKER:'usd_100_first_month_v1';
    }
    sessionForm['automatic_tax[enabled]']='true';
    sessionForm.billing_address_collection='required';
    sessionForm['customer_update[address]']='auto';
    const s=await stripe(this.env,'checkout/sessions','POST',sessionForm,
      `checkout-${await digest(`${input.subject}:${input.product}:${attempt.key}`)}`);
    if(p.intro && !(exclusiveFcr?validFcrExclusiveCheckout(s,this.env):validIntroCheckout(s,this.env)))
       fail(503,'introductory_checkout_total_mismatch');
    if(!validAutomaticTax(s))fail(503,'checkout_tax_configuration_mismatch');
    if(standardFcr&&!validFcrStandardCheckout(s))fail(503,'checkout_context_mismatch');
    if(!(exclusiveFcr||standardFcr?validFcrHostedDestination(s):validCheckoutDestination(s)))fail(503,'checkout_destination_invalid');
    // The provider response must describe this exact server-authored checkout
    // before its destination or identity can be exposed or persisted.
    if(s.customer!==customer||s.client_reference_id!==input.subject)fail(403,'checkout_identity_mismatch');
    if(s.mode!=='subscription'||s.livemode!==(this.env.STRIPE_LIVE==='true')||
       s.status!=='open'||s.metadata?.jusspay_product!==input.product)
      fail(503,'checkout_context_mismatch');
    if(p.intro){
      // Consent receipt and session identity must be recorded together.
      await this.state.storage.transaction(async txn=>{
        await txn.put(`checkout:${input.product}`,{...attempt,id:s.id});
        await txn.put(`introConsent:${input.product}`,exclusiveFcr?fcrConsentReceipt(s,p,customer,input.subject,fcrContext):{
          session:s.id,customer,priceId:p.priceId,
          firstInvoiceAmountMinor:100,renewalAmountMinor:p.unitAmount,
          currency:'usd',interval:'month',termsUrl:p.termsUrl,capturedAt:Date.now()
        });
      });
    }else if(standardFcr){
      const acceptance={...input.standardConsent};
      const consent={...fcrStandardSandboxBinding(p,customer,input.subject,fcrContext),session:s.id,
        attemptCreatedAt:attempt.createdAt,capturedAt:Date.now(),acceptance};
      consent.consentDigest=await digest(fcrStandardConsentDigestInput(consent));
      await this.state.storage.transaction(async txn=>{
        const original=await txn.get(`standardConsentSession:${s.id}`);
        if(original)fail(409,'checkout_reconciliation_required');
        await txn.put('checkout:fcr',{...attempt,id:s.id});
        await txn.put('standardConsent:fcr',consent);
        await txn.put(`standardConsentSession:${s.id}`,consent);
      });
    }else await this.state.storage.put(`checkout:${input.product}`,{...attempt,id:s.id});
    return json({url:s.url,checkoutSessionId:s.id,...(p.intro?introOffer(p,this.env):{})});
  }catch(e){return json({error:e.status?e.message:'internal_error'},e.status||500);}}
  async isSuspended(){return Boolean(await this.state.storage.get('suspended'));}
  async checkoutProof(input){
    const product=typeof input?.product==='string'?input.product:'';
    const sessionId=typeof input?.checkoutSessionId==='string'?input.checkoutSessionId:'';
    if(!/^[a-z0-9_]{1,80}$/.test(product)||!/^cs_(?:test|live)_[A-Za-z0-9_]+$/.test(sessionId))
      fail(400,'invalid_checkout_proof');
    if(await this.isSuspended())fail(409,'billing_account_suspended');
    const catalog=plans(this.env);
    const plan=Object.hasOwn(catalog,product)?catalog[product]:null;
    if(!plan?.intro?.tax)fail(404,'product_not_available');
    const attempt=await this.state.storage.get(`checkout:${product}`);
    if(!attempt?.id||attempt.id!==sessionId)fail(403,'checkout_session_mismatch');
    const customer=await this.state.storage.get('customer');
    if(!customer)fail(404,'no_billing_account');
    const session=await stripe(this.env,`checkout/sessions/${encodeURIComponent(sessionId)}`);
    if(session.id!==sessionId||session.customer!==customer||
       session.client_reference_id!==input.subject||session.metadata?.jusspay_product!==product||
       session.mode!=='subscription'||session.livemode!==(this.env.STRIPE_LIVE==='true')||
       (isFcrExclusive(product,plan)?!(validFcrExclusiveCheckout(session,this.env,{paid:session.status==='complete'&&session.payment_status==='paid'})):session.amount_total!==100)||session.automatic_tax?.enabled!==true||
       session.billing_address_collection!=='required')
      fail(403,'checkout_session_mismatch');
    if(session.status!=='complete'||session.payment_status!=='paid')
      return json({product,checkoutSessionId:sessionId,status:'processing',entitlements:[],until:0});
    const subscription=typeof session.subscription==='string'?session.subscription:session.subscription?.id;
    if(!/^sub_[A-Za-z0-9_]+$/.test(subscription||''))fail(409,'payment_processing');
    const {row}=await this.subscriptionRow(subscription,customer,input.subject);
    if(row.product!==product)fail(403,'checkout_product_mismatch');
    await this.state.storage.put(`subscription:${subscription}`,row);
    const active=row.active&&!unverifiedLiveFcrPlan(product,plan,this.env);
    return json({product,checkoutSessionId:sessionId,status:active?'active':'processing',
      entitlements:active?row.entitlements:[],until:active?row.until:0});
  }
  async readEntitlements(requireVerifiedFcr=false){
    if(await this.isSuspended())return [];
    const rows=await this.state.storage.list({prefix:'subscription:'});const now=Date.now()/1000;const catalog=plans(this.env);
    const result=[];const customer=await this.state.storage.get('customer');
    for(const [key,row] of rows){
      const plan=Object.hasOwn(catalog,row.product)?catalog[row.product]:null;
      if(!row.active||!(row.until>now)||!plan||plan.priceId!==row.priceId)continue;
      if(unverifiedLiveFcrPlan(row.product,plan,this.env)){
        // A legacy live FCR row, including a generic introductory receipt,
        // lacks the FCR-specific provider, subject and paid-period binding.
        // Never project it as paid through either generic or protected readback.
        if(requireVerifiedFcr)fail(503,'fcr_provider_context_unverified');
        continue;
      }
      if(row.product==='fcr'&&!plan.intro&&fcrStandardSandboxPolicy(this.env)){
        if(!validFcrStandardSandboxPlan(plan,this.env))continue;
        const subject=await this.state.storage.get('subject'),subscription=key.slice('subscription:'.length);
        const receipt=await this.state.storage.get(`standardVerified:${subscription}`);
        let context;try{context=fcrBillingContext(this.env);}catch{continue;}
        if(!validFcrSubject(subject,this.env)||!await this.standardPaidReceiptMatches(receipt,plan,customer,subject,context,subscription)||receipt.paidUntil<row.until)continue;
        try{await account(this.env);}catch{continue;}
      }
      if(plan.intro?.tax){
        const subscription=key.slice('subscription:'.length);
        const receipt=await this.state.storage.get(`introVerified:${subscription}`);
        if(isFcrExclusive(row.product,plan)){
          const subject=await this.state.storage.get('subject');
          const redeemed=await this.state.storage.get('introRedeemed:fcr');
          let context;
          try{context=fcrBillingContext(this.env);}catch{if(requireVerifiedFcr)fail(503,'fcr_provider_context_unverified');continue;}
          if(!customer||!validFcrSubject(subject,this.env)||!fcrExclusiveReceiptMatches(receipt,plan,customer,subject,context)||
             receipt.paidUntil<row.until||redeemed?.subscription!==subscription||redeemed.invoiceId!==receipt.invoiceId){
            if(requireVerifiedFcr)fail(503,'fcr_provider_context_unverified');continue;
          }
          // If the current credential no longer authenticates the bound
          // merchant, fail closed for FCR without suppressing other lanes.
          try{await account(this.env);}catch{if(requireVerifiedFcr)fail(503,'fcr_provider_context_unverified');continue;}
        }else if(!customer||receipt?.customer!==customer||receipt.priceId!==plan.priceId||
           receipt.couponId!==plan.intro.couponId||receipt.amountPaid!==100||
           receipt.taxCode!==plan.intro.tax.productCode)continue;
      }
      result.push({product:row.product,entitlements:plan.entitlements,until:row.until});
    }
    return result;
  }
  async subscriptionRow(subscription,customerId,subject){
    const s=await stripe(this.env,`subscriptions/${encodeURIComponent(subscription)}`);
    if((typeof s.customer==='string'?s.customer:s.customer?.id)!==customerId || s.metadata?.jusspay_subject!==subject)fail(403,'subscription_identity_mismatch');
    const product=s.metadata?.jusspay_product;let catalog={};try{catalog=plans(this.env);}catch{}const p=Object.hasOwn(catalog,product)?catalog[product]:null;
    const items=s.items?.data || [];const item=items.length===1?items[0]:null;
    const until=item?.current_period_end || s.current_period_end || 0;
    if(isFcrExclusive(product,p))return this.fcrExclusiveSubscriptionRow({s,p,item,until,subscription,customerId,subject});
    if(product==='fcr'&&!p?.intro&&fcrStandardSandboxPolicy(this.env))return this.fcrStandardSandboxSubscriptionRow({s,p,item,until,subscription,customerId,subject});
    let introVerified=true;
    let entitlementUntil=until;
    const strictPaidPeriod=product===EXACT_MATCH||Object.hasOwn(PROTECT_LIVE_PLANS,product);
    if(p?.intro){
      introVerified=false;
      if(s.status==='active'&&item?.price?.id===p.priceId&&item.quantity===1&&until>Date.now()/1000 &&
         (!p.intro.tax||s.automatic_tax?.enabled===true)){
      const receiptKey=`introVerified:${subscription}`;
      const existing=await this.state.storage.get(receiptKey);
      if(existing?.customer===customerId && existing.priceId===p.priceId &&
         existing.couponId===p.intro.couponId && existing.amountPaid===100 &&
         (!p.intro.tax||existing.taxCode===p.intro.tax.productCode)){
        if(strictPaidPeriod){
          let paidUntil=Number.isSafeInteger(existing.paidUntil)?existing.paidUntil:0;
          const invoiceId=typeof s.latest_invoice==='string'?s.latest_invoice:s.latest_invoice?.id;
          if(paidUntil>0 && Number.isSafeInteger(until) && until>paidUntil && /^in_[A-Za-z0-9_]+$/.test(invoiceId||'')){
            const invoice=await stripe(this.env,`invoices/${encodeURIComponent(invoiceId)}`);
            if(verifiedIntroRenewal(invoice,invoiceId,customerId,subscription,p,until,this.env.STRIPE_LIVE==='true')){
              paidUntil=until;
              await this.state.storage.put(receiptKey,{...existing,paidUntil,renewalInvoiceId:invoiceId});
            }
          }
          entitlementUntil=Math.min(until,paidUntil);
        }
        introVerified=true;
      }else{
        // First successful invoice is the only acceptable proof of the initial $1.
        // Later renewals may use the previously stored, provider-verified receipt.
        const invoiceId=typeof s.latest_invoice==='string'?s.latest_invoice:s.latest_invoice?.id;
        if(/^in_[A-Za-z0-9_]+$/.test(invoiceId||'')){
          const invoice=await stripe(this.env,`invoices/${encodeURIComponent(invoiceId)}`);
          const invSub=typeof invoice.subscription==='string'?invoice.subscription:
            invoice.parent?.subscription_details?.subscription;
          const lines=invoice.lines?.data||[];
          const invLine=lines.length===1?lines[0]:null;
          const linePrice=invLine?.price?.id||invLine?.pricing?.price_details?.price;
          if(invoice.id===invoiceId&&invoice.customer===customerId&&invSub===subscription&&
             invoice.livemode===(this.env.STRIPE_LIVE==='true')&&invoice.status==='paid'&&
             invoice.billing_reason==='subscription_create'&&invoice.currency==='usd'&&
             invoice.total===100&&invoice.amount_paid===100&&invoice.amount_remaining===0&&
             (!p.intro.tax||(invoice.automatic_tax?.enabled===true&&invoice.automatic_tax.status==='complete'))&&
             invoice.lines?.has_more===false&&lines.length===1&&invLine.quantity===1&&linePrice===p.priceId&&
             (!strictPaidPeriod||(Number.isSafeInteger(until)&&invLine.period?.end===until))&&
             s.metadata?.jusspay_intro==='usd_100_first_month_v1'){
            await this.state.storage.transaction(async txn=>{
              await txn.put(receiptKey,{customer:customerId,priceId:p.priceId,
                couponId:p.intro.couponId,amountPaid:100,invoiceId,
                ...(strictPaidPeriod?{paidUntil:until}:{}),
                ...(p.intro.tax?{taxCode:p.intro.tax.productCode}:{})});
              await txn.put(`introRedeemed:${product}`,{subscription,invoiceId});
            });
            introVerified=true;
          }
        }
      }
      }
    }
    return {status:s.status,row:{product:product||null,priceId:item?.price?.id||null,
      active:Boolean(p && introVerified && s.status==='active' && item?.price?.id===p.priceId &&
        item.quantity===1 && entitlementUntil>Date.now()/1000),entitlements:p?.entitlements||[],until:entitlementUntil}};
  }
  async fcrStandardSandboxSubscriptionRow({s,p,item,until,subscription,customerId,subject}){
    const result=paidUntil=>({status:s.status,row:{product:'fcr',standardSandbox:true,priceId:item?.price?.id||null,active:s.status==='active'&&paidUntil>Date.now()/1000,entitlements:p?.entitlements||[],until:paidUntil}});
    if(!validFcrStandardSandboxPlan(p,this.env)||!validFcrSubject(subject,this.env))return result(0);
    const context=fcrBillingContext(this.env),productId=context.stripeProductId;
    if(s.id!==subscription||s.livemode!==false||s.status!=='active'||s.items?.has_more!==false||
       item?.quantity!==1||item.price?.id!==p.priceId||(typeof item.price.product==='string'?item.price.product:item.price.product?.id)!==productId||
       item.price.unit_amount!==1500||item.price.currency!=='usd'||item.price.tax_behavior!=='exclusive'||
       item.price.recurring?.interval!=='month'||item.price.recurring?.interval_count!==1||item.price.recurring?.usage_type==='metered'||
       !Number.isSafeInteger(until)||until<=Date.now()/1000||s.automatic_tax?.enabled!==true||s.metadata?.jusspay_intro!==undefined)return result(0);
    await account(this.env);
    const key=`standardVerified:${subscription}`,existing=await this.state.storage.get(key),invoiceId=typeof s.latest_invoice==='string'?s.latest_invoice:s.latest_invoice?.id;
    if(existing&&!await this.standardPaidReceiptMatches(existing,p,customerId,subject,context,subscription))return result(0);
    if(existing&&until<=existing.paidUntil)return result(until);
    if(!/^in_[A-Za-z0-9_]+$/.test(invoiceId||''))return result(existing?.paidUntil||0);
    let checkout=null,consent=null;
    if(!existing){
      consent=await this.state.storage.get('standardConsent:fcr');
      if(!await this.standardConsentMatches(consent,p,customerId,subject,context))return result(0);
      checkout=await stripe(this.env,`checkout/sessions/${encodeURIComponent(consent.session)}`);
      if(checkout.id!==consent.session||checkout.customer!==customerId||checkout.client_reference_id!==subject||
         checkout.metadata?.jusspay_product!=='fcr'||(typeof checkout.subscription==='string'?checkout.subscription:checkout.subscription?.id)!==subscription||
         !validFcrStandardCheckout(checkout,{paid:true}))return result(0);
    }
    const invoice=await stripe(this.env,`invoices/${encodeURIComponent(invoiceId)}?expand%5B%5D=discounts`);
    const proof=verifyFcrExclusiveInvoice(invoice,{invoiceId,customer:customerId,subscription,plan:p,productId,until,livemode:false,
      standardSandbox:true,renewal:!!existing,previousUntil:existing?.paidUntil});
    if(!proof||(checkout&&(checkout.amount_total!==proof.totalMinor||invoice.lines.data[0].period.start<Math.floor(consent.capturedAt/1000)-300||until<=Math.floor(consent.capturedAt/1000))))return result(existing?.paidUntil||0);
    const payment=await this.confirmFcrInvoicePayment(invoice,customerId,false,proof.totalMinor);
    if(!payment)return result(existing?.paidUntil||0);
    const receipt={...fcrStandardSandboxBinding(p,customerId,subject,context),subscription,
      consentSession:existing?.consentSession||consent.session,consentDigest:existing?.consentDigest||consent.consentDigest,
      invoiceId,paymentIntentId:payment,periodStart:invoice.lines.data[0].period.start,paidUntil:until,
      subtotalPaid:proof.subtotalMinor,taxPaid:proof.taxMinor,amountPaid:proof.totalMinor,currency:'usd',interval:'month',taxBehavior:'exclusive'};
    const committed=await this.state.storage.transaction(async txn=>{
      const current=await txn.get(key);
      if(JSON.stringify(current)!==JSON.stringify(existing))return false;
      const firstKey=`standardFirst:${subscription}`,first=await txn.get(firstKey);
      if(existing?!first:!!first)return false;
      const claim=this.standardProofClaim(receipt);
      const claimKeys=[`standardInvoice:${invoiceId}`,`standardPayment:${payment}`,`standardPeriod:${subscription}:${receipt.periodStart}`];
      // Claims are immutable within this authenticated billing-account DO.
      for(const k of claimKeys)if(await txn.get(k))return false;
      if(!existing) {
        const sessionKey=`standardSession:${receipt.consentSession}`;
        if(await txn.get(sessionKey))return false;
        const currentConsent=await txn.get('standardConsent:fcr');
        if(currentConsent?.consentDigest!==receipt.consentDigest)return false;
        await txn.put(firstKey,receipt);
        await txn.put(sessionKey,{subscription,consentDigest:receipt.consentDigest});
      }
      for(const k of claimKeys)await txn.put(k,claim);
      await txn.put(key,receipt);
      return true;
    });
    return result(committed?until:existing?.paidUntil||0);
  }
  async standardConsentMatches(consent,p,customer,subject,context){
    if(!validFcrStandardConsentReceipt(consent,p,customer,subject,context)||
      await digest(fcrStandardConsentDigestInput(consent))!==consent.consentDigest)return false;
    const original=await this.state.storage.get(`standardConsentSession:${consent.session}`);
    return validFcrStandardConsentReceipt(original,p,customer,subject,context)&&
      original.consentDigest===consent.consentDigest&&await digest(fcrStandardConsentDigestInput(original))===original.consentDigest;
  }
  standardProofClaim(r){return {subscription:r.subscription,invoiceId:r.invoiceId,paymentIntentId:r.paymentIntentId,
    periodStart:r.periodStart,paidUntil:r.paidUntil,consentDigest:r.consentDigest,consentSession:r.consentSession,
    customer:r.customer,subject:r.subject,priceId:r.priceId,termsUrl:r.termsUrl,entitlement:r.entitlement,
    stripeAccountId:r.stripeAccountId,stripeProductId:r.stripeProductId,stripeLivemode:r.stripeLivemode,
    subtotalPaid:r.subtotalPaid,taxPaid:r.taxPaid,amountPaid:r.amountPaid,currency:r.currency,interval:r.interval,taxBehavior:r.taxBehavior};}
  async standardPaidReceiptMatches(receipt,p,customer,subject,context,subscription){
    if(!validFcrStandardPaidReceipt(receipt,p,customer,subject,context,subscription))return false;
    const first=await this.state.storage.get(`standardFirst:${subscription}`);
    if(!validFcrStandardPaidReceipt(first,p,customer,subject,context,subscription)||
      first.consentSession!==receipt.consentSession||first.consentDigest!==receipt.consentDigest||
      first.paidUntil>receipt.paidUntil||
      (first.paidUntil!==receipt.paidUntil&&first.paidUntil>receipt.periodStart))return false;
    const consent=await this.state.storage.get(`standardConsentSession:${receipt.consentSession}`);
    if(!await this.standardConsentMatches(consent,p,customer,subject,context)||consent.consentDigest!==receipt.consentDigest)return false;
    const sessionClaim=await this.state.storage.get(`standardSession:${receipt.consentSession}`);
    if(sessionClaim?.subscription!==subscription||sessionClaim.consentDigest!==receipt.consentDigest)return false;
    for(const r of [first,receipt]){
      const expected=JSON.stringify(this.standardProofClaim(r));
      for(const k of [`standardInvoice:${r.invoiceId}`,`standardPayment:${r.paymentIntentId}`,`standardPeriod:${subscription}:${r.periodStart}`]){
        if(JSON.stringify(await this.state.storage.get(k))!==expected)return false;
      }
    }
    return true;
  }
  async fcrExclusiveSubscriptionRow({s,p,item,until,subscription,customerId,subject}){
    const context=fcrBillingContext(this.env),productId=context.stripeProductId;
    const result=paidThrough=>({status:s.status,row:{product:'fcr',priceId:item?.price?.id||null,
      active:Boolean(s.status==='active'&&paidThrough>Date.now()/1000),entitlements:p.entitlements,until:paidThrough}});
    if(!validFcrExclusivePlan('fcr',p,this.env)||!validFcrSubject(subject,this.env)||
       s.id!==subscription||s.livemode!==(this.env.STRIPE_LIVE==='true')||s.items?.has_more!==false||
       s.status!=='active'||item?.price?.id!==p.priceId||item.quantity!==1||
       !productId||(typeof item.price.product==='string'?item.price.product:item.price.product?.id)!==productId||
       item.price.unit_amount!==1500||item.price.currency!=='usd'||item.price.tax_behavior!=='exclusive'||
       item.price.recurring?.interval!=='month'||item.price.recurring?.interval_count!==1||item.price.recurring?.usage_type==='metered'||
       !Number.isSafeInteger(until)||until<=Date.now()/1000||s.automatic_tax?.enabled!==true||
       s.metadata?.jusspay_intro!==FCR_EXCLUSIVE_MARKER)return result(0);
    // Authenticate the current provider account before consuming or creating
    // any paid receipt, independently of the caller's earlier account lookup.
    await account(this.env);
    const receiptKey=`introVerified:${subscription}`;
    let existing=await this.state.storage.get(receiptKey);
    const redeemed=await this.state.storage.get('introRedeemed:fcr');
    const invoiceId=typeof s.latest_invoice==='string'?s.latest_invoice:s.latest_invoice?.id;
    const live=this.env.STRIPE_LIVE==='true';
    if(existing){
      if(redeemed?.subscription!==subscription||redeemed.invoiceId!==existing.invoiceId)return result(0);
      if(!fcrExclusiveReceiptMatches(existing,p,customerId,subject,context)){
        // Only an entirely unbound older receipt can be requalified. A
        // contradictory/partial bound context can never be silently rebound.
        if(!fcrContextUnbound(existing)||!fcrExclusiveReceiptMatches(existing,p,customerId,subject,context,{allowLegacy:true}))
          return result(0);
        existing=await this.revalidateLegacyFcrReceipt({existing,p,customerId,subject,subscription,until,context,receiptKey});
        if(!existing)return result(0);
      }
      let paidUntil=existing.paidUntil;
      if(until>paidUntil&&/^in_[A-Za-z0-9_]+$/.test(invoiceId||'')){
        const invoice=await stripe(this.env,`invoices/${encodeURIComponent(invoiceId)}?expand%5B%5D=discounts`);
        const proof=verifyFcrExclusiveInvoice(invoice,{invoiceId,customer:customerId,subscription,plan:p,productId,until,livemode:live,renewal:true,previousUntil:paidUntil});
        const payment=proof?await this.confirmFcrInvoicePayment(invoice,customerId,live,proof.totalMinor):null;
        if(proof&&payment){
          paidUntil=until;
          await this.state.storage.put(receiptKey,{...existing,paidUntil,renewalInvoiceId:invoiceId,renewalPaymentIntentId:payment,renewalSubtotalPaid:1500,renewalTaxPaid:proof.taxMinor,renewalAmountPaid:proof.totalMinor});
        }
      }
      return result(Math.min(until,paidUntil));
    }
    if(redeemed||!/^in_[A-Za-z0-9_]+$/.test(invoiceId||''))return result(0);
    const consent=await this.state.storage.get('introConsent:fcr');
    if(!fcrConsentMatches(consent,p,customerId,subject,context,{allowLegacy:true}))return result(0);
    const checkout=await stripe(this.env,`checkout/sessions/${encodeURIComponent(consent.session)}`);
    const sub=typeof checkout.subscription==='string'?checkout.subscription:checkout.subscription?.id;
    if(checkout.id!==consent.session||checkout.customer!==customerId||checkout.client_reference_id!==subject||
       checkout.metadata?.jusspay_product!=='fcr'||sub!==subscription||!validFcrExclusiveCheckout(checkout,this.env,{paid:true}))return result(0);
    const invoice=await stripe(this.env,`invoices/${encodeURIComponent(invoiceId)}?expand%5B%5D=discounts`);
    const proof=verifyFcrExclusiveInvoice(invoice,{invoiceId,customer:customerId,subscription,plan:p,productId,until,livemode:live});
    if(!proof||checkout.amount_total!==proof.totalMinor)return result(0);
    const payment=await this.confirmFcrInvoicePayment(invoice,customerId,live,proof.totalMinor);
    if(!payment)return result(0);
    await this.state.storage.transaction(async txn=>{
      if(await txn.get('introRedeemed:fcr'))fail(409,'introductory_offer_already_redeemed');
      if(fcrContextUnbound(consent))await txn.put('introConsent:fcr',{...consent,...context});
      await txn.put(receiptKey,{customer:customerId,subject,priceId:p.priceId,couponId:p.intro.couponId,...context,
        taxCode:p.intro.tax.productCode,taxBehavior:'exclusive',termsUrl:p.termsUrl,firstSubtotalPaid:100,firstTaxPaid:proof.taxMinor,
        amountPaid:proof.totalMinor,invoiceId,firstPaymentIntentId:payment,consentSession:consent.session,paidUntil:until});
      await txn.put('introRedeemed:fcr',{subscription,invoiceId});
    });
    return result(until);
  }
  async revalidateLegacyFcrReceipt({existing,p,customerId,subject,subscription,until,context,receiptKey}){
    // An old paid period is not carried forward without the whole original
    // provider witness. Larger renewal histories need separate reconciliation.
    if(existing.renewalInvoiceId||!/^in_[A-Za-z0-9_]+$/.test(existing.invoiceId||''))return null;
    const consent=await this.state.storage.get('introConsent:fcr');
    if(!fcrConsentMatches(consent,p,customerId,subject,context,{allowLegacy:true})||consent.session!==existing.consentSession)return null;
    const checkout=await stripe(this.env,`checkout/sessions/${encodeURIComponent(consent.session)}`);
    const sub=typeof checkout.subscription==='string'?checkout.subscription:checkout.subscription?.id;
    if(checkout.id!==consent.session||checkout.customer!==customerId||checkout.client_reference_id!==subject||
       checkout.metadata?.jusspay_product!=='fcr'||sub!==subscription||!validFcrExclusiveCheckout(checkout,this.env,{paid:true}))return null;
    const invoice=await stripe(this.env,`invoices/${encodeURIComponent(existing.invoiceId)}?expand%5B%5D=discounts`);
    const originalUntil=invoice.lines?.data?.[0]?.period?.end;
    if(!Number.isSafeInteger(originalUntil)||originalUntil!==existing.paidUntil||originalUntil>until)return null;
    const proof=verifyFcrExclusiveInvoice(invoice,{invoiceId:existing.invoiceId,customer:customerId,subscription,
      plan:p,productId:context.stripeProductId,until:originalUntil,livemode:context.stripeLivemode});
    if(!proof||checkout.amount_total!==proof.totalMinor||existing.amountPaid!==proof.totalMinor||existing.firstTaxPaid!==proof.taxMinor)return null;
    const payment=await this.confirmFcrInvoicePayment(invoice,customerId,context.stripeLivemode,proof.totalMinor);
    if(!payment||payment!==existing.firstPaymentIntentId)return null;
    const bound={...existing,...context};
    await this.state.storage.transaction(async txn=>{
      if(fcrContextUnbound(consent))await txn.put('introConsent:fcr',{...consent,...context});
      await txn.put(receiptKey,bound);
    });
    return bound;
  }
  async confirmFcrInvoicePayment(invoice,customer,livemode,total){
    const payments=invoice.payment_intent!=null?null:
      await stripe(this.env,`invoice_payments?invoice=${encodeURIComponent(invoice.id)}&limit=10`);
    const id=fcrInvoicePaymentIntent(invoice,payments,livemode,total);
    if(!id)return null;
    const intent=await stripe(this.env,`payment_intents/${encodeURIComponent(id)}`);
    return validFcrPaymentIntent(intent,{id,customer,livemode,total})?id:null;
  }
  orderStore(){
    const storage=this.state.storage;
    const list=async()=>{const idx=(await storage.get('order:index'))||[];const rows=[];for(const id of idx){const r=await storage.get(`order:${id}`);if(r)rows.push(r);}return rows;};
    return {
      getOrder:async id=>(await storage.get(`order:${id}`))||null,
      putOrder:async row=>{const idx=(await storage.get('order:index'))||[];if(!idx.includes(row.id)){idx.push(row.id);await storage.put('order:index',idx);}await storage.put(`order:${row.id}`,row);},
      listOrders:list,
      findOrderBySubscription:async subId=>{for(const r of await list())if(r.subscription_id===subId)return r;return null;},
      latestOrderForPlan:async plan=>{const rows=(await list()).filter(r=>r.plan===plan);return rows.length?rows[rows.length-1]:null;},
      findLiveOrder:async plan=>{const rows=(await list()).filter(r=>r.plan===plan && ['pending','paid'].includes(r.status) && ['pending','active','past_due'].includes(r.subscription_state));return rows.length?rows[rows.length-1]:null;}
    };
  }
  async orderEvent(event){
    const o=event.data?.object||{};
    if(['checkout.session.completed','checkout.session.async_payment_succeeded'].includes(event.type)){
      if(!o.metadata?.purchase_id)return null;
    }else if(['invoice.paid','invoice.payment_failed','customer.subscription.deleted'].includes(event.type)){
      const subId=event.type==='customer.subscription.deleted'?o.id:(typeof o.subscription==='string'?o.subscription:null);
      if(!subId || !await this.orderStore().findOrderBySubscription(subId))return null;
    }else return null;
    const r=await orderWebhook(this.orderStore(),this.env,this.env.STRIPE_FETCH||fetch,event);
    if(r && event.type.startsWith('checkout.session.') && r.status===200 && typeof o.customer==='string' && !await this.state.storage.get('customer'))await this.state.storage.put('customer',o.customer);
    return r?json(r.body,r.status):null;
  }
  async orderRoute(path,input){
    const env=this.env,store=this.orderStore(),fetchImpl=env.STRIPE_FETCH||fetch;
    const gated=()=>env.SUBSCRIPTIONS_TEST_ENABLED!=='true'?json({error:'subscriptions_not_enabled'},503):!testKey(env)?json({error:'test_key_required'},503):null;
    const parseRaw=()=>{const raw=input.raw||'';if(raw.length>2048)return {error:json({error:'request_too_large'},413)};try{return {value:JSON.parse(raw)};}catch{return {error:json({error:'invalid_json'},400)};}};
    let r;
    if(path==='/subscriptions/orders'||path==='/subscriptions/checkout'){
      const gate=gated();if(gate)return gate;
      // Legacy Protect orders use full-price sandbox plans; never bypass the central intro contract.
      if(env.INTRODUCTORY_OFFERS_ENABLED==='true')return json({error:'introductory_offer_required'},503);
      const parsed=parseRaw();if(parsed.error)return parsed.error;
      r=path==='/subscriptions/orders'?await createTestOrder(store,input.subject,parsed.value):await checkoutTestSubscription(store,env,fetchImpl,input.subject,parsed.value,await this.state.storage.get('customer'));
    }else if(path==='/subscriptions/entitlement'||path==='/subscriptions/status'){
      const gate=gated();if(gate)return gate;
      r=path==='/subscriptions/entitlement'?await planEntitlement(store,input.query?.plan):await orderStatus(store,input.query?.purchase_id);
    }else if(path==='/orders/checkout'){
      const parsed=(()=>{try{return {value:JSON.parse(input.raw||'{}')};}catch{return {error:json({error:'invalid_json'},400)};}})();
      if(parsed.error)return parsed.error;
      r=await checkoutOneTimeOrder(store,env,fetchImpl,parsed.value,input.subject,await this.state.storage.get('customer'),stripeConfiguration(env).accountId);
    }else return json({error:'not_found'},404);
    return json(r.body,r.status);
  }
  async event({event,customerId,subject}){
    const orderResult=await this.orderEvent(event);
    if(orderResult)return orderResult;
    if(await this.state.storage.get(`event:${event.id}`))return json({received:true,duplicate:true});
    const existingCustomer=await this.state.storage.get('customer');if(existingCustomer && existingCustomer!==customerId)fail(403,'customer_mismatch');
    let subscription;
    const o=event.data.object;
    if(event.type.startsWith('customer.subscription.'))subscription=o.id;
    else if(event.type.startsWith('checkout.session.'))subscription=typeof o.subscription==='string'?o.subscription:o.subscription?.id;
    else if(event.type.startsWith('invoice.'))subscription=o.parent?.subscription_details?.subscription || o.subscription;
    let row;
    if(subscription){
      // Fetch inside serialized account object; old deliveries cannot overwrite a newer snapshot.
      ({row}=await this.subscriptionRow(subscription,customerId,subject));
    }else if(!['charge.refunded','charge.dispute.created'].includes(event.type))fail(400,'missing_subscription');
    await this.state.storage.transaction(async txn=>{
      if(await txn.get(`event:${event.id}`))return;
      await txn.put('customer',customerId);
      // Conservative account-wide suspension requires founder review; renewals cannot undo refunds/disputes.
      if(['charge.refunded','charge.dispute.created'].includes(event.type))await txn.put('suspended',{event:event.id,reason:event.type});
      if(row)await txn.put(`subscription:${subscription}`,row);
      await txn.put(`event:${event.id}`,{type:event.type,processedAt:Date.now()});
    });
    return json({received:true});
  }
}

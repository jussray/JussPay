// Direct PayPal Orders v2 sandbox adapter. No HTTP route or entitlement writer
// imports this module yet. The authenticated BillingAccount must persist its
// own reservation before calling it; it is not a production payment switch.
const API = 'https://api-m.sandbox.paypal.com';
const HOST = 'https://www.sandbox.paypal.com';
const MERCHANT = 'jussco';
const ORIGIN = 'https://checkout.jussco.company';
// PayPal documents a six-hour default idempotency retention window.
// Keep both operation reservations conservatively inside that boundary.
const MAX_MUTATION_AGE_MS = 5 * 60 * 60 * 1000;
const orderId = s => typeof s === 'string' && /^[A-Z0-9]{1,36}$/.test(s);
const safeId = s => typeof s === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(s);
const safeSubject = s => typeof s==='string'&&s.length>0&&s.length<=200&&
  !s.startsWith('sites:')&&!/[\x00-\x1f\x7f]/.test(s);
const safeEntitlement = s => typeof s==='string'&&/^[A-Za-z0-9_.:-]{1,100}$/.test(s);
const fail = code => { throw new Error(code); };
const text = new TextEncoder();
async function hash(s) {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256',text.encode(s)))].map(b=>b.toString(16).padStart(2,'0')).join('');
}
async function requestId(reference, operation) {
  const h = await hash(JSON.stringify(['jusspay-paypal-sandbox-v1',reference,operation]));
  return [h.slice(0,8),h.slice(8,12),h.slice(12,16),h.slice(16,20),h.slice(20,32)].join('-');
}
function config(env) {
  if (env.PAYPAL_SANDBOX_ENABLED !== 'true' || env.PAYPAL_MODE !== 'sandbox') fail('paypal_sandbox_disabled');
  let cfg; try { cfg=JSON.parse(env.PAYPAL_SANDBOX_CONFIG || 'null'); } catch { fail('paypal_config_invalid'); }
  if (!cfg || cfg.approved!==true || !safeId(cfg.verificationReceipt) ||
      typeof cfg.merchantId!=='string' || !/^[A-Z0-9]{13}$/.test(cfg.merchantId) ||
      !cfg.offers || typeof cfg.offers!=='object' || Array.isArray(cfg.offers)) fail('paypal_config_invalid');
  return cfg;
}
function money(minor) {
  return String(Math.floor(minor/100))+'.'+String(minor%100).padStart(2,'0');
}
async function expected(env,order,subject) {
  const cfg=config(env);
  if (!safeSubject(subject) || !order || !safeId(order.id) || !safeId(order.product_id) ||
      order.customer_id!==subject || order.provider!=='paypal' || order.merchant_id!==MERCHANT ||
      order.status!=='pending' || order.plan!=null || order.session_id!=null ||
      order.currency!=='usd' || !Number.isSafeInteger(order.amount_total) ||
      order.amount_total<1 || order.amount_total>1000000) fail('paypal_order_not_authorized');
  const offer=Object.hasOwn(cfg.offers,order.product_id)?cfg.offers[order.product_id]:null;
  if (!offer || offer.approved!==true || offer.kind!=='one_time_web' ||
      offer.merchant!==MERCHANT || offer.currency!=='usd' ||
      offer.amountMinor!==order.amount_total || !safeEntitlement(offer.entitlement)) fail('paypal_offer_not_approved');
  const binding=await hash(JSON.stringify(['jusspay-paypal-sandbox-v1',cfg.merchantId,order.id,subject,
    order.product_id,order.amount_total,order.currency,offer.entitlement,cfg.verificationReceipt]));
  return {
    provider:'paypal', mode:'sandbox', merchantId:cfg.merchantId,
    orderId:order.id, productId:order.product_id, amountMinor:order.amount_total,
    currency:'USD', entitlement:offer.entitlement, binding,
    createRequestId:await requestId(binding,'create'),
    captureRequestId:await requestId(binding,'capture'),
  };
}
// Persist this record in the per-subject BillingAccount BEFORE any provider
// request, with a provider-exclusive order reservation, never from HTTP input.
export async function preparePayPalReservation(env,order,subject,now=Date.now()) {
  if (!Number.isSafeInteger(now) || now<0) fail('paypal_reservation_invalid');
  return {...await expected(env,order,subject),createdAt:now,paypalOrderId:null,state:"reserved",captureRequestedAt:null};
}
async function checkedReservation(env,order,subject,loadReservation,now) {
  if(typeof loadReservation!=='function')fail('paypal_reservation_required');
  const want=await expected(env,order,subject);
  const saved=await loadReservation(order.id,subject);
  if(!saved || Object.keys(want).some(key=>saved[key]!==want[key]) ||
    !Number.isSafeInteger(saved.createdAt) || saved.createdAt<0 ||
    !Number.isSafeInteger(now) || now<saved.createdAt ||
    (saved.paypalOrderId!==null&&!orderId(saved.paypalOrderId))) fail('paypal_reservation_mismatch');
  if((saved.state==='reserved'&&(saved.paypalOrderId!==null||saved.captureRequestedAt!==null))||
     (saved.state==='capture_reserved'&&(!saved.paypalOrderId||!Number.isSafeInteger(saved.captureRequestedAt)||
       saved.captureRequestedAt<saved.createdAt||saved.captureRequestedAt>now))||
     !['reserved','approval_pending','capture_reserved'].includes(saved.state))fail('paypal_reservation_mismatch');
  return {...want,createdAt:saved.createdAt,paypalOrderId:saved.paypalOrderId,state:saved.state,captureRequestedAt:saved.captureRequestedAt};
}
function authSecret(s,client=false) {
  return typeof s==='string' && s.length>0 && s.length<=512 &&
    /^[\x21-\x7e]+$/.test(s) && (!client||!s.includes(':'));
}
async function apiFetch(fetchImpl,path,opts) {
  let r;try { r=await fetchImpl(API+path,{...opts,redirect:'error',credentials:'omit',signal:AbortSignal.timeout(8000)}); }
  catch { fail('paypal_provider_unavailable'); }
  if (!r?.ok) fail('paypal_provider_unavailable');
  try {return await r.json();}catch {fail('paypal_provider_response_invalid');}
}
async function token(env,fetchImpl) {
  if (!authSecret(env.PAYPAL_SANDBOX_CLIENT_ID,true) || !authSecret(env.PAYPAL_SANDBOX_CLIENT_SECRET))
    fail('paypal_credentials_missing');
  const v=await apiFetch(fetchImpl,'/v1/oauth2/token',{method:'POST',headers:{
    authorization:'Basic '+btoa(env.PAYPAL_SANDBOX_CLIENT_ID+':'+env.PAYPAL_SANDBOX_CLIENT_SECRET),
    'content-type':'application/x-www-form-urlencoded',
  },body:'grant_type=client_credentials'});
  if(typeof v?.access_token!=='string'||v.access_token.length>4096||!/^\S+$/.test(v.access_token)||
    !/^bearer$/i.test(v.token_type||''))fail('paypal_token_invalid');
  return v.access_token;
}
function orderApi(fetchImpl,bearer,path,method='GET',body=null,key=null) {
  const headers={authorization:'Bearer '+bearer,accept:'application/json'};
  if(method==='POST'){
    headers['content-type']='application/json';headers['PayPal-Request-Id']=key;
    headers.Prefer='return=representation';
  }
  return apiFetch(fetchImpl,path,{method,headers,...(body===null?{}:{body:JSON.stringify(body)})});
}
function matchAmount(amount,r) {
  return amount?.currency_code===r.currency && amount?.value===money(r.amountMinor);
}
function boundOrder(value,r,id) {
  const units=value?.purchase_units;
  const unit=Array.isArray(units)&&units.length===1?units[0]:null;
  if(value?.id!==id||value.intent!=='CAPTURE'||!unit||
     unit.reference_id!==r.binding||unit.custom_id!==r.binding||
     unit.payee?.merchant_id!==r.merchantId||!matchAmount(unit.amount,r)) fail('paypal_order_proof_mismatch');
  return unit;
}
function approvalLink(value,id) {
  const links=Array.isArray(value?.links)?value.links.filter(l=>l?.rel==='payer-action'||l?.rel==='approve'):[];
  if(links.length!==1||links[0].method!=='GET'||typeof links[0].href!=='string'||
    !links[0].href.startsWith(HOST+'/checkoutnow?')||/[\x00-\x20\x7f]/.test(links[0].href)) fail('paypal_approval_url_invalid');
  const href=links[0].href;
  try {
    const u=new URL(href);
    if(u.origin!==HOST||u.pathname!=='/checkoutnow'||u.username||u.password||
       u.hash||u.searchParams.getAll('token').length!==1||u.searchParams.get('token')!==id||
       [...u.searchParams.keys()].some(key=>key!=='token')) fail('paypal_approval_url_invalid');
  } catch {fail('paypal_approval_url_invalid');}
  return href;
}
const path=id=>'/v2/checkout/orders/'+encodeURIComponent(id);
const awaitingApproval=s=>s==='CREATED'||s==='PAYER_ACTION_REQUIRED';
function orderBody(r) {
  return {
    intent:'CAPTURE',
    purchase_units:[{
      reference_id:r.binding,custom_id:r.binding,
      amount:{currency_code:r.currency,value:money(r.amountMinor)},
      payee:{merchant_id:r.merchantId},
    }],
    payment_source:{paypal:{experience_context:{
      payment_method_preference:'IMMEDIATE_PAYMENT_REQUIRED',shipping_preference:'NO_SHIPPING',
      user_action:'PAY_NOW',return_url:ORIGIN+'/payment/paypal/return',
      cancel_url:ORIGIN+'/payment/paypal/cancel',
    }}},
  };
}
function none(value){return value===undefined||Array.isArray(value)&&value.length===0;}
function finalCapture(value,r,id) {
  const unit=boundOrder(value,r,id);
  const captures=unit.payments?.captures;
  const capture=Array.isArray(captures)&&captures.length===1?captures[0]:null;
  if(value.status!=='COMPLETED'||!capture||!orderId(capture.id)||
     capture.status!=='COMPLETED'||capture.final_capture!==true||!matchAmount(capture.amount,r)||
     !none(unit.payments?.refunds))fail('paypal_capture_unverified');
  return {provider:'paypal',mode:'sandbox',merchantId:r.merchantId,orderId:r.orderId,
    paypalOrderId:id,paypalCaptureId:capture.id,productId:r.productId,amountMinor:r.amountMinor,
    currency:r.currency,eligibleEntitlement:r.entitlement,providerPaymentVerified:true,entitlementsGranted:[]};
}
// The caller must persist the returned provider ID on the existing reservation
// before showing approvalUrl. No order/entitlement state is written here.
export async function createPayPalSandboxCheckout(env,{order,subject,loadReservation,now=Date.now()},fetchImpl=fetch) {
  const r=await checkedReservation(env,order,subject,loadReservation,now);
  if(r.paypalOrderId!==null||r.state!=='reserved')fail('paypal_order_already_bound');
  if(now-r.createdAt>=MAX_MUTATION_AGE_MS)fail('paypal_create_reservation_expired');
  const bearer=await token(env,fetchImpl);
  const created=await orderApi(fetchImpl,bearer,'/v2/checkout/orders','POST',orderBody(r),r.createRequestId);
  if(!orderId(created?.id)||!awaitingApproval(created.status))fail('paypal_order_creation_unverified');
  const current=await orderApi(fetchImpl,bearer,path(created.id));
  boundOrder(current,r,created.id);
  if(!awaitingApproval(current.status)||!none(current.purchase_units[0].payments?.captures)||!none(current.purchase_units[0].payments?.refunds))
    fail('paypal_order_creation_unverified');
  const url=approvalLink(created,created.id);
  return {provider:'paypal',mode:'sandbox',merchantId:r.merchantId,orderId:r.orderId,paypalOrderId:created.id,
    approvalUrl:url,providerPaymentVerified:false,entitlementsGranted:[]};
}
// The future authenticated return handler must atomically bind the provider ID,
// reserve capture, and take ownership of this exact attempt; the callback token
// alone never proves payment. GET approval precedes capture; another GET must
// prove the complete final capture. A completed retry only reads the provider.
export async function capturePayPalSandboxCheckout(env,{order,subject,loadReservation,callbackOrderId,now=Date.now()},fetchImpl=fetch) {
  const r=await checkedReservation(env,order,subject,loadReservation,now);
  if(r.state!=='capture_reserved'||!r.paypalOrderId||callbackOrderId!==r.paypalOrderId)fail('paypal_callback_order_mismatch');
  const id=r.paypalOrderId,bearer=await token(env,fetchImpl);
  const current=await orderApi(fetchImpl,bearer,path(id));
  const unit=boundOrder(current,r,id);
  if(current.status==='COMPLETED')return finalCapture(current,r,id);
  if(current.status!=='APPROVED'||!none(unit.payments?.captures)||
    !none(unit.payments?.refunds))fail('paypal_order_not_approved');
  // Readback of a completed payment remains safe indefinitely, but a stale
  // APPROVED order is not permission to retry a potentially forgotten key.
  if(now-r.captureRequestedAt>=MAX_MUTATION_AGE_MS)fail('paypal_capture_reservation_expired');
  const captured=await orderApi(fetchImpl,bearer,path(id)+'/capture','POST',{},r.captureRequestId);
  if(captured?.id!==id)fail('paypal_capture_unverified');
  const final=await orderApi(fetchImpl,bearer,path(id));
  return finalCapture(final,r,id);
}

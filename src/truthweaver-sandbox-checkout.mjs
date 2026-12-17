// Isolated checkout creation proof. This route never creates live Stripe sessions.
import {boundedText,digest,fail,json,stripe} from './worker.mjs';
import {STRIPE_MERCHANTS} from './merchant-routes.mjs';

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const nonce=/^[A-Za-z0-9_-]{43}$/;
const sandboxAccount=STRIPE_MERCHANTS.jussco.accountId;
const sessionId=/^cs_test_[A-Za-z0-9_]{1,180}$/;
const fields=['offerKey','userId','analysisId','claimNonce'];
const sandboxOffers=Object.freeze({
  snapshot:Object.freeze({sku:'TW-SNAPSHOT-ONE',amount:1000,name:'TruthWeaver Notice Snapshot (sandbox)'}),
  deepDive:Object.freeze({sku:'TW-DEEPDIVE-ONE',amount:2900,name:'TruthWeaver Notice Deep Dive (sandbox)'})
});
const legacySnapshotOrigin='https://truthweaver.jussco.company';
const deepDiveSandboxOrigin='https://truthweaver-sandbox.jussco.company';

export async function handleTruthWeaverSandboxCheckout(request,env){
  if(request.method!=='POST')return json({error:'method_not_allowed'},405);
  const key=env.TW_SANDBOX_CHECKOUT_SERVICE_KEY;
  const supplied=request.headers.get('x-tw-sandbox-checkout-key');
  if(typeof key!=='string'||key.length<32||key.length>512||!supplied||supplied.length>512||
    [env.TW_REPORT_SERVICE_KEY,env.TW_STRIPE_READ_KEY,env.TW_SANDBOX_STRIPE_KEY,env.STRIPE_SECRET_KEY,env.JBH_OWNER_KEY,env.JBH_STOREFRONT_KEY,env.JBH_MONITOR_KEY].includes(key))
    fail(401,'service_key_required');
  const [left,right]=await Promise.all([digest(key),digest(supplied)]);
  let mismatch=0;for(let i=0;i<left.length;i++)mismatch|=left.charCodeAt(i)^right.charCodeAt(i);
  if(mismatch)fail(401,'service_key_required');
  if(env.TW_SANDBOX_CHECKOUT_ENABLED!=='true'||env.STRIPE_LIVE!=='false'||
    !/^rk_test_[A-Za-z0-9]+$/.test(env.TW_SANDBOX_STRIPE_KEY||'')||
    !env.TW_STRIPE_API_VERSION)fail(503,'sandbox_checkout_unavailable');
  let data;try{data=JSON.parse(await boundedText(request,1024));}catch(e){if(e.status)throw e;fail(400,'invalid_json');}
  if(!data||typeof data!=='object'||Array.isArray(data)||Object.keys(data).length!==fields.length||
    !fields.every(k=>typeof data[k]==='string'&&Object.hasOwn(data,k))||
    !Object.hasOwn(sandboxOffers,data.offerKey)||!uuid.test(data.userId)||!uuid.test(data.analysisId)||!nonce.test(data.claimNonce))
    fail(400,'invalid_checkout_claim');

  const offer=sandboxOffers[data.offerKey];
  // Deep Dive must not return a sandbox customer to a live account or report route.
  const deepDive=data.offerKey==='deepDive';
  if(deepDive&&env.TW_DEEP_DIVE_SANDBOX_RETURN_ORIGIN!==deepDiveSandboxOrigin)
    fail(503,'sandbox_return_origin_unavailable');
  const returnOrigin=deepDive?deepDiveSandboxOrigin:legacySnapshotOrigin;
  const provider={STRIPE_SECRET_KEY:env.TW_SANDBOX_STRIPE_KEY,STRIPE_API_VERSION:env.TW_STRIPE_API_VERSION,STRIPE_FETCH:env.STRIPE_FETCH};
  const account=await stripe(provider,'account');
  if(account.id!==sandboxAccount||account.charges_enabled!==true)fail(503,'sandbox_merchant_not_ready');
  const metadata={offerKey:data.offerKey,sku:offer.sku,stripeAccount:sandboxAccount,
    userId:data.userId,analysisId:data.analysisId,claimNonce:data.claimNonce};
  const created=await stripe(provider,'checkout/sessions','POST',{
    mode:'payment', 'payment_method_types[0]':'card','automatic_tax[enabled]':'true',
    success_url:returnOrigin+'/fulfillment',cancel_url:returnOrigin+'/shop',
    'line_items[0][price_data][currency]':'usd','line_items[0][price_data][unit_amount]':String(offer.amount),
    'line_items[0][price_data][tax_behavior]':'inclusive','line_items[0][quantity]':'1',
    'line_items[0][price_data][product_data][name]':offer.name,
    ...Object.fromEntries(Object.entries(metadata).map(([key,value])=>['metadata['+key+']',value]))
  },'tw-'+data.offerKey+'-sandbox:'+await digest(JSON.stringify(fields.map(k=>data[k]))));
  if(!created?.metadata||Object.entries(metadata).some(([key,value])=>
    !Object.hasOwn(created.metadata,key)||created.metadata[key]!==value))
    fail(502,'sandbox_session_unverified');
  let url;try{url=new URL(created?.url);}catch{fail(502,'sandbox_session_unverified');}
  if(created?.livemode!==false||created?.mode!=='payment'||!sessionId.test(created?.id||'')||
    url.origin!=='https://checkout.stripe.com'||url.username||url.password||
    url.pathname!=='/c/pay/'+created.id||created?.automatic_tax?.enabled!==true||
    created?.currency!=='usd'||created?.amount_subtotal!==offer.amount||created?.amount_total!==offer.amount)
    fail(502,'sandbox_session_unverified');
  return json({schema:'jusspay/truthweaver-sandbox-checkout@v1',sessionId:created.id,url:created.url});
}

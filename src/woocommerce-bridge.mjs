function clean(value){return typeof value==='string'?value.trim():'';}

function parseConfig(env,fail){
  if(env.WOOCOMMERCE_BRIDGE_ENABLED!=='true')fail(503,'woocommerce_bridge_unavailable');
  const key=clean(env.WOOCOMMERCE_BRIDGE_KEY);
  const receiptKey=clean(env.WOOCOMMERCE_RECEIPT_KEY);
  const storeId=clean(env.WOOCOMMERCE_STORE_ID);
  const originValue=clean(env.WOOCOMMERCE_ORIGIN);
  if(!/^[A-Za-z0-9_-]{43,128}$/.test(key)||
     !/^[A-Za-z0-9_-]{43,128}$/.test(receiptKey)||
     constantEqual(key,receiptKey)||
     !/^[a-z0-9][a-z0-9_-]{0,31}$/.test(storeId))fail(503,'woocommerce_bridge_unavailable');
  let origin;
  try{
    const parsed=new URL(originValue);
    if(parsed.protocol!=='https:'||parsed.username||parsed.password||parsed.port||
       parsed.pathname!=='/'||parsed.search||parsed.hash||parsed.origin!==originValue)throw new Error();
    origin=parsed.origin;
  }catch{fail(503,'woocommerce_bridge_unavailable');}
  let products;
  try{products=JSON.parse(env.WOOCOMMERCE_PRODUCTS||'null');}catch{fail(503,'woocommerce_bridge_unavailable');}
  if(!Array.isArray(products)||products.length<1||products.length>32||
     products.some(product=>typeof product!=='string'||!/^[a-z0-9_]{1,80}$/.test(product))||
     new Set(products).size!==products.length)fail(503,'woocommerce_bridge_unavailable');
  return {key,receiptKey,storeId,origin,returnPath:'/checkout/jusspay',products:new Set(products)};
}

function validIntroConsent(value,plan){
  if(!value||typeof value!=='object'||Array.isArray(value))return false;
  const keys=['acceptsTerms','acceptsAutomaticRenewal','firstInvoiceAmountMinor','renewalAmountMinor','interval','termsUrl'];
  if(Object.keys(value).length!==keys.length||!keys.every(key=>Object.hasOwn(value,key)))return false;
  return value.acceptsTerms===true&&value.acceptsAutomaticRenewal===true&&
    value.firstInvoiceAmountMinor===100&&value.renewalAmountMinor===plan.unitAmount&&
    value.interval===plan.interval&&value.termsUrl===plan.termsUrl;
}

const receiptEncoder=new TextEncoder();
async function checkoutReceipt(config,input,checkoutSessionId){
  const key=await crypto.subtle.importKey('raw',receiptEncoder.encode(config.receiptKey),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  const payload=JSON.stringify(['jusspay-woocommerce-checkout-v2',config.storeId,input.customerRef,input.product,input.orderId,checkoutSessionId]);
  const signature=new Uint8Array(await crypto.subtle.sign('HMAC',key,receiptEncoder.encode(payload)));
  let binary='';for(const byte of signature)binary+=String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
}
function constantEqual(left,right){
  if(typeof left!=='string'||typeof right!=='string'||left.length!==right.length)return false;
  let difference=0;for(let i=0;i<left.length;i++)difference|=left.charCodeAt(i)^right.charCodeAt(i);
  return difference===0;
}

function validBody(input,operation){
  if(!input||typeof input!=='object'||Array.isArray(input))return false;
  const fields=operation==='checkout'
    ? ['product','customerRef','orderId','introConsent']
    : operation==='membership'
      ? ['product','customerRef','orderId','checkoutSessionId','checkoutReceipt']
      : ['product','customerRef'];
  if(Object.keys(input).length!==fields.length||!fields.every(key=>Object.hasOwn(input,key)))return false;
  if(typeof input.product!=='string'||!/^[a-z0-9_]{1,80}$/.test(input.product))return false;
  if(typeof input.customerRef!=='string'||!/^[A-Za-z0-9_-]{32,96}$/.test(input.customerRef))return false;
  if(operation==='checkout'||operation==='membership'){
    if(typeof input.orderId!=='string'||! /^[1-9][0-9]{0,19}$/.test(input.orderId))return false;
  }
  if(operation==='checkout'&&(!input.introConsent||typeof input.introConsent!=='object'||Array.isArray(input.introConsent)))return false;
  if(operation==='membership'&&(
    typeof input.checkoutSessionId!=='string'||!/^cs_(?:test|live)_[A-Za-z0-9_]+$/.test(input.checkoutSessionId)||
    typeof input.checkoutReceipt!=='string'||! /^[A-Za-z0-9_-]{43}$/.test(input.checkoutReceipt)))return false;
  return true;
}

export function createWooCommerceBridge({
  boundedText,digest,fail,json,introOffer,introEnabled,catalogOfferAvailable,plans,routeUser
}){
  return async function handleWooCommerceBridge(request,env,operation){
    try{
      if(!['offer','checkout','membership'].includes(operation))fail(404,'not_found');
      if(request.method!=='POST')fail(405,'method_not_allowed');
      if(new URL(request.url).search)fail(400,'invalid_request');
      const config=parseConfig(env,fail);
      const supplied=request.headers.get('authorization')?.match(/^Bearer ([A-Za-z0-9_-]{43,128})$/)?.[1];
      if(!supplied)fail(401,'authentication_required');
      const [expectedHash,suppliedHash]=await Promise.all([digest(config.key),digest(supplied)]);
      if(expectedHash.length!==suppliedHash.length)fail(401,'authentication_required');
      let difference=0;
      for(let i=0;i<expectedHash.length;i++)difference|=expectedHash.charCodeAt(i)^suppliedHash.charCodeAt(i);
      if(difference)fail(401,'authentication_required');

      let input;
      try{input=JSON.parse(await boundedText(request,4096));}catch(e){if(e?.status)throw e;fail(400,'invalid_request');}
      if(!validBody(input,operation))fail(400,'invalid_request');
      if(!config.products.has(input.product))fail(404,'product_not_available');

      const catalog=plans(env);
      const plan=Object.hasOwn(catalog,input.product)?catalog[input.product]:null;
      if(!plan||plan.intro?.tax?.behavior==='exclusive')fail(404,'product_not_available');
      if(operation==='checkout'&&!validIntroConsent(input.introConsent,plan))fail(400,'invalid_renewal_consent');
      const subject='woo:'+config.storeId+':'+input.customerRef;

      if(operation==='membership'){
        const expectedReceipt=await checkoutReceipt(config,input,input.checkoutSessionId);
        if(!constantEqual(expectedReceipt,input.checkoutReceipt))fail(403,'checkout_receipt_mismatch');
        const response=await routeUser(env,subject,'/checkout-proof',{
          product:input.product,
          checkoutSessionId:input.checkoutSessionId
        });
        if(!response.ok)return response;
        const payload=await response.json();
        const exactEntitlements=Array.isArray(payload?.entitlements)&&Array.isArray(plan.entitlements)&&
          plan.entitlements.length===payload.entitlements.length&&
          plan.entitlements.every(entitlement=>payload.entitlements.includes(entitlement));
        const active=payload?.product===input.product&&payload?.checkoutSessionId===input.checkoutSessionId&&
          payload?.status==='active'&&exactEntitlements&&Number.isSafeInteger(payload?.until)&&
          payload.until>Math.floor(Date.now()/1000);
        return json({product:input.product,status:active?'active':'processing',
          ...(active?{paidThrough:new Date(payload.until*1000).toISOString()}:{})});
      }

      if(env.PAYMENTS_ENABLED!=='true'||env.APPROVED_REFUND_POLICY!=='account_hold'||
         !introEnabled(env)||!plan?.intro?.tax||
         (input.product==='fcr'&&!catalogOfferAvailable(input.product,plan,env)))fail(503,'checkout_unavailable');

      if(operation==='offer')return json({product:input.product,...introOffer(plan,env)});

      const returnBase=config.returnPath.replace(/\/$/,'');
      const returnUrl=new URL(`${returnBase}/${input.orderId}`,config.origin);
      const response=await routeUser(env,subject,'/checkout',{
        product:input.product,
        introConsent:input.introConsent,
        returnAccountUrl:returnUrl.toString()
      });
      if(!response.ok)return response;
      const body=await response.json();
      let checkoutUrl;
      try{
        checkoutUrl=new URL(body?.url);
        if(checkoutUrl.origin!=='https://checkout.stripe.com'||checkoutUrl.username||checkoutUrl.password)throw new Error();
      }catch{fail(503,'checkout_response_unverified');}
      const checkoutSessionId=clean(body?.checkoutSessionId);
      if(!/^cs_(?:test|live)_[A-Za-z0-9_]+$/.test(checkoutSessionId))fail(503,'checkout_response_unverified');
      return json({product:input.product,orderId:input.orderId,url:checkoutUrl.toString(),checkoutSessionId,
        checkoutReceipt:await checkoutReceipt(config,input,checkoutSessionId)});
    }catch(error){
      return json({error:error?.status?error.message:'internal_error'},error?.status||500);
    }
  };
}

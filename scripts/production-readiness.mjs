import { catalogOfferAvailable, plans, PRODUCT_IDS } from '../src/worker.mjs';
import { fcrExclusiveMetadataEnabled, isFcrExclusive } from '../src/fcr-exclusive-intro.mjs';
import { readStableServing } from './cloudflare-serving-bindings.mjs';
// Read-only production control-plane checks. Never enable live payments from this report.
const REQUIRED_API_PATHS=['health*','webhook*','portal*','entitlements*','jbh/*','subscriptions/*','truthweaver/*','orders/*','version*','catalog*','checkout*','offer*'];
const has=(list,name,type,value)=>Array.isArray(list)&&list.filter(b=>b?.name===name).length===1&&list.some(b=>b.name===name&&b.type===type&&(value===undefined||(type==='plain_text'?b.text===value:b.service===value)));
const flag=(list,name,value='true')=>has(list,name,'plain_text',value);
const cred=(list,name)=>has(list,name,'secret_text');
const svc=(list,name,target)=>has(list,name,'service',target);
// Read only unique plain-text contract fields. Secret values are neither
// returned nor fabricated; the existing report distinguishes configuration
// presence from authenticated provider and live checkout evidence.
const offerFields=['APPROVED_PLANS','STRIPE_LIVE','INTRODUCTORY_OFFERS_ENABLED','LIVE_INTRODUCTORY_OFFERS_ENABLED',
  'FCR_INTRO_EXCLUSIVE_ENABLED','FCR_INTRO_EXCLUSIVE_MODE','FCR_INTRO_EXCLUSIVE_TERMS_URL',
  'FCR_INTRO_EXCLUSIVE_TAX_CODE','FCR_INTRO_EXCLUSIVE_TAX_REGISTRATION_ID','FCR_ENTITLEMENT_ISSUER',
  'FCR_ENTITLEMENT_CODE','FCR_ENTITLEMENT_BRIDGE_ENABLED'];
const offerMetadata=list=>Object.fromEntries(offerFields.filter(name=>has(list,name,'plain_text')).map(name=>[name,list.find(b=>b.name===name).text]));
const exclusiveFlagValid=list=>Array.isArray(list)&&(
  !list.some(b=>b?.name==='FCR_INTRO_EXCLUSIVE_ENABLED')||
  flag(list,'FCR_INTRO_EXCLUSIVE_ENABLED','true')||flag(list,'FCR_INTRO_EXCLUSIVE_ENABLED','false'));
const metadataOfferAvailable=(id,plan,env,list)=>{
  if(id==='fcr'&&!exclusiveFlagValid(list))return false;
  // A standard sandbox flag (even ambiguous metadata) cannot make a live
  // standard offer eligible. Existing absent/false metadata is unchanged.
  if(id==='fcr'&&!plan?.intro&&list.some(b=>b?.name==='FCR_STANDARD_SANDBOX_ENABLED')&&
    !flag(list,'FCR_STANDARD_SANDBOX_ENABLED','false'))return false;
  return isFcrExclusive(id,plan)
    ? env.STRIPE_LIVE==='true'&&fcrExclusiveMetadataEnabled(id,plan,env)&&cred(list,'STRIPE_SECRET_KEY')&&cred(list,'FCR_ENTITLEMENT_BRIDGE_KEY')
    : catalogOfferAvailable(id,plan,env);
};
const recurringApproved=list=>{
  if(!Array.isArray(list))return false;
  const b=list.filter(x=>x?.name==='APPROVED_PLANS');
  if(b.length!==1||b[0].type!=='plain_text')return false;
  try{
    const env=offerMetadata(list);
    const catalog=plans(env);
    const entries=Object.entries(catalog);
    // Match runtime catalog validation and require a published product mapping.
    // Neither syntactically valid IDs nor this report establish Stripe readiness.
    return entries.every(([id])=>Object.hasOwn(PRODUCT_IDS,id))&&
      entries.some(([id,plan])=>metadataOfferAvailable(id,plan,env,list));
  }catch{return false;}
};
const fcrCatalogChecks=list=>{
  const productMapped=Object.hasOwn(PRODUCT_IDS,'fcr');
  if(!Array.isArray(list))return {productMapped,catalogParsed:false,catalogPresent:false,entitlementMatches:false,offerEligible:false};
  const catalogs=list.filter(x=>x?.name==='APPROVED_PLANS');
  const entitlements=list.filter(x=>x?.name==='FCR_ENTITLEMENT_CODE');
  if(catalogs.length!==1||catalogs[0].type!=='plain_text'||
     entitlements.length!==1||entitlements[0].type!=='plain_text'||
     !/^fcr\.[a-z0-9_.-]{1,95}$/.test(entitlements[0].text||'')) {
    return {productMapped,catalogParsed:false,catalogPresent:false,entitlementMatches:false,offerEligible:false};
  }
  try{
    const env=offerMetadata(list);
    const catalog=plans(env);
    const plan=catalog.fcr;
    const catalogPresent=Boolean(plan);
    const entitlementMatches=Boolean(plan)&&Array.isArray(plan.entitlements)&&
      plan.entitlements.includes(entitlements[0].text);
    const offerEligible=Boolean(plan)&&metadataOfferAvailable('fcr',plan,env,list);
    return {productMapped,catalogParsed:true,catalogPresent,entitlementMatches,offerEligible};
  }catch{return {productMapped,catalogParsed:false,catalogPresent:false,entitlementMatches:false,offerEligible:false};}
};
const EXACT_SHA = /^[a-f0-9]{40}$/;
function validateExpectedReleaseSha(sha) {
  if (sha !== undefined && (typeof sha !== 'string' || !EXACT_SHA.test(sha))) {
    throw Error('An exact expected release SHA is required');
  }
}

export function auditJussPayProduction(input={}, {expectedReleaseSha}={}){
  validateExpectedReleaseSha(expectedReleaseSha);
  const {core=[],site=[],auth=[],receiver=[],storefront=[],routes=[],deployed={}}=input;
  const checks={};
  const add=(id,pass)=>{checks[id]=Boolean(pass);};
  add('public_worker_deployed',deployed['jusspay-public']===true);
  add('payment_worker_deployed',deployed.jusspay===true);
  add('auth_worker_deployed',deployed['jusspay-auth']===true);
  add('private_receiver_deployed',deployed['jbh-private-payment-control']===true);
  add('storefront_worker_deployed',deployed['jussbeautifulhair-site']===true);
  const matches=(pattern,script)=>Array.isArray(routes)&&routes.filter(r=>r?.pattern===pattern).length===1&&routes.some(r=>r.pattern===pattern&&r.script===script);
  add('public_route_misconfigured',matches('jusspay.jussco.company/*','jusspay-public'));
  for(const path of REQUIRED_API_PATHS)add('api_route_'+path.replace(/[^a-z0-9]+/g,'_').replace(/_$/,'')+'_misconfigured',matches('jusspay.jussco.company/'+path,'jusspay'));
  add('api_route_v1_misconfigured',matches('jusspay.jussco.company/v1/*','jusspay'));
  add('core_auth_service_missing',svc(core,'AUTH','jusspay-auth'));
  add('core_billing_store_missing',has(core,'BILLING','durable_object_namespace'));
  add('beauty_order_store_missing',has(core,'JBH_ORDERS','durable_object_namespace'));
  add('private_receiver_service_missing',svc(core,'JBH_PRIVATE_WORKER','jbh-private-payment-control'));
  add('release_sha_missing',has(core,'RELEASE_SHA','plain_text')&&core.some(b=>b.name==='RELEASE_SHA'&&/^[a-f0-9]{40}$/i.test(b.text||'')));
  add('site_auth_service_missing',svc(site,'AUTH','jusspay-auth'));
  add('auth_provider_binding_missing',(has(auth,'PROMPTOS_GOOGLE_CLIENT_ID','plain_text')&&auth.some(b=>b.name==='PROMPTOS_GOOGLE_CLIENT_ID'&&b.text?.length>0))||(has(auth,'SUPABASE_URL','plain_text')&&cred(auth,'SUPABASE_API_KEY')));
  const releaseShaMatch=expectedReleaseSha===undefined?null:has(core,'RELEASE_SHA','plain_text',expectedReleaseSha);
  if(releaseShaMatch!==null)add('release_sha_mismatch',releaseShaMatch);
  add('subscription_mode_disabled',flag(core,'STRIPE_LIVE'));
  add('subscription_checkout_disabled',flag(core,'PAYMENTS_ENABLED'));
  add('subscription_catalog_empty',recurringApproved(core));
  add('subscription_refund_policy_missing',flag(core,'APPROVED_REFUND_POLICY','account_hold'));
  add('subscription_app_origin_missing',flag(core,'APP_ORIGIN','https://jusspay.jussco.company'));
  const fcrCatalog=fcrCatalogChecks(core);
  add('fcr_entitlement_product_mapping_present',fcrCatalog.productMapped);
  add('fcr_entitlement_catalog_parsed',fcrCatalog.catalogParsed);
  add('fcr_entitlement_catalog_available',fcrCatalog.catalogPresent);
  add('fcr_entitlement_code_matches_plan',fcrCatalog.entitlementMatches);
  add('fcr_entitlement_offer_eligible',fcrCatalog.offerEligible);
  add('fcr_entitlement_exclusive_flag_invalid',exclusiveFlagValid(core));
  const fcrOfferEnv=offerMetadata(core);
  let exclusiveRequested=fcrOfferEnv.FCR_INTRO_EXCLUSIVE_ENABLED==='true';
  try{exclusiveRequested ||= isFcrExclusive('fcr',JSON.parse(fcrOfferEnv.APPROVED_PLANS||'{}')?.fcr);}catch{}
  if(exclusiveRequested){
    add('fcr_entitlement_exclusive_enabled',flag(core,'FCR_INTRO_EXCLUSIVE_ENABLED'));
    add('fcr_entitlement_exclusive_mode_live',flag(core,'FCR_INTRO_EXCLUSIVE_MODE','live'));
    add('fcr_entitlement_exclusive_terms_present',typeof fcrOfferEnv.FCR_INTRO_EXCLUSIVE_TERMS_URL==='string'&&fcrOfferEnv.FCR_INTRO_EXCLUSIVE_TERMS_URL.length>0);
    add('fcr_entitlement_exclusive_tax_code_present',/^txcd_[0-9]{8}$/.test(fcrOfferEnv.FCR_INTRO_EXCLUSIVE_TAX_CODE||''));
    add('fcr_entitlement_exclusive_tax_registration_present',/^taxreg_[A-Za-z0-9]+$/.test(fcrOfferEnv.FCR_INTRO_EXCLUSIVE_TAX_REGISTRATION_ID||''));
  }
  add('fcr_entitlement_bridge_disabled',flag(core,'FCR_ENTITLEMENT_BRIDGE_ENABLED'));
  add('fcr_entitlement_bridge_key_missing',cred(core,'FCR_ENTITLEMENT_BRIDGE_KEY'));
  add('fcr_entitlement_issuer_missing',has(core,'FCR_ENTITLEMENT_ISSUER','plain_text')&&core.some(b=>b.name==='FCR_ENTITLEMENT_ISSUER'&&/^https:\/\/[a-z0-9-]+\.supabase\.co\/auth\/v1$/.test(b.text||'')));
  add('fcr_entitlement_code_missing',has(core,'FCR_ENTITLEMENT_CODE','plain_text')&&core.some(b=>b.name==='FCR_ENTITLEMENT_CODE'&&/^fcr\.[a-z0-9_.-]{1,95}$/.test(b.text||'')));
  add('subscription_stripe_key_missing',cred(core,'STRIPE_SECRET_KEY'));
  add('subscription_webhook_key_missing',cred(core,'STRIPE_WEBHOOK_SECRET'));
  add('subscription_api_version_missing',cred(core,'STRIPE_API_VERSION')||(has(core,'STRIPE_API_VERSION','plain_text')&&core.some(b=>b.name==='STRIPE_API_VERSION'&&typeof b.text==='string'&&b.text.trim().length>0)));
  add('beauty_orders_disabled',flag(core,'JBH_ORDERS_ENABLED'));
  add('beauty_mode_disabled',flag(core,'JBH_STRIPE_LIVE'));
  add('beauty_legacy_approval_not_disabled',flag(core,'JBH_LIVE_CHARGES_APPROVED','false'));
  add('beauty_founder_approval_binding_missing',cred(core,'JBH_FOUNDER_LIVE_APPROVAL'));
  add('beauty_emergency_state_binding_missing',cred(core,'JBH_LIVE_EMERGENCY_STATE'));
  add('beauty_catalog_missing',cred(core,'JBH_CATALOG'));
  add('beauty_shipping_missing',cred(core,'JBH_SHIPPING'));
  add('beauty_authority_missing',cred(core,'JBH_VENDOR_SALES_AUTHORITY'));
  add('beauty_owner_access_missing',cred(core,'JBH_OWNER_KEY'));
  add('beauty_storefront_key_missing',cred(core,'JBH_STOREFRONT_KEY'));
  add('beauty_stripe_key_missing',cred(core,'JBH_STRIPE_SECRET_KEY'));
  add('beauty_webhook_key_missing',cred(core,'JBH_STRIPE_WEBHOOK_SECRET'));
  add('beauty_api_version_missing',cred(core,'JBH_STRIPE_API_VERSION'));
  add('beauty_automatic_tax_off',flag(core,'JBH_AUTOMATIC_TAX_ENABLED'));
  add('beauty_persistent_prices_off',flag(core,'JBH_PERSISTENT_PRICES_ENABLED'));
  add('beauty_price_map_missing',cred(core,'JBH_STRIPE_PRICE_MAP'));
  add('beauty_private_receipts_off',flag(core,'JBH_PRIVATE_LIVE_RECEIPTS_ENABLED'));
  add('beauty_private_receipt_key_missing',cred(core,'JBH_PRIVATE_LIVE_RECEIPT_SECRET'));
  add('private_receiver_disabled',flag(receiver,'JBH_JUSSPAY_LIVE_RECEIPTS_ENABLED'));
  add('private_receiver_key_missing',cred(receiver,'JBH_JUSSPAY_LIVE_RECEIPT_SECRET'));
  add('private_receiver_database_unconfigured',cred(receiver,'DATABASE_URL'));
  add('private_receiver_authority_database_unconfigured',cred(receiver,'JBH_LIVE_AUTHORITY_DATABASE_URL'));
  add('private_receiver_return_service_missing',svc(receiver,'JUSSPAY','jusspay'));
  add('storefront_provider_mismatch',flag(storefront,'JBH_COMMERCE_PROVIDER','jusspay'));
  add('storefront_live_off',flag(storefront,'JBH_JUSSPAY_LIVE_ENABLED'));
  add('storefront_service_missing',svc(storefront,'JBH_JUSSPAY','jusspay'));
  add('storefront_variant_skus_missing',cred(storefront,'JBH_JUSSPAY_VARIANT_SKUS'));
  add('storefront_credential_missing',cred(storefront,'JBH_JUSSPAY_STOREFRONT_KEY'));
  add('storefront_approved_offers_missing',cred(storefront,'JBH_STRIPE_APPROVED_OFFERS'));
  add('storefront_commerce_mode_missing',cred(storefront,'JBH_STRIPE_COMMERCE_MODE'));
  const blockers=Object.entries(checks).filter(([,ok])=>!ok).map(([id])=>id);
  const subscriptionDependencies=new Set([
    'public_worker_deployed','payment_worker_deployed','auth_worker_deployed',
    'public_route_misconfigured','release_sha_missing','release_sha_mismatch',
    'core_auth_service_missing','core_billing_store_missing','auth_provider_binding_missing','site_auth_service_missing',
    ...['health','webhook','portal','entitlements','version','catalog','checkout','offer'].map(path=>'api_route_'+path+'_misconfigured')
  ]);
  const subscriptionConfigurationReady=!Object.entries(checks).some(([id,ok])=>!ok&&(id.startsWith('subscription_')||subscriptionDependencies.has(id)));
  const beautyConfigurationReady=releaseShaMatch!==false&&!Object.entries(checks).some(([id,ok])=>!ok&&(/^(beauty_|private_receiver_|storefront_)/.test(id)));
  const fcrConfigurationReady=!Object.entries(checks).some(([id,ok])=>!ok&&
    (id.startsWith('fcr_entitlement_')||id.startsWith('subscription_')||subscriptionDependencies.has(id)));
  return {schema:'jusspay/production-readiness@v1',readOnly:true,releaseShaMatch,configurationReady:blockers.length===0,restV1RouteConfigured:checks.api_route_v1_misconfigured,subscriptionConfigurationReady,beautyConfigurationReady,fcrConfigurationReady,checks,blockers,billingStatusVerified:false,providerVerified:false,customerCheckoutVerified:false,supplierHandoffVerified:false,effectiveAuthorityVerified:false,taxPolicyVerified:false,liveChargingVerified:false};
}
export async function fetchJussPayProduction({accountId,zoneId,token,expectedReleaseSha,fetchImpl=fetch}){
  validateExpectedReleaseSha(expectedReleaseSha);
  if(!/^[a-f0-9]{32}$/i.test(accountId||'')||!/^[a-f0-9]{32}$/i.test(zoneId||'')||!token)throw Error('Missing read-only Cloudflare credentials and IDs');
  async function get(path){const r=await fetchImpl('https://api.cloudflare.com/client/v4'+path,{headers:{authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(15000)});if(!r.ok)throw Error('Cloudflare read returned HTTP '+r.status);const j=await r.json();if(j.success!==true)throw Error('Cloudflare read rejected');return j.result;}
  const base='/accounts/'+accountId+'/workers/scripts/';
  const names={core:'jusspay',site:'jusspay-public',auth:'jusspay-auth',receiver:'jbh-private-payment-control',storefront:'jussbeautifulhair-site'};
  const state={deployed:{}};
  const workerResults=await Promise.all(Object.entries(names).map(async ([key,name])=>{
    try {
      const {bindings,versionId,deploymentId}=await readStableServing(suffix=>get(base+suffix),name);
      return {key,name,bindings,present:true,serving:{verified:true,deploymentId,versionId}};
    }catch{return {key,name,bindings:[],present:false,serving:{verified:false}};}
  }));
  for(const r of workerResults){state[r.key]=r.bindings;state.deployed[r.name]=r.present;}
  try{state.routes=await get('/zones/'+zoneId+'/workers/routes');}catch{state.routes=[];}
  return {...auditJussPayProduction(state,{expectedReleaseSha}),bindingEvidence:'serving-version',
    servingWorkers:Object.fromEntries(workerResults.map(({name,serving})=>[name,serving]))};
}
if(process.argv[1] && import.meta.url === new URL('file://'+process.argv[1]).href){
  fetchJussPayProduction({accountId:process.env.CF_ACCOUNT_ID,zoneId:process.env.CF_ZONE_ID,token:process.env.CF_READ_TOKEN,expectedReleaseSha:process.env.EXPECTED_RELEASE_SHA??process.env.GITHUB_SHA??''})
    .then(report=>{console.log(JSON.stringify(report,null,2));if(!report.configurationReady)process.exitCode=1;})
    .catch(()=>{console.error('Read-only production verification failed; no settings changed.');process.exitCode=1;});
}

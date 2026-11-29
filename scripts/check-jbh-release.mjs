import { pathToFileURL } from 'node:url';
import { readStableServing } from './cloudflare-serving-bindings.mjs';
// Do not guess a storefront Worker name; the operator must identify its actual runtime.
export function storefrontWorkerName(value){return typeof value==='string'&&/^[a-z0-9_][a-z0-9_-]{0,62}$/.test(value)?value:null;}
export function checkRelease(core,store,sha,receiver=[]){
  const one=(rows,name,type,value)=>{const a=rows.filter(b=>b.name===name);return a.length===1&&a[0].type===type&&(value===undefined||a[0].text===value);};
  const flag=(rows,name,value='true')=>one(rows,name,'plain_text',value);
  const secret=(rows,name)=>one(rows,name,'secret_text');
  const service=(rows,name,target)=>one(rows,name,'service')&&rows.some(b=>b.name===name&&b.service===target&&b.environment==='production');
  const checks={releaseMatches:/^[a-f0-9]{40}$/.test(sha)&&flag(core,'RELEASE_SHA',sha),ordersEnabled:flag(core,'JBH_ORDERS_ENABLED'),beautyLiveMode:flag(core,'JBH_STRIPE_LIVE'),legacyApprovalDisabled:flag(core,'JBH_LIVE_CHARGES_APPROVED','false'),founderApprovalBinding:secret(core,'JBH_FOUNDER_LIVE_APPROVAL'),emergencyStateBinding:secret(core,'JBH_LIVE_EMERGENCY_STATE'),persistentPricing:flag(core,'JBH_PERSISTENT_PRICES_ENABLED'),automaticTaxEnabled:flag(core,'JBH_AUTOMATIC_TAX_ENABLED'),catalogBinding:secret(core,'JBH_CATALOG'),priceMapBinding:secret(core,'JBH_STRIPE_PRICE_MAP'),vendorAuthorityBinding:secret(core,'JBH_VENDOR_SALES_AUTHORITY'),webhookSecretBinding:secret(core,'JBH_STRIPE_WEBHOOK_SECRET'),privateLiveReceiptsEnabled:flag(core,'JBH_PRIVATE_LIVE_RECEIPTS_ENABLED'),privateLiveReceiptSecretBinding:secret(core,'JBH_PRIVATE_LIVE_RECEIPT_SECRET'),privateWorkerBinding:service(core,'JBH_PRIVATE_WORKER','jbh-private-payment-control'),privateReceiverEnabled:flag(receiver,'JBH_JUSSPAY_LIVE_RECEIPTS_ENABLED'),privateReceiverSecretBinding:secret(receiver,'JBH_JUSSPAY_LIVE_RECEIPT_SECRET'),privateReceiverDatabaseBinding:secret(receiver,'DATABASE_URL'),independentAuthorityDatabaseBinding:secret(receiver,'JBH_LIVE_AUTHORITY_DATABASE_URL'),privateReceiverServiceBinding:service(receiver,'JUSSPAY','jusspay'),storefrontProvider:flag(store,'JBH_COMMERCE_PROVIDER','jusspay'),storefrontLive:flag(store,'JBH_JUSSPAY_LIVE_ENABLED'),storefrontSkuBinding:secret(store,'JBH_JUSSPAY_VARIANT_SKUS'),storefrontServiceBinding:service(store,'JBH_JUSSPAY','jusspay'),storefrontCredentialBinding:secret(store,'JBH_JUSSPAY_STOREFRONT_KEY'),storefrontApprovedOffersBinding:secret(store,'JBH_STRIPE_APPROVED_OFFERS'),storefrontCommerceModeBinding:secret(store,'JBH_STRIPE_COMMERCE_MODE')};
  return {readOnly:true,configurationComplete:Object.values(checks).every(Boolean),effectiveAuthorityVerified:false,taxPolicyVerified:false,providerVerified:false,receiptSchemaVerified:false,supplierHandoffVerified:false,storefrontModeVerified:false,checks};
}
async function main(){
  const {CF_ACCOUNT_ID,CF_READ_TOKEN,EXPECTED_RELEASE_SHA,CF_STOREFRONT_WORKER}=process.env;
  if(!/^[a-f0-9]{32}$/.test(CF_ACCOUNT_ID||'')||!CF_READ_TOKEN||!/^[a-f0-9]{40}$/.test(EXPECTED_RELEASE_SHA||''))throw Error('Missing or invalid read-only verification configuration');
  async function read(path){
    const r=await fetch(`https://api.cloudflare.com/client/v4/accounts/${CF_ACCOUNT_ID}/workers/scripts/${path}`,{
      headers:{Authorization:`Bearer ${CF_READ_TOKEN}`},redirect:'error',signal:AbortSignal.timeout(15000)
    });
    if(!r.ok)throw Error('Cloudflare read failed');
    const j=await r.json();
    if(j.success!==true)throw Error('Invalid Cloudflare response');
    return j.result;
  }
  const target=storefrontWorkerName(CF_STOREFRONT_WORKER);
  const serving=name=>name?readStableServing(read,name).catch(()=>null):null;
  const [core,store,receiver]=await Promise.all([serving('jusspay'),serving(target),serving('jbh-private-payment-control')]);
  const receipt={...checkRelease(core?.bindings||[],store?.bindings||[],EXPECTED_RELEASE_SHA,receiver?.bindings||[]),
    bindingEvidence:'serving-version',coreRead:!!core,storefrontRead:!!store,privateReceiverRead:!!receiver,
    coreVersionId:core?.versionId||null,storefrontVersionId:store?.versionId||null,privateReceiverVersionId:receiver?.versionId||null};
  console.log(JSON.stringify(receipt,null,2));if(!receipt.configurationComplete)process.exitCode=1;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(()=>{console.error('Release verification failed; no settings changed.');process.exitCode=1;});

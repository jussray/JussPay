import { pathToFileURL } from 'node:url';
export function checkRelease(core,store,sha){
  const one=(rows,name,type,value)=>{const a=rows.filter(b=>b.name===name);return a.length===1&&a[0].type===type&&(value===undefined||a[0].text===value);};
  const flag=(rows,name,value='true')=>one(rows,name,'plain_text',value);
  const secret=(rows,name)=>one(rows,name,'secret_text');
  const checks={releaseMatches:/^[a-f0-9]{40}$/.test(sha)&&flag(core,'RELEASE_SHA',sha),ordersEnabled:flag(core,'JBH_ORDERS_ENABLED'),beautyLiveMode:flag(core,'JBH_STRIPE_LIVE'),chargeApproval:flag(core,'JBH_LIVE_CHARGES_APPROVED'),persistentPricing:flag(core,'JBH_PERSISTENT_PRICES_ENABLED'),catalogBinding:secret(core,'JBH_CATALOG'),priceMapBinding:secret(core,'JBH_STRIPE_PRICE_MAP'),vendorAuthorityBinding:secret(core,'JBH_VENDOR_SALES_AUTHORITY'),webhookSecretBinding:secret(core,'JBH_STRIPE_WEBHOOK_SECRET'),storefrontProvider:flag(store,'JBH_COMMERCE_PROVIDER','jusspay'),storefrontLive:flag(store,'JBH_JUSSPAY_LIVE_ENABLED'),storefrontSkuBinding:secret(store,'JBH_JUSSPAY_VARIANT_SKUS')};
  return {readOnly:true,configurationComplete:Object.values(checks).every(Boolean),providerVerified:false,checks};
}
async function main(){
  const {CF_ACCOUNT_ID,CF_READ_TOKEN,EXPECTED_RELEASE_SHA}=process.env;
  if(!/^[a-f0-9]{32}$/.test(CF_ACCOUNT_ID||'')||!CF_READ_TOKEN||!/^[a-f0-9]{40}$/.test(EXPECTED_RELEASE_SHA||''))throw Error('Missing or invalid read-only verification configuration');
  async function settings(name){const r=await fetch(`https://api.cloudflare.com/client/v4/accounts/${CF_ACCOUNT_ID}/workers/scripts/${name}/settings`,{headers:{Authorization:`Bearer ${CF_READ_TOKEN}`},signal:AbortSignal.timeout(15000)});if(!r.ok)throw Error(`Settings read failed: ${r.status}`);const j=await r.json();if(j.success!==true||!Array.isArray(j.result?.bindings))throw Error('Invalid settings response');return j.result.bindings;}
  const [core,store]=await Promise.all([settings('jusspay'),settings('jussbeautifulhair-site')]);
  const receipt=checkRelease(core,store,EXPECTED_RELEASE_SHA);console.log(JSON.stringify(receipt,null,2));if(!receipt.configurationComplete)process.exitCode=1;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(()=>{console.error('Release verification failed; no settings changed.');process.exitCode=1;});

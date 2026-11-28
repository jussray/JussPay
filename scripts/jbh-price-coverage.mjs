import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';

const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const priceId=/^price_[A-Za-z0-9]+$/;
const skuId=/^[A-Z0-9][A-Z0-9-]{1,63}$/;

// Price identity is NOT SKU identity. Returns aggregate facts only; never creates
// prices, infers SKU mappings, changes configuration or authorizes live charging.
export function auditPriceCoverage(exported,live){
  if(typeof live!=='boolean'||!obj(exported)||!Array.isArray(exported.data)||exported.has_more!==false)
    throw Error('Complete Stripe price export and explicit mode required');
  const seen=new Set(),amounts=new Map();
  let active=0, fullyTagged=0, partiallyTagged=0, conflictingTags=0, unspecifiedTax=0;
  for(const p of exported.data){
    if(!obj(p)||!priceId.test(p.id||'')||seen.has(p.id)||p.livemode!==live||
      !Number.isSafeInteger(p.unit_amount)||p.unit_amount<0||!/^[a-z]{3}$/.test(p.currency||'')||
      !['one_time','recurring'].includes(p.type))throw Error('Invalid, duplicate, or wrong-mode price');
    seen.add(p.id);
    if(p.active===true)active++;
    const tags=[p.lookup_key,p.metadata?.jbh_sku,p.metadata?.sku].filter(x=>x!==null&&x!==undefined&&x!=='');
    if(tags.length&&(!tags.every(x=>typeof x==='string'&&skuId.test(x))||new Set(tags).size>1))conflictingTags++;
    else if(p.lookup_key&&p.metadata?.jbh_sku&&p.lookup_key===p.metadata.jbh_sku)fullyTagged++;
    else if(tags.length)partiallyTagged++;
    if(p.tax_behavior==='unspecified'||p.tax_behavior==null)unspecifiedTax++;
    const key=p.currency+':'+p.unit_amount;
    amounts.set(key,(amounts.get(key)||0)+1);
  }
  const shared=[...amounts.values()].filter(count=>count>1);
  return {
    schema:'jbh-stripe-price-coverage@v1',readOnly:true,mode:live?'live':'sandbox',
    totalPrices:seen.size,activePrices:active,fullySkuTagged:fullyTagged,
    partiallySkuTagged:partiallyTagged,conflictingSkuTags:conflictingTags,
    uniqueCurrencyAmounts:amounts.size,sharedAmountGroups:shared.length,
    pricesSharingAnAmount:shared.reduce((sum,n)=>sum+n,0),unspecifiedTaxBehavior:unspecifiedTax,
    verifiedCatalogMapping:false,providerHandoffVerified:false,
    automaticMappingAllowed:false
  };
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    const [mode,path,...extra]=process.argv.slice(2);
    if(!['live','sandbox'].includes(mode)||!path||extra.length)throw Error('Usage: node scripts/jbh-price-coverage.mjs live|sandbox complete-prices.json');
    console.log(JSON.stringify(auditPriceCoverage(JSON.parse(readFileSync(path,'utf8')),mode==='live'),null,2));
  }catch(e){console.error(e.message);process.exitCode=1;}
}

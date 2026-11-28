import test from 'node:test';
import assert from 'node:assert/strict';
import {auditPriceCoverage} from '../scripts/jbh-price-coverage.mjs';
const p=(id,amount,extra={})=>({id,product:'prod_test',unit_amount:amount,currency:'usd',type:'one_time',active:true,livemode:true,lookup_key:null,metadata:{},tax_behavior:'exclusive',...extra});
const audit=(rows,has_more=false)=>auditPriceCoverage({data:rows,has_more},true);
test('price amounts never create SKU approvals',()=>{
 const r=audit([p('price_a',7500),p('price_b',7500),p('price_c',8500)]);
 assert.equal(r.totalPrices,3);
 assert.equal(r.sharedAmountGroups,1);
 assert.equal(r.pricesSharingAnAmount,2);
 assert.equal(r.fullySkuTagged,0);
 assert.equal(r.automaticMappingAllowed,false);
 assert.equal(r.verifiedCatalogMapping,false);
});
test('exact and partial tags are different, conflicts are counted',()=>{
 const r=audit([
   p('price_a',7500,{lookup_key:'SKU-1',metadata:{jbh_sku:'SKU-1'}}),
   p('price_b',9000,{lookup_key:'SKU-2'}),
   p('price_c',8500,{lookup_key:'SKU-3',metadata:{jbh_sku:'WRONG-3'}}),
 ]);
 assert.equal(r.fullySkuTagged,1);
 assert.equal(r.partiallySkuTagged,1);
 assert.equal(r.conflictingSkuTags,1);
 assert.equal(r.automaticMappingAllowed,false);
});
test('incomplete exports, cross-mode records and duplicated IDs fail closed',()=>{
 assert.throws(()=>audit([p('price_a',7500)],true));
 assert.throws(()=>audit([p('price_a',7500),p('price_a',7500)]));
 assert.throws(()=>audit([p('price_a',7500,{livemode:false})]));
 assert.throws(()=>auditPriceCoverage({data:[],has_more:false},'live'));
});
test('counts unspecified tax separately without presuming tax legality',()=>{
 const r=audit([p('price_a',7500,{tax_behavior:'unspecified'}),p('price_b',8500)]);
 assert.equal(r.unspecifiedTaxBehavior,1);
 assert.equal(r.providerHandoffVerified,false);
 assert.ok(!JSON.stringify(r).includes('prod_test'));
});

import test from 'node:test';
import assert from 'node:assert/strict';
import worker,{PRODUCTS,PRODUCT_IDS,PROTECT_LIVE_PLANS,plans} from '../src/worker.mjs';

test('Protect live plans are prepared at the founder amounts in the catalog layer',()=>{
  assert.deepEqual(Object.keys(PROTECT_LIVE_PLANS),['protect_one','protect_two','protect_one_business','protect_two_business']);
  assert.equal(PROTECT_LIVE_PLANS.protect_one.unitAmount,499);
  assert.equal(PROTECT_LIVE_PLANS.protect_two.unitAmount,1900);
  assert.equal(PROTECT_LIVE_PLANS.protect_one_business.unitAmount,999);
  assert.equal(PROTECT_LIVE_PLANS.protect_two_business.unitAmount,2900);
  for(const key of Object.keys(PROTECT_LIVE_PLANS)){
    assert.equal(PROTECT_LIVE_PLANS[key].currency,'usd');
    assert.equal(PROTECT_LIVE_PLANS[key].interval,'month');
    assert.ok(Object.hasOwn(PRODUCTS,key));
    // No live Stripe product exists for a Protect key yet: no ID is invented.
    assert.equal(Object.hasOwn(PRODUCT_IDS,key),false);
  }
});

test('Protect live plans stay fail-closed until a gated publish step configures them',async()=>{
  const catalog=await (await worker.fetch(new Request('https://billing.example/catalog'),{})).json();
  assert.equal(catalog.length,Object.keys(PRODUCTS).length - 1);
  const protect=catalog.filter(x=>x.id.startsWith('protect_'));
  assert.equal(protect.length,4);
  for(const entry of protect){
    assert.equal(entry.purchaseStatus,'unavailable');
    assert.equal(entry.offerConfigured,false);
    assert.equal('unitAmount' in entry,false);
  }
  // With nothing approved, the plans() contract carries no Protect entry, so
  // the checkout route can only refuse them (product_not_available).
  assert.deepEqual(plans({APPROVED_PLANS:'{}'}),{});
  // An APPROVED_PLANS entry without a real price ID is rejected outright.
  assert.throws(()=>plans({APPROVED_PLANS:JSON.stringify({protect_one:{approved:true,priceId:'',unitAmount:499,currency:'usd',interval:'month',termsUrl:'https://protect.jussco.company/terms.html',entitlements:['protect.one']}})}),/unapproved_catalog/);
});

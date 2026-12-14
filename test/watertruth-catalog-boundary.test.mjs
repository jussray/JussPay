import test from 'node:test';
import assert from 'node:assert/strict';
import worker, { PRODUCTS, PRODUCT_IDS, plans, stripeConfiguration } from '../src/worker.mjs';
import { merchantRoute } from '../src/merchant-routes.mjs';

const env={STRIPE_LIVE:'true',PAYMENTS_ENABLED:'false',APPROVED_PLANS:'{}'};
const origin='https://jusspay.jussco.company';

test('WaterTruth has one unavailable catalog mapping without payment authority', async()=>{
  assert.deepEqual(merchantRoute('watertruth'),{merchant:'jussco',lane:'mapping-only',activationAuthorized:false});
  assert.equal(PRODUCTS.watertruth,'WaterTruth');
  assert.equal(Object.hasOwn(PRODUCT_IDS,'watertruth'),false);
  for(const path of ['/catalog','/v1/catalog']){
    const response=await worker.fetch(new Request(origin+path),env);
    assert.equal(response.status,200,path);
    const rows=(await response.json()).filter(row=>row.id==='watertruth');
    assert.deepEqual(rows,[{id:'watertruth',name:'WaterTruth',purchaseStatus:'unavailable',providerAvailabilityVerified:false,offerConfigured:false}]);
  }
});

test('WaterTruth remains ineligible for paid plans and provider mappings in either mode',()=>{
  const fixture={approved:true,priceId:'price_Fixture',unitAmount:100,currency:'usd',interval:'month',entitlements:['fixture'],termsUrl:'https://example.invalid/terms'};
  for(const mode of ['true','false']){
    assert.throws(()=>plans({STRIPE_LIVE:mode,APPROVED_PLANS:JSON.stringify({watertruth:fixture})}),/unapproved_catalog/);
  }
  assert.throws(()=>stripeConfiguration({STRIPE_LIVE:'false',TEST_STRIPE_CONFIG:JSON.stringify({
    approved:true,accountId:'acct_SyntheticWaterTruthFixture',verificationReceipt:'local-fixture',products:{watertruth:'prod_Fixture'}
  })}),/sandbox_mapping_required/);
});

test('both checkout versions remain disabled for the WaterTruth catalog entry',async()=>{
  for(const path of ['/checkout','/v1/checkout']){
    const response=await worker.fetch(new Request(origin+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({product:'watertruth'})}),env);
    assert.equal(response.status,503);
    assert.deepEqual(await response.json(),{error:'payments_disabled'});
  }
});

test('authenticated requests cannot open a billing account for mapping-only checkout', async()=>{
  let billingCalls=0;
  const billingEnabled={
    ...env,PAYMENTS_ENABLED:'true',APP_ORIGIN:'https://example.invalid',
    STRIPE_SECRET_KEY:'fixture-not-a-provider-key',STRIPE_WEBHOOK_SECRET:'fixture',
    STRIPE_API_VERSION:'fixture',
    AUTH:{fetch:async()=>Response.json({audience:'jusspay',subject:'fixture-user',expiresAt:Date.now()/1000+60})},
    BILLING:{idFromName(){billingCalls++;throw new Error('billing must not be reached');}},
  };
  for(const product of ['watertruth','storyengine']){
    for(const path of ['/checkout','/v1/checkout']){
      const response=await worker.fetch(new Request(origin+path,{method:'POST',
        headers:{authorization:'Bearer local-fixture','content-type':'application/json'},
        body:JSON.stringify({product}),
      }),billingEnabled);
      assert.equal(response.status,409,path);
      assert.deepEqual(await response.json(),{error:'product_not_available'});
    }
  }
  assert.equal(billingCalls,0);
});

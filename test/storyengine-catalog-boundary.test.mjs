import test from 'node:test';
import assert from 'node:assert/strict';
import worker,{PRODUCTS,PRODUCT_IDS,plans,stripeConfiguration} from '../src/worker.mjs';
import {merchantRoute} from '../src/merchant-routes.mjs';

const env={STRIPE_LIVE:'true',PAYMENTS_ENABLED:'false',APPROVED_PLANS:'{}'};
const origin='https://jusspay.jussco.company';

test('StoryEngine appears in both public catalog versions only as an unavailable mapped product',async()=>{
  assert.equal(merchantRoute('storyengine').lane,'mapping-only');
  assert.equal(merchantRoute('storyengine').activationAuthorized,false);
  assert.equal(PRODUCTS.storyengine,'StoryEngine');
  assert.equal(Object.hasOwn(PRODUCT_IDS,'storyengine'),false);
  for(const endpoint of ['/catalog','/v1/catalog']){
    const response=await worker.fetch(new Request(origin+endpoint),env);
    assert.equal(response.status,200,endpoint);
    const items=await response.json();
    const matches=items.filter(item=>item.id==='storyengine');
    assert.equal(matches.length,1,endpoint);
    assert.deepEqual(matches[0],{
      id:'storyengine',name:'StoryEngine',
      purchaseStatus:'unavailable',providerAvailabilityVerified:false,offerConfigured:false
    });
  }
});

test('a fabricated approved StoryEngine plan is rejected before provider checkout',()=>{
  const injected={approved:true,priceId:'price_fake',unitAmount:1900,
    currency:'usd',interval:'month',entitlements:['storyengine.paid'],
    termsUrl:'https://storyengine.jussco.company/terms'};
  assert.throws(()=>plans({APPROVED_PLANS:JSON.stringify({storyengine:injected}),STRIPE_LIVE:'true'}),
    /unapproved_catalog/);
});

test('StoryEngine checkout stays disabled in original and v1 API',async()=>{
  for(const endpoint of ['/checkout','/v1/checkout']){
    const response=await worker.fetch(new Request(origin+endpoint,{
      method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({product:'storyengine'})
    }),env);
    assert.equal(response.status,503,endpoint);
    assert.deepEqual(await response.json(),{error:'payments_disabled'});
  }
});


test('sandbox product ID mapping cannot smuggle StoryEngine into checkout',()=>{
  const env={STRIPE_LIVE:'false',TEST_STRIPE_CONFIG:JSON.stringify({
    approved:true,accountId:'acct_SyntheticStoryFixture',
    verificationReceipt:'isolated-test-only',products:{storyengine:'prod_Fabricated'}
  })};
  assert.throws(()=>stripeConfiguration(env),/sandbox_mapping_required/);
});

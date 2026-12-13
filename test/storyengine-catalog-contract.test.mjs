import test from 'node:test';
import assert from 'node:assert/strict';
import worker, { PRODUCTS, plans, stripeConfiguration } from '../src/worker.mjs';
import { merchantRoute } from '../src/merchant-routes.mjs';

// Contract: StoryEngine has an existing application and an attributed merchant,
// but no verified subscription, provider fulfillment, or approved payment plan.
test('StoryEngine appears in the catalog as mapping-only and never announces a purchasable offer', async () => {
  assert.equal(PRODUCTS.storyengine, 'StoryEngine');
  assert.deepEqual(merchantRoute('storyengine'), {
    merchant: 'jussco', lane: 'mapping-only', activationAuthorized: false
  });
  const response = await worker.fetch(new Request('https://billing.example/catalog'), {});
  assert.equal(response.status, 200);
  const items = await response.json();
  const story = items.filter(item => item.id === 'storyengine');
  assert.equal(story.length, 1);
  assert.equal(story[0].name, 'StoryEngine');
  assert.equal(story[0].purchaseStatus, 'unavailable');
  assert.equal(story[0].providerAvailabilityVerified, false);
  assert.equal(story[0].offerConfigured, false);
  for (const field of ['unitAmount', 'currency', 'interval', 'priceId', 'checkoutUrl']) {
    assert.equal(Object.hasOwn(story[0], field), false);
  }
});

test('a fabricated StoryEngine price cannot authorize live or test mode checkout', async () => {
  const fake = {approved:true, priceId:'price_storyfake', unitAmount:1000,
    currency:'usd', interval:'month', termsUrl:'https://merchant.example/terms',
    entitlements:['storyengine.membership']};
  assert.throws(() => plans({APPROVED_PLANS:JSON.stringify({storyengine:fake})}), /unapproved_catalog/);
  const testEnv = {STRIPE_LIVE:'false',TEST_STRIPE_CONFIG:JSON.stringify({
    approved:true,accountId:'acct_SyntheticStoryFixture',
    verificationReceipt:'synthetic-test-only',products:{storyengine:'prod_Fabricated'}
  })};
  assert.throws(() => stripeConfiguration(testEnv), /sandbox_mapping_required/);
  for (const enabled of ['false', 'true']) {
    const response = await worker.fetch(new Request('https://billing.example/checkout', {
      method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({product:'storyengine'})
    }), {PAYMENTS_ENABLED:enabled});
    assert.equal(response.status, 503);
  }
});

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

test('authenticated mapping-only checkout refuses before billing storage or provider calls', async () => {
  const calls = { auth: 0, billing: 0, provider: 0 };
  const forbiddenBilling = () => { calls.billing++; throw new Error('unexpected billing access'); };
  const env = {
    STRIPE_LIVE: 'false',
    TEST_STRIPE_CONFIG: JSON.stringify({
      approved: true, accountId: 'acct_SyntheticStoryFixture',
      verificationReceipt: 'synthetic-only', products: {}
    }),
    STRIPE_SECRET_KEY: 'sk_test_unit',
    STRIPE_WEBHOOK_SECRET: 'whsec_unit',
    STRIPE_API_VERSION: 'unit-test-only',
    APP_ORIGIN: 'https://merchant.example',
    APPROVED_REFUND_POLICY: 'account_hold',
    APPROVED_PLANS: '{}',
    PAYMENTS_ENABLED: 'true',
    AUTH: { fetch: async () => {
      calls.auth++;
      return Response.json({ subject: 'synthetic-user', audience: 'jusspay',
        expiresAt: Math.floor(Date.now() / 1000) + 60 });
    }},
    BILLING: { idFromName: forbiddenBilling, get: forbiddenBilling },
    STRIPE_FETCH: async () => { calls.provider++; throw new Error('unexpected provider call'); }
  };
  for (const path of ['/checkout', '/v1/checkout']) {
    const response = await worker.fetch(new Request('https://billing.example' + path, {
      method: 'POST', headers: { authorization: 'Bearer synthetic-token', 'content-type': 'application/json' },
      body: JSON.stringify({ product: 'storyengine' })
    }), env);
    assert.equal(response.status, 409, path);
    assert.deepEqual(await response.json(), { error: 'product_not_available' });
  }
  assert.deepEqual(calls, { auth: 2, billing: 0, provider: 0 });
});

import test from 'node:test';
import assert from 'node:assert/strict';
import worker, {catalogOfferAvailable} from '../src/worker.mjs';
import {combinedEnv} from './harness.mjs';
import {readFileSync} from 'node:fs';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const readme = read('../README.md');
const safety = read('../PAYMENT_SAFETY_GATE.md');
const wrangler = read('../wrangler.jsonc');

test('founder pricing policy includes the approved PromptOS offer but does not activate it', () => {
  for (const document of [readme, safety]) {
    assert.match(document, /Founder-approved PromptOS pricing includes \$1 USD plus applicable tax once for the first calendar month of eligible new account use/i);
    assert.match(document, /Pricing approval is not live activation/i);
    assert.match(document, /Everyday \$6\.99\/month, Pro \$12\.99\/month, Business \$29\.99\/month/i);
    assert.doesNotMatch(document, /No \$1 first-month trial or introductory offer is authorized\./i);
    assert.doesNotMatch(document, /eligible (?:new )?(?:app )?subscriptions? (?:require|start at) an? \$1/i);
    assert.doesNotMatch(document, /first invoice (?:is|at|paid at) exactly? \$1/i);
  }
});

test('production and preview introductory-offer switches remain off', () => {
  const production = wrangler.split('"previews"')[0];
  const preview = wrangler.slice(wrangler.indexOf('"previews"'));
  for (const section of [production, preview]) {
    assert.match(section, /"INTRODUCTORY_OFFERS_ENABLED": "false"/);
    assert.match(section, /"LIVE_INTRODUCTORY_OFFERS_ENABLED": "false"/);
  }
});

const standardPlan = Object.freeze({
  approved: true,
  priceId: 'price_standardrecurring',
  unitAmount: 1900,
  currency: 'usd',
  interval: 'month',
  termsUrl: 'https://merchant.example/standard-terms',
  entitlements: ['promptos.personal_prompts'],
});

test('live standard recurring plans do not require an unactivated $1 introductory offer', () => {
  const liveWithoutIntro = {
    STRIPE_LIVE: 'true',
    LIVE_INTRODUCTORY_OFFERS_ENABLED: 'false',
  };
  for (const product of ['promptos', 'chief', 'thinktank', 'sol']) {
    assert.equal(catalogOfferAvailable(product, standardPlan, liveWithoutIntro), true, product);
  }
  // Legacy FCR must not charge until a provider-bound paid receipt is supported.
  assert.equal(catalogOfferAvailable('fcr', standardPlan, liveWithoutIntro), false);
  // The new sandbox flag cannot authorize the pre-existing live offer.
  assert.equal(catalogOfferAvailable('fcr', standardPlan, {...liveWithoutIntro,FCR_STANDARD_SANDBOX_ENABLED:'true'}), false);
});

test('a live environment flag cannot authorize an introductory plan', () => {
  const liveWithoutIntro = {
    STRIPE_LIVE: 'true',
    LIVE_INTRODUCTORY_OFFERS_ENABLED: 'true',
  };
  const introPlan = {
    ...standardPlan,
    intro: {
      approved: true,
      firstInvoiceAmountMinor: 100,
      couponId: 'coupon_fixture',
      renewalConsentRequired: true,
      tax: {behavior: 'inclusive', productCode: 'txcd_10105001'},
    },
  };
  assert.equal(catalogOfferAvailable('promptos', introPlan, liveWithoutIntro), false);
});

test('standard PromptOS site billing exposes recurring terms without an introductory trial', async () => {
  const {env} = combinedEnv({subject: 'standard-site-account'});
  Object.assign(env, {
    STRIPE_LIVE: 'true',
    STRIPE_SECRET_KEY: 'sk_live_FIXTURE',
    LIVE_INTRODUCTORY_OFFERS_ENABLED: 'false',
    PAYMENTS_ENABLED: 'true',
    APPROVED_REFUND_POLICY: 'account_hold',
    APPROVED_PLANS: JSON.stringify({promptos: standardPlan}),
    PROMPTOS_SITE_BILLING_ENABLED: 'true',
    PROMPTOS_SITE_BILLING_ENTITLEMENT: 'promptos.personal_prompts',
    PROMPTOS_SITE_BILLING_ORIGIN: 'https://promptos.foundercontrolroom.org',
    PROMPTOS_SITE_BILLING_KEY: 'p'.repeat(48),
  });
  const response = await worker.fetch(new Request('https://billing.example/v1/promptos/offer', {
    method: 'POST',
    headers: {authorization: 'Bearer ' + 'p'.repeat(48), 'content-type': 'application/json'},
    body: JSON.stringify({product: 'promptos', subject: 'site-account'}),
  }), env);
  const payload = await response.json();
  assert.equal(response.status, 200, JSON.stringify(payload));
  assert.deepEqual(payload, {
    subject: 'site-account',
    product: 'promptos',
    billingMode: 'live',
    recurringAmountMinor: 1900,
    currency: 'usd',
    interval: 'month',
    termsUrl: standardPlan.termsUrl,
    providerAvailabilityVerified: false,
  });
});

test('legacy live exclusive selection cannot advertise an ordinary FCR plan',()=>{
  for(const sandbox of [undefined,'false']){
    const env={STRIPE_LIVE:'true',LIVE_INTRODUCTORY_OFFERS_ENABLED:'false',FCR_INTRO_EXCLUSIVE_ENABLED:'true',FCR_STANDARD_SANDBOX_ENABLED:sandbox};
    assert.equal(catalogOfferAvailable('fcr',standardPlan,env),false);
    for(const product of ['promptos','chief','thinktank','sol'])assert.equal(catalogOfferAvailable(product,standardPlan,env),true,product);
  }
});

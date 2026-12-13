import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const source=readFileSync(new URL('../.github/workflows/jusspay-woocommerce-staging.yml',import.meta.url),'utf8');

test('Woo staging deploy is manual, exact-main and independently credentialed',()=>{
  assert.match(source,/workflow_dispatch:/);
  assert.match(source,/expected_sha:/);
  assert.match(source,/github\.ref == 'refs\/heads\/main'/);
  assert.match(source,/EXPECTED_SHA.*inputs\.expected_sha/);
  assert.match(source,/environment: jusspay-woocommerce-staging/);
  assert.match(source,/JUSSPAY_WOOCOMMERCE_STAGING_DEPLOY_TOKEN/);
  assert.match(source,/JUSSPAY_WOOCOMMERCE_STAGING_ACCOUNT_ID/);
  assert.doesNotMatch(source,/JUSSPAY_STAGING_DEPLOY_TOKEN/);
});

test('Woo staging dry-runs exact config before deploy and rechecks live main',()=>{
  assert.match(source,/wrangler@4\.171\.0/);
  assert.match(source,/deploy --dry-run --config wrangler\.woocommerce-sandbox\.jsonc/);
  assert.match(source,/node --test test\/woocommerce-sandbox-config\.test\.mjs/);
  assert.match(source,/node scripts\/verify-staging-main\.mjs/);
  assert.match(source,/git diff --exit-code HEAD/);
});

test('Woo staging acceptance proves disabled money paths rather than inventing success',()=>{
  assert.match(source,/health\.status!==503/);
  assert.match(source,/configured!==false/);
  assert.match(source,/offer\.status!==503/);
  assert.match(source,/woocommerce_bridge_unavailable/);
  assert.match(source,/missing\.status!==404/);
  assert.doesNotMatch(source,/PAYMENTS_ENABLED.?=.?true|STRIPE_LIVE.?=.?true/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {validateSandboxSiteConfig} from '../scripts/verify-site-sandbox-config.mjs';

const read=(path)=>JSON.parse(readFileSync(new URL(path,import.meta.url),'utf8'));
const sandbox=()=>read('../site/wrangler.sandbox.jsonc');
const production=()=>read('../site/wrangler.jsonc');

test('sandbox is isolated from production worker and has exact confirmed service targets',()=>{
  const result=validateSandboxSiteConfig(sandbox(),production());
  assert.equal(result.safe,true);
  assert.equal(result.billingService,'jusspay-promptos-sandbox');
  assert.equal(result.authService,'jusspay-auth-promptos-sandbox');
  assert.equal(result.deployed,false);
});
test('sandbox cannot advertise public routes, workers.dev, previews, or attach a live Worker',()=>{
  for(const change of [
    {workers_dev:true},{preview_urls:true},{routes:['jusspay.jussco.company/*']},
    {services:[{binding:'BILLING_API',service:'jusspay'},{binding:'AUTH',service:'jusspay-auth-promptos-sandbox'}]},
  ]) assert.equal(validateSandboxSiteConfig({...sandbox(),...change},production()).safe,false);
});
test('sandbox rejects live mode, embedded credentials, or registration auto-enable',()=>{
  for(const change of [
    {vars:{SITE_BILLING_MODE:'live',SITE_REGISTRATION_ENABLED:'false'}},
    {vars:{SITE_BILLING_MODE:'sandbox',SITE_REGISTRATION_ENABLED:'true'}},
    {vars:{...sandbox().vars,SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fake'}},
    {vars:{...sandbox().vars,STRIPE_SECRET_KEY:'sk_test_fake'}},
  ]) assert.equal(validateSandboxSiteConfig({...sandbox(),...change},production()).safe,false);
});
test('sandbox must share production app entry and assets and not change committed public config',()=>{
  assert.equal(validateSandboxSiteConfig({...sandbox(),main:'./other.mjs'},production()).safe,false);
  assert.equal(validateSandboxSiteConfig({...sandbox(),assets:{directory:'./public'}},production()).safe,false);
  assert.equal(validateSandboxSiteConfig(sandbox(),{...production(),name:'jusspay-public-sandbox'}).safe,false);
  assert.equal(validateSandboxSiteConfig(sandbox(),{...production(),vars:{SITE_BILLING_MODE:'sandbox'}}).safe,false);
});

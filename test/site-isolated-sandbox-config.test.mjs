import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {validateSandboxSiteConfig} from '../scripts/verify-site-sandbox-config.mjs';

const read=path=>JSON.parse(readFileSync(new URL(path,import.meta.url),'utf8'));
const sandbox=()=>read('../site/wrangler.sandbox.jsonc');
const production=()=>read('../site/wrangler.jsonc');

test('existing sandbox is isolated from production but not deployed or verified',()=>{
  const result=validateSandboxSiteConfig(sandbox(),production());
  assert.equal(result.safe,true);
  assert.equal(result.billingService,'jusspay-site-billing-sandbox');
  assert.equal(result.authService,null);
  assert.equal(result.deployed,false);
  assert.equal(result.accessVerified,false);
});
test('sandbox cannot advertise public routes, workers.dev, previews, or bind live checkout',()=>{
  for(const change of [
    {workers_dev:true},{preview_urls:true},{routes:['jusspay.jussco.company/*']},
    {services:[{binding:'BILLING_API',service:'jusspay'}]},
  ]) assert.equal(validateSandboxSiteConfig({...sandbox(),...change},production()).safe,false);
});
test('sandbox rejects live mode, committed credentials, and unsupported registration settings',()=>{
  for(const change of [
    {vars:{SITE_BILLING_MODE:'live'}},
    {vars:{SITE_BILLING_MODE:'sandbox',SITE_REGISTRATION_ENABLED:'true'}},
    {vars:{...sandbox().vars,SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fake'}},
    {vars:{...sandbox().vars,STRIPE_SECRET_KEY:'sk_test_fake'}},
  ]) assert.equal(validateSandboxSiteConfig({...sandbox(),...change},production()).safe,false);
});
test('Cloudflare Access future manifest is allowed only with its exact isolated verifier',()=>{
  const access={...sandbox(),services:[...sandbox().services,{binding:'AUTH',service:'jusspay-site-auth-sandbox'}],
    vars:{...sandbox().vars,SITE_AUTH_MODE:'cloudflare-access'}};
  const result=validateSandboxSiteConfig(access,production());
  assert.equal(result.safe,true);
  assert.equal(result.authService,'jusspay-site-auth-sandbox');
  assert.equal(result.accessVerified,false);
  assert.equal(validateSandboxSiteConfig({...access,services:[...sandbox().services,{binding:'AUTH',service:'jusspay-auth'}]},production()).safe,false);
  assert.equal(validateSandboxSiteConfig({...sandbox(),vars:access.vars},production()).safe,false);
});
test('sandbox preserves the public app entry and assets without changing production config',()=>{
  assert.equal(validateSandboxSiteConfig({...sandbox(),main:'./other.mjs'},production()).safe,false);
  assert.equal(validateSandboxSiteConfig({...sandbox(),assets:{directory:'./public'}},production()).safe,false);
  assert.equal(validateSandboxSiteConfig(sandbox(),{...production(),name:'jusspay-public-sandbox'}).safe,false);
  assert.equal(validateSandboxSiteConfig(sandbox(),{...production(),vars:{SITE_BILLING_MODE:'sandbox'}}).safe,false);
});

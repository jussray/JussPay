import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=name=>JSON.parse(readFileSync(new URL('../'+name,import.meta.url),'utf8'));
test('anonymous staging uses the same public asset build but a separate Worker',()=>{
  const stage=read('wrangler.staging.jsonc'),prod=read('wrangler.jsonc');
  assert.equal(stage.name,'jusspay-public-qa');
  assert.notEqual(stage.name,prod.name);
  for(const key of ['main','compatibility_date','assets'])assert.deepEqual(stage[key],prod[key]);
  assert.equal(stage.workers_dev,true);
  assert.equal(stage.preview_urls,false);
});
test('anonymous staging cannot inherit production bindings, routes or sign-in flags',()=>{
  const stage=read('wrangler.staging.jsonc');
  assert.deepEqual(Object.keys(stage).sort(),['assets','compatibility_date','main','name','preview_urls','vars','workers_dev'].sort());
  assert.deepEqual(stage.vars,{SITE_ACCOUNT_SIGNIN_ENABLED:'false',SITE_GOOGLE_SIGNIN_ENABLED:'false',SITE_APPLE_SIGNIN_ENABLED:'false',SITE_BILLING_MODE:'disabled'});
});
